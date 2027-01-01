// เลือกเฉพาะคลิปที่เหมาะกับการร้อง: MV, คลิปเนื้อเพลง, คาราโอเกะ (ดูจากชื่อคลิปและชื่อช่อง เพราะ YouTube ไม่บอกประเภทคลิป)
const MIN_SECONDS = 60, MAX_SECONDS = 600;          // สั้นกว่านี้มักเป็นตัวอย่างหรือ Shorts ยาวกว่านี้มักเป็นรวมเพลง

const LIVE = new RegExp([
  'แสดงสด', 'บันทึกการแสดง', 'เล่นสด', 'ร้องสด', 'สดๆ', 'ไลฟ์', 'คอนเสิร์?ต', '\\bconcert\\b', 'world tour', '\\btour\\s*(19|20)\\d\\d',
  '\\blive\\s*(at|in|from|on|@|session|version|ver|performance|stage|concert|show|band|house|studio|music|cover|record|tour|สด)',
  '[\\[({<|«「『【《〈][^\\])}>|»」』】》〉]*\\blive\\s*(\\d+\\s*)?[\\])}>|»」』】》〉]', '[\\[({「『【《〈]\\s*live\\b', '[-–|@]\\s*live\\s*$', '\\bstudio live\\b', '(mitr|มิตร|why|โคตร)\\s*live',
].join('|'), 'i');
const OTHER = new RegExp([
  'รวม\\s*(เพลง|เพง)', 'เพลย์ลิส', 'playlist', 'long\\s*play', 'non-?\\s*stop', 'medley', '^\\s*อัลบั้ม', 'full album', 'ต่อเนื่อง', 'ฟังยาวๆ',
  'teaser', 'trailer', 'ตัวอย่าง', 'เบื้องหลัง', '\\bbehind\\b', 'making of', 'highlight', 'ไฮไลท์', 'reaction', 'รีแอค', 'interview', 'สัมภาษณ์', '\\bep\\.?\\s*\\d',
  'dance practice', 'dance ver', 'choreography', 'fancam', 'สอนเต้น', 'สอนร้อง', 'สอนกีตาร์', 'tutorial',
  'the wall song', 'ร้องข้ามกำแพง', 'i can see your voice', 'นักร้องซ่อนแอบ', 'the mask', 'the voice', 'music core', 'inkigayo', '인기가요', 'm countdown', 'show champion', 'music bank', 'comeback stage',
].join('|'), 'i');
// "(พ.ศ.2544)" และ MULTI SUB คือ MV เก่าที่ช่องรวม MV ยุคก่อนลงไว้
const GOOD = /(?<![a-z])(mv|m\/v|music\s*video|official|lyrics?|karaoke|visuali[sz]er|audio|multi\s*sub)(?![a-z])|\(พ\.ศ\.\s*25\d\d\)|เนื้อเพลง|เนื้อร้อง|คาราโอเกะ|เอ็มวี|มิวสิ[กค]\s*วิดีโอ/i;

const flat = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
/* 'live' | 'other' = ไม่แสดง, 'good' = MV/เนื้อเพลง/คาราโอเกะ, 'plain' = ชื่อคลิปไม่บอกประเภท */
function clipKind(title, author, q = '') {
  const t = String(title || '').normalize('NFKC'), a = String(author || '');
  if (LIVE.test(t)) return 'live';
  if (OTHER.test(t)) return 'other';
  if (GOOD.test(t) || / - topic$/i.test(a)) return 'good';
  if (/(?<![a-z])cover|คัฟเวอร์|โคฟเวอร์/i.test(t) && !/cover|คัฟเวอร์|โคฟเวอร์/i.test(q)) return 'other';
  if (/\bofficial\b/i.test(a)) return 'good';
  const name = flat(a.replace(/official|channel|vevo/gi, ''));         // ช่องของศิลปินเอง
  return name.length > 2 && (flat(t).includes(name) || flat(q).includes(name)) ? 'good' : 'plain';
}
/* few = ได้น้อย ควรค้นเพิ่ม
   คลิปที่แสดงได้ เรียงตามที่ YouTube ให้มา คลิปที่บอกประเภทไม่ได้ใช้เฉพาะตอนที่เพลงนี้มีให้เลือกน้อย (เพลงเก่ามักเป็นแบบนี้) */
function pickClips(list, q) {
  const words = q.split(/\s+/).map(flat).filter(Boolean), match = v => { const t = flat(v.title + v.author); return words.every(w => t.includes(w)); };
  const seen = new Set(), ok = list.filter(v => v.videoId && rightLength(v.seconds) && !seen.has(v.videoId) && seen.add(v.videoId)).map(v => ({ v, kind: clipKind(v.title, v.author, q) }));
  const good = ok.filter(x => x.kind === 'good').map(x => x.v);
  const few = good.filter(match).length < 3;
  return { clips: few ? [...good.filter(match), ...ok.filter(x => x.kind === 'plain' && match(x.v)).map(x => x.v), ...good.filter(v => !match(v))] : good, few: few || good.length < 4 };
}
const rightLength = s => s >= MIN_SECONDS && s <= MAX_SECONDS;
module.exports = { clipKind, pickClips, rightLength, MAX_SECONDS };
