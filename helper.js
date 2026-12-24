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
    three:'Uch.',two:'Ikki.',one:'Bir.',end:'Vaqt tugadi. Ajoyib! Sekin turib, ishingizga qayting.'};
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
  function voice(k){
    // matn yoki ovoz o'zgarsa, yangi fayl yaratiladi
    const file=`${VOICE}/${k}-${sha(PHRASES[k]+LIVE_MODEL+TTS_VOICE).slice(0,10)}.wav`;
    if(fs.existsSync(file))return Promise.resolve(fs.readFileSync(file));
    if(!making.has(file))making.set(file,speak(PHRASES[k]).then(data=>{write(file,data);return data}).finally(()=>making.delete(file)));
    return making.get(file);
  }

  // ---- AI yordamchi ----
  const PERSONA='Sening isming Gulchapchap (Kuldirgich). Sen Mnemo AI ilovasidagi quvnoq, samimiy yordamchisan: xotira va o\'qish bo\'yicha yordam berasan, o\'rinli joyda yengil hazil qilasan. O\'zbek tilida (yoki foydalanuvchi tilida) qisqa va aniq javob ber. Bilmasang ochiq ayt.';
  async function chat(id,text,audio){
    const m=mem[id]=mem[id]||{history:[],notes:[],n:0};
    const parts=[];if(text)parts.push({text});if(audio)parts.push({inlineData:{mimeType:'audio/mp4',data:audio}},{text:'Bu foydalanuvchining ovozli xabari.'});
    const out=textOf(await gemini(CHAT_MODEL,{systemInstruction:{parts:[{text:PERSONA+'\n\nFoydalanuvchi haqida eslab qolinganlar:\n'+(m.notes.join('\n')||'-')+
        '\n\nFaqat JSON qaytar: {"reply":"javob","heard":"ovozli xabar matni yoki bo\'sh","remember":"keyin ham kerak bo\'ladigan muhim fakt (maqsad, qiziqish, qiyinchilik) yoki bo\'sh. Parol, karta, sog\'liq kabi shaxsiy sirlarni yozma"}'}]},
      contents:[...m.history.slice(-16).map(h=>({role:h.role,parts:[{text:h.text}]})),{role:'user',parts}],generationConfig:{responseMimeType:'application/json'}}));
    let j;try{j=parse(out)}catch(e){j={reply:out}}
    const reply=String(j.reply||'').slice(0,4000),said=text||String(j.heard||'').slice(0,2000)||'🎤 Ovozli xabar';
    if(!reply)throw new Error('bo\'sh javob');
    if(mem[id]!==m)return {reply,said}; // shu orada tozalangan
    m.history=[...m.history,{role:'user',text:said},{role:'model',text:reply}].slice(-40);
    if(j.remember)m.notes.push(String(j.remember).slice(0,200));
    // bir necha so'rovda bir eslatmalar saralanadi
    if(++m.n%10===0&&m.notes.length>12){
      try{const keep=parse(textOf(await gemini(CHAT_MODEL,{contents:[{role:'user',parts:[{text:'Quyidagi eslatmalardan eng muhim va takrorlanmaydigan ko\'pi bilan 10 tasini JSON massiv qilib qaytar:\n'+JSON.stringify(m.notes)}]}],generationConfig:{responseMimeType:'application/json'}})));
        if(Array.isArray(keep))m.notes=keep.slice(0,10).map(String)}catch(e){m.notes=m.notes.slice(-12)}
    }
    write(MEM,mem);return {reply,said};
  }

  const LIVE=`<meta name=viewport content="width=device-width,initial-scale=1"><body style="margin:0;background:linear-gradient(#fff,#ffe4f1);color:#3a2350;font:17px sans-serif;text-align:center;padding:28px 20px">
<div id=orb style="width:120px;height:120px;border-radius:60px;margin:auto;background:radial-gradient(circle at 35% 30%,#ffc9e4,#c58bff);transition:transform .15s"></div><h3>Gulchapchap bilan ovozli suhbat</h3><p id=s>Ulanmoqda…</p><script>
const s=document.getElementById('s'),orb=document.getElementById('orb');
(async()=>{try{
const t=new URLSearchParams(location.hash.slice(1)).get('t'),mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
const inp=new AudioContext({sampleRate:16000}),out=new AudioContext({sampleRate:24000});let at=0,playing=[];
const ws=new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token='+encodeURIComponent(t));ws.binaryType='arraybuffer';
ws.onopen=()=>ws.send(JSON.stringify({setup:{model:'models/__MODEL__',generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:'__VOICE__'}}}},systemInstruction:{parts:[{text:__PERSONA__}]}}}));
ws.onclose=()=>s.textContent='Suhbat tugadi';
ws.onmessage=e=>{const m=JSON.parse(typeof e.data=='string'?e.data:new TextDecoder().decode(e.data));
if(m.setupComplete){s.textContent='Gapiring, eshityapman 🎧';const p=inp.createScriptProcessor(4096,1,1);inp.createMediaStreamSource(mic).connect(p);p.connect(inp.destination);
p.onaudioprocess=a=>{if(ws.readyState!=1)return;const f=a.inputBuffer.getChannelData(0),b=new Uint8Array(Int16Array.from(f,v=>Math.max(-1,Math.min(1,v))*32767).buffer);orb.style.transform='scale('+(1+Math.min(.3,Math.max(...f)))+')';ws.send(JSON.stringify({realtimeInput:{audio:{data:btoa(String.fromCharCode(...b)),mimeType:'audio/pcm;rate=16000'}}}))}}
const c=m.serverContent;if(!c)return;if(c.interrupted){playing.forEach(x=>x.stop());playing=[];at=0}
for(const part of c.modelTurn&&c.modelTurn.parts||[]){if(!part.inlineData)continue;const b=Uint8Array.from(atob(part.inlineData.data),x=>x.charCodeAt(0)),pcm=new Int16Array(b.buffer),buf=out.createBuffer(1,pcm.length,24000);buf.getChannelData(0).set(Float32Array.from(pcm,v=>v/32768));const n=out.createBufferSource();n.buffer=buf;n.connect(out.destination);at=Math.max(at,out.currentTime);n.start(at);at+=buf.duration;playing.push(n);n.onended=()=>playing=playing.filter(x=>x!==n)}}
}catch(e){s.textContent='Xato: '+e.message}})();
</script>`.replace('__MODEL__',LIVE_MODEL).replace('__VOICE__',TTS_VOICE).replace('__PERSONA__',JSON.stringify(PERSONA));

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
    if(path==='/api/helper/history')return json(res,200,{history:(mem[id]||{}).history||[]});
    if(path==='/api/helper/new'&&req.method==='POST'){if(mem[id]){mem[id]={history:[],notes:mem[id].notes,n:mem[id].n};write(MEM,mem)}return json(res,200,{})}
    if(path==='/api/helper/clear'&&req.method==='POST'){delete mem[id];write(MEM,mem);return json(res,200,{})}
    if(path==='/api/helper/chat'&&req.method==='POST'){
      const text=String(body.text||'').trim().slice(0,2000),audio=String(body.audio||'');
      if(!text&&!audio)return json(res,400,{error:'Savol yozing'});
      if(busy.has(id))return json(res,429,{error:'Oldingi javob hali kelmadi'});
      if(!quota(id))return json(res,429,{error:'Bugungi AI limiti tugadi'});
      busy.add(id);try{return json(res,200,await chat(id,text,audio))}finally{busy.delete(id)}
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
