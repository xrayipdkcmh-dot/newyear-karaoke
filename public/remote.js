/* รีโมทมือถือ: ค้นหา/เพิ่ม/ลบ/เรียง/ข้ามเพลง ใช้ได้พร้อมกันหลายเครื่อง */
// เข้าทางลิงก์ออนไลน์ต้องมีรหัส: อยู่ใน QR (#k=...) หรือพิมพ์รหัส 6 หลักจากบนจอ ส่วนทาง Wi-Fi เดียวกันไม่ถามรหัส
let entryKey = new URLSearchParams(location.hash.slice(1)).get('k') || localStorage.getItem('karaokeKey') || '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
const socket = io({ auth: cb => cb({ key: entryKey, name: myName }) });
const $ = id => document.getElementById(id);
const all = sel => document.querySelectorAll(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, fill) => `<svg class="i${fill ? ' f' : ''}"><use href="#${id}"/></svg>`;
let S = null, results = [];
const isPC = new URLSearchParams(location.search).has('pc');
let myName = localStorage.getItem('karaokeName') || (isPC ? 'คอมหลัก' : '');
const buzz = () => { try { navigator.vibrate && navigator.vibrate(8); } catch {} };   // สั่นเบาๆ (Android)

/* ---------- ชื่อคนร้อง ---------- */
function showName() { $('myName').textContent = myName; $('avatar').textContent = [...myName.replace(/^[เแโใไ]/, '')][0] || '?'; }
function askName() { $('nameIn').value = myName; $('nameDlg').style.display = 'flex'; setTimeout(() => $('nameIn').focus(), 50); }
$('nameForm').onsubmit = e => {
  e.preventDefault();
  const name = $('nameIn').value.trim().slice(0, 30);
  if (!name) return;
  myName = name;
  localStorage.setItem('karaokeName', myName);
  socket.emit('me', myName);
  $('nameIn').blur(); $('nameDlg').style.display = 'none'; showName();
  if (S) render();
};
$('me').onclick = askName;
showName();
if (!myName) askName();

/* ---------- แท็บ ---------- */
const TITLES = { search: 'เลือกเพลง', queue: 'คิวเพลง', ctl: 'ควบคุม' };
let tab = 'search', tint = '#333333', headTop = '#121212';
function go(t) {
  if (t === tab) $('tab-' + t).scrollTo({ top: 0, behavior: 'smooth' });    // แตะแท็บเดิมซ้ำ = กลับขึ้นบนสุด
  tab = t;
  all('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
  all('section').forEach(s => s.classList.toggle('on', s.id === 'tab-' + t));
  $('title').textContent = TITLES[t];
  document.body.classList.toggle('ctl', t === 'ctl');
  $('tabColor').content = t === 'ctl' ? tint : headTop;
  showMini();
}
all('nav button').forEach(b => b.onclick = () => go(b.dataset.tab));

/* ---------- แผ่นเมนู ---------- */
let sheetActs = [], inHistory = false, skipPop = 0, sheetId = null;
/* head: HTML ที่ escape แล้ว, acts: [{ icon, label, cls, run }]  id: รายการในคิวที่เมนูนี้พูดถึง */
function openSheet(head, acts, id = null) {
  sheetActs = [...acts, { label: 'ยกเลิก', cls: 'cancel' }]; sheetId = id;
  $('sheetHead').innerHTML = head;
  $('sheetActs').innerHTML = sheetActs.map((a, i) => `<button data-i="${i}" class="${a.cls || ''}">${a.icon ? icon(a.icon) : ''}${esc(a.label)}</button>`).join('');
  $('sheet').style.transform = '';
  document.body.classList.add('sheet');
  $('toast').classList.remove('on');
  if (!isPC && !inHistory) { history.pushState({ sheet: 1 }, ''); inHistory = true; }      // ปุ่มย้อนกลับของ Android ปิดเมนู ไม่ใช่ปิดหน้า
}
function closeSheet() {
  document.body.classList.remove('sheet'); $('sheet').style.transform = ''; sheetId = null;
  if (inHistory) { inHistory = false; skipPop++; history.back(); }
}
addEventListener('popstate', () => { if (skipPop) { skipPop--; return; } inHistory = false; document.body.classList.remove('sheet'); });
addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('sheet')) closeSheet(); });
$('shade').onclick = closeSheet;
$('sheetActs').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const a = sheetActs[b.dataset.i];
  if (a.keep) return a.run();                     // เปิดเมนูถัดไปต่อ
  closeSheet(); buzz(); if (a.run) a.run();
};
{ // ปัดลงเพื่อปิด
  let y0 = null, dy = 0;
  $('sheet').addEventListener('touchstart', e => { y0 = e.touches[0].clientY; dy = 0; $('sheet').style.transition = 'none'; }, { passive: true });
  $('sheet').addEventListener('touchmove', e => { dy = Math.max(0, e.touches[0].clientY - y0); $('sheet').style.transform = `translateY(${dy}px)`; }, { passive: true });
  const end = () => { $('sheet').style.transition = ''; if (dy > 80) closeSheet(); else $('sheet').style.transform = ''; dy = 0; };
  $('sheet').addEventListener('touchend', end); $('sheet').addEventListener('touchcancel', end);
}
const songHead = (s, sub) => `<div class="song"><img src="${esc(s.thumb)}" alt=""><div class="tx"><div class="t clamp">${esc(s.title)}</div><div class="m one">${esc(sub)}</div></div></div>`;
function ask(title, text, label, run) { openSheet(`<h3>${esc(title)}</h3><p class="clamp">${esc(text)}</p>`, [{ label, cls: 'main red', run }]); }

