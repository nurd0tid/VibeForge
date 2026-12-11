const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibeforgeDesktop', {
  version: '0.1.0',
  openFolder: () => ipcRenderer.invoke('vibeforge:open-folder'),
  onUpdate: (callback) => {
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('vibeforge:update', listener);
    return () => ipcRenderer.removeListener('vibeforge:update', listener);
  },
  installUpdate: () => ipcRenderer.invoke('vibeforge:install-update'),
});
