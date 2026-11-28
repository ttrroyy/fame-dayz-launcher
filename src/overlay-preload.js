const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fdzlOverlay', {
  onDesign: callback => ipcRenderer.on('overlay-design', (_, design) => callback(design)),
});
