const db = require('../db/database');
const { loadIpList } = require('../utils/ping');

const MAX_BATCH = 512;

async function batchDeleteIp(req, res) {
  const body = req.body || {};
  let { ips } = body;
  if (!ips || !Array.isArray(ips)) {
    return res.status(400).json({ error: '请提供要删除的 IP 列表' });
  }

  ips = [...new Set(ips.map((x) => String(x).trim()).filter(Boolean))];
  if (ips.length === 0) {
    return res.status(400).json({ error: '未选择任何 IP' });
  }
  if (ips.length > MAX_BATCH) {
    return res.status(400).json({ error: `单次最多删除 ${MAX_BATCH} 个 IP` });
  }

  const deleted = [];
  const notFound = [];

  try {
    // 整批一个事务：异常则全部回滚
    await db.withTransaction(async () => {
      for (const ip of ips) {
        const row = await db.getAsync(`SELECT 1 FROM ip_list WHERE ip = ?`, [ip]);
        if (!row) {
          notFound.push(ip);
          continue;
        }
        await db.runAsync(`DELETE FROM ip_list WHERE ip = ?`, [ip]);
        await db.runAsync(`DELETE FROM ping_records WHERE ip = ?`, [ip]);
        deleted.push(ip);
      }
    });

    await loadIpList();

    res.json({
      message: '批量删除完成',
      deletedCount: deleted.length,
      deleted,
      notFoundCount: notFound.length,
      notFound,
    });
  } catch (error) {
    console.error('批量删除 IP 失败，已回滚:', error);
    res.status(500).json({ error: error.message || '批量删除失败（已回滚）' });
  }
}

module.exports = batchDeleteIp;
