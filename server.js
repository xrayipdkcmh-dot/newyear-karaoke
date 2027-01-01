// ปาร์ตี้คาราโอเกะ - เซิร์ฟเวอร์หลัก (รันบนคอม PC)
const express = require('express');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn, fork } = require('child_process');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const yts = require('yt-search');
const { align } = require('./sync');
const { parseCaptions, syncToCaptions } = require('./captions');
const { fixThai, tidy } = require('./thai');
const { norm, lyricQueries, sameSong, sameArtist, sameWords } = require('./songname');
const { createGuestLink } = require('./guest');
const { createLog } = require('./log');
const { roughTimes } = require('./rough');
const { themeView, themeList, setTheme } = require('./themes');
const { pickClips, hasLyrics, rightLength, MAX_SECONDS } = require('./clips');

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
const sleep = ms => new Promise(ok => setTimeout(ok, ms));

// ---------- บันทึกเหตุการณ์ (log.js) ----------
const log = createLog(path.join(ROOT, 'logs'));
for (const [name, kind] of [['warn', 'เตือน'], ['error', 'ผิดพลาด']]) {   // ข้อผิดพลาดที่ขึ้นหน้าต่างดำ เก็บลงไฟล์ด้วย
  const print = console[name];
  console[name] = (...a) => { print.apply(console, a); log(kind, a.map(x => x && x.stack || x).join(' ')); };
}
process.on('uncaughtExceptionMonitor', e => log('แอปล่ม', e && e.stack || e));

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
  lastHost = (lanAddresses()[0] || { address: lastHost }).address;            // Wi-Fi หลุดชั่วคราว ใช้ที่อยู่เดิมไปก่อน
  return `http://${process.env.PUBLIC_HOST || lastHost}:${PORT}/remote`;
}
let lastHost = 'localhost', shownUrl = null, tickAt = Date.now();
setInterval(() => {
  const url = remoteUrl(), gap = Date.now() - tickAt;
  tickAt = Date.now();
  if (gap > 30e3) log('เครื่องพัก', `เครื่องหยุดไป ${Math.round(gap / 60e3)} นาที เพิ่งตื่น`);
  if (shownUrl && url !== shownUrl) { log('เครือข่าย', `เปลี่ยนเป็น ${url}`); io.emit('guest'); }   // จอหลักมาอ่าน QR ใหม่
  shownUrl = url;
}, Number(process.env.NET_POLL) || 5000).unref();
const isThisPC = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
app.get('/api/info', async (req, res) => {
  const url = remoteUrl(), guest = isThisPC(req) ? link.info() : { state: 'off' };   // รหัสเข้างานขึ้นเฉพาะจอหลักบนคอมเครื่องนี้
  const qr = await QRCode.toDataURL(guest.entry || url, { margin: 1, width: 512, color: { dark: '#1a0b2e', light: '#ffffff' } });
  res.json({ url, qr, guest: { state: guest.state, url: guest.url, code: guest.code, error: guest.error, waited: guest.waited, limited: guest.limited }, addresses: lanAddresses(), vocalCutAvailable: !!ytdlpPath() || canAutoInstall() });
});
// เปิด/ปิดลิงก์ออนไลน์ได้จากคอมเครื่องนี้เท่านั้น จำไว้ใช้รอบหน้าด้วย
const SETTINGS = path.join(CACHE_DIR, 'settings.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch { return {}; } };
app.post('/api/guest', (req, res) => {
  if (!isThisPC(req) || !req.is('json') || typeof (req.body || {}).on !== 'boolean') return res.status(403).end();
  fs.writeFileSync(SETTINGS, JSON.stringify({ ...readSettings(), guestLink: req.body.on }));
  if (req.body.on) link.open(); else link.close();
  res.json({ ok: true });
});

// ---------- ค้นหาเพลงจาก YouTube ----------
// ธีมงานและชื่องาน: เลือกจากหน้าเริ่มบนคอมเครื่องนี้ จำไว้ใช้รอบหน้า
app.get('/api/themes', (req, res) => res.json(themeList(readSettings())));
app.post('/api/theme', (req, res) => {
  if (!isThisPC(req) || !req.is('json')) return res.status(403).end();
  const next = setTheme(readSettings(), req.body || {});
  if (!next) return res.status(400).end();
  fs.writeFileSync(SETTINGS, JSON.stringify(next));
  theme = themeView(next); broadcast();
  res.json({ ok: true });
});
app.get('/api/search', search);
async function search(req, res) {
  let q = String(req.query.q || '').trim().slice(0, 120);
  if (!q) return res.json([]);
  const asked = q, karaoke = req.query.karaoke === '1';
  if (karaoke && !/karaoke|คาราโอเกะ/i.test(q)) q += ' คาราโอเกะ karaoke';
  try {
    let found = await youtube(q), r = pickClips(found, asked, karaoke);
    for (const extra of [' official mv', /\p{Script=Thai}/u.test(asked) ? ' เนื้อเพลง' : ' lyrics']) {   // เหลือน้อยหลังตัดคลิปแสดงสดและคลิปยาว ค้นเพิ่มแบบเจาะจง
      if (!r.few) break;
      found = found.concat(await youtube(asked + extra).catch(() => [])); r = pickClips(found, asked, karaoke);
    }
    log('ค้นหา', `${q} | เจอ ${found.length} แสดง ${r.clips.length}`);
    res.json(r.clips.slice(0, 25));
  } catch (e) {
    console.error('search error', q, e.message);
    res.status(500).json({ error: 'ค้นหาไม่สำเร็จ ลองใหม่อีกครั้ง' });
  }
}
const searched = new Map();     // คำเดิมภายใน 30 นาทีใช้ผลเดิม ตอบเร็วและไม่ถาม YouTube ถี่จนโดนบล็อก
async function youtube(q) {
  const key = q.toLowerCase(), old = searched.get(key);
  if (old && Date.now() - old.at < 30 * 60e3) return old.list;
  const r = await yts(q).catch(() => sleep(1000).then(() => yts(q)));          // สะดุดครั้งเดียวไม่ต้องให้คนกดใหม่
  const list = (r.videos || []).map(v => ({
    videoId: v.videoId, title: v.title, author: v.author && v.author.name,
    duration: v.timestamp, seconds: v.seconds, views: v.views, thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
  }));
  if (list.length) { searched.delete(key); searched.set(key, { at: Date.now(), list }); if (searched.size > 300) searched.delete(searched.keys().next().value); }
  return list;
}

// ---------- เนื้อร้องซิงค์ (LRCLIB) ----------
async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'karaoke-client/1.0' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, wait: Number(r.headers.get('retry-after')) || 0 });
  return r.json();
}
// LRCLIB ปฏิเสธเมื่อค้นถี่ (429) จึงค้นได้ทันที 6 ครั้ง แล้วเว้นครั้งละ 0.7 วิ ไม่สำเร็จให้ลองใหม่
const LRCLIB = process.env.LRCLIB || 'https://lrclib.net';
const lrcFound = new Map();
let lrcSlots = 6, lrcAt = Date.now(), lrcRest = 0;
async function lrcTurn() {
  for (;;) {
    const now = Date.now();
    lrcSlots = Math.min(6, lrcSlots + (now - lrcAt) / 700); lrcAt = now;
    if (now >= lrcRest && lrcSlots >= 1) { lrcSlots--; return; }
    await sleep(100);
  }
}
function lrcSearch(q) {
  if (!lrcFound.has(q)) {
    const p = (async () => {
      for (let n = 0; ; n++) {
        await lrcTurn();
        try { const list = await fetchJson(LRCLIB + '/api/search?q=' + encodeURIComponent(q)); return Array.isArray(list) ? list : []; }
        catch (e) {
          if (n >= 2) throw e;
          if (e.status === 429) lrcRest = Date.now() + Math.min(30, e.wait || 3 * (n + 1)) * 1000;
          else await sleep(1000);
        }
      }
    })();
    lrcFound.set(q, p);
    p.catch(() => lrcFound.delete(q));
  }
  return lrcFound.get(q);
}
// คืนคำร้องที่เป็นไปได้ทุกชุด เรียงจากที่น่าจะตรงที่สุด (จำผลไว้ เพราะจอหลักถามซ้ำระหว่างรอปรับเวลา)
// ค้นไม่สำเร็จ (เน็ตสะดุด) ใช้ชุดที่ได้ไปก่อน แล้วค้นใหม่เป็นระยะ ไม่เกิน 5 ครั้ง ครบแล้วพัก 10 นาที
const sheetCache = new Map(), looking = new Map(), lookFails = new Map();
const LOOK_AGAIN = [5e3, 15e3, 30e3, 60e3, 600e3];
const sheetKey = (title, author, seconds, q) => [title, author, seconds, q].join('|');
const lookingStill = key => { const f = lookFails.get(key); return !!f && f.n < LOOK_AGAIN.length; };
function findSheets(...args) {
  const key = sheetKey(...args), f = lookFails.get(key);
  if (sheetCache.has(key)) return Promise.resolve(sheetCache.get(key));
  if (f && Date.now() < f.at) return Promise.resolve(f.sheets);
  if (!looking.has(key)) looking.set(key, searchSheets(...args).then(({ sheets, failed }) => {
    if (!failed) { sheetCache.set(key, sheets); lookFails.delete(key); return sheets; }
    const n = (f && f.n < LOOK_AGAIN.length ? f.n : 0) + 1;
    lookFails.set(key, { n, at: Date.now() + LOOK_AGAIN[n - 1], sheets });
    return sheets;
  }).finally(() => looking.delete(key)));
  return looking.get(key);
}
/* sure = ชื่อเพลงและศิลปินตรงกับคลิป ชุดที่ตรงแค่ชื่อเพลงอาจเป็นเพลงของคนอื่น ใช้ได้เมื่อซับของคลิปยืนยันเท่านั้น */
async function searchSheets(title, author, seconds, customQuery) {
  let failed = false;
  const search = async q => {
    try { return await lrcSearch(q); }
    catch (e) { failed = true; console.warn('lyrics error', q, e.message); return []; }
  };
  const usable = x => x.syncedLyrics || x.plainLyrics;
  let list = [];
  if (customQuery) {                                  // ค้นเอง: เชื่อเพลงแรกที่เจอ แล้วเลือกเฉพาะเวอร์ชันอื่นของเพลงเดียวกัน
    const found = (await search(customQuery)).filter(usable), top = [...found].sort((a, b) => !!b.syncedLyrics - !!a.syncedLyrics)[0];
    if (top) list = found.filter(x => norm(x.artistName) === norm(top.artistName) && sameSong(x.trackName, top.trackName)).map(x => ({ ...x, sure: true, exact: 2 }));
  }
  const custom = list.length > 0;
  if (!custom) {
    const { first, more } = lyricQueries(title, author), seen = new Set();
    const ask = async queries => list.push(...(await Promise.all(queries.map(search))).flat().filter(x => usable(x) && !seen.has(x.id) && seen.add(x.id))
      .map(x => ({ ...x, exact: sameSong(x.trackName, title, x.artistName), sure: sameArtist(x.artistName, title, author, x.trackName) })).filter(x => x.exact));
    await ask(first);
    if (!list.some(x => x.sure && x.syncedLyrics)) await ask(more);
    list = originalOnly(list, title);
    if (list.some(x => x.sure && x.exact === 2)) list = list.filter(x => x.exact === 2);      // มีชื่อที่ตรงพอดี ไม่เอาเพลงอื่นของศิลปินเดียวกันที่ชื่อสั้นกว่า
  }
  const score = x => (x.sure ? 2000 : 0) + (x.syncedLyrics ? 1000 : 0) - (seconds && x.duration ? Math.min(400, Math.abs(x.duration - seconds)) : 0);
  const same = new Set();
  let sheets = list.sort((a, b) => score(b) - score(a))          // เรียงก่อนตัดซ้ำ เนื้อเดียวกันมีหลายความยาว เอาอันที่ใกล้คลิป
    .filter(x => !same.has(x.syncedLyrics || x.id) && same.add(x.syncedLyrics || x.id)).slice(0, 12).map(x => ({
      synced: !!x.syncedLyrics, trackName: x.trackName, artistName: x.artistName, sure: x.sure,
      // ความยาวต่างจากคลิปมาก แปลว่าคลิปมีช่วงนำหรือตัดต่อ ถ้ายังไม่ได้ปรับเวลาจะไม่ตรง (ถ้าค้นเองให้เชื่อคนค้น)
      mismatch: !custom && !!seconds && !!x.duration && Math.abs(x.duration - seconds) > 8,
      ...fixThai(x.syncedLyrics ? parseLrc(x.syncedLyrics) : String(x.plainLyrics).split('\n').map(text => ({ time: null, text: withoutTranslation(text.replace(/\[[^\]]*\]/g, '')) }))),
    }));
  // ศิลปินเขียนต่างกันจนเทียบไม่ได้ แต่เนื้อเหมือนชุดที่ศิลปินตรง คือเพลงเดียวกัน
  const sure = sheets.filter(s => s.sure);
  for (const s of sheets) if (!s.sure && sure.some(k => sameWords(k.lines, s.lines))) s.sure = true;
  sheets.sort((a, b) => b.sure - a.sure || b.synced - a.synced || a.mismatch - b.mismatch);
  if (sheets.some(s => s.sure && s.synced && !s.broken)) sheets = sheets.filter(s => !s.broken);
  return { sheets: sheets.slice(0, 8), failed };
}
// บางชุดใส่คำแปลหรือคำอ่านมาด้วย เอาเฉพาะคำที่ร้องจริง
const SCRIPTS = { th: /\p{Script=Thai}/u, ko: /\p{Script=Hangul}/u, ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, zh: /\p{Script=Han}/u, en: /\p{Script=Latin}/u };
const scriptOf = text => Object.keys(SCRIPTS).find(k => SCRIPTS[k].test(text)) || '';
// แบบที่ 1: "คำร้อง^คำแปล" ในบรรทัดเดียวกัน
function withoutTranslation(text) {
  return text.split('^').map(t => t.trim()).find(Boolean) || '';
}
// แบบที่ 2: คำแปลเป็นอีกบรรทัดที่เวลาเดียวกัน แต่คนละภาษา (บรรทัดแรกคือคำร้อง ส่วนภาษาเดียวกันคือร้องคู่ ให้เก็บไว้)
function dropTranslatedLines(lines) {
  let first = null;
  return lines.filter(l => {
    if (!l.text) return true;
    if (!first || first.time !== l.time) { first = l; return true; }
    return scriptOf(l.text) === scriptOf(first.text);
  });
}
// แบบที่ 3: ทั้งชุดเป็นคำแปลหรือคำอ่าน ให้ตัดออกถ้ามีชุดที่เป็นภาษาเดียวกับชื่อคลิป
function originalOnly(list, title) {
  const prefer = keep => { const l = list.filter(keep); if (l.length) list = l; };
  prefer(x => !/translat|romani[sz]|แปล|คำอ่าน/i.test(x.trackName + ' ' + x.artistName));
  if (/\beng(lish)?\b|อังกฤษ|แปล|ซับ/i.test(title)) return list;    // คลิปเวอร์ชันอังกฤษหรือมีซับ ชื่อคลิปบอกภาษาที่ร้องไม่ได้
  const script = scriptOf(String(title || ''));
  if (script && script !== 'en') prefer(x => SCRIPTS[script].test(x.syncedLyrics || x.plainLyrics || ''));
  return list;
}
function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc).split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = withoutTranslation(raw.replace(/\[[^\]]*\]/g, ''));
    for (const m of tags) lines.push({ time: Number(m[1]) * 60 + Number(m[2]), text });
  }
  return dropTranslatedLines(lines.sort((a, b) => a.time - b.time));
}
app.get('/api/lyrics', async (req, res) => {
  const { id, title, author, q } = req.query;
  const seconds = Number(req.query.seconds) || 0;
  const sheets = await findSheets(title, author, seconds, q), sure = sheets.filter(s => s.sure);
  const again = lookingStill(sheetKey(title, author, seconds, q));       // ค้นไม่สำเร็จ กำลังจะค้นใหม่
  const reply = r => { r.pending = r.pending || again; noteLyrics(id, title, r); res.json(r); };
  const caps = VALID_ID.test(id) && !KARAOKE_CLIP.test(title) ? captionsFor(id, songLanguage(sheets, title)) : { done: true, tracks: [] };
  // ศิลปินไม่ตรง ใช้ได้ต่อเมื่อข้อความตรงกับซับของคลิป (เช่นคลิปร้องใหม่ที่ไม่บอกเจ้าของเดิม)
  const proven = !sure.length && sheets.length && caps.tracks.length ? syncToText(caps, sheets) : null;
  const usable = proven ? sheets.filter(s => s.trackName === proven.trackName && s.artistName === proven.artistName) : sure;
  const synced = usable.filter(s => s.synced);
  // ไม่มีในคลังเนื้อเพลง หรือที่มีอยู่เสีย แต่เจ้าของคลิปใส่ซับไว้: ใช้ซับเป็นเนื้อร้อง
  const own = !q && (!synced.length || synced[0].broken) && caps.done && captionSheet(caps, title);
  if (own && synced.length) return reply({ ...own, found: true, aligned: 'captions', pending: false });
  const j = VALID_ID.test(id) ? aiJob(id) : null;
  if (!synced.length) {
    const placed = proven || (usable.length && caps.tracks.length ? syncToText(caps, usable) : null);   // มีเนื้อร้องแต่ไม่มีเวลา ใช้เวลาจากซับ
    if (placed) return reply({ ...placed, synced: true, found: true, mismatch: false, pending: false });
    if (own) return reply({ ...own, found: true, aligned: 'captions', pending: false });
    if (!usable.length) return reply({ lines: [], found: false, other: sheets.length > 0, pending: !caps.done });
    // ไม่มีเวลาจากที่ไหนเลย: กะเวลาให้เนื้อเลื่อนเอง แล้วปรับอีกครั้งเมื่อรู้ว่าช่วงไหนมีคนร้อง
    const lines = roughTimes(usable[0].lines, seconds, j && j.complete ? j.env : null);
    return reply({ ...usable[0], lines: lines || [], rough: !!lines, found: true, mismatch: false, pending: !caps.done || voicePending(id) });
  }
  const byText = caps.tracks.length ? syncToText(caps, synced) : null;
  const pending = !caps.done || voicePending(id);
  // มีซับ: ใช้เวลาจากซับ แล้วให้เสียงร้องช่วยปรับละเอียด ถ้าเสียงบอกต่างจากซับมากแปลว่าเสียงเดาผิด
  const byVoice = j && syncToVoice(j, byText ? [byText] : synced, q);
  const fixed = byVoice && (!byText || byVoice.shifts.every(x => Math.abs(x) <= 1)) ? { ...(byText || synced[byVoice.index]), lines: byVoice.lines, aligned: 'voice' } : byText;
  if (fixed) return reply({ ...fixed, found: true, mismatch: false, pending });
  reply({ ...synced[0], found: true, pending });
});
let lyricsNote = '';
function noteLyrics(id, title, r) {
  const how = !r.found ? (r.other ? 'ไม่ขึ้น ชื่อเพลงตรงแต่ศิลปินไม่ตรง' : 'ไม่พบ') : r.rough ? 'ขึ้นแล้ว เลื่อนเอง ไม่มีเวลากำกับ' : !r.synced ? 'ไม่ขึ้น ไม่มีเวลากำกับ' : r.mismatch ? 'ไม่ขึ้น ความยาวไม่ตรงคลิป' : `ขึ้นแล้ว เวลาจาก${r.aligned === 'voice' ? 'เสียงร้อง' : r.aligned ? 'ซับ' : 'คลังเนื้อเพลง'}`;
  const note = `${title} [${id}] | ${how}${r.found ? ` | ${r.trackName} - ${r.artistName}` : ''}${r.pending ? ' | กำลังหาต่อ' : ''}`;
  if (note !== lyricsNote) log('เนื้อเพลง', lyricsNote = note);
  if (state.current && state.current.videoId === id && state.lyricsRough !== !!r.rough) { state.lyricsRough = !!r.rough; broadcast(); }
}

