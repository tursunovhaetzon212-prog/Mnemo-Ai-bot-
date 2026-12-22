const http=require('http'),fs=require('fs'),crypto=require('crypto');
const {BOT_TOKEN,ADMIN_ID,DATA_DIR='/data',PORT=3000,RAILWAY_PUBLIC_DOMAIN:HOST,GEMINI_API_KEY,
  GEMINI_MODEL='gemini-3.8-flash',GEMINI_FALLBACK='gemini-3.5-flash-lite',AI_DAILY=40,TZ_HOURS=5,
  TG_BASE='https://api.telegram.org',GEMINI_BASE='https://generativelanguage.googleapis.com'}=process.env;
const PASS=70,ASK=6;

// ---------- Baza ----------
fs.mkdirSync(DATA_DIR,{recursive:true});
const FILE=DATA_DIR+'/db.json';
let db={courses:[],tokens:[]},saveT=null;
const backups=()=>fs.readdirSync(DATA_DIR).filter(f=>/^backup-\d+\.json$/.test(f)).sort();
if(fs.existsSync(FILE)){
  try{db=JSON.parse(fs.readFileSync(FILE))}catch(e){
    // Buzilgan bazani saqlab qo'yib, oxirgi zaxira nusxadan tiklaymiz
    fs.renameSync(FILE,FILE+'.broken-'+Date.now());
    const last=backups().pop();
    if(last)db=JSON.parse(fs.readFileSync(DATA_DIR+'/'+last));
    console.log('db.json buzilgan, tiklandi: '+(last||'zaxira yo\'q'));
  }
}
for(const k of ['users','accounts','sessions','tests','ai','usage'])db[k]=db[k]||{};
db.version=db.version||1;
const save=()=>{clearTimeout(saveT);saveT=null;fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)};
const later=()=>{if(!saveT)saveT=setTimeout(save,2000)};
const backup=()=>{fs.writeFileSync(DATA_DIR+'/backup-'+Date.now()+'.json',JSON.stringify(db));backups().slice(0,-30).forEach(f=>fs.unlinkSync(DATA_DIR+'/'+f))};
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{if(saveT)save();process.exit(0)});

// ---------- Yordamchilar ----------
const rand=(n=24)=>crypto.randomBytes(n).toString('hex');
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)?o[k]:undefined;
const safeKey=k=>typeof k==='string'&&k.length>0&&k.length<=200&&!(k in {});
const obj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
const int=(v,max)=>Math.max(0,Math.min(max,Math.floor(Number(v)||0)));
const clean=(s,n)=>String(s||'').replace(/[\u0000-\u0008\u000b-\u001f<>]/g,'').trim().slice(0,n);
const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a};
const today=()=>Math.floor((Date.now()+TZ_HOURS*36e5)/864e5);
class Fail extends Error{constructor(status,msg){super(msg);this.status=status}}

const ytId=l=>(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/.exec(l.youtube||'')||[])[1];
const driveId=l=>(/(?:\/d\/|id=)([\w-]{20,})/.exec(l.drive||'')||[])[1];
const keyOf=l=>ytId(l)||driveId(l)||l.title||'';
const allLessons=()=>db.courses.flatMap(c=>Array.isArray(c.lessons)?c.lessons.map(l=>({c,l,k:keyOf(l)})):[]);
const findLesson=k=>{const x=allLessons().find(x=>x.k===k);if(!x)throw new Fail(404,'Dars topilmadi');return x};

// ---------- Sessiya ----------
const userOf=req=>{const s=own(db.sessions,sha(req.headers.authorization||''));return s?own(db.accounts,s.uid):undefined};
const needUser=req=>{const a=userOf(req);if(!a)throw new Fail(401,'Telegram orqali kiring');return a};
const isAdmin=a=>!!a&&String(a.id)===String(ADMIN_ID);
const canAdmin=req=>db.tokens.includes(req.headers.authorization)||isAdmin(userOf(req));
const needAdmin=req=>{if(!canAdmin(req))throw new Fail(401,'Admin huquqi kerak')};
const profile=a=>({id:a.id,name:(a.p&&a.p.name&&a.p.name[0])||a.tgName,admin:isAdmin(a)});

