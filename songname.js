// อ่านชื่อคลิป YouTube ให้ได้ชื่อเพลงกับชื่อศิลปิน แล้วตรวจว่าเนื้อร้องที่เจอเป็นของเพลงนี้จริง
const plain = s => String(s || '').normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\u0e4d([\u0e48-\u0e4b]?)\u0e32/g, '$1\u0e33');   // NFKC แยกสระอำ ต้องรวมกลับ และ ตัดอักขระที่มองไม่เห็น บางช่องแทรกไว้ในชื่อคลิป
const norm = s => plain(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const BRACKETS = /\[[^\]]*\]|(?<![\u0e00-\u0e7f])\([^)]*\)|\([^)]*\)(?![\u0e00-\u0e7f])|【[^】]*】|「[^」]*」|『[^』]*』|《[^》]*》/g;
const NOISE = /(?<![a-z])(official|music\s*video|mv|m\/v|lyrics?(\s*video)?|audio|karaoke|visuali[sz]er|multi\s*sub|hd|4k|instrumental|remaster(ed)?|ver|version|video)(?![a-z])\.?|คาราโอเกะ|ซาวด์|คอร์ด|เนื้อเพลง|เนื้อร้อง|เอ็มวี/gi;
const FEAT = /(?<![a-z])(feat|ft|featuring|prod|original by|cover(ed)?\s*by|cover)(?![a-z])\.?.*$/i;

