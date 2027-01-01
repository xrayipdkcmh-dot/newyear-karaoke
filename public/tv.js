/* จอหลัก: เล่นเพลง YouTube, แสดงคำร้องซิงค์, ตัดเสียงร้อง, คิว, QR */
const socket = io({ auth: { page: 'tv' } });
const $ = id => document.getElementById(id);
let S = null;              // สถานะล่าสุดจากเซิร์ฟเวอร์
let player = null, playerReady = false;
let loadedId = null;       // id ของรายการในคิวที่โหลดอยู่
let lastPlaying = null;
let started = false;

/* ---------- ข้อมูล QR ---------- */
let lanUrl = null;
let guest = { state: 'off' };   // ลิงก์ออนไลน์ให้แขกใช้เน็ตมือถือของตัวเอง
async function loadInfo() {
  const info = await fetch('/api/info').then(r => r.json()), was = guest.state;
  guest = info.guest;
  if (started && lanUrl && info.url !== lanUrl && guest.state !== 'on') toast('📶 เครือข่ายเปลี่ยน สแกน QR ใหม่บนจอ', 'guest');
  lanUrl = info.url;
  const on = guest.state === 'on', waited = Math.floor((guest.waited || 0) / 60e3);
  $('qrBig').src = $('qrSmall').src = info.qr;
  $('urlBig').textContent = $('urlSmall').textContent = on ? guest.url.replace('https://', '') : info.url;
  for (const id of ['codeBig', 'codeSmall']) { $(id).classList.toggle('hidden', !on); $(id).innerHTML = on ? `รหัส <b>${esc(guest.code)}</b>` : ''; }
  $('hintBig').textContent = on ? `ใช้เน็ตมือถือของตัวเองได้เลย ไม่ต้องต่อ Wi-Fi (สำรอง ถ้าอยู่ Wi-Fi เดียวกัน: ${info.url})` : 'มือถือต้องต่อ Wi-Fi วงเดียวกับคอมเครื่องนี้' + (guest.state === 'starting' ? ' (ลิงก์ออนไลน์กำลังเปิด พร้อมแล้ว QR จะเปลี่ยนเอง)' : '');
  if (!started) {
    const net = guest.state !== 'off';
    $('guestBtn').setAttribute('aria-checked', net);
    $('wifiBtn').setAttribute('aria-checked', !net);
    $('guestState').textContent = { off: 'แขกใช้เน็ตมือถือของตัวเอง ผ่าน Cloudflare', starting: '⏳ กำลังเปิดลิงก์' + (waited ? ` รอมา ${waited} นาที` : ''), on: '✓ พร้อมแล้ว สแกน QR ได้เลย', failed: '⚠️ เปิดไม่สำเร็จ กดเพื่อลองอีกครั้ง' }[guest.state];
    $('guestMsg').textContent = guest.error ? guest.error
      : !net ? 'บาง Wi-Fi ขององค์กรไม่ให้เครื่องคุยกันเอง ลองสแกนด้วยมือถือก่อนวันงาน'
      : on ? 'ถ้าแขกพิมพ์ลิงก์เอง ให้ใส่รหัสเข้างานที่อยู่ข้าง QR'
      : guest.limited ? 'กดเริ่มปาร์ตี้ได้เลย ขอลิงก์จาก Cloudflare ถี่เกินไป เลยต้องพักก่อน แอปจะลองใหม่เองทุก 5 นาที อย่าเพิ่งปิดเปิดแอปใหม่'
      : 'กดเริ่มปาร์ตี้ได้เลย ไม่ต้องรอ ช่วงนี้ Cloudflare เปิดลิงก์ช้า ตั้งแต่ครึ่งนาทีถึง 20 นาที พร้อมแล้ว QR บนจอจะเปลี่ยนเอง';
  } else if (was !== guest.state) {
    if (on) toast('📶 แขกใช้เน็ตมือถือสแกน QR ได้แล้ว', 'guest');
    else if (was === 'on' && guest.state === 'starting') toast('⚠️ ลิงก์ออนไลน์หลุด กำลังสร้างใหม่ QR จะเปลี่ยน', 'guest');
    else if (guest.state === 'failed') toast('⚠️ ' + guest.error, 'guest');
  }
}
function toggleGuest(on = guest.state === 'off' || guest.state === 'failed') {
  if (started) toast(on ? '⏳ กำลังเปิดลิงก์ออนไลน์...' : '📶 เปลี่ยนเป็น Wi-Fi วงเดียวกันแล้ว', 'guest');
  fetch('/api/guest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) });
}
$('guestBtn').onclick = () => { if (guest.state === 'off' || guest.state === 'failed') toggleGuest(true); };
$('wifiBtn').onclick = () => { if (guest.state !== 'off') toggleGuest(false); };
socket.on('connect', loadInfo);
socket.on('guest', loadInfo);
setInterval(() => { if (guest.state === 'starting') loadInfo(); }, 20000);   // อัปเดตเวลาที่รอ

/* ---------- YouTube player ---------- */
const tag = document.createElement('script');
tag.src = 'https://www.youtube.com/iframe_api';
document.head.appendChild(tag);
// ปิดซับ (CC) ของ YouTube ไม่ให้ซ้อนกับคำร้องของแอป ไม่มีตัวเลือกให้ปิดตอนสร้าง player จึงต้องปิดทุกครั้งที่ขึ้นเพลง
function hideCaptions() {
  try { player.unloadModule('captions'); } catch { /* เพลงนี้ไม่มีซับ หรือ player ยังไม่พร้อม */ }
}
window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player('player', {
    width: '100%', height: '100%',
    playerVars: { autoplay: 1, controls: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, fs: 0, playsinline: 1, disablekb: 1 },
    events: {
      onReady: () => { playerReady = true; if (started && S) applyState(); },
      onStateChange: e => {
        if (e.data === YT.PlayerState.ENDED && S && S.current) socket.emit('ended', S.current.id);
        if (e.data === YT.PlayerState.PLAYING) { applyVolume(); hideCaptions(); }
      },
      onApiChange: hideCaptions,                                  // ยิงเมื่อซับของเพลงใหม่โหลดเสร็จ
      onError: e => {
        const msg = (e.data === 101 || e.data === 150) ? 'เพลงนี้เจ้าของไม่อนุญาตให้เล่นนอก YouTube' : 'เล่นเพลงนี้ไม่ได้';
        toast(`⚠️ ${msg} ข้ามไปเพลงถัดไป`);
        const id = S && S.current && S.current.id;
        socket.emit('playError', e.data);
        setTimeout(() => id && socket.emit('ended', id), 2500);
      },
    },
  });
};

