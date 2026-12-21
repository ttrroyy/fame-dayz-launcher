const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell, Tray } = require('electron');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { mkdir, readdir, readFile, rename, writeFile, stat } = require('node:fs/promises');
const { setTimeout: sleep } = require('node:timers/promises');
const path = require('node:path');
const { userInfo } = require('node:os');
const desktop = require('./desktop');
const gameBar = require('./gamebar');
const createKillfeed = require('./killfeed');
const { prepareGameVideo } = require('./dayz-video');
const { viewport: overlaySize, normalize: normalizeCrosshair, fromStored: storedCrosshair,
  legacyGeometry, availableDesign } = require('./crosshair');
const { crosshairSession, overlayDesign, replaceCrosshairFile } = require('./crosshair-session');
const { readProfiles, profileState, saveProfileControls } = require('./dayz-profile');
const Steam = require('./steam');
const { findDayz, validInstall, normalizeInstallPath, startSteamIfNeeded } = require('./install');
const { dayzIsRunning, stopDayz } = require('./game-process');
const restoreBattleye = require('./battleye-repair');
const { shaderIsEnabled, writeReshadeCrosshair, updateReshadeCrosshair, removeReshadeCrosshair } = require('./crosshair-reshade');
const { readDll, isReshadeDll, renameReshadeToD3d11, hasLegacyCrosshair, removeLegacyCrosshair } = require('./reshade-dll');
const restoreShaders = require('./shaders-repair');
const { installReshade, uninstallReshade } = require('./reshade-install');
const nvidia = require('./nvidia-profile').createProfile();
const { readHotkey, writeHotkey, restoreHotkey } = require('./reshade-hotkey');
const { catalogWithReference, endpoint, filterCatalog, keepSaved, launchArguments, launchParameters, stampSeen, titleKey } = require('./domain');
const { readReference } = require('./reference');
const country = require('./country');
const { launchElevated } = require('./admin');
const { launchUnelevated } = require('./unelevated');
const { findRelease, launchUpdate, releasesUrl } = require('./updates');
const { pingServer } = require('./ping');
const strings = require('./i18n');

let window;
let tray;
let language = 0;
let confirmingExit = false;
let allowClose = false;
let directory;
let steam;
let refresh;
let launched;
let catalog = new Map();
let launchOptions = {};
let crosshair = normalizeCrosshair();
let gameCrosshair;
let pendingCrosshairFiles = false;
let pendingReshadeFix = false;
let overlay;
let overlayTimer;
let gameBarTimer;
let gameBarUpdating = false;
let gameBarDirty = false;
let overlayReady = false;
let overlayRaisedAt = 0;
let overlayRetryAt = 0;
let exclusiveNoticePid;
let displayRestore;
let restoreCfg;
let gameTimer;
let gameSpawn;
let pingAvailabilityTimer;
let automaticPing;
let visiblePing;
let stopGameJob;
let stopGeneration = 0;
let crosshairDllWork = Promise.resolve();
let crosshairSettingsWork = Promise.resolve();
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

function verifyServer(server, signal, requests = verification) {
  if (!requests.has(server.id)) {
    const task = (async () => {
      const direct = await pingServer(server, 3, signal);
      if (direct && direct.official === server.official && filterCatalog([direct]).length) return direct;
      if (signal?.aborted) return null;
      if (steam) {
        const reply = await steam.ping(server, false, signal).catch(() => null);
        if (reply) return reply;
      }
      return direct;
    })().then(latest => {
      if (signal?.aborted) return server;
      if (!catalog.has(server.id) && !directServers.has(server.id)) throw new Error('Сервер не ответил на запрос.');
      if (!latest) {
        const offline = offlineServer(server);
        if (catalog.has(server.id)) catalog.set(server.id, offline);
        else directServers.set(server.id, offline);
        const { workshopMods: _mods, ...details } = offline;
        return details;
      }
      if (!filterCatalog([latest]).length || server.official !== latest.official) {
        throw new Error('Сервер прислал недействительные данные.');
      }
      const sameTitle = titleKey(server) === titleKey(latest);
      if (server.offline || !sameTitle) modRequests.delete(latest.id + '/' + latest.queryPort);
      const workshopMods = sameTitle && latest.modded ? server.workshopMods : undefined;
      const merged = withCountry({
        ...latest, workshopMods,
        modCount: latest.modded ? (sameTitle ? server.modCount : undefined) : 0,
        modNames: latest.modded && sameTitle ? server.modNames : [],
      });
      if (catalog.has(merged.id)) {
        verified.set(merged.id, merged);
        catalog.set(merged.id, merged);
      } else directServers.set(merged.id, merged);
      const { workshopMods: _mods, ...details } = merged;
      return details;
    }).finally(() => { requests.delete(server.id); });
    requests.set(server.id, task);
  }
  return requests.get(server.id);
}

async function getLiveServer(id) {
  const server = getServer(id);
  if (server.provisional || server.offline) await verifyServer(server);
  return getServer(id);
}

function withCountry(row) {
  return row.country ? row : { ...row, country: country(row.ip) };
}

function cachedMods(server) {
  const saved = remembered.get(server.id);
  if (saved?.mods.length && titleKey(saved.server) === titleKey(server)) return saved.mods;
  const reference = referenceById.get(server.id);
  if (reference?.workshopMods?.length && titleKey(reference) === titleKey(server)) return reference.workshopMods;
  return server.workshopMods?.length ? server.workshopMods : undefined;
}

