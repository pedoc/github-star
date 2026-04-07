const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopShell', {
  isElectron: true,
  openExternal: (url) => ipcRenderer.invoke('open-external', url)
});
