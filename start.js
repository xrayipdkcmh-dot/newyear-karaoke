// เปิดแอป: ดึงโค้ดล่าสุดจาก GitHub (ถ้ามี) -> ติดตั้งส่วนประกอบ (ถ้าจำเป็น) -> รัน server.js
// ไม่มีเน็ตหรือ GitHub ล่ม ก็เปิดด้วยเวอร์ชันที่มีอยู่ในเครื่อง   ปิดการอัปเดต: ตั้ง NO_UPDATE=1
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const REPO = 'xrayipdkcmh-dot/newyear-karaoke';
const BRANCH = 'main';
const ROOT = __dirname;
const VERSION_FILE = path.join(ROOT, '.version.json');   // { commit, files: { path: sha } } ของรอบอัปเดตล่าสุด
const INSTALLED = path.join(ROOT, 'node_modules', '.installed');

const blobSha = buf => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const localSha = p => { try { return blobSha(fs.readFileSync(p)); } catch { return null; } };
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
async function get(url, ms, headers = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'newyear-karaoke', ...headers } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}

async function update() {
  if (process.env.NO_UPDATE === '1' || fs.existsSync(path.join(ROOT, '.git'))) return;
  console.log('กำลังตรวจหาเวอร์ชันใหม่...');
  const old = readJson(VERSION_FILE) || { files: {} };
  const commit = (await (await get(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, 6000, { Accept: 'application/vnd.github.sha' })).text()).trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('ข้อมูลเวอร์ชันไม่ถูกต้อง');
  if (commit === old.commit) return console.log('เป็นเวอร์ชันล่าสุดแล้ว');

  const tree = (await (await get(`https://api.github.com/repos/${REPO}/git/trees/${commit}?recursive=1`, 10000)).json()).tree.filter(f => f.type === 'blob');
  const changed = tree.filter(f => localSha(path.join(ROOT, f.path)) !== f.sha);
  // โหลดให้ครบและตรวจว่าไฟล์สมบูรณ์ก่อน แล้วค่อยเขียนทับ จะได้ไม่เหลือโค้ดครึ่งเก่าครึ่งใหม่
  const files = await Promise.all(changed.map(async f => {
    const dest = path.resolve(ROOT, f.path);
    if (!dest.startsWith(ROOT + path.sep)) throw new Error('ที่อยู่ไฟล์ไม่ถูกต้อง ' + f.path);
    const url = `https://raw.githubusercontent.com/${REPO}/${commit}/${f.path.split('/').map(encodeURIComponent).join('/')}`;
    const buf = Buffer.from(await (await get(url, 30000)).arrayBuffer());
    if (blobSha(buf) !== f.sha) throw new Error('ไฟล์โหลดมาไม่สมบูรณ์ ' + f.path);
    return { ...f, dest, buf };
  }));
  for (const f of files) {
    const now = localSha(f.dest);
    if (now && old.commit && now !== old.files[f.path]) {   // ไฟล์ที่แก้เองในเครื่อง เก็บสำรองไว้ก่อนเขียนทับ
      const bak = path.join(ROOT, 'backup', f.path + '.' + Date.now());
      fs.mkdirSync(path.dirname(bak), { recursive: true });
      fs.copyFileSync(f.dest, bak);
      console.log('  สำรองไฟล์ที่แก้เองไว้ที่', path.relative(ROOT, bak));
    }
    fs.mkdirSync(path.dirname(f.dest), { recursive: true });
    fs.writeFileSync(f.dest, f.buf);
  }
  fs.writeFileSync(VERSION_FILE, JSON.stringify({ commit, files: Object.fromEntries(tree.map(f => [f.path, f.sha])) }));
  console.log(files.length ? `อัปเดตเป็นเวอร์ชันล่าสุดแล้ว (${files.length} ไฟล์)` : 'เป็นเวอร์ชันล่าสุดแล้ว');
}

function install() {
  const want = localSha(path.join(ROOT, 'package-lock.json'));
  try { if (fs.readFileSync(INSTALLED, 'utf8') === want) return true; } catch {}
  console.log('กำลังติดตั้งส่วนประกอบ รอสักครู่...');
  const r = spawnSync('npm install --omit=dev --no-audit --no-fund', { cwd: ROOT, stdio: 'inherit', shell: true });
  if (r.status !== 0) return false;
  fs.writeFileSync(INSTALLED, localSha(path.join(ROOT, 'package-lock.json')));
  return true;
}

(async () => {
  if (Number(process.versions.node.split('.')[0]) < 20) {
    console.error(`\n⚠️ Node.js ${process.versions.node} เก่าเกินไป กรุณาติดตั้งเวอร์ชัน LTS ล่าสุดจาก https://nodejs.org\n`);
    process.exit(1);
  }
  try { await update(); }
  catch (e) { console.log(`ตรวจหาเวอร์ชันใหม่ไม่ได้ (${e.message}) ใช้เวอร์ชันในเครื่องไปก่อน`); }
  if (!install() && !fs.existsSync(path.join(ROOT, 'node_modules', 'socket.io'))) {
    console.error('\n⚠️ ติดตั้งไม่สำเร็จ เช็คอินเทอร์เน็ตแล้วเปิดใหม่อีกครั้ง\n');
    process.exit(1);
  }
  spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, stdio: 'inherit' }).on('exit', code => process.exit(code ?? 0));
})();