function getMods(server) {
  const cached = cachedMods(server);
  if ((server.provisional || server.offline) && cached) return Promise.resolve(cached);
  if (!server.modded) return Promise.resolve([]);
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

function offlineServer(server) {
  return { ...server, offline: true, players: 0, queue: 0, ping: null, pingSource: undefined };
}

function selectCatalog(rows, retainMissing = false) {
  const result = new Map(rows.map(row => {
    const reference = referenceById.get(row.id);
    const mods = row.modded && reference?.workshopMods?.length && titleKey(reference) === titleKey(row)
      ? reference.workshopMods : row.workshopMods;
    return [row.id, withCountry({ ...row, workshopMods: mods })];
  }));
  if (retainMissing) {
    for (const server of catalog.values()) {
      const current = result.get(server.id);
      if (!current) result.set(server.id, offlineServer(server));
      else if (current.modded && !current.workshopMods?.length && server.workshopMods?.length &&
          titleKey(current) === titleKey(server)) current.workshopMods = server.workshopMods;
    }
  }
  for (const { server, mods } of remembered.values()) {
    const row = result.get(server.id);
    if (!row) result.set(server.id, withCountry(offlineServer(server)));
    else if (row.provisional && titleKey(row) === titleKey(server) && !row.workshopMods?.length && mods.length) {
      result.set(server.id, { ...row, modded: true, modCount: mods.length, modNames: mods.slice(0, 6).map(mod => mod.name) });
    }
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
  if (stopGameJob) throw new Error('DayZ завершает работу.');
  if (await dayzIsRunning()) throw new Error('DayZ уже запущена.');
  if (launched || await dayzIsRunning(true)) throw new Error('DayZ уже запускается.');
}

async function gameFilesInUse() {
  if (launched || stopGameJob) return true;
  return await dayzIsRunning().catch(() => true) || await dayzIsRunning(true).catch(() => true) ||
    Boolean(launched || stopGameJob);
}

function crosshairResources() {
  return app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
}

function queueCrosshairDll(action) {
  const task = crosshairDllWork.then(action);
  crosshairDllWork = task.catch(() => {});
  return task;
}

function queueCrosshairSettings(action) {
  const task = crosshairSettingsWork.then(action);
  crosshairSettingsWork = task.catch(() => {});
  return task;
}

function restoreCrosshairDll() {
  return queueCrosshairDll(async () => {
    await removeLegacyCrosshair(directory);
  }).catch(error => {
      console.warn('FDZL ReShade:', error.message);
      launchProgress('reshadeRestoreFailed', error.message);
    });
}

async function reshadeState(dir) {
  const target = dir || directory;
  if (!target) return 'none';
  const [d3d, dxgi, backup] = await Promise.all(['d3d11.dll', 'dxgi.dll', 'fdzl-reshade-backup.dll']
    .map(name => readDll(path.join(target, name))));
  if (isReshadeDll(backup)) return launchOptions.reshadeFix ? 'enabled' : 'disabled';
  if (isReshadeDll(dxgi)) return 'enabled';
  if (isReshadeDll(d3d)) return 'enabled';
  return 'none';
}

// Only the enabled fix touches the game: ReShade goes to d3d11.dll and FDZL shaders are installed.
// Without ReShade in the game folder there is nothing to fix, so no shaders are written.
// Turning the fix off leaves the files as they are, because a ReShade dxgi.dll is blocked by BattlEye.
async function applyReshadeFix(enabled, signal) {
  const gameDirectory = directory;
  if (!gameDirectory || !enabled) return null;
  const dll = await queueCrosshairDll(async () => {
    if (await readDll(path.join(gameDirectory, 'fdzl-reshade-backup.dll'))) return 'none';
    return renameReshadeToD3d11(gameDirectory);
  });
  signal?.throwIfAborted();
  if (dll === 'none') return { dll, shaders: false };
  const shaders = await restoreShaders(gameDirectory, path.join(crosshairResources(), 'fix', 'Shaders.zip'), signal);
  return { dll, shaders };
}

function shaderGeometry(design) {
  return design.shape === 'dot' ? design : legacyGeometry(design);
}

async function writeSelectedShader(design, enabled) {
  if (launchOptions.reshadeFix && await reshadeState() !== 'none') {
    await writeReshadeCrosshair(directory, shaderGeometry(design), enabled && design.mode === 'reshade');
  }
  else await removeReshadeCrosshair(directory);
}

async function readGameCrosshair(previous) {
  if (!directory) return previous;
  try {
    if (await hasLegacyCrosshair(directory)) return { native: 'unknown', overlay: null };
    if (await shaderIsEnabled(directory)) return { native: 'reshade', overlay: null };
    return previous;
  } catch {
    return { native: 'unknown', overlay: null };
  }
}

async function applyPendingCrosshairFiles() {
  if (!pendingCrosshairFiles && !pendingReshadeFix) return;
  await restoreCrosshairDll();
  if (pendingReshadeFix) {
    await applyReshadeFix(launchOptions.reshadeFix);
    pendingReshadeFix = false;
  }
  await writeSelectedShader(crosshair, launchOptions.crosshairEnabled);
  pendingCrosshairFiles = false;
}

async function updateCrosshairSession(previous, fixChanged = false) {
  const desired = crosshairSession(crosshair, launchOptions.crosshairEnabled);
  if (previous.native || desired.native || fixChanged) pendingCrosshairFiles = true;
  if (fixChanged) pendingReshadeFix = true;
  if (await gameFilesInUse()) {
    const active = gameCrosshair || await readGameCrosshair(previous);
    if (active.native) pendingCrosshairFiles = true;
    const enabled = launchOptions.crosshairEnabled;
    const live = !launched && !stopGameJob && await dayzIsRunning().catch(() => false);
    let notice = pendingCrosshairFiles ? 'crosshairDeferred' : '';
    let updated = active.native === null && desired.native === null;
    try {
      if (directory && live && !fixChanged && (active.native === 'reshade' ||
          active.native !== 'unknown' && crosshair.mode === 'reshade' && !pendingReshadeFix)) {
        await updateReshadeCrosshair(directory, shaderGeometry(crosshair), enabled && crosshair.mode === 'reshade');
        notice = 'crosshairReloadReshade';
        updated = true;
      }
    } catch (error) {
      launchProgress('reshadeRestoreFailed', error.message);
    }
    gameCrosshair = updated ? desired : active;
    if (!gameTimer) monitorGame(undefined, false);
    configureOverlay();
    redrawOverlay();
    return notice;
  }
  gameCrosshair = undefined;
  configureOverlay();
  redrawOverlay();
  try {
    await applyPendingCrosshairFiles();
    return '';
  } catch (error) {
    launchProgress('reshadeRestoreFailed', error.message);
    return 'crosshairDeferred';
  }
}

function launchProgress(stage, detail) {
  if (window && !window.isDestroyed()) window.webContents.send('launch-progress', stage, detail);
}

async function setCrosshairDesign(design, crosshairFile) {
  if (JSON.stringify(design) === JSON.stringify(crosshair)) return { design: crosshair, notice: '' };
  // The render mode (type) cannot change while DayZ runs; only switch or disable the configured crosshair.
  if (design.mode !== crosshair.mode && await gameFilesInUse()) {
    throw new Error(strings.crosshairModeLocked[language]);
  }
  const previous = crosshairSession(crosshair, launchOptions.crosshairEnabled);
  await mkdir(path.dirname(crosshairFile), { recursive: true });
  await replaceCrosshairFile(crosshairFile, JSON.stringify(design));
  crosshair = design;
  return { design, notice: await updateCrosshairSession(previous) };
}

async function launchGame(prepare, password) {
  const generation = stopGeneration;
  await requireGameStopped();
  if (allowClose || generation !== stopGeneration) throw new Error('Запуск отменён.');
  if (launched) throw new Error('DayZ уже запускается.');
  const token = new AbortController();
  launched = token;
  pauseAutomaticPing();
  try {
    await crosshairSettingsWork;
    token.signal.throwIfAborted();
    const { server, mods } = await prepare();
    token.signal.throwIfAborted();
    await startGame(server, mods, password, token.signal);
    return mods;
  } finally {
    if (launched === token) launched = null;
    if (!gameTimer && (gameCrosshair || pendingCrosshairFiles || pendingReshadeFix)) monitorGame(undefined, false);
  }
}

async function startGame(server, modIds, password, signal) {
  if (!directory) throw new Error('Укажите папку DayZ в настройках и запустите Steam.');
  if (typeof password !== 'string' || password.length > 128) {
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
  if (await dayzIsRunning(true)) throw new Error('DayZ уже запускается.');
  signal.throwIfAborted();
  const crosshairEnabled = launchOptions.crosshairEnabled;

  gameCrosshair = crosshairSession(crosshair, crosshairEnabled);
  configureOverlay();
  redrawOverlay();

  launchProgress('checkingReshadeFiles');
  await queueCrosshairDll(async () => {
    await removeLegacyCrosshair(directory);
  });
  signal.throwIfAborted();

  if (launchOptions.reshadeFix) {
    launchProgress('reshadeFixing');
    const fixed = await applyReshadeFix(true, signal);
    if (!fixed || fixed.dll === 'none') launchProgress('reshadeMissing');
    else {
      launchProgress(fixed.dll === 'renamed' ? 'reshadeDllRenamed' : 'reshadeDllAlready');
      launchProgress(fixed.shaders ? 'reshadeFixed' : 'reshadeAlreadyFixed');
    }
  }
  signal.throwIfAborted();

  if (launchOptions.reshadeHotkey !== undefined && await reshadeState() !== 'none') {
    await restoreHotkey(directory, launchOptions.reshadeHotkey).then(applied => {
      if (applied) launchProgress('reshadeHotkeyApplied');
    }, error => launchProgress('reshadeHotkeyFailed', error.message));
    signal.throwIfAborted();
  }

  await writeSelectedShader(crosshair, crosshairEnabled)
    .catch(error => launchProgress('reshadeRestoreFailed', error.message));
  signal.throwIfAborted();

  if (launchOptions.repairBattleye) {
    launchProgress('repairingBattleye');
    const replaced = await restoreBattleye(directory, path.join(crosshairResources(), 'fix', 'BattlEye.zip'),
      signal, async () => { if (await dayzIsRunning(true)) throw new Error('DayZ уже запускается.'); });
    launchProgress(replaced ? 'battleyeRestored' : 'battleyeAlreadyRestored');
    signal.throwIfAborted();
  }

  nvidia.restore(launchOptions.nvidia);
  const video = launchOptions.video;
  let windowMode;
  try {
    if (video?.enabled) {
      launchProgress('preparingGameVideo');
      const mode = desktop.resolveMode(video.size);
      restoreCfg = await prepareGameVideo(
        path.join(app.getPath('documents'), 'DayZ', 'DayZ.cfg'), video.output, mode);
      signal.throwIfAborted();
      if (video.output === 'windowed') {
        displayRestore = desktop.switchMode(mode);
        windowMode = mode;
      }
    }
    signal.throwIfAborted();
    await openGame(server, modPaths, password, signal);
    signal.throwIfAborted();
    launchProgress('dayzStarted');
    monitorGame(windowMode);
    if (launchOptions.trayOnLaunch && !window.isDestroyed()) hideInTray();
  } catch (error) {
    restoreDisplay();
    await restoreCfgFile();
    throw error;
  }
}

async function spawnGame(executable, args) {
  if (launchOptions.runAsAdmin) {
    await launchElevated(executable, args, directory, () => {});
  } else if (desktop.isAdmin()) {
    launchUnelevated(executable, args, directory, { hide: true });
  } else {
    const child = spawn(executable, args, { cwd: directory, detached: true, stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', error => reject(new Error('Не удалось запустить DayZ через BattlEye.' +
        (error.code ? ' ' + error.code : ''))));
    });
    child.unref();
  }
}