// ---------- O'quv natijalari ----------
// Bir nechta telefondan kelgan ma'lumot birlashtiriladi, hech biri ikkinchisini o'chirmaydi
function merge(old,n,allowance){
  const p={done:[...(old.done||[])],fav:{...old.fav},notes:{...old.notes},pos:{...old.pos},cov:{...old.cov},secs:{...old.secs},days:[],day:{...old.day},last:old.last,name:old.name,goal:old.goal};
  const done=new Set(p.done);
  for(const k of Array.isArray(n.done)?n.done:[])if(safeKey(k)&&done.size<3000)done.add(k);
  p.done=[...done];
  // [qiymat, vaqt]: oxirgi o'zgartirilgani qoladi
  const newer=(a,b,f)=>Array.isArray(b)&&Number.isFinite(b[1])&&(!a||b[1]>a[1])?[f(b[0]),Math.min(b[1],Date.now()+864e5)]:a;
  const lww=(name,f)=>{for(const [k,v] of Object.entries(obj(n[name])))if(safeKey(k)&&(own(p[name],k)||Object.keys(p[name]).length<3000)){const r=newer(own(p[name],k),v,f);if(r)p[name][k]=r}};
  lww('fav',v=>v?1:0);lww('notes',v=>String(v).slice(0,4000));lww('pos',v=>int(v,1e6));
  for(const [k,v] of Object.entries(obj(n.cov))){
    if(!safeKey(k)||typeof v!=='string'||!/^[01]{1,4000}$/.test(v))continue;
    const a=own(p.cov,k)||'';let r='';
    for(let i=0;i<Math.max(a.length,v.length);i++)r+=a[i]==='1'||v[i]==='1'?'1':'0';
    if(own(p.cov,k)||Object.keys(p.cov).length<3000)p.cov[k]=r;
  }
  // Har telefon o'z soniyalarini sanaydi; umumiy vaqt haqiqiy vaqtdan tez o'sa olmaydi
  let room=allowance;
  for(const [d,v] of Object.entries(obj(n.secs))){
    if(!safeKey(d)||(!own(p.secs,d)&&Object.keys(p.secs).length>=50))continue;
    const have=own(p.secs,d)||0,add=Math.min(room,Math.max(0,int(v,1e8)-have));
    p.secs[d]=have+add;room-=add;
  }
  const t=today();
  p.days=[...new Set([...(old.days||[]),...(Array.isArray(n.days)?n.days:[])])].filter(d=>Number.isInteger(d)&&d>t-800&&d<=t+1).sort((a,b)=>a-b);
  for(const [d,devs] of Object.entries(obj(n.day))){
    if(Math.abs(Number(d)-t)>1)continue;
    const cur={...own(p.day,d)};
    for(const [id,v] of Object.entries(obj(devs)).slice(0,50))if(safeKey(id))cur[id]=Math.max(own(cur,id)||0,int(v,86400));
    p.day[d]=cur;
  }
  for(const d of Object.keys(p.day))if(Number(d)<t-2)delete p.day[d];
  if(Array.isArray(n.last)&&n.last.length===3&&(!p.last||n.last[2]>p.last[2]))p.last=[clean(n.last[0],200),clean(n.last[1],200),Math.min(Number(n.last[2])||0,Date.now()+864e5)];
  p.name=newer(p.name,n.name,v=>clean(v,24));
  p.goal=newer(p.goal,n.goal,v=>int(v,600));
  return p;
}
const streakOf=days=>{const s=new Set(days||[]);let d=s.has(today())?today():today()-1,n=0;while(s.has(d)){n++;d--}return n};
const xpOf=a=>(a.xp||0)+((a.p&&a.p.done)||[]).length*20;
const state=a=>({xp:xpOf(a),...a.p,tests:a.tests||{},user:profile(a)});
function board(me,legacyId){
  const keys=new Set(allLessons().map(x=>x.k));
  const list=[
    ...Object.values(db.accounts).map(a=>({name:profile(a).name,xp:xpOf(a),league:leagueOf(xpOf(a)),lessons:(a.p.done||[]).filter(k=>keys.has(k)).length,secs:Object.values(a.p.secs||{}).reduce((x,y)=>x+y,0),streak:streakOf(a.p.days),me:!!me&&a.id===me.id})),
    ...Object.entries(db.users).map(([id,x])=>({name:x.name||'Talaba '+id.slice(-4),lessons:x.lessons,secs:x.secs,streak:x.streak,me:!me&&id===legacyId}))
  ].filter(x=>x.lessons>0||x.secs>0).sort((a,b)=>(b.xp||0)-(a.xp||0)||b.lessons-a.lessons||b.secs-a.secs).map((x,i)=>({rank:i+1,...x}));
  return {total:list.length,top:list.slice(0,50),me:list.find(x=>x.me)||null};
}

