const path = require('path');
const fs = require('fs');

const unitsDir = path.join(__dirname, '../../public/audio/announce/units');
const ALL_UNITS = ['shi', 'bai', 'ling'];

/**
 * 单位音频文件名校验：仅允许 shi / bai / ling 的 .wav / .mp3。
 * 例：shi.wav、bai.mp3、ling.wav；拒绝路径穿越、子目录与非法字符
 */
function safeUnitAudioName(name) {
  const raw = String(name);
  if (!raw || raw !== path.basename(raw)) return null;
  if (raw.includes('..')) return null;
  if (/[/\\<>|:*?"]/.test(raw)) return null;
  if (!/^(shi|bai|ling)\.(wav|mp3)$/i.test(raw)) return null;
  return raw;
}

/** 扫描 units 目录，返回合法的单位音频文件名列表 */
function scanUnitAudioFiles() {
  if (!fs.existsSync(unitsDir)) return [];
  return fs
    .readdirSync(unitsDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => safeUnitAudioName(d.name))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** 单位名 → 文件名映射，同一单位同时有 wav 与 mp3 时 wav 优先 */
function buildUnitMap(files) {
  const map = new Map();
  (Array.isArray(files) ? files : []).forEach((name) => {
    const m = String(name).match(/^(shi|bai|ling)\.(wav|mp3)$/i);
    if (!m) return;
    const unit = m[1].toLowerCase();
    const ext = m[2].toLowerCase();
    const prev = map.get(unit);
    if (prev && /\.wav$/i.test(prev) && ext === 'mp3') return;
    map.set(unit, name);
  });
  return map;
}

/**
 * GET /announce-units
 * 列出 public/audio/announce/units/ 下已存在的 shi / bai / ling 音频文件
 */
function listAnnounceUnits(req, res) {
  try {
    const files = scanUnitAudioFiles();
    const map = buildUnitMap(files);
    const units = {};
    ALL_UNITS.forEach((u) => {
      if (map.has(u)) units[u] = map.get(u);
    });
    res.json({
      files,
      units,
      count: Object.keys(units).length,
      total: ALL_UNITS.length,
    });
  } catch (e) {
    console.error('listAnnounceUnits:', e);
    res.status(500).json({ error: e.message || '读取单位音频列表失败' });
  }
}

module.exports = {
  listAnnounceUnits,
  safeUnitAudioName,
  scanUnitAudioFiles,
  buildUnitMap,
};
