const { contextBridge, ipcRenderer } = require('electron');

// 暴露 API 给渲染进程
contextBridge.exposeInMainWorld('api', {
    getServerPort: () => ipcRenderer.invoke('get-port'),
    focusWindow: () => ipcRenderer.send('focus-window'),
    toggleDevTools: () => ipcRenderer.send('toggle-dev-tools'),
});
