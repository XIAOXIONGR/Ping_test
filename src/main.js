const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const express = require('express');
const fs = require('fs');

// 可选：通过环境变量指定用户数据目录（便于测试或多实例隔离），默认沿用 Electron 标准路径
if (process.env.PING_USER_DATA_DIR) {
    app.setPath('userData', path.resolve(process.env.PING_USER_DATA_DIR));
}

const dbPath = path.join(app.getPath('userData'), 'ping.db');
process.env.PING_DB_PATH = dbPath;

/** 必须在加载 database 模块前复制模板库，否则 SQLite 会先建空库导致无法覆盖 */
function ensureDatabaseFileSync() {
    if (fs.existsSync(dbPath)) {
        return;
    }
    try {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    } catch (e) {
        /* ignore */
    }
    const packagedSourcePath = process.resourcesPath ? path.join(process.resourcesPath, 'ping.db') : '';
    const devSourcePath = path.join(__dirname, '../ping.db');
    const finalSourcePath = packagedSourcePath && fs.existsSync(packagedSourcePath) ? packagedSourcePath : devSourcePath;
    if (!fs.existsSync(finalSourcePath)) {
        return;
    }
    try {
        fs.copyFileSync(finalSourcePath, dbPath);
    } catch (err) {
        console.error('复制 ping.db 失败:', err.message);
    }
}
ensureDatabaseFileSync();

const { loadIpList, pingIp, startPingLoop, stopPingLoop, getIpList } = require('./utils/ping');
const db = require('./db/database');
const status = require('./api/status');
const addIp = require('./api/addIp');
const batchAddIp = require('./api/batchAddIp');
const deleteIp = require('./api/deleteIp');
const batchDeleteIp = require('./api/batchDeleteIp');
const setStatus = require('./api/setStatus');
const updatePosition = require('./api/updatePosition');
const updateSize = require('./api/updateSize');
const { listAnnouncePres } = require('./api/listAnnouncePres');
const { listAnnouncePrePool } = require('./api/listAnnouncePrePool');
const { listAnnouncePrefix } = require('./api/listAnnouncePrefix');
const { listAnnouncePrefixPool } = require('./api/listAnnouncePrefixPool');
const { listAnnounceSuffix } = require('./api/listAnnounceSuffix');
const { listAnnounceSuffixPool } = require('./api/listAnnounceSuffixPool');
const { listAnnounceNumbers } = require('./api/listAnnounceNumbers');
const { listAnnounceDigits } = require('./api/listAnnounceDigits');
const { listAnnounceUnits } = require('./api/listAnnounceUnits');

// 日志设置
const logPath = path.join(app.getPath('userData'), 'app.log');
function log(message) {
    const timestamp = new Date().toISOString();
    try {
        fs.appendFileSync(logPath, `[${timestamp}] ${message}\n`);
    } catch (err) {
        console.error('Failed to write log:', err);
    }
}

function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[ch]));
}

// 处理 Squirrel 安装事件
if (require('electron-squirrel-startup')) {
    log('Squirrel 事件触发，退出应用程序');
    app.quit();
    return;
}

// 初始化 Express
const serverApp = express();
serverApp.use(express.json({ limit: '1mb' }));
serverApp.use(express.static(path.join(__dirname, '../public'), { index: false }));

log(`Database path: ${dbPath}`);

/** 后台初始化 ping：首轮探测不阻塞窗口显示 */
async function initializePing() {
    try {
        await loadIpList();
        log('IP 列表加载完成');
        await pingIp();
        log('初始 Ping IP 完成');
    } catch (err) {
        log(`初始化 Ping 失败: ${err.message}`);
    } finally {
        startPingLoop(30 * 1000);
    }
}

// 状态监控表格页面
serverApp.get('/', (req, res) => {
    db.all(`SELECT * FROM ping_records ORDER BY id DESC LIMIT 50`, (err, records) => {
        if (err) {
            log(`获取状态记录失败: ${err.message}`);
            res.status(500).send('获取状态记录失败');
            return;
        }
        let html = `
            <h1>IP 状态监控</h1>
            <table border="1">
                <tr>
                    <th>IP</th>
                    <th>编号</th>
                    <th>时间</th>
                    <th>占用状态</th>
                    <th>在线</th>
                    <th>延迟 (ms)</th>
                </tr>`;
        (records || []).forEach((record) => {
            const ipItem = getIpList().find((item) => item.ip === record.ip);
            const number = ipItem ? ipItem.number : '-';
            const statusText = record.status === 1 ? '使用中' : record.status === 2 ? '维修中' : '空闲中';
            const onlineText = record.online === 1 ? '在线' : record.online === 0 ? '离线' : '-';
            html += `
                <tr>
                    <td>${escapeHtml(record.ip)}</td>
                    <td>${escapeHtml(number)}</td>
                    <td>${escapeHtml(record.timestamp)}</td>
                    <td>${statusText}</td>
                    <td>${onlineText}</td>
                    <td>${escapeHtml(record.latency == null ? '-' : record.latency)}</td>
                </tr>`;
        });
        html += `</table>`;
        res.type('html').send(html);
    });
});