async function openGame(server, modPaths, password, signal) {
  signal.throwIfAborted();
  const args = launchArguments(server, [...new Set(modPaths)], password, launchOptions);
  const executable = path.join(directory, 'DayZ_BE.exe');
  launchProgress('startingBattleye');
  gameSpawn = spawnGame(executable, args);
  try {
    await gameSpawn;
  } finally {
    gameSpawn = undefined;
  }
  signal.throwIfAborted();
  launchProgress('waitingDayz');
  const startedAt = Date.now();
  for (;;) {
    signal.throwIfAborted();
    if (window.isDestroyed()) break;
    const running = await dayzIsRunning();
    signal.throwIfAborted();
    if (running) return;
    if (Date.now() - startedAt > 3000 && !await dayzIsRunning(true)) {
      throw new Error('DayZ не запустилась. Проверьте BattlEye и файлы игры.');
    }
    signal.throwIfAborted();
    if (Date.now() - startedAt > 1500 && desktop.dismissBattleyeDialog()) {
      launchProgress('battleyeConfirmed');
    }
    await sleep(250, undefined, { signal });
  }
  throw new Error('DayZ не запустилась.');
}

function restoreDisplay() {
  const restore = displayRestore;
  displayRestore = undefined;
  restore?.();
}

async function restoreCfgFile() {
  const restore = restoreCfg;
  restoreCfg = undefined;
  await restore?.();
}

