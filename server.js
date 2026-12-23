// ปาร์ตี้คาราโอเกะปีใหม่ - เซิร์ฟเวอร์หลัก (รันบนคอม PC)
const express = require('express');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const yts = require('yt-search');

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`\n⚠️ Node.js ${process.versions.node} เก่าเกินไป กรุณาติดตั้งเวอร์ชัน LTS ล่าสุดจาก https://nodejs.org\n`);
  process.exit(1);
}

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const CACHE_DIR = path.join(ROOT, 'cache');
const BIN_DIR = path.join(ROOT, 'bin');
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(BIN_DIR, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(ROOT, 'public')));
app.get('/', (req, res) => res.redirect('/tv.html'));
app.get('/remote', (req, res) => res.sendFile(path.join(ROOT, 'public', 'remote.html')));
app.get('/tv', (req, res) => res.sendFile(path.join(ROOT, 'public', 'tv.html')));

// ---------- หา IP ในวง LAN เพื่อทำ QR ----------
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
    }
  }
  // ให้ Wi-Fi / Ethernet ปกติมาก่อน, เลี่ยงพวก VirtualBox / vEthernet / WSL
  const bad = /virtual|vbox|vmware|vethernet|wsl|docker|hyper-v|loopback|tailscale|zerotier|vpn|\btap|\btun|wireguard|wintun|nordlynx/i;
  // Wi-Fi มาก่อน แล้วสายแลนตัวหลัก ส่วนการ์ดอื่น (VPN มักชื่อ "Ethernet 2", "Local Area Connection") ไว้ท้ายสุด
  const rank = n => bad.test(n) ? 3 : /wi-?fi|wlan|wireless/i.test(n) ? 0 : /^(ethernet|en0|eth0)$/i.test(n) ? 1 : 2;
  out.sort((x, y) => rank(x.name) - rank(y.name)
    || (x.address.startsWith('192.168.') ? -1 : 0) - (y.address.startsWith('192.168.') ? -1 : 0));
  return out;
}
function remoteUrl() {
  const host = process.env.PUBLIC_HOST || (lanAddresses()[0] || { address: 'localhost' }).address;
  return `http://${host}:${PORT}/remote`;
}
app.get('/api/info', async (req, res) => {
  const url = remoteUrl();
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 512, color: { dark: '#1a0b2e', light: '#ffffff' } });
  res.json({ url, qr, addresses: lanAddresses(), vocalCutAvailable: !!ytdlpPath() || canAutoInstall() });
});

// ---------- ค้นหาเพลงจาก YouTube ----------
app.get('/api/search', async (req, res) => {
  let q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  if (req.query.karaoke === '1' && !/karaoke|คาราโอเกะ/i.test(q)) q += ' คาราโอเกะ karaoke';
  try {
    const r = await yts(q);
    res.json((r.videos || []).slice(0, 25).map(v => ({
      videoId: v.videoId, title: v.title, author: v.author && v.author.name,
      duration: v.timestamp, seconds: v.seconds, thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
    })));
  } catch (e) {
    console.error('search error', e.message);
    res.status(500).json({ error: 'ค้นหาไม่สำเร็จ ลองใหม่อีกครั้ง' });
  }
});

