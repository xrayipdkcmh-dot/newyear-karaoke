// ตัวแยกเสียงนักร้องด้วย AI (รันเป็นโปรเซสแยกจาก server.js จะได้ไม่ทำให้รีโมทค้าง)
// โมเดล UVR-MDX-NET ทำนาย "เสียงร้อง" แล้วลบออกจากเพลงเดิม เหลือเป็นดนตรี
// ระหว่างทางส่งความดังของเสียงร้องกลับไปด้วย ให้ server.js จับเวลาคำร้องให้ตรงกับที่นักร้องร้องจริง
// ทำทีละท่อน 5 วินาที เริ่มจากท่อนที่กำลังเล่น จึงเริ่มฟังได้โดยไม่ต้องรอทั้งเพลง
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const ort = require('onnxruntime-node');

const [, , MODEL, FFMPEG] = process.argv;
const RATE = 44100, N = 6144, HOP = 1024, FRAMES = 256, BINS = 2048, GAIN = 1.035;
const SEG = HOP * (FRAMES - 1);          // ความยาวที่โมเดลรับต่อครั้ง (5.9 วิ)
const STEP = RATE * 5;                   // ความยาวจริงของแต่ละท่อน
const FADE = 2205;                       // ท่อนที่ติดกันซ้อนกันข้างละ 50 ms แบบค่อยๆ เบา/ดัง กันเสียงสะดุดตรงรอยต่อ
const MARGIN = (SEG - STEP) / 2;         // บริบทหน้า-หลังที่ให้โมเดลฟังเพิ่ม แล้วตัดทิ้ง
const ENV = RATE / 50;                   // ความดังเสียงร้อง 50 ค่าต่อวินาที (ต้องตรงกับ sync.js)
const CHUNK = STEP + 2 * FADE;           // จำนวนตัวอย่างที่เขียนลงไฟล์ต่อท่อน (stereo int16)

try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}   // ให้วิดีโอลื่นมาก่อน

/* ---------- FFT ขนาด 6144 = 3 x 2048 ---------- */
const M = N / 3;
const rev = new Uint16Array(M);
for (let i = 0; i < M; i++) { let r = 0; for (let b = 1, x = i; b < M; b <<= 1, x >>= 1) r = (r << 1) | (x & 1); rev[i] = r; }
const cos = new Float64Array(N), sin = new Float64Array(N);
for (let i = 0; i < N; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); }
const sr = [0, 1, 2].map(() => new Float64Array(M)), si = [0, 1, 2].map(() => new Float64Array(M));
function fft(re, im) {
  for (let q = 0; q < 3; q++) {
    const a = sr[q], b = si[q];
    for (let i = 0; i < M; i++) { const j = rev[i] * 3 + q; a[i] = re[j]; b[i] = im[j]; }
    for (let half = 1; half < M; half <<= 1) {
      const st = N / (2 * half);
      for (let k = 0; k < half; k++) {
        const c = cos[k * st], s = sin[k * st];
        for (let i = k; i < M; i += 2 * half) {
          const j = i + half, x = a[j] * c - b[j] * s, y = a[j] * s + b[j] * c;
          a[j] = a[i] - x; b[j] = b[i] - y; a[i] += x; b[i] += y;
        }
      }
    }
  }
  const h = -Math.sqrt(3) / 2;
  for (let k = 0; k < M; k++) {
    const c1 = cos[k], s1 = sin[k], c2 = cos[2 * k], s2 = sin[2 * k];
    const r0 = sr[0][k], i0 = si[0][k];
    const r1 = sr[1][k] * c1 - si[1][k] * s1, i1 = sr[1][k] * s1 + si[1][k] * c1;
    const r2 = sr[2][k] * c2 - si[2][k] * s2, i2 = sr[2][k] * s2 + si[2][k] * c2;
    const pr = r1 + r2, pi = i1 + i2, mr = -h * (i1 - i2), mi = h * (r1 - r2);
    re[k] = r0 + pr; im[k] = i0 + pi;
    re[k + M] = r0 - pr / 2 + mr; im[k + M] = i0 - pi / 2 + mi;
    re[k + 2 * M] = r0 - pr / 2 - mr; im[k + 2 * M] = i0 - pi / 2 - mi;
  }
}
const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));

