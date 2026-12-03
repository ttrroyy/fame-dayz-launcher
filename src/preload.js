const { contextBridge, ipcRenderer } = require('electron');

async function request(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('fdzl', {
  window: (action, value) => request('window', action, value),
  onWindowMaximized: callback => ipcRenderer.on('window-maximized', (_event, value) => callback(value)),
  installation: () => request('installation'),
  displayModes: () => request('display-modes'),
  crosshair: () => request('crosshair'),
  onCrosshairChanged: callback => ipcRenderer.on('crosshair-changed', (_event, design) => callback(design)),
  crosshairModeLocked: () => request('crosshair-mode-locked'),
  gameBarStatus: refresh => request('gamebar-status', refresh === true),
  openGameBar: () => request('gamebar-open'),
  setCrosshair: design => request('set-crosshair', design),
  profileControls: () => request('profile-controls'),
  browseInstallation: () => request('browse-installation'),
  checkUpdates: () => request('check-updates'),
  downloadUpdate: () => request('download-update'),
  openReleases: () => request('open-releases'),
  setInstallation: (directory, options) => request('set-installation', directory, options),
  catalog: () => request('catalog'),
  onCatalogProgress: callback => ipcRenderer.on('catalog-progress', (_event, rows) => callback(rows)),
  cachedCatalog: () => request('cached-catalog'),
  onSteamReady: callback => ipcRenderer.on('steam-ready', () => callback()),
  mods: id => request('mods', id),
  modSummary: ids => request('mod-summary', ids),
  refreshServer: id => request('refresh-server', id),
  serverPing: (id, queryPort) => request('server-ping', id, queryPort),
  onAutomaticPing: callback => ipcRenderer.on('automatic-ping', (_event, allowed) => callback(allowed)),
  copyAddress: id => request('copy-address', id),
  library: () => request('library'),
  libraryAction: (action, id) => request('library-action', action, id),
  workshopAll: (action, picked) => request('workshop-all', action, picked),
  onWorkshopProgress: callback => ipcRenderer.on('workshop-progress', (_event, id, progress) => callback(id, progress)),
  download: id => request('download', id),
  workshop: (server, mod) => request('workshop', server, mod),
  join: (server, password, picked) => request('join', server, password, picked),
  launch: (address, mods) => request('launch', address, mods),
  checkGameStopped: () => request('check-game-stopped'),
  reshadeState: () => request('reshade-state'),
  reshadeHotkey: () => request('reshade-hotkey'),
  stopDayz: () => request('stop-dayz'),
  resolveDirect: address => request('resolve-direct', address),
  onLaunchProgress: callback => ipcRenderer.on('launch-progress', (_event, stage, detail) => callback(stage, detail)),
  onGameExited: callback => ipcRenderer.on('game-exited', () => callback()),
});
