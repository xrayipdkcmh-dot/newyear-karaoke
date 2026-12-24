// ลิงก์ออนไลน์ให้แขกใช้รีโมทผ่านเน็ตมือถือของตัวเอง (Cloudflare Quick Tunnel ไม่ต้องสมัคร)
// ลิงก์ชี้มาที่เซิร์ฟเวอร์แยกในไฟล์นี้ ซึ่งมีแค่หน้ารีโมทกับการค้นหา จอหลักและไฟล์ในคอมออกเน็ตไม่ได้
const express = require('express');
const http = require('http');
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
const MAX_GUESTS = 150;            // Quick Tunnel รับได้ 200 คำขอพร้อมกัน เผื่อไว้ให้การค้นหา
const MAX_WRONG = 10, MAX_WRONG_ALL = 200, WRONG_MS = 10 * 60e3;   // เดารหัสผิดได้กี่ครั้งใน 10 นาที ต่อคน / รวมทุกคน
const MAX_SEARCH = 90;             // ค้นหารวมกันต่อนาที กัน YouTube บล็อกคอม

const same = (a, b) => {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

/* opts: { publicDir, binDir, fetchChecked, onSocket(socket), search(req, res), onChange(info) } */
function createGuestLink(opts) {
  const key = crypto.randomBytes(16).toString('base64url');                    // อยู่ใน QR สแกนแล้วเข้าได้เลย
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');              // ขึ้นบนจอ สำหรับคนที่พิมพ์ลิงก์เอง
  const link = { state: 'off', url: null, error: null };
  let proc = null, run = 0, port = 0;

  // ---------- รหัสเข้างาน ----------
  const wrong = new Map();
  let wrongAll = 0;
  setInterval(() => { wrong.clear(); wrongAll = 0; }, WRONG_MS).unref();
  const ipOf = req => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress);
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
  const info = () => ({ ...link, code: link.state === 'on' ? code : null, entry: link.state === 'on' ? `${link.url}/remote#k=${key}` : null });
  function set(state, more = {}) { Object.assign(link, { url: null, error: null }, more, { state }); opts.onChange(info()); }
  async function open() {
    if (link.state === 'on' || link.state === 'starting') return;
    const mine = ++run;
    set('starting');
    try {
      const b = BINARY[`${process.platform}-${process.arch}`];
      if (!b && !process.env.CLOUDFLARED) throw new Error('เครื่องนี้ยังไม่รองรับลิงก์ออนไลน์');
      const bin = process.env.CLOUDFLARED || await opts.fetchChecked(RELEASE + b.file, b.sha, path.join(opts.binDir, `cloudflared-${VERSION}${process.platform === 'win32' ? '.exe' : ''}`));
      if (!port) port = await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', () => ok(server.address().port)));
      if (mine === run) connect(bin, mine);
    } catch (e) {
      if (mine === run) fail('โหลดตัวเชื่อมต่อไม่สำเร็จ', e.message);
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
      // ชื่อเว็บใหม่ใช้เวลาครู่หนึ่งกว่าจะค้นเจอ ถ้าแขกสแกนเร็วไป มือถือจะจำว่าไม่มีเว็บนี้
      setTimeout(() => { if (mine === run) { console.log('ลิงก์ออนไลน์สำหรับแขกพร้อมแล้ว:', url); set('on', { url }); } }, 4000);
    });
    let ended = false;
    const end = why => {
      if (ended) return;
      ended = true; clearTimeout(timer);
      if (proc === p) proc = null;
      if (mine !== run) return;                                                // ปิดเอง
      const last = log.split('\n').filter(l => /\b(ERR|FTL)\b|error|fail/i.test(l)).pop() || log.split('\n').filter(Boolean).pop() || '';
      if (ready) fail('ลิงก์ออนไลน์หลุด กดเปิดใหม่ได้ (ลิงก์และ QR จะเปลี่ยน)', why);
      else fail('เครือข่ายนี้เปิดลิงก์ออนไลน์ไม่ได้ อาจถูกบล็อกไว้ ลองให้คอมต่อฮอตสปอตมือถือ หรือใช้ Wi-Fi เดียวกัน', timedOut ? `รอเกิน ${CONNECT_MS / 1000} วินาที ${last}` : last || why);
    };
    p.on('error', e => end(e.message));
    p.on('close', c => end('exit ' + c));
  }
  function fail(message, detail) {
    console.warn('ลิงก์ออนไลน์:', message, '|', detail);
    io.disconnectSockets(true);
    set('failed', { error: message });
  }
  function close() {
    run++;
    if (proc) { proc.kill(); proc = null; }
    io.disconnectSockets(true);
    set('off');
  }
  process.on('exit', () => { if (proc) proc.kill(); });
  return { info, open, close, emit: (ev, data) => io.emit(ev, data) };
}
module.exports = { createGuestLink };