// ---------- เนื้อร้องซิงค์ (LRCLIB) ----------
function cleanTitle(t) {
  return String(t || '')
    .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】|「[^」]*」/g, ' ')
    .replace(/\b(official|music\s*video|mv|m\/v|lyrics?(\s*video)?|audio|karaoke|hd|4k|instrumental|remaster(ed)?|ver|version|feat|ft)\b\.?|คาราโอเกะ|ซาวด์|คอร์ด|เนื้อเพลง/gi, ' ')
    .replace(/[|｜•·~"“”]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'NewYearKaraoke/1.0' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
// ชื่อเพลงที่เจอต้องอยู่ในชื่อคลิปจริง ไม่งั้นจะได้คำร้องของเพลงอื่น
const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
function sameSong(trackName, title) {
  const clip = norm(title);
  const names = [trackName, cleanTitle(trackName), ...[...String(trackName || '').matchAll(/\(([^)]+)\)/g)].map(m => m[1])];
  return names.map(norm).some(n => n.length > 1 && clip.includes(n));
}
async function findLyrics(title, author, seconds, customQuery) {
  const queries = [];
  if (customQuery) queries.push(customQuery);
  const ct = cleanTitle(title);
  if (ct) {
    queries.push(ct);
    const parts = ct.split(/\s+-\s+|\s+–\s+/);
    if (parts.length > 1) queries.push([...parts].reverse().join(' '), ...parts);
    if (author) queries.push(`${ct} ${String(author).replace(/official|vevo|channel|- topic/gi, '')}`.trim());
  }
  for (const q of queries) {
    try {
      let list = await fetchJson('https://lrclib.net/api/search?q=' + encodeURIComponent(q));
      if (!Array.isArray(list)) continue;
      if (q !== customQuery) list = list.filter(x => sameSong(x.trackName, title));
      if (!list.length) continue;
      const inClip = a => norm(a).length > 1 && norm(title + ' ' + (author || '')).includes(norm(a));   // ศิลปินตรงกับชื่อคลิป
      const score = x => (x.syncedLyrics ? 1000 : 0) + (inClip(x.artistName) ? 500 : 0) - (seconds && x.duration ? Math.abs(x.duration - seconds) : 0);
      list.sort((a, b) => score(b) - score(a));
      const best = list[0];
      if (best.syncedLyrics || best.plainLyrics) {
        return {
          found: true, synced: !!best.syncedLyrics,
          // ความยาวต่างจากคลิปมาก แปลว่าคลิปมีช่วงนำหรือตัดต่อ เวลาคำร้องจะไม่ตรง (ถ้าค้นเองให้เชื่อคนค้น)
          mismatch: q !== customQuery && !!seconds && !!best.duration && Math.abs(best.duration - seconds) > 8,
          trackName: best.trackName, artistName: best.artistName,
          lines: best.syncedLyrics ? parseLrc(best.syncedLyrics) : String(best.plainLyrics).split('\n').map(text => ({ time: null, text })),
        };
      }
    } catch (e) { console.warn('lyrics error', q, e.message); }
  }
  return { found: false, lines: [] };
}
function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc).split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) lines.push({ time: Number(m[1]) * 60 + Number(m[2]), text });
  }
  return lines.sort((a, b) => a.time - b.time);
}
app.get('/api/lyrics', async (req, res) => {
  res.json(await findLyrics(req.query.title, req.query.author, Number(req.query.seconds) || 0, req.query.q));
});

