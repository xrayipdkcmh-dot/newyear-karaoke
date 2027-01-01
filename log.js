// บันทึกเหตุการณ์ไว้ตรวจย้อนหลัง: logs/ปี-เดือน-วัน.txt เก็บในเครื่องนี้เท่านั้น ไม่ส่งออกเน็ต
const fs = require('fs');
const path = require('path');

const MAX_FILE = 10e6, MAX_ALL = Number(process.env.LOG_MAX) || 50e6;   // เกินรวม 50 MB ลบไฟล์เก่าสุด
const two = n => String(n).padStart(2, '0');

function createLog(dir) {
  let file = null, size = 0;
  const day = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  function prune() {
    const all = fs.readdirSync(dir).filter(n => /^\d{4}-\d\d-\d\d(_\d+)?\.txt$/.test(n)).map(n => { const s = fs.statSync(path.join(dir, n)); return { n, size: s.size, t: s.mtimeMs }; }).sort((a, b) => a.t - b.t);
    let sum = all.reduce((s, f) => s + f.size, 0);
    for (const f of all) {
      if (sum <= MAX_ALL - MAX_FILE) break;           // เผื่อที่ให้ไฟล์ที่กำลังจะเขียน
      fs.unlinkSync(path.join(dir, f.n)); sum -= f.size;
    }
  }
  function open(d) {
    fs.mkdirSync(dir, { recursive: true });
    prune();
    for (let i = 1; ; i++) {
      file = path.join(dir, day(d) + (i > 1 ? '_' + i : '') + '.txt');
      try { size = fs.statSync(file).size; } catch { size = 0; }
      if (size < MAX_FILE) return;
    }
  }
  return function log(kind, text = '') {
    try {
      const d = new Date();
      if (!file || size >= MAX_FILE || !path.basename(file).startsWith(day(d))) open(d);
      const line = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}\t${kind}\t${String(text).replace(/\s+/g, ' ').slice(0, 400)}\r\n`;
      fs.appendFileSync(file, line);                  // เขียนทันที แอปล่มแล้วบรรทัดสุดท้ายยังอยู่
      size += Buffer.byteLength(line);
    } catch { file = null; }                          // ดิสก์เต็มหรือไฟล์ถูกล็อก งานต้องเดินต่อ
  };
}
module.exports = { createLog };
