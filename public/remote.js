/* รีโมทมือถือ: ค้นหา/เพิ่ม/ลบ/เรียง/ข้ามเพลง ใช้ได้พร้อมกันหลายเครื่อง */
// เข้าทางลิงก์ออนไลน์ต้องมีรหัส: อยู่ใน QR (#k=...) หรือพิมพ์รหัส 6 หลักจากบนจอ ส่วนทาง Wi-Fi เดียวกันไม่ถามรหัส
let entryKey = new URLSearchParams(location.hash.slice(1)).get('k') || localStorage.getItem('karaokeKey') || '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
const socket = io({ auth: cb => cb({ key: entryKey }) });
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let S = null, results = [];
const isPC = new URLSearchParams(location.search).has('pc');
let myName = localStorage.getItem('karaokeName') || (isPC ? 'คอมหลัก' : '');

/* ---------- ชื่อคนร้อง ---------- */
function askName() { $('nameIn').value = myName; $('nameDlg').style.display = 'flex'; setTimeout(() => $('nameIn').focus(), 50); }
$('nameForm').onsubmit = e => {
  e.preventDefault();
  myName = $('nameIn').value.trim().slice(0, 30);
  if (!myName) return;
  localStorage.setItem('karaokeName', myName);
  $('nameDlg').style.display = 'none'; $('myName').textContent = myName;
  if (S) render();
};
$('rename').onclick = e => { e.preventDefault(); askName(); };
if (!myName) askName(); else $('myName').textContent = myName;

/* ---------- แท็บ ---------- */
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === 'tab-' + b.dataset.tab));
  scrollTo(0, 0);
});

/* ---------- ค้นหา ---------- */
const suggestions = ['เพลงปีใหม่', 'สวัสดีปีใหม่', 'ลูกทุ่ง ฮิต', 'เพลงสตริง 90', 'Bodyslam', 'Silly Fools', 'Potato', 'Getsunova', 'คาราบาว', 'ต่าย อรทัย', 'Ink Waruntorn', 'Happy New Year ABBA'];
$('chips').innerHTML = suggestions.map(s => `<button type="button">${esc(s)}</button>`).join('');
$('chips').onclick = e => { if (e.target.tagName === 'BUTTON') { $('q').value = e.target.textContent; search(); } };
$('searchForm').onsubmit = e => { e.preventDefault(); search(); };
async function search() {
  const q = $('q').value.trim();
  if (!q) return;
  $('q').blur();
  $('results').innerHTML = '<div class="spin">⏳ กำลังค้นหา...</div>';
  try {
    const r = await fetch(`/api/search?karaoke=${$('karaokeOnly').checked ? 1 : 0}&q=${encodeURIComponent(q)}`, { headers: { 'x-karaoke-key': entryKey } }).then(r => r.json());
    if (r.error) throw new Error(r.error);
    results = r;
    $('results').innerHTML = r.length ? r.map((v, i) => `
      <div class="item"><img src="${esc(v.thumb)}" alt="" loading="lazy">
        <div class="info"><div class="t">${esc(v.title)}</div><div class="m">${esc(v.author)} · ${esc(v.duration)}</div>
          <div class="acts"><button class="btn sm pri" data-add="${i}">＋ เข้าคิว</button><button class="btn sm" data-next="${i}">⏫ ร้องถัดไป</button></div>
        </div></div>`).join('') : '<div class="empty">ไม่พบเพลง ลองคำอื่นดูนะ</div>';
  } catch (e) { $('results').innerHTML = `<div class="empty">⚠️ ${esc(e.message)}</div>`; }
}
$('results').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const i = b.dataset.add ?? b.dataset.next; if (i === undefined) return;
  if (!myName) return askName();
  socket.emit('add', { song: results[i], singer: myName, playNext: b.dataset.next !== undefined });
  b.textContent = '✓ เพิ่มแล้ว'; b.disabled = true;
};

