// ซ่อมข้อความไทยที่ต้นทางเก็บมาเพี้ยน เช่น "โ อ ้ ห ่ า ง" หรือสระแอที่พิมพ์เป็นสระเอสองตัว
const LETTER = /^[\u0e01-\u0e3a\u0e40-\u0e45\u0e47-\u0e4e]$/;          // อักษร สระ วรรณยุกต์ตัวเดียว (ไม่นับ ๆ และตัวเลข)
const THAI = /[\u0e01-\u0e4e]/;

function tidy(text) {
  return text.replace(/เเ/g, 'แ').replace(/\u0e4d([\u0e48-\u0e4b]?)\u0e32/g, '$1\u0e33');   // เ+เ = แ, นิคหิต+า = ำ
}
/* ทุกตัวอักษรถูกคั่นด้วยช่องว่าง: คำไทยส่วนใหญ่ในบรรทัดเหลือตัวเดียวโดดๆ */
function isSpaced(text) {
  const words = text.split(/\s+/).filter(w => THAI.test(w)), single = words.filter(w => LETTER.test(w)).length;
  return single >= 4 && single >= words.length * 0.6;
}
function unspace(text) {
  // ช่องว่างหลายช่องติดกันคือวรรคจริง และช่องว่างข้างคำอังกฤษต้องเก็บไว้
  return text.split(/\s{2,}/).map(part => part.split(' ').reduce((out, w) =>
    out && THAI.test(w[0] || '') && THAI.test(out.at(-1)) ? out + w : out ? out + ' ' + w : w, '')).join(' ');
}
/* คำที่ถูกตัดครึ่งไว้คนละบรรทัด ("...ครั้งรั" / "กตัวเอง...") ย้ายไปอยู่บรรทัดหลังทั้งคำ */
const words = new Intl.Segmenter('th', { granularity: 'word' });
function rejoin(lines) {
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i];
    if (!THAI.test(a.text.at(-1) || '') || !THAI.test(b.text[0] || '')) continue;
    const w = words.segment(a.text + b.text).containing(a.text.length);
    if (w.index === 0 || w.index >= a.text.length) continue;
    b.text = a.text.slice(w.index) + b.text;
    a.text = a.text.slice(0, w.index).trim();
  }
}
/* lines: [{ time, text }] -> { lines, broken }  broken = ต้นทางเสีย คำในเนื้อมักผิดด้วย ถ้ามีเนื้อร้องจากที่อื่นให้ใช้ที่อื่นก่อน */
function fixThai(lines) {
  const broken = lines.some(l => isSpaced(l.text));
  const out = lines.map(l => ({ ...l, text: tidy(isSpaced(l.text) || (broken && /(^|\s)[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/.test(l.text)) ? unspace(l.text) : l.text) }));
  if (broken) rejoin(out);
  return { lines: out, broken };
}
module.exports = { fixThai, tidy };