function stopGame() {
  if (!directory) throw new Error('Укажите папку DayZ в настройках и запустите Steam.');
  if (stopGameJob) return stopGameJob;
  const launching = Boolean(launched);
  const pendingSpawn = gameSpawn;
  pauseAutomaticPing();
  stopGeneration++;
  launched?.abort(new Error('Запуск отменён.'));
  stopGameJob = (async () => {
    await pendingSpawn?.catch(() => {});
    const stopped = await stopDayz(directory, launching);
    restoreDisplay();
    await restoreCfgFile();
    if (!gameTimer) monitorGame(undefined, false);
    return stopped;
  })().finally(() => { stopGameJob = undefined; });
  return stopGameJob;
}

function monitorGame(windowMode, reportExit = true) {
  clearInterval(gameTimer);
  let fitted = false;
  let fitting = false;
  const timer = gameTimer = setInterval(async () => {
    if (!await gameFilesInUse()) {
      if (gameTimer !== timer) return;
      clearInterval(timer);
      gameTimer = undefined;
      await queueCrosshairSettings(async () => {
        if (window.isDestroyed()) return;
        if (await gameFilesInUse()) {
          if (!gameTimer) monitorGame(windowMode, reportExit);
          return;
        }
        restoreDisplay();
        await restoreCfgFile();
        gameCrosshair = undefined;
        configureOverlay();
        redrawOverlay();
        try {
          if (pendingCrosshairFiles || pendingReshadeFix) await applyPendingCrosshairFiles();
          else await restoreCrosshairDll();
        } catch (error) {
          launchProgress('reshadeRestoreFailed', error.message);
        }
        if (reportExit && !window.isDestroyed()) window.webContents.send('game-exited');
      }).catch(error => console.warn('FDZL game monitor:', error.message));
    } else if (windowMode && displayRestore && !fitted && !fitting) {
      fitting = true;
      try { fitted = await desktop.fitDayzWindow(windowMode.width, windowMode.height); }
      finally { fitting = false; }
    }
  }, 750);
}

function syncOverlay() {
  const center = window && !window.isDestroyed() &&
    overlayDesign(crosshair, launchOptions.crosshairEnabled, gameCrosshair) && desktop.dayzCenter();
  if (!center) {
    if (overlay?.isVisible()) overlay.hide();
    return;
  }
  if (!overlay) {
    if (Date.now() < overlayRetryAt) return;
    overlayReady = false;
    overlay = new BrowserWindow({
      width: overlaySize, height: overlaySize, frame: false, transparent: true, focusable: false, show: false,
      skipTaskbar: true, resizable: false, movable: false, fullscreenable: false, hasShadow: false,
      webPreferences: { preload: path.join(__dirname, 'overlay-preload.js'), sandbox: true, contextIsolation: true,
        nodeIntegration: false, backgroundThrottling: false },
    });
    overlay.setIgnoreMouseEvents(true);
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    overlay.webContents.on('will-navigate', event => event.preventDefault());
    const current = overlay;
    const discard = () => {
      if (current !== overlay) return;
      overlay = undefined;
      overlayReady = false;
      overlayRetryAt = Date.now() + 1000;
      if (!current.isDestroyed()) current.destroy();
    };
    current.webContents.once('render-process-gone', discard);
    current.once('closed', discard);
    current.loadFile(path.join(__dirname, 'overlay.html')).then(() => {
      if (current !== overlay) return;
      overlayReady = true;
      redrawOverlay();
      syncOverlay();
    }).catch(error => {
      console.warn('FDZL overlay:', error.message);
      discard();
    });
  }
  if (!overlayReady) return;
  const show = !overlay.isVisible();
  const now = Date.now();
  const raise = show || now - overlayRaisedAt >= 1000;
  if (raise && !launched && exclusiveNoticePid !== center.pid && desktop.exclusiveDirect3D()) {
    exclusiveNoticePid = center.pid;
    launchProgress('crosshairExclusiveFullscreen');
  }
  if (!desktop.positionOverlay(overlay.getNativeWindowHandle(), center, raise)) return;
  if (raise) overlayRaisedAt = now;
  if (overlay.getOpacity() !== 1) overlay.setOpacity(1);
  if (show) overlay.showInactive();
}

function redrawOverlay() {
  const design = overlayDesign(crosshair, launchOptions.crosshairEnabled, gameCrosshair);
  if (!overlay || !overlayReady) return;
  overlay.webContents.send('overlay-design', design);
}

function configureOverlay() {
  const gameBarEnabled = launchOptions.crosshairEnabled;
  const gameBarWasEnabled = Boolean(gameBarTimer);
  if (gameBarEnabled) gameBarTimer ??= setInterval(syncGameBar, 750);
  else {
    clearInterval(gameBarTimer);
    gameBarTimer = undefined;
  }
  if (gameBarEnabled || gameBarWasEnabled) syncGameBar();
  if (overlayDesign(crosshair, launchOptions.crosshairEnabled, gameCrosshair)) {
    overlayTimer ??= setInterval(syncOverlay, 50);
    syncOverlay();
  } else {
    clearInterval(overlayTimer);
    overlayTimer = undefined;
    exclusiveNoticePid = undefined;
    const current = overlay;
    overlay = undefined;
    current?.destroy();
  }
}

async function syncGameBar() {
  gameBarDirty = true;
  if (gameBarUpdating) return;
  gameBarUpdating = true;
  try {
    do {
      gameBarDirty = false;
      const design = gameBarTimer && crosshair.mode === 'gamebar' ? crosshair : null;
      await gameBar.update(design, Boolean(design?.mode === 'gamebar' && !gameCrosshair?.native && desktop.dayzCenter()));
    } while (gameBarDirty);
  } catch (error) {
    console.warn('FDZL Game Bar:', error.message);
  } finally {
    gameBarUpdating = false;
  }
}

