const { contextBridge, ipcRenderer } = require('electron');

async function request(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('fdzl', {
  window: action => ipcRenderer.invoke('window', action),
  installation: () => request('installation'),
  setInstallation: directory => request('set-installation', directory),
  catalog: () => request('catalog'),
  onCatalogProgress: callback => ipcRenderer.on('catalog-progress', (_event, rows) => callback(rows)),
  mods: id => request('mods', id),
  download: id => request('download', id),
  workshop: (server, mod) => request('workshop', server, mod),
  join: (server, password) => request('join', server, password),
});
