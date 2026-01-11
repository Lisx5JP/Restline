const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('controlAPI', {
  getState: () => ipcRenderer.invoke('get-state'),
  onState: (callback) => ipcRenderer.on('state', (_event, state) => callback(state)),
  setMinutes: (minutes, shouldStart) => ipcRenderer.send('control-set-minutes', minutes, shouldStart),
  start: () => ipcRenderer.send('control-start'),
  pause: () => ipcRenderer.send('control-pause'),
  reset: () => ipcRenderer.send('control-reset'),
  close: () => ipcRenderer.send('control-close'),
  onError: (callback) => ipcRenderer.on('prompt-error', (_event, message) => callback(message)),
});
