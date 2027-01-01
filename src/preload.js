const { contextBridge, ipcRenderer } = require('electron');

/** 订阅主进程推送并返回取消订阅函数 */
function subscribe(channel, callback) {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => {
        try {
            callback(payload);
        } catch (err) {
            console.error(`[preload] ${channel} handler error:`, err);
        }
    };
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
}

// 暴露 API 给渲染进程
contextBridge.exposeInMainWorld('api', {
    getServerPort: () => ipcRenderer.invoke('get-port'),
    focusWindow: () => ipcRenderer.send('focus-window'),
    toggleDevTools: () => ipcRenderer.send('toggle-dev-tools'),

    // 下机播报独立悬浮窗
    syncDownLog: (payload) => ipcRenderer.send('down-log-sync', payload),
    getDownLogState: () => ipcRenderer.invoke('down-log-get-state'),
    onDownLogState: (callback) => subscribe('down-log-state', callback),
    sendDownLogAction: (action) => ipcRenderer.send('down-log-action', action),
    onDownLogAction: (callback) => subscribe('down-log-action', callback),
    setDownLogMousePassthrough: (ignore) => ipcRenderer.send('down-log-mouse-passthrough', !!ignore),
    sendDownLogDrag: (payload) => ipcRenderer.send('down-log-drag', payload),
});