// ---------- ตัดเสียงนักร้อง: โหลดเสียงด้วย yt-dlp แล้วให้เบราว์เซอร์ทำ center-cancel ----------
function ytdlpName() {
  return process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp';
}
function ytdlpPath() {
  const local = path.join(BIN_DIR, ytdlpName());
  if (fs.existsSync(local)) return local;
  return process.env.YTDLP_PATH && fs.existsSync(process.env.YTDLP_PATH) ? process.env.YTDLP_PATH : null;
}
function canAutoInstall() { return ['win32', 'darwin', 'linux'].includes(process.platform); }
let installing = null;
async function ensureYtdlp() {
  const p = ytdlpPath();
  if (p) return p;
  if (!installing) {
    installing = (async () => {
      const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlpName()}`;
      console.log('กำลังดาวน์โหลด yt-dlp สำหรับโหมดตัดเสียงร้อง...', url);
      const r = await fetch(url);
      if (!r.ok) throw new Error('ดาวน์โหลด yt-dlp ไม่สำเร็จ HTTP ' + r.status);
      const dest = path.join(BIN_DIR, ytdlpName());
      fs.writeFileSync(dest + '.tmp', Buffer.from(await r.arrayBuffer()));
      if (process.platform !== 'win32') fs.chmodSync(dest + '.tmp', 0o755);
      fs.renameSync(dest + '.tmp', dest);   // เปลี่ยนชื่อเมื่อโหลดครบแล้วเท่านั้น
      console.log('ติดตั้ง yt-dlp เรียบร้อย');
      return dest;
    })().finally(() => { installing = null; });
  }
  return installing;
}
const downloads = new Map(); // videoId -> Promise<filePath>
function cachedAudio(videoId) {
  // yt-dlp เขียนลงไฟล์ .part ก่อน แล้วเปลี่ยนชื่อเมื่อครบ จึงนับเฉพาะไฟล์ที่โหลดเสร็จแล้ว
  const f = fs.readdirSync(CACHE_DIR).find(n => n.startsWith(videoId + '.') && /^\.(m4a|webm|mp4|opus|ogg|mp3)$/.test(n.slice(videoId.length)));
  return f ? path.join(CACHE_DIR, f) : null;
}
function runYtdlp(bin, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let err = '';
    proc.stdout.resume();
    proc.stderr.on('data', d => { err += d; });
    proc.on('error', reject);
    proc.on('close', code => code === 0 ? resolve() : reject(new Error(err.split('\n').filter(Boolean).pop() || 'yt-dlp error ' + code)));
  });
}
let updating = null;   // YouTube เปลี่ยนบ่อย ถ้าโหลดไม่ได้ให้อัปเดต yt-dlp หนึ่งครั้งต่อการเปิดโปรแกรม
function updateYtdlp(bin) {
  if (!updating) updating = runYtdlp(bin, ['-U']).catch(e => console.warn('อัปเดต yt-dlp ไม่สำเร็จ', e.message));
  return updating;
}
function downloadAudio(videoId) {
  const hit = cachedAudio(videoId);
  if (hit) return Promise.resolve(hit);
  if (downloads.has(videoId)) return downloads.get(videoId);
  const p = (async () => {
    const bin = await ensureYtdlp();
    // YouTube ต้องใช้ตัวรัน JavaScript ช่วยถอดลิงก์เสียง จึงให้ yt-dlp ใช้ Node.js ตัวเดียวกับที่รันแอปนี้
    const args = ['--js-runtimes', 'node:' + process.execPath, '-f', 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio', '--no-playlist',
      '-o', path.join(CACHE_DIR, '%(id)s.%(ext)s'), `https://www.youtube.com/watch?v=${videoId}`];
    try { await runYtdlp(bin, args); }
    catch (e) {
      if (updating) throw e;
      console.warn('โหลดเสียงไม่สำเร็จ กำลังอัปเดต yt-dlp แล้วลองใหม่:', e.message);
      await updateYtdlp(bin);
      await runYtdlp(bin, args);
    }
    const f = cachedAudio(videoId);
    if (!f) throw new Error('ไม่พบไฟล์เสียงหลังดาวน์โหลด');
    return f;
  })().finally(() => downloads.delete(videoId));
  downloads.set(videoId, p);
  return p;
}
const VALID_ID = /^[A-Za-z0-9_-]{11}$/;
app.get('/api/audio/:id/prepare', async (req, res) => {
  if (!VALID_ID.test(req.params.id)) return res.status(400).json({ error: 'bad id' });
  try { await downloadAudio(req.params.id); res.json({ ok: true, url: `/api/audio/${req.params.id}` }); }
  catch (e) { console.error('audio error', e.message); res.status(500).json({ error: e.message }); }
});
app.get('/api/audio/:id', (req, res) => {
  if (!VALID_ID.test(req.params.id)) return res.status(400).end();
  const f = cachedAudio(req.params.id);
  if (!f) return res.status(404).end();
  res.sendFile(f, { dotfiles: 'allow' });
});

// ---------- สถานะปาร์ตี้ (คิวเพลง) ----------
let nextId = 1;
const state = {
  queue: [],          // [{id, videoId, title, author, duration, seconds, thumb, singer}]
  current: null,      // เพลงที่กำลังเล่น
  playing: false,
  volume: 80,
  vocalCut: false,    // ตัดเสียงนักร้อง
  musicLevel: 100,    // % ความดังดนตรีตอนตัดเสียงร้อง (0-400) ตัดเสียงกลางแล้วเพลงมักเบาลงมาก จึงเร่งได้ถึง 4 เท่า
  lyricsOn: true,
  lyricsOffset: 0,    // วินาที (+ = คำร้องมาช้าลง)
  lyricsQuery: null,  // ค้นเนื้อร้องเอง
  history: [],
};
function publicState() { return { ...state, history: state.history.slice(0, 15) }; }
function broadcast() { io.emit('state', publicState()); prefetch(); }
// เตรียมเสียงเพลงปัจจุบันและเพลงถัดไปล่วงหน้า ถ้าเปิดโหมดตัดเสียงร้อง (ลองเพลงละครั้ง ไม่วนซ้ำเมื่อพลาด)
const prefetched = new Set();
function prefetch() {
  if (!state.vocalCut) return;
  for (const s of [state.current, state.queue[0]]) {
    if (!s || prefetched.has(s.videoId)) continue;
    prefetched.add(s.videoId);
    downloadAudio(s.videoId).catch(() => {});
  }
}
function playNextFromQueue() {
  if (state.current) state.history.unshift(state.current);
  state.current = state.queue.shift() || null;
  state.playing = !!state.current;
  state.lyricsOffset = 0;
  state.lyricsQuery = null;
  broadcast();
  if (state.current) io.emit('toast', `🎤 ถึงคิว ${state.current.singer}: ${state.current.title}`);
}
function clampStr(s, n) { return String(s || '').slice(0, n); }

