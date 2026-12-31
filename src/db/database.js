const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

/** Electron 主进程会设置 userData 下的路径；纯 node server 用项目目录 ping.db */
const dbFile = process.env.PING_DB_PATH
  ? path.resolve(process.env.PING_DB_PATH)
  : path.join(process.cwd(), 'ping.db');

try {
  const dir = path.dirname(dbFile);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
} catch (e) {
  console.error('创建数据库目录失败:', e.message);
}

const db = new sqlite3.Database(dbFile, (err) => {
  if (err) console.error('数据库连接失败:', err);
  else console.log('数据库连接成功:', dbFile);
});

/* ------------------------------------------------------------------ */
/* 异步助手：统一 Promise 化，供 API 与事务使用                         */
/* ------------------------------------------------------------------ */

function runAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function getAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function allAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

/** 事务串行队列：同一连接上避免并发 BEGIN 冲突 */
let txChain = Promise.resolve();

/**
 * 在单个事务内执行 async fn；fn 抛错则回滚并重新抛出。
 * 事务内请使用 db.runAsync / db.getAsync / db.allAsync。
 */
function withTransaction(fn) {
  const exec = async () => {
    await runAsync('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      await runAsync('COMMIT');
      return result;
    } catch (err) {
      try {
        await runAsync('ROLLBACK');
      } catch (rollbackErr) {
        console.error('事务回滚失败:', rollbackErr.message);
      }
      throw err;
    }
  };
  const next = txChain.then(exec, exec);
  txChain = next.catch(() => {});
  return next;
}

db.runAsync = runAsync;
db.getAsync = getAsync;
db.allAsync = allAsync;
db.withTransaction = withTransaction;

/* ------------------------------------------------------------------ */
/* 表结构与迁移                                                        */
/* ------------------------------------------------------------------ */

function ensureColumn(table, column, definition) {
  return new Promise((resolve) => {
    db.all(`PRAGMA table_info(${table})`, (err, rows) => {
      if (err) {
        console.error(`读取 ${table} 表结构失败:`, err.message);
        resolve(false);
        return;
      }
      if (rows.some((r) => r.name === column)) {
        resolve(false);
        return;
      }
      db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`, (err2) => {
        if (err2) console.error(`迁移 ${table}.${column} 失败:`, err2.message);
        else console.log(`已迁移表结构: ${table}.${column}`);
        resolve(!err2);
      });
    });
  });
}

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS ping_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT,
    status INTEGER,
    online INTEGER,
    latency REAL,
    timestamp TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS ip_list (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT UNIQUE,
    number TEXT,
    status INTEGER DEFAULT 0,
    online INTEGER DEFAULT 0,
    last_latency REAL,
    last_seen TEXT,
    position_x REAL DEFAULT 0,
    position_y REAL DEFAULT 40,
    width REAL DEFAULT 67,
    height REAL DEFAULT 50
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS app_meta (k TEXT PRIMARY KEY, v TEXT)`);

  // 旧库迁移：status 仅表示占用状态（0 空闲 / 1 使用中 / 2 维修），online 表示 ping 是否可达
  ensureColumn('ip_list', 'online', 'INTEGER DEFAULT 0');
  ensureColumn('ip_list', 'last_latency', 'REAL');
  ensureColumn('ip_list', 'last_seen', 'TEXT');
  ensureColumn('ping_records', 'online', 'INTEGER');

  // 查询索引：最新记录查询、按时间清理
  db.run(`CREATE INDEX IF NOT EXISTS idx_ping_records_ip_ts ON ping_records(ip, timestamp)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_ping_records_ts ON ping_records(timestamp)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_ip_list_number ON ip_list(number)`);

  /**
   * 示例 IP 只会在「该库从未做过种子决策」时插入一次。
   * 若用户删光列表，ip_list 为空也不会再插入（避免删了 PC01 重启又出现）。
   */
  db.get(`SELECT v FROM app_meta WHERE k = 'demo_seed_v1'`, (err, row) => {
    if (err) {
      console.error('读取 app_meta 失败:', err);
      return;
    }
    if (row) return;

    db.get(`SELECT COUNT(*) AS c FROM ip_list`, (e2, r2) => {
      if (e2) {
        console.error('检查 ip_list 失败:', e2);
        db.run(`INSERT OR REPLACE INTO app_meta (k, v) VALUES ('demo_seed_v1', '1')`);
        return;
      }
      const empty = r2 && r2.c === 0;
      if (empty) {
        db.run(
          `INSERT OR IGNORE INTO ip_list (ip, number, status, online, position_x, position_y, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ['192.168.137.1', 'PC01', 0, 0, 0, 60, 67, 50]
        );
        db.run(`INSERT OR IGNORE INTO ping_records (ip, status, online, latency, timestamp) VALUES (?, ?, ?, ?, ?)`, [
          '192.168.137.1',
          0,
          0,
          null,
          new Date().toISOString(),
        ]);
      }
      db.run(`INSERT OR REPLACE INTO app_meta (k, v) VALUES ('demo_seed_v1', '1')`);
    });
  });
});

module.exports = db;