function configPath() {
  return path.join(app.getPath('userData'), 'fdzl-settings.json');
}

function showWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function canAutomaticallyPing() {
  return window && !window.isDestroyed() && window.isVisible() && !window.isMinimized() && !launched && !stopGameJob;
}

function cancelVisiblePings() {
  visiblePing?.controller.abort();
  visiblePing = undefined;
}

function pauseAutomaticPing() {
  if (!automaticPing) return;
  const controller = automaticPing;
  automaticPing = undefined;
  controller.abort();
  if (!window.isDestroyed()) window.webContents.send('automatic-ping', false);
}

async function syncAutomaticPing() {
  if (!canAutomaticallyPing() || await dayzIsRunning().catch(() => true) || !canAutomaticallyPing()) {
    pauseAutomaticPing();
  } else if (!automaticPing) {
    automaticPing = new AbortController();
    window.webContents.send('automatic-ping', true);
  }
}

function updateTrayMenu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: strings.trayOpen[language], click: showWindow },
    { label: strings.trayExit[language], click: () => requestExit() },
  ]));
}

function hideInTray() {
  if (!tray) {
    tray = new Tray(nativeImage.createFromBuffer(readFileSync(path.join(__dirname, 'fdzl-tray.png'))));
    tray.setToolTip('FDZL');
    tray.on('click', showWindow);
    updateTrayMenu();
  }
  window.hide();
}

async function requestExit() {
  if (confirmingExit || window.isDestroyed()) return;
  confirmingExit = true;
  const wasLaunching = Boolean(launched);
  try {
    if (displayRestore || (launchOptions.crosshairEnabled || gameCrosshair?.native || gameCrosshair?.overlay || launchOptions.video?.enabled) &&
        (wasLaunching || await dayzIsRunning().catch(() => true))) {
      showWindow();
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', title: 'FDZL', message: strings.exitWhilePlaying[language],
        buttons: [strings.cancel[language], strings.trayExit[language]],
        defaultId: 0, cancelId: 0, noLink: true,
      });
      if (response !== 1) return;
    }
    const running = !launched && !stopGameJob && await dayzIsRunning().catch(() => false);
    if (running) {
      // Leave the running game and its display mode untouched; just close the launcher.
      allowClose = true;
      window.close();
      return;
    }
    if (wasLaunching || launched || stopGameJob) await stopGame();
    restoreDisplay();
    await restoreCfgFile();
    allowClose = true;
    window.close();
  } catch (error) {
    dialog.showErrorBox('FDZL', error.message);
  } finally {
    confirmingExit = false;
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return { error: 'Недоступный запрос.' };
    }
    try {
      return { value: await fn(...args) };
    } catch (error) {
      return { error: error?.message || String(error) };
    }
  });
}

app.on('second-instance', showWindow);

// Relaunch the launcher elevated so the overlay window inherits a high integrity
// level and can sit on top of DayZ even when the game runs as administrator.
async function elevateLauncher() {
  app.releaseSingleInstanceLock();
  try {
    await launchElevated(process.execPath, process.argv.slice(1), process.cwd(), () => {});
    return true;
  } catch {
    app.requestSingleInstanceLock();
    return false;
  }
}

