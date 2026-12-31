const path = require('path');
const fs = require('fs');

const numbersDir = path.join(__dirname, '../../public/audio/announce/numbers');

/**
 * 编号音频文件名校验：仅允许目录内的 .wav / .mp3，不含路径分隔符与非法字符。
 * 例：PC01.wav、测试.wav、192.168.1.5.wav
 */
function safeNumberAudioName(name) {
  const raw = String(name);
  if (!raw || raw !== path.basename(raw)) return null;
  if (raw.includes('..')) return null;
  if (/[/\\<>|:*?"]/.test(raw)) return null;
  if (!/\.(wav|mp3)$/i.test(raw)) return null;
  return raw;
}

/**
 * GET /announce-numbers
 * 列出 public/audio/announce/numbers/ 下的预录编号音频（.wav 优先，兼容 .mp3）
 */
function listAnnounceNumbers(req, res) {
  try {
    if (!fs.existsSync(numbersDir)) {
      return res.json({ files: [] });
    }
    const names = fs
      .readdirSync(numbersDir, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => d.name)
      .map((name) => safeNumberAudioName(name))
      .filter(Boolean);
    names.sort((a, b) => a.localeCompare(b, 'zh'));
    res.json({ files: names });
  } catch (e) {
    console.error('listAnnounceNumbers:', e);
    res.status(500).json({ error: e.message || '读取编号音频列表失败' });
  }
}

module.exports = { listAnnounceNumbers, safeNumberAudioName };
