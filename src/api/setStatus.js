const db = require('../db/database');
const { loadIpList } = require('../utils/ping');

function normStatus(s) {
  const n = parseInt(s, 10);
  if (!Number.isFinite(n) || ![0, 1, 2].includes(n)) return null;
  return n;
}

function pickTargetQuery(body) {
  if (!body || typeof body !== 'object') return '';
  if (body.ip != null && String(body.ip).trim() !== '') return String(body.ip).trim().slice(0, 64);
  if (body.number != null && String(body.number).trim() !== '') return String(body.number).trim().slice(0, 64);
  return '';
}

async function resolveTargetIps(raw) {
  const q = String(raw).trim();
  if (!q) return [];
  const byIp = await db.allAsync(`SELECT ip FROM ip_list WHERE ip = ?`, [q]);
  if (byIp.length > 0) return byIp.map((r) => r.ip);
  const byNumber = await db.allAsync(`SELECT ip FROM ip_list WHERE number = ?`, [q]);
  return byNumber.map((r) => r.ip);
}

/**
 * POST /set-status
 * 修改 ip_list.status（0 空闲 / 1 使用中 / 2 维修），不写 ping_records。
 * 说明：非维修机的 0/1 由每轮 ping 实时刷新（ping 通=使用中，不通=空闲），
 * 人工设为空闲/使用中只在下一次 ping 前短暂生效；设为维修(2)会持续保留并跳过 ping。
 */
async function setStatus(req, res) {
  const status = normStatus(req.body && req.body.status);
  const raw = pickTargetQuery(req.body);

  if (!raw || status === null) {
    return res.status(400).json({
      error: '请填写 IP 或编号，并选择有效状态（空闲/使用中/维修中）',
    });
  }

  try {
    const ips = await db.withTransaction(async () => {
      const targets = await resolveTargetIps(raw);
      if (targets.length === 0) return [];
      for (const ip of targets) {
        await db.runAsync(`UPDATE ip_list SET status = ? WHERE ip = ?`, [status, ip]);
      }
      return targets;
    });

    if (ips.length === 0) {
      return res.status(404).json({ error: `未找到 IP 或编号「${raw}」` });
    }

    // 同步内存中的占用状态，供下一轮 ping 判断是否跳过维修机
    await loadIpList();

    res.json({
      message: '状态更新成功',
      ips,
      count: ips.length,
      status,
    });
  } catch (error) {
    console.error('设置状态失败:', error);
    res.status(500).json({ error: error.message || '设置状态失败' });
  }
}

module.exports = setStatus;
