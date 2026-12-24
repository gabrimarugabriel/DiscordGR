const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('get-shell-info');
const saved = ipcRenderer.sendSync('session-get');

contextBridge.exposeInMainWorld('electronAPI', {
  shellVersion: info.version,
  deviceId: info.deviceId,
  serverUrl: info.serverUrl,
  captureAudio: info.captureAudio, // 'excludeSelf' (som do PC sem a call) ou 'unsupported'
  windowsBuild: info.windowsBuild,
  savedSession: saved,
  saveSession: (data) => ipcRenderer.send('session-set', data),
  setServerUrl: (url) => ipcRenderer.invoke('set-server-url', url),
  retryConnect: () => ipcRenderer.invoke('retry-connect'),
  getScreenSources: () => ipcRenderer.invoke('get-screen-sources'),
  selectScreenSource: (choice) => ipcRenderer.invoke('select-screen-source', choice)
});
