const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const { mkdir, readdir, readFile, rename, writeFile, stat } = require('node:fs/promises');
const { setTimeout: sleep } = require('node:timers/promises');
const path = require('node:path');
const Steam = require('./steam');
const { findDayz, validInstall, normalizeInstallPath, startSteamIfNeeded, dayzIsRunning } = require('./install');
const { catalogWithReference, endpoint, filterCatalog, launchArguments, launchParameters, titleKey } = require('./domain');
const { readReference } = require('./reference');
const country = require('./country');
const launchElevated = require('./admin');
const { findRelease, releasesUrl } = require('./updates');
const { pingServer } = require('./ping');

let window;
let directory;
let steam;
let refresh;
let launched;
let catalog = new Map();
let launchOptions = {};
const modRequests = new Map();
const verification = new Map();
const verified = new Map();
const remembered = new Map();
const directServers = new Map();
let referenceById = new Map();
let cacheWrite = Promise.resolve();
let retrySteamAt = 0;

function getSteam() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('FDZL требует Windows x64.');
  if (!directory) throw new Error('Укажите папку DayZ в настройках и запустите Steam.');
  if (!steam) {
    if (Date.now() < retrySteamAt) throw new Error('Steamworks недоступен. Запустите Steam и войдите в аккаунт с DayZ.');
    try { steam = new Steam(directory); }
    catch (error) { retrySteamAt = Date.now() + 2000; throw error; }
  }
  return steam;
}

function getServer(id) {
  const server = catalog.get(id) || directServers.get(id);
  if (!server) throw new Error('Выберите сервер из каталога Steam.');
  return server;
}

async function resolveDirect(address) {
  const { ip, port } = address || {};
  const id = endpoint(ip, port);
  function store(server) {
    if (!directServers.has(id) && directServers.size >= 64) directServers.delete(directServers.keys().next().value);
    directServers.set(id, server);
  }
  const known = catalog.get(id) || directServers.get(id) || referenceById.get(id) || remembered.get(id)?.server;
  if (known) {
    if (!catalog.has(id) && !directServers.has(id)) store({ ...known, provisional: true });
    return id;
  }
  const queryPorts = [...new Set([port + 3, port, 27016])].filter(value => value <= 65535);
  const replies = await Promise.all(queryPorts.map(queryPort => pingServer({ id, ip, port, queryPort })));
  const server = replies.find(reply => reply?.reportedGamePort || reply?.queryPort === port);
  if (server) store(withCountry(server));
  else {
    const reference = (await readReference()).find(row => row.id === id);
    if (!reference) throw new Error('Не удалось найти список модов по этому адресу. Проверьте игровой IP и порт.');
    referenceById.set(id, reference);
    store({ ...reference, provisional: true });
  }
  return id;
}

function verifyServer(server) {
  if (!verification.has(server.id)) {
    const task = (async () => {
      const direct = await pingServer(server);
      if (direct && direct.official === server.official && filterCatalog([direct]).length) return direct;
      if (steam) {
        const reply = await steam.ping(server, false);
        if (reply) return reply;
      }
      return direct;
    })().then(latest => {
      if (!latest || !catalog.has(server.id) && !directServers.has(server.id)) throw new Error('Сервер не ответил на запрос.');
      if (!filterCatalog([latest]).length || server.official !== latest.official) {
        throw new Error('Сервер прислал недействительные данные.');
      }
      const sameTitle = titleKey(server) === titleKey(latest);
      const merged = withCountry({
        ...latest,
        modCount: latest.modded ? (sameTitle ? server.modCount : undefined) : 0,
        modNames: latest.modded && sameTitle ? server.modNames : [],
      });
      if (catalog.has(merged.id)) {
        verified.set(merged.id, merged);
        catalog.set(merged.id, merged);
      } else directServers.set(merged.id, merged);
      return merged;
    }).finally(() => { verification.delete(server.id); });
    verification.set(server.id, task);
  }
  return verification.get(server.id);
}

async function getLiveServer(id) {
  const server = getServer(id);
  return server.provisional || server.offline ? verifyServer(server) : server;
}

function withCountry(row) {
  return row.country ? row : { ...row, country: country(row.ip) };
}

function cachedMods(server) {
  const reference = referenceById.get(server.id);
  if (reference?.workshopMods?.length && titleKey(reference) === titleKey(server)) return reference.workshopMods;
  const saved = remembered.get(server.id);
  return saved && titleKey(saved.server) === titleKey(server) ? saved.mods : undefined;
}