/* ---------- ตัดเสียงร้อง ----------
   แบบหลัก: เซิร์ฟเวอร์แยกเสียงด้วย AI ส่งดนตรีมาทีละท่อน (aiPlayer)
   แบบสำรองเมื่อใช้ AI ไม่ได้: center-channel cancel ด้วย Web Audio (vcAudio) */
const vcAudio = $('vcAudio');
let actx = null, vcGain = null, sideMeter = null, midMeter = null;
let vcReadyFor = null, vcPreparing = null, vcFailedFor = null;
function buildAudioGraph() {
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();
  const src = actx.createMediaElementSource(vcAudio);
  const split = actx.createChannelSplitter(2);
  const invR = actx.createGain(); invR.gain.value = -1;
  const side = actx.createGain(); side.gain.value = 1;          // L - R = ตัดเสียงที่อยู่ตรงกลาง (เสียงร้อง)
  const bass = actx.createBiquadFilter(); bass.type = 'lowpass'; bass.frequency.value = 160; // คืนเสียงเบส/กลองกระเดื่อง
  const bassGain = actx.createGain(); bassGain.gain.value = 0.9;
  const sideHp = actx.createBiquadFilter(); sideHp.type = 'highpass'; sideHp.frequency.value = 160;
  const merge = actx.createGain();
  vcGain = actx.createGain();
  src.connect(split);
  split.connect(side, 0);
  split.connect(invR, 1); invR.connect(side);
  side.connect(sideHp); sideHp.connect(merge);
  src.connect(bass); bass.connect(bassGain); bassGain.connect(merge);
  const limiter = actx.createDynamicsCompressor();              // กันเสียงแตกเมื่อเร่งดนตรีเกิน 100%
  limiter.threshold.value = -3; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.1;
  merge.connect(vcGain); vcGain.connect(limiter); limiter.connect(actx.destination);
  sideMeter = actx.createAnalyser(); side.connect(sideMeter);
  midMeter = actx.createAnalyser(); src.connect(midMeter);
}
/* เพลงที่อัดเป็นโมโน (ซ้าย-ขวาเหมือนกัน) ตัดกลางแล้วดนตรีจะหายหมด จึงกลับไปใช้เสียงต้นฉบับ */
let monoTicks = 0;
const loudness = m => { const b = new Float32Array(m.fftSize); m.getFloatTimeDomainData(b); return Math.sqrt(b.reduce((s, x) => s + x * x, 0) / b.length); };
function checkMono() {
  const mid = loudness(midMeter);
  if (mid < 0.01) return;                                       // ช่วงเงียบ ยังตัดสินไม่ได้
  monoTicks = loudness(sideMeter) < mid * 0.02 ? monoTicks + 1 : -Infinity;
  if (monoTicks >= 40) vcGiveUp('เพลงนี้เป็นเสียงโมโน ตัดเสียงร้องไม่ได้ ใช้เสียงต้นฉบับแทน');
}
/* ---------- ดนตรีจาก AI: ท่อนละ 5 วิ ต่อกันบนเวลาเดียวกับวิดีโอ ---------- */
const AI_STEP = 5, AI_FADE = 0.05, AI_RATE = 44100;             // ต้องตรงกับ separate.js
let aiInfo = null;                                              // { id, state, chunks, done, complete, error, ms }
let aiOn = false;                                               // กำลังใช้เสียงจาก AI อยู่
let aiServer = 'ready';                                         // ready | setup (กำลังติดตั้ง) | off
const aiPlayer = {
  id: null, bufs: new Map(), playing: false, base: 0, nodes: new Map(), late: 0,   // base = เวลา actx ที่ตรงกับวินาที 0 ของเพลง
  async load(c) {
    if (this.bufs.has(c)) return;
    const id = this.id;
    this.bufs.set(c, null);
    try {
      const r = await fetch(`/api/ai/${id}/${c}`);
      if (!r.ok) throw new Error(r.status);
      const d = new Int16Array(await r.arrayBuffer()), b = actx.createBuffer(2, d.length / 2, AI_RATE);
      const L = b.getChannelData(0), R = b.getChannelData(1);
      for (let i = 0; i < L.length; i++) { L[i] = d[2 * i] / 32768; R[i] = d[2 * i + 1] / 32768; }
      if (this.id === id) this.bufs.set(c, b);
    } catch { if (this.id === id) this.bufs.delete(c); }
  },
  reset(id) { this.stop(); this.id = id; this.bufs.clear(); },
  stop() {
    this.playing = false;
    for (const n of this.nodes.values()) { n.g.gain.setTargetAtTime(0, actx.currentTime, 0.01); n.s.stop(actx.currentTime + 0.06); }
    this.nodes.clear();
  },
  tick(t) {                                                     // เรียกทุก 200 ms ตอนวิดีโอเล่นอยู่ที่วินาที t
    const now = actx.currentTime;
    if (this.playing) {
      this.late = Math.abs(now - this.base - t) > 0.15 ? this.late + 1 : 0;
      if (this.late >= 2) this.stop();                          // วิดีโอกระโดดหรือสะดุด ตั้งเวลาใหม่
    }
    if (!this.playing) { this.playing = true; this.late = 0; this.base = now - t; }
    const first = Math.max(0, Math.floor((t - AI_FADE) / AI_STEP));
    for (let c = first; c <= first + 2; c++) {
      if (aiInfo.done[c] !== '1') continue;
      const b = this.bufs.get(c);
      if (!b) { this.load(c); continue; }
      if (this.nodes.has(c)) continue;
      const at = this.base + c * AI_STEP - AI_FADE, off = Math.max(0, now + 0.02 - at);
      if (off >= b.duration) continue;
      const s = actx.createBufferSource(), g = actx.createGain();
      s.buffer = b; s.connect(g); g.connect(vcGain);
      if (off > 0) { g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(1, now + 0.05); }
      s.start(at + off, off);
      s.onended = () => { if (this.nodes.get(c) && this.nodes.get(c).s === s) this.nodes.delete(c); };
      this.nodes.set(c, { s, g });
    }
    for (const c of this.bufs.keys()) if (c < first - 1 || c > first + 3) this.bufs.delete(c);
  },
};
function aiHas(c) { return c >= aiInfo.chunks || !!aiPlayer.bufs.get(c); }
/* ใช้ AI เมื่อมีเสียงพร้อมที่จุดที่กำลังเล่นและท่อนถัดไป และเครื่องทำทันความเร็วเพลง */
function aiUsable(t) {
  if (!aiInfo || !S || !S.vocalCut || !S.current || aiInfo.id !== S.current.videoId || !aiInfo.chunks) return false;
  const c = Math.floor(t / AI_STEP);
  if (aiOn) return aiHas(c);
  if (!aiInfo.complete && aiInfo.ms > AI_STEP * 800) return false;
  for (const k of [c, c + 1]) if (k < aiInfo.chunks && aiInfo.done[k] === '1') aiPlayer.load(k);
  return aiHas(c) && aiHas(c + 1);
}
/* AI ยังมีโอกาสมาทัน ไม่ต้องสลับไปใช้แบบสำรองก่อน */
function aiComing() {
  if (aiServer !== 'ready') return false;
  if (!aiInfo) return true;                                     // เพิ่งขึ้นเพลง ยังไม่ได้ถามเซิร์ฟเวอร์
  return !aiInfo.error && (aiInfo.complete || !(aiInfo.ms > AI_STEP * 800));
}
let aiBusy = false;
async function pollAI() {
  if (!started || !playerReady || !actx || !S || !S.vocalCut || !S.current || aiBusy) return;
  const id = S.current.videoId;
  if (aiPlayer.id !== id) { aiPlayer.reset(id); aiInfo = null; }
  if (aiInfo && aiInfo.complete) return;
  aiBusy = true;
  try {
    const r = await fetch(`/api/ai/${id}/status?at=${Math.floor(player.getCurrentTime() || 0)}`).then(r => r.json());
    aiServer = r.state;
    if (S.current && S.current.videoId === id) { aiInfo = { id, ...r }; renderBadges(); }
  } catch { aiServer = 'off'; } finally { aiBusy = false; }
}
setInterval(pollAI, 700);
function vcGiveUp(msg) {
  vcFailedFor = S.current && S.current.videoId; vcReadyFor = null;
  toast('⚠️ ' + msg); renderBadges(); applyVolume();
}
vcAudio.addEventListener('error', () => { if (vcActive() && !aiOn) vcGiveUp('เล่นเสียงตัดร้องไม่ได้ ใช้เสียงต้นฉบับแทน'); });
function lrReady() { return !!(S && S.vocalCut && S.current && vcReadyFor === S.current.videoId); }
function vcActive() { return !!(S && S.vocalCut && S.current) && (aiOn || (lrReady() && !aiComing())); }
async function prepareVocalCut() {
  if (!S || !S.vocalCut || !S.current) return;
  const vid = S.current.videoId;
  if (vcReadyFor === vid || vcPreparing === vid || vcFailedFor === vid) return;
  vcPreparing = vid; renderBadges();
  try {
    const r = await fetch(`/api/audio/${vid}/prepare`).then(r => r.json());
    if (!r.ok) throw new Error(r.error || 'error');
    if (!S.current || S.current.videoId !== vid) return;
    vcAudio.src = r.url; vcReadyFor = vid; monoTicks = 0;
    if (actx && actx.state === 'suspended') actx.resume();
  } catch (e) {
    if (!S.current || S.current.videoId !== vid) return;
    vcFailedFor = vid;
    toast('⚠️ เตรียมเสียงตัดร้องไม่สำเร็จ ใช้เสียงต้นฉบับแทน');
    console.warn(e);
  } finally { if (vcPreparing === vid) vcPreparing = null; renderBadges(); applyVolume(); }
}
let appliedCut = null;     // ตอนนี้ปิดเสียงวิดีโอไว้หรือไม่
function applyVolume() {
  if (!playerReady) return;
  const vol = S ? S.volume : 80;
  if (!S || !S.vocalCut || !S.current) { aiOn = false; if (actx && aiPlayer.playing) aiPlayer.stop(); }
  appliedCut = vcActive();
  renderBadges();
  if (appliedCut) {
    player.mute();
    if (vcGain) vcGain.gain.setTargetAtTime(vol / 100 * S.musicLevel / 100, actx.currentTime, 0.03);
  } else {
    if (!vcAudio.paused) vcAudio.pause();
    player.unMute(); player.setVolume(vol);
  }
}
setInterval(() => {   // ซิงค์เสียงตัดร้องให้ตรงกับวิดีโอ
  if (!playerReady || !S || !S.vocalCut || !S.current || !actx) return;
  const st = player.getPlayerState();
  const t = player.getCurrentTime();
  const use = aiUsable(t);
  if (use !== aiOn) { aiOn = use; if (!use) aiPlayer.stop(); }
  if (vcActive() !== appliedCut) applyVolume();
  if (aiOn) {
    if (st === YT.PlayerState.PLAYING) aiPlayer.tick(t); else if (aiPlayer.playing) aiPlayer.stop();
    if (!vcAudio.paused) vcAudio.pause();
    return;
  }
  if (!vcActive()) return;
  if (st === YT.PlayerState.PLAYING) {
    if (vcAudio.seeking) return;
    if (Math.abs(vcAudio.currentTime - t) > 0.25) vcAudio.currentTime = t;
    if (vcAudio.paused) vcAudio.play().catch(() => {});
    else checkMono();
  } else if (!vcAudio.paused) vcAudio.pause();
}, 200);