// API 路由
serverApp.get('/status', status);
serverApp.post('/add-ip', addIp);
serverApp.post('/batch-add-ip', batchAddIp);
serverApp.post('/delete-ip', deleteIp);
serverApp.post('/batch-delete-ip', batchDeleteIp);
serverApp.post('/set-status', setStatus);
serverApp.post('/update-position', updatePosition);
serverApp.post('/update-size', updateSize);
serverApp.get('/announce-pres', listAnnouncePres);
serverApp.get('/announce-pre-pool', listAnnouncePrePool);
serverApp.get('/announce-prefix', listAnnouncePrefix);
serverApp.get('/announce-prefix-pool', listAnnouncePrefixPool);
serverApp.get('/announce-suffix', listAnnounceSuffix);
serverApp.get('/announce-suffix-pool', listAnnounceSuffixPool);
serverApp.get('/announce-numbers', listAnnounceNumbers);
serverApp.get('/announce-digits', listAnnounceDigits);
serverApp.get('/announce-units', listAnnounceUnits);

let httpServer = null;

function startServer() {
    return new Promise((resolve, reject) => {
        // 仅绑定本机回环地址，避免局域网其他设备调用管理接口
        const server = serverApp.listen(0, '127.0.0.1', () => {
            httpServer = server;
            const port = server.address().port;
            log(`服务器启动: http://127.0.0.1:${port}`);
            global.serverPort = port;
            resolve(port);
        });
        server.on('error', (err) => {
            log(`服务器启动失败: ${err.message}`);
            reject(err);
        });
    });
}

// IPC 处理器：全局只注册一次，避免重复创建窗口时报错
ipcMain.handle('get-port', () => global.serverPort);

ipcMain.on('focus-window', () => {
    const win = BrowserWindow.getFocusedWindow() || (global.mainWindow && !global.mainWindow.isDestroyed() ? global.mainWindow : null);
    if (!win) return;
    if (!win.isFocused()) win.focus();
    win.webContents.focus();
});

ipcMain.on('toggle-dev-tools', () => {
    const win = BrowserWindow.getFocusedWindow() || (global.mainWindow && !global.mainWindow.isDestroyed() ? global.mainWindow : null);
    if (!win) return;
    if (win.webContents.isDevToolsOpened()) win.webContents.closeDevTools();
    else win.webContents.openDevTools();
});

// ---------------- 下机播报独立悬浮窗（置顶于桌面上层） ----------------
const DOWN_LOG_WINDOW_WIDTH = 320;
const DOWN_LOG_WINDOW_HEIGHT = 500;
let downLogWindow = null;
/** 由主窗口同步过来的下机播报状态：{ enabled, entries: [{ id, number, ts }] } */
let downLogState = { enabled: true, entries: [] };
let downLogPositionTimer = null;

function downLogPositionFile() {
    return path.join(app.getPath('userData'), 'downlog-window.json');
}

/** 读取上次拖动保存的位置，若已不在任何显示器可见区域内则放弃（换屏后回到默认右上角） */
function loadDownLogPosition() {
    try {
        const raw = fs.readFileSync(downLogPositionFile(), 'utf8');
        const pos = JSON.parse(raw);
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
            const visible = screen.getAllDisplays().some((display) => {
                const area = display.workArea;
                return (
                    pos.x + DOWN_LOG_WINDOW_WIDTH > area.x &&
                    pos.x < area.x + area.width &&
                    pos.y + 40 > area.y &&
                    pos.y < area.y + area.height
                );
            });
            if (visible) return { x: Math.round(pos.x), y: Math.round(pos.y) };
        }
    } catch (_) {}
    return null;
}

function saveDownLogPosition() {
    if (!downLogWindow || downLogWindow.isDestroyed()) return;
    try {
        const [x, y] = downLogWindow.getPosition();
        fs.writeFileSync(downLogPositionFile(), JSON.stringify({ x, y }));
    } catch (_) {}
}

