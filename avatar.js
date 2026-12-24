// Profil rasmini tasdiqlash. server.js o'zgarmaydi: package.json da "node -r ./avatar.js server.js"
// Ilova rasm yuboradi -> bot adminga yuboradi -> admin Drive havolasini REPLY qiladi yoki rad etadi.
const http=require('http'),fs=require('fs'),crypto=require('crypto');
const {BOT_TOKEN,ADMIN_ID,DATA_DIR='/data',TG_BASE='https://api.telegram.org',
  DRIVE_BASE='https://drive.google.com'}=process.env;
const LIMIT=300000,PER_DAY=5;
const FILE=DATA_DIR+'/avatars.json';
const realFetch=global.fetch;

const readJson=(f,d)=>{try{return JSON.parse(fs.readFileSync(f))}catch(e){if(e.code==='ENOENT')return d;throw e}};
fs.mkdirSync(DATA_DIR,{recursive:true});
const list=readJson(FILE,{});
const save=()=>{fs.writeFileSync(FILE+'.tmp',JSON.stringify(list));fs.renameSync(FILE+'.tmp',FILE)};
const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
const api=(method,body)=>realFetch(`${TG_BASE}/bot${BOT_TOKEN}/${method}`,{method:'POST',signal:AbortSignal.timeout(45000),
  ...(body instanceof FormData?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}).then(r=>r.json());

// server.js login paytida sessiyani darrov db.json ga yozadi
function userOf(req){
  const db=readJson(DATA_DIR+'/db.json',{});
  const s=(db.sessions||{})[sha(req.headers.authorization||'')];
  const a=s&&(db.accounts||{})[s.uid];
  if(!a)return null;
  return {id:String(a.id),name:String((a.p&&a.p.name&&a.p.name[0])||a.tgName||'Talaba').slice(0,40)};
}

async function upload(user,body){
  let image;try{image=String(JSON.parse(body).image||'')}catch(e){return [400,{error:'JSON xato'}]}
  const data=Buffer.from(image,'base64');
  if(data.length<100||data.length>LIMIT||data[0]!==0xff||data[1]!==0xd8)return [400,{error:'Rasm noto\'g\'ri yoki juda katta'}];
  const old=list[user.id]||{},hash=sha(image),day=new Date().toISOString().slice(0,10);
  if(old.status==='pending'&&old.hash===hash)return [200,{status:'pending'}];
  const n=old.day===day?old.n:0;
  if(n>=PER_DAY&&user.id!==String(ADMIN_ID))return [429,{error:'Bugun juda ko\'p rasm yuborildi, ertaga urinib ko\'ring'}];
  const rev=crypto.randomBytes(4).toString('hex');
  const form=new FormData();
  form.append('chat_id',String(ADMIN_ID));
  form.append('photo',new Blob([data],{type:'image/jpeg'}),'avatar.jpg');
  form.append('caption',`🖼 Profil rasmi\nO'quvchi: ${user.name}\nID: ${user.id}\n\nTasdiqlash: rasmni Drive'ga yuklang va havolasini shu xabarga JAVOB (reply) qilib yuboring.`);
  form.append('reply_markup',JSON.stringify({inline_keyboard:[[{text:'❌ Rad etish',callback_data:`avr:${user.id}:${rev}`}]]}));
  const r=await api('sendPhoto',form);
  if(!r.ok){console.log('sendPhoto',r.description);return [503,{error:'Rasm adminga yuborilmadi'}]}
  list[user.id]={status:'pending',url:old.url||'',msg:r.result.message_id,rev,hash,day,n:n+1};save();
  return [200,{status:'pending'}];
}

// true qaytsa, bu xabar rasmga tegishli edi
async function onUpdate(x){
  const q=x.callback_query,m=x.message;
  if(q&&String(q.data).startsWith('avr:')){
    const [,uid,rev]=q.data.split(':'),a=list[uid];
    let text='Bu rasm eskirgan.';
    if(String(q.from.id)===String(ADMIN_ID)&&a&&a.rev===rev&&a.status==='pending'){a.status='rejected';save();text='❌ Rad etildi.'}
    await api('answerCallbackQuery',{callback_query_id:q.id,text});
    if(q.message&&text!=='Bu rasm eskirgan.')await api('editMessageCaption',{chat_id:q.message.chat.id,message_id:q.message.message_id,caption:text});
    return true;
  }
  const to=m&&m.reply_to_message;
  if(!to||!to.photo||!m.from||String(m.from.id)!==String(ADMIN_ID)||m.chat.type!=='private')return false;
  if(!/Profil rasmi/.test(to.caption||''))return false;
  const say=text=>api('sendMessage',{chat_id:m.chat.id,text,reply_to_message_id:m.message_id});
  const uid=Object.keys(list).find(k=>list[k].msg===to.message_id),a=uid&&list[uid];
  if(!a||a.status!=='pending'){await say('Bu rasm eskirgan yoki allaqachon hal qilingan.');return true}
  const id=(/(?:\/d\/|id=)([\w-]{20,})/.exec(m.text||'')||[])[1];
  if(!id){await say('Drive havolasi topilmadi. Rasm xabariga javob qilib havolani yuboring.');return true}
  // havola "hamma uchun" ochiqligini tekshiramiz
  let open=false;
  try{const r=await realFetch(`${DRIVE_BASE}/thumbnail?id=${id}&sz=w200`,{signal:AbortSignal.timeout(15000)});
    open=r.ok&&String(r.headers.get('content-type')).startsWith('image/')}catch(e){console.log('drive',e.message)}
  if(!open){await say('Rasm ochilmadi. Drive\'da "Havolasi bor har kim" ruxsatini bering va havolani qayta yuboring.');return true}
  // tekshiruv paytida o'quvchi yangi rasm yuborgan bo'lishi mumkin
  if(list[uid].msg!==to.message_id){await say('O\'quvchi yangi rasm yuborgan, o\'shanga javob bering.');return true}
  list[uid].status='approved';list[uid].url=`https://drive.google.com/file/d/${id}/view`;save();
  await say('✅ Saqlandi. Rasm o\'quvchining profiliga biriktirildi.');
  return true;
}

// ---- server.js ga ulanish ----
const social=require('./social.js')({DATA_DIR,ADMIN_ID,photoOf:id=>(list[id]&&list[id].url)||''});
const helper=require('./helper.js')({DATA_DIR,ADMIN_ID,HOST:process.env.RAILWAY_PUBLIC_DOMAIN,userOf,tg:api});
const createServer=http.createServer;
const call=require('./call.js')({userOf,social,photoOf:id=>(list[id]&&list[id].url)||''});
social.live=call.count;
// Har akkauntning coin, foiz, streak va natijalari alohida faylda (ilova birlashtirib yuboradi)
const STATES=DATA_DIR+'/state';
fs.mkdirSync(STATES,{recursive:true});
function state(req,res){
  const send=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))};
  let user;
  try{user=userOf(req)}catch(e){console.log(e.message);return send(500,{error:'Server xatosi'})}
  if(!user||!/^\d+$/.test(user.id))return send(401,{error:'Telegram orqali kiring'});
  const file=STATES+'/'+user.id+'.json';
  if(req.method==='GET'){try{return send(200,{state:readJson(file,{})})}catch(e){console.log(e.message);return send(500,{error:'Server xatosi'})}}
  if(req.method!=='PUT')return send(405,{error:'Noto\'g\'ri so\'rov'});
  const chunks=[];let size=0;
  req.on('data',d=>{size+=d.length;if(size>3e6)return req.destroy();chunks.push(d)});
  req.on('end',()=>{try{
    const st=JSON.parse(Buffer.concat(chunks).toString()).state;
    if(!st||typeof st!=='object'||Array.isArray(st))return send(400,{error:'JSON xato'});
    fs.writeFileSync(file+'.tmp',JSON.stringify(st));fs.renameSync(file+'.tmp',file);send(200,{});
  }catch(e){console.log(e.message);send(400,{error:'JSON xato'})}});
}
http.createServer=handler=>{const server=createServer.call(http,(req,res)=>{
  if(helper.handle(req,res))return;
  if(req.url.split('?')[0]==='/api/state')return state(req,res);
  if(req.url.startsWith('/api/social/')){
    let user;
    try{user=userOf(req)}catch(e){console.log(e.message)}
    if(!user){res.writeHead(401,{'Content-Type':'application/json'});return res.end('{"error":"Telegram orqali kiring"}')}
    return social(req,res,user);
  }
  if(req.url.split('?')[0]!=='/api/avatar')return handler(req,res);
  const send=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(body))};
  let user;
  try{user=userOf(req)}catch(e){console.log(e.message);return send(500,{error:'Server xatosi'})}
  if(!user)return send(401,{error:'Telegram orqali kiring'});
  if(req.method==='GET'){const a=list[user.id];return send(200,a?{status:a.status,url:a.url}:{status:'none'})}
  if(req.method!=='POST')return send(405,{error:'Noto\'g\'ri so\'rov'});
  const chunks=[];let size=0;
  req.on('data',d=>{size+=d.length;if(size>LIMIT*1.5)return req.destroy();chunks.push(d)});
  req.on('end',async()=>{try{send(...await upload(user,Buffer.concat(chunks).toString()))}catch(e){console.log(e.message);send(500,{error:'Server xatosi'})}});
});server.on('upgrade',call.upgrade);return server};
// ilovada seansi yo'q odam /start bossa: yuklab olish va ochish tugmalari
async function guest(x){
  const m=x.message,url=social.link(),host=process.env.RAILWAY_PUBLIC_DOMAIN;
  if(!url||!m||!m.from||m.chat.type!=='private'||!['/start','/start invite'].includes(m.text)||String(m.from.id)===String(ADMIN_ID))return false;
  const sessions=readJson(DATA_DIR+'/db.json',{}).sessions||{};
  if(Object.values(sessions).some(s=>String(s.uid)===String(m.from.id)))return false;
  const keys=[[{text:'⬇️ Ilovani yuklab olish',url}]];
  if(host)keys.push([{text:'📱 Ilovani ochish',url:`https://${host}/back`}]);
  const r=await api('sendMessage',{chat_id:m.chat.id,text:'👋 Mnemo AI ga xush kelibsiz!\n\nAgar ilovani hali yuklab olmagan bo\'lsangiz, «Ilovani yuklab olish» tugmasini bosing.\nYuklab bo\'lgan bo\'lsangiz, «Ilovani ochish» tugmasini bosing.',reply_markup:{inline_keyboard:keys}});
  if(!r.ok)console.log('start',r.description);
  return !!r.ok;
}
global.fetch=async(url,opts)=>{
  const r=await realFetch(url,opts);
  if(!String(url).endsWith('/getUpdates'))return r;
  const j=await r.json();
  if(j.ok)for(let i=0;i<j.result.length;i++){
    const x=j.result[i];
    try{if(await onUpdate(x)||await helper.onUpdate(x)||await guest(x))j.result[i]={update_id:x.update_id}}catch(e){console.log('avatar',e.message)}
  }
  return new Response(JSON.stringify(j),{status:r.status});
};
