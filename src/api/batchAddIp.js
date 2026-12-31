const db = require('../db/database');
const { loadIpList, triggerPing } = require('../utils/ping');

const MAX_BATCH = 512;

function parseIPv4(ip) {
  const m = String(ip).trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) throw new Error('IP 格式无效');
  const parts = [m[1], m[2], m[3], m[4]].map((x) => parseInt(x, 10));
  if (parts.some((p) => p < 0 || p > 255)) throw new Error('IP 数值无效');
  return (parts[0] * 0x1000000 + parts[1] * 0x10000 + parts[2] * 0x100 + parts[3]) >>> 0;
}

function formatIPv4(num) {
  const n = num >>> 0;
  return [
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
  ].join('.');
}

function formatMachineNumber(prefix, n, digits) {
  const p = String(prefix || '');
  const core = digits > 0 ? String(n).padStart(digits, '0') : String(n);
  return `${p}${core}`;
}

async function batchAddIp(req, res) {
  const body = req.body || {};
  const { startIp, endIp, numberPrefix = '', numberStart = 1, numberDigits = 2 } = body;

  if (!startIp || !endIp) {
    return res.status(400).json({ error: '起始 IP 与结束 IP 不能为空' });
  }

  let a;
  let b;
  try {
    a = parseIPv4(startIp);
    b = parseIPv4(endIp);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  if (a > b) {
    return res.status(400).json({ error: '起始 IP 不能大于结束 IP' });
  }

  const total = b - a + 1;
  if (total > MAX_BATCH) {
    return res.status(400).json({ error: `单次最多添加 ${MAX_BATCH} 个 IP` });
  }

  const startNum = parseInt(numberStart, 10);
  if (!Number.isFinite(startNum)) {
    return res.status(400).json({ error: '起始序号无效' });
  }

  const prefix = String(numberPrefix == null ? '' : numberPrefix).trim();
  if (prefix.length > 32) {
    return res.status(400).json({ error: '编号前缀过长（最多 32 个字符）' });
  }

  const digits = Math.max(0, Math.min(6, parseInt(numberDigits, 10) || 0));

  const added = [];
  const skipped = [];
  const now = new Date().toISOString();

  try {
    // 整批放入一个事务：中途异常全部回滚，不会留下半截数据
    await db.withTransaction(async () => {
      for (let offset = 0; offset < total; offset++) {
        const ip = formatIPv4(a + offset);
        const number = formatMachineNumber(prefix, startNum + offset, digits);
        const existing = await db.getAsync(`SELECT 1 FROM ip_list WHERE ip = ?`, [ip]);
        if (existing) {
          skipped.push(ip);
          continue;
        }
        await db.runAsync(
          `INSERT INTO ip_list (ip, number, status, online, position_x, position_y, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [ip, number, 0, 0, 0, 60, 67, 50]
        );
        await db.runAsync(
          `INSERT INTO ping_records (ip, status, online, latency, timestamp) VALUES (?, ?, ?, ?, ?)`,
          [ip, 0, 0, null, now]
        );
        added.push({ ip, number });
      }
    });
  } catch (err) {
    console.error('批量添加失败，已回滚:', err);
    return res.status(500).json({
      error: err.message || '批量添加失败（已回滚）',
      addedCount: 0,
      added: [],
      skipped,
    });
  }

  await loadIpList();
  triggerPing();

  res.json({
    message: '批量添加完成',
    addedCount: added.length,
    skippedCount: skipped.length,
    added,
    skipped,
  });
}

module.exports = batchAddIp;
