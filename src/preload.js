const { contextBridge, ipcRenderer } = require('electron');

async function request(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('fdzl', {
  window: action => ipcRenderer.invoke('window', action),
  onWindowMaximized: callback => ipcRenderer.on('window-maximized', (_event, value) => callback(value)),
  installation: () => request('installation'),
  displayModes: () => request('display-modes'),
  crosshair: () => request('crosshair'),
  setCrosshair: design => request('set-crosshair', design),
  crosshairAdmin: () => request('crosshair-admin'),
  profileControls: () => request('profile-controls'),
  browseInstallation: () => request('browse-installation'),
  checkUpdates: () => request('check-updates'),
  openReleases: () => request('open-releases'),
  setInstallation: (directory, options) => request('set-installation', directory, options),
  catalog: () => request('catalog'),
  cachedCatalog: () => request('cached-catalog'),
  onCatalogProgress: callback => ipcRenderer.on('catalog-progress', (_event, rows) => callback(rows)),
  onSteamReady: callback => ipcRenderer.on('steam-ready', () => callback()),
  mods: id => request('mods', id),
  modSummary: ids => request('mod-summary', ids),
  refreshServer: id => request('refresh-server', id),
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
  stopDayz: () => request('stop-dayz'),
  resolveDirect: address => request('resolve-direct', address),
  onLaunchProgress: callback => ipcRenderer.on('launch-progress', (_event, stage) => callback(stage)),
});
