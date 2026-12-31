const path = require('path');
const fs = require('fs');

const digitsDir = path.join(__dirname, '../../public/audio/announce/digits');
const ALL_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * 数字音频文件名校验：仅允许目录内单个数字 0–9 的 .wav / .mp3。
 * 例：0.wav、9.mp3；拒绝路径穿越、子目录与非法字符
 */
function safeDigitAudioName(name) {
  const raw = String(name);
  if (!raw || raw !== path.basename(raw)) return null;
  if (raw.includes('..')) return null;
  if (/[/\\<>|:*?"]/.test(raw)) return null;
  if (!/^[0-9]\.(wav|mp3)$/i.test(raw)) return null;
  return raw;
}

/** 扫描 digits 目录，返回合法的数字音频文件名列表 */
function scanDigitAudioFiles() {
  if (!fs.existsSync(digitsDir)) return [];
  return fs
    .readdirSync(digitsDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => safeDigitAudioName(d.name))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** 数字 → 文件名映射，同一数字同时有 wav 与 mp3 时 wav 优先 */
function buildDigitMap(files) {
  const map = new Map();
  (Array.isArray(files) ? files : []).forEach((name) => {
    const m = String(name).match(/^([0-9])\.(wav|mp3)$/i);
    if (!m) return;
    const digit = m[1];
    const ext = m[2].toLowerCase();
    const prev = map.get(digit);
    if (prev && /\.wav$/i.test(prev) && ext === 'mp3') return;
    map.set(digit, name);
  });
  return map;
}

/**
 * GET /announce-digits
 * 列出 public/audio/announce/digits/ 下已存在的 0–9 音频文件
 */
function listAnnounceDigits(req, res) {
  try {
    const files = scanDigitAudioFiles();
    const map = buildDigitMap(files);
    const digits = ALL_DIGITS.filter((d) => map.has(d));
    res.json({
      files,
      digits,
      count: digits.length,
      total: ALL_DIGITS.length,
    });
  } catch (e) {
    console.error('listAnnounceDigits:', e);
    res.status(500).json({ error: e.message || '读取数字音频列表失败' });
  }
}

module.exports = {
  listAnnounceDigits,
  safeDigitAudioName,
  scanDigitAudioFiles,
  buildDigitMap,
};
