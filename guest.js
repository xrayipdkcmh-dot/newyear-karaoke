// ลิงก์ออนไลน์ให้แขกใช้รีโมทผ่านเน็ตมือถือของตัวเอง
// ผ่าน Cloudflare Quick Tunnel (ไม่ต้องสมัคร) หรือ ngrok เมื่อผู้ใช้ใส่ Authtoken ของตัวเองไว้ (ชื่อเว็บไม่เปลี่ยน)
// ลิงก์ชี้มาที่เซิร์ฟเวอร์แยกในไฟล์นี้ ซึ่งมีแค่หน้ารีโมทกับการค้นหา จอหลักและไฟล์ในคอมออกเน็ตไม่ได้
const fs = require('fs');
const express = require('express');
const http = require('http');
const https = require('https');
const dns = require('dns');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Server } = require('socket.io');

const VERSION = '2026.10.7';
const RELEASE = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/`;
const BINARY = {   // sha256 จากหน้า release ของ Cloudflare
  'win32-x64': { file: 'cloudflared-windows-amd64.exe', sha: '2493dbc168923bb3e59e5e7716f71deced92992eea9acd6e9d74f84ac7751343' },
  'linux-x64': { file: 'cloudflared-linux-amd64', sha: '1f99fb518b83dec2ba8d870a7cc991d82a77e6196295a3d2754ba17ab9f91872' },
};
const CONNECT_MS = Number(process.env.TUNNEL_TIMEOUT) || 60000;
// ตั้งแต่ 15 ธ.ค. 2026 Cloudflare เปิดชื่อเว็บช้า ครึ่งนาทีถึงราว 22 นาที (github.com/cloudflare/cloudflared/issues/1835)
// จึงต้องรอลิงก์เดิม ห้ามรีบสร้างใหม่ เพราะชื่อใหม่ต้องเริ่มรอใหม่ทั้งหมด
const READY_MS = 30 * 60e3;
const MAX_TRIES = 3;               // เปิดครั้งแรก สร้างใหม่ได้กี่ครั้งก่อนบอกว่าไม่สำเร็จ
const MAX_BLIND = 10;               // เช็กไม่ได้ (null) ติดกันกี่ครั้งจึงเลิกรอแล้วขึ้น QR ไปเลย
const RETRY_MS = 15000, MAX_RETRY = 40;   // ลิงก์ที่เคยใช้ได้แล้วหลุด (เช่น คอมเปลี่ยน Wi-Fi) ลองใหม่เรื่อยๆ ราว 10 นาที
const LIMIT_MS = 5 * 60e3, MAX_LIMIT = 12; // ขอลิงก์ถี่ไป Cloudflare ให้พัก (429) ลองใหม่ทุก 5 นาที ไม่เกิน 1 ชั่วโมง
const WATCH_MS = 20000, MAX_DEAD = 15;    // ระหว่างใช้งาน เช็กทุก 20 วิ เปิดไม่ได้ติดกัน 5 นาทีถือว่าลิงก์ตาย (เน็ตสะดุดสั้นๆ cloudflared ต่อลิงก์เดิมกลับมาเอง)
const MAX_GUESTS = 150;            // Quick Tunnel รับได้ 200 คำขอพร้อมกัน เผื่อไว้ให้การค้นหา
const MAX_WRONG = 10, MAX_WRONG_ALL = 200, WRONG_MS = 10 * 60e3;   // เดารหัสผิดได้กี่ครั้งใน 10 นาที ต่อคน / รวมทุกคน
const MAX_SEARCH = 90;             // ค้นหารวมกันต่อนาที กัน YouTube บล็อกคอม

const same = (a, b) => {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

/* ---------- ลิงก์เปิดได้จริงไหม ----------
   cloudflared ต่อสำเร็จไม่ได้แปลว่าลิงก์ใช้ได้ Cloudflare อาจยังไม่เปิดชื่อเว็บให้ แขกจะเจอ "หาเซิร์ฟเวอร์ไม่พบ"
   ไม่ถามชื่อเว็บนี้กับ DNS ของเครือข่าย เพราะถ้าถามเร็วไปมันจะจำไว้นานว่าไม่มีเว็บนี้ แล้วแขกในเครือข่ายเดียวกันจะเข้าไม่ได้
   คืน true = เปิดได้, false = เปิดไม่ได้, null = เช็กไม่ได้ (เช่น เน็ตหลุด) */
async function linkWorks(url) {
  const host = new URL(url).hostname;
  let status;
  try {
    const { address } = await dns.promises.lookup('api.trycloudflare.com');
    status = await new Promise((ok, no) => {
      const q = https.get({ host: address, servername: host, headers: { Host: host }, path: '/remote', agent: false, timeout: 8000 }, res => { res.resume(); ok(res.statusCode); });
      q.on('timeout', () => q.destroy(new Error('timeout'))).on('error', no);
    });
  } catch { return null; }
  if (status !== 200) return false;
  try {                                                                        // ถามเซิร์ฟเวอร์ชื่อต้นทางของ Cloudflare โดยตรง
    const ns = (await dns.promises.resolveNs('trycloudflare.com'))[0];
    const r = new dns.promises.Resolver({ timeout: 3000, tries: 1 });
    r.setServers(await dns.promises.resolve4(ns));
    await r.resolve4(host);
  } catch (e) { if (e.hostname === host && (e.code === 'ENOTFOUND' || e.code === 'ENODATA')) return false; }
  return true;
}

/* ลิงก์ ngrok ชื่อไม่เปลี่ยน ถาม DNS ตามปกติได้ */
async function ngrokWorks(url) {
  try { return (await fetch(url + '/remote', { headers: { 'ngrok-skip-browser-warning': '1' }, signal: AbortSignal.timeout(8000) })).status === 200; }
  catch { return null; }
}

/* opts: { publicDir, binDir, fetchChecked, onSocket(socket), search(req, res), onChange(info), ngrokToken(), check(url), ngrok } */
function createGuestLink(opts) {
  const key = crypto.randomBytes(16).toString('base64url');                    // อยู่ใน QR สแกนแล้วเข้าได้เลย
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');              // ขึ้นบนจอ สำหรับคนที่พิมพ์ลิงก์เอง
  const link = { state: 'off', url: null, error: null, limited: false };
  let via = 'cloudflare';
  const check = opts.check || (process.env.TUNNEL_CHECK === 'off' ? async () => true : url => (via === 'ngrok' ? ngrokWorks : linkWorks)(url));
  let proc = null, run = 0, port = 0;
  let tries = 0, limits = 0, everOn = false;   // นับการสร้างลิงก์ในรอบนี้, เคยใช้ได้แล้วหรือยัง

  // ---------- รหัสเข้างาน ----------
  const wrong = new Map();
  let wrongAll = 0;
  setInterval(() => { wrong.clear(); wrongAll = 0; }, WRONG_MS).unref();
  // ngrok ต่อ IP จริงไว้ท้าย x-forwarded-for ค่าอื่นในหัวจดหมายแขกปลอมมาเองได้
  const ipOf = req => String((via === 'ngrok' ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() : req.headers['cf-connecting-ip']) || req.socket.remoteAddress);
  function enter(given, ip) {      // -> 'ok' | 'need' | 'wrong' | 'locked'
    if (!given) return 'need';
    if (same(given, key)) return 'ok';
    if ((wrong.get(ip) || 0) >= MAX_WRONG || wrongAll >= MAX_WRONG_ALL) return 'locked';
    if (same(given, code)) return 'ok';
    wrong.set(ip, (wrong.get(ip) || 0) + 1); wrongAll++;
    return 'wrong';
  }

  // ---------- เซิร์ฟเวอร์สำหรับแขก: เปิดเฉพาะที่ระบุไว้ตรงนี้ ----------
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' https://i.ytimg.com data:; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow',
    });
    next();
  });
  app.get(['/', '/remote'], (req, res) => res.sendFile(path.join(opts.publicDir, 'remote.html')));
  app.get('/remote.js', (req, res) => res.sendFile(path.join(opts.publicDir, 'remote.js')));
  let searches = 0;
  setInterval(() => { searches = 0; }, 60e3).unref();
  app.get('/api/search', (req, res) => {
    if (!same(req.get('x-karaoke-key') || '', key)) return res.status(403).json({ error: 'ใส่รหัสเข้างานก่อน' });
    if (++searches > MAX_SEARCH) return res.status(429).json({ error: 'มีคนค้นหาพร้อมกันเยอะ รอสักครู่แล้วลองใหม่' });
    opts.search(req, res);
  });
  app.use((req, res) => res.status(404).end());
  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 1e4 });
  io.use((socket, next) => {
    const r = enter(socket.handshake.auth && socket.handshake.auth.key, ipOf(socket.request));
    if (r !== 'ok') return next(new Error('code:' + r));
    if (io.engine.clientsCount > MAX_GUESTS) return next(new Error('code:full'));
    next();
  });
  io.on('connection', socket => {
    socket.emit('key', key);       // คนที่เข้าด้วยรหัส 6 หลัก ใช้คีย์นี้ต่อ จะได้ไม่ต้องใส่ใหม่เมื่อเน็ตหลุด
    let left = 40, at = Date.now();
    socket.use((_, next) => {      // กันกดรัวหรือยิงคำสั่งจากสคริปต์
      const now = Date.now();
      left = Math.min(40, left + (now - at) / 1000 * 10); at = now;
      if (left >= 1) { left--; next(); }
    });
    opts.onSocket(socket);
  });

  // ---------- เปิด/ปิดลิงก์ ----------
  let since = 0;                 // เริ่มรอลิงก์นี้ตั้งแต่เมื่อไร
  const info = () => ({ ...link, via, waited: link.state === 'starting' ? Date.now() - since : 0, code: link.state === 'on' ? code : null, entry: link.state === 'on' ? `${link.url}/remote#k=${key}` : null });
  function set(state, more = {}) { Object.assign(link, { url: null, error: null, limited: false }, more, { state }); opts.onChange(info()); }
  const pause = ms => new Promise(ok => setTimeout(ok, ms));
  async function open() {
    if (link.state === 'on' || link.state === 'starting') return;
    tries = 0; limits = 0; everOn = false;
    await start();
  }
  async function start() {
    const mine = ++run;
    since = Date.now();
    const token = opts.ngrokToken ? opts.ngrokToken() : '';
    via = token ? 'ngrok' : 'cloudflare';
    set('starting');
    if (token) return connectNgrok(token, mine);
    try {
      const b = BINARY[`${process.platform}-${process.arch}`];
      if (!b && !process.env.CLOUDFLARED) throw new Error('เครื่องนี้ยังไม่รองรับลิงก์ออนไลน์');
      const bin = process.env.CLOUDFLARED || await opts.fetchChecked(RELEASE + b.file, b.sha, path.join(opts.binDir, `cloudflared-${VERSION}${process.platform === 'win32' ? '.exe' : ''}`));
      await listen();
      if (mine === run) connect(bin, mine);
    } catch (e) {
      if (mine === run) fail('โหลดตัวเชื่อมต่อไม่สำเร็จ', e.message);
    }
  }
  async function listen() {
    if (!port) port = await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', () => ok(server.address().port)));
  }
  async function connectNgrok(token, mine) {
    let ngrok, timer;
    try { ngrok = opts.ngrok || require('@ngrok/ngrok'); }
    catch { return fail('ยังไม่ได้ติดตั้ง ngrok ให้ต่อเน็ตแล้วปิดเปิดแอปใหม่', 'MODULE_NOT_FOUND'); }
    try {
      await listen();
      const opening = ngrok.forward({ addr: `127.0.0.1:${port}`, authtoken: token });
      opening.then(l => { if (mine !== run) l.close().catch(() => {}); }, () => {});        // กดยกเลิกหรือหมดเวลาไปก่อน
      const l = await Promise.race([opening, new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), CONNECT_MS); })]);
      if (mine !== run) return;
      proc = { kill: () => { l.close().catch(() => {}); } };
      watch(l.url(), mine);
    } catch (e) {
      if (mine !== run) return;
      const m = String((e && e.message) || e).replaceAll(token, '***');
      const code = (m.match(/ERR_NGROK_\d+/) || [])[0];
      if (everOn && !code) return renew(m, RETRY_MS);
      run++;                                                                    // ถ้าต่อติดทีหลังให้ปิดทิ้ง
      if (/ERR_NGROK_10[5-7]\b|authtoken|authentication failed/i.test(m)) fail('Authtoken ของ ngrok ไม่ถูกต้อง คัดลอกจากหน้า ngrok มาใส่ใหม่', m);
      else fail(code ? `ngrok เปิดลิงก์ให้ไม่ได้ (${code})` : 'ต่อกับ ngrok ไม่ได้ เครือข่ายนี้อาจบล็อกไว้ ลองให้คอมต่อฮอตสปอตมือถือ', m);
    } finally { clearTimeout(timer); }
  }
  /* ทิ้งลิงก์นี้แล้วสร้างใหม่ (ชื่อเว็บและ QR จะเปลี่ยน) */
  async function renew(why, wait) {
    if (++tries >= (everOn ? MAX_RETRY : MAX_TRIES)) {
      stop();
      return fail(everOn ? 'ลิงก์ออนไลน์หลุดและต่อใหม่ไม่ได้ กดเพื่อลองอีกครั้ง' : `${via === 'ngrok' ? 'ngrok' : 'Cloudflare'} ยังเปิดลิงก์ให้ไม่ได้ กดเพื่อลองอีกครั้ง หรือให้แขกใช้ Wi-Fi เดียวกับคอม`, why);
    }
    console.warn('ลิงก์ออนไลน์ใช้ไม่ได้ กำลังสร้างใหม่ |', why);
    stop();
    startLater(wait);
  }
  async function startLater(wait, more) {
    const mine = run;
    since = Date.now();
    set('starting', more);
    await pause(wait);
    if (mine === run) start();
  }
  /* รอจนลิงก์เปิดได้จริงจึงขึ้น QR แล้วคอยเช็กต่อระหว่างใช้งาน */
  async function watch(url, mine) {
    const until = Date.now() + READY_MS;
    let works = await check(url), blind = 0;
    while (mine === run && works !== true && Date.now() < until && blind < MAX_BLIND) {
      await pause(3000);
      works = await check(url);
      blind = works === null ? blind + 1 : 0;
    }
    if (mine !== run) return;
    if (works === false) return renew('ยังเปิดชื่อเว็บไม่ได้ ' + url, 1000);
    console.log(`ลิงก์ออนไลน์: รอเปิดชื่อเว็บ ${Math.round((Date.now() - since) / 1000)} วินาที`);
    if (works === null) console.warn('ลิงก์ออนไลน์: เช็กไม่ได้ว่าลิงก์เปิดได้จริงหรือไม่');
    everOn = true; tries = 0; limits = 0;
    console.log('ลิงก์ออนไลน์สำหรับแขกพร้อมแล้ว:', url);
    set('on', { url });
    for (let dead = 0; mine === run;) {
      await pause(WATCH_MS);
      works = await check(url);
      if (mine !== run) return;
      dead = works === false ? dead + 1 : works ? 0 : dead;
      if (dead >= MAX_DEAD) return renew('ลิงก์เปิดไม่ได้แล้ว ' + url, 0);
    }
  }
  function connect(bin, mine) {
    // ไม่ซ่อนหน้าต่าง (windowsHide) เพื่อให้ใช้หน้าต่างดำเดียวกับแอป ปิดแอปแล้วลิงก์จะปิดตามเสมอ
    const p = proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
    let log = '', url = null, ready = false, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; p.kill(); }, CONNECT_MS);
    p.stderr.on('data', d => {
      if (ready) return;
      log = (log + d).slice(-20000);
      url = url || (log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/) || [])[0];
      if (!url || !log.includes('Registered tunnel connection')) return;
      ready = true; clearTimeout(timer);
      watch(url, mine);
    });
    let ended = false;
    const end = why => {
      if (ended) return;
      ended = true; clearTimeout(timer);
      if (proc === p) proc = null;
      if (mine !== run) return;                                                // ปิดเอง
      const last = log.split('\n').filter(l => /\b(ERR|FTL)\b|error|fail/i.test(l)).pop() || log.split('\n').filter(Boolean).pop() || '';
      fs.writeFile(path.join(opts.binDir, 'cloudflared.log'), log, () => {});    // ไว้ดูสาเหตุภายหลัง
      if (!ready && /\b429\b|Too Many Requests|error code: 1015/i.test(log) && ++limits <= MAX_LIMIT) {
        console.warn('ลิงก์ออนไลน์: ขอลิงก์จาก Cloudflare ถี่เกินไป จะลองใหม่เองใน 5 นาที');
        startLater(LIMIT_MS, { limited: true });
      } else if (ready || everOn) renew(ready ? why : last || why, everOn ? RETRY_MS : 1000);
      else fail('เครือข่ายนี้เปิดลิงก์ออนไลน์ไม่ได้ อาจถูกบล็อกไว้ ลองให้คอมต่อฮอตสปอตมือถือ หรือใช้ Wi-Fi เดียวกัน', timedOut ? `รอเกิน ${CONNECT_MS / 1000} วินาที ${last}` : last || why);
    };
    p.on('error', e => end(e.message));
    p.on('close', c => end('exit ' + c));
  }
  function fail(message, detail) {
    console.warn('ลิงก์ออนไลน์:', message, '|', detail);
    set('failed', { error: message });
  }
  function stop() {
    run++;
    if (proc) { proc.kill(); proc = null; }
    io.disconnectSockets(true);
  }
  function close() { stop(); set('off'); }
  process.on('exit', () => { if (proc) proc.kill(); });
  return { info, open, close, emit: (ev, data) => io.emit(ev, data) };
}
module.exports = { createGuestLink, linkWorks };