/* ---------- ค้นหา ---------- */
const suggestions = ['ลูกทุ่ง ฮิต', 'เพลงสตริง 90', 'Bodyslam', 'Silly Fools', 'Potato', 'Getsunova', 'คาราบาว', 'ต่าย อรทัย', 'Ink Waruntorn'];
let karaokeOnly = 0, searchNo = 0;
/* ธีมงานที่เลือกไว้บนคอม: ชื่องาน สี และเพลงแนะนำ */
let themeKey = '';
function showTheme(t) {
  const key = JSON.stringify(t);
  if (!t || key === themeKey) return;
  themeKey = key;
  const st = document.documentElement.style;
  for (const k of ['main', 'on', 'head']) st.setProperty('--' + k, t[k]);
  headTop = (/#\w{6}/.exec(t.head) || ['#121212'])[0];
  if (tab !== 'ctl') $('tabColor').content = headTop;
  const n = new Date();          // ชื่อว่าง = ธีมปีใหม่ ใส่ปีให้เอง (1 ม.ค. ยังเป็นปีนี้ วันอื่นคือปีหน้า)
  $('party').textContent = t.title || `สวัสดีปีใหม่ ${n.getFullYear() + (n.getMonth() || n.getDate() > 1 ? 1 : 0)}`;
  $('chips').innerHTML = [...new Set([...t.chips, ...suggestions])].slice(0, 12).map(s => `<button type="button">${esc(s)}</button>`).join('');
}
$('chips').onclick = e => { if (e.target.tagName === 'BUTTON') { $('q').value = e.target.textContent; search(); } };
$('searchForm').onsubmit = e => { e.preventDefault(); search(); };
$('q').oninput = () => { $('clearQ').hidden = !$('q').value; };
$('clearQ').onclick = () => { searchNo++; $('q').value = ''; $('clearQ').hidden = true; $('results').innerHTML = ''; $('suggest').hidden = false; $('q').focus(); };
$('seg').onclick = e => {
  const b = e.target.closest('button'); if (!b || Number(b.dataset.k) === karaokeOnly) return;
  karaokeOnly = Number(b.dataset.k);
  all('#seg button').forEach(x => x.setAttribute('aria-pressed', x === b));
  if ($('q').value.trim() && $('suggest').hidden) search();
};
async function search() {
  const q = $('q').value.trim(), no = ++searchNo;
  if (!q) return;
  $('q').blur(); $('clearQ').hidden = false; $('suggest').hidden = true;
  $('tab-search').scrollTop = 0;
  $('results').innerHTML = '<div class="sk"><i></i><div><i></i><i></i></div></div>'.repeat(6);
  try {
    const r = await fetch(`/api/search?karaoke=${karaokeOnly}&q=${encodeURIComponent(q)}`, { headers: { 'x-karaoke-key': entryKey } }).then(r => r.json());
    if (no !== searchNo) return;                  // มีการค้นใหม่กว่านี้แล้ว
    if (r.error) throw new Error(r.error);
    results = r;
    $('results').innerHTML = r.length ? r.map((v, i) => `
      <div class="song" data-song="${i}"><img src="${esc(v.thumb)}" alt="" loading="lazy">
        <div class="tx"><div class="t clamp">${esc(v.title)}</div><div class="m one">${esc(v.duration)} · ${esc(v.author)}</div></div>
        <button class="round add" data-add="${i}" aria-label="เพิ่มเข้าคิว ${esc(v.title)}"><span>${icon('plus')}</span></button></div>`).join('')
      : `<div class="empty">${icon('search')}<b>ไม่พบเพลง</b>ลองพิมพ์ชื่อเพลงคู่กับชื่อศิลปิน<br>แสดงเฉพาะ MV คลิปเนื้อเพลง และคาราโอเกะ ที่ยาวไม่เกิน 10 นาที</div>`;
  } catch (e) { if (no === searchNo) $('results').innerHTML = `<div class="empty">${icon('search')}<b>ค้นหาไม่สำเร็จ</b>${esc(e instanceof TypeError || e instanceof SyntaxError ? 'เช็กอินเทอร์เน็ตแล้วลองอีกครั้ง' : e.message)}</div>`; }
}
function addSong(song, playNext, btn) {
  if (!myName) return askName();
  socket.emit('add', { song, singer: myName, playNext: !!playNext });
  buzz();
  if (btn) { btn.classList.add('done'); btn.firstElementChild.innerHTML = icon('check'); setTimeout(() => { btn.classList.remove('done'); btn.firstElementChild.innerHTML = icon('plus'); }, 1800); }
}
$('results').onclick = e => {
  const add = e.target.closest('[data-add]'), row = e.target.closest('[data-song]');
  if (add) { if (!add.classList.contains('done')) addSong(results[add.dataset.add], false, add); return; }
  if (!row) return;
  const s = results[row.dataset.song], btn = row.querySelector('.add');
  openSheet(songHead(s, `${s.duration || ''} · ${s.author || ''}`), [
    { label: 'เพิ่มเข้าคิว', cls: 'main', run: () => addSong(s, false, btn) },
    { icon: 'next', label: 'ร้องเป็นเพลงถัดไป', run: () => addSong(s, true, btn) },
  ]);
};

/* ---------- แสดงผล ---------- */
const EMPTY_QUEUE = `<div class="empty">${icon('mic')}<b>คิวว่างอยู่</b>เลือกเพลงแล้วขึ้นร้องได้เลย<br><button class="pill" data-go="search">เลือกเพลง</button></div>`;
function showMini() { $('mini').hidden = !(S && S.current) || tab === 'ctl'; }
/* สีพื้นของแถบเพลงและหน้าควบคุม เปลี่ยนไปตามเพลง */
const TINTS = ['#5b3a72', '#7a3b2e', '#1f5670', '#2f6045', '#7a3557', '#3d4a8c', '#6b5420', '#285f63'];
function setTint(c) {
  tint = c ? TINTS[[...String(c.videoId)].reduce((n, x) => n + x.charCodeAt(0), 0) % TINTS.length] : '#333333';
  document.body.style.setProperty('--tint', tint);
  if (tab === 'ctl') $('tabColor').content = tint;
}
let volHeld = false;
function setVol(v) { $('vol').value = v; $('vol').style.setProperty('--p', v + '%'); }
function render() {
  const c = S.current;
  showTheme(S.theme); showMini(); setTint(c);
  const playIcon = icon(S.playing ? 'pause' : 'play', true);
  $('miniOpen').innerHTML = c ? `<img src="${esc(c.thumb)}" alt=""><div><div class="t one">${esc(c.title)}</div><div class="m one">${esc(c.singer)}</div></div>` : '';
  $('miniPlay').innerHTML = $('bPlay').innerHTML = playIcon;
  $('nowBig').innerHTML = c ? `<img src="${esc(c.thumb)}" alt=""><div class="t clamp">${esc(c.title)}</div><div class="m">${esc(c.singer)}</div>`
    : `<div class="empty" style="padding:24px 16px">${icon('mic')}<b>ยังไม่มีเพลงเล่นอยู่</b><button class="pill" data-go="search">เลือกเพลง</button></div>`;
  for (const id of ['bPlay', 'bReplay', 'bSkip']) $(id).disabled = !c;
  $('qBadge').textContent = S.queue.length || '';
  const mine = S.queue.findIndex(s => s.singer === myName);
  $('queueList').innerHTML = (mine >= 0 ? `<div class="turn"><span>เพลงของคุณ</span><b>${mine ? 'อีก ' + mine + ' เพลง' : 'ถัดไป'}</b></div>` : '')
    + (S.queue.length ? S.queue.map((s, i) => `
    <div class="song q ${s.singer === myName ? 'mine' : ''}" data-q="${s.id}"><span class="n">${i + 1}</span><img src="${esc(s.thumb)}" alt="">
      <div class="tx"><div class="t clamp">${esc(s.title)}</div><div class="m one"><b>${esc(s.singer)}</b> · ${esc(s.duration)}</div></div>
      <button class="round" aria-label="ตัวเลือกของ ${esc(s.title)}">${icon('more')}</button></div>`).join('') : EMPTY_QUEUE);
  $('history').innerHTML = S.history.length ? '<h2>ร้องไปแล้ว</h2>' + S.history.map((s, i) => `
    <div class="song"><img src="${esc(s.thumb)}" alt=""><div class="tx"><div class="t clamp">${esc(s.title)}</div><div class="m one">${esc(s.singer)}</div></div>
      <button class="round add" data-again="${i}" aria-label="ร้องอีกครั้ง ${esc(s.title)}"><span>${icon('plus')}</span></button></div>`).join('') : '';
  if (sheetId !== null && !S.queue.some(s => s.id === sheetId)) closeSheet();      // เพลงที่เปิดเมนูอยู่ถูกลบหรือร้องไปแล้ว
  // ควบคุม
  if (!volHeld) setVol(S.volume);
  $('tVocal').setAttribute('aria-checked', S.vocalCut);
  $('tVocal').disabled = $('tLyrics').disabled = !c;        // มีผลเฉพาะเพลงที่กำลังเล่น
  // คลิปคาราโอเกะมักไม่มีเสียงนักร้องมาแต่แรก ปิดปุ่มนี้แล้วจึงไม่มีเสียงร้องให้กลับมา
  const karaokeClip = !!c && /karaoke|คาราโอเกะ|instrumental|backing track/i.test(c.title);
  $('vocalHint').classList.toggle('warn', karaokeClip);
  $('vocalHint').textContent = karaokeClip
    ? 'เพลงนี้เป็นคลิปคาราโอเกะ มักไม่มีเสียงนักร้องอยู่แล้ว ถ้าอยากได้เสียงนักร้อง ให้ค้นใหม่แบบ "ทุกแบบ มีเสียงร้อง"'
    : 'มีผลเฉพาะเพลงนี้ เพิ่งเปิดอาจรอสักครู่';
  $('musicV').textContent = S.musicLevel + '%';
  $('musicHint').textContent = S.vocalCut ? 'ปรับได้ 0–400%' : 'เปิดตัดเสียงนักร้องก่อน';
  all('[data-music]').forEach(b => { const d = Number(b.dataset.music); b.disabled = !S.vocalCut || (d < 0 ? S.musicLevel <= 0 : S.musicLevel >= 400); });
  $('tFull').setAttribute('aria-checked', !S.sideOpen);
  $('tLyrics').setAttribute('aria-checked', S.lyricsOn);
  $('lyHint').textContent = c && S.lyricsAuto ? 'ปิดไว้ให้ เพราะคลิปนี้มีเนื้อเพลงอยู่แล้ว กดเปิดได้' : 'มีผลเฉพาะเพลงนี้';
  $('offHint').textContent = '− เร็วขึ้น, + ช้าลง' + (S.lyricsRough ? ' (เนื้อเลื่อนเอง ครั้งละ 4 วิ)' : '');
  $('offV').textContent = `${S.lyricsOffset > 0 ? '+' : ''}${S.lyricsOffset || 0} วิ`;
  $('bClear').disabled = !S.queue.length; $('bClear').style.opacity = S.queue.length ? '' : .4;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) go(b.dataset.go); });