/* ---------- คิว ---------- */
function render() {
  const c = S.current;
  $('now').innerHTML = c
    ? `<img src="${esc(c.thumb)}" alt=""><div><div class="s">${S.playing ? '▶' : '⏸'} กำลังร้อง: ${esc(c.singer)}</div><div class="t">${esc(c.title)}</div></div>`
    : '<div class="t">ยังไม่มีเพลง เลือกเพลงแรกเลย! 🎤</div>';
  $('qBadge').textContent = S.queue.length || '';
  const myCount = S.queue.findIndex(s => s.singer === myName);
  $('queueList').innerHTML = (myCount >= 0 ? `<div class="card" style="margin:0 0 10px">⏳ เพลงของคุณอยู่ลำดับที่ ${myCount + 1}</div>` : '')
    + (S.queue.length ? S.queue.map((s, i) => `
    <div class="item ${s.singer === myName ? 'mine' : ''}"><span class="num">${i + 1}</span><img src="${esc(s.thumb)}" alt="">
      <div class="info"><div class="t">${esc(s.title)}</div><div class="m">🎤 ${esc(s.singer)} · ${esc(s.duration)}</div>
        <div class="acts">
          ${i > 0 ? `<button class="btn sm" data-mv="top" data-id="${s.id}">⏫ ถัดไป</button><button class="btn sm" data-mv="up" data-id="${s.id}">▲</button>` : ''}
          ${i < S.queue.length - 1 ? `<button class="btn sm" data-mv="down" data-id="${s.id}">▼</button>` : ''}
          <button class="btn sm danger" data-del="${s.id}">ลบ</button>
        </div></div></div>`).join('') : '<div class="empty">คิวว่าง ไปเลือกเพลงกันเลย</div>');
  $('history').innerHTML = S.history.length ? '<h4 style="color:#ffd23f;margin:20px 0 4px">🕘 ร้องไปแล้ว (แตะเพื่อขอซ้ำ)</h4>' + S.history.map((s, i) => `
    <div class="item" style="opacity:.75"><img src="${esc(s.thumb)}" alt="" style="width:72px;height:40px"><div class="info"><div class="t">${esc(s.title)}</div><div class="m">🎤 ${esc(s.singer)}</div></div><button class="btn sm" data-again="${i}">＋</button></div>`).join('') : '';
  // ควบคุม
  $('vol').value = S.volume; $('volV').textContent = S.volume;
  $('tVocal').classList.toggle('on', S.vocalCut);
  // คลิปคาราโอเกะมักไม่มีเสียงนักร้องมาแต่แรก ปิดปุ่มนี้แล้วจึงไม่มีเสียงร้องให้กลับมา
  const karaokeClip = !!c && /karaoke|คาราโอเกะ|instrumental|backing track/i.test(c.title);
  $('vocalHint').classList.toggle('warn', karaokeClip);
  $('vocalHint').textContent = karaokeClip
    ? 'เพลงนี้เป็นคลิปคาราโอเกะ มักไม่มีเสียงนักร้องอยู่แล้ว ไม่ต้องเปิดปุ่มนี้ ถ้าอยากได้เสียงนักร้อง ให้เอาติ๊ก "ค้นเฉพาะเวอร์ชันคาราโอเกะ" ออกแล้วค้นใหม่'
    : 'ใช้ AI แยกเสียงร้องออก เหลือแต่ดนตรี (เพิ่งเปิดหรือข้ามเพลง อาจรอสักครู่กว่าเสียงร้องจะหาย)';
  $('musicV').textContent = S.musicLevel + '%';
  $('musicHint').textContent = S.vocalCut ? 'ปรับได้ 0–400% ไม่กระทบเพลงที่ไม่ได้ตัดเสียงร้อง' : 'เปิด "ตัดเสียงนักร้อง" ก่อน แล้วปรับได้';
  document.querySelectorAll('[data-music]').forEach(b => { const d = Number(b.dataset.music); b.disabled = !S.vocalCut || (d < 0 ? S.musicLevel <= 0 : S.musicLevel >= 400); });
  $('tLyrics').classList.toggle('on', S.lyricsOn);
  $('offV').textContent = S.lyricsOffset ? `(${S.lyricsOffset > 0 ? '+' : ''}${S.lyricsOffset}s)` : '';
}
$('tab-queue').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.del) { const s = S.queue.find(x => x.id == b.dataset.del); if (s && confirm(`ลบ "${s.title}" ออกจากคิว?`)) socket.emit('remove', s.id); }
  else if (b.dataset.mv) socket.emit('move', { id: Number(b.dataset.id), dir: b.dataset.mv });
  else if (b.dataset.again !== undefined) { if (!myName) return askName(); socket.emit('add', { song: S.history[b.dataset.again], singer: myName }); }
};

