const db = require('../db/database');
const { loadIpList } = require('../utils/ping');

async function updatePosition(req, res) {
  const body = req.body || {};
  const ip = String(body.ip == null ? '' : body.ip).trim();
  const positionX = Number(body.position_x);
  const positionY = Number(body.position_y);

  if (!ip || body.position_x === undefined || body.position_y === undefined) {
    return res.status(400).json({ error: 'IP 和位置信息不能为空' });
  }
  if (!Number.isFinite(positionX) || !Number.isFinite(positionY)) {
    return res.status(400).json({ error: '位置坐标必须为数字' });
  }

  const x = Math.round(Math.max(0, Math.min(positionX, 10000)));
  const y = Math.round(Math.max(0, Math.min(positionY, 10000)));

  try {
    const { changes } = await db.runAsync(
      `UPDATE ip_list SET position_x = ?, position_y = ? WHERE ip = ?`,
      [x, y, ip]
    );
    if (changes === 0) {
      return res.status(404).json({ error: `IP ${ip} 不存在` });
    }
    await loadIpList();
    res.json({ message: '位置更新成功', ip, position_x: x, position_y: y });
  } catch (error) {
    console.error('更新位置失败:', error);
    res.status(500).json({ error: '更新位置失败' });
  }
}

module.exports = updatePosition;