/* ---------- เนื้อร้อง ---------- */
let lyrics = { lines: [], synced: false, found: false };
let lyricsKey = null;
async function loadLyrics() {
  const c = S.current;
  const key = c ? `${c.id}|${S.lyricsQuery || ''}` : null;
  if (key === lyricsKey) return;
  lyricsKey = key;
  lyrics = { lines: [], synced: false, found: false };
  $('lyCur').textContent = ''; $('lyHl').textContent = ''; $('lyNext').textContent = '';
  if (!c) { $('lyInfo').classList.add('hidden'); return; }
  $('lyInfo').textContent = '🔎 กำลังหาเนื้อร้อง...'; $('lyInfo').classList.remove('hidden');
  const qs = new URLSearchParams({ id: c.videoId, title: c.title, author: c.author || '', seconds: c.seconds || 0 });
  if (S.lyricsQuery) qs.set('q', S.lyricsQuery);
  try {
    const r = await fetch('/api/lyrics?' + qs).then(r => r.json());
    if (lyricsKey !== key) return;
    if (r.pending) refreshLyrics(key, qs);
    showLyrics(r);
  } catch { if (lyricsKey === key) $('lyInfo').textContent = '⚠️ โหลดเนื้อร้องไม่ได้'; }
}
/* เซิร์ฟเวอร์กำลังฟังเสียงนักร้องเพื่อปรับเวลาคำร้อง ถามซ้ำจนกว่าจะเสร็จ */
async function refreshLyrics(key, qs) {
  let r = { pending: true };
  while (r.pending) {
    await new Promise(ok => setTimeout(ok, 3000));
    if (lyricsKey !== key) return;
    try { r = await fetch('/api/lyrics?' + qs).then(r => r.json()); } catch { continue; }
    if (lyricsKey !== key) return;
    showLyrics(r);
  }
}
function showLyrics(r) {
  lyrics = r;
  $('lyInfo').textContent = !r.found && r.pending ? '🔎 กำลังหาเนื้อร้อง...'
    : !r.found && r.other ? '🙈 เจอแต่เนื้อของศิลปินอื่น จึงไม่แสดง (ค้นเองได้ที่รีโมท > ควบคุม)'
    : !r.found ? '🙈 ไม่พบเนื้อร้องซิงค์ (ค้นเองได้ที่รีโมท > ควบคุม)'
    : r.rough ? `🎵 คำร้อง: ${r.trackName} - ${r.artistName} · เลื่อนเอง`
    : !r.synced ? `📝 พบเนื้อร้องแต่ไม่มีเวลาซิงค์: ${r.trackName}`
    : r.mismatch && r.pending ? '⏳ กำลังปรับเวลาคำร้องให้ตรงกับคลิปนี้...'
    : r.mismatch ? '⏱ เวลาคำร้องไม่ตรงกับคลิปนี้ จึงไม่ซ้อนคำร้อง (ค้นเองได้ที่รีโมท > ควบคุม)'
    : `🎵 คำร้อง: ${r.trackName} - ${r.artistName}${r.aligned === 'voice' ? ' · ปรับเวลาตามเสียงร้องแล้ว' : r.aligned ? ' · เวลาตามซับของคลิป' : ''}`;
}
function renderLyrics() {
  requestAnimationFrame(renderLyrics);
  const box = $('lyrics'), roll = !!S && !!S.current && S.lyricsOn && !!lyrics.rough && playerReady && !!player.getCurrentTime;
  $('lyRoll').classList.toggle('hidden', !roll);
  if (roll) rollLyrics(player.getCurrentTime() - (S.lyricsOffset || 0));
  if (!S || !S.current || !S.lyricsOn || !lyrics.synced || lyrics.mismatch || !playerReady || !player.getCurrentTime) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const t = player.getCurrentTime() - (S.lyricsOffset || 0);
  const L = lyrics.lines;
  let i = -1;
  for (let k = 0; k < L.length; k++) { if (L[k].time <= t) i = k; else break; }
  const cur = L[i], next = L[i + 1];
  let curText = cur ? (cur.text || '♪ ♪ ♪') : '';
  let p = 0;
  if (cur) {
    const end = next ? next.time : cur.time + 5;
    p = Math.min(1, (t - cur.time) / Math.max(0.5, (end - cur.time) * 0.92));
  } else if (next && next.time - t < 6) {
    curText = '● '.repeat(Math.max(1, Math.ceil(next.time - t))).trim(); // นับถอยหลังก่อนเริ่มร้อง
  }
  const el = $('lyCur');
  if (el.textContent !== curText) {
    el.textContent = curText; $('lyHl').textContent = curText;
    const line = el.closest('.line'); line.style.fontSize = '';   // บรรทัดยาวให้ย่อตัวหนังสือจนพอดีจอ
    const room = line.clientWidth * 0.97, need = el.offsetWidth;
    if (need > room) line.style.fontSize = parseFloat(getComputedStyle(line).fontSize) * room / need + 'px';
  }
  $('lyHl').style.setProperty('--q', (100 - p * 100).toFixed(1) + '%');
  const nt = cur ? (next ? next.text : '') : (next ? next.text : '');
  if ($('lyNext').textContent !== nt) $('lyNext').textContent = nt;
}
requestAnimationFrame(renderLyrics);
/* เลื่อนเนื้อทั้งเพลงขึ้นต่อเนื่อง ให้บรรทัดที่น่าจะกำลังร้องอยู่กลางกรอบ */
let rolled = null;
function rollLyrics(t) {
  const L = lyrics.lines, all = $('lyAll');
  if (rolled !== L) { rolled = L; all.replaceChildren(...L.map(l => { const d = document.createElement('div'); d.textContent = l.text; return d; })); }
  let i = -1;
  while (i + 1 < L.length && L[i + 1].time <= t) i++;
  const at = k => { const e = all.children[Math.max(0, Math.min(L.length - 1, k))]; return e.offsetTop + e.offsetHeight / 2; };
  const a = L[i], b = L[i + 1], p = a && b ? Math.min(1, (t - a.time) / Math.max(0.5, b.time - a.time)) : 0;
  const y = at(i) + (at(i + 1) - at(i)) * p;
  all.style.transform = `translateY(${(all.parentElement.clientHeight / 2 - y).toFixed(1)}px)`;
}

