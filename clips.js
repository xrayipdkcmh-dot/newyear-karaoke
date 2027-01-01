// เลือกเฉพาะคลิปที่เหมาะกับการร้อง: MV, คลิปเนื้อเพลง, คาราโอเกะ (ดูจากชื่อคลิปและชื่อช่อง เพราะ YouTube ไม่บอกประเภทคลิป)
const MIN_SECONDS = 60, MAX_SECONDS = 600;          // สั้นกว่านี้มักเป็นตัวอย่างหรือ Shorts ยาวกว่านี้มักเป็นรวมเพลง

const LIVE = new RegExp([
  'แสดงสด', 'บันทึกการแสดง', 'เล่นสด', 'ร้องสด', 'สดๆ', 'ไลฟ์', 'คอนเสิร์?ต', '\\bconcert\\b', 'world tour', '\\btour\\s*(19|20)\\d\\d',
  '\\blive\\s*(at|in|from|on|@|session|version|ver|performance|stage|concert|show|band|house|studio|music|cover|record|tour|สด)',
  '[\\[({<|«「『【《〈][^\\])}>|»」』】》〉]*\\blive\\s*(\\d+\\s*)?[\\])}>|»」』】》〉]', '[\\[({「『【《〈]\\s*live\\b', '[-–|@\\])]\\s*live\\s*$', 'นั่งเล่น\\s*studio', '\\bstudio live\\b', '(mitr|มิตร|why|โคตร)\\s*live',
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
/* คะแนนความน่าเชื่อถือของคลิป: MV ทางการกับคลิปเนื้อเพลงมาก่อน เพราะเป็นเพลงต้นฉบับ มักหาเนื้อร้องเจอและเวลาตรงกว่า
   ใครก็เขียนว่า Official หรือ Lyrics ได้ จึงดูช่องหรือยอดวิวประกอบ */
const MV = /(?<![a-z])(mv|m\/v|music\s*video|official\s*(hd\s*|4k\s*|remastered\s*)*video|visuali[sz]er)(?![a-z])|เอ็มวี|มิวสิ[กค]\s*วิดีโอ/i;
const LYRIC = /(?<![a-z])lyrics?(?![a-z])|เนื้อเพลง|เนื้อร้อง/i;
/* คลิปที่มีเนื้อร้องบนภาพอยู่แล้ว ดูจากชื่อคลิป (#เนื้อเพลง เป็นแค่แท็ก ไม่นับ) ไม่แน่ใจถือว่าไม่มี */
const hasLyrics = title => { const t = String(title || '').normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/#\S+/g, ' ').replace(/_/g, ' '); return (LYRIC.test(t) || /karaoke|คาราโอเกะ/i.test(t)) && !/no lyrics|ไม่มีเนื้อ/i.test(t); };
const KARAOKE = /karaoke|คาราโอเกะ|instrumental|backing track/i;
const REMADE = /(?<![a-z])(cover|remix|parody)(ed)?(?![a-z])|คัฟเวอร์|โคฟเวอร์|รีมิกซ์|แปลงเพลง/i;
function clipRank(v, q, karaoke) {
  const t = String(v.title || '').normalize('NFKC'), a = String(v.author || '');
  if (KARAOKE.test(t)) return karaoke ? 9 : 0;
  if (REMADE.test(t) && !REMADE.test(q)) return 1;
  const name = flat(a.replace(/official|channel|vevo/gi, ''));
  const trusted = v.views >= 1e6 || /official|records?\b|vevo| - topic$/i.test(a) || (name.length > 2 && (flat(q).includes(name) || (v.views >= 1e5 && flat(t).includes(name))));
  if (MV.test(t) || LYRIC.test(t)) return trusted ? 5 : LYRIC.test(t) ? 4 : /official/i.test(t) ? 3 : 2;
  return /official/i.test(t) ? (trusted ? 4 : 3) : 2;             // Official Audio / อื่นๆ
}
/* คลิปที่แสดงได้ เพลงที่ตรงกับคำค้นมาก่อน แล้วเรียงตาม clipRank ถ้าเท่ากันใช้ลำดับของ YouTube   few = ยังได้ไม่ดีพอ ควรค้นเพิ่ม
   คลิปที่บอกประเภทไม่ได้ใช้เฉพาะตอนที่เพลงนี้มีให้เลือกน้อย (เพลงเก่ามักเป็นแบบนี้) */
function pickClips(list, q, karaoke) {
  const words = q.split(/\s+/).map(flat).filter(Boolean), match = v => { const t = flat(v.title + v.author); return words.every(w => t.includes(w)); };
  const seen = new Set(), ok = list.filter(v => v.videoId && rightLength(v.seconds) && !seen.has(v.videoId) && seen.add(v.videoId)).map(v => ({ v, kind: clipKind(v.title, v.author, q), match: match(v) }));
  const good = ok.filter(x => x.kind === 'good'), hits = good.filter(x => x.match).length, few = hits < 3;
  const top = new Set(list.slice(0, 3));              // ชื่อไม่ตรงทุกคำ (เช่น โลโซ กับ LOSO) แต่ YouTube ให้มาอันดับต้นๆ ถือว่าตรง
  const first = [], rest = [];
  for (const x of ok) if (x.kind === 'good' || (x.kind === 'plain' && few && x.match)) (x.match || top.has(x.v) ? first : rest).push(x.v);
  if (!first.length) first.push(...rest.splice(0, 10));                            // พิมพ์ผิดหรือค้นแบบกว้างๆ
  const rank = new Map(first.map(v => [v, clipRank(v, q, karaoke)]));
  first.sort((x, y) => rank.get(y) - rank.get(x));
  return { clips: [...first, ...rest], few: few || good.length < 4 || (!karaoke && !first.some(v => rank.get(v) >= 4)) };
}
const rightLength = s => s >= MIN_SECONDS && s <= MAX_SECONDS;
module.exports = { clipKind, pickClips, hasLyrics, rightLength, MAX_SECONDS };