/* ---------- แยกเสียงหนึ่งท่อน: L,R ยาว SEG -> เสียงร้อง L,R ---------- */
const re = new Float64Array(N), im = new Float64Array(N);
let session = null;
async function vocals(L, R) {
  const input = new Float32Array(4 * BINS * FRAMES);
  const at = (c, k, t) => (c * BINS + k) * FRAMES + t;
  const idx = i => i < 0 ? -i : i >= SEG ? 2 * SEG - 2 - i : i;   // สะท้อนขอบ
  for (let t = 0; t < FRAMES; t++) {
    const o = t * HOP - N / 2;
    for (let i = 0; i < N; i++) { const j = idx(o + i); re[i] = L[j] * win[i]; im[i] = R[j] * win[i]; }   // แปลงสองช่องพร้อมกัน
    fft(re, im);
    for (let k = 0; k < BINS; k++) {
      const m = (N - k) % N;
      input[at(0, k, t)] = (re[k] + re[m]) / 2; input[at(1, k, t)] = (im[k] - im[m]) / 2;
      input[at(2, k, t)] = (im[k] + im[m]) / 2; input[at(3, k, t)] = (re[m] - re[k]) / 2;
    }
  }
  const out = (await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 4, BINS, FRAMES]) }))[session.outputNames[0]].data;
  const vl = new Float64Array(SEG + N), vr = new Float64Array(SEG + N), w = new Float64Array(SEG + N);
  for (let t = 0; t < FRAMES; t++) {
    re.fill(0); im.fill(0);
    for (let k = 0; k < BINS; k++) {
      const a = out[at(0, k, t)], b = k ? out[at(1, k, t)] : 0, c = out[at(2, k, t)], d = k ? out[at(3, k, t)] : 0;
      re[k] = a - d; im[k] = -(b + c);              // conj(L + iR) เพื่อใช้ fft ตัวเดียวกันแปลงกลับ
      if (k) { re[N - k] = a + d; im[N - k] = b - c; }
    }
    fft(re, im);
    const o = t * HOP;
    for (let i = 0; i < N; i++) { vl[o + i] += re[i] / N * win[i]; vr[o + i] -= im[i] / N * win[i]; w[o + i] += win[i] * win[i]; }
  }
  const h = N / 2, n = i => Math.max(w[i], 1e-6);
  return [Float32Array.from({ length: SEG }, (_, i) => vl[i + h] / n(i + h) * GAIN), Float32Array.from({ length: SEG }, (_, i) => vr[i + h] / n(i + h) * GAIN)];
}