function cleanTitle(t) {
  return plain(t).replace(BRACKETS, ' ').replace(NOISE, ' ').replace(/(?<![a-z])(feat|ft)(?![a-z])\.?/gi, ' ')
    .replace(/[|｜•·~"“”]/g, ' ').replace(/\s+/g, ' ').trim();
}
/* ตัดชื่อคลิปเป็นท่อนตาม | / : - @ และช่องว่างยาวๆ เช่น "สามโทน : เจ้าภาพจงเจริญ อัลบั้ม : สวัสดีเพลงฮิต"
   : / - ที่ติดกับตัวอังกฤษทั้งสองข้างเป็นส่วนหนึ่งของชื่อ (GAVIN:D, AC/DC) */
const TH = '[\\u0e00-\\u0e7f]';
const CUT = new RegExp(`[|｜•·~"“”]|\\s[:/–—-]+|[:/–—-]+\\s|(?<=${TH})[:/–—-]|[:/–—-](?=${TH})|\\s{2,}`);
function segments(title) {
  const t = plain(title).replace(/[#][^\s#]+/g, ' ').replace(NOISE, '  ').replace(/@(?=\S)/g, ' | ').replace(BRACKETS, '  ');
  const out = [];
  for (const raw of t.split(CUT)) {
    const s = raw.replace(FEAT, '').replace(/\s*(อัลบั้ม|ศิลปิน|ost\.?)\s*/gi, ' ').replace(/^\s*เพลง(?=\s)/, '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}.)!?]+$/gu, '').replace(/\s+/g, ' ');
    if (norm(s).length > 1 && !out.some(x => norm(x) === norm(s))) out.push(s);
  }
  return out;
}
/* ชื่อที่มีไทยกับอังกฤษปนกัน แยกเป็นช่วงภาษา เช่น "โปรดส่งใครมารักฉันที Instinct" */
function scriptRuns(s) {
  const runs = s.split(/\s+(?=[\u0e00-\u0e7f])(?<=[a-z0-9]\s+)|(?<=[\u0e00-\u0e7f])\s+(?=[a-z])/i).filter(x => norm(x).length > 2);
  return runs.length > 1 ? runs : [];
}
/* คำค้นเรียงจากที่น่าจะเจอที่สุด: first ค้นเสมอ, more ค้นเพิ่มเมื่อยังไม่ได้เนื้อที่แน่ใจ */
function lyricQueries(title, author) {
  const seg = segments(title).slice(0, 4), first = [], more = [];
  if (seg.length > 1) first.push(`${seg[0]} ${seg[1]}`);
  first.push(...seg.slice(0, 2));
  more.push(...seg.slice(2), cleanTitle(title));
  if (seg.length > 2) more.push(`${seg[0]} ${seg[2]}`);
  const who = plain(author).replace(/official|vevo|channel|- topic|records?|music/gi, ' ').replace(/\s+/g, ' ').trim();
  if (seg.length && who) more.push(`${seg[0]} ${who}`);
  more.push(...seg.slice(0, 2).flatMap(scriptRuns));
  for (const m of plain(title).matchAll(/[([【「『]([^)\]】」』]+)[)\]】」』]/g)) {     // ในวงเล็บ: เจ้าของเพลงเดิม หรือชื่อเพลงภาษาอังกฤษ
    const by = m[1].match(/original by\s+(.+)/i);
    if (by && seg.length) more.unshift(`${seg[0]} ${by[1]}`); else more.push(cleanTitle(m[1]));
  }
  const seen = new Set(), fresh = q => norm(q).length > 1 && !seen.has(norm(q)) && seen.add(norm(q));
  return { first: first.filter(fresh), more: more.filter(fresh).slice(0, 5) };
}
/* ชื่อเพลงที่เจอต้องอยู่ในชื่อคลิปจริง  2 = ตรงทั้งท่อน, 1 = เป็นส่วนหนึ่งของชื่อคลิป, 0 = คนละเพลง */
function sameSong(trackName, title, artistName) {
  const whole = norm(cleanTitle(trackName)), who = norm(artistName);
  let clip = norm(title);
  // ชื่อเพลงที่ซ้ำกับชื่อศิลปิน (เช่นเพลง "INK" ของ Ink Waruntorn) ต้องมีอยู่นอกชื่อศิลปินด้วย ไม่งั้นตรงกับทุกเพลงของเขา
  if (who && [norm(trackName), whole].some(n => n && who.includes(n))) clip = clip.replace(who, ' ');
  const names = [trackName, cleanTitle(trackName), ...segments(trackName), ...[...plain(trackName).matchAll(/\(([^)]+)\)/g)].map(m => m[1])].map(norm)
    .filter(n => n.length > 1 && n !== who);
  if (!names.some(n => clip.includes(n))) return 0;
  const parts = segments(title).flatMap(x => [x, ...scriptRuns(x)]).map(norm);
  return names.some(n => parts.includes(n)) ? 2 : 1;
}

// ---------- ศิลปิน ----------
/* โครงพยัญชนะ ใช้เทียบชื่อไทยกับชื่ออังกฤษของคนเดียวกัน เช่น บอดี้สแลม กับ Bodyslam */
const SOUND = { 'กขฃคฅฆ': 'k', 'งนณ': 'n', 'จฉชฌ': 'c', 'ซศษส': 's', 'ดฎตฏถฐทฑธฒ': 't', 'บปผพภ': 'p', 'ฝฟ': 'f', 'ม': 'm', 'รลฬ': 'l' };
const soundOf = new Map(Object.entries(SOUND).flatMap(([k, v]) => [...k].map(c => [c, v])));
function skeleton(name) {
  const t = plain(name).toLowerCase(), th = /[\u0e00-\u0e7f]/.test(t);
  const s = th ? [...t].map(c => soundOf.get(c) || '').join('')
    : t.replace(/tch|ch|sh|j/g, 'C').replace(/ph|b|p/g, 'p').replace(/th|d|t/g, 't').replace(/kh|[cgkq]/g, 'k').replace(/n[kg](?=[^aeiou]|$)|n/g, 'n')
      .replace(/[szx]/g, 's').replace(/[fv]/g, 'f').replace(/[rl]/g, 'l').replace(/[^Cptknsflm]/g, '').toLowerCase();
  return s.replace(/(.)\1+/g, '$1');
}
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1]));
    prev = cur;
  }
  return prev[b.length];
}
const isThai = s => /[\u0e00-\u0e7f]/.test(s);
const people = s => plain(s).replace(/\([^)]*version\)/gi, '').split(/[,&/•;+()[\]|×]|\s[x×]\s|(?<![a-z])(?:feat|ft|featuring|with|and|vs)(?![a-z])\.?|(?:^|\s)และ\s*/i).map(x => x.replace(/^\s*(วง|ศิลปิน)\s*/, '').trim()).filter(x => norm(x).length > 1);
function samePerson(a, b) {
  const x = norm(a), y = norm(b);
  if (x === y) return true;
  const short = x.length < y.length ? x : y, long = short === x ? y : x;
  // ชื่อย่อหรือชื่อต้น (BUS กับ BUS because of you i shine, ดิด กับ ดิด คิตตี้) ต้องจบที่ท้ายคำ
  const longWords = plain(short === x ? b : a).split(/\s+/);
  if (short.length >= 3 && longWords.some((_, i) => norm(longWords.slice(0, i + 1).join('')) === short)) return true;
  if (short.length >= 5 && distance(x, y) <= Math.max(1, Math.floor(long.length * 0.2))) return true;      // สะกดต่างกันนิดหน่อย
  if (isThai(a) !== isThai(b)) { const k = skeleton(a), m = skeleton(b); return k.length >= 3 && (k === m || (Math.max(k.length, m.length) >= 5 && distance(k, m) <= 1)); }
  return false;
}
/* ศิลปินของเนื้อร้องอยู่ในชื่อคลิปหรือชื่อช่องหรือไม่ */
function sameArtist(artistName, title, author, trackName) {
  const text = plain(`${title} | ${author || ''}`), flat = norm(text), words = new Set(text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u));
  // มีทั้งชื่อไทยและชื่ออังกฤษของเพลงตรงกัน เช่น "เลือดกรุ๊ปบี (B Blood Type)" แน่ใจได้แม้ชื่อคลิปไม่บอกศิลปิน
  const both = [cleanTitle(trackName), ...[...plain(trackName).matchAll(/\(([^)]+)\)/g)].map(m => m[1])].filter(x => norm(x).length > 4 && norm(title).includes(norm(x)));
  if (both.some(isThai) && both.some(x => !isThai(x))) return true;
  const tracks = new Set([cleanTitle(trackName), ...segments(trackName)].map(norm)), inClip = [...segments(title), ...[...text.matchAll(/[([【「『]([^)\]】」』]+)[)\]】」』]/g)].map(m => m[1].replace(/^.*\bby\b/i, '')),
    ...[...text.matchAll(/(?<![a-z])(?:feat|ft|featuring|by)(?![a-z])\.?([^()[\]|]+)/gi)].map(m => m[1]), plain(author).replace(/official|vevo|channel|- topic/gi, '')]
    .flatMap(people).filter(p => !tracks.has(norm(p)));
  return people(artistName).some(p => {
    const n = norm(p);
    return (n.length >= 4 ? flat.includes(n) : words.has(n)) || inClip.some(c => samePerson(p, c));
  });
}
/* เนื้อสองชุดเป็นเพลงเดียวกันหรือไม่ (บรรทัดส่วนใหญ่เหมือนกัน) */
function sameWords(a, b) {
  const set = l => new Set(l.map(x => norm(x.text)).filter(t => t.length > 5)), x = set(a), y = set(b), small = Math.min(x.size, y.size);
  return small >= 5 && [...x].filter(t => y.has(t)).length >= small * 0.6;
}
module.exports = { norm, cleanTitle, segments, lyricQueries, sameSong, sameArtist, sameWords };
