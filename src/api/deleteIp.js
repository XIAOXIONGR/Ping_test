const db = require('../db/database');
const { loadIpList } = require('../utils/ping');

async function deleteIp(req, res) {
  const ip = String((req.body && req.body.ip) == null ? '' : req.body.ip).trim();
  if (!ip) {
    return res.status(400).json({ error: 'IP 不能为空' });
  }

  try {
    let existed = false;
    await db.withTransaction(async () => {
      const row = await db.getAsync(`SELECT 1 FROM ip_list WHERE ip = ?`, [ip]);
      if (!row) return;
      existed = true;
      await db.runAsync(`DELETE FROM ip_list WHERE ip = ?`, [ip]);
      await db.runAsync(`DELETE FROM ping_records WHERE ip = ?`, [ip]);
    });

    if (!existed) {
      return res.status(404).json({ error: `IP ${ip} 不存在` });
    }

    await loadIpList();
    res.json({ message: 'IP 删除成功', ip });
  } catch (error) {
    console.error(`删除 IP ${ip} 失败:`, error);
    res.status(500).json({ error: '删除 IP 失败' });
  }
}

module.exports = deleteIp;
