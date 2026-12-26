// Qisqa video: kuniga 1 ta, faqat shaxsiy chat, olingach yoki 24 soatda o'chadi
const fs=require('fs'),crypto=require('crypto');
module.exports=({DATA_DIR,userOf,social})=>{
  const DIR=DATA_DIR+'/video',LIST=DIR+'/list.json',MAX=15e6,ALL=200e6;fs.mkdirSync(DIR,{recursive:true});
  let db={files:{},day:{}};try{db=JSON.parse(fs.readFileSync(LIST))}catch(e){}
  const save=()=>fs.writeFileSync(LIST,JSON.stringify(db));
  const drop=id=>{fs.rmSync(DIR+'/'+id,{force:true});delete db.files[id]};
  const clean=()=>{for(const [id,f] of Object.entries(db.files))if(Date.now()-f.ts>864e5)drop(id);save()};
  setInterval(clean,36e5).unref();
  return (req,res)=>{
    const u=new URL(req.url,'http://x');if(u.pathname!=='/api/video')return false;
    const send=(s,b)=>{res.writeHead(s,{'Content-Type':'application/json'});res.end(JSON.stringify(b))};
    let user;try{user=userOf(req)}catch(e){console.log(e.message)}if(!user){send(401,{error:'Kiring'});return true}
    clean();
    const id=u.searchParams.get('id'),f=db.files[id];
    if(req.method==='POST'){
      const to=u.searchParams.get('to'),today=new Date(Date.now()+5*36e5).toISOString().slice(0,10),chunks=[];let size=0;
      if(!to||!social.can(user.id,to)){send(403,{error:'Yuborib bo\'lmaydi'});return true}
      if(db.day[user.id]===today){send(429,{error:'Kuniga faqat 1 ta video'});return true}
      req.on('data',d=>{size+=d.length;if(size>MAX)return req.destroy();chunks.push(d)});
      req.on('end',()=>{
        if(!size)return send(400,{error:'Video bo\'sh'});
        if(db.day[user.id]===today)return send(429,{error:'Kuniga faqat 1 ta video'});
        let used=Object.values(db.files).reduce((a,x)=>a+x.size,0);
        for(const [k,x] of Object.entries(db.files).sort((a,b)=>a[1].ts-b[1].ts)){if(used+size<=ALL)break;used-=x.size;drop(k)}
        const k=crypto.randomBytes(12).toString('hex');fs.writeFileSync(DIR+'/'+k,Buffer.concat(chunks));
        db.files[k]={to:String(to),size,ts:Date.now()};db.day[user.id]=today;save();send(200,{id:k});
      });
    }else if(!f||f.to!==String(user.id))send(404,{error:'Video o\'chirilgan'});
    else if(req.method==='DELETE'){drop(id);save();send(200,{})}
    else{res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':f.size});fs.createReadStream(DIR+'/'+id).pipe(res)}
    return true;
  };
};