app.whenReady().then(async () => {
  const saved = await readFile(configPath(), 'utf8').then(JSON.parse).catch(() => ({}));
  if (saved?.launchOptions?.launcherAdmin === true && !desktop.isAdmin()) {
    if (await elevateLauncher()) {
      allowClose = true;
      app.quit();
      return;
    }
    if (!app.hasSingleInstanceLock()) {
      app.quit();
      return;
    }
  }
  const crosshairFile = path.join(app.getPath('userData'), 'fdzl-crosshair.json');
  crosshair = storedCrosshair(await readFile(crosshairFile, 'utf8').then(JSON.parse).catch(() => undefined));
  const records = await readFile(gameCachePath(), 'utf8').then(JSON.parse).catch(() => []);
  if (Array.isArray(records)) {
    for (const entry of records.slice(-200)) {
      if (typeof entry?.server?.id === 'string' && Array.isArray(entry.mods)) remembered.set(entry.server.id, entry);
    }
  }
  const { windowed: _legacyWindowed, ...savedLaunchOptions } = saved?.launchOptions || {};
  const savedProfile = savedLaunchOptions.profile;
  launchOptions = { splash: true, threads: 8, ...savedLaunchOptions,
    profile: typeof savedProfile === 'string' && savedProfile.trim() || 'Survivor' };
  nvidia.restore(launchOptions.nvidia);
  crosshair = availableDesign(crosshair, launchOptions.reshadeFix);
  directory = await validInstall(saved?.directory) ? normalizeInstallPath(saved.directory) : await findDayz();
  window = new BrowserWindow({
    width: 1320, height: 820, minWidth: 730, minHeight: 460,
    frame: false, thickFrame: true, resizable: true, backgroundColor: '#101011', show: false,
    icon: path.join(__dirname, 'fdzl.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true,
      contextIsolation: true, nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  const killfeed = createKillfeed(path.join(app.getPath('userData'), 'fdzl-killfeed.json'), desktop.killfeedGame, value => {
    if (!window.isDestroyed()) window.webContents.send('killfeed-state', value);
  }, window, () => ['ru', 'en', 'uk'][language], desktop);
  handle('killfeed-state', killfeed.state);
  handle('killfeed-save', killfeed.save);
  handle('killfeed-setup', killfeed.openSetup);
  handle('killfeed-channels', killfeed.listChannels);
  handle('killfeed-gamebar-open', killfeed.openGameBar);
  window.once('closed', killfeed.stop);
  await killfeed.start();
  const reportWindowState = () => {
    if (!window.isDestroyed()) window.webContents.send('window-maximized', window.isMaximized());
  };
  window.on('maximize', reportWindowState);
  window.on('unmaximize', reportWindowState);
  window.on('show', syncAutomaticPing);
  window.on('restore', syncAutomaticPing);
  window.on('hide', pauseAutomaticPing);
  window.on('hide', cancelVisiblePings);
  pingAvailabilityTimer = setInterval(syncAutomaticPing, 750);
  window.on('minimize', () => {
    cancelVisiblePings();
    pauseAutomaticPing();
    if (launchOptions.trayOnMinimize) hideInTray();
  });
  window.on('close', event => {
    cancelVisiblePings();
    if (allowClose) return;
    event.preventDefault();
    if (launchOptions.trayOnClose) hideInTray();
    else requestExit();
  });
  window.on('closed', () => {
    cancelVisiblePings();
    clearInterval(pingAvailabilityTimer);
    pauseAutomaticPing();
    clearInterval(gameTimer);
    clearInterval(overlayTimer);
    clearInterval(gameBarTimer);
    gameBarTimer = undefined;
    overlay?.destroy();
    overlay = undefined;
    tray?.destroy();
    tray = undefined;
  });
  if (await gameFilesInUse()) {
    gameCrosshair = await readGameCrosshair(crosshairSession(crosshair, launchOptions.crosshairEnabled));
    monitorGame(undefined, false);
  }
  configureOverlay();

  handle('window', (action, value) => {
    if (action === 'language' && Number.isInteger(value) && strings.trayOpen[value]) {
      language = value;
      updateTrayMenu();
    }
    if (action === 'minimize') launchOptions.trayOnMinimize ? hideInTray() : window.minimize();
    if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
    if (action === 'close') window.close();
  });
  handle('installation', () => ({ version: app.getVersion().replace(/^(\d+\.\d+)\.0$/u, '$1'), directory, launchOptions, automaticPing: Boolean(automaticPing),
    admin: desktop.isAdmin() }));
  handle('relaunch-admin', async () => {
    if (desktop.isAdmin()) return { admin: true };
    const previousAdmin = Boolean(launchOptions.launcherAdmin);
    launchOptions = { ...launchOptions, launcherAdmin: true };
    await mkdir(path.dirname(configPath()), { recursive: true });
    await replaceCrosshairFile(configPath(), JSON.stringify({ directory, launchOptions }));
    allowClose = true;
    if (await elevateLauncher()) {
      app.quit();
      return { admin: true };
    }
    allowClose = false;
    launchOptions = { ...launchOptions, launcherAdmin: previousAdmin };
    await replaceCrosshairFile(configPath(), JSON.stringify({ directory, launchOptions })).catch(() => {});
    throw new Error(strings.launcherAdminFailed[language]);
  });
  handle('display-modes', desktop.displayChoices);
  handle('crosshair', () => crosshair);
  handle('crosshair-mode-locked', async () => Boolean(await gameFilesInUse()) || gameCrosshair?.native === 'unknown');
  handle('gamebar-status', refresh => gameBar.setupStatus(refresh === true));
  handle('gamebar-install-widget', gameBar.installWidget);
  handle('gamebar-open', async () => {
    const state = await gameBar.installation();
    if (!state?.gameBar) throw new Error(strings.gameBarMissing[language]);
    await shell.openExternal(state.widget ? `ms-gamebar:activate/${state.widget}_App_Crosshair` : 'ms-gamebar:');
  });
  handle('set-crosshair', input => queueCrosshairSettings(() =>
    setCrosshairDesign(availableDesign(normalizeCrosshair(input), launchOptions.reshadeFix), crosshairFile)));
  handle('set-crosshair-enabled', enabled => queueCrosshairSettings(async () => {
    if (typeof enabled !== 'boolean') throw new TypeError('Expected crosshair visibility to be a boolean.');
    if (enabled === Boolean(launchOptions.crosshairEnabled)) return { enabled };
    const previous = crosshairSession(crosshair, launchOptions.crosshairEnabled);
    const nextOptions = { ...launchOptions, crosshairEnabled: enabled };
    await mkdir(path.dirname(configPath()), { recursive: true });
    await replaceCrosshairFile(configPath(), JSON.stringify({ directory, launchOptions: nextOptions }));
    launchOptions = nextOptions;
    return { enabled, notice: await updateCrosshairSession(previous) };
  }));
  const profileFolder = path.join(app.getPath('documents'), 'DayZ');
  const profileUser = userInfo().username;
  handle('dayz-nvidia-profile', () => nvidia.read());
  handle('profile-controls', async () => profileState(await readProfiles(profileFolder, profileUser)));
  let pendingUpdate;
  let installingUpdate = false;
  handle('check-updates', async () => {
    const installed = app.isPackaged && await stat(path.join(process.resourcesPath, 'fdzl-installed'))
      .then(info => info.isFile(), () => false);
    const { asset, downloadUrl, ...update } = await findRelease(app.getVersion(), installed ? 'setup' : 'portable');
    pendingUpdate = asset && { asset, downloadUrl, installed };
    return { ...update, downloadAvailable: app.isPackaged && Boolean(asset) };
  });
  handle('download-update', async () => {
    if (!app.isPackaged || !pendingUpdate || installingUpdate) return;
    installingUpdate = true;
    const update = pendingUpdate;
    try {
      await launchUpdate(update, process.execPath, update.installed);
      allowClose = true;
      app.quit();
    } finally {
      installingUpdate = false;
    }
  });
  handle('open-releases', () => shell.openExternal(releasesUrl));
  handle('browse-installation', async () => {
    const result = await dialog.showOpenDialog(window, { defaultPath: directory || undefined, properties: ['openDirectory'] });
    return result.filePaths[0] || null;
  });
  const catalogFile = path.join(app.getPath('userData'), 'fdzl-catalog.json');
  handle('cached-catalog', async wanted => {
    if (catalog.size) return [...catalog.values()].map(({ workshopMods, mods, ...row }) => row);
    const keep = new Set(Array.isArray(wanted) ? wanted : []);
    const cached = await readFile(catalogFile, 'utf8').then(JSON.parse).catch(() => []);
    if (catalog.size) return [...catalog.values()].map(({ workshopMods, mods, ...row }) => row);
    return selectCatalog(Array.isArray(cached) ? cached.filter(row => typeof row?.id === 'string' && keepSaved(row, keep))
      .map(row => ({ ...row, provisional: true, ping: null, pingSource: undefined })) : []);
  });
  handle('set-installation', (input, options) => queueCrosshairSettings(async () => {
    const next = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/u, '$1') : '';
    if (!await validInstall(next)) throw new Error('Выберите папку, содержащую DayZ_x64.exe, DayZ_BE.exe и steam_api64.dll.');
    const normalized = normalizeInstallPath(next);
    if (normalized !== directory && (refresh || steam)) {
      throw new Error('Перезапустите FDZL, чтобы сменить папку после подключения к Steam.');
    }
    if (normalized !== directory) await requireGameStopped();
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
    const video = { enabled: options?.video?.enabled === true,
      output: options?.video?.output === 'windowed' ? 'windowed' : 'fullscreen',
      size: typeof options?.video?.size === 'string' ? options.video.size : '' };
    if (video.enabled) desktop.resolveMode(video.size);
    const hotkey = options?.reshadeHotkey;
    const nvidiaChange = options?.nvidia;
    const nextOptions = { profile, parameters, additionalMods, threads, nvidia: launchOptions.nvidia, splash: options?.splash === true,
      pause: options?.pause === true, video, noBenchmark: options?.noBenchmark === true,
      crosshairEnabled: options?.crosshairEnabled === true,
      launcherAdmin: options?.launcherAdmin === true,
      trayOnClose: options?.trayOnClose === true, trayOnMinimize: options?.trayOnMinimize === true,
      trayOnLaunch: options?.trayOnLaunch === true,
      repairBattleye: options?.repairBattleye === true,
      reshadeFix: options?.reshadeFix === true,
      reshadeHotkey: hotkey ?? launchOptions.reshadeHotkey,
      scriptDebug: options?.scriptDebug === true, runAsAdmin: options?.runAsAdmin === true };
    const reshadeInstalled = typeof options?.reshadeInstalled === 'boolean' ? options.reshadeInstalled : undefined;
    if (reshadeInstalled === false) nextOptions.reshadeFix = false;
    const nextCrosshair = availableDesign(crosshair, nextOptions.reshadeFix);
    if (nextCrosshair !== crosshair && await gameFilesInUse()) {
      throw new Error(strings.crosshairModeLocked[0]);
    }
    await mkdir(path.dirname(configPath()), { recursive: true });
    if (hotkey !== undefined || reshadeInstalled !== undefined || typeof options?.dayzControls?.lean === 'boolean' || typeof options?.dayzControls?.mouse === 'boolean') {
      await requireGameStopped();
    }
    await saveProfileControls(profileFolder, profileUser, path.join(app.getPath('userData'), 'dayz-profile-backup.json'),
      options?.dayzControls, async () => {
        if (reshadeInstalled === true) await installReshade(normalized, path.join(crosshairResources(), 'fix'));
        else if (reshadeInstalled === false) await uninstallReshade(normalized);
        const restoreHotkey = hotkey === undefined ? null : await writeHotkey(normalized, hotkey);
        try {
          if (nvidiaChange !== undefined) {
            nvidia.apply(nvidiaChange);
            nextOptions.nvidia = { latency: nvidiaChange.smooth ? 2 : nvidiaChange.latency, smooth: nvidiaChange.smooth };
          }
          await replaceCrosshairFile(configPath(), JSON.stringify({ directory: normalized, launchOptions: nextOptions }));
        } catch (error) {
          await restoreHotkey?.();
          throw error;
        }
      });
    const previous = crosshairSession(crosshair, launchOptions.crosshairEnabled);
    const fixChanged = Boolean(launchOptions.reshadeFix) !== nextOptions.reshadeFix ||
      normalized !== directory && nextOptions.reshadeFix;
    const enabledChanged = Boolean(launchOptions.crosshairEnabled) !== nextOptions.crosshairEnabled;
    const modeChanged = nextCrosshair !== crosshair;
    launchOptions = nextOptions;
    directory = normalized;
    if (modeChanged) {
      crosshair = nextCrosshair;
      await replaceCrosshairFile(crosshairFile, JSON.stringify(crosshair))
        .catch(error => console.warn('FDZL crosshair:', error.message));
    }
    const crosshairNotice = fixChanged || enabledChanged || modeChanged ? await updateCrosshairSession(previous, fixChanged) : '';
    return { directory, launchOptions, crosshairNotice, reshadeState: await reshadeState().catch(() => null) };
  }));

  handle('catalog', () => {
    if (!refresh) {
      let client;
      let clientError;
      try { client = getSteam(); } catch (error) { clientError = error; }
      modRequests.clear();
      verified.clear();
      let latest = [];
      let reference = [];
      const showEarlyResults = ![...catalog.values()].some(row => !row.offline);
      let lastProgress = 0;
      const publishProgress = () => {
        if (!showEarlyResults || window.isDestroyed() || Date.now() - lastProgress < 1200) return;
        const rows = catalogWithReference(latest, reference, verified, true);
        if (!rows.length) return;
        lastProgress = Date.now();
        window.webContents.send('catalog-progress', selectCatalog(rows, true));
      };
      const referenceRequest = readReference().then(rows => {
        reference = client ? rows : rows.map(row => ({ ...row, provisional: Number.isInteger(row.queryPort) && row.queryPort > 0 && row.queryPort <= 65535 }));
        referenceById = new Map(rows.map(row => [row.id, row]));
        publishProgress();
        return reference;
      });
      const stream = client ? client.catalog(rows => {
        latest = rows;
        publishProgress();
      }, referenceRequest,
        () => automaticPing?.signal) : Promise.reject(clientError);
      refresh = stream.catch(async error => {
        await referenceRequest;
        if (!reference.some(row => row.provisional)) throw error;
        return { rows: latest, partial: true };
      }).then(async result => {
        await referenceRequest;
        if (!result.rows.length && !showEarlyResults && result.partial) {
          return { rows: [...catalog.values()].map(({ workshopMods, mods, ...row }) => row), partial: true,
            steamAvailable: Boolean(client) };
        }
        const rows = selectCatalog(catalogWithReference(result.rows, reference, verified, false), true);
        if (result.rows.length && rows.some(row => !row.offline)) {
          await writeFile(catalogFile + '.tmp', JSON.stringify(rows.map(row => {
            const mods = row.modded && cachedMods(catalog.get(row.id));
            return stampSeen(mods ? { ...row, workshopMods: mods } : row);
          })), 'utf8')
            .then(() => rename(catalogFile + '.tmp', catalogFile)).catch(() => {});
        }
        return { rows, partial: result.partial, steamAvailable: Boolean(client) };
      }).finally(() => {
        refresh = null;
      });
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
  handle('cancel-visible-pings', cancelVisiblePings);
  handle('server-ping', async (id, queryPort) => {
    if (!window.isVisible() || window.isMinimized() ||
        (!(automaticPing && canAutomaticallyPing()) && !window.isFocused())) return { paused: true };
    // A tab can be closed while a manual refresh or join still needs its own verification.
    visiblePing ??= { controller: new AbortController(), requests: new Map() };
    const { controller: { signal }, requests } = visiblePing;
    const server = getServer(id);
    if (server.queryPort !== queryPort) return null;
    const updated = await verifyServer(server, signal, requests);
    if (signal.aborted) return { paused: true };
    const { players, slots, queue, password, ping, pingSource, time } = updated;
    return { name: updated.name, players, slots, queue, password, ping, pingSource, time,
      offline: Boolean(updated.offline), provisional: Boolean(updated.provisional) };
  });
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

  handle('workshop-pause', paused => {
    const client = getSteam();
    if (typeof paused !== 'boolean' || !client.suspendDownloads) throw new Error('Пауза недоступна в этой версии Steam.');
    client.suspendDownloads(client.workshop, paused);
    client.downloadsPaused = paused;
    return paused;
  });
  handle('workshop-state', () => {
    if (!steam) return null;
    const items = steam.subscriptions().map(id => {
      const flags = steam.state(steam.workshop, BigInt(id));
      const updating = Boolean(flags & (16 | 32));
      return { id, updating, progress: updating ? steam.modDownloadProgress(id) : null };
    });
    return { items, paused: Boolean(steam.downloadsPaused) };
  });

  handle('library', async () => {
    let client;
    try { client = getSteam(); } catch (error) { if (!localWorkshopRoot()) throw error; }
    const states = client ? client.subscriptions().map(id => client.modState({ id })) : await localWorkshopLibrary(localWorkshopRoot());
    const names = new Map();
    for (const { mods } of remembered.values()) for (const mod of mods) if (mod.name) names.set(mod.id, mod.name);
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
      return { ...data, name: name || names.get(state.id) || 'Workshop #' + state.id, installed: Boolean(directory),
        progress: state.updating ? client?.modDownloadProgress(state.id) : null };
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
      let started = Date.now();
      let stableSince = 0;
      let lastProgress;
      while (!window.isDestroyed() && Date.now() - started < 20 * 60_000) {
        const tick = Date.now();
        await sleep(650);
        if (steam.downloadsPaused) started += Date.now() - tick;
        if (window.isDestroyed()) break;
        const current = steam.modState({ id });
        if (mod.subscribed && !current.subscribed) return false;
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
  const workshopInfo = require('./workshop-info')();
  handle('mod-previews', workshopInfo.previews);
  handle('mod-info', workshopInfo.details);
  handle('workshop-all', (action, picked) => {
    const client = getSteam();
    if (action !== 'download' && action !== 'unsubscribe') throw new Error('Недопустимый запрос.');
    if (picked !== undefined && (action !== 'unsubscribe' || !Array.isArray(picked))) throw new Error('Недопустимый запрос.');
    const chosen = picked === undefined ? null : new Set(picked);
    return client.subscriptions().filter(id => (!chosen || chosen.has(id)) &&
      (action === 'download' ? client.download(client.workshop, BigInt(id), false) : client.unsubscribe(client.workshop, BigInt(id))));
  });

  handle('download', async id => {
    const server = await getLiveServer(id);
    const mods = await getMods(server);
    rememberServer(server, mods);
    const states = await installedStates(mods);
    for (const mod of states) if (!mod.installed) getSteam().queue(mod);
    return mods.map(mod => mod.id);
  });

  handle('workshop', async (serverId, modId) => {
    const mods = await getMods(getServer(serverId));
    if (!mods.some(mod => mod.id === modId)) throw new Error('Неизвестный мод Workshop.');
    await shell.openExternal('https://steamcommunity.com/sharedfiles/filedetails/?id=' + modId);
  });

  handle('join', async (id, password, picked) => {
    return launchGame(async () => {
      launchProgress('verifyingLaunchServer');
      const server = await getLiveServer(id);
      const required = picked == null ? await getMods(server) : null;
      if (required) rememberServer(server, required);
      return { server: server.password && !password ? null : server, mods: picked ?? required.map(mod => mod.id) };
    }, password);
  });
  handle('check-game-stopped', requireGameStopped);
  handle('reshade-state', () => reshadeState());
  handle('reshade-hotkey', () => launchOptions.reshadeHotkey ?? readHotkey(directory));
  handle('stop-dayz', stopGame);
  handle('resolve-direct', resolveDirect);
  handle('launch', async (address, picked) => {
    const target = address ? { ip: address.ip, port: address.port } : null;
    if (target) endpoint(target.ip, target.port);
    return launchGame(() => ({ server: target, mods: picked }), address?.password ?? '');
  });

  window.once('ready-to-show', () => window.show());
  await window.loadFile(path.join(__dirname, 'index.html'));
  await queueCrosshairSettings(async () => {
    if (!await gameFilesInUse()) await restoreCrosshairDll();
  });
  // Steam must not inherit the launcher's administrator rights either: games started by it would get them.
  startSteamIfNeeded(desktop.isAdmin() ? launchUnelevated : undefined).then(async started => {
    if (!directory) return;
    // Steam can take minutes to update or wait for a login, also when it was already starting before FDZL.
    for (let attempt = 0; attempt < 150; attempt++) {
      await sleep(2000);
      if (window.isDestroyed()) return;
      if (!attempt && !started && steam) return;
      try {
        getSteam();
        window.webContents.send('steam-ready');
        return;
      } catch {}
    }
  }).catch(error => console.warn('Steam startup:', error.message));
});

app.on('window-all-closed', () => app.quit());
process.once('exit', restoreDisplay);
app.on('will-quit', () => {
  restoreDisplay();
  if (!refresh && !modRequests.size) steam?.close();
});
