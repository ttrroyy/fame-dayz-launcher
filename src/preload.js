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
  setInstallation: (directory, options) => request('set-installation', directory, options),
  catalog: () => request('catalog'),
  onCatalogProgress: callback => ipcRenderer.on('catalog-progress', (_event, rows) => callback(rows)),
  mods: id => request('mods', id),
  modSummary: ids => request('mod-summary', ids),
  refreshServer: id => request('refresh-server', id),
  library: () => request('library'),
  libraryAction: (action, id) => request('library-action', action, id),
  download: id => request('download', id),
  workshop: (server, mod) => request('workshop', server, mod),
  join: (server, password) => request('join', server, password),
});