// ---------- ซับ (CC) ของคลิป: ใช้บอกเวลาคำร้อง และใช้เป็นเนื้อร้องเมื่อคลังเนื้อเพลงไม่มีเพลงนี้ ----------
function songLanguage(sheets, title) {
  // ชุดที่ศิลปินไม่ตรงอาจเป็นเพลงคนละภาษา ถ้าชื่อคลิปบอกภาษาได้ให้ดูจากชื่อคลิป
  if (sheets.length && !sheets[0].sure && !['', 'en'].includes(scriptOf(String(title || '')))) sheets = [];
  const lines = sheets.length ? sheets[0].lines.map(l => l.text).filter(Boolean) : [String(title || '')];
  const n = {};
  for (const l of lines) { const k = scriptOf(l); if (k && k !== 'en') n[k] = (n[k] || 0) + 1; }
  const [lang, count] = Object.entries(n).sort((a, b) => b[1] - a[1])[0] || ['en', lines.length];
  return count >= lines.length * 0.2 ? lang : 'en';      // เพลงอังกฤษอาจมีคำภาษาอื่นแทรก
}
const CAPTION_CODES = { en: 'en,en-US,en-GB', zh: 'zh,zh-Hans,zh-Hant,zh-CN,zh-TW,zh-HK' };
const captions = new Map();                               // videoId|ภาษา -> { done, tracks }
function captionFiles(id) {
  return fs.readdirSync(CACHE_DIR).filter(n => n.startsWith(id + '.') && n.endsWith('.json3'));
}
function captionsFor(id, lang) {
  const key = id + '|' + lang;
  if (!captions.has(key)) {
    const c = { done: false, own: false, tracks: [] };
    captions.set(key, c);
    keepTrying('โหลดซับ', id, () => fetchCaptions(id, lang, c)).catch(() => { c.failed = true; }).finally(() => { c.done = true; });
  }
  return captions.get(key);
}
// โหลดไม่สำเร็จ ลองใหม่เองเท่าที่เพลงนั้นยังเล่นอยู่หรือใกล้ถึงคิว
const RETRY = (process.env.RETRY_MS || '15000,45000,120000').split(',').map(Number);
const nearSongs = () => [state.current, ...state.queue.slice(0, 3)].filter(Boolean);
async function keepTrying(what, id, run) {
  const wanted = () => nearSongs().some(s => s.videoId === id);
  for (let n = 0; ; n++) {
    try { return await run(); }
    catch (e) {
      const more = n < RETRY.length && wanted();
      console.warn(`${what}ไม่สำเร็จ`, id, e.message, more ? `| ลองใหม่ใน ${RETRY[n] / 1000} วิ` : '');
      if (!more) throw e;
      await sleep(RETRY[n]);
      if (!wanted()) throw e;
    }
  }
}
async function fetchCaptions(id, lang, c) {
  const read = auto => {
    c.tracks = captionFiles(id).filter(n => { const code = n.slice(12, -6); return code.split('-')[0] === lang && code.endsWith('-orig') === auto; })
      .map(n => { try { return parseCaptions(JSON.parse(fs.readFileSync(path.join(CACHE_DIR, n), 'utf8'))); } catch { return []; } }).filter(t => t.length);
    c.own = !auto && c.tracks.length > 0;
    return c.tracks.length > 0;
  };
  if (read(false) || read(true)) { c.done = true; return; }   // เคยโหลดไว้แล้ว
  await Promise.resolve(downloads.get(id)).catch(() => {});   // ให้เสียงเพลงได้โหลดก่อน
  const bin = await ensureYtdlp();
  // ซับที่เจ้าของคลิปใส่เองก่อน ถ้าไม่มีจึงใช้ซับที่ YouTube ฟังเอง (-orig = ภาษาที่ร้องจริง ไม่ใช่คำแปลอัตโนมัติ)
  let failed = null;
  for (const auto of [false, true]) {
    await runYtdlp(bin, ['--js-runtimes', 'node:' + process.execPath, '--skip-download', '--no-playlist',
      auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', auto ? lang + '-orig' : CAPTION_CODES[lang] || lang, '--sub-format', 'json3',
      '-o', path.join(CACHE_DIR, '%(id)s.%(ext)s'), `https://www.youtube.com/watch?v=${id}`]).catch(e => { failed = e; });
    if (read(auto)) return;
  }
  if (failed) throw failed;
}
function syncToText(caps, synced) {
  caps.sync = caps.sync || new WeakMap();                     // จอหลักถามซ้ำเป็นระยะ เทียบชุดเดิมครั้งเดียวพอ
  if (!caps.sync.has(synced[0])) {
    const r = syncToCaptions(synced.map(s => s.lines), caps.tracks);
    caps.sync.set(synced[0], r && { ...synced[r.index], lines: r.lines, aligned: 'captions' });
  }
  return caps.sync.get(synced[0]);
}
function captionSheet(caps, title) {
  if (!caps.own || songLanguage([], title) === 'en') return null;    // ชื่อคลิปเป็นอังกฤษบอกไม่ได้ว่าซับเป็นคำร้องหรือคำแปล
  const lines = [];
  for (const c of caps.tracks[0]) {
    const text = tidy(withoutTranslation(c.text));
    if (!text || /^\(.*\)$/.test(text)) continue;
    const last = lines.at(-1);
    if (last && c.time - last.end > 4) lines.push({ time: last.end, text: '' });   // ช่วงดนตรี
    lines.push({ time: c.time, end: c.end, text });
  }
  if (lines.length < 8) return null;
  return { synced: true, trackName: title, artistName: 'ซับของคลิป', mismatch: false, lines: lines.map(({ time, text }) => ({ time, text })) };
}

