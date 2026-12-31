const express = require('express');
const path = require('path');
const db = require('./db/database');
const { loadIpList, pingIp, startPingLoop, stopPingLoop, getIpList } = require('./utils/ping');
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

const app = express();

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '../public'), { index: false }));

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

// 初始化 IP 列表和定时 ping（串行循环，异常不会产生未处理的 Promise 拒绝）
async function initializePing() {
  try {
    await loadIpList();
    await pingIp();
  } catch (err) {
    console.error('初始化 Ping 失败:', err.message);
  } finally {
    startPingLoop(30 * 1000);
  }
}
initializePing();

// 状态监控表格页面
app.get('/', (req, res) => {
  db.all(`SELECT * FROM ping_records ORDER BY id DESC LIMIT 50`, (err, records) => {
    if (err) {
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
app.get('/status', status);
app.post('/add-ip', addIp);
app.post('/batch-add-ip', batchAddIp);
app.post('/delete-ip', deleteIp);
app.post('/batch-delete-ip', batchDeleteIp);
app.post('/set-status', setStatus);
app.post('/update-position', updatePosition);
app.post('/update-size', updateSize);
app.get('/announce-pres', listAnnouncePres);
app.get('/announce-pre-pool', listAnnouncePrePool);
app.get('/announce-prefix', listAnnouncePrefix);
app.get('/announce-prefix-pool', listAnnouncePrefixPool);
app.get('/announce-suffix', listAnnounceSuffix);
app.get('/announce-suffix-pool', listAnnounceSuffixPool);
app.get('/announce-numbers', listAnnounceNumbers);
app.get('/announce-digits', listAnnounceDigits);
app.get('/announce-units', listAnnounceUnits);

// 仅监听本机回环地址，避免局域网设备直接调用管理接口
const server = app.listen(3000, '127.0.0.1', () => {
  console.log('状态监控页面运行在 http://localhost:3000');
  console.log('状态 API 运行在 http://localhost:3000/status');
  console.log('前端页面运行在 http://localhost:3000/index.html');
});

server.on('error', (err) => {
  console.error('服务器启动失败:', err.message);
});

process.on('SIGINT', () => {
  stopPingLoop();
  server.close(() => {
    db.close((err) => {
      if (err) console.error('关闭数据库失败:', err);
      console.log('数据库已关闭');
      process.exit(0);
    });
  });
});
