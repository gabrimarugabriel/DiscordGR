const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('get-shell-info');

contextBridge.exposeInMainWorld('electronAPI', {
  shellVersion: info.version,
  deviceId: info.deviceId,
  serverUrl: info.serverUrl,
  captureAudio: info.captureAudio, // 'excludeSelf' (som do PC sem a call) ou 'unsupported'
  windowsBuild: info.windowsBuild,
  setServerUrl: (url) => ipcRenderer.invoke('set-server-url', url),
  retryConnect: () => ipcRenderer.invoke('retry-connect'),
  getScreenSources: () => ipcRenderer.invoke('get-screen-sources'),
  selectScreenSource: (choice) => ipcRenderer.invoke('select-screen-source', choice)
});
