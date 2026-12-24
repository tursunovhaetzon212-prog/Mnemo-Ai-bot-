// Aktiv seanslar, botdagi "Siz allaqachon ilovadasiz", AI yordamchi (matn, ovoz, jonli suhbat) va taymer ovozi.
const fs=require('fs'),crypto=require('crypto');
module.exports=({DATA_DIR,ADMIN_ID,HOST,userOf,tg})=>{
  const {GEMINI_API_KEY:KEY,GEMINI_BASE='https://generativelanguage.googleapis.com',CHAT_MODEL='gemini-3.5-flash-lite',
    LIVE_MODEL='gemini-3.8-live',TTS_VOICE='Kore',AI_DAILY=40}=process.env;
  const realFetch=global.fetch;
  const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
  const load=(f,d)=>{try{return JSON.parse(fs.readFileSync(f))}catch(e){if(e.code==='ENOENT')return d;throw e}};
  const write=(f,v)=>{fs.writeFileSync(f+'.tmp',typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v));fs.renameSync(f+'.tmp',f)};
  const MEM=DATA_DIR+'/helper.json',DEV=DATA_DIR+'/devices.json',VOICE=DATA_DIR+'/voice';
  fs.mkdirSync(VOICE,{recursive:true});
  const mem=load(MEM,{}),devices=load(DEV,{}),used=new Map(),busy=new Set();

  // server.js xotirasidagi bazani ushlab olamiz (u db.json ni ishga tushganda o'qiydi)
  let db=null;const parse=JSON.parse;
  JSON.parse=function(){const r=parse.apply(this,arguments);if(!db&&r&&Array.isArray(r.courses)&&Array.isArray(r.tokens)){db=r;JSON.parse=parse}return r};
  const sessions=()=>(db&&db.sessions)||load(DATA_DIR+'/db.json',{}).sessions||{};

  const quota=id=>{if(String(id)===String(ADMIN_ID))return true;const day=new Date().toISOString().slice(0,10);let u=used.get(id);if(!u||u.day!==day)used.set(id,u={day,n:0});return ++u.n<=Number(AI_DAILY)};
  async function gemini(model,body){
    if(!KEY)throw new Error('GEMINI_API_KEY yo\'q');
    const r=await realFetch(`${GEMINI_BASE}/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':KEY},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(model+' '+r.status+' '+((j.error&&j.error.message)||''));
    return (j.candidates&&j.candidates[0]&&j.candidates[0].content&&j.candidates[0].content.parts)||[];
  }
  const textOf=parts=>parts.filter(p=>p.text&&!p.thought).map(p=>p.text).join('').trim();

  // ---- Taymer ovozi: 3.8 live bir marta o'qiydi, serverda saqlanadi ----
  const PHRASES={
    eye:'Ko\'z dami. Boshingizni ko\'taring va olti metrdan uzoqqa yigirma soniya qarab turing. Ko\'zingizni bo\'sh qo\'yib, erkin pirpirating.',
    nap:'Yigirma besh daqiqalik uyqu. Qulay joylashing, ko\'zingizni yuming va yelkalaringizni bo\'shashtiring. Burundan sekin nafas oling. Vaqt tugaganda uyg\'otaman.',
    m5:'Besh daqiqalik dam. O\'rningizdan turing, bo\'yin va yelkalaringizni sekin aylantiring va bir stakan suv iching.',
    m10:'O\'n daqiqalik dam. Biroz yuring, kerishing va derazadan uzoqqa qarang. Telefonni chetga qo\'ying.',
    go:'Taymer boshlandi. Diqqat bilan davom eting.',three:'Uch.',two:'Ikki.',one:'Bir.',end:'Vaqt tugadi. Ajoyib! Sekin turib, ishingizga qayting.'};
  const wav=(pcm,rate)=>{const h=Buffer.alloc(44);h.write('RIFF',0);h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);
    h.writeUInt32LE(rate,24);h.writeUInt32LE(rate*2,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(pcm.length,40);return Buffer.concat([h,pcm])};
  const speak=text=>new Promise((done,fail)=>{
    if(!KEY)return fail(new Error('GEMINI_API_KEY yo\'q'));
    if(!globalThis.WebSocket)return fail(new Error('Node 22 kerak (WebSocket yo\'q)'));
    const ws=new WebSocket(GEMINI_BASE.replace(/^http/,'ws')+'/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key='+KEY);
    ws.binaryType='arraybuffer';
    const chunks=[];let rate=24000,over=false;
    const finish=e=>{if(over)return;over=true;clearTimeout(t);try{ws.close()}catch(x){}e?fail(e):done(wav(Buffer.concat(chunks),rate))};
    const t=setTimeout(()=>finish(new Error('live javob bermadi')),40000);
    ws.onopen=()=>ws.send(JSON.stringify({setup:{model:'models/'+LIVE_MODEL,generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:TTS_VOICE}}}},
      systemInstruction:{parts:[{text:'Sen o\'zbek diktorisan. Berilgan matnni aynan, hech narsa qo\'shmasdan va javob bermasdan, mayin, sokin va iliq ayol ovozida o\'qib ber.'}]}}}));
    ws.onmessage=e=>{let m;try{m=parse(typeof e.data==='string'?e.data:Buffer.from(e.data).toString())}catch(x){return}
      if(m.setupComplete)ws.send(JSON.stringify({realtimeInput:{text:'O\'qib bering: '+text}}));
      const c=m.serverContent;if(!c)return;
      for(const p of (c.modelTurn&&c.modelTurn.parts)||[])if(p.inlineData){chunks.push(Buffer.from(p.inlineData.data,'base64'));rate=Number((/rate=(\d+)/.exec(p.inlineData.mimeType)||[])[1])||rate}
      if(c.turnComplete)finish(chunks.length?null:new Error('ovoz kelmadi'))};
    ws.onerror=()=>finish(new Error('live ulanmadi'));
    ws.onclose=e=>finish(new Error('live yopildi '+((e&&e.reason)||'')));
  });
  const making=new Map();
  function voice(k,text){
    // matn yoki ovoz o'zgarsa, yangi fayl yaratiladi
    text=text||PHRASES[k];
    const file=`${VOICE}/${k}-${sha(text+LIVE_MODEL+TTS_VOICE).slice(0,16)}.wav`;
    if(fs.existsSync(file))return Promise.resolve(fs.readFileSync(file));
    if(!making.has(file))making.set(file,speak(text).then(data=>{write(file,data);return data}).finally(()=>making.delete(file)));
    return making.get(file);
  }

  // ---- AI yordamchi ----
  const PERSONA='Sening isming Gulchapchap (Kuldirgich). Sen Mnemo AI ilovasining yordamchi agentisan: quvnoq va samimiy ustoz. '+
    'FAQAT shu mavzularda gaplash: mnemonika va xotira, o\'qish usullari, foydalanuvchining maqsadlari, rejalari va intizomi, ingliz tilini o\'rgatish, ilovadan foydalanish. '+
    'Boshqa mavzu so\'ralsa, bir jumla bilan muloyim rad et va mnemonika yoki maqsadga qaytar. Foydalanuvchining maqsadini so\'rab, eslatib tur. '+
    'Uning xatolarini va noto\'g\'ri xulosalarini sezsang, muloyim tushuntirib, to\'g\'risini o\'rgat. O\'zbek tilida qisqa va aniq javob ber.';
  const ENGLISH=' HOZIR "FAQAT INGLIZ TILI" REJIMI: faqat ingliz tilida sodda gapir, xatolarini tuzat.';
  const SCREENS=['courses','exercises','mission','downloads','profile','users','rating','group','chats'];
  const fresh=()=>({id:crypto.randomBytes(6).toString('hex'),title:'Yangi chat',history:[],ts:Date.now()});
  function box(id){
    let m=mem[id];
    if(!m){m=mem[id]={chats:[fresh()],notes:[],n:0,english:false};m.cur=m.chats[0].id}
    if(!m.chats){const c=fresh();c.history=m.history||[];delete m.history;m.chats=[c];m.cur=c.id}
    return m;
  }
  const current=m=>m.chats.find(c=>c.id===m.cur)||m.chats[0];
  function add(c,user,model){
    if(c.title==='Yangi chat')c.title=user.slice(0,40);
    c.history=[...c.history,{role:'user',text:user},{role:'model',text:model}].slice(-60);c.ts=Date.now();
  }
  async function chat(id,text,audio,context,replyTo){
    const m=box(id),c=current(m);
    const parts=[];if(replyTo)parts.push({text:'(Foydalanuvchi shu gapingga javob yozyapti: "'+replyTo+'")'});
    if(text)parts.push({text});if(audio)parts.push({inlineData:{mimeType:'audio/mp4',data:audio}},{text:'Bu foydalanuvchining ovozli xabari.'});
    const out=textOf(await gemini(CHAT_MODEL,{systemInstruction:{parts:[{text:PERSONA+(m.english?ENGLISH:'')+
        '\n\nIlovadagi holati: '+(context||'-')+'\nXotirangdagi qaydlar:\n'+(m.notes.join('\n')||'-')+
        '\n\nFaqat JSON qaytar: {"reply":"javob","heard":"ovozli xabar matni yoki bo\'sh","remember":"keyin kerak bo\'ladigan fakt: maqsad, qilgan xatosi, chiqargan xulosasi, qiyinchiligi; bo\'lmasa bo\'sh. Parol, karta, sog\'liq kabi sirlarni yozma",'+
        '"title":"shu suhbat mavzusining 2-4 so\'zli qisqa nomi",'+
        '"english":true yoki false (faqat foydalanuvchi ingliz tili rejimini yoqish/o\'chirishni so\'rasa, aks holda null),'+
        '"action":null yoki {"type":"timer","kind":"eye|nap|m5|m10|custom","minutes":son} yoki {"type":"open","screen":"'+SCREENS.join('|')+'"} (faqat so\'ralganda)}'}]},
      contents:[...c.history.slice(-20).map(h=>({role:h.role,parts:[{text:h.text}]})),{role:'user',parts}],generationConfig:{responseMimeType:'application/json'}}));
    let j;try{j=parse(out)}catch(e){j={reply:out}}
    const reply=String(j.reply||'').slice(0,4000),said=text||String(j.heard||'').slice(0,2000)||'🎤 Ovozli xabar';
    if(!reply)throw new Error('bo\'sh javob');
    const action=j.action&&typeof j.action==='object'&&['timer','open'].includes(j.action.type)?j.action:null;
    if(typeof j.english==='boolean')m.english=j.english;
    if(mem[id]!==m)return {reply,said,english:m.english,action}; // shu orada tozalangan
    add(c,said,reply);
    if(!c.named&&j.title){c.title=String(j.title).slice(0,40);c.named=true}
    if(j.remember)m.notes.push(String(j.remember).slice(0,200));
    // bir necha so'rovda bir eslatmalar saralanadi
    if(++m.n%10===0&&m.notes.length>15){
      try{const keep=parse(textOf(await gemini(CHAT_MODEL,{contents:[{role:'user',parts:[{text:'Quyidagi qaydlardan eng muhim va takrorlanmaydigan ko\'pi bilan 12 tasini JSON massiv qilib qaytar:\n'+JSON.stringify(m.notes)}]}],generationConfig:{responseMimeType:'application/json'}})));
        if(Array.isArray(keep))m.notes=keep.slice(0,12).map(String)}catch(e){m.notes=m.notes.slice(-15)}
    }
    write(MEM,mem);return {reply,said,english:m.english,action};
  }

  // nomlanmagan chatga (masalan, ovozli suhbat) mazmuniga qarab nom beriladi
  async function nameChat(c){
    if(c.named||!c.history.length)return;
    try{const t=textOf(await gemini(CHAT_MODEL,{contents:[{role:'user',parts:[{text:'Quyidagi suhbat mavzusiga 2-4 so\'zli qisqa o\'zbekcha nom ber. Faqat nomni yoz.\n'+c.history.slice(0,4).map(h=>h.text.slice(0,300)).join('\n')}]}]})).replace(/["*#\n]/g,' ').trim().slice(0,40);
      if(t){c.title=t;c.named=true;write(MEM,mem)}}catch(e){console.log('title',e.message)}
  }

  // ---- Daftar uchun konspekt ----
  const NOTES=DATA_DIR+'/notes.json',notes=load(NOTES,{});
  const ytId=l=>(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/.exec(l.youtube||'')||[])[1];
  const keyOf=l=>ytId(l)||(/(?:\/d\/|id=)([\w-]{20,})/.exec(l.drive||'')||[])[1]||l.title||'';
  async function notebook(k,id){
    if(Object.prototype.hasOwnProperty.call(notes,k))return notes[k];
    const all=(db&&db.courses||[]).flatMap(c=>Array.isArray(c.lessons)?c.lessons:[]),l=all.find(x=>keyOf(x)===k);
    if(!l)return null;
    if(!quota(id))throw new Error('limit');
    const have=db.ai&&db.ai[k]&&db.ai[k].summary,yt=ytId(l);
    if(!have&&!yt&&!l.about)return null;
    const ask='Shu dars bo\'yicha o\'quvchi DAFTARGA yozishi kerak bo\'lgan narsalarnigina yoz: asosiy qoidalar, ta\'riflar, formulalar, qadamlar. Barchasi bo\'lsin, ortiqcha gap, kirish, xulosa, vaqt belgilari va misol hikoyalar bo\'lmasin. O\'zbek tilida. Sarlavha "## " bilan, har band "- " bilan qisqa.\n\nDars: '+(l.title||'')+'\nTushuntirish: '+(l.about||'-')+(have?'\n\nDARS MATNI:\n'+have:'');
    const parts=!have&&yt?[{file_data:{file_uri:'https://www.youtube.com/watch?v='+yt}},{text:ask}]:[{text:ask}];
    const t=textOf(await gemini(CHAT_MODEL,{contents:[{role:'user',parts}],...(!have&&yt?{generationConfig:{mediaResolution:'MEDIA_RESOLUTION_LOW'}}:{})}));
    if(!t)throw new Error('bo\'sh');
    notes[k]=t;write(NOTES,notes);return t;
  }

  const TOOLS=[{functionDeclarations:[
    {name:'timer',description:'Taymer qo\'yish',parameters:{type:'OBJECT',properties:{kind:{type:'STRING',enum:['eye','nap','m5','m10','custom']},minutes:{type:'NUMBER'}},required:['kind']}},
    {name:'open',description:'Ilovada bo\'limni ochish',parameters:{type:'OBJECT',properties:{screen:{type:'STRING',enum:SCREENS}},required:['screen']}},
    {name:'english',description:'Faqat ingliz tili rejimini yoqish yoki o\'chirish',parameters:{type:'OBJECT',properties:{on:{type:'BOOLEAN'}},required:['on']}}]}];
  const LIVE=`<meta name=viewport content="width=device-width,initial-scale=1,user-scalable=no"><style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}html,body{margin:0;height:100%;overflow:hidden;background:linear-gradient(#fff,#ffe8f3);color:#3a2350;font:15px sans-serif;user-select:none}
body{display:flex;flex-direction:column}#log{display:none;flex:1;overflow-y:auto;padding:8px 12px}
.m{padding:9px 13px;border-radius:18px;margin:0 40px 8px 0;background:#fff;white-space:pre-wrap;box-shadow:0 2px 8px #c58bff22}.u{margin:0 0 8px 40px;background:linear-gradient(90deg,#b983ff,#ff86be);color:#fff}
#stage{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;touch-action:none}
#orb{position:relative;width:190px;height:190px;transition:width .35s,height .35s}
#orb i{position:absolute;inset:0;border-radius:46% 54% 52% 48%/50% 46% 54% 50%;background:conic-gradient(#9ec5ff,#c9a7ff,#ffafcf,#ffd59e,#aee9c0,#9ec5ff);animation:spin 9s linear infinite;opacity:.55;transition:transform .09s}
#orb i:nth-child(2){animation-duration:6s;animation-direction:reverse;opacity:.6}#orb i:nth-child(3){inset:17%;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#e3b8ff 45%,#ff8cc0);opacity:1;animation:breathe 3.2s ease-in-out infinite}
@keyframes spin{to{rotate:360deg}}@keyframes breathe{50%{scale:1.07}}
#grip{width:42px;height:5px;border-radius:3px;background:#c9a7ff;margin-top:34px;opacity:.6}
#s{min-height:20px;margin-top:14px;color:#8b3fd6;text-align:center;padding:0 20px}
body.chat #log{display:block}body.chat #stage{flex:none;padding:6px 0 4px}body.chat #orb{width:76px;height:76px}body.chat #grip{order:-1;margin:0 0 10px}body.chat #s{margin-top:4px}
</style><div id=log></div><div id=stage><div id=orb><i></i><i></i><i></i></div><div id=grip></div><div id=s></div></div><script>
const h=new URLSearchParams(location.hash.slice(1)),dictate=h.get('mode')==='dictate',log=document.getElementById('log'),s=document.getElementById('s'),stage=document.getElementById('stage'),rings=document.querySelectorAll('#orb i');
const bottom=()=>{log.scrollTop=log.scrollHeight};
const bubble=(t,me)=>{const d=document.createElement('div');d.className='m'+(me?' u':'');d.textContent=t;log.appendChild(d);bottom();return d};
let english=false;
if(!dictate){const j=JSON.parse(App.history());english=j.english;j.history.slice(-30).forEach(x=>bubble(x.text,x.role==='user'))}
// dumaloqni pastga sursangiz chat ochiladi, tepaga sursangiz yana o'rtaga qaytadi
let y0=null;
stage.addEventListener('pointerdown',e=>{y0=e.clientY;stage.setPointerCapture(e.pointerId)});
stage.addEventListener('pointerup',e=>{if(y0===null)return;const d=e.clientY-y0;y0=null;if(d>40)document.body.className='chat';else if(d<-40)document.body.className='';bottom()});
let you=null,ai=null,said='',level=0,speaker=null;
const done=()=>{if(!dictate&&you&&ai)App.turn(you.textContent,ai.textContent);you=ai=null};
(async()=>{try{
const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
const inp=new AudioContext({sampleRate:16000}),out=new AudioContext({sampleRate:24000});let at=0,playing=[];
speaker=out.createAnalyser();speaker.fftSize=256;speaker.connect(out.destination);const wave=new Uint8Array(256);
// dumaloq sizning va AI ovoziga qarab qimirlaydi
(function move(){speaker.getByteTimeDomainData(wave);let v=0;for(const x of wave)v=Math.max(v,Math.abs(x-128)/128);v=Math.min(1,Math.max(v,level)*1.8);
rings[0].style.transform='scale('+(1+v*.34)+')';rings[1].style.transform='scale('+(1+v*.2)+')';level*=.88;requestAnimationFrame(move)})();
const ws=new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token='+encodeURIComponent(h.get('t')));ws.binaryType='arraybuffer';
ws.onopen=()=>ws.send(JSON.stringify({setup:{model:'models/__MODEL__',generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'__VOICE__'}}}},inputAudioTranscription:{},outputAudioTranscription:{},
...(dictate?{systemInstruction:{parts:[{text:'You are a silent transcriber. Reply only with a very short "mm".'}]}}:{tools:__TOOLS__,systemInstruction:{parts:[{text:__PERSONA__+(english?__ENGLISH__:'')}]}})}}));
ws.onclose=()=>s.textContent='Suhbat tugadi';
ws.onmessage=e=>{const m=JSON.parse(typeof e.data=='string'?e.data:new TextDecoder().decode(e.data));
if(m.setupComplete){if(dictate)App.ready();const p=inp.createScriptProcessor(1024,1,1);inp.createMediaStreamSource(mic).connect(p);p.connect(inp.destination);
p.onaudioprocess=a=>{if(ws.readyState!=1)return;const f=a.inputBuffer.getChannelData(0);let top=0;for(const v of f)top=Math.max(top,Math.abs(v));level=Math.max(level,top);
const b=new Uint8Array(Int16Array.from(f,v=>Math.max(-1,Math.min(1,v))*32767).buffer);ws.send(JSON.stringify({realtimeInput:{audio:{data:btoa(String.fromCharCode(...b)),mimeType:'audio/pcm;rate=16000'}}}))}}
if(m.toolCall){ws.send(JSON.stringify({toolResponse:{functionResponses:m.toolCall.functionCalls.map(f=>{App.action(JSON.stringify({...f.args,type:f.name}));return {id:f.id,name:f.name,response:{ok:true}}})}}))}
const c=m.serverContent;if(!c)return;
if(c.inputTranscription&&c.inputTranscription.text){if(dictate){said+=c.inputTranscription.text;App.dictate(said.trim())}else{if(ai)done();you=you||bubble('',true);you.textContent+=c.inputTranscription.text;bottom()}}
if(dictate)return;
if(c.outputTranscription&&c.outputTranscription.text){ai=ai||bubble('',false);ai.textContent+=c.outputTranscription.text;bottom()}
if(c.interrupted){playing.forEach(x=>x.stop());playing=[];at=0;done()}
for(const part of c.modelTurn&&c.modelTurn.parts||[]){if(!part.inlineData)continue;const b=Uint8Array.from(atob(part.inlineData.data),x=>x.charCodeAt(0)),pcm=new Int16Array(b.buffer),buf=out.createBuffer(1,pcm.length,24000);buf.getChannelData(0).set(Float32Array.from(pcm,v=>v/32768));const n=out.createBufferSource();n.buffer=buf;n.connect(speaker);at=Math.max(at,out.currentTime);n.start(at);at+=buf.duration;playing.push(n);n.onended=()=>playing=playing.filter(x=>x!==n)}
if(c.turnComplete)done()}
}catch(e){s.textContent='Xato: '+e.message;if(dictate)App.fail(e.message)}})();
</script>`.replace('__MODEL__',LIVE_MODEL).replace('__VOICE__',TTS_VOICE).replace('__TOOLS__',()=>JSON.stringify(TOOLS)).replace('__PERSONA__',()=>JSON.stringify(PERSONA)).replace('__ENGLISH__',()=>JSON.stringify(ENGLISH));

  const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))};
  async function api(req,res,u,body,user){
    const path=u.pathname,id=user.id,mine=sha(req.headers.authorization||'');
    if(path==='/api/sessions'&&req.method==='GET'){
      const device=String(u.searchParams.get('device')||'').slice(0,60);
      if(device){devices[mine]={device,seen:Date.now()};write(DEV,devices)}
      return json(res,200,{sessions:Object.entries(sessions()).filter(([,s])=>s.uid===id).map(([h,s])=>({id:h.slice(0,16),current:h===mine,device:(devices[h]||{}).device||'Noma\'lum qurilma',ts:s.ts,seen:(devices[h]||{}).seen||s.ts})).sort((a,b)=>b.current-a.current||b.seen-a.seen)});
    }
    if(path==='/api/sessions/remove'&&req.method==='POST'){
      if(!db)return json(res,503,{error:'Server hali tayyor emas'});
      for(const [h,s] of Object.entries(db.sessions||{}))if(s.uid===id&&h.slice(0,16)===body.id){delete db.sessions[h];delete devices[h]}
      write(DATA_DIR+'/db.json',db);write(DEV,devices);return json(res,200,{});
    }
    if(path==='/api/helper/voice'){
      const k=u.searchParams.get('k');if(!Object.prototype.hasOwnProperty.call(PHRASES,k))return json(res,404,{error:'Topilmadi'});
      const data=await voice(k);res.writeHead(200,{'Content-Type':'audio/wav'});return res.end(data);
    }
    if(path==='/api/helper/history'){const m=box(id),c=current(m);return json(res,200,{history:c.history,english:m.english,chat:c.id})}
    if(path==='/api/helper/chats'){const m=box(id);await Promise.all(m.chats.filter(c=>!c.named&&c.history.length).slice(-3).map(nameChat));return json(res,200,{current:m.cur,chats:[...m.chats].sort((a,b)=>b.ts-a.ts).map(c=>({id:c.id,title:c.title,ts:c.ts,count:c.history.length}))})}
    if(path==='/api/helper/open'&&req.method==='POST'){const m=box(id);if(m.chats.some(c=>c.id===body.id)){m.cur=body.id;write(MEM,mem)}return json(res,200,{})}
    if(path==='/api/helper/new'&&req.method==='POST'){const m=box(id);if(current(m).history.length){const c=fresh();m.chats=[...m.chats,c].slice(-30);m.cur=c.id;write(MEM,mem)}return json(res,200,{})}
    if(path==='/api/helper/clear'&&req.method==='POST'){delete mem[id];write(MEM,mem);return json(res,200,{})}
    if(path==='/api/helper/english'&&req.method==='POST'){box(id).english=!!body.on;write(MEM,mem);return json(res,200,{})}
    if(path==='/api/helper/turn'&&req.method==='POST'){
      const u=String(body.user||'').trim().slice(0,2000),r=String(body.model||'').trim().slice(0,4000);
      if(u&&r){const c=current(box(id));add(c,u,r);write(MEM,mem);nameChat(c)}return json(res,200,{});
    }
    if(path==='/api/helper/say'&&req.method==='POST'){
      const text=String(body.text||'').trim().slice(0,1500);
      if(!text)return json(res,400,{error:'Matn yo\'q'});
      if(!quota(id))return json(res,429,{error:'Bugungi AI limiti tugadi'});
      const data=await voice('say',text);res.writeHead(200,{'Content-Type':'audio/wav'});return res.end(data);
    }
    if(path==='/api/helper/notes'){
      const t=await notebook(String(u.searchParams.get('k')||''),id);
      return t?json(res,200,{summary:t}):json(res,404,{error:'Bu darsni AI ko\'ra olmaydi: YouTube havolasi yoki tushuntirish kerak'});
    }
    if(path==='/api/helper/chat'&&req.method==='POST'){
      const text=String(body.text||'').trim().slice(0,2000),audio=String(body.audio||'');
      if(!text&&!audio)return json(res,400,{error:'Savol yozing'});
      if(busy.has(id))return json(res,429,{error:'Oldingi javob hali kelmadi'});
      if(!quota(id))return json(res,429,{error:'Bugungi AI limiti tugadi'});
      busy.add(id);try{return json(res,200,await chat(id,text,audio,String(body.context||'').slice(0,800),String(body.replyTo||'').slice(0,500)))}finally{busy.delete(id)}
    }
    if(path==='/api/helper/live'&&req.method==='POST'){
      if(!quota(id))return json(res,429,{error:'Bugungi AI limiti tugadi'});
      const r=await realFetch(GEMINI_BASE+'/v1beta/auth_tokens',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':KEY},body:JSON.stringify({uses:1,expireTime:new Date(Date.now()+6e5).toISOString(),newSessionExpireTime:new Date(Date.now()+12e4).toISOString()})});
      const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error('live '+r.status);
      return json(res,200,{token:j.name});
    }
    return json(res,404,{error:'Topilmadi'});
  }

  return {
    // true qaytsa, so'rov shu yerda bajariladi
    handle(req,res){
      const u=new URL(req.url,'http://x');
      if(u.pathname==='/helper/live'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(LIVE);return true}
      if(!u.pathname.startsWith('/api/helper/')&&!u.pathname.startsWith('/api/sessions'))return false;
      let user;try{user=userOf(req)}catch(e){console.log(e.message)}
      if(!user){json(res,401,{error:'Telegram orqali kiring'});return true}
      const chunks=[];let size=0;
      req.on('data',d=>{size+=d.length;if(size>3e6)return req.destroy();chunks.push(d)});
      req.on('end',async()=>{try{const s=Buffer.concat(chunks).toString();await api(req,res,u,(s&&parse(s))||{},user)}
        catch(e){console.log('helper',e.message);json(res,502,{error:'AI hozir javob bermadi, qayta urinib ko\'ring'})}});
      return true;
    },
    // akkaunti ilovada ochiq odam /start bossa
    async onUpdate(x){
      const m=x.message;
      if(!m||!m.from||m.chat.type!=='private'||m.text!=='/start'||!HOST)return false;
      if(!Object.values(sessions()).some(s=>s.uid===String(m.from.id)))return false;
      await tg('sendMessage',{chat_id:m.chat.id,text:'✅ Siz allaqachon ilovadasiz.',reply_markup:{inline_keyboard:[[{text:'📱 Ilovani ochish',url:`https://${HOST}/back`}]]}});
      return true;
    }
  };
};
