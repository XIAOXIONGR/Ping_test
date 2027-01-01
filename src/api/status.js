const db = require('../db/database');

/**
 * GET /status
 * 直接读取 ip_list：status 为实时状态（0 空闲 / 1 使用中 / 2 维修），
 * 非维修机的 0/1 由每轮 ping 刷新（ping 通=使用中，不通=空闲）；
 * online 为最近一次 ping 结果，latency / timestamp 来自 ip_list 上缓存的最新探测结果。
 * 空列表返回 200 []，避免前端把它当成错误。
 */
function status(req, res) {
  // 旧版库的 ip_list 以 ip 为主键、没有 id 列，用 rowid 排序可同时兼容新旧结构
  db.all(`SELECT * FROM ip_list ORDER BY rowid`, (err, rows) => {
    if (err) {
      console.error('获取 IP 列表失败:', err);
      res.status(500).json({ error: '获取 IP 列表失败' });
      return;
    }
    const statusList = (rows || []).map((item) => ({
      ip: item.ip,
      number: item.number,
      status: item.status,
      online: item.online ? 1 : 0,
      latency: item.last_latency != null ? item.last_latency : null,
      timestamp: item.last_seen || null,
      position_x: item.position_x,
      position_y: item.position_y,
      width: item.width,
      height: item.height,
    }));
    res.json(statusList);
  });
}

module.exports = status;
