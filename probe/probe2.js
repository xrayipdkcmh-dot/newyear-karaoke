// อ่านอย่างเดียว: ใช้โค้ดหาเนื้อจากโฟลเดอร์นี้ กับซับและเสียงร้องที่แอปเก็บไว้ใน cache ไม่เปิดแอป ไม่แก้ไฟล์ของแอป
// node probe2.js <โฟลเดอร์แอปเดิม> <ไฟล์ผล>
const fs=require('fs'),path=require('path');const [,,APP,OUT]=process.argv,HERE=path.join(__dirname,'..'),C=path.join(APP,'cache');
const s=fs.readFileSync(path.join(HERE,'server.js'),'utf8');const cut=(a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);if(i<0||j<0)throw Error('cut '+a);return s.slice(i,j)};
const code=cut('// ---------- เนื้อร้องซิงค์','// ---------- ตัดเสียงนักร้อง:')+cut('function syncToVoice(','const KARAOKE_CLIP')+cut('const KARAOKE_CLIP','// เพลงที่มีเสียงร้องเตรียมไว้');
const J={},aiJob=id=>{const f=path.join(C,id+'.voice.json');if(!fs.existsSync(f))return null;return J[id]=J[id]||{chunks:50,done:Array(50).fill(1),complete:true,env:JSON.parse(fs.readFileSync(f,'utf8'))}};
const H={},W=[];const env={app:{get:(p,f)=>{H[p]=f}},fs,path,process,CACHE_DIR:C,VALID_ID:/^[A-Za-z0-9_-]{11}$/,aiJob,voicePending:()=>false,downloads:new Map(),ensureYtdlp:async()=>{throw Error('probe')},runYtdlp:async()=>{throw Error('probe')},sleep:ms=>new Promise(k=>setTimeout(k,ms)),state:{current:null,queue:[]},log(){},broadcast(){},
...require('../sync'),...require('../captions'),...require('../thai'),...require('../rough'),...require('../songname'),console:{warn:(...a)=>W.push(a.join(' ')),log(){}}};
const {roughTimes}=require('../rough'),{hasLyrics}=require('../clips');
new Function(...Object.keys(env),code)(...Object.values(env));
const ask=i=>new Promise(ok=>H['/api/lyrics']({query:{id:i.id,title:i.title,author:i.author||'',seconds:String(i.seconds)}},{json:ok}));
const med=a=>a.length?[...a].sort((x,y)=>x-y)[a.length>>1]:null,r1=x=>x==null?null:Math.round(x*10)/10;
(async()=>{const res=[],count={},items=[];   // รายชื่อเพลงมาจากไฟล์ใน cache ของเครื่องนี้เอง ชื่อคลิปถามจาก YouTube
for(const id of new Set(fs.readdirSync(C).filter(f=>/^[A-Za-z0-9_-]{11}\.(voice\.json|.*json3)$/.test(f)).map(f=>f.slice(0,11)))){const j=aiJob(id);let seconds=j?j.env.length/50:0;
if(!seconds)for(const f of fs.readdirSync(C).filter(f=>f.startsWith(id+'.')&&f.endsWith('.json3')))try{seconds=Math.max(seconds,...JSON.parse(fs.readFileSync(path.join(C,f),'utf8')).events.map(e=>(e.tStartMs+(e.dDurationMs||0))/1000||0))}catch{}
if(seconds>600)continue;try{const r=await fetch('https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v='+id);if(!r.ok)throw 0;const d=await r.json();items.push({id,title:d.title,author:d.author_name,seconds:Math.round(seconds)})}catch{items.push({id})}await env.sleep(150)}
console.log('songs',items.length,'no title',items.filter(i=>!i.title).length);for(const i of items){if(!i.title)continue;let x=await ask(i);for(let n=0;n<8&&x.pending;n++){await env.sleep(700);x=await ask(i)}
const st=!x.found?(x.other?'OTHER':'NONE'):x.rough?'ROUGH':!x.synced?'NOTIME':x.mismatch?'MISMATCH':'OK';const j=aiJob(i.id),o={id:i.id,t:i.title.slice(0,60),st,al:x.aligned||'',tr:x.trackName||'',ar:x.artistName||'',sure:x.sure,n:(x.lines||[]).length,own:hasLyrics(i.title),voice:!!j,caps:fs.readdirSync(C).some(f=>f.startsWith(i.id+'.')&&f.endsWith('.json3'))};
if(st==='OK'&&x.aligned){const L=x.lines.filter(l=>l.text&&l.text.replace(/[^\p{L}\p{N}]+/gu,''));const e=env=>{const g=roughTimes(L,i.seconds,env);return g&&g.length===L.length?g.map((l,k)=>Math.abs(l.time-L[k].time)):[]};const a=e(j&&j.env),b=e(null);o.errVoice=r1(med(a));o.errPlain=r1(med(b))}
res.push(o);const k=st+(x.aligned?'/'+x.aligned:'');count[k]=(count[k]||0)+1}
fs.writeFileSync(OUT,JSON.stringify(res));
console.log(JSON.stringify(count),'| ไม่ใช่ชุด OK:');for(const o of res)if(o.st!=='OK'||!o.sure)console.log([o.id,o.st,o.al,o.sure?'sure':'-',o.tr+' ~ '+o.ar,o.n,o.voice?'V':'',o.caps?'C':'',o.own?'own':''].join(' | '));
const q=k=>{const a=res.map(x=>x[k]).filter(x=>x!=null).sort((x,y)=>x-y);return a.length?[a.length,a[a.length>>2],a[a.length>>1],a[a.length*3>>2]].join(' '):'-'};console.log('rough median error s (songs q25 q50 q75): voice',q('errVoice'),'| plain',q('errPlain'));console.log('net errors',W.filter(w=>/^lyrics error/.test(w)).length)})();