function getMods(server) {
  const cached = cachedMods(server);
  if (!server.modded) return Promise.resolve(cached || []);
  if ((server.provisional || server.offline) && cached) return Promise.resolve(cached);
  const key = server.id + "/" + server.queryPort;
  if (!modRequests.has(key)) {
    const pending = Promise.resolve().then(() => getSteam().rules(server)).catch(error => {
      if (modRequests.get(key) === pending) modRequests.delete(key);
      if (cached) return cached;
      throw error;
    });
    modRequests.set(key, pending);
  }
  return modRequests.get(key);
}

function gameCachePath() {
  return path.join(app.getPath('userData'), 'fdzl-server-mods.json');
}

function rememberServer(server, mods) {
  const previous = remembered.get(server.id);
  if (previous && JSON.stringify(previous.mods) === JSON.stringify(mods) &&
      titleKey(previous.server) === titleKey(server)) return;
  remembered.delete(server.id);
  const { workshopMods, mods: _list, ...record } = server;
  remembered.set(server.id, { server: record, mods });
  if (remembered.size > 200) remembered.delete(remembered.keys().next().value);
  const file = gameCachePath();
  const records = JSON.stringify([...remembered.values()]);
  cacheWrite = cacheWrite.catch(() => {}).then(async () => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file + '.tmp', records, 'utf8');
    await rename(file + '.tmp', file);
  }).catch(() => {});
}

function selectCatalog(rows) {
  const result = new Map(rows.map(row => [row.id, withCountry(row)]));
  for (const { server } of remembered.values()) {
    if (!result.has(server.id)) result.set(server.id, withCountry({
      ...server, offline: true, players: 0, queue: 0, ping: null,
    }));
  }
  catalog = result;
  return [...result.values()].map(({ workshopMods, mods, ...row }) => row);
}

function localWorkshopRoot() {
  return directory ? path.resolve(directory, '..', '..', 'workshop', 'content', '221100') : null;
}

async function localModState(mod) {
  const root = localWorkshopRoot();
  const folder = root && path.join(root, mod.id);
  const info = folder ? await stat(folder).catch(() => null) : null;
  const ready = info?.isDirectory();
  return { ...mod, directory: ready ? folder : '', updated: ready ? info.mtimeMs : 0 };
}

async function localWorkshopLibrary(root) {
  const manifest = await readFile(path.resolve(root, '..', '..', 'appworkshop_221100.acf'), 'utf8').catch(() => '');
  const installed = manifest.match(/"WorkshopItemsInstalled"\s*\{([\s\S]*?)\n\s*\}\s*"WorkshopItemDetails"/u)?.[1] || '';
  const entries = new Map([...installed.matchAll(/"(\d+)"\s*\{([^{}]*)\}/gu)]
    .map(([, id, data]) => [id, {
      bytes: Number(data.match(/"size"\s*"([0-9]+)"/u)?.[1] || 0),
      updated: Number(data.match(/"timeupdated"\s*"([0-9]+)"/u)?.[1] || 0) * 1000,
    }]));
  const folders = await readdir(root, { withFileTypes: true }).catch(() => []);
  return Promise.all(folders.filter(entry => entry.isDirectory() && /^[1-9]\d{0,19}$/u.test(entry.name))
    .map(async entry => {
      const state = await localModState({ id: entry.name });
      const metadata = entries.get(entry.name);
      return { ...state, bytes: metadata?.bytes || 0, updated: metadata?.updated || state.updated };
    }));
}

async function installedStates(mods) {
  let client;
  try { client = getSteam(); } catch {}
  return Promise.all(mods.map(async mod => {
    const { directory, ...state } = client ? client.modState(mod) : await localModState(mod);
    return { ...state, installed: Boolean(directory) };
  }));
}

async function requireGameStopped() {
  if (await dayzIsRunning()) throw new Error('DayZ уже запущена.');
  if (launched) throw new Error('DayZ уже запускается.');
}

function launchProgress(stage) {
  if (!window.isDestroyed()) window.webContents.send('launch-progress', stage);
}

async function launchGame(server, modIds, password) {
  await requireGameStopped();
  if (launched) throw new Error('DayZ уже запускается.');
  const token = {};
  launched = token;
  try {
    await startGame(server, modIds, password);
  } finally {
    if (launched === token) launched = null;
  }
}

