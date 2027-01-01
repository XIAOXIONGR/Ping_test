const ping = require('ping');
const db = require('../db/database');

/** ping 历史保留天数（超期记录由每轮探测清理） */
const RECORD_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PING_INTERVAL_MS = 30 * 1000;
/** 同一轮内并发探测数：避免逐台串行时离线机器把一轮拖到几分钟 */
const PING_CONCURRENCY = 16;
/** 单次 ping 超时（秒） */
const PING_TIMEOUT_SECONDS = 2;
/** 上一轮还在线的机器探测失败时的复测超时（秒）与间隔（毫秒） */
const PING_RETRY_TIMEOUT_SECONDS = 1.5;
const PING_RETRY_DELAY_MS = 300;
/**
 * 在线 → 离线 需要连续多少轮探测失败才确认：
 * 2 = 上一轮在线且本轮（含复测）仍失败时先保持使用中，下一轮再失败才判定下机。
 * 用于避免个别机器偶发丢包 / 延迟抖动被误判为下机并触发下机播报。
 */
const OFFLINE_CONFIRM_ROUNDS = 2;

/** 每个 IP 连续探测失败轮数（内存态） */
const failStreakByIp = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  // 清理已删除 IP 的失败计数，避免 Map 无限增长
  const aliveIps = new Set(ipList.map((item) => item.ip));
  for (const ip of [...failStreakByIp.keys()]) {
    if (!aliveIps.has(ip)) failStreakByIp.delete(ip);
  }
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

/** 单次 ping 探测，返回 { alive, latency }，不抛异常 */
async function rawProbe(ip, timeoutSeconds) {
  try {
    const res = await ping.promise.probe(ip, { timeout: timeoutSeconds });
    const alive = !!res.alive;
    let latency = alive ? parseFloat(res.avg) : null;
    if (!Number.isFinite(latency)) latency = null;
    return { alive, latency };
  } catch (probeErr) {
    console.error(`Ping ${ip} 失败:`, probeErr.message);
    return { alive: false, latency: null };
  }
}

/**
 * 探测单台并写库：非维修机按 ping 结果同步 online 与 status（通=使用中 1，不通=空闲 0），
 * 维修机(2)跳过探测，状态保持不变。
 * 防误报：上一轮在线的机器本次探测失败会先复测一次；仍失败时本轮不立即改判离线，
 * 需连续 OFFLINE_CONFIRM_ROUNDS 轮失败才把 在线(1) → 离线(0)，避免偶发抖动误触发下机播报。
 */
async function probeOne(item) {
  const occupancy = Number(item.status);
  const wasOnline = Number(item.online) ? 1 : 0;
  let alive = wasOnline;
  let latency = null;
  let probed = false;

  if (occupancy !== 2) {
    probed = true;
    let attempt = await rawProbe(item.ip, PING_TIMEOUT_SECONDS);
    if (!attempt.alive && wasOnline) {
      await sleep(PING_RETRY_DELAY_MS);
      attempt = await rawProbe(item.ip, PING_RETRY_TIMEOUT_SECONDS);
    }
    alive = attempt.alive ? 1 : 0;
    latency = attempt.latency;
  }

  let effectiveOnline = wasOnline;
  if (probed) {
    if (alive) {
      failStreakByIp.delete(item.ip);
      effectiveOnline = 1;
    } else {
      const streak = (failStreakByIp.get(item.ip) || 0) + 1;
      failStreakByIp.set(item.ip, streak);
      if (wasOnline && streak < OFFLINE_CONFIRM_ROUNDS) {
        // 连续失败次数不足，先保持原在线状态（本轮视为瞬时抖动）
        effectiveOnline = 1;
      } else {
        effectiveOnline = 0;
      }
      if (wasOnline && streak === 1 && OFFLINE_CONFIRM_ROUNDS > 1) {
        console.warn(`[ping] ${item.ip} 探测失败（复测仍未通），暂时保持在线，等待下一轮确认`);
      } else if (wasOnline && effectiveOnline === 0) {
        console.warn(`[ping] ${item.ip} 连续 ${streak} 轮探测失败，确认离线`);
      }
    }
  }

  const effectiveLatency = effectiveOnline
    ? alive
      ? latency
      : item.last_latency != null
        ? item.last_latency
        : null
    : null;

  const timestamp = new Date().toISOString();
  try {
    await db.runAsync(
      `INSERT INTO ping_records (ip, status, online, latency, timestamp) VALUES (?, ?, ?, ?, ?)`,
      [item.ip, occupancy, effectiveOnline, effectiveLatency, timestamp]
    );
    // 探测期间被人工设为维修(2)的机器保留维修状态，其余按（确认后的）ping 结果实时更新
    await db.runAsync(
      `UPDATE ip_list SET online = ?, status = CASE WHEN status = 2 THEN 2 ELSE ? END, last_latency = ?, last_seen = ? WHERE ip = ?`,
      [effectiveOnline, effectiveOnline, effectiveLatency, timestamp, item.ip]
    );
  } catch (dbErr) {
    console.error(`记录 ${item.ip} 探测结果失败:`, dbErr.message);
  }
  return effectiveOnline;
}

/**
 * 探测一轮：非维修机把 ping 结果实时写回 status（ping 通=使用中 1，不通=空闲 0）与 online，
 * 维修机(2)跳过探测并保留原状态。轮次开始时从数据库重新加载列表，保证新增/删除的 IP 当轮生效；
 * 轮内并发探测（上限 PING_CONCURRENCY），避免离线机器串行拖慢整轮。
 * 带互斥：上一轮未结束时不会并发开启新一轮，只标记 pending 在结束后补跑。
 */
function pingIp() {
  if (currentRun) {
    pendingRun = true;
    return currentRun;
  }

  currentRun = (async () => {
    const startedAt = Date.now();
    try {
      await loadIpList();
      const snapshot = ipList.map((item) => ({ ...item }));
      let cursor = 0;
      let onlineCount = 0;
      const workerCount = Math.min(PING_CONCURRENCY, snapshot.length);

      const workers = Array.from({ length: workerCount }, async () => {
        while (true) {
          const idx = cursor;
          cursor += 1;
          if (idx >= snapshot.length) break;
          const online = await probeOne(snapshot[idx]);
          onlineCount += online;
        }
      });
      await Promise.all(workers);

      await prunePingRecords();
      await loadIpList();
      console.log(
        `[ping] 本轮探测 ${snapshot.length} 台，在线 ${onlineCount} 台，耗时 ${Date.now() - startedAt}ms`
      );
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