/* ---------- นำสถานะมาแสดง ---------- */
let nowBarTimer = null, lastVocalCut = null, lastMusicLevel = null;
function showNowBar() {
  const nb = $('nowBar'); nb.classList.remove('hidden', 'fade');
  clearTimeout(nowBarTimer); nowBarTimer = setTimeout(() => nb.classList.add('fade'), 9000);
}
function applyState() {
  document.body.classList.toggle('has-song', !!S.current);
  renderQueue(); renderBadges();
  if (!playerReady) return;
  const c = S.current;
  if (!c) {
    if (loadedId !== null) { player.stopVideo(); vcAudio.pause(); aiOn = false; if (actx) aiPlayer.stop(); loadedId = null; }
    $('nowBar').classList.add('hidden'); $('upNext').classList.add('hidden');
  } else if (c.id !== loadedId) {
    loadedId = c.id; lastPlaying = true;
    vcAudio.pause(); vcAudio.removeAttribute('src'); vcReadyFor = null; vcFailedFor = null;
    aiOn = false; aiInfo = null; if (actx) aiPlayer.reset(c.videoId);
    player.loadVideoById(c.videoId);
    $('nowSinger').textContent = `🎤 ${c.singer}`;
    $('nowTitle').textContent = c.title;
    showNowBar();
  }
  if (c && S.playing !== lastPlaying) {
    lastPlaying = S.playing;
    S.playing ? player.playVideo() : player.pauseVideo();
    toast(S.playing ? '▶ เล่นต่อ' : '⏸ หยุดชั่วคราว');
  }
  if (S.vocalCut !== lastVocalCut) {
    if (!S.vocalCut) vcFailedFor = null;                        // ปิดแล้วเปิดใหม่ = ลองใหม่
    if (c && lastVocalCut !== null) showNowBar();
    lastVocalCut = S.vocalCut;
  }
  if (S.musicLevel !== lastMusicLevel) {
    if (lastMusicLevel !== null) toast(`🎵 เสียงดนตรี ${S.musicLevel}%`, 'music');
    lastMusicLevel = S.musicLevel;
  }
  loadLyrics();
  prepareVocalCut();
  applyVolume();
}
function renderBadges() {
  if (!S) return;
  $('lyOff').classList.toggle('hidden', !S.current || S.lyricsOn);
  $('lyOff').classList.toggle('brief', !!S.lyricsAuto);
  $('lyOffWhy').textContent = S.lyricsAuto ? 'คลิปนี้มีเนื้อเพลงอยู่แล้ว' : 'ปิดเนื้อเพลงอยู่ เฉพาะเพลงนี้';
  const vc = S.vocalCut ? (aiOn ? '<span class="on">🎚️ ตัดเสียงร้อง (AI)</span>' : vcActive() ? '<span class="on">🎚️ ตัดเสียงร้อง</span>' : (vcPreparing || aiComing() ? '<span>⏳ กำลังเตรียมเสียงตัดร้อง...</span>' : '<span>🎚️ ตัดเสียงร้อง (ไม่สำเร็จ)</span>')) : '';
  $('badges').innerHTML = vc + (S.lyricsOffset ? `<span>คำร้อง ${S.lyricsOffset > 0 ? '+' : ''}${S.lyricsOffset}s</span>` : '');
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function renderQueue() {
  $('qCount').textContent = S.queue.length ? `(${S.queue.length})` : '';
  $('queue').innerHTML = S.queue.length
    ? S.queue.slice(0, 8).map((s, i) => `<li><span class="n">${i + 1}</span><img src="${esc(s.thumb)}" alt=""><div><div class="t">${esc(s.title)}</div><div class="s">🎤 ${esc(s.singer)}</div></div></li>`).join('')
      + (S.queue.length > 8 ? `<li class="empty">...อีก ${S.queue.length - 8} เพลง</li>` : '')
    : '<li class="empty">ยังไม่มีเพลงในคิว สแกน QR เพื่อเพิ่มเพลง</li>';
}
setInterval(() => {   // แจ้งคนร้องคนถัดไป
  const box = $('upNext');
  if (!S || !S.current || !S.queue.length || !playerReady || !player.getDuration) { box.classList.add('hidden'); return; }
  const left = player.getDuration() - player.getCurrentTime();
  if (left > 0 && left < 25) {
    box.textContent = `⏭ ต่อไป: ${S.queue[0].singer} — ${S.queue[0].title}`;
    box.classList.remove('hidden');
  } else box.classList.add('hidden');
}, 1000);

socket.on('state', st => { S = st; showSide(); if (started) applyState(); else { document.body.classList.toggle('has-song', !!S.current); renderQueue(); renderBadges(); } });
socket.on('command', c => { if (c.type === 'seek' && playerReady) { player.seekTo(c.to, true); player.playVideo(); } });
socket.on('toast', m => toast(m));
for (let i = 1; i <= 20; i++) new Image().src = `stickers/${i}.webp`;   // โหลดไว้ก่อน สติ๊กเกอร์แรกจะได้ขึ้นทันที
let stkNo = 0;
socket.on('cheer', ({ emoji, from }) => {
  const el = document.createElement('div');
  const stk = /^s\d+$/.test(emoji);
  el.className = stk ? 'cheer stk' : 'cheer';
  if (stk) {
    const on = document.querySelectorAll('#cheers .stk');
    if (on.length >= 6) on[0].remove();   // กดรัวพร้อมกันหลายคนก็ยังเห็นวิดีโอ
    el.style.setProperty('--r', (Math.random() < .5 ? -1 : 1) * (3 + Math.random() * 5) + 'deg');
    el.style.setProperty('--h', (stkNo >> 2) % 2 ? '55vh' : '21vh');   // 4 ช่อง 2 แถว ไล่ไปเรื่อยๆ จะได้ไม่ทับกัน
  }
  el.style.left = (stk ? 2 + [0, 2, 1, 3][stkNo++ % 4] * (S && S.sideOpen === false ? 22 : 15.5) : 5 + Math.random() * 65) + '%';
  el.innerHTML = `${stk ? `<img src="stickers/${emoji.slice(1)}.webp" alt="">` : emoji}${from ? `<small>${esc(from)}</small>` : ''}`;
  $('cheers').appendChild(el);
  setTimeout(() => el.remove(), stk ? 5000 : 4200);
  if (emoji === '🎆' || emoji === '🎉') burst(4);
});

function toast(msg, kind) {   // kind เดียวกันแทนที่อันเก่า ไม่ซ้อนกันบังวิดีโอ
  if (kind) document.querySelectorAll(`.toast[data-kind="${kind}"]`).forEach(x => x.remove());
  const el = document.createElement('div');
  if (kind) el.dataset.kind = kind;
  el.className = 'toast'; el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.remove(), 500); }, 2600);
}

