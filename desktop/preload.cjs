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
  setRecentFolders: (folders) => ipcRenderer.send('vibeforge:recent-folders', folders),
  onCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('vibeforge:command', listener);
    return () => ipcRenderer.removeListener('vibeforge:command', listener);
  },
});
