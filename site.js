// Ilova sayti, admin oynasi, baholar, APK yuklash va botdagi /start tugmalari
const fs=require('fs'),crypto=require('crypto'),{Readable,pipeline}=require('stream');
module.exports=({DATA_DIR,ADMIN_ID,HOST,userOf,api,social})=>{
  const DIR=DATA_DIR+'/site',FILE=DIR+'/site.json';fs.mkdirSync(DIR,{recursive:true});
  let db={title:'Mnemo AI',subtitle:'Xotirani kuchaytiring va birga o\'rganing',description:'Video darslar, xotira mashqlari, kunlik missiyalar, AI yordamchi va do\'stlar bilan reyting — hammasi bitta ilovada.',icon:'',shots:[],reviews:[],downloads:0};
  try{db={...db,...JSON.parse(fs.readFileSync(FILE))}}catch(e){if(e.code!=='ENOENT')throw e}
  const save=()=>{fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)};
  const rnd=()=>crypto.randomBytes(18).toString('hex'),tickets=new Map(),admins=new Map(),hits=new Map();
  const valid=(m,k)=>(m.get(k)||0)>Date.now();
  const adminLink=()=>{const t=rnd();tickets.set(t,Date.now()+3e5);return `https://${HOST}/admin#${t}`};
  const json=(res,s,b,h={})=>{res.writeHead(s,{'Content-Type':'application/json; charset=utf-8',...h});res.end(JSON.stringify(b))};
  const page=(res,f,type='text/html; charset=utf-8')=>{res.writeHead(200,{'Content-Type':type,'X-Content-Type-Options':'nosniff'});fs.createReadStream(f).pipe(res)};
  const raw=u=>u.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\//,'https://raw.githubusercontent.com/$1/');

  async function download(res){
    const u=raw(social.link());
    if(!u)return json(res,404,{error:'APK havolasi hali qo\'yilmagan'});
    const r=await fetch(u);
    if(!r.ok||String(r.headers.get('content-type')).startsWith('text/html')){if(r.body)r.body.cancel();return json(res,502,{error:'APK fayli ochilmadi'})}
    db.downloads++;save();
    const h={'Content-Type':'application/vnd.android.package-archive','Content-Disposition':'attachment; filename="MnemoAI.apk"'};
    if(r.headers.get('content-length')&&!r.headers.get('content-encoding'))h['Content-Length']=r.headers.get('content-length');
    res.writeHead(200,h);pipeline(Readable.fromWeb(r.body),res,()=>{});
  }
  function review(req,res,b){
    const stars=Number(b.stars);if(![1,2,3,4,5].includes(stars))return json(res,400,{error:'Yulduz tanlang'});
    const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress).split(',').pop().trim(),key=ip+new Date().toISOString().slice(0,10);
    const n=(hits.get(key)||0)+1;hits.set(key,n);if(n>5)return json(res,429,{error:'Bugun yetarlicha baho yubordingiz'});
    const uid=(/uid=([a-f0-9]{36})/.exec(req.headers.cookie||'')||[])[1]||rnd();
    db.reviews=db.reviews.filter(r=>r.uid!==uid);
    db.reviews.unshift({id:rnd(),uid,stars,name:String(b.name||'').trim().slice(0,40)||'Foydalanuvchi',text:String(b.text||'').trim().slice(0,500),ts:Date.now()});
    db.reviews=db.reviews.slice(0,2000);save();
    json(res,200,{},{'Set-Cookie':`uid=${uid}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax`});
  }
  function image(data){
    const d=Buffer.from(String(data||''),'base64'),ext=d[0]===0x89&&d[1]===0x50?'png':d[0]===0xff&&d[1]===0xd8?'jpg':'';
    if(!ext)return '';const f=rnd()+'.'+ext;fs.writeFileSync(DIR+'/'+f,d);return f;
  }
  const remove=f=>{if(f)try{fs.unlinkSync(DIR+'/'+f)}catch(e){}};
  // serverdagi Gemini ilova haqidagi faktlardan tavsif yozadi (saqlashni admin o'zi bosadi)
  const FACTS='Mnemo AI - Android ilova. Video darslar (ko\'rib coin yig\'iladi). Xotira mashqlari: sonlar, so\'zlar, kartalar, ismlar va yuzlar. Kunlik missiyalar, koinot xaritasi, streak. AI yordamchi: matn va ovoz bilan savol. Do\'stlar: chat, umumiy guruh, ovozli muloqot, obuna. Haftalik va oylik reyting. Ikonkalar bozori: 18 ta ikonka, har biri 100 coin. Kirish Telegram orqali.';
  async function write(res){
    const {GEMINI_API_KEY:key,GEMINI_BASE:base='https://generativelanguage.googleapis.com',CHAT_MODEL:model='gemini-3.5-flash-lite'}=process.env;
    const r=await fetch(`${base}/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},signal:AbortSignal.timeout(60000),
      body:JSON.stringify({contents:[{role:'user',parts:[{text:'Ilova do\'koni uchun o\'zbek tilida (lotin) to\'liq, jozibali tavsif yoz. 2500 belgidan oshmasin. Markdown belgilarisiz, bo\'limlarni emoji bilan boshla. Faqat shu faktlardan foydalan, yangi imkoniyat yoki raqam o\'ylab topma:\n'+FACTS}]}]})});
    const j=await r.json(),text=(j.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join('').trim();
    if(!r.ok||!text)throw new Error('ai '+r.status);
    json(res,200,{text:text.slice(0,3000)});
  }
  function admin(res,b){
    if(b.action==='ai')return write(res).catch(e=>{console.log(e.message);json(res,502,{error:'AI javob bermadi, qayta urinib ko\'ring'})});
    if(b.action==='link')return json(res,200,{apk:social.link()});
    if(b.action==='save'){
      const apk=String(b.apk||'').trim();
      if(apk&&!/^https:\/\/\S+$/.test(apk))return json(res,400,{error:'Havola https:// bilan boshlansin'});
      for(const k of ['title','subtitle','description'])db[k]=String(b[k]||'').slice(0,k==='description'?3000:100);
      social.setLink(apk);
    }else if(b.action==='image'){
      if(b.kind!=='icon'&&db.shots.length>=8)return json(res,400,{error:'Ko\'pi bilan 8 ta skrinshot'});
      const f=image(b.data);if(!f)return json(res,400,{error:'Faqat PNG yoki JPG'});
      if(b.kind==='icon'){remove(db.icon);db.icon=f}else db.shots.push(f);
    }else if(b.action==='delShot'&&db.shots.includes(b.f)){db.shots=db.shots.filter(f=>f!==b.f);remove(b.f)}
    else if(b.action==='delReview')db.reviews=db.reviews.filter(r=>r.id!==b.id);
    save();json(res,200,{});
  }
  const pub=()=>({...db,reviews:db.reviews.map(({uid,...r})=>r),ready:!!social.link()});

  return {
    handle(req,res){
      const p=req.url.split('?')[0],get=req.method==='GET';
      if(get&&(p==='/app'||(p==='/'&&String(req.headers.accept).includes('text/html'))))page(res,__dirname+'/site.html');
      else if(get&&p==='/admin')page(res,__dirname+'/site-admin.html');
      else if(get&&p==='/download')download(res).catch(e=>{console.log('apk',e.message);json(res,502,{error:'Yuklab bo\'lmadi'})});
      else if(get&&p.startsWith('/site-img/')){
        const f=p.slice(10);
        if(f==='icon'&&!db.icon)page(res,__dirname+'/site-icon.png','image/png');
        else{const n=f==='icon'?db.icon:f;
          if(/^[a-f0-9]{36}\.(png|jpg)$/.test(n)&&fs.existsSync(DIR+'/'+n))page(res,DIR+'/'+n,n.endsWith('png')?'image/png':'image/jpeg');
          else json(res,404,{error:'Topilmadi'})}
      }
      else if(get&&p==='/api/site')json(res,200,pub());
      else if(req.method==='POST'&&p.startsWith('/api/site/')){
        const chunks=[];let size=0;
        req.on('data',d=>{size+=d.length;if(size>8e6)return req.destroy();chunks.push(d)});
        req.on('end',()=>{try{
          const b=JSON.parse(Buffer.concat(chunks).toString()||'{}');
          if(p==='/api/site/review')return review(req,res,b);
          if(p==='/api/site/ticket'){const u=userOf(req);return u&&u.id===String(ADMIN_ID)?json(res,200,{url:adminLink()}):json(res,403,{error:'Faqat admin'})}
          if(p==='/api/site/login'){if(!valid(tickets,b.t))return json(res,403,{error:'Havola eskirgan'});tickets.delete(b.t);const s=rnd();admins.set(s,Date.now()+432e5);return json(res,200,{s})}
          if(p==='/api/site/admin')return valid(admins,req.headers['x-admin'])?admin(res,{...b}):json(res,403,{error:'Qaytadan kiring: botga /sayt yuboring'});
          json(res,404,{error:'Topilmadi'});
        }catch(e){console.log('site',e.message);json(res,400,{error:'Xato so\'rov'})}});
      }
      else return false;
      return true;
    },
    async onUpdate(x){
      const m=x.message;
      if(!m||!m.from||m.chat.type!=='private'||!HOST)return false;
      const boss=String(m.from.id)===String(ADMIN_ID);
      if(boss&&m.text==='/sayt'){await api('sendMessage',{chat_id:m.chat.id,text:'Sayt sozlamalari (havola 5 daqiqa ishlaydi):',reply_markup:{inline_keyboard:[[{text:'⚙️ Admin oynasini ochish',url:adminLink()}]]}});return true}
      if(!['/start','/start invite'].includes(m.text))return false;
      // ilovaga hali kirmagan adminning /start i server.js ga o'tadi
      if(boss){let s={};try{s=JSON.parse(fs.readFileSync(DATA_DIR+'/db.json')).sessions||{}}catch(e){}
        if(!Object.values(s).some(v=>String(v.uid)===String(m.from.id)))return false}
      const r=await api('sendMessage',{chat_id:m.chat.id,text:'👋 Mnemo AI ga xush kelibsiz!\n\nIlovani yuklagan bo\'lsangiz — «Ilovani ochish» tugmasini bosing.\nHali yuklamagan bo\'lsangiz — «Ilovani yuklab olish» tugmasini bosing.',
        reply_markup:{inline_keyboard:[[{text:'📱 Ilovani ochish',url:`https://${HOST}/back`}],[{text:'⬇️ Ilovani yuklab olish',url:`https://${HOST}/`}]]}});
      return !!r.ok;
    }
  };
};