/* ---------- กันจอดับและเครื่องหลับระหว่างงาน (ได้เฉพาะตอนที่หน้านี้แสดงอยู่บนจอ) ---------- */
async function stayAwake() {
  if (document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try { await navigator.wakeLock.request('screen'); } catch { /* เช่น แบตเตอรี่ต่ำ Windows ไม่อนุญาต */ }
}
document.addEventListener('visibilitychange', stayAwake);          // สลับหน้าต่างแล้วสิทธิ์หลุด ต้องขอใหม่
stayAwake();

/* ---------- เริ่ม / คีย์ลัด / รีโมทบนคอม ---------- */
$('startBtn').onclick = () => {
  started = true;
  $('start').remove();
  buildAudioGraph(); actx.resume();
  if (S) applyState();
};
document.addEventListener('keydown', e => {
  if (!started || e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); socket.emit('playpause'); }
  else if (k === 'n') socket.emit('skip');
  else if (k === 'v') socket.emit('vocalCut', !S.vocalCut);
  else if (k === 'l') socket.emit('lyricsOn', !S.lyricsOn);
  else if (k === '+' || k === '=') socket.emit('musicLevel', 20);
  else if (k === '-') socket.emit('musicLevel', -20);
  else if (k === 'q') toggleSide();
  else if (k === 'r') toggleDrawer();
  else if (k === 'o') { if (guest.state !== 'on' || confirm('เปลี่ยนเป็น Wi-Fi วงเดียวกัน? แขกที่ใช้เน็ตมือถือจะหลุดทั้งหมด')) toggleGuest(); }
  else if (k === 'arrowup') socket.emit('volume', S.volume + 5);
  else if (k === 'arrowdown') socket.emit('volume', S.volume - 5);
});
/* ยุบ/เปิดแถบคิวด้านขวา: สถานะอยู่ที่เซิร์ฟเวอร์ จึงสั่งได้ทั้งจากจอนี้และจากรีโมท */
function toggleSide() { if (S) socket.emit('sideOpen', !S.sideOpen); }
function showSide() {
  document.body.classList.toggle('noside', !S.sideOpen);
  $('sideBtn').setAttribute('aria-expanded', S.sideOpen);
  $('sideBtn').title = $('sideBtn').ariaLabel = S.sideOpen ? 'ยุบแถบคิว ให้เพลงเต็มจอ (Q)' : 'เปิดแถบคิวและ QR (Q)';
}
$('sideBtn').onclick = () => { toggleSide(); $('sideBtn').blur(); };
new ResizeObserver(() => { $('lyCur').textContent = ''; }).observe($('stage'));   // จอเพลงกว้างขึ้นหรือแคบลง จัดขนาดคำร้องใหม่
function toggleDrawer() {
  const d = $('drawer');
  if (!$('drawerFrame').src) $('drawerFrame').src = '/remote?pc=1';
  d.classList.toggle('hidden');
}
$('remoteBtn').onclick = toggleDrawer;

