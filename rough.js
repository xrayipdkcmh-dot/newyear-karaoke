// เนื้อร้องที่ไม่มีเวลากำกับ: กะเวลาให้เนื้อเลื่อนเอง ไม่ตรงจังหวะเป๊ะ แต่อ่านตามได้
// ถ้า AI ฟังเสียงร้องของคลิปจบแล้ว ใช้ช่วงที่มีคนร้องจริง (ข้ามช่วงดนตรี) ถ้ายัง ให้แบ่งเวลาทั้งเพลงตามความยาวแต่ละบรรทัด
const { HZ } = require('./sync');
const sung = text => text.replace(/[^\p{L}\p{N}]+/gu, '').length;

/* ช่วงที่มีคนร้อง: env (ความดังเสียงร้อง) -> [[เริ่ม, จบ]] เป็นวินาที ช่วงเงียบสั้นๆ ระหว่างวรรคนับรวม */
function singing(env) {
  const db = env.map(x => 20 * Math.log10((x || 0) + 1)), top = [...db].sort((a, b) => b - a)[Math.floor(db.length * 0.05)] || 0;
  const parts = [];
  for (let i = 0; i < db.length; i += HZ / 5) {                       // ดูทีละ 0.2 วิ
    const w = db.slice(i, i + HZ / 5), on = w.reduce((a, b) => a + b, 0) / w.length > top - 17, t = i / HZ, last = parts.at(-1);
    if (!on) continue;
    if (last && t - last[1] < 1.5) last[1] = t + 0.2; else parts.push([t, t + 0.2]);
  }
  return parts.filter(([a, b]) => b - a >= 1);
}
/* lines: [{ text }] -> [{ time, text }] */
function roughTimes(lines, seconds, env) {
  const text = lines.map(l => l.text).filter(t => t && sung(t) > 0);
  if (text.length < 4 || !(seconds > 30)) return null;
  let parts = env && env.length && !env.includes(null) ? singing(env) : [];
  if (parts.reduce((a, [x, y]) => a + y - x, 0) < seconds * 0.2) parts = [[Math.min(20, seconds * 0.08), seconds * 0.93]];
  const total = parts.reduce((a, [x, y]) => a + y - x, 0), weight = text.map(t => sung(t) + 4), all = weight.reduce((a, b) => a + b, 0);
  let done = 0;
  return text.map((t, i) => {
    let left = done / all * total;
    done += weight[i];
    for (const [a, b] of parts) { if (left < b - a) return { time: Math.round((a + left) * 100) / 100, text: t }; left -= b - a; }
    return { time: parts.at(-1)[1], text: t };
  });
}
module.exports = { roughTimes };