function createDownLogWindow() {
    if (downLogWindow && !downLogWindow.isDestroyed()) return downLogWindow;
    const primaryArea = screen.getPrimaryDisplay().workArea;
    const pos = loadDownLogPosition() || {
        x: primaryArea.x + primaryArea.width - DOWN_LOG_WINDOW_WIDTH - 6,
        y: primaryArea.y + 6,
    };
    const win = new BrowserWindow({
        x: pos.x,
        y: pos.y,
        width: DOWN_LOG_WINDOW_WIDTH,
        height: DOWN_LOG_WINDOW_HEIGHT,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        focusable: true,
        show: false,
        title: '下机播报',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js'),
            webSecurity: true,
            backgroundThrottling: false,
            spellcheck: false,
        },
    });
    // 始终置顶（含覆盖其他应用窗口之上）
    try {
        win.setAlwaysOnTop(true, 'screen-saver');
    } catch (_) {
        win.setAlwaysOnTop(true);
    }
    win.setSkipTaskbar(true);

    win.loadFile(path.join(__dirname, '../public/downlog.html')).catch((err) => {
        log(`Failed to load downlog.html: ${err.message}`);
    });
    win.once('ready-to-show', () => {
        if (downLogState.enabled && !win.isDestroyed()) {
            win.showInactive();
            log('下机播报悬浮窗已显示');
        }
    });
    win.webContents.on('did-fail-load', (_event, code, desc) => {
        log(`下机播报悬浮窗加载失败: ${code} ${desc}`);
    });
    win.webContents.on('did-finish-load', () => {
        if (!win.isDestroyed()) win.webContents.send('down-log-state', downLogState);
    });
    win.webContents.on('render-process-gone', (event, details) => {
        log(`Down log window renderer gone: ${JSON.stringify(details)}`);
    });

    const scheduleSavePosition = () => {
        if (downLogPositionTimer) clearTimeout(downLogPositionTimer);
        downLogPositionTimer = setTimeout(saveDownLogPosition, 250);
    };
    win.on('move', scheduleSavePosition);
    win.on('moved', saveDownLogPosition);
    // 拖动中窗口失焦（如异常丢失 pointerup）时结束拖动，避免窗口一直跟随光标
    win.on('blur', stopDownLogDrag);
    win.on('closed', () => {
        stopDownLogDrag();
        if (downLogWindow === win) downLogWindow = null;
    });

    downLogWindow = win;
    log('下机播报悬浮窗已创建（置顶）');
    return win;
}

function showDownLogWindow() {
    const win = createDownLogWindow();
    if (win.isDestroyed()) return;
    if (win.webContents.isLoading()) return; // ready-to-show 时按 downLogState.enabled 显示
    if (!win.isVisible()) win.showInactive();
    try {
        win.setAlwaysOnTop(true, 'screen-saver');
    } catch (_) {
        win.setAlwaysOnTop(true);
    }
}

function hideDownLogWindow() {
    stopDownLogDrag();
    if (downLogWindow && !downLogWindow.isDestroyed() && downLogWindow.isVisible()) {
        downLogWindow.hide();
    }
}

ipcMain.handle('down-log-get-state', () => downLogState);

ipcMain.on('down-log-sync', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    const enabled = payload.enabled !== false;
    const entries = Array.isArray(payload.entries)
        ? payload.entries.slice(0, 200).map((e) => ({
              id: e && e.id != null ? String(e.id) : '',
              number: e && e.number != null ? String(e.number) : '',
              ts: Number(e && e.ts) || Date.now(),
          }))
        : [];
    downLogState = { enabled, entries };
    if (enabled) showDownLogWindow();
    else hideDownLogWindow();
    if (downLogWindow && !downLogWindow.isDestroyed()) {
        downLogWindow.webContents.send('down-log-state', downLogState);
    }
});

ipcMain.on('down-log-action', (_event, action) => {
    if (!action || typeof action !== 'object') return;
    if (action.type === 'hide') hideDownLogWindow();
    if (global.mainWindow && !global.mainWindow.isDestroyed()) {
        global.mainWindow.webContents.send('down-log-action', action);
    }
});

// 下机播报悬浮窗：无背景框后，空白/间隙区域鼠标穿透到桌面；forward 让渲染进程仍能收到 mousemove 以判断是否悬停在标题栏或记录上
let downLogDragging = false;
let downLogDragTimer = null;
const DOWN_LOG_DRAG_POLL_MS = 16;

function stopDownLogDrag() {
    if (!downLogDragging) return;
    downLogDragging = false;
    if (downLogDragTimer) {
        clearInterval(downLogDragTimer);
        downLogDragTimer = null;
    }
    saveDownLogPosition();
}

ipcMain.on('down-log-mouse-passthrough', (_event, ignore) => {
    if (downLogDragging) return; // 拖动过程中禁止开启穿透，否则会丢失指针事件
    if (downLogWindow && !downLogWindow.isDestroyed()) {
        downLogWindow.setIgnoreMouseEvents(!!ignore, { forward: true });
    }
});