/* ---------- งานแต่ละเพลง ---------- */
function decode(file) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-i', file, '-ac', '2', '-ar', String(RATE), '-f', 's16le', '-'], { windowsHide: true });
    const parts = []; let err = '';
    p.stdout.on('data', d => parts.push(d)); p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => {
      const b = Buffer.concat(parts);
      code === 0 && b.length > 4 ? resolve(new Int16Array(b.buffer, b.byteOffset, (b.length >> 2) * 2)) : reject(new Error('ถอดรหัสเสียงไม่ได้ ' + err.trim().split('\n').pop()));
    });
  });
}
async function processChunk(job, c) {
  const { pcm } = job, total = pcm.length / 2, start = c * STEP - MARGIN;
  const L = new Float32Array(SEG), R = new Float32Array(SEG);
  for (let i = 0; i < SEG; i++) { const j = start + i; if (j >= 0 && j < total) { L[i] = pcm[2 * j] / 32768; R[i] = pcm[2 * j + 1] / 32768; } }
  const [vl, vr] = await vocals(L, R);
  const out = Buffer.alloc(CHUNK * 4), clip = x => Math.max(-32768, Math.min(32767, Math.round(x * 32768)));
  for (let i = 0; i < CHUNK; i++) {
    const s = MARGIN - FADE + i;
    const g = Math.min(1, (i + 0.5) / (2 * FADE), (CHUNK - i - 0.5) / (2 * FADE));
    out.writeInt16LE(clip((L[s] - vl[s]) * g), i * 4); out.writeInt16LE(clip((R[s] - vr[s]) * g), i * 4 + 2);
  }
  fs.writeSync(job.fd, out, 0, out.length, c * CHUNK * 4);
  const env = [];
  for (let s = MARGIN; s < MARGIN + STEP; s += ENV) {
    let e = 0;
    for (let i = s; i < s + ENV; i++) e += (vl[i] + vr[i]) ** 2;
    env.push(Math.round(Math.sqrt(e / ENV / 4) * 32768));
  }
  return env;
}
let jobs = [];           // เรียงตามความสำคัญ ตัวแรกคือเพลงที่กำลังเล่น
let running = false, active = null;   // active = เพลงที่กำลังคำนวณอยู่
function nextChunk(job) {   // ไล่จากจุดที่กำลังเล่นไปท้ายเพลง แล้วค่อยย้อนมาเก็บต้นเพลง
  for (let i = 0; i < job.chunks; i++) { const c = (job.from + i) % job.chunks; if (!job.done[c]) return c; }
  return -1;
}
function lead(job) {        // มีท่อนพร้อมต่อเนื่องจากจุดเริ่มกี่ท่อน
  if (!job.pcm) return 0;
  let n = 0;
  while (n < job.chunks && job.done[(job.from + n) % job.chunks]) n++;
  return n;
}
function pickJob() {        // เพลงที่เล่นอยู่มาก่อน พอมีสำรอง 30 วิ แวะทำช่วงต้นของเพลงในคิว เผื่อกดข้าม แล้วกลับมาทำต่อ
  if (jobs.length > 1 && lead(jobs[0]) >= 6) {
    const j = jobs.slice(1).find(x => lead(x) < 3);
    if (j) return j;
  }
  return jobs[0];
}
async function loop() {
  if (running) return;
  running = true;
  while (jobs.length) {
    const job = active = pickJob();
    try {
      if (!job.pcm) {
        job.pcm = await decode(job.file);
        if (job.dropped) { cleanup(job); continue; }
        job.chunks = Math.ceil(job.pcm.length / 2 / STEP);
        job.done = new Uint8Array(job.chunks);
        job.fd = fs.openSync(job.out + '.part', 'w');
        process.send({ id: job.id, chunks: job.chunks });
        continue;                        // ลำดับงานอาจเปลี่ยนระหว่างถอดรหัส
      }
      const c = nextChunk(job), t0 = Date.now();
      if (c >= 0) { const env = await processChunk(job, c); if (job.dropped) { cleanup(job); continue; } job.done[c] = 1; process.send({ id: job.id, chunk: c, env, ms: Date.now() - t0 }); }
      if (nextChunk(job) < 0) {
        fs.closeSync(job.fd); fs.renameSync(job.out + '.part', job.out);
        jobs = jobs.filter(j => j !== job);
        process.send({ id: job.id, complete: true });
      }
    } catch (e) {
      if (job.dropped) { cleanup(job); continue; }
      if (job.fd !== undefined) try { fs.closeSync(job.fd); } catch {}
      jobs = jobs.filter(j => j !== job);
      process.send({ id: job.id, error: e.message });
    }
  }
  running = false; active = null;
}
function cleanup(job) {     // เพลงออกจากคิวแล้ว ทิ้งไฟล์ที่ทำค้างไว้
  if (job.fd !== undefined) { try { fs.closeSync(job.fd); } catch {} try { fs.unlinkSync(job.out + '.part'); } catch {} }
  job.pcm = null;
}
process.on('message', m => {   // { jobs: [{ id, file, out, at }], keep: [id ที่ยังอยู่ในคิว] } รายการล่าสุดทั้งหมด เรียงตามความสำคัญ
  const old = new Map(jobs.map(j => [j.id, j]));
  const next = m.jobs.map(j => {
    const job = old.get(j.id) || { ...j };
    job.from = Math.max(0, Math.floor((j.at || 0) / 5));
    if (job.chunks && job.from >= job.chunks) job.from = 0;
    old.delete(j.id);
    return job;
  });
  const rest = [...old.values()], keep = new Set(m.keep || rest.map(j => j.id));
  jobs = [...next, ...rest.filter(j => keep.has(j.id))];     // เพลงที่ทำค้างไว้แล้วถูกเลื่อนไปท้าย ไม่ทิ้ง
  for (const j of rest) if (!keep.has(j.id)) { j.dropped = true; if (j !== active) cleanup(j); }
  if (session) loop();
});
process.on('disconnect', () => process.exit(0));   // ปิดโปรแกรมหลักแล้วต้องไม่ค้างอยู่เบื้องหลัง

(async () => {
  const threads = Math.max(2, Math.min(8, Math.floor(os.availableParallelism() / 2)));
  session = await ort.InferenceSession.create(MODEL, { intraOpNumThreads: threads, graphOptimizationLevel: 'all' });
  process.send({ ready: true });
  loop();
})().catch(e => { process.send({ fatal: e.message }); setTimeout(() => process.exit(1), 200); });