io.on('connection', socket => {
  // ข้อมูลผิดรูปแบบจากเครื่องใดเครื่องหนึ่งต้องไม่ทำให้ทั้งปาร์ตี้ล่ม
  const on = (ev, fn) => socket.on(ev, data => { try { fn(data); } catch (e) { console.warn('คำสั่งผิดรูปแบบ', ev, e.message); } });
  socket.emit('state', publicState());

  on('add', ({ song, singer, playNext } = {}) => {
    if (!song || !VALID_ID.test(song.videoId)) return;
    const item = {
      id: nextId++, videoId: song.videoId, title: clampStr(song.title, 200), author: clampStr(song.author, 100),
      duration: clampStr(song.duration, 12), seconds: Number(song.seconds) || 0,
      thumb: `https://i.ytimg.com/vi/${song.videoId}/mqdefault.jpg`, singer: clampStr(singer, 30) || 'ไม่ระบุชื่อ',
    };
    if (playNext) state.queue.unshift(item); else state.queue.push(item);
    if (!state.current) playNextFromQueue(); else broadcast();
    socket.emit('toast', state.current === item ? 'เริ่มเล่นเพลงของคุณแล้ว' : playNext ? 'แทรกเป็นเพลงถัดไปแล้ว' : `เพิ่มเข้าคิวแล้ว (ลำดับที่ ${state.queue.indexOf(item) + 1})`);
  });
  on('remove', id => { state.queue = state.queue.filter(s => s.id !== id); broadcast(); });
  on('move', ({ id, dir } = {}) => {
    const i = state.queue.findIndex(s => s.id === id);
    if (i < 0) return;
    const [it] = state.queue.splice(i, 1);
    const j = dir === 'top' ? 0 : dir === 'up' ? Math.max(0, i - 1) : dir === 'down' ? Math.min(state.queue.length, i + 1) : i;
    state.queue.splice(j, 0, it);
    broadcast();
  });
  on('skip', () => playNextFromQueue());
  on('ended', currentId => { if (state.current && state.current.id === currentId) playNextFromQueue(); });
  on('replay', () => { if (!state.current) return; state.playing = true; broadcast(); io.emit('command', { type: 'seek', to: 0 }); });
  on('playpause', () => { if (state.current) { state.playing = !state.playing; broadcast(); } });
  on('volume', v => { state.volume = Math.max(0, Math.min(100, Number(v) || 0)); broadcast(); });
  on('vocalCut', on => {
    state.vocalCut = !!on; broadcast();
  });
  on('musicLevel', step => { state.musicLevel = Math.max(0, Math.min(400, state.musicLevel + (Number(step) || 0))); broadcast(); });
  on('lyricsOn', on => { state.lyricsOn = !!on; broadcast(); });
  on('lyricsOffset', d => { state.lyricsOffset = Math.round((state.lyricsOffset + (Number(d) || 0)) * 10) / 10; broadcast(); });
  on('lyricsQuery', q => { state.lyricsQuery = clampStr(q, 120) || null; broadcast(); });
  on('clearQueue', () => { state.queue = []; broadcast(); });
  on('cheer', ({ emoji, from } = {}) => {
    const ok = ['🎉', '👏', '❤️', '🔥', '🥳', '🎆', '😂', '🍻'];
    if (ok.includes(emoji)) io.emit('cheer', { emoji, from: clampStr(from, 30) });
  });
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n⚠️ พอร์ต ${PORT} ถูกใช้อยู่ แอปอาจเปิดค้างไว้แล้ว ลองเข้า http://localhost:${PORT}/tv หรือปิดหน้าต่างเดิมก่อน\n`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, '0.0.0.0', () => {
  const url = remoteUrl();
  console.log('\n🎆 ปาร์ตี้คาราโอเกะปีใหม่ พร้อมแล้ว!');
  console.log(`   จอทีวี/คอม:  http://localhost:${PORT}/tv`);
  console.log(`   รีโมทมือถือ: ${url}  (มือถือต้องต่อ Wi-Fi วงเดียวกับคอม)\n`);
  if (process.env.NO_OPEN !== '1') {
    const open = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', `http://localhost:${PORT}/tv`]]
      : process.platform === 'darwin' ? ['open', [`http://localhost:${PORT}/tv`]] : ['xdg-open', [`http://localhost:${PORT}/tv`]];
    try { spawn(open[0], open[1], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch {}
  }
});