/* ---------- ควบคุม ---------- */
$('bPlay').onclick = () => socket.emit('playpause');
$('bReplay').onclick = () => socket.emit('replay');
$('bSkip').onclick = () => { if (S.current && confirm(`ข้ามเพลง "${S.current.title}"?`)) socket.emit('skip'); };
$('bClear').onclick = () => { if (S.queue.length && confirm('ล้างคิวทั้งหมดจริงไหม?')) socket.emit('clearQueue'); };
let volT; $('vol').oninput = e => { $('volV').textContent = e.target.value; clearTimeout(volT); volT = setTimeout(() => socket.emit('volume', Number(e.target.value)), 120); };
$('tVocal').onclick = () => socket.emit('vocalCut', !S.vocalCut);
document.querySelectorAll('[data-music]').forEach(b => b.onclick = () => socket.emit('musicLevel', Number(b.dataset.music)));
$('tLyrics').onclick = () => socket.emit('lyricsOn', !S.lyricsOn);
document.querySelectorAll('[data-off]').forEach(b => b.onclick = () => socket.emit('lyricsOffset', Number(b.dataset.off)));
$('lyForm').onsubmit = e => { e.preventDefault(); socket.emit('lyricsQuery', $('lyQ').value.trim()); toast('กำลังหาคำร้องใหม่บนจอ'); };
const emojis = ['🎉', '👏', '❤️', '🔥', '🥳', '🎆', '😂', '🍻'];
$('cheerBtns').innerHTML = emojis.map(e => `<button>${e}</button>`).join('');
$('cheerBtns').onclick = e => { if (e.target.tagName === 'BUTTON') socket.emit('cheer', { emoji: e.target.textContent, from: myName }); };

function toast(m) { const t = $('toast'); t.textContent = m; t.style.opacity = 1; clearTimeout(t._h); t._h = setTimeout(() => t.style.opacity = 0, 2200); }
socket.on('state', st => { S = st; render(); });
socket.on('toast', m => { if (!/ถึงคิว/.test(m) || (S && S.current && S.current.singer === myName)) toast(m); });
/* ---------- รหัสเข้างาน (เฉพาะลิงก์ออนไลน์) ---------- */
const CODE_MSG = { need: 'ดูรหัส 6 หลักบนจอใหญ่ หรือสแกน QR บนจอ', wrong: 'รหัสไม่ถูกต้อง ดูรหัสบนจอใหญ่อีกครั้ง', locked: 'ใส่ผิดหลายครั้งเกินไป รอ 10 นาที หรือสแกน QR บนจอแทน', full: 'ตอนนี้มีคนใช้เต็มแล้ว ลองใหม่อีกสักครู่' };
socket.on('connect_error', e => {
  const why = /^code:(\w+)/.exec(e.message);
  if (!why) return;
  if (why[1] === 'wrong') { entryKey = ''; localStorage.removeItem('karaokeKey'); }
  $('codeMsg').textContent = CODE_MSG[why[1]] || CODE_MSG.need;
  $('codeDlg').style.display = 'flex';
});
$('codeForm').onsubmit = e => {
  e.preventDefault();
  entryKey = $('codeIn').value.replace(/\D/g, '');
  if (entryKey.length !== 6) { $('codeMsg').textContent = 'รหัสมี 6 หลัก'; return; }
  socket.connect();
};
socket.on('key', k => { entryKey = k; localStorage.setItem('karaokeKey', k); });
socket.on('connect', () => { $('codeDlg').style.display = 'none'; });
socket.on('disconnect', why => {
  toast('⚠️ หลุดการเชื่อมต่อ กำลังต่อใหม่...');
  if (why === 'io server disconnect') setTimeout(() => socket.connect(), 3000);
});