/* ---------- นับถอยหลังปีใหม่ + พลุ ---------- */
function nyTarget() {
  const n = new Date();
  if (n.getMonth() === 0 && n.getDate() === 1) return { y: n.getFullYear(), now: true };
  return { y: n.getFullYear() + 1, t: new Date(n.getFullYear() + 1, 0, 1).getTime(), now: false };
}
let celebrated = false;
function tickCountdown() {
  const g = nyTarget();
  $('nyYear').textContent = g.y;
  if (g.now) {
    $('countdown').textContent = '🎉 Happy New Year! 🎉';
    if (!celebrated) { celebrated = true; celebrate(g.y); }
    return;
  }
  let s = Math.max(0, Math.floor((g.t - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60); s %= 60;
  const pad = x => String(x).padStart(2, '0');
  $('countdown').textContent = `อีก ${d ? d + ' วัน ' : ''}${pad(h)}:${pad(m)}:${pad(s)} จะถึงปีใหม่`;
  if (!d && !h && !m && s <= 10 && s > 0) toast(`⏳ ${s}`);
}
setInterval(tickCountdown, 1000); tickCountdown();
function celebrate(y) {
  const c = $('fx'); c.style.zIndex = 8;
  toast(`🎆 สวัสดีปีใหม่ ${y}! 🎆`);
  const iv = setInterval(() => burst(2), 400);
  setTimeout(() => { clearInterval(iv); c.style.zIndex = 0; }, 60000);
}

const cv = $('fx'), ctx = cv.getContext('2d');
let parts = [];
function resize() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resize); resize();
function burst(n = 1) {
  for (let b = 0; b < n; b++) {
    const x = cv.width * (0.1 + Math.random() * 0.8), y = cv.height * (0.1 + Math.random() * 0.45);
    const hue = Math.random() * 360;
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2, sp = 1 + Math.random() * 5;
      parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 60 + Math.random() * 40, hue: hue + Math.random() * 40 });
    }
  }
}
function fxLoop() {
  requestAnimationFrame(fxLoop);
  const idle = !document.body.classList.contains('has-song');
  if (idle && Math.random() < 0.035) burst(1);
  if (!parts.length) { ctx.clearRect(0, 0, cv.width, cv.height); return; }
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.globalCompositeOperation = 'lighter';
  for (const p of parts) {
    p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.vx *= 0.985; p.vy *= 0.985; p.life--;
    ctx.fillStyle = `hsla(${p.hue},100%,65%,${Math.max(0, p.life / 100)})`;
    ctx.fillRect(p.x, p.y, 2.5, 2.5);
  }
  parts = parts.filter(p => p.life > 0);
}
fxLoop();
