const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vibeforgeDesktop', {
  openFolder: () => ipcRenderer.invoke('vibeforge:open-folder'),
  dockerInventory: (request) => ipcRenderer.invoke('vibeforge:docker-inventory', request),
  // Track D (Docker Workbench)
  dockerWorkbench: (request) => ipcRenderer.invoke('vibeforge:docker-workbench', request),
  dockerStream: (request) => ipcRenderer.invoke('vibeforge:docker-stream', request),
  onDockerStream: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('vibeforge:docker-stream-event', listener);
    return () => ipcRenderer.removeListener('vibeforge:docker-stream-event', listener);
  },
  sampleResources: () => ipcRenderer.invoke('vibeforge:resource-sample'),
  setNativeTheme: (theme) => ipcRenderer.invoke('vibeforge:native-theme', theme),
  design: (request) => ipcRenderer.invoke('vibeforge:design', request),
  // Track A (.fig import): the path comes from the File the user picked, never from page script.
  figImport: (file, request) => {
    const filePath = file instanceof File ? require('electron').webUtils.getPathForFile(file) : '';
    if (!filePath) return Promise.resolve({ error: 'Choose a .fig file saved on this computer.' });
    return ipcRenderer.invoke('vibeforge:fig-import', { action: 'import', jobId: request?.jobId, location: request?.location, filePath });
  },
  figImportCancel: (jobId) => ipcRenderer.invoke('vibeforge:fig-import', { action: 'cancel', jobId }),
  onFigImportProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('vibeforge:fig-import-progress', listener);
    return () => ipcRenderer.removeListener('vibeforge:fig-import-progress', listener);
  },
  flutterBuilder: (request) => ipcRenderer.invoke('vibeforge:flutter-builder', request),
  flutterDevices: (request) => ipcRenderer.invoke('vibeforge:flutter-devices', request),
  apiWorkbench: (request) => ipcRenderer.invoke('vibeforge:api-workbench', request),
  flutterWebPreview: (request) => ipcRenderer.invoke('vibeforge:flutter-web-preview', request),
  // Track F (Setup / Environment Center)
  environment: (request) => ipcRenderer.invoke('vibeforge:environment', request),
  // Settings: replace an encryption key that can no longer be unlocked (two steps, see server-secret-key.cjs).
  resetSecretKey: (request) => ipcRenderer.invoke('vibeforge:reset-secret-key', request),
  captureRegion: (request) => ipcRenderer.invoke('vibeforge:capture-region', request),
  onUpdate: (callback) => {
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('vibeforge:update', listener);
    return () => ipcRenderer.removeListener('vibeforge:update', listener);
  },
  onUpdateProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('vibeforge:update-progress', listener);
    return () => ipcRenderer.removeListener('vibeforge:update-progress', listener);
  },
  updateLater: () => ipcRenderer.send('vibeforge:update-later'),
  installUpdate: () => ipcRenderer.invoke('vibeforge:install-update'),
  setRecentFolders: (folders) => ipcRenderer.send('vibeforge:recent-folders', folders),
  onCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('vibeforge:command', listener);
    return () => ipcRenderer.removeListener('vibeforge:command', listener);
  },
});
