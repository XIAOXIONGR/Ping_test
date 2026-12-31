const db = require('../db/database');
const { loadIpList, triggerPing } = require('../utils/ping');

function isValidIPv4(raw) {
  const m = String(raw).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return m.slice(1).every((part) => Number(part) >= 0 && Number(part) <= 255);
}

async function addIp(req, res) {
  const body = req.body || {};
  const ip = String(body.ip == null ? '' : body.ip).trim();
  const number = String(body.number == null ? '' : body.number).trim();

  if (!ip || !number) {
    return res.status(400).json({ error: 'IP 和编号不能为空' });
  }
  if (!isValidIPv4(ip)) {
    return res.status(400).json({ error: 'IP 格式无效' });
  }
  if (number.length > 64) {
    return res.status(400).json({ error: '编号过长（最多 64 个字符）' });
  }

  try {
    await db.withTransaction(async () => {
      const existing = await db.getAsync(`SELECT 1 FROM ip_list WHERE ip = ?`, [ip]);
      if (existing) {
        const err = new Error('IP 已存在');
        err.code = 'DUPLICATE_IP';
        throw err;
      }
      await db.runAsync(
        `INSERT INTO ip_list (ip, number, status, online, position_x, position_y, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [ip, number, 0, 0, 0, 60, 67, 50]
      );
      await db.runAsync(
        `INSERT INTO ping_records (ip, status, online, latency, timestamp) VALUES (?, ?, ?, ?, ?)`,
        [ip, 0, 0, null, new Date().toISOString()]
      );
    });

    await loadIpList();
    triggerPing();
    res.json({ message: 'IP 添加成功', ip, number });
  } catch (error) {
    if (error && error.code === 'DUPLICATE_IP') {
      return res.status(400).json({ error: 'IP 已存在，未添加' });
    }
    console.error('添加 IP 错误:', error);
    res.status(500).json({ error: error.message || '添加 IP 失败' });
  }
}

module.exports = addIp;
