const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const { mkdir, readFile, writeFile, stat } = require('node:fs/promises');
const path = require('node:path');
const Steam = require('./steam');
const { findDayz, validInstall } = require('./install');
const { catalogWithReference, filterCatalog, launchArguments, titleKey } = require('./domain');
const { readReference } = require('./reference');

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

function getSteam() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('FDZL требует Windows x64.');
  if (!directory) throw new Error('Укажите папку DayZ в настройках и запустите Steam.');
  if (!steam) steam = new Steam(directory);
  return steam;
}

function getServer(id) {
  const server = catalog.get(id);
  if (!server) throw new Error('Выберите сервер из каталога Steam.');
  return server;
}

function verifyServer(server) {
  if (!verification.has(server.id)) {
    const task = getSteam().ping(server).then(latest => {
      if (!latest || !catalog.has(server.id)) throw new Error('Сервер не ответил на запрос.');
      if (titleKey(server) !== titleKey(latest) || !filterCatalog([latest]).length) {
        throw new Error('Сервер прислал недействительные данные.');
      }
      const merged = {
        ...latest,
        modCount: latest.modded ? server.modCount : 0,
        modNames: latest.modded ? server.modNames : [],
      };
      verified.set(merged.id, merged);
      catalog.set(merged.id, merged);
      return merged;
    }).finally(() => { verification.delete(server.id); });
    verification.set(server.id, task);
  }
  return verification.get(server.id);
}

async function getLiveServer(id) {
  const server = getServer(id);
  return server.provisional ? verifyServer(server) : server;
}

function getMods(server) {
  if (!server.modded) return Promise.resolve([]);
  const key = server.id + "/" + server.queryPort;
  if (!modRequests.has(key)) {
    const pending = getSteam().rules(server).catch(error => {
      if (modRequests.get(key) === pending) modRequests.delete(key);
      throw error;
    });
    modRequests.set(key, pending);
  }
  return modRequests.get(key);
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
  launchOptions = { splash: true, ...saved?.launchOptions };
  directory = await validInstall(saved?.directory) ? saved.directory : await findDayz();
  window = new BrowserWindow({
    width: 1320, height: 820, minWidth: 850, minHeight: 580,
    frame: false, backgroundColor: '#101011', show: false,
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
  handle('set-installation', async (input, options) => {
    const next = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/u, '$1') : '';
    if (!await validInstall(next)) throw new Error('Выберите папку, содержащую DayZ_x64.exe, DayZ_BE.exe и steam_api64.dll.');
    const normalized = path.normalize(next);
    if (normalized !== directory && (refresh || steam)) {
      throw new Error('Перезапустите FDZL, чтобы сменить папку после подключения к Steam.');
    }
    const profile = typeof options?.profile === 'string' ? options.profile.trim().slice(0, 32) : '';
    if (/["\r\n\0]/u.test(profile)) throw new Error('Имя игрока содержит недопустимый символ.');
    launchOptions = { profile, splash: options?.splash === true, pause: options?.pause === true, windowed: options?.windowed === true };
    await mkdir(path.dirname(configPath()), { recursive: true });
    await writeFile(configPath(), JSON.stringify({ directory: normalized, launchOptions }), 'utf8');
    directory = normalized;
    return { directory, launchOptions };
  });

  handle('catalog', () => {
    if (!refresh) {
      const client = getSteam();
      modRequests.clear();
      verified.clear();
      let latest = [];
      let reference = [];
      const display = () => {
        const rows = catalogWithReference(latest, reference, verified, true);
        catalog = new Map(rows.map(row => [row.id, row]));
        if (!window.isDestroyed()) window.webContents.send('catalog-progress', rows);
      };
      const referenceRequest = readReference().then(rows => {
        reference = rows;
        if (rows.length || latest.length) display();
        return rows;
      });
      refresh = client.catalog(rows => {
        latest = rows;
        display();
      }, referenceRequest).catch(async error => {
        await referenceRequest;
        if (!reference.some(row => row.provisional)) throw error;
        return { rows: latest, partial: true };
      }).then(async result => {
        await referenceRequest;
        const rows = catalogWithReference(result.rows, reference, verified, false);
        catalog = new Map(rows.map(row => [row.id, row]));
        return { rows, partial: result.partial };
      }).finally(() => { refresh = null; });
    }
    return refresh;
  });

  handle('mods', async id => {
    const mods = await getMods(await getLiveServer(id));
    return mods.map(mod => {
      const { directory, ...state } = getSteam().modState(mod);
      return { ...state, installed: Boolean(directory) };
    });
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

  async function subscribedMod(id) {
    const steam = getSteam();
    if (typeof id !== 'string' || !steam.subscriptions().includes(id)) throw new Error('Мод отсутствует в подписках Steam.');
    return steam.modState({ id });
  }

  handle('library', async () => {
    const steam = getSteam();
    const states = steam.subscriptions().map(id => steam.modState({ id }));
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
    const steam = getSteam();
    if (action === 'workshop') return shell.openExternal('https://steamcommunity.com/sharedfiles/filedetails/?id=' + id);
    if (action === 'folder' && mod.directory) return shell.openPath(mod.directory);
    if (action === 'download' && !steam.download(steam.workshop, BigInt(id), true)) {
      throw new Error('Steam не принял запрос на обновление мода.');
    }
    if (action === 'unsubscribe' && !steam.unsubscribe(steam.workshop, BigInt(id))) {
      throw new Error('Steam не принял запрос на отписку.');
    }
  });

  handle('download', async id => {
    const mods = await getMods(await getLiveServer(id));
    for (const mod of mods) getSteam().queue(mod);
  });

  handle('workshop', async (serverId, modId) => {
    const mods = await getMods(await getLiveServer(serverId));
    if (!mods.some(mod => mod.id === modId)) throw new Error('Неизвестный мод Workshop.');
    await shell.openExternal('https://steamcommunity.com/sharedfiles/filedetails/?id=' + modId);
  });

  handle('join', async (id, password) => {
    const activeSteam = getSteam();
    const server = await getLiveServer(id);
    if (typeof password !== 'string' || password.length > 128 || server.password && !password) {
      throw new Error('Введите пароль сервера.');
    }
    const mods = await getMods(server);
    const modPaths = mods.map(mod => activeSteam.modState(mod).directory);
    if (modPaths.some(folder => !folder) ||
        (await Promise.all(modPaths.map(folder => stat(folder).then(result => result.isDirectory(), () => false)))).includes(false)) {
      throw new Error('Дождитесь установки всех требуемых модов в Steam.');
    }
    if (launched) throw new Error('DayZ уже запускается.');
    const args = launchArguments(server, modPaths, password, launchOptions);
    const child = spawn(path.join(directory, 'DayZ_BE.exe'), args,
      { cwd: directory, detached: true, stdio: 'ignore', windowsHide: true });
    launched = child;
    child.once('exit', () => { if (launched === child) launched = null; });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', () => {
        if (launched === child) launched = null;
        reject(new Error('Не удалось запустить DayZ через BattlEye.'));
      });
    });
    child.unref();
  });

  window.once('ready-to-show', () => window.show());
  await window.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  if (!refresh && !modRequests.size) steam?.close();
});