async function startGame(server, modIds, password) {
  if (!directory) throw new Error('Укажите папку DayZ в настройках и запустите Steam.');
  if (typeof password !== 'string' || password.length > 128 || server?.password && !password) {
    throw new Error('Введите пароль сервера.');
  }
  launchProgress('checkingLaunchMods');
  if (!Array.isArray(modIds) || modIds.length > 512 ||
      modIds.some(id => typeof id !== 'string' || !/^[1-9]\d{0,19}$/u.test(id) || BigInt(id) > 18446744073709551615n)) {
    throw new Error('Некорректный список модов Steam Workshop.');
  }
  let client;
  if (modIds.length) { try { client = getSteam(); } catch {} }
  const modPaths = await Promise.all([...new Set(modIds)].map(async id =>
    client ? client.modState({ id }).directory : (await localModState({ id })).directory));
  for (const folder of (launchOptions.additionalMods || '').split(';').map(item => item.trim()).filter(Boolean)) {
    if (!/^[a-z]:[\\/]/iu.test(folder)) throw new Error('Дополнительные моды должны указывать на локальные папки.');
    modPaths.push(path.normalize(folder));
  }
  if (modPaths.some(folder => !folder) ||
      (await Promise.all(modPaths.map(folder => stat(folder).then(result => result.isDirectory(), () => false)))).includes(false)) {
    throw new Error('Дождитесь установки всех выбранных модов в Steam.');
  }
  if (await dayzIsRunning()) throw new Error('DayZ уже запущена.');
  const args = launchArguments(server, [...new Set(modPaths)], password, launchOptions);
  const executable = path.join(directory, 'DayZ_BE.exe');
  launchProgress('startingBattleye');
  if (launchOptions.runAsAdmin) {
    await launchElevated(executable, args, directory, () => {});
  } else {
    const child = spawn(executable, args, { cwd: directory, detached: true, stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', () => reject(new Error('Не удалось запустить DayZ через BattlEye.')));
    });
    child.unref();
  }
  launchProgress('waitingDayz');
  const deadline = Date.now() + 45_000;
  do {
    if (await dayzIsRunning()) return;
    await sleep(1000);
  } while (Date.now() < deadline && !window.isDestroyed());
  throw new Error('DayZ не запустилась за 45 секунд.');
}

function configPath() {
  return path.join(app.getPath('userData'), 'fdzl-settings.json');
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { error: 'Недоступный запрос.' };
    }
    try {
      return { value: await fn(...args) };
    } catch (error) {
      return { error: error.message };
    }
  });
}

