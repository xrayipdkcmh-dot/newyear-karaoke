// ธีมงานทั้งหมด: สี ฟอนต์ ข้อความเริ่มต้น และเพลงแนะนำในรีโมท ส่วนภาพฉากอยู่ใน public/themes/
// tv: สีและฟอนต์ของจอใหญ่ (ink/stroke ชื่องาน, card การ์ด QR, side แถบคิว, acc สีเน้น, hl/hs คำร้องช่วงที่ร้องแล้ว, bar ป้ายชื่อคนร้อง)
// remote: main/on สีปุ่มและตัวหนังสือบนปุ่ม, head สีแถบบน   fx: สิ่งที่ลอยหน้าฉาก วาดใน tv.js
const THEMES = [
  { id: 'newyear', name: 'ปีใหม่', title: '', sub: '', fx: 'fireworks',
    tv: { font: 'Kanit', w: 800, size: 6.8, ink: '#ffe08a', stroke: '#3a1240', subc: '#fff', card: 'rgba(24,14,58,.9)', cardLine: '#ffcf5c', cardInk: '#fff', link: '#ffd98a', side: 'linear-gradient(#2a1a55,#0f0b2c)', solid: '#2a1a55', acc: '#ffcf5c', accInk: '#2a1040', soft: '#ffadc8', hl: '#ffd23f', hs: '#b3125a', bar: 'rgba(24,14,58,.9)', subShadow: 1 },
    remote: { main: '#ffcf5c', on: '#2a1a00', head: 'linear-gradient(120deg,#3a1b6b,#8a3a62)' },
    chips: ['เพลงปีใหม่', 'สวัสดีปีใหม่', 'พรปีใหม่', 'Happy New Year ABBA'] },
  { id: 'songkran', name: 'สงกรานต์', title: 'สุขสันต์วันสงกรานต์', sub: 'ร้องเพลงคลายร้อนด้วยกัน', fx: 'water',
    tv: { font: 'Mitr', w: 600, size: 6.3, ink: '#fff', stroke: '#045d7c', subc: '#04394d', card: '#ffffff', cardInk: '#04394d', link: '#00708f', side: 'linear-gradient(#0a7d9c,#065a75)', solid: '#0a7d9c', acc: '#ffd21f', accInk: '#04394d', soft: '#c8f4ff', hl: '#ffe02e', hs: '#00607f', bar: 'rgba(3,62,84,.9)' },
    remote: { main: '#ffd21f', on: '#3a2b00', head: 'linear-gradient(120deg,#0e9fc6,#2cc4c0)' },
    chips: ['เพลงสงกรานต์', 'รำวงสงกรานต์', 'สงกรานต์บ้านนา', 'ลูกทุ่ง ฮิต'] },
  { id: 'loykrathong', name: 'ลอยกระทง', title: 'สุขสันต์วันลอยกระทง', sub: 'คืนวันเพ็ญ เดือนสิบสอง', fx: '',
    tv: { font: 'Charm', w: 700, size: 7, ink: '#ffdf8f', stroke: '#0a1240', subc: '#fff0c2', card: 'rgba(8,15,56,.86)', cardLine: '#d9a94a', cardInk: '#fff', link: '#ffd37a', side: 'linear-gradient(#101c55,#070d33)', solid: '#101c55', acc: '#ffc65a', accInk: '#1a1030', soft: '#b9c6ff', hl: '#ffc65a', hs: '#7a3a00', bar: 'rgba(8,15,56,.9)', subShadow: 1 },
    remote: { main: '#ffc65a', on: '#2b1a00', head: 'linear-gradient(120deg,#13226a,#3a4b93)' },
    chips: ['รำวงลอยกระทง', 'ลอยกระทง', 'เพลงช้า ซึ้งๆ', 'ลูกกรุง'] },
  { id: 'birthday', name: 'วันเกิด', title: 'สุขสันต์วันเกิด', sub: 'มาร้องเพลงฉลองด้วยกัน', fx: 'confetti',
    tv: { font: 'Mali', w: 700, size: 7.4, ink: '#e8473b', stroke: '#fff', subc: '#5b3526', card: '#fff', cardInk: '#4a2b20', link: '#0d8377', side: 'linear-gradient(#fff6e6,#ffe6c4)', solid: '#fff0d8', acc: '#e8473b', accInk: '#fff', soft: '#0d8377', sideInk: '#4a2b20', row: 'rgba(120,70,40,.09)', row1: 'rgba(232,71,59,.16)', hl: '#ffcf3d', hs: '#c22f24', bar: 'rgba(93,35,26,.9)', barAcc: '#ffcf3d' },
    remote: { main: '#ff8a7d', on: '#3d0a05', head: 'linear-gradient(120deg,#d8402f,#d9780f)' },
    chips: ['Happy Birthday', 'เพลงวันเกิด', 'อวยพรวันเกิด ลูกทุ่ง', 'เพลงแดนซ์'] },
  { id: 'party', name: 'ปาร์ตี้ทั่วไป', title: 'ปาร์ตี้คาราโอเกะ', sub: 'มาร้องเพลงด้วยกัน', fx: 'bars',
    tv: { font: 'Kanit', w: 800, size: 6.6, ital: 1, ink: '#d6ff3d', stroke: '#0c0c11', subc: '#fff', card: '#1b1b23', cardLine: '#d6ff3d', cardInk: '#fff', link: '#d6ff3d', side: 'linear-gradient(#18181f,#0c0c11)', solid: '#18181f', acc: '#d6ff3d', accInk: '#14180a', soft: '#ff9a6e', hl: '#d6ff3d', hs: '#2c3a00', bar: 'rgba(12,12,17,.9)', subShadow: 1 },
    remote: { main: '#d6ff3d', on: '#1a2000', head: 'linear-gradient(120deg,#e04a10,#b98b00)' },
    chips: ['เพลงแดนซ์ 90', 'สามช่า', 'Bodyslam', 'K-pop'] },
  { id: 'fair', name: 'งานวัด / ลูกทุ่ง', title: 'งานวัดคาราโอเกะ', sub: 'ใครร้องดี มีรางวัล', fx: '',
    tv: { font: 'Pattaya', w: 400, size: 8, ink: '#ffd23f', stroke: '#a80f25', subc: '#fff4dc', card: '#c41c33', cardLine: '#ffd23f', cardInk: '#fff', link: '#ffe48a', side: 'linear-gradient(#0c4a4b,#052b33)', solid: '#0c4a4b', acc: '#ffd23f', accInk: '#3b0a0a', soft: '#9ff0cf', hl: '#ffd23f', hs: '#a80f25', bar: 'rgba(120,12,30,.92)', subShadow: 1 },
    remote: { main: '#ffd23f', on: '#3a1c00', head: 'linear-gradient(120deg,#c41c33,#d0632f)' },
    chips: ['ลูกทุ่ง ฮิต', 'หมอลำซิ่ง', 'ต่าย อรทัย', 'พุ่มพวง ดวงจันทร์'] },
  { id: 'xmas', name: 'คริสต์มาส', title: 'Merry Christmas', sub: 'จับของขวัญ ร้องเพลงด้วยกัน', fx: 'snow',
    tv: { font: 'Sriracha', w: 400, size: 8, ink: '#fff', stroke: '#c4202c', subc: '#fff', card: '#fffaf0', cardInk: '#16352c', link: '#c4202c', side: 'linear-gradient(#0f5a48,#073328)', solid: '#0f5a48', acc: '#ffd76a', accInk: '#16352c', soft: '#ffc2c2', hl: '#ffd76a', hs: '#a3121f', bar: 'rgba(7,51,40,.92)', subShadow: 1 },
    remote: { main: '#ff5a5f', on: '#2c0003', head: 'linear-gradient(120deg,#b81d29,#0f5a48)' },
    chips: ['All I Want for Christmas', 'Last Christmas', 'Jingle Bells', 'เพลงคริสต์มาส'] },
  { id: 'farewell', name: 'เลี้ยงส่ง / เกษียณ', title: 'ขอบคุณที่ร่วมทางกัน', sub: 'เดินทางปลอดภัยนะ', fx: 'petals',
    tv: { font: 'Sriracha', w: 400, size: 7, ink: '#7b2d3b', stroke: '#fff3d6', subc: '#5e1f2d', card: '#fffaf0', cardInk: '#5e1f2d', link: '#b23a2e', side: 'linear-gradient(#8f3a42,#5e1f2d)', solid: '#8f3a42', acc: '#ffd08a', accInk: '#4a1522', soft: '#ffd9c0', hl: '#ffd08a', hs: '#8c2a33', bar: 'rgba(94,31,45,.92)' },
    remote: { main: '#ffb16b', on: '#3d1400', head: 'linear-gradient(120deg,#b8472f,#cf7a2c)' },
    chips: ['เพื่อนกัน', 'คิดถึง', 'ขอบคุณ', 'เพลงให้กำลังใจ'] },
];
const byId = id => THEMES.find(t => t.id === id);
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/* saved = { theme, themeText: { [id]: { title, sub } } } จาก cache/settings.json  ชื่อว่าง = ใช้ชื่อของธีม, บรรทัดรองว่าง = ไม่แสดง (ปีใหม่ = นับถอยหลัง) */
function textOf(t, saved) {
  const own = (saved.themeText || {})[t.id] || {};
  return { title: clean(own.title, 60), sub: typeof own.sub === 'string' ? clean(own.sub, 80) : t.sub };
}
/* ส่งไปกับสถานะให้ทุกจอ  title ว่างมีได้เฉพาะธีมปีใหม่ แปลว่า "สวัสดีปีใหม่ <ปี>" */
function themeView(saved) {
  const t = byId(saved.theme) || THEMES[0], own = textOf(t, saved);
  return { id: t.id, title: own.title || t.title, sub: own.sub, ...t.remote, chips: t.chips };
}
/* ให้หน้าเริ่มบนคอม */
const themeList = saved => THEMES.map(({ id, name, title, fx, tv }) => ({ id, name, title, fx, tv, own: textOf(byId(id), saved) }));
/* คืนค่าตั้งใหม่ หรือ null ถ้าข้อมูลไม่ถูกต้อง */
function setTheme(saved, { id, title, sub } = {}) {
  if (!byId(id) || [title, sub].some(x => x !== undefined && typeof x !== 'string')) return null;
  const own = { ...(saved.themeText || {})[id] };
  if (title !== undefined) own.title = clean(title, 60);
  if (sub !== undefined) own.sub = clean(sub, 80);
  return { ...saved, theme: id, themeText: { ...saved.themeText, [id]: own } };
}
module.exports = { themeView, themeList, setTheme };