// ---------- ตัดเสียงนักร้อง: โหลดเสียงด้วย yt-dlp แล้วแยกเสียงด้วย AI (ถ้าใช้ AI ไม่ได้ เบราว์เซอร์ทำ center-cancel แทน) ----------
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
    const bin = await ensureYtdlp(), t0 = Date.now();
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
    log('โหลดเสียง', `${videoId} เสร็จใน ${Math.round((Date.now() - t0) / 1000)} วิ`);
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

// ---------- แยกเสียงนักร้องด้วย AI (separate.js) ----------
// ไฟล์ที่ต้องใช้ โหลดครั้งแรกครั้งเดียว ตรวจ sha256 ก่อนใช้เสมอ
const AI_MODEL = { file: 'UVR_MDXNET_3_9662.onnx', sha: 'e02220e80d8253f4c2209f8924298b2b686bbdf2868b788ff5500fb9bd94aadc',
  url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR_MDXNET_3_9662.onnx' };
const FFMPEG_SHA = {
  'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
  'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
};
async function fetchChecked(url, sha, dest, gz) {
  if (fs.existsSync(dest)) return dest;
  console.log('กำลังดาวน์โหลดส่วนประกอบ (ครั้งแรกครั้งเดียว)...', path.basename(dest));
  const r = await fetch(url);
  if (!r.ok) throw new Error('ดาวน์โหลดไม่สำเร็จ HTTP ' + r.status);
  let buf = Buffer.from(await r.arrayBuffer());
  if (crypto.createHash('sha256').update(buf).digest('hex') !== sha) throw new Error('ไฟล์โหลดมาไม่สมบูรณ์ ' + path.basename(dest));
  if (gz) buf = zlib.gunzipSync(buf);
  fs.writeFileSync(dest + '.tmp', buf, { mode: 0o755 });
  fs.renameSync(dest + '.tmp', dest);
  return dest;
}
const ai = { state: 'setup', worker: null, jobs: new Map() };   // state: setup | ready | off,  jobs: videoId -> { chunks, done, complete, error, ms }
const aiFile = id => path.join(CACHE_DIR, id + '.ai.pcm');
const voiceFile = id => path.join(CACHE_DIR, id + '.voice.json');   // ความดังเสียงร้องตลอดเพลง ใช้ปรับเวลาคำร้อง
async function setupAI() {
  if (process.env.NO_AI === '1') { ai.state = 'off'; return; }
  try {
    require.resolve('onnxruntime-node');
    const key = `${process.platform}-${process.arch}`;
    const model = await fetchChecked(AI_MODEL.url, AI_MODEL.sha, path.join(BIN_DIR, AI_MODEL.file));
    const ffmpeg = await fetchChecked(`https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-${key}.gz`, FFMPEG_SHA[key],
      path.join(BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), true);
    startWorker(model, ffmpeg);
  } catch (e) {
    ai.state = 'off';
    console.warn('ใช้ AI ตัดเสียงร้องไม่ได้ จะใช้วิธีเดิมแทน:', e.code === 'MODULE_NOT_FOUND' ? 'ยังไม่ได้ติดตั้ง onnxruntime-node' : e.message);
  }
}
let workerCrashes = 0;
function startWorker(model, ffmpeg) {
  const w = ai.worker = fork(path.join(ROOT, 'separate.js'), [model, ffmpeg], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  w.on('error', e => console.warn('AI error', e.message));
  w.on('message', m => {
    if (m.ready) { ai.state = 'ready'; console.log('🎚️ AI ตัดเสียงร้องพร้อมใช้'); prefetch(); return; }
    if (m.fatal) { console.warn('AI error', m.fatal); return; }
    const j = ai.jobs.get(m.id);
    if (!j || j.complete) return;
    if (m.chunks) { j.chunks = m.chunks; j.done = Array(m.chunks).fill(0); j.env = Array(m.chunks * 250).fill(null); }
    if (m.chunk !== undefined && j.chunks) { j.done[m.chunk] = 1; m.env.forEach((v, i) => { j.env[m.chunk * 250 + i] = v; }); j.ms = j.ms ? j.ms * 0.7 + m.ms * 0.3 : m.ms; }
    if (m.complete) { fs.writeFileSync(voiceFile(m.id), JSON.stringify(j.env)); j.complete = true; log('AI', `${m.id} แยกเสียงเสร็จใน ${Math.round((Date.now() - j.t0) / 1000)} วิ`); pruneAI(); }
    if (m.error) { j.error = m.error; console.warn('AI error', m.id, m.error); }
  });
  w.on('exit', () => {   // ล้มระหว่างงานให้เปิดใหม่ ถ้าล้มซ้ำๆ กลับไปใช้วิธีเดิม
    ai.state = 'off';
    for (const [id, j] of ai.jobs) if (!j.complete) ai.jobs.delete(id);
    if (workerCrashes++ < 2) setTimeout(() => startWorker(model, ffmpeg), 1000);
    else console.warn('AI ตัดเสียงร้องหยุดทำงาน จะใช้วิธีเดิมแทน');
  });
}
const CHUNK_BYTES = (44100 * 5 + 2 * 2205) * 4;     // ต้องตรงกับ separate.js และ tv.js
const MAX_AI_FILES = Number(process.env.MAX_AI_FILES) || 200;   // เพลงละราว 50 MB เก็บไว้ไม่เกินประมาณ 10 GB
const MAX_AI_BYTES = Math.ceil(MAX_SECONDS / 5 + 2) * CHUNK_BYTES;      // ใหญ่กว่านี้คือคลิปยาวจากเวอร์ชันเก่า ไม่ใช้แล้ว
function pruneAI() {
  const keep = new Set([state.current, ...state.queue].filter(Boolean).map(s => s.videoId + '.ai.pcm'));
  const files = fs.readdirSync(CACHE_DIR).filter(n => n.endsWith('.ai.pcm')).map(n => { const s = fs.statSync(path.join(CACHE_DIR, n)); return { n, t: s.mtimeMs, big: s.size > MAX_AI_BYTES }; }).sort((a, b) => b.t - a.t);
  for (const { n } of files.filter((f, i) => f.big || i >= MAX_AI_FILES)) if (!keep.has(n)) { try { fs.unlinkSync(path.join(CACHE_DIR, n)); ai.jobs.delete(n.slice(0, 11)); } catch {} }
}
function aiJob(id) {
  let j = ai.jobs.get(id);
  if (!j && fs.existsSync(aiFile(id))) {            // เคยทำไว้แล้วจากรอบก่อน
    try {
      const chunks = fs.statSync(aiFile(id)).size / CHUNK_BYTES, env = JSON.parse(fs.readFileSync(voiceFile(id), 'utf8'));
      if (Number.isInteger(chunks) && chunks > 0) ai.jobs.set(id, j = { chunks, done: Array(chunks).fill(1), env, complete: true });
    } catch {}   // ไฟล์จากเวอร์ชันเก่าที่ยังไม่มีข้อมูลเสียงร้อง ให้ทำใหม่
  }
  return j;
}
/* ปรับเวลาคำร้องตามเสียงนักร้องที่ AI แยกได้ ทำซ้ำเมื่อรู้เพิ่มทุก 4 ท่อน */
function syncToVoice(j, synced, q) {
  const n = j.done.filter(Boolean).length;
  if (n < 6) return null;
  if (!j.sync || j.sync.q !== q || j.sync.sheets !== synced[0] || (n !== j.sync.n && (j.complete || n - j.sync.n >= 4))) {
    const same = j.sync && j.sync.q === q && j.sync.sheets === synced[0];
    // ระหว่างทางถ้ารอบนี้ไม่มั่นใจ ใช้ผลรอบก่อนไปก่อน คำร้องจะได้ไม่กระโดดกลับ
    const result = align(synced.map(s => s.lines), j.env) || (same && !j.complete ? j.sync.result : null);
    j.sync = { n, q, sheets: synced[0], result };
  }
  return j.sync.result;
}
const KARAOKE_CLIP = /karaoke|คาราโอเกะ|instrumental|backing track/i;   // มักไม่มีเสียงนักร้องให้จับเวลา
// เพลงที่มีเสียงร้องเตรียมไว้ทุกเพลง เพราะเนื้อเพลงเปิดเองทุกเพลง ส่วนคลิปคาราโอเกะทำเมื่อกดตัดเสียงเท่านั้น
function wantsAI(s) { return (s === state.current && state.vocalCut) || (ai.state !== 'off' && !KARAOKE_CLIP.test(s.title)); }
function voicePending(id) {
  const s = [state.current, ...state.queue].find(x => x && x.videoId === id), j = aiJob(id);
  return !!s && ai.state !== 'off' && wantsAI(s) && !noAudio.has(id) && !(j && (j.complete || j.error));
}
let playhead = { id: null, at: 0 };                  // จอหลักบอกว่ากำลังเล่นถึงไหน จะได้ทำท่อนนั้นก่อน
function scheduleAI() {
  if (ai.state !== 'ready') return;
  const want = [];
  for (const s of nearSongs()) {
    if (!wantsAI(s) || want.some(w => w.id === s.videoId)) continue;
    const file = cachedAudio(s.videoId);
    let j = aiJob(s.videoId);
    if (!file || (j && (j.complete || j.error))) continue;
    if (!j) ai.jobs.set(s.videoId, j = { chunks: 0, done: [], complete: false, t0: Date.now() });
    want.push({ id: s.videoId, file, out: aiFile(s.videoId), at: s === state.current && playhead.id === s.videoId ? playhead.at : 0 });
  }
  const keep = [state.current, ...state.queue].filter(Boolean).map(s => s.videoId);
  let dropped = 0;
  for (const [id, j] of ai.jobs) if (!j.complete && !keep.includes(id)) { ai.jobs.delete(id); dropped++; if (!j.error) log('AI', `${id} เลิกทำ เพลงออกจากคิวแล้ว`); }
  if (want.length || dropped) ai.worker.send({ jobs: want, keep });
}
app.get('/api/ai/:id/status', (req, res) => {
  const { id } = req.params, at = Number(req.query.at) || 0;
  if (!VALID_ID.test(id)) return res.status(400).json({ error: 'bad id' });
  const j = aiJob(id);
  if (state.current && state.current.videoId === id && !(j && j.complete)) {
    const moved = playhead.id !== id || Math.abs(at - playhead.at) > 8;   // เพิ่งเปิดปุ่ม หรือกระโดดไปช่วงอื่นของเพลง
    playhead = { id, at };
    if (moved || !j) scheduleAI();
  }
  res.json({ state: ai.state, chunks: j ? j.chunks : 0, done: j ? j.done.join('') : '', complete: !!(j && j.complete), error: !!(j && j.error), ms: j ? j.ms || 0 : 0 });
});
app.get('/api/ai/:id/:chunk', (req, res) => {
  const { id } = req.params, c = Number(req.params.chunk), j = VALID_ID.test(id) && aiJob(id);
  if (!j || !j.done[c]) return res.status(404).end();
  fs.open(j.complete ? aiFile(id) : aiFile(id) + '.part', 'r', (e, fd) => {
    if (e) return res.status(404).end();
    fs.read(fd, Buffer.alloc(CHUNK_BYTES), 0, CHUNK_BYTES, c * CHUNK_BYTES, (e2, n, buf) => {
      fs.close(fd, () => {});
      if (e2 || n !== CHUNK_BYTES) return res.status(404).end();
      res.type('application/octet-stream').send(buf);
    });
  });
});

// ---------- สถานะปาร์ตี้ (คิวเพลง) ----------
let nextId = Date.now();     // ไม่ซ้ำกับรอบก่อน จอหลักที่เปิดค้างไว้จะได้แยกเพลงถูก
const state = {
  queue: [],          // [{id, videoId, title, author, duration, seconds, thumb, singer}]
  current: null,      // เพลงที่กำลังเล่น
  playing: false,
  volume: 80,
  ...songDefaults(),
  // vocalCut ตัดเสียงนักร้อง, lyricsOn แสดงคำร้อง
  // musicLevel: % ความดังดนตรีตอนตัดเสียงร้อง (0-400) ตัดเสียงกลางแล้วเพลงมักเบาลงมาก จึงเร่งได้ถึง 4 เท่า
  sideOpen: true,     // แถบ QR/คิวทางขวาของจอใหญ่ (false = ยุบไว้ เพลงเต็มจอ)
  // lyricsAuto: ปิดคำร้องไว้เองเพราะคลิปมีเนื้ออยู่แล้ว, lyricsRough: เนื้อเพลงนี้เลื่อนเองแบบกะเวลา
  // lyricsOffset: วินาที (+ = คำร้องมาช้าลง), lyricsQuery: ค้นเนื้อร้องเอง
  history: [],
};
// ตั้งใหม่ทุกครั้งที่ขึ้นเพลง ใครกดผิดจะได้ไม่ค้างไปเพลงของคนอื่น
// คลิปเนื้อเพลงหรือคาราโอเกะมีเนื้อบนภาพอยู่แล้ว เริ่มแบบปิดคำร้องของแอปไว้ เปิดเองได้ที่สวิตช์
function songDefaults(song) {
  const own = !!song && hasLyrics(song.title);
  return { vocalCut: false, musicLevel: 100, lyricsOn: !own, lyricsAuto: own, lyricsRough: false, lyricsOffset: 0, lyricsQuery: null };
}

// ---------- จำคิวไว้ในเครื่อง ปิดแอปหรือแอปล่มแล้วเปิดใหม่ร้องต่อได้ ----------
const PARTY = path.join(CACHE_DIR, 'party.json');
const KEEP_MS = 12 * 3600e3;                         // เก่ากว่านี้ถือว่าเป็นงานก่อน เริ่มคิวใหม่
let saving = null;
function saveParty() {
  clearTimeout(saving); saving = null;
  try { fs.writeFileSync(PARTY + '.tmp', JSON.stringify({ savedAt: Date.now(), state: { ...state, history: state.history.slice(0, 15) } })); fs.renameSync(PARTY + '.tmp', PARTY); }
  catch (e) { console.warn('บันทึกคิวไม่สำเร็จ', e.message); }
}
function restoreParty() {
  let p;
  try { p = JSON.parse(fs.readFileSync(PARTY, 'utf8')); } catch { return; }
  if (!p || !p.state || !(Date.now() - p.savedAt < KEEP_MS)) return;
  const song = s => !!s && VALID_ID.test(s.videoId) && Number.isFinite(s.id) && rightLength(s.seconds), old = p.state;
  const list = l => Array.isArray(l) ? l.filter(song) : [];
  for (const k of Object.keys(state)) if (typeof old[k] === typeof state[k] && !['queue', 'history', 'current'].includes(k)) state[k] = old[k];
  Object.assign(state, { queue: list(old.queue), history: list(old.history), current: song(old.current) ? old.current : null });
  if (!state.current) { state.current = state.queue.shift() || null; Object.assign(state, songDefaults(state.current)); state.playing = !!state.current; }
  if (state.current) log('คิว', `เอาคิวจากรอบก่อนกลับมา: ${state.current.title} และอีก ${state.queue.length} เพลง`);
}
let theme = themeView(readSettings());
function publicState() { return { ...state, theme, history: state.history.slice(0, 15) }; }
const toAll = (ev, data) => { io.emit(ev, data); link.emit(ev, data); };   // ทั้งเครื่องใน Wi-Fi และแขกที่เข้าทางลิงก์ออนไลน์
function broadcast() { toAll('state', publicState()); saving = saving || setTimeout(saveParty, 200); prefetch(); }
// เตรียมเสียงเพลงปัจจุบันและเพลงถัดไปล่วงหน้า เพื่อตัดเสียงร้องหรือปรับเวลาคำร้อง
const prefetched = new Map(), noAudio = new Set();    // prefetched: videoId -> รอบที่เตรียม, noAudio: ลองครบแล้วยังโหลดไม่ได้
function prefetch() {
  const near = new Set(nearSongs().map(s => s.videoId));
  for (const id of prefetched.keys()) if (!near.has(id)) { prefetched.delete(id); noAudio.delete(id); }   // กลับเข้าคิวเมื่อไรเริ่มลองใหม่
  for (const [key, c] of captions) if (c.failed && !near.has(key.slice(0, 11))) captions.delete(key);
  for (const s of nearSongs()) {
    const id = s.videoId;
    if (!wantsAI(s) || prefetched.has(id)) continue;
    const round = {};
    prefetched.set(id, round);
    keepTrying('โหลดเสียง', id, () => downloadAudio(id)).then(scheduleAI, () => { if (prefetched.get(id) === round) noAudio.add(id); });
    if (!KARAOKE_CLIP.test(s.title)) findSheets(s.title, s.author, s.seconds).then(l => captionsFor(id, songLanguage(l, s.title))).catch(() => {});
  }
  scheduleAI();
}
const label = s => `${s.title} [${s.videoId}] โดย ${s.singer}`;
function playNextFromQueue(why) {
  if (state.current) { state.history.unshift(state.current); log('จบเพลง', `${label(state.current)} | ${why}`); }
  state.history.length = Math.min(state.history.length, 15);
  state.current = state.queue.shift() || null;
  state.playing = !!state.current;
  Object.assign(state, songDefaults(state.current));
  broadcast();
  if (state.current) {
    log('ขึ้นเพลง', `${label(state.current)} | ${state.current.seconds} วิ | เหลือในคิว ${state.queue.length}`);
    toAll('toast', `🎤 ถึงคิว ${state.current.singer}: ${state.current.title}`);
  }
}
const MAX_QUEUE = 100;
function clampStr(s, n) { return String(s || '').slice(0, n); }

function onSocket(socket, guest) {
  const auth = socket.handshake.auth || {};
  let name = clampStr(auth.name, 30);
  const via = guest ? 'ออนไลน์' : auth.page === 'tv' ? 'จอหลัก' : 'Wi-Fi';
  const who = () => via === 'จอหลัก' ? via : `${name || 'ไม่ระบุชื่อ'} (${via})`;
  const did = (what, text = '') => log('กด', `${who()} ${what} ${text}`);
  // ข้อมูลผิดรูปแบบจากเครื่องใดเครื่องหนึ่งต้องไม่ทำให้ทั้งปาร์ตี้ล่ม
  const on = (ev, fn) => socket.on(ev, data => { try { fn(data); } catch (e) { console.warn('คำสั่งผิดรูปแบบ', ev, e.message); } });
  socket.emit('state', publicState());
  log('เข้า', who());
  socket.on('disconnect', why => log('ออก', `${who()} ${why}`));
  on('me', n => { name = clampStr(n, 30); });

  on('add', ({ song, singer, playNext } = {}) => {
    if (!song || !VALID_ID.test(song.videoId)) return;
    const seconds = Number(song.seconds) || 0;
    if (!(seconds > 0 && seconds <= MAX_SECONDS)) { did('เพิ่มไม่ได้ คลิปยาวเกิน', clampStr(song.title, 200)); return socket.emit('toast', `เพิ่มได้เฉพาะคลิปที่ยาวไม่เกิน ${MAX_SECONDS / 60} นาที`); }
    if (state.queue.length >= MAX_QUEUE) return socket.emit('toast', 'คิวเต็มแล้ว รอให้ร้องไปก่อนสักสองสามเพลงนะ');
    const item = {
      id: nextId++, videoId: song.videoId, title: clampStr(song.title, 200), author: clampStr(song.author, 100),
      duration: clampStr(song.duration, 12), seconds,
      thumb: `https://i.ytimg.com/vi/${song.videoId}/mqdefault.jpg`, singer: clampStr(singer, 30) || 'ไม่ระบุชื่อ',
    };
    did(playNext ? 'แทรกเพลง' : 'เพิ่มเพลง', label(item));
    if (playNext) state.queue.unshift(item); else state.queue.push(item);
    if (!state.current) playNextFromQueue(); else broadcast();
    socket.emit('toast', state.current === item ? 'เริ่มเล่นเพลงของคุณแล้ว' : playNext ? 'แทรกเป็นเพลงถัดไปแล้ว' : `เพิ่มเข้าคิวแล้ว (ลำดับที่ ${state.queue.indexOf(item) + 1})`);
  });
  on('remove', id => {
    const s = state.queue.find(s => s.id === id);
    if (!s) return;
    did('ลบเพลง', label(s));
    state.queue = state.queue.filter(x => x !== s); broadcast();
  });
  on('move', ({ id, dir } = {}) => {
    const i = state.queue.findIndex(s => s.id === id);
    if (i < 0) return;
    const [it] = state.queue.splice(i, 1);
    const j = dir === 'top' ? 0 : dir === 'up' ? Math.max(0, i - 1) : dir === 'down' ? Math.min(state.queue.length, i + 1) : i;
    state.queue.splice(j, 0, it);
    did('เลื่อนคิว', `${label(it)} จาก ${i + 1} เป็น ${j + 1}`);
    broadcast();
  });
  on('skip', () => playNextFromQueue(`ข้ามโดย ${who()}`));
  if (!guest) {
    on('playError', code => { if (state.current) log('เล่นไม่ได้', `${label(state.current)} | YouTube แจ้ง ${clampStr(code, 20)}`); });
    on('ended', currentId => { if (state.current && state.current.id === currentId) playNextFromQueue('เล่นจบ'); });
  }
  on('replay', () => { if (!state.current) return; did('ร้องใหม่'); state.playing = true; broadcast(); io.emit('command', { type: 'seek', to: 0 }); });
  on('playpause', () => { if (state.current) { state.playing = !state.playing; did(state.playing ? 'เล่นต่อ' : 'หยุด'); broadcast(); } });
  let volLog;
  on('volume', v => {
    state.volume = Math.max(0, Math.min(100, Number(v) || 0)); broadcast();
    clearTimeout(volLog); volLog = setTimeout(() => did('ความดัง', state.volume), 1000);   // ลากแถบครั้งหนึ่งบันทึกบรรทัดเดียว
  });
  // มีผลเฉพาะเพลงที่กำลังเล่น รีโมทส่ง { on, id } มา ถ้าเพลงเปลี่ยนไปแล้วระหว่างกดให้ทิ้ง
  const perSong = (ev, key, what) => on(ev, x => {
    const c = state.current, o = x && typeof x === 'object' ? x : { on: x, id: c && c.id };
    if (!c || o.id !== c.id) return;
    state[key] = !!o.on; if (key === 'lyricsOn') state.lyricsAuto = false;
    did(`${what} ${o.on ? 'เปิด' : 'ปิด'}`, label(c)); broadcast();
  });
  perSong('vocalCut', 'vocalCut', 'ตัดเสียงนักร้อง');
  perSong('lyricsOn', 'lyricsOn', 'แสดงคำร้อง');
  on('musicLevel', step => { if (!state.current) return; state.musicLevel = Math.max(0, Math.min(400, state.musicLevel + (Number(step) || 0))); did('เสียงดนตรี', state.musicLevel + '%'); broadcast(); });
  on('sideOpen', on => { state.sideOpen = !!on; did('แถบคิว', on ? 'เปิด' : 'ยุบ'); broadcast(); });
  // เนื้อที่เลื่อนเองคลาดได้หลายวินาที กดครั้งหนึ่งจึงเลื่อน 4 วิ (ราวหนึ่งบรรทัด) แทน 0.5 วิ
  on('lyricsOffset', d => { state.lyricsOffset = Math.round((state.lyricsOffset + (Number(d) || 0) * (state.lyricsRough ? 8 : 1)) * 10) / 10; did('จังหวะคำร้อง', state.lyricsOffset); broadcast(); });
  on('lyricsQuery', q => { state.lyricsQuery = clampStr(q, 120) || null; if (state.lyricsQuery) Object.assign(state, { lyricsOn: true, lyricsAuto: false });
    did('ค้นคำร้องเอง', state.lyricsQuery || ''); broadcast(); });
  on('clearQueue', () => { did('ล้างคิว', `${state.queue.length} เพลง`); state.queue = []; broadcast(); });
  on('cheer', ({ emoji, from } = {}) => {
    const ok = ['🎉', '👏', '❤️', '🔥', '🥳', '🎆', '😂', '🍻', '😍', '💯'];
    // s1 ถึง s20 = สติ๊กเกอร์ใน public/stickers
    if (ok.includes(emoji) || /^s([1-9]|1\d|20)$/.test(emoji)) { did('ส่งกำลังใจ', emoji); io.emit('cheer', { emoji, from: clampStr(from, 30) }); }
  });
}
io.on('connection', socket => onSocket(socket, false));
const link = createGuestLink({
  publicDir: path.join(ROOT, 'public'), binDir: BIN_DIR, fetchChecked, search,
  onSocket: socket => onSocket(socket, true),
  onChange: i => { log('ลิงก์ออนไลน์', [i.state, i.url, i.error].filter(Boolean).join(' ')); io.emit('guest'); },   // จอหลักมาอ่าน QR ใหม่จาก /api/info
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));   // ปิดหน้าต่างดำ
process.on('exit', () => { if (listening) { saveParty(); log('ปิดแอป'); } });
let listening = false;

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n⚠️ พอร์ต ${PORT} ถูกใช้อยู่ แอปอาจเปิดค้างไว้แล้ว ลองเข้า http://localhost:${PORT}/tv หรือปิดหน้าต่างเดิมก่อน\n`);
  else console.error(e);
  process.exit(1);
});
for (const n of fs.readdirSync(CACHE_DIR)) if (/\.ai\.pcm\.part$|\.temp\.\w+$/.test(n)) { try { fs.unlinkSync(path.join(CACHE_DIR, n)); } catch {} }   // งานค้างจากรอบก่อน
restoreParty();
server.listen(PORT, '0.0.0.0', () => {
  listening = true;
  let version = ''; try { version = JSON.parse(fs.readFileSync(path.join(ROOT, '.version.json'), 'utf8')).commit.slice(0, 7); } catch {}
  log('เปิดแอป', `เวอร์ชัน ${version || 'ไม่ทราบ'} | Node ${process.version} | หน่วยความจำว่าง ${Math.round(os.freemem() / 1e6)} จาก ${Math.round(os.totalmem() / 1e6)} MB | ${remoteUrl()}`);
  pruneAI();
  setupAI();
  if (readSettings().guestLink) link.open();
  const url = remoteUrl();
  console.log('\n🎤 ปาร์ตี้คาราโอเกะ พร้อมแล้ว!');
  console.log(`   จอทีวี/คอม:  http://localhost:${PORT}/tv`);
  console.log(`   รีโมทมือถือ: ${url}  (มือถือต้องต่อ Wi-Fi วงเดียวกับคอม)\n`);
  if (process.env.NO_OPEN !== '1') {
    const open = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', `http://localhost:${PORT}/tv`]]
      : process.platform === 'darwin' ? ['open', [`http://localhost:${PORT}/tv`]] : ['xdg-open', [`http://localhost:${PORT}/tv`]];
    try { spawn(open[0], open[1], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch {}
  }
});