app.whenReady().then(async () => {
  const saved = await readFile(configPath(), 'utf8').then(JSON.parse).catch(() => ({}));
  const records = await readFile(gameCachePath(), 'utf8').then(JSON.parse).catch(() => []);
  if (Array.isArray(records)) {
    for (const entry of records.slice(-200)) {
      if (typeof entry?.server?.id === 'string' && Array.isArray(entry.mods)) remembered.set(entry.server.id, entry);
    }
  }
  const savedProfile = saved?.launchOptions?.profile;
  launchOptions = { splash: true, threads: 8, ...saved?.launchOptions,
    profile: typeof savedProfile === 'string' && savedProfile.trim() || 'Survivor' };
  directory = await validInstall(saved?.directory) ? normalizeInstallPath(saved.directory) : await findDayz();
  window = new BrowserWindow({
    width: 1320, height: 820, minWidth: 730, minHeight: 460,
    frame: false, thickFrame: true, resizable: true, backgroundColor: '#101011', show: false,
    icon: path.join(__dirname, 'fdzl.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true,
      contextIsolation: true, nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  const reportWindowState = () => {
    if (!window.isDestroyed()) window.webContents.send('window-maximized', window.isMaximized());
  };
  window.on('maximize', reportWindowState);
  window.on('unmaximize', reportWindowState);

  handle('window', action => {
    if (action === 'minimize') window.minimize();
    if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
    if (action === 'close') window.close();
  });
  handle('installation', () => ({ directory, launchOptions }));
  handle('check-updates', () => findRelease(app.getVersion()));
  handle('open-releases', () => shell.openExternal(releasesUrl));
  handle('browse-installation', async () => {
    const result = await dialog.showOpenDialog(window, { defaultPath: directory || undefined, properties: ['openDirectory'] });
    return result.filePaths[0] || null;
  });
  handle('open-local', async target => {
    let folder;
    if (target === 'settings') folder = app.getPath('userData');
    if (!folder) throw new Error('Папка недоступна.');
    const error = await shell.openPath(folder);
    if (error) throw new Error('Не удалось открыть папку.');
  });
  handle('cached-catalog', () => catalog.size ?
    [...catalog.values()].map(({ workshopMods, mods, ...row }) => row) : selectCatalog([]));
  handle('set-installation', async (input, options) => {
    const next = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/u, '$1') : '';
    if (!await validInstall(next)) throw new Error('Выберите папку, содержащую DayZ_x64.exe, DayZ_BE.exe и steam_api64.dll.');
    const normalized = normalizeInstallPath(next);
    if (normalized !== directory && (refresh || steam)) {
      throw new Error('Перезапустите FDZL, чтобы сменить папку после подключения к Steam.');
    }
    const nickname = typeof options?.profile === 'string' ? options.profile.trim() : '';
    const profile = [...new Intl.Segmenter().segment(nickname)].slice(0, 32).map(part => part.segment).join('') || 'Survivor';
    if (/["\r\n\0]/u.test(profile)) throw new Error('Имя игрока содержит недопустимый символ.');
    const parameters = typeof options?.parameters === 'string' ? options.parameters.trim().slice(0, 1500) : '';
    const additionalMods = typeof options?.additionalMods === 'string' ? options.additionalMods.trim().slice(0, 2500) : '';
    if (parameters) launchParameters(parameters);
    if (additionalMods.split(';').map(item => item.trim()).filter(Boolean).some(item => !/^[a-z]:[\\/]/iu.test(item) || /["\r\n\0]/u.test(item))) {
      throw new Error('Укажите локальные папки модов через точку с запятой.');
    }
    const threads = Number.isInteger(options?.threads) && options.threads >= 1 && options.threads <= 16 ? options.threads : 8;
    launchOptions = { profile, parameters, additionalMods, threads, splash: options?.splash === true,
      pause: options?.pause === true, windowed: options?.windowed === true, noBenchmark: options?.noBenchmark === true,
      scriptDebug: options?.scriptDebug === true, runAsAdmin: options?.runAsAdmin === true };
    await mkdir(path.dirname(configPath()), { recursive: true });
    await writeFile(configPath(), JSON.stringify({ directory: normalized, launchOptions }), 'utf8');
    directory = normalized;
    return { directory, launchOptions };
  });

  handle('catalog', () => {
    if (!refresh) {
      let client;
      let clientError;
      try { client = getSteam(); } catch (error) { clientError = error; }
      modRequests.clear();
      verified.clear();
      let latest = [];
      let reference = [];
      const display = () => {
        const rows = selectCatalog(catalogWithReference(latest, reference, verified, true));
        if (!window.isDestroyed()) window.webContents.send('catalog-progress', rows);
      };
      const referenceRequest = readReference().then(rows => {
        reference = client ? rows : rows.map(row => ({ ...row, provisional: Number.isInteger(row.queryPort) && row.queryPort > 0 && row.queryPort <= 65535 }));
        referenceById = new Map(rows.map(row => [row.id, row]));
        if (reference.length || latest.length) display();
        return reference;
      });
      const stream = client ? client.catalog(rows => {
        latest = rows;
        display();
      }, referenceRequest) : Promise.reject(clientError);
      refresh = stream.catch(async error => {
        await referenceRequest;
        if (!reference.some(row => row.provisional)) throw error;
        return { rows: latest, partial: true };
      }).then(async result => {
        await referenceRequest;
        const rows = selectCatalog(catalogWithReference(result.rows, reference, verified, false));
        return { rows, partial: result.partial };
      }).finally(() => { refresh = null; });
    }
    return refresh;
  });

  handle('mods', async id => {
    const server = getServer(id);
    const mods = await getMods(server);
    rememberServer(server, mods);
    return installedStates(mods);
  });
  handle('mod-summary', async ids => {
    if (!Array.isArray(ids) || ids.length > 4) throw new Error('Недопустимый запрос.');
    const results = await Promise.allSettled(ids.map(async id => {
      const server = await getLiveServer(id);
      const mods = await getMods(server);
      return { id, count: mods.length, names: mods.slice(0, 6).map(mod => mod.name) };
    }));
    return results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  });

  handle('refresh-server', id => verifyServer(getServer(id)));
  handle('copy-address', id => {
    const server = getServer(id);
    clipboard.writeText(endpoint(server.ip, server.port));
  });

  async function subscribedMod(id) {
    if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/u.test(id) || BigInt(id) > 18446744073709551615n) {
      throw new Error('Мод отсутствует в подписках Steam.');
    }
    let client;
    try { client = getSteam(); } catch {}
    if (client?.subscriptions().includes(id)) return client.modState({ id });
    const local = await localModState({ id });
    if (!local.directory) throw new Error('Мод отсутствует в подписках Steam.');
    return local;
  }

  handle('library', async () => {
    let client;
    try { client = getSteam(); } catch (error) { if (!localWorkshopRoot()) throw error; }
    const states = client ? client.subscriptions().map(id => client.modState({ id })) : await localWorkshopLibrary(localWorkshopRoot());
    return Promise.all(states.map(async state => {
      let name;
      if (state.directory) {
        const files = ['mod.cpp', 'meta.cpp'];
        for (const file of files) {
          const text = await readFile(path.join(state.directory, file), 'utf8').catch(() => '');
          const candidate = text.match(/^\s*name\s*=\s*"([^"\r\n]+)"/imu)?.[1];
          if (candidate && !candidate.startsWith('$')) {
            name = candidate;
            break;
          }
        }
      }
      const { directory, ...data } = state;
      return { ...data, name: name || 'Workshop #' + id, installed: Boolean(directory) };
    }));
  });

  handle('library-action', async (action, id) => {
    if (action === 'browse') return shell.openExternal('https://steamcommunity.com/app/221100/workshop/');
    const mod = await subscribedMod(id);
    if (action === 'workshop') return shell.openExternal('https://steamcommunity.com/sharedfiles/filedetails/?id=' + id);
    if (action === 'folder' && mod.directory) return shell.openPath(mod.directory);
    const steam = getSteam();
    if (action === 'download') {
      if (!steam.download(steam.workshop, BigInt(id), true)) {
        if (mod.directory && !mod.updating && !mod.needsUpdate) return;
        throw new Error('Steam не принял запрос на обновление мода.');
      }
      const started = Date.now();
      let stableSince = 0;
      let lastProgress;
      while (!window.isDestroyed() && Date.now() - started < 20 * 60_000) {
        await sleep(650);
        if (window.isDestroyed()) break;
        const current = steam.modState({ id });
        const progress = current.updating ? steam.modDownloadProgress(id) : null;
        const progressKey = progress ? progress.downloaded + '/' + progress.total : '';
        if (lastProgress !== progressKey) {
          lastProgress = progressKey;
          window.webContents.send('workshop-progress', id, progress);
        }
        if (!current.directory || current.updating || current.needsUpdate) stableSince = 0;
        else if (!stableSince) stableSince = Date.now();
        if (stableSince && Date.now() - stableSince >= 1800 && Date.now() - started >= 3200) return;
      }
      throw new Error('Steam ещё не завершил обновление мода.');
    }
    if (action === 'unsubscribe' && !steam.unsubscribe(steam.workshop, BigInt(id))) {
      throw new Error('Steam не принял запрос на отписку.');
    }
  });
  handle('workshop-all', (action, picked) => {
    const client = getSteam();
    if (action !== 'download' && action !== 'unsubscribe') throw new Error('Недопустимый запрос.');
    if (picked !== undefined && (action !== 'unsubscribe' || !Array.isArray(picked))) throw new Error('Недопустимый запрос.');
    const chosen = picked === undefined ? null : new Set(picked);
    return client.subscriptions().filter(id => (!chosen || chosen.has(id)) &&
      (action === 'download' ? client.download(client.workshop, BigInt(id), false) : client.unsubscribe(client.workshop, BigInt(id))));
  });

  handle('download', async id => {
    const mods = await getMods(getServer(id));
    for (const mod of mods) getSteam().queue(mod);
  });

  handle('workshop', async (serverId, modId) => {
    const mods = await getMods(getServer(serverId));
    if (!mods.some(mod => mod.id === modId)) throw new Error('Неизвестный мод Workshop.');
    await shell.openExternal('https://steamcommunity.com/sharedfiles/filedetails/?id=' + modId);
  });

  handle('join', async (id, password, picked) => {
    await requireGameStopped();
    const server = await getLiveServer(id);
    const ids = picked ?? (await getMods(server)).map(mod => mod.id);
    await launchGame(server, ids, password);
    return ids;
  });
  handle('check-game-stopped', requireGameStopped);
  handle('resolve-direct', resolveDirect);
  handle('launch', async (address, picked) => {
    const target = address ? { ip: address.ip, port: address.port } : null;
    if (target) endpoint(target.ip, target.port);
    return launchGame(target, picked, address?.password ?? '');
  });

  window.once('ready-to-show', () => window.show());
  await window.loadFile(path.join(__dirname, 'index.html'));
  startSteamIfNeeded().then(async started => {
    if (!started || !directory) return;
    for (let attempt = 0; attempt < 30; attempt++) {
      await sleep(2000);
      if (window.isDestroyed()) return;
      try {
        getSteam();
        window.webContents.send('steam-ready');
        return;
      } catch {}
    }
  }).catch(error => console.warn('Steam startup:', error.message));
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  if (!refresh && !modRequests.size) steam?.close();
});
