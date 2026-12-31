const ping = require('ping');
const db = require('../db/database');

/** ping 历史保留天数（超期记录由每轮探测清理） */
const RECORD_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PING_INTERVAL_MS = 30 * 1000;

let ipList = [];
/** 当前正在执行的探测轮次（互斥用） */
let currentRun = null;
/** 本轮执行期间又有触发请求，结束后补跑一轮 */
let pendingRun = false;
let loopTimer = null;

async function loadIpList() {
  // 旧版库的 ip_list 没有 id 列，统一用 rowid 排序
  const rows = await db.allAsync(`SELECT * FROM ip_list ORDER BY rowid`);
  ipList = rows.map((row) => ({
    ip: row.ip,
    number: row.number,
    status: row.status,
    online: row.online ? 1 : 0,
    last_latency: row.last_latency,
    last_seen: row.last_seen,
    position_x: row.position_x,
    position_y: row.position_y,
    width: row.width,
    height: row.height,
  }));
  console.log('已加载 IP 列表:', ipList.length, '条');
  return ipList;
}

async function prunePingRecords() {
  try {
    const cutoff = new Date(Date.now() - RECORD_RETENTION_MS).toISOString();
    await db.runAsync(`DELETE FROM ping_records WHERE timestamp < ?`, [cutoff]);
  } catch (e) {
    console.error('清理 ping 历史失败:', e.message);
  }
}

/**
 * 探测一轮：只更新 online / last_latency / last_seen，绝不改写人工占用状态 status。
 * 带互斥：上一轮未结束时不会并发开启新一轮，只标记 pending 在结束后补跑。
 */
function pingIp() {
  if (currentRun) {
    pendingRun = true;
    return currentRun;
  }

  currentRun = (async () => {
    try {
      const snapshot = ipList.map((item) => ({ ...item }));
      for (const item of snapshot) {
        const occupancy = Number(item.status);
        let online = Number(item.online) ? 1 : 0;
        let latency = null;

        if (occupancy !== 2) {
          try {
            const res = await ping.promise.probe(item.ip, { timeout: 2 });
            online = res.alive ? 1 : 0;
            latency = res.alive ? parseFloat(res.avg) : null;
            if (!Number.isFinite(latency)) latency = null;
          } catch (probeErr) {
            console.error(`Ping ${item.ip} 失败:`, probeErr.message);
            online = 0;
            latency = null;
          }
        }

        const timestamp = new Date().toISOString();
        try {
          await db.runAsync(
            `INSERT INTO ping_records (ip, status, online, latency, timestamp) VALUES (?, ?, ?, ?, ?)`,
            [item.ip, occupancy, online, latency, timestamp]
          );
          await db.runAsync(
            `UPDATE ip_list SET online = ?, last_latency = ?, last_seen = ? WHERE ip = ?`,
            [online, latency, timestamp, item.ip]
          );
        } catch (dbErr) {
          console.error(`记录 ${item.ip} 探测结果失败:`, dbErr.message);
        }
      }

      await prunePingRecords();
      await loadIpList();
    } catch (error) {
      console.error('Ping 错误:', error);
      throw error;
    } finally {
      currentRun = null;
      if (pendingRun) {
        pendingRun = false;
        setImmediate(() => {
          pingIp().catch((err) => console.error('补跑 Ping 失败:', err.message));
        });
      }
    }
  })();

  return currentRun;
}

/** 触发一次探测（供新增 IP 等接口调用，已自动去重/串行） */
function triggerPing() {
  pingIp().catch((err) => console.error('触发 Ping 失败:', err.message));
}

/**
 * 串行定时循环：上一轮结束（含离线超时）后才开始计时下一轮，避免轮次重叠。
 */
function startPingLoop(intervalMs = PING_INTERVAL_MS) {
  if (loopTimer) return;
  const scheduleNext = () => {
    loopTimer = setTimeout(async () => {
      try {
        await pingIp();
      } catch (e) {
        console.error('定时 Ping 失败:', e.message);
      }
      scheduleNext();
    }, intervalMs);
  };
  scheduleNext();
}

function stopPingLoop() {
  if (loopTimer) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
}

module.exports = {
  loadIpList,
  pingIp,
  triggerPing,
  startPingLoop,
  stopPingLoop,
  getIpList: () => ipList,
};