$('tab-queue').onclick = e => {
  const again = e.target.closest('[data-again]'), row = e.target.closest('[data-q]');
  if (again) return addSong(S.history[again.dataset.again]);
  if (!row) return;
  const i = S.queue.findIndex(x => x.id == row.dataset.q), s = S.queue[i];
  if (!s) return;
  const move = dir => () => socket.emit('move', { id: s.id, dir });
  openSheet(songHead(s, `ลำดับที่ ${i + 1} · ${s.singer}`), [
    ...(i > 0 ? [{ icon: 'next', label: 'ร้องเป็นเพลงถัดไป', run: move('top') }, { icon: 'up', label: 'เลื่อนขึ้น', run: move('up') }] : []),
    ...(i < S.queue.length - 1 ? [{ icon: 'down', label: 'เลื่อนลง', run: move('down') }] : []),
    { icon: 'trash', label: 'ลบออกจากคิว', cls: 'red', keep: true, run: () => ask('ลบออกจากคิว?', s.title, 'ลบ', () => socket.emit('remove', s.id)) },
  ], s.id);
};

/* ---------- ควบคุม ---------- */
const act = (ev, data) => { buzz(); socket.emit(ev, data); };
const skip = () => { if (!S || !S.current) return; const id = S.current.id; ask('ข้ามเพลงนี้?', S.current.title, 'ข้าม', () => { if (S.current && S.current.id === id) socket.emit('skip'); }); };
$('bPlay').onclick = $('miniPlay').onclick = () => act('playpause');
$('bReplay').onclick = () => act('replay');
$('bSkip').onclick = $('miniSkip').onclick = skip;
$('miniOpen').onclick = () => go('ctl');
$('bClear').onclick = () => ask('ล้างคิวทั้งหมด?', `${S.queue.length} เพลงของทุกคนจะหายไป`, 'ล้างคิว', () => socket.emit('clearQueue'));
let volT;
$('vol').oninput = e => { volHeld = true; setVol(e.target.value); clearTimeout(volT); volT = setTimeout(() => { socket.emit('volume', Number($('vol').value)); volT = setTimeout(() => { volHeld = false; }, 600); }, 120); };
$('tVocal').onclick = () => S && S.current && act('vocalCut', { on: !S.vocalCut, id: S.current.id });
$('tFull').onclick = () => S && act('sideOpen', !S.sideOpen);
$('tLyrics').onclick = () => S && S.current && act('lyricsOn', { on: !S.lyricsOn, id: S.current.id });
all('[data-music]').forEach(b => b.onclick = () => act('musicLevel', Number(b.dataset.music)));
all('[data-off]').forEach(b => b.onclick = () => act('lyricsOffset', Number(b.dataset.off)));
$('lyForm').onsubmit = e => { e.preventDefault(); $('lyQ').blur(); socket.emit('lyricsQuery', $('lyQ').value.trim()); toast('กำลังหาคำร้องใหม่บนจอ'); };
const EMOJI = ['🎉', '👏', '❤️', '🔥', '🥳', '🎆', '😂', '🍻', '😍', '💯'];
const STICKERS = ['ก็...ดีนะ', 'ไมค์ขอลา', 'โหยหวนมาก', 'หูยังอยู่ดี', 'เพี้ยนแต่มั่น', 'เสียงหลอนมาก', 'มันส์ถึงกระดูก', 'ให้ที่ใจ 3/10', 'ขออีกเพลง!', 'แก๊ง! ตกรอบ',
  'เมาแล้วเสียงดี', 'แซ่บเวอร์', 'คีย์หายไปไหน', 'สูงไปไหน!', 'ร้องได้กล้วยๆ', 'ข้างบ้านฝากมา', 'ซึ้งน้ำตาไหล', 'หามส่งด่วน!', 'รอด้วยยย', 'ไม่คืนไมค์!'];   // ลำดับตรงกับ public/stickers/1-20.webp
