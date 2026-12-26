// Railway volume (DATA_DIR) -> Google Drive, arxivsiz: "Mnemo Backup/Malumotlar/..." va "Mnemo Backup/APK/MnemoAI.apk".
// Har 5 daqiqada tekshiradi, faqat o'zgargan fayllarni yuklaydi.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DATA_DIR='/data',GDRIVE_CLIENT_ID:ID,GDRIVE_CLIENT_SECRET:SECRET,GDRIVE_REFRESH_TOKEN:REFRESH,
  BOT_TOKEN,ADMIN_ID,TG_BASE='https://api.telegram.org',
  GOOGLE_API='https://www.googleapis.com',GOOGLE_TOKEN_URL='https://oauth2.googleapis.com/token'}=process.env;
const FOLDER='Mnemo Backup',DAY=864e5,EVERY=Number(process.env.BACKUP_EVERY_MS)||300000,DIR_TYPE='application/vnd.google-apps.folder';
let busy=false,warned=0,apkChecked=0;

async function call(url,opt={}){
  const r=await fetch(url,opt);
  if(!r.ok)throw new Error(r.status+' '+(await r.text()).slice(0,300));
  return r;
}
async function auth(){
  const r=await call(GOOGLE_TOKEN_URL,{method:'POST',body:new URLSearchParams(
    {client_id:ID,client_secret:SECRET,refresh_token:REFRESH,grant_type:'refresh_token'})});
  return {Authorization:'Bearer '+(await r.json()).access_token};
}
async function list(H,q){
  const all=[];let pageToken='';
  do{
    const j=await (await call(GOOGLE_API+'/drive/v3/files?'+new URLSearchParams(
      {q,pageSize:'1000',fields:'nextPageToken,files(id,name,description,appProperties,parents)',...(pageToken&&{pageToken})}),{headers:H})).json();
    all.push(...j.files);pageToken=j.nextPageToken||'';
  }while(pageToken);
  return all;
}
const json=H=>({...H,'Content-Type':'application/json'});
const esc=s=>s.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const trash=(H,id)=>call(GOOGLE_API+'/drive/v3/files/'+id,{method:'PATCH',headers:json(H),body:JSON.stringify({trashed:true})});

async function folder(H,name,parent,cache){
  const key=(parent||'')+'/'+name;
  if(cache.has(key))return cache.get(key);
  let [d]=await list(H,`name='${esc(name)}' and mimeType='${DIR_TYPE}' and trashed=false`+(parent?` and '${parent}' in parents`:''));
  if(!d)d=await (await call(GOOGLE_API+'/drive/v3/files',{method:'POST',headers:json(H),
    body:JSON.stringify({name,mimeType:DIR_TYPE,...(parent&&{parents:[parent]})})})).json();
  cache.set(key,d.id);return d.id;
}

// yangi fayl yaratadi yoki mavjudini yangilaydi
async function upload(H,old,meta,body){
  const start=await call(GOOGLE_API+'/upload/drive/v3/files'+(old?'/'+old.id:'')+'?uploadType=resumable',
    {method:old?'PATCH':'POST',headers:json(H),body:JSON.stringify(meta)});
  await call(start.headers.get('location'),{method:'PUT',body});
}

function files(){
  return fs.readdirSync(DATA_DIR,{recursive:true}).map(f=>f.split(path.sep).join('/'))
    .filter(f=>!/\.tmp$|\.apk\.|^lost\+found|^video(\/|$)|^backup-\d+\.json$/.test(f))
    .filter(f=>{try{return fs.statSync(DATA_DIR+'/'+f).isFile()}catch(e){return false}});
}

// admin qo'ygan havoladagi APK'ni Drive'ga ko'chiradi (soatiga bir marta yoki havola o'zgarsa)
async function apk(H,root,cache){
  let link='';try{link=JSON.parse(fs.readFileSync(DATA_DIR+'/social.json')).link||''}catch(e){}
  if(!link)return;
  const dir=await folder(H,'APK',root,cache);
  const [old]=await list(H,`name='MnemoAI.apk' and '${dir}' in parents and trashed=false`);
  const from=sha(link);
  if(old&&old.appProperties?.from===from&&Date.now()-apkChecked<36e5)return;
  const id=(/drive\.google\.com\/(?:file\/d\/|.*[?&]id=)([\w-]{20,})/.exec(link)||[])[1];
  const url=id?`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`
    :link.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\//,'https://raw.githubusercontent.com/$1/');
  const data=Buffer.from(await (await call(url)).arrayBuffer());
  if(data.subarray(0,2).toString()!=='PK')throw new Error('APK havolasi APK fayl bermadi');
  const sum=sha(data);
  if(old?.appProperties?.sum!==sum||old.appProperties.from!==from){
    await upload(H,old,{name:'MnemoAI.apk',appProperties:{sum,from},...(!old&&{parents:[dir]})},data);
    console.log('backup APK OK');
  }
  apkChecked=Date.now();
}

async function run(){
  if(busy)return;busy=true;
  try{
    const H=await auth(),cache=new Map();
    const root=await folder(H,FOLDER,null,cache);
    const base=await folder(H,'Malumotlar',root,cache);
    const known=new Map((await list(H,"appProperties has { key='mnemo' and value='1' } and trashed=false"))
      .map(f=>[f.description,f]));
    const local=files();
    let sent=0;
    for(const rel of local){
      let data;try{data=fs.readFileSync(DATA_DIR+'/'+rel)}catch(e){continue}
      const sum=sha(data),old=known.get(rel);
      if(old?.appProperties?.sum===sum)continue;
      const parts=rel.split('/'),name=parts.pop();
      let dir=base;for(const p of parts)dir=await folder(H,p,dir,cache);
      await upload(H,old,{name,appProperties:{mnemo:'1',sum},...(!old&&{description:rel,parents:[dir]})},data);
      sent++;
    }
    // serverda o'chgan fayllar Drive savatiga; yarmidan ko'pi yo'qolsa, tegilmaydi
    const here=new Set(local),gone=[...known.values()].filter(f=>!here.has(f.description));
    if(gone.length>5&&gone.length>known.size/2)console.log('DIQQAT: ko\'p fayl yo\'qolgan, Drive nusxasi saqlab qolindi');
    else for(const f of gone)await trash(H,f.id);
    // yuklash muvaffaqiyatli tugagach, eski .tar.gz arxivlar butunlay o'chiriladi
    if(local.length)for(const f of await list(H,`'${root}' in parents and trashed=false`))
      if(/^railway-.*\.tar\.gz$/.test(f.name))await call(GOOGLE_API+'/drive/v3/files/'+f.id,{method:'DELETE',headers:H});
    if(sent)console.log('backup OK:',sent,'ta fayl');
    await apk(H,root,cache);
  }catch(e){
    console.log('backup XATO:',e.message);
    if(BOT_TOKEN&&ADMIN_ID&&Date.now()-warned>DAY){warned=Date.now();
      fetch(`${TG_BASE}/bot${BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:ADMIN_ID,text:'⚠️ Backup ishlamadi: '+e.message.slice(0,500)})}).catch(()=>{});}
  }finally{busy=false;}
}

if(ID&&SECRET&&REFRESH){
  setTimeout(run,Number(process.env.BACKUP_DELAY_MS)||60000).unref();
  setInterval(run,EVERY).unref();
}else console.log('backup o\'chiq: GDRIVE_* o\'zgaruvchilari yo\'q');
