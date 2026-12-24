// จับเวลาคำร้อง (LRC) ให้ตรงกับเสียงร้องจริงในคลิป
// เวลาใน LRC มักมาจากเพลงคนละเวอร์ชันกับคลิป (มีช่วงนำ ช่วงพัก หรือคนพิมพ์กดช้า) จึงไม่ตรงกันเป็นวินาที
// วิธี: ให้ต้นบรรทัดไปตรงกับจุดที่นักร้องเริ่มออกเสียง โดยบรรทัดติดกันควรเลื่อนใกล้เคียงกัน (Viterbi)
const HZ = 50;             // จำนวนค่าต่อวินาทีของ env จาก separate.js
const GRID = 2;            // ลองเลื่อนทีละ 2 ค่า (0.04 วิ)
const RANGE = 45;          // เลื่อนได้ไม่เกินกี่วินาที
const LEAD = 0.15;         // ขึ้นคำร้องก่อนออกเสียงนิดหน่อย ให้คนร้องอ่านทัน
const DRIFT = 5;           // บรรทัดติดกันเลื่อนต่างกันได้ปกติไม่เกิน 5 ช่อง (0.2 วิ)
const DRIFT_COST = 0.04;   // ค่าปรับต่อช่องที่ต่าง
const JUMP_COST = 3.5;     // ค่าปรับเมื่อข้ามช่วงที่คลิปแทรกเพิ่มหรือตัดออก
const FAR_COST = 0.004;    // ค่าปรับต่อวินาทีที่เลื่อนไกล (ท่อนเพลงซ้ำกันเป็นจังหวะ จึงเลือกตำแหน่งที่ใกล้ก่อน)
const CLEAR = 0.2;         // คะแนนต่ำกว่านี้แปลว่าแทบไม่มีเสียงนักร้องให้จับเวลา (เช่นคลิปคาราโอเกะ)
const SURE = 0.04;         // ต้องเข้ากันได้ดีกว่าเวลาสุ่มๆ อย่างน้อยเท่านี้ จึงจะเชื่อ

/* คะแนนของการมีต้นบรรทัดอยู่ที่จุดนี้: สูง = เพิ่งเริ่มออกเสียง, ติดลบ = เงียบอยู่ */
function onsets(env) {
  const n = env.length, db = env.map(x => 20 * Math.log10((x || 0) + 1));
  const top = db.filter((_, i) => env[i] !== null).sort((a, b) => b - a)[Math.floor(n * 0.05)] || 0;
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + Math.max(0, Math.min(1, (db[i] - top + 28) / 22));
  const mean = (a, b) => { a = Math.max(0, a); b = Math.min(n, b); return b > a ? (sum[b] - sum[a]) / (b - a) : 0; };
  return Float32Array.from({ length: n }, (_, i) => env[i] === null ? 0   // ยังไม่ได้วิเคราะห์ช่วงนี้
    : Math.max(0, mean(i, i + 15) - mean(i - 15, i)) + 0.35 * (mean(i, i + 50) - 0.8));
}
/* times: เวลาต้นบรรทัด (วินาที) -> { score, shifts } */
function fit(times, O) {
  const W = RANGE * HZ / GRID, D = 2 * W + 1, n = O.length;
  const at = (t, d) => { const k = Math.round(t * HZ) + (d - W) * GRID; return (k < 0 || k >= n ? -0.3 : O[k]) - Math.abs(d - W) * GRID / HZ * FAR_COST; };
  const from = [];
  let prev = Float64Array.from({ length: D }, (_, d) => at(times[0], d));
  for (let i = 1; i < times.length; i++) {
    const cur = new Float64Array(D), f = new Int32Array(D);
    let b = 0;
    for (let d = 1; d < D; d++) if (prev[d] > prev[b]) b = d;
    for (let d = 0; d < D; d++) {
      let best = prev[b] - JUMP_COST, p = b;
      for (let q = Math.max(0, d - DRIFT); q <= Math.min(D - 1, d + DRIFT); q++) {
        const v = prev[q] - Math.abs(q - d) * DRIFT_COST;
        if (v > best) { best = v; p = q; }
      }
      cur[d] = best + at(times[i], d); f[d] = p;
    }
    from.push(f); prev = cur;
  }
  let d = 0;
  for (let k = 1; k < D; k++) if (prev[k] > prev[d]) d = k;
  const score = prev[d] / times.length, shifts = Array(times.length);
  for (let i = times.length - 1; i >= 0; i--) { shifts[i] = (d - W) * GRID / HZ; if (i) d = from[i - 1][d]; }
  return { score, shifts };
}
/* sheets: คำร้องที่เป็นไปได้หลายชุด [[{ time, text }]], env: ความดังเสียงร้อง (null = ยังไม่รู้)
   คืนชุดที่เข้ากับเสียงร้องที่สุดพร้อมเวลาที่แก้แล้ว หรือ null ถ้าไม่มั่นใจ */
function align(sheets, env) {
  const O = onsets(env);
  const known = t => env[Math.max(0, Math.round(t * HZ))] != null;
  let best = null;
  sheets.forEach((lines, index) => {
    // ระหว่างที่วิเคราะห์ยังไม่ครบ ใช้เฉพาะบรรทัดในช่วงที่รู้แล้ว
    const sung = lines.filter(l => l.text && l.time !== null && known(l.time));
    if (sung.length < 10) return;
    const times = sung.map(l => l.time), r = fit(times, O);
    if (!best || r.score > best.score) best = { ...r, index, lines, sung, times };
  });
  if (!best) return null;
  // เทียบกับเวลาหลอก (กลับหลัง ยืด หด) ถ้าของจริงไม่ได้เข้ากันดีกว่าชัดเจน แปลว่าเดา
  const { times } = best, end = times[0] + times.at(-1);
  const fake = Math.max(...[times.map(t => end - t).reverse(), times.map(t => t * 1.08), times.map(t => t * 0.93)].map(x => fit(x, O).score));
  const partial = env.includes(null);
  if (best.score < CLEAR || best.score < fake + SURE * (partial ? 1.5 : 1)) return null;
  const shift = new Map(best.sung.map((l, i) => [l, best.shifts[i]]));
  let last = best.shifts[0], prev = 0;
  const lines = best.lines.map(l => {
    if (shift.has(l)) last = shift.get(l);
    prev = Math.max(prev, l.time + last - LEAD);
    return { time: Math.round(prev * 100) / 100, text: l.text };
  });
  return { index: best.index, lines, score: best.score, fake, shift: [...best.shifts].sort((a, b) => a - b)[best.shifts.length >> 1], shifts: best.shifts };
}
module.exports = { align, HZ };