// 下机播报悬浮窗拖动：透明 + 鼠标穿透窗口下 CSS 的 -webkit-app-region: drag 在 Windows 上不可靠；
// 渲染进程用 pointer capture 只负责发 start / end 信号，主进程轮询系统光标位置按位移移动窗口。
// 不采用渲染进程事件里的 screenX/screenY（窗口移动过程中该值可能滞后，导致位移叠加、窗口越拖越大），
// 并且每次都用 setBounds 显式带上固定宽高，保证拖动时窗口尺寸恒定。
function startDownLogDrag() {
    const win = downLogWindow;
    if (!win || win.isDestroyed()) return;
    if (downLogDragging) stopDownLogDrag();
    const startCursor = screen.getCursorScreenPoint();
    const [startX, startY] = win.getPosition();
    let lastX = startX;
    let lastY = startY;
    downLogDragging = true;
    try {
        win.setIgnoreMouseEvents(false);
    } catch (_) {}
    downLogDragTimer = setInterval(() => {
        if (!downLogDragging) return;
        const w = downLogWindow;
        if (!w || w.isDestroyed() || w !== win) {
            stopDownLogDrag();
            return;
        }
        const cur = screen.getCursorScreenPoint();
        const x = Math.round(startX + (cur.x - startCursor.x));
        const y = Math.round(startY + (cur.y - startCursor.y));
        if (x === lastX && y === lastY) return;
        lastX = x;
        lastY = y;
        try {
            w.setBounds({ x, y, width: DOWN_LOG_WINDOW_WIDTH, height: DOWN_LOG_WINDOW_HEIGHT });
        } catch (_) {}
    }, DOWN_LOG_DRAG_POLL_MS);
}

ipcMain.on('down-log-drag', (_event, payload) => {
    const win = downLogWindow;
    if (!win || win.isDestroyed() || !payload || typeof payload !== 'object') return;
    const phase = payload.phase;
    if (phase === 'start') {
        startDownLogDrag();
        return;
    }
    if (phase === 'end') {
        stopDownLogDrag();
    }
});

function createWindow() {
    const win = new BrowserWindow({
        width: 800,
        height: 600,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js'),
            webSecurity: true,
            enableRemoteModule: false,
            backgroundThrottling: false,
            spellcheck: false,
        },
        show: false,
        frame: true,
        focusable: true,
        alwaysOnTop: false,
        backgroundColor: '#ffffff',
        hasShadow: true,
        thickFrame: true,
    });

    // 加载 index.html
    const indexPath = path.join(__dirname, '../public/index.html');
    log(`Loading file: ${indexPath}`);
    win.loadFile(indexPath).catch((err) => {
        log(`Failed to load index.html: ${err.message}`);
        console.error('Failed to load index.html:', err);
    });

    // 窗口准备好后显示
    win.once('ready-to-show', () => {
        win.show();
        win.focus();
        win.webContents.focus();
    });

    // 添加窗口焦点管理
    win.on('focus', () => {
        if (!win.isDestroyed()) win.webContents.send('window-focused');
        if (!win.isDestroyed()) win.webContents.focus();
    });

    win.on('blur', () => {
        if (!win.isDestroyed()) win.webContents.send('window-blurred');
    });

    // 主窗口关闭时一并关闭下机播报悬浮窗，避免残留窗口导致应用无法退出
    win.on('closed', () => {
        if (global.mainWindow === win) global.mainWindow = null;
        if (downLogWindow && !downLogWindow.isDestroyed()) {
            downLogWindow.destroy();
        }
    });

    // 捕获渲染错误
    win.webContents.on('render-process-gone', (event, details) => {
        log(`Render process crashed: ${JSON.stringify(details)}`);
    });

    // 保存窗口引用
    global.mainWindow = win;

    return win;
}

app.whenReady().then(async () => {
    try {
        await startServer();
        // 先显示窗口，首轮 ping 在后台执行，避免离线机器多时首屏迟迟不出现
        createWindow();
        initializePing().catch((err) => log(`后台 Ping 初始化异常: ${err.message}`));
    } catch (err) {
        log(`主进程错误: ${err.message}`);
        console.error('Main process error:', err);
    }

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('quit', () => {
    stopPingLoop();
    if (httpServer) {
        try {
            httpServer.close(() => {
                log('服务器已关闭');
            });
        } catch (_) {}
        httpServer = null;
    }
    db.close((err) => {
        if (err) {
            log(`数据库关闭失败: ${err.message}`);
        } else {
            log('数据库已关闭');
        }
    });
});
