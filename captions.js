// ใช้ซับ (CC) ของคลิปบอกเวลาคำร้อง: เทียบข้อความเนื้อร้องกับซับ แล้วเลื่อนเวลาแต่ละบรรทัดตามซับ
// ใช้ได้กับเพลงที่ร้องรัวจนจับจากเสียงไม่ได้ และรู้ผลก่อนที่ AI จะฟังเพลงจบ
const LETTERS = /[^\p{L}\p{M}\p{N}]+/gu;
const letters = t => [...t.toLowerCase().replace(LETTERS, '')];
const MAX_CELLS = 40e6;    // เนื้อร้องกับซับยาวผิดปกติ ไม่ต้องเทียบ (กันเครื่องค้าง)
const AROUND = 2;          // ใช้ค่ากลางกับบรรทัดข้างๆ ข้างละ 2 บรรทัด กันบรรทัดที่จับคู่ผิด
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];

/* ไฟล์ json3 ของ YouTube -> [{ time, end, text, words: [{ time, text }] }] */
function parseCaptions(json) {
  const out = [];
  for (const e of json.events || []) {
    const time = e.tStartMs / 1000;
    // [เพลง] (เสียงปรบมือ) ♪ และชื่อคนพูด ไม่ใช่คำร้อง
    const words = (e.segs || []).map(s => ({ time: time + (s.tOffsetMs || 0) / 1000, text: String(s.utf8 || '').replace(/\[[^\]]*\]|[♪♫]|>>/g, ' ') }));
    const text = words.map(w => w.text).join('').replace(/\s+/g, ' ').trim();
    if (text) out.push({ time, end: time + (e.dDurationMs || 0) / 1000, text, words });
  }
  return out;
}
/* ซับทั้งเพลงเป็นตัวอักษรเรียงกัน พร้อมเวลาของแต่ละตัว (เฉลี่ยภายในคำหรือบรรทัด) */
function spread(caps) {
  const chars = [], times = [];
  for (const c of caps) c.words.forEach((w, i) => {
    const l = letters(w.text), end = i + 1 < c.words.length ? c.words[i + 1].time : Math.max(w.time, c.end);
    l.forEach((ch, k) => { chars.push(ch); times.push(w.time + (end - w.time) * k / l.length); });
  });
  return { chars, times };
}
/* จับคู่ตัวอักษรตามลำดับ (Needleman-Wunsch) คืนตำแหน่งในซับของแต่ละตัว หรือ -1 */
function pair(a, b) {
  const W = b.length + 1, dir = new Uint8Array((a.length + 1) * W);   // 1 = ทแยง, 2 = ข้ามเนื้อร้อง, 3 = ข้ามซับ
  let prev = new Int32Array(W), cur = new Int32Array(W);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = -i; dir[i * W] = 2;
    for (let j = 1; j < W; j++) {
      const diag = prev[j - 1] + (a[i - 1] === b[j - 1] ? 2 : -1), up = prev[j] - 1, left = cur[j - 1] - (i === a.length ? 0 : 1);
      const best = Math.max(diag, up, left);
      cur[j] = best; dir[i * W + j] = best === diag ? 1 : best === up ? 2 : 3;
    }
    [prev, cur] = [cur, prev];
  }
  const to = new Int32Array(a.length).fill(-1);
  for (let i = a.length, j = b.length; i > 0 && j > 0;) {
    const d = dir[i * W + j];
    if (d === 1) { i--; j--; if (a[i] === b[j]) to[i] = j; } else if (d === 2) i--; else j--;
  }
  return to;
}
function syncOne(lines, sub) {
  const chars = [], from = [];
  const sung = lines.filter(l => l.text), timed = sung.length > 0 && sung[0].time !== null;
  for (const l of sung) { from.push(chars.length); chars.push(...letters(l.text)); }
  from.push(chars.length);
  if (!chars.length || !sub.chars.length || chars.length * sub.chars.length > MAX_CELLS) return null;
  const to = pair(chars, sub.chars), sure = [];
  let long = 0;
  sung.forEach((l, i) => {
    const p = [...to.subarray(from[i], from[i + 1])];
    if (p.length < 5) return;                        // บรรทัดสั้นอย่าง "Baby" ซ้ำบ่อย ไม่ใช้อ้างอิง
    long++;
    const first = p.slice(0, 3).find(x => x >= 0);
    if (first !== undefined && p.filter(x => x >= 0).length >= p.length * 0.6) sure.push({ i, at: sub.times[first], shift: sub.times[first] - l.time });
  });
  if (sure.length < 8 || sure.length < long * 0.5) return null;
  if (!timed) return { lines: placeLines(sung, sure), shift: 0, match: sure.length / long };
  const smooth = sure.map((_, k) => median(sure.slice(Math.max(0, k - AROUND), k + AROUND + 1).map(s => s.shift)));
  const off = median(sure.map((s, k) => Math.abs(s.shift - smooth[k])));
  if (off > 0.6) return null;                        // เวลากระจัดกระจาย ข้อความคล้ายกันแต่คงไม่ใช่ท่อนเดียวกัน
  const shift = new Map();
  let k = 0;
  sung.forEach((l, i) => {
    while (k + 1 < sure.length && Math.abs(sure[k + 1].i - i) <= Math.abs(sure[k].i - i)) k++;
    shift.set(l, smooth[k]);
  });
  let last = smooth[0], prev = 0;
  const fixed = lines.map(l => {
    if (shift.has(l)) last = shift.get(l);
    prev = Math.max(prev, l.time + last);
    return { time: Math.round(prev * 100) / 100, text: l.text };
  });
  return { lines: fixed, shift: median(smooth), off, match: sure.length / long };
}
/* เนื้อร้องที่ไม่มีเวลามาเลย: บรรทัดที่เจอในซับใช้เวลาของซับ ที่เหลือแบ่งเวลาเท่าๆ กันระหว่างบรรทัดที่เจอ */
function placeLines(sung, sure) {
  return sung.map((l, i) => {
    const a = sure.findLast(s => s.i <= i), b = sure.find(s => s.i >= i);
    const at = !a ? b.at - (b.i - i) * 3 : !b ? a.at + (i - a.i) * 3 : a === b ? a.at : a.at + (b.at - a.at) * (i - a.i) / (b.i - a.i);
    return { time: Math.round(Math.max(0, at) * 100) / 100, text: l.text };
  });
}
/* sheets: [[{ time, text }]], tracks: ซับแต่ละแบบเรียงจากที่น่าเชื่อที่สุด -> { index, lines, ... } หรือ null ถ้าข้อความไม่ตรงกันพอ */
function syncToCaptions(sheets, tracks) {
  for (const caps of tracks) {
    const sub = spread(caps);
    let best = null;
    sheets.forEach((lines, index) => {
      const r = syncOne(lines, sub);
      if (r && (!best || r.match > best.match + 0.02)) best = { ...r, index };
    });
    if (best) return best;
  }
  return null;
}
module.exports = { parseCaptions, syncToCaptions };