// ---------- Gemini ----------
async function gemini(body,models=[GEMINI_MODEL,GEMINI_FALLBACK]){
  if(!GEMINI_API_KEY)throw new Fail(503,'Serverda GEMINI_API_KEY sozlanmagan');
  let status=0,detail='';
  for(const model of models){
    const r=await fetch(`${GEMINI_BASE}/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':GEMINI_API_KEY},body:JSON.stringify(body),signal:AbortSignal.timeout(280000)});
    const j=await r.json().catch(()=>({}));
    if(r.ok){
      const text=((j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts)||[]).filter(p=>p.text&&!p.thought).map(p=>p.text).join('').trim();
      if(text)return text;
      status=502;detail='bo\'sh javob';continue;
    }
    status=r.status;detail=(j.error&&j.error.message)||'';
    console.log('Gemini',model,status,detail);
    if(![404,429,500,503].includes(status))break;
  }
  throw new Fail(502,status===429?'AI limiti tugadi, keyinroq urinib ko\'ring':'AI javob bermadi ('+status+')');
}
function quota(a){
  if(isAdmin(a))return;
  let u=own(db.usage,a.id);
  if(!u||u.day!==today())u=db.usage[a.id]={day:today(),n:0};
  if(u.n>=Number(AI_DAILY))throw new Fail(429,'Bugungi AI limiti tugadi. Ertaga davom eting.');
  u.n++;later();
}
const running=new Map();
// Konspekt bir marta yoziladi va saqlanadi: test va savol-javob shundan foydalanadi
function summary(k,instructions,force){
  const have=own(db.ai,k);
  if(have&&!force)return Promise.resolve(have.summary);
  if(running.has(k))return running.get(k);
  const {c,l}=findLesson(k),yt=ytId(l),note=clean(instructions,3000);
  if(!yt&&!l.about&&!note)throw new Fail(400,'AI bu darsni ko\'ra olmaydi: YouTube havolasi yoki dars tushuntirishi kerak');
  const text=`Kurs: ${c.title}\nDars: ${l.title||''}\nTushuntirish: ${l.about||'-'}\nUstozning ko'rsatmasi: ${note||'-'}\n\n`+
    (yt?'Videoni diqqat bilan ko\'rib chiq. ':'')+'Shu dars uchun o\'zbek tilida batafsil, o\'qituvchi uslubida konspekt yoz: asosiy g\'oya, mavzular ketma-ket'+(yt?' (vaqti bilan, masalan 03:15)':'')+', atamalar izohi, misollar va oxirida eslab qolish kerak bo\'lgan 5 ta fikr. Faqat darsda bor yoki unga bevosita tegishli to\'g\'ri ma\'lumot yoz. Sarlavhalar uchun "## ", ro\'yxat uchun "- " ishlat.';
  const parts=yt?[{file_data:{file_uri:'https://www.youtube.com/watch?v='+yt}},{text}]:[{text}];
  const job=gemini({contents:[{role:'user',parts}],...(yt?{generationConfig:{mediaResolution:'MEDIA_RESOLUTION_LOW'}}:{})})
    .then(s=>{db.ai[k]={summary:s,ts:Date.now()};save();return s}).finally(()=>running.delete(k));
  running.set(k,job);return job;
}
function questions(list){
  if(!Array.isArray(list))throw new Fail(400,'Savollar noto\'g\'ri');
  return list.slice(0,30).map(x=>{
    const q=clean(x&&x.q,600),options=(Array.isArray(x&&x.options)?x.options:[]).map(o=>clean(o,300)),answer=Number(x&&x.answer);
    if(!q||options.length!==4||options.some(o=>!o)||![0,1,2,3].includes(answer))throw new Fail(400,'Har savolda 4 ta javob va bitta to\'g\'risi bo\'lishi kerak');
    return {id:/^[a-f0-9]{8}$/.test(x.id)?x.id:rand(4),q,options,answer,explain:clean(x.explain,1200)};
  });
}
async function draft(k,instructions){
  const s=await summary(k,instructions,false),note=clean(instructions,3000);
  const Q={type:'OBJECT',properties:{q:{type:'STRING'},options:{type:'ARRAY',items:{type:'STRING'}},answer:{type:'INTEGER'},explain:{type:'STRING'}},required:['q','options','answer','explain']};
  const out=await gemini({contents:[{role:'user',parts:[{text:`Dars konspekti:\n${s}\n\nUstozning ko'rsatmasi: ${note||'-'}\n\nShu dars bo'yicha o'zbek tilida 12 ta test savoli tuz. Har birida aynan 4 ta javob, faqat bittasi to'g'ri. "answer" — to'g'ri javobning tartib raqami (0 dan 3 gacha). Yodlashni emas, tushunishni tekshir. "explain" da nega shu javob to'g'ri ekanini sodda tushuntir. Har savolni yuborishdan oldin to'g'ri javobni qayta tekshir.`}]}],
    generationConfig:{responseMimeType:'application/json',responseSchema:{type:'ARRAY',items:Q}}});
  try{return questions(JSON.parse(out))}catch(e){throw new Fail(502,'AI testni noto\'g\'ri tuzdi, qayta urinib ko\'ring')}
}
async function chat(a,k,messages){
  findLesson(k);
  const list=(Array.isArray(messages)?messages:[]).slice(-10).map(m=>({role:m&&m.role==='model'?'model':'user',parts:[{text:clean(m&&m.text,1500)}]})).filter(m=>m.parts[0].text);
  while(list.length&&list[0].role==='model')list.shift();
  if(!list.length||list[list.length-1].role!=='user')throw new Fail(400,'Savol yozing');
  quota(a);
  const s=await summary(k,'',false);
  return gemini({systemInstruction:{parts:[{text:'Sen Mnemo AI platformasidagi sabrli ustozsan. Faqat quyidagi dars va uning mavzusi bo\'yicha javob ber; boshqa mavzu so\'ralsa, muloyimlik bilan darsga qaytar. Foydalanuvchi yozgan tilda, sodda va qisqa tushuntir, kerak bo\'lsa misol keltir. Bilmasang, ochiq ayt.\n\nDARS KONSPEKTI:\n'+s}]},contents:list});
}

// ---------- Telegram ----------
const tg=(m,b)=>fetch(`${TG_BASE}/bot${BOT_TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b),signal:AbortSignal.timeout(45000)}).then(r=>r.json());
let botName='';
const botUser=async()=>{if(!botName){const r=await tg('getMe',{});if(!r.ok)throw new Fail(503,'Telegram bot ishlamayapti');botName=r.result.username}return botName};
const pending=new Map(),codes=new Map();
async function onUpdate(x){
  const q=x.callback_query,m=x.message;
  if(q){
    const [act,nonce]=String(q.data||'').split(':'),p=pending.get(nonce);
    let text='So\'rov eskirgan. Ilovadan qaytadan boshlang.';
    if(p&&p.exp>Date.now()&&!p.uid&&p.asked===q.from.id){
      if(act==='ok'){
        const id=String(q.from.id),name=clean([q.from.first_name,q.from.last_name].filter(Boolean).join(' '),24)||'Talaba';
        db.accounts[id]=db.accounts[id]||{id,p:{},tests:{},ts:0};db.accounts[id].tgName=name;p.uid=id;save();
        text='Tasdiqlandi. Endi ilovaga qayting.';
      }else{pending.delete(nonce);text='Bekor qilindi.'}
    }
    await tg('answerCallbackQuery',{callback_query_id:q.id});
    if(q.message)await tg('editMessageText',{chat_id:q.message.chat.id,message_id:q.message.message_id,text});
    return;
  }
  if(!m||!m.from||m.chat.type!=='private')return;
  const login=/^\/start login_([a-f0-9]{32})$/.exec(m.text||''),p=login&&pending.get(login[1]);
  if(login){
    if(!p||p.exp<Date.now()||p.uid)return tg('sendMessage',{chat_id:m.chat.id,text:'So\'rov eskirgan. Ilovadan qaytadan boshlang.'});
    p.asked=m.from.id;
    return tg('sendMessage',{chat_id:m.chat.id,text:`Mnemo AI ilovasiga kirishni tasdiqlaysizmi?\n\nIlovadagi kod: ${p.code}\n\nKod boshqacha bo'lsa yoki siz boshlamagan bo'lsangiz, "Bekor" ni bosing.`,
      reply_markup:{inline_keyboard:[[{text:'✅ Tasdiqlash',callback_data:'ok:'+login[1]},{text:'Bekor',callback_data:'no:'+login[1]}]]}});
  }
  let text='Assalomu alaykum! Ilovada Profil bo\'limidan "Telegram orqali kirish" tugmasini bosing.\nID raqamingiz: '+m.from.id;
  if(String(m.from.id)===ADMIN_ID){const c=rand();codes.set(c,Date.now()+3e5);text=`Yangi ilovada Telegram orqali kirsangiz, admin paneli o'zi ochiladi.\nEski ilova uchun havola (5 daqiqa):\nhttps://${HOST}/open?c=${c}`}
  return tg('sendMessage',{chat_id:m.chat.id,text});
}

// ---------- O'yinlar ----------
const rooms=new Map();
const LITE=['gemini-3.5-flash-lite'],LIVE='gemini-3.8-live';
const LEVELS=['A1','A2','B1','B2','C1','C2'];
const leagueOf=xp=>xp>=4000?'💎 Olmos':xp>=1500?'🏆 Platina':xp>=600?'🥇 Oltin':xp>=200?'🥈 Kumush':'🥉 Bronza';
// Daraja testi: har darajaga 2 ta savol, birinchi javob to'g'ri
const PLACE=[['I ___ a student.','am','is','are'],['She ___ two cats.','has','have','having'],['We ___ to Samarkand last year.','went','go','gone'],['This book is ___ than that one.','better','good','best'],['I have lived here ___ 2020.','since','for','from'],['If it rains, we ___ at home.','will stay','stayed','would stay'],['If I had known, I ___ you.','would have called','will call','called'],['The bridge ___ built now.','is being','is','has'],['Hardly ___ arrived when it began.','had we','we had','we have'],['His answer was ___, so nobody was sure.','ambiguous','obvious','candid'],['___ his faults, he is loyal.','For all','Despite of','Although'],['The report was damning, to say the ___.','least','less','last']];
async function liveToken(a){
  quota(a);
  const r=await fetch(GEMINI_BASE+'/v1beta/auth_tokens',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':GEMINI_API_KEY},body:JSON.stringify({uses:1,expireTime:new Date(Date.now()+6e5).toISOString(),newSessionExpireTime:new Date(Date.now()+12e4).toISOString()})});
  const j=await r.json().catch(()=>({}));
  if(!r.ok){console.log('token',r.status,j.error&&j.error.message);throw new Fail(502,'Jonli suhbat ochilmadi')}
  return j.name;
}
const LIVE_PAGE=`<meta name=viewport content="width=device-width,initial-scale=1"><style>
body{margin:0;height:100vh;overflow:hidden;background:linear-gradient(160deg,#1b0f3d,#0a1026 55%,#06232b);color:#fff;font:16px sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center}
i{position:fixed;width:260px;height:260px;border-radius:50%;filter:blur(70px);opacity:.55;background:#7c4dff;top:-60px;left:-80px}i+i{background:#00c2a8;top:auto;bottom:-70px;left:auto;right:-90px}
.g{position:relative;background:#ffffff14;border:1px solid #ffffff2e;backdrop-filter:blur(18px);border-radius:28px;padding:14px 22px;margin:24px}
#orb{position:relative;width:170px;height:170px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#c9b6ff,#6a3df0 55%,#1fd1b9);box-shadow:0 0 60px #7c4dffaa;transition:transform .1s;font-size:56px;line-height:170px}
button{border:0;border-radius:40px;padding:17px 28px;margin:6px;color:#fff;font-size:17px;background:#ffffff22}#go{background:linear-gradient(90deg,#7c4dff,#1fbfa8)}#end{background:#e5485dcc}
</style><i></i><i></i><div class=g><b>AI suhbatdosh</b><div id=lv></div></div><div id=orb>🎙</div><div><p id=s style="position:relative">Tayyor bo‘lsangiz, boshlang</p><div class=g><button id=go>Boshlash</button><button id=mute hidden>🔇 Mikrofon</button><button id=end>Yakunlash</button></div></div><script>
const q=new URLSearchParams(location.hash.slice(1));lv.textContent='Daraja '+q.get('l');end.onclick=()=>location.href='minimo://close';
go.onclick=async()=>{go.hidden=true;s.textContent='Ulanmoqda…';try{
const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true}});
const inp=new AudioContext({sampleRate:16000}),out=new AudioContext({sampleRate:24000});let at=0,playing=[],off=false;
mute.onclick=()=>{off=!off;mute.textContent=off?'🎙 Yoqish':'🔇 Mikrofon'};
const ws=new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token='+encodeURIComponent(q.get('t')));ws.binaryType='arraybuffer';
ws.onopen=()=>ws.send(JSON.stringify({setup:{model:'models/${LIVE}',generationConfig:{responseModalities:['AUDIO']},systemInstruction:{parts:[{text:'You are an English speaking partner. Learner CEFR level: '+q.get('l')+'. Speak at that level, ask one question at a time, gently correct mistakes.'}]}}}));
ws.onclose=()=>{s.textContent='Suhbat tugadi';mute.hidden=true};
ws.onmessage=e=>{const m=JSON.parse(typeof e.data=='string'?e.data:new TextDecoder().decode(e.data));
if(m.setupComplete){s.textContent='Gapiring, sizni eshityapman';mute.hidden=false;const p=inp.createScriptProcessor(4096,1,1);inp.createMediaStreamSource(mic).connect(p);p.connect(inp.destination);
p.onaudioprocess=a=>{if(ws.readyState!=1)return;const d=off?new Float32Array(4096):a.inputBuffer.getChannelData(0);orb.style.transform='scale('+(1+Math.min(.35,Math.max(...d)))+')';const b=new Uint8Array(Int16Array.from(d,v=>Math.max(-1,Math.min(1,v))*32767).buffer);ws.send(JSON.stringify({realtimeInput:{audio:{data:btoa(String.fromCharCode(...b)),mimeType:'audio/pcm;rate=16000'}}}))}}
const c=m.serverContent;if(!c)return;if(c.interrupted){playing.forEach(x=>x.stop());playing=[];at=0}
for(const part of c.modelTurn&&c.modelTurn.parts||[]){if(!part.inlineData)continue;const b=Uint8Array.from(atob(part.inlineData.data),x=>x.charCodeAt(0)),pcm=new Int16Array(b.buffer),buf=out.createBuffer(1,pcm.length,24000);buf.getChannelData(0).set(Float32Array.from(pcm,v=>v/32768));const n=out.createBufferSource();n.buffer=buf;n.connect(out.destination);at=Math.max(at,out.currentTime);n.start(at);at+=buf.duration;playing.push(n);n.onended=()=>playing=playing.filter(x=>x!==n)}}
}catch(e){s.textContent='Xato: '+e.message;go.hidden=false}}
</script>`;
const TOPICS=['Describe your favourite place.','What would you change about your school?','Do you prefer books or films? Why?','Tell me about a person you admire.'];
function newQuestions(type){
  if(type==='speaking')return [{q:TOPICS[crypto.randomInt(TOPICS.length)]}];
  if(type==='math')return Array.from({length:5},()=>{const a=crypto.randomInt(3,20),b=crypto.randomInt(3,20),r=a*b;return {q:a+' × '+b+' = ?',options:shuffle([r,r+a,r-b,r+10].map(String)),right:String(r)}});
  const all=shuffle(Object.values(db.tests).flatMap(t=>t.questions)).slice(0,5);
  if(!all.length)throw new Fail(404,'Hali test yo\'q');
  return all.map(q=>({q:q.q,options:shuffle([...q.options]),right:q.options[q.answer]}));
}
async function grade(q,part){
  const t=await gemini({contents:[{role:'user',parts:[{text:'Speaking question: '+q+'\nTranscribe the answer and grade it. Return JSON {"transcript":"","score":0-100,"feedback":"in Uzbek"}. Silence = 0.'},part]}],generationConfig:{responseMimeType:'application/json'}},LITE);
  try{const j=JSON.parse(t);return {score:int(j.score,100),note:clean(j.transcript,600)+'\n'+clean(j.feedback,400)}}catch(e){throw new Fail(502,'Baholab bo\'lmadi, qayta yuboring')}
}
async function game(a,b){
  const now=Date.now(),uid=String(a.id);
  for(const [id,r] of rooms)if(now-r.ts>18e5)rooms.delete(id);
  const create=type=>{const r={id:rand(8),level:a.level||'A2',type,ts:now,qs:newQuestions(type),p:[{uid,name:profile(a).name}]};rooms.set(r.id,r);return r};
  if(b.action==='level'&&LEVELS.includes(b.level)){a.level=b.level;later()}
  if(b.action==='test')return {test:PLACE.map(([q,...o])=>({q,options:shuffle(o)}))};
  if(b.action==='testdone'){
    let n=0;while(n<6&&[0,1].every(i=>Array.isArray(b.answers)&&b.answers[n*2+i]===PLACE[n*2+i][1]))n++;
    a.level=LEVELS[Math.max(0,n-1)];later();
  }
  if(['me','level','testdone'].includes(b.action))return {level:a.level||'',xp:xpOf(a),league:leagueOf(xpOf(a))};
  if(b.action==='shop'){
    const PRICE={light:0,dark:0,emerald:100,sunset:100,royal:100,default:0,gold:50,moon:50,fire:50};
    a.owned=a.owned||[];
    const price=own(PRICE,String(b.buy||''));
    if(price>0&&!isAdmin(a)&&!a.owned.includes(b.buy)){
      if(xpOf(a)-(a.spent||0)<price)throw new Fail(400,'XP yetarli emas');
      a.spent=(a.spent||0)+price;a.owned.push(b.buy);save();
    }
    return {balance:xpOf(a)-(a.spent||0),owned:isAdmin(a)?Object.keys(PRICE):[...a.owned,...Object.keys(PRICE).filter(k=>!PRICE[k])]};
  }
  if(b.action==='study'){
    const topic=clean(b.topic,200),pod=b.kind==='podcast';
    if(!topic)throw new Fail(400,'Mavzu yozing');
    quota(a);
    const ask=pod?'Write a 10-line English podcast dialogue between two hosts':'Create 10 English vocabulary or grammar flashcards';
    const t=await gemini({contents:[{role:'user',parts:[{text:ask+' about "'+topic+'" for CEFR level '+(a.level||'A2')+'. Return a JSON array of {"f":"'+(pod?'spoken line':'English term')+'","b":"'+(pod?'Uzbek translation':'Uzbek meaning and one English example')+'"}.'}]}],generationConfig:{responseMimeType:'application/json'}},LITE);
    let list;try{list=JSON.parse(t)}catch(e){}
    if(!Array.isArray(list))throw new Fail(502,'AI javobi buzildi, qayta urinib ko\'ring');
    return {items:list.slice(0,20).map(x=>({f:clean(obj(x).f,300),b:clean(obj(x).b,400)})).filter(x=>x.f)};
  }
  if(b.action==='words'){
    const lv=a.level||'A2',day=today();db.words=db.words||{};
    let w=db.words[lv];
    if(!w||w.day!==day){
      const used=(w&&w.used)||[];
      const t=await gemini({contents:[{role:'user',parts:[{text:'Give 40 random useful English words for CEFR level '+lv+'. Do not use: '+used.join(', ')+'. Return a JSON array of {"f":"word","b":"Uzbek meaning and one short English example"}.'}]}],generationConfig:{responseMimeType:'application/json'}},LITE);
      let list;try{list=JSON.parse(t)}catch(e){}
      const seen=new Set(used),items=(Array.isArray(list)?list:[]).map(x=>({f:clean(obj(x).f,60),b:clean(obj(x).b,300)})).filter(x=>x.f&&!seen.has(x.f.toLowerCase())&&seen.add(x.f.toLowerCase())).slice(0,25);
      if(items.length<25)throw new Fail(502,'So\'zlar tayyor bo\'lmadi, qayta urinib ko\'ring');
      w=db.words[lv]={day,items,used:[...seen].slice(-600)};save();
    }
    return {day,items:w.items};
  }
  if(b.action==='subs'){
    const url=String(b.url||'').slice(0,1000);db.subs=db.subs||{};
    const key=sha(url);if(db.subs[key])return {items:db.subs[key]};
    quota(a);
    const items=await transcribe(url);
    const keys=Object.keys(db.subs);if(keys.length>=200)delete db.subs[keys[0]];
    db.subs[key]=items;save();return {items};
  }
  if(b.action==='certs')return {certs:certificates(a)};
  if(b.action==='live')return {token:await liveToken(a),level:a.level||'A2'};
  let r;
  if(b.action==='find'||b.action==='invite'){
    const type=['quiz','math','speaking'].includes(b.type)?b.type:'quiz',open=b.action==='find';
    r=open&&[...rooms.values()].find(x=>x.open&&x.type===type&&x.level===(a.level||'A2')&&x.p.length===1&&x.p[0].uid!==uid&&now-x.seen<5000);
    if(r)r.p.push({uid,name:profile(a).name});else{r=create(type);r.open=open;r.seen=now}
  }else{
    r=rooms.get(String(b.id));if(!r)throw new Fail(404,'O\'yin topilmadi');
    if(b.action==='join'&&!r.p.some(p=>p.uid===uid)){if(r.p.length>1)throw new Fail(409,'O\'yin to\'lgan');r.p.push({uid,name:profile(a).name});r.open=false}
  }
  const me=r.p.find(p=>p.uid===uid);if(!me)throw new Fail(403,'Bu sizning o\'yiningiz emas');
  if(r.p[0]===me)r.seen=now;
  if(r.open&&r.p.length===1&&now-r.ts>=15000)r.p.push({bot:true,name:'Mnemo bot',t:now,plan:Array.from({length:5},()=>crypto.randomInt(10)<6)});
  if(b.action==='answer'&&me.score===undefined&&!me.busy&&r.p.length===2){
    me.busy=true;
    try{
      if(r.type==='speaking'){quota(a);Object.assign(me,await grade(r.qs[0].q,{inlineData:{mimeType:'audio/mp4',data:String(b.audio||'')}}))}
      else me.score=r.qs.filter((q,i)=>Array.isArray(b.answers)&&b.answers[i]===q.right).length*20;
      a.xp=(a.xp||0)+Math.round(me.score/5);later();
      const bot=r.p.find(p=>p.bot);
      if(bot){
        if(r.type==='speaking'){const text=await gemini({contents:[{role:'user',parts:[{text:'Answer like an average student, 3 sentences: '+r.qs[0].q+' CEFR level: '+r.level}]}]},LITE);Object.assign(bot,{score:50+crypto.randomInt(36),note:clean(text,600)})}
        else bot.score=bot.plan.filter(Boolean).length*20;
      }
    }finally{me.busy=false}
  }
  if(b.action==='progress'&&r.type!=='speaking'&&Array.isArray(b.answers)&&r.p.length===2){
    const list=b.answers.slice(0,r.qs.length);
    me.prog={n:list.length,score:list.filter((x,i)=>x===r.qs[i].right).length*20};
  }
  // o'yin davomidagi holat; bot har 5 soniyada bitta savolga javob beradi
  const live=p=>{
    if(p.bot&&r.type!=='speaking'){const n=Math.min(5,Math.floor((now-p.t)/5000));return {n,score:p.plan.slice(0,n).filter(Boolean).length*20}}
    return p.score!==undefined?{n:r.qs.length,score:p.score}:p.prog||{n:0,score:0};
  };
  const done=r.p.length===2&&r.p.every(p=>p.score!==undefined);
  return {id:r.id,type:r.type,ready:r.p.length===2,done,mine:me.score!==undefined,questions:r.p.length===2?r.qs.map(q=>({q:q.q,options:q.options||[]})):[],players:r.p.map(p=>({name:p.name,me:p===me,score:done?p.score:0,live:live(p),note:done?p.note||'':''}))};
}

// ---------- Podkast subtitri ----------
// faqat ochiq internetdagi https manzillar (ichki tarmoqqa so'rov yubormaslik uchun)
async function publicUrl(u){
  const x=new URL(u);
  const list=x.protocol==='https:'?await require('dns').promises.lookup(x.hostname,{all:true}):[];
  if(!list.length||list.some(i=>i.family===4?/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(i.address):!/^[23]/.test(i.address)))throw new Fail(400,'Manzil noto\'g\'ri');
  return x.href;
}
async function transcribe(url){
  const MAX=4e6;let r;
  for(let hop=0;hop<8;hop++){
    r=await fetch(await publicUrl(url),{redirect:'manual',headers:{Range:'bytes=0-'+(MAX-1)},signal:AbortSignal.timeout(60000)});
    const next=r.headers.get('location');if(r.status<300||r.status>399||!next)break;url=new URL(next,url).href;
  }
  if(!r.ok)throw new Fail(502,'Audio yuklanmadi');
  const parts=[];let size=0;
  for await(const c of r.body){parts.push(c);size+=c.length;if(size>=MAX)break}
  const t=await gemini({contents:[{role:'user',parts:[{text:'Transcribe this audio. Return a JSON array of {"s":start time in seconds,"t":"one sentence"}.'},{inlineData:{mimeType:'audio/mpeg',data:Buffer.concat(parts).subarray(0,MAX).toString('base64')}}]}],generationConfig:{responseMimeType:'application/json'}},['gemini-3.5-flash-lite']);
  let list;try{list=JSON.parse(t)}catch(e){}
  if(!Array.isArray(list))throw new Fail(502,'Subtitr tayyor bo\'lmadi');
  return list.slice(0,300).map(x=>({s:Number(obj(x).s)||0,t:clean(obj(x).t,300)}));
}

// ---------- Sertifikat ----------
// foiz = tugatilgan darslar ulushi x birinchi urinishdagi aniqlik
function certificates(a){
  db.certs=db.certs||{};
  const done=new Set((a.p&&a.p.done)||[]),out=[];
  for(const c of db.courses){
    const keys=(Array.isArray(c.lessons)?c.lessons:[]).map(keyOf);if(!keys.length)continue;
    const marks=Object.entries(a.seen||{}).filter(([id])=>keys.includes(id.slice(0,id.lastIndexOf(':')))).map(([,v])=>v);
    const progress=keys.filter(k=>done.has(k)).length/keys.length,accuracy=marks.length?marks.reduce((x,y)=>x+y,0)/marks.length:1;
    const percent=Math.floor(progress*accuracy*100),tier=percent>=100?100:percent>=80?80:percent>=50?50:0;
    const course=clean(c.title||c.name||'Kurs',120),id=sha(a.id+':'+course).slice(0,16);
    if(tier){db.certs[id]={name:profile(a).name,course,percent,tier,day:new Date().toISOString().slice(0,10)};later()}
    out.push({course,percent,tier,id:tier?id:'',progress:Math.round(progress*100),accuracy:Math.round(accuracy*100)});
  }
  return out;
}
function certPage(c){
  const e=s=>String(s).replace(/[&<>"]/g,x=>'&#'+x.charCodeAt(0)+';');
  const color=c.tier===100?'#c99700':c.tier===80?'#6a3df0':'#1f8f75';
  return `<meta charset=utf-8><meta name=viewport content="width=device-width"><body style="margin:0;padding:16px;background:#f4f2fb;font-family:Georgia,serif;text-align:center"><div style="max-width:720px;margin:auto;background:#fff;border:10px double ${color};border-radius:18px;padding:36px 20px"><div style="letter-spacing:6px;color:${color}">MNEMO AI</div><h1>SERTIFIKAT</h1><h2 style="color:${color}">${e(c.name)}</h2><p>quyidagi kursni o‘zlashtirdi</p><h3>${e(c.course)}</h3><div style="font-size:56px;color:${color}">${c.percent}%</div><p>${c.tier}% daraja • ${c.day}</p></div>`;
}

// ---------- API ----------
async function handle(req,u,body){
  const route=req.method+' '+u.pathname,k=u.searchParams.get('k')||'';
  const json=()=>{try{return obj(JSON.parse(body||'{}'))}catch(e){throw new Fail(400,'JSON xato')}};
  switch(route){
    case 'POST /api/game':return {body:await game(needUser(req),json())};
    case 'GET /api/courses':return {body:db.courses,head:{'X-Version':db.version}};
    case 'PUT /api/courses':{
      needAdmin(req);
      let c;try{c=JSON.parse(body)}catch(e){throw new Fail(400,'JSON xato')}
      if(!Array.isArray(c)||!c.every(x=>x&&typeof x==='object'&&!Array.isArray(x)))throw new Fail(400,'Kurslar noto\'g\'ri');
      const v=req.headers['x-version'];
      if(v&&Number(v)!==db.version)return {status:409,head:{'X-Version':db.version}};
      backup();db.courses=c;db.version++;save();return {head:{'X-Version':db.version}};
    }
    case 'POST /api/login':{
      const exp=codes.get(body);codes.delete(body);
      if(!exp||exp<Date.now())throw new Fail(401,'Havola eskirgan');
      const token=rand();db.tokens=[...db.tokens.slice(-4),token];save();return {body:{token}};
    }
    case 'POST /api/auth/start':{
      for(const [n,p] of pending)if(p.exp<Date.now())pending.delete(n);
      if(pending.size>=2000)throw new Fail(429,'Birozdan keyin urinib ko\'ring');
      const name=await botUser(),nonce=rand(16),code=String(crypto.randomInt(1000,10000));
      pending.set(nonce,{code,exp:Date.now()+6e5});
      return {body:{nonce,code,link:`https://t.me/${name}?start=login_${nonce}`}};
    }
    case 'POST /api/auth/poll':{
      const {nonce}=json(),p=pending.get(nonce);
      if(!p||p.exp<Date.now())throw new Fail(410,'So\'rov eskirgan');
      if(!p.uid)return {status:202};
      pending.delete(nonce);
      const token=rand(),mine=Object.entries(db.sessions).filter(([,s])=>s.uid===p.uid).sort((a,b)=>a[1].ts-b[1].ts);
      mine.slice(0,-19).forEach(([h])=>delete db.sessions[h]);
      db.sessions[sha(token)]={uid:p.uid,ts:Date.now()};save();
      return {body:{token,user:profile(db.accounts[p.uid])}};
    }
    case 'POST /api/auth/logout':{delete db.sessions[sha(req.headers.authorization||'')];later();return {}}
    case 'POST /api/sync':{
      const a=needUser(req),b=json();
      a.p=merge(a.p||{},obj(b.state),a.ts?Math.ceil((Date.now()-a.ts)/1000)+120:360000);a.ts=Date.now();
      if(safeKey(b.legacy))delete db.users[b.legacy];
      later();return {body:state(a)};
    }
    case 'POST /api/stats':{ // eski ilova uchun
      const b=json(),id=String(b.id||'');
      if(!/^[\w-]{8,64}$/.test(id))throw new Fail(400,'id xato');
      const now=Date.now(),old=own(db.users,id);
      if(old&&now-old.ts<3000)return {};
      const max=old?old.secs+Math.ceil((now-old.ts)/1000)+120:360000;
      db.users[id]={name:clean(b.name,24),lessons:int(b.lessons,allLessons().length),secs:int(b.secs,max),streak:int(b.streak,5000),ts:now};
      later();return {};
    }
    case 'GET /api/leaderboard':return {body:board(userOf(req),u.searchParams.get('id'))};
    case 'GET /api/tests':return {body:{keys:Object.keys(db.tests).filter(x=>db.tests[x].questions.length)}};
    case 'GET /api/quiz':{
      const a=needUser(req),t=own(db.tests,k);
      if(!t)throw new Fail(404,'Bu darsda hali test yo\'q');
      const pick=shuffle([...t.questions]).slice(0,ASK);
      a.quiz={k,ids:pick.map(q=>q.id)};later();
      return {body:{pass:PASS,questions:pick.map(q=>({id:q.id,q:q.q,options:shuffle(q.options.map((text,i)=>({i,text})))}))}};
    }
    case 'POST /api/quiz':{
      const a=needUser(req),t=own(db.tests,k),given=obj(json().answers);
      if(!t||!a.quiz||a.quiz.k!==k)throw new Fail(409,'Testni qaytadan boshlang');
      const asked=a.quiz.ids.map(id=>t.questions.find(q=>q.id===id));
      if(asked.some(q=>!q))throw new Fail(409,'Test yangilangan, qaytadan boshlang');
      delete a.quiz;
      a.seen=a.seen||{};  // faqat birinchi urinish XP beradi
      for(const q of asked){const id=k+':'+q.id;if(!(id in a.seen)){a.seen[id]=own(given,q.id)===q.answer?1:0;a.xp=(a.xp||0)+a.seen[id]*10}}
      const review=asked.map(q=>({id:q.id,answer:q.answer,right:own(given,q.id)===q.answer,explain:q.explain}));
      const correct=review.filter(r=>r.right).length,score=Math.round(correct*100/asked.length);
      const old=own(a.tests,k)||{best:0,passed:false,tries:0};
      a.tests[k]={best:Math.max(old.best,score),passed:old.passed||score>=PASS,tries:old.tries+1};save();
      return {body:{score,correct,total:asked.length,passed:score>=PASS,result:a.tests[k],review}};
    }
    case 'GET /api/lesson/summary':{
      const a=needUser(req);findLesson(k);
      if(!own(db.ai,k))quota(a);
      return {body:{summary:await summary(k,'',false)}};
    }
    case 'POST /api/ai/chat':{const a=needUser(req),b=json();return {body:{text:await chat(a,String(b.k||''),b.messages)}}}
    case 'GET /api/admin/quiz':needAdmin(req);return {body:{questions:(own(db.tests,k)||{questions:[]}).questions}};
    case 'PUT /api/admin/quiz':{
      needAdmin(req);findLesson(k);
      const list=questions(json().questions);
      backup();if(list.length)db.tests[k]={questions:list,ts:Date.now()};else delete db.tests[k];
      save();return {body:{count:list.length}};
    }
    case 'POST /api/admin/draft':{needAdmin(req);const b=json();return {body:{questions:await draft(String(b.k||''),b.instructions)}}}
    case 'POST /api/admin/summary':{needAdmin(req);const b=json();return {body:{summary:await summary(String(b.k||''),b.instructions,true)}}}
  }
  return null;
}
const send=(res,status,data,type='application/json',head={})=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8',...head});res.end(data)};
http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x'),chunks=[];let size=0;
  const limit=u.pathname==='/api/courses'||u.pathname==='/api/admin/quiz'?8e6:u.pathname==='/api/sync'?2e6:u.pathname==='/api/game'?4e6:5e5;
  req.on('data',d=>{size+=d.length;if(size>limit)return req.destroy();chunks.push(d)});
  req.on('end',async()=>{
    try{
      if(u.pathname==='/cert'){
        const c=own(db.certs||{},u.searchParams.get('id')||'');
        return c?send(res,200,certPage(c),'text/html'):send(res,404,'Sertifikat topilmadi','text/plain');
      }
      if(u.pathname==='/live')return send(res,200,LIVE_PAGE,'text/html');
      if(u.pathname==='/game'){
        const c=(u.searchParams.get('c')||'').replace(/[^a-f0-9]/g,'');
        return send(res,200,`<meta name=viewport content="width=device-width"><script>location.href='minimo://game?c=${c}'</script><a href="minimo://game?c=${c}">O'yinga kirish</a>`,'text/html');
      }
      if(u.pathname==='/open'){
        const c=(u.searchParams.get('c')||'').replace(/[^a-f0-9]/g,'');
        return send(res,200,`<meta name=viewport content="width=device-width"><body style="text-align:center;padding:40px;font:20px sans-serif"><a href="minimo://admin?c=${c}">Minimo admin panelini ochish</a>`,'text/html');
      }
      const r=await handle(req,u,Buffer.concat(chunks).toString('utf8'));
      if(!r)return send(res,200,'Mnemo server ishlayapti','text/plain');
      send(res,r.status||200,JSON.stringify(r.body||{}),undefined,r.head);
    }catch(e){
      if(!(e instanceof Fail))console.log(e.stack||e.message);
      send(res,e.status||500,JSON.stringify({error:e instanceof Fail?e.message:'Server xatosi'}));
    }
  });
}).listen(PORT);
(async()=>{let offset=0;for(;;){try{
  const r=await tg('getUpdates',{offset,timeout:30,allowed_updates:['message','callback_query']});
  if(!r.ok)throw new Error(r.description);
  for(const x of r.result){offset=x.update_id+1;try{await onUpdate(x)}catch(e){console.log(e.message)}}
}catch(e){console.log(e.message);await new Promise(s=>setTimeout(s,3000))}}})();
