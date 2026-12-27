const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tvoverlay', {
  onData: (cb) => ipcRenderer.on('overlay-data', (_e, d) => cb(d)),
  onPad: (cb) => ipcRenderer.on('overlay-pad', (_e, m) => cb(m)),
  onStart: (cb) => ipcRenderer.on('overlay-start', () => cb()),
  onClose: (cb) => ipcRenderer.on('overlay-close', () => cb()),
  ready: () => ipcRenderer.send('overlay-ready'),
  resume: () => ipcRenderer.send('overlay-resume'),
  exit: () => ipcRenderer.send('overlay-exit'),
  home: () => ipcRenderer.send('overlay-home'),
});