function showCheers(k) {
  all('#cheerSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === k));
  $('cheerBtns').classList.toggle('stk', k === 's');
  $('cheerBtns').innerHTML = k === 's'
    ? STICKERS.map((t, i) => `<button data-e="s${i + 1}" aria-label="${t}"><img src="stickers/${i + 1}.webp" alt="" draggable="false"></button>`).join('')
    : EMOJI.map(e => `<button data-e="${e}">${e}</button>`).join('');
}
all('#cheerSeg button').forEach(b => b.onclick = () => showCheers(b.dataset.c));
showCheers('e');
$('cheerBtns').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  act('cheer', { emoji: b.dataset.e, from: myName });
  const r = b.getBoundingClientRect(), f = document.createElement('span');
  f.className = 'fly'; f.innerHTML = b.innerHTML;
  const w = b.querySelector('img') ? r.width : 40;
  f.style.left = r.left + (r.width - w) / 2 + 'px'; f.style.top = r.top + 'px'; if (w > 40) f.style.width = w + 'px';
  document.body.appendChild(f); setTimeout(() => f.remove(), 900);
};

function toast(m) { const t = $('toast'); t.firstElementChild.textContent = m; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200); }
socket.on('state', st => { S = st; render(); });
socket.on('toast', m => { if (!/ถึงคิว/.test(m) || (S && S.current && S.current.singer === myName)) toast(m); });

/* ---------- รหัสเข้างาน (เฉพาะลิงก์ออนไลน์) ---------- */
const CODE_MSG = { need: 'ดูรหัส 6 หลักบนจอใหญ่ หรือสแกน QR บนจอ', wrong: 'รหัสไม่ถูกต้อง ดูรหัสบนจอใหญ่อีกครั้ง', locked: 'ใส่ผิดหลายครั้งเกินไป รอ 10 นาที หรือสแกน QR บนจอแทน', full: 'ตอนนี้มีคนใช้เต็มแล้ว ลองใหม่อีกสักครู่' };
socket.on('connect_error', e => {
  const why = /^code:(\w+)/.exec(e.message);
  if (!why) return;
  if (why[1] === 'wrong') { entryKey = ''; localStorage.removeItem('karaokeKey'); }
  $('net').classList.remove('on');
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
socket.on('connect', () => { $('codeDlg').style.display = 'none'; $('net').classList.remove('on'); });
socket.on('disconnect', why => {
  $('net').classList.add('on');
  if (why === 'io server disconnect') setTimeout(() => socket.connect(), 3000);
});
