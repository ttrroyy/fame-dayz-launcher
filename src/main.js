const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const { mkdir, readFile, writeFile, stat } = require('node:fs/promises');
const path = require('node:path');
const Steam = require('./steam');
const { findDayz, validInstall } = require('./install');
const { launchArguments } = require('./domain');

let window;
let directory;
let steam;
let refresh;
let launched;
let catalog = new Map();
const modRequests = new Map();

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
  directory = await validInstall(saved?.directory) ? saved.directory : await findDayz();
  window = new BrowserWindow({
    width: 1320, height: 820, minWidth: 850, minHeight: 580,
    frame: false, backgroundColor: '#101011', show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true,
      contextIsolation: true, nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());

  handle('window', action => {
    if (action === 'minimize') window.minimize();
    if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
    if (action === 'close') window.close();
  });
  handle('installation', () => directory);
  handle('set-installation', async input => {
    if (refresh) throw new Error('Дождитесь окончания обновления серверов.');
    if (steam) throw new Error('Перезапустите FDZL, чтобы сменить папку после подключения к Steam.');
    const next = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/u, '$1') : '';
    if (!await validInstall(next)) throw new Error('Выберите папку, содержащую DayZ_x64.exe, DayZ_BE.exe и steam_api64.dll.');
    const normalized = path.normalize(next);
    await mkdir(path.dirname(configPath()), { recursive: true });
    await writeFile(configPath(), JSON.stringify({ directory: normalized }), 'utf8');
    directory = normalized;
    return directory;
  });

  handle('catalog', () => {
    if (!refresh) {
      const client = getSteam();
      modRequests.clear();
      refresh = client.catalog(rows => {
        for (const row of rows) catalog.set(row.id, row);
        if (!window.isDestroyed()) window.webContents.send('catalog-progress', rows);
      }).then(result => {
        catalog = new Map(result.rows.map(row => [row.id, row]));
        return result;
      }).finally(() => { refresh = null; });
    }
    return refresh;
  });

  handle('mods', async id => {
    const mods = await getMods(getServer(id));
    return mods.map(mod => {
      const { directory, ...state } = getSteam().modState(mod);
      return { ...state, installed: Boolean(directory) };
    });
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

  handle('join', async (id, password) => {
    const activeSteam = getSteam();
    const server = getServer(id);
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
    const args = launchArguments(server, modPaths, password);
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
