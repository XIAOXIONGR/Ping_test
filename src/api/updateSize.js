const db = require('../db/database');
const { loadIpList } = require('../utils/ping');

async function updateSize(req, res) {
  const body = req.body || {};
  const ip = String(body.ip == null ? '' : body.ip).trim();
  const widthRaw = Number(body.width);
  const heightRaw = Number(body.height);

  if (!ip || body.width === undefined || body.height === undefined) {
    return res.status(400).json({ error: 'IP 和尺寸信息不能为空' });
  }
  if (!Number.isFinite(widthRaw) || !Number.isFinite(heightRaw)) {
    return res.status(400).json({ error: '尺寸必须为数字' });
  }

  const width = Math.round(Math.max(30, Math.min(widthRaw, 4000)));
  const height = Math.round(Math.max(20, Math.min(heightRaw, 4000)));

  try {
    const { changes } = await db.runAsync(
      `UPDATE ip_list SET width = ?, height = ? WHERE ip = ?`,
      [width, height, ip]
    );
    if (changes === 0) {
      return res.status(404).json({ error: `IP ${ip} 不存在` });
    }
    await loadIpList();
    res.json({ message: '尺寸更新成功', ip, width, height });
  } catch (error) {
    console.error('更新尺寸失败:', error);
    res.status(500).json({ error: '更新尺寸失败' });
  }
}

module.exports = updateSize;
