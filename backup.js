// Railway volume (DATA_DIR) -> Google Drive. Har 5 daqiqada tekshiradi; fayllar o'zgargan bo'lsa
// yangi arxiv yuklab, eskisini o'chiradi.
const fs=require('fs'),os=require('os'),crypto=require('crypto'),{execFile}=require('child_process');
const {DATA_DIR='/data',GDRIVE_CLIENT_ID:ID,GDRIVE_CLIENT_SECRET:SECRET,GDRIVE_REFRESH_TOKEN:REFRESH,
  BOT_TOKEN,ADMIN_ID,TG_BASE='https://api.telegram.org',
  GOOGLE_API='https://www.googleapis.com',GOOGLE_TOKEN_URL='https://oauth2.googleapis.com/token'}=process.env;
const FOLDER='Mnemo Backup',DAY=864e5,EVERY=Number(process.env.BACKUP_EVERY_MS)||300000,DIR_TYPE='application/vnd.google-apps.folder';
let busy=false,warned=0;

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
const list=async(H,q)=>(await (await call(GOOGLE_API+'/drive/v3/files?'+new URLSearchParams(
  {q,orderBy:'createdTime desc',pageSize:'100',fields:'files(id,name,size,appProperties)'}),{headers:H})).json()).files;
const json=H=>({...H,'Content-Type':'application/json'});

const pack=out=>new Promise((ok,no)=>execFile('tar',['-czf',out,'--exclude=*.tmp','--exclude=*.apk.*','--exclude=lost+found','-C',DATA_DIR,'.'],
  e=>!e||e.code===1?ok():no(e))); // 1 = arxivlash paytida fayl o'zgargan

// fayl nomlari va mazmunidan "barmoq izi": o'zgarmasa, qayta yuklanmaydi
function print(){
  const h=crypto.createHash('sha256');
  for(const f of fs.readdirSync(DATA_DIR,{recursive:true}).sort()){
    if(/\.tmp$|\.apk\.|^lost\+found|^backup-\d+\.json$/.test(f))continue;
    try{const p=DATA_DIR+'/'+f;if(fs.statSync(p).isFile())h.update(f+'\0').update(fs.readFileSync(p));}catch(e){}
  }
  return h.digest('hex');
}

async function run(){
  if(busy)return;busy=true;
  const tmp=os.tmpdir()+'/mnemo-backup.tar.gz';
  try{
    const sum=print();
    const H=await auth();
    let [dir]=await list(H,`name='${FOLDER}' and mimeType='${DIR_TYPE}' and trashed=false`);
    if(!dir)dir=await (await call(GOOGLE_API+'/drive/v3/files',{method:'POST',headers:json(H),
      body:JSON.stringify({name:FOLDER,mimeType:DIR_TYPE})})).json();
    const inDir=`'${dir.id}' in parents and trashed=false`;
    const old=await list(H,inDir);
    if(old[0]&&old[0].appProperties?.sum===sum)return;

    await pack(tmp);
    const size=fs.statSync(tmp).size;
    const name='railway-'+new Date().toISOString().slice(0,19).replace(/:/g,'-')+'.tar.gz';
    const start=await call(GOOGLE_API+'/upload/drive/v3/files?uploadType=resumable',{method:'POST',headers:json(H),
      body:JSON.stringify({name,parents:[dir.id],appProperties:{sum}})});
    await call(start.headers.get('location'),{method:'PUT',headers:{'Content-Length':String(size)},
      body:fs.createReadStream(tmp),duplex:'half'});
    console.log('backup OK:',name,(size/1048576).toFixed(1)+' MB');

    // yangi arxiv keskin kichrayib ketsa (ma'lumot yo'qolgan bo'lishi mumkin), eskisi o'chirilmaydi
    if(old[0]&&size<Number(old[0].size)/2){console.log('DIQQAT: arxiv keskin kichraydi, eskisi saqlab qolindi');return;}
    for(const f of old)
      await call(GOOGLE_API+'/drive/v3/files/'+f.id,{method:'DELETE',headers:H});
  }catch(e){
    console.log('backup XATO:',e.message);
    if(BOT_TOKEN&&ADMIN_ID&&Date.now()-warned>DAY){warned=Date.now();
      fetch(`${TG_BASE}/bot${BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:ADMIN_ID,text:'⚠️ Backup ishlamadi: '+e.message.slice(0,500)})}).catch(()=>{});}
  }finally{busy=false;fs.rmSync(tmp,{force:true});}
}

if(ID&&SECRET&&REFRESH){
  setTimeout(run,Number(process.env.BACKUP_DELAY_MS)||60000).unref();
  setInterval(run,EVERY).unref();
}else console.log('backup o\'chiq: GDRIVE_* o\'zgaruvchilari yo\'q');
