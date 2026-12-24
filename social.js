// Asosiy oynasi: foydalanuvchilar, reyting, obuna, umumiy guruh, shaxsiy xabarlar.
// Shaxsiy xabar qabul qiluvchi telefoniga yetib borgach serverdan o'chiriladi.
const fs=require('fs');
module.exports=({DATA_DIR,ADMIN_ID,photoOf})=>{
  const FILE=DATA_DIR+'/social.json';
  let db={users:{},group:[],inbox:{},seq:0};
  try{db=JSON.parse(fs.readFileSync(FILE))}catch(e){if(e.code!=='ENOENT')throw e}
  const save=()=>{fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)};
  const nextN=()=>db.seq=Math.max(db.seq+1,Date.now());
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)?o[k]:undefined;
  const text=s=>String(s||'').replace(/[\u0000-\u0008\u000b-\u001f]/g,'').trim().slice(0,1000);
  const int=v=>Math.max(0,Math.min(1e7,Math.floor(Number(v)||0)));
  const isAdmin=id=>String(id)===String(ADMIN_ID);
  const recent=new Map(),seen=new Map(); // seen: guruhni oxirgi ochgan vaqt (xabar o'qilgani uchun)
  const PIC=n=>DATA_DIR+'/gphoto_'+Number(n)+'.jpg';
  const drop=m=>{if(m.img)try{fs.unlinkSync(PIC(m.n))}catch(e){}};
  // hafta (dushanbadan) va oy kalitlari, Dushanbe vaqti (UTC+5)
  const keys=()=>{const d=new Date(Date.now()+5*3600e3);return {week:'w'+Math.floor((Math.floor(d.getTime()/864e5)+3)/7),month:'m'+d.getUTCFullYear()+'-'+d.getUTCMonth()}};
  // davr boshidagi coin: davr ichida topilgani = hozirgi - boshlang'ich
  const roll=(u,start)=>{const k=keys();for(const p of ['week','month'])if(!u[p]||u[p].key!==k[p])u[p]={key:k[p],base:start}};
  const gain=(u,p)=>p==='all'?u.coins:u[p]&&u[p].key===keys()[p]?Math.max(0,u.coins-u[p].base):0;
  const tooFast=id=>{const now=Date.now(),a=(recent.get(id)||[]).filter(t=>now-t<60000);a.push(now);recent.set(id,a);return a.length>20};
  const me=user=>{
    let u=own(db.users,user.id);
    if(!u)u=db.users[user.id]={lessons:0,streak:0,coins:0,follows:[],blocked:[],seen:0};
    u.name=user.name;return u;
  };
  const score=u=>u.lessons*20+u.streak*10+u.coins;
  function card(id,viewer,ranks){
    const u=db.users[id],v=db.users[viewer];
    return {id,name:u.name,lessons:u.lessons,streak:u.streak,coins:u.coins,score:score(u),rank:ranks.get(id),
      followers:Object.values(db.users).filter(x=>x.follows.includes(id)).length,following:u.follows.length,
      followed:v.follows.includes(id),blocked:v.blocked.includes(id),self:id===viewer,
      online:!u.blocked.includes(viewer)&&Date.now()-u.seen<120000,seen:u.blocked.includes(viewer)?0:u.seen,photo:photoOf(id),admin:isAdmin(id)};
  }
  const ranking=()=>{const ids=Object.keys(db.users).sort((a,b)=>score(db.users[b])-score(db.users[a]));return {ids,ranks:new Map(ids.map((id,i)=>[id,i+1]))}};

  function run(method,path,query,body,user){
    const u=me(user);if(path!=='inbox')u.seen=Date.now(); // fon tekshiruvi onlayn hisoblanmaydi
    if(method==='POST'&&path==='me'){const fresh=!u.week&&!u.coins;roll(u,fresh?int(body.coins):u.coins);u.lessons=int(body.lessons);u.streak=int(body.streak);u.coins=int(body.coins);save();return [200,{}]}
    if(path==='link'){ // ilovani yuklab olish havolasi, faqat admin o'zgartiradi
      if(method==='GET'){const h=process.env.RAILWAY_PUBLIC_DOMAIN,site=h&&db.link?'https://'+h+'/':db.link||'';return [200,{url:isAdmin(user.id)?db.link||'':site,site}]}
      if(!isAdmin(user.id))return [403,{error:'Faqat admin o\'zgartira oladi'}];
      const url=String(body.url||'').trim();
      if(url&&!(/^https?:\/\/[^\s]+\.[^\s]+$/.test(url)&&url.length<=500))return [400,{error:'Havola https:// bilan boshlanishi kerak'}];
      db.link=url;save();return [200,{url}];
    }
    if(method==='GET'&&path==='users'&&query.get('period')){
      const p=['week','month'].includes(query.get('period'))?query.get('period'):'all';
      const ids=Object.keys(db.users).sort((a,b)=>gain(db.users[b],p)-gain(db.users[a],p)||db.users[b].coins-db.users[a].coins);
      const ranks=new Map(ids.map((id,i)=>[id,i+1])),item=id=>({...card(id,user.id,ranks),value:gain(db.users[id],p)});
      return [200,{period:p,total:ids.length,me:item(user.id),users:ids.slice(0,60).map(item)}];
    }
    if(method==='GET'&&path==='users'){
      const q=String(query.get('q')||'').toLowerCase(),{ids,ranks}=ranking();
      return [200,{total:ids.length,me:card(user.id,user.id,ranks),users:ids.filter(id=>db.users[id].name.toLowerCase().includes(q)).slice(0,5000).map(id=>card(id,user.id,ranks))}];
    }
    if(method==='GET'&&path==='user'){
      const id=String(query.get('id'));
      if(!own(db.users,id))return [404,{error:'Foydalanuvchi topilmadi'}];
      return [200,{user:card(id,user.id,ranking().ranks)}];
    }
    if(method==='GET'&&path==='follows'){
      const id=String(query.get('id'));
      if(!own(db.users,id))return [404,{error:'Foydalanuvchi topilmadi'}];
      const ids=query.get('type')==='following'?db.users[id].follows:Object.keys(db.users).filter(k=>db.users[k].follows.includes(id));
      const {ranks}=ranking();return [200,{users:ids.filter(k=>own(db.users,k)).map(k=>card(k,user.id,ranks))}];
    }
    if(method==='POST'&&(path==='follow'||path==='block')){
      const id=String(body.id);
      if(!own(db.users,id)||id===user.id)return [404,{error:'Foydalanuvchi topilmadi'}];
      const key=path==='follow'?'follows':'blocked',set=new Set(u[key]);
      body.on?set.add(id):set.delete(id);u[key]=[...set];save();return [200,{}];
    }
    if(method==='GET'&&path==='group'){
      seen.set(user.id,Date.now());
      const k=Object.keys(db.users),week=k.slice().sort((a,b)=>gain(db.users[b],'week')-gain(db.users[a],'week'));
      const top=week[0]&&gain(db.users[week[0]],'week')>0?week[0]:'';
      const read=m=>[...seen].some(([id,t])=>id!==user.id&&t>=m.ts);
      const online=k.filter(id=>Date.now()-db.users[id].seen<120000);
      return [200,{call:handle.live(),total:k.length,online:online.length,admin:isAdmin(user.id),pin:db.pin||null,
        faces:[...online,...k.filter(id=>!online.includes(id))].slice(0,3).map(id=>({name:db.users[id].name,photo:photoOf(id)})),
        messages:db.group.filter(m=>!u.blocked.includes(m.from)).map(m=>{const s=own(db.users,m.from),mine=m.from===user.id;
          return {n:m.n,from:m.from,name:(s||m).name,text:m.text,ts:m.ts,img:!!m.img,mine,read:mine&&read(m),streak:s?s.streak:0,top:m.from===top,photo:photoOf(m.from),canDelete:mine||isAdmin(user.id)}})}];
    }
    if(method==='POST'&&path==='group'){
      const t=text(body.text),img=typeof body.img==='string'?Buffer.from(body.img,'base64'):null;
      if(!t&&!img)return [400,{error:'Xabar bo\'sh'}];
      if(img&&!(img[0]===0xff&&img[1]===0xd8))return [400,{error:'Faqat rasm yuborish mumkin'}];
      if(tooFast(user.id))return [429,{error:'Juda tez yozyapsiz, biroz kuting'}];
      const n=nextN();if(img)fs.writeFileSync(PIC(n),img);
      db.group.push({n,from:user.id,name:user.name,text:t,ts:Date.now(),...(img?{img:1}:{})});
      db.group.splice(0,Math.max(0,db.group.length-200)).forEach(drop);save();return [200,{}];
    }
    if(method==='GET'&&path==='group/photo'){
      const m=db.group.find(x=>x.n===Number(query.get('n'))&&x.img);
      if(!m||u.blocked.includes(m.from))return [404,{error:'Rasm topilmadi'}];
      try{return [200,{img:fs.readFileSync(PIC(m.n)).toString('base64')}]}catch(e){return [404,{error:'Rasm topilmadi'}]}
    }
    if(method==='POST'&&path==='group/pin'){
      if(!isAdmin(user.id))return [403,{error:'Faqat admin qadaydi'}];
      const m=db.group.find(x=>x.n===body.n);db.pin=m?{n:m.n,text:m.text||'📷 Rasm'}:null;save();return [200,{}];
    }
    if(method==='POST'&&path==='group/delete'){
      const gone=db.group.filter(m=>m.n===body.n&&(m.from===user.id||isAdmin(user.id)));
      if(gone.length){gone.forEach(drop);db.group=db.group.filter(m=>!gone.includes(m));if(db.pin&&db.pin.n===body.n)db.pin=null;save()}
      return [200,{}];
    }
    if(method==='POST'&&path==='send'){
      const to=String(body.to),t=text(body.text),r=own(db.users,to);
      if(!r||to===user.id)return [404,{error:'Foydalanuvchi topilmadi'}];
      if(!t)return [400,{error:'Xabar bo\'sh'}];
      if(r.blocked.includes(user.id)||u.blocked.includes(to))return [403,{error:'Bu foydalanuvchiga yozib bo\'lmaydi'}];
      if(tooFast(user.id))return [429,{error:'Juda tez yozyapsiz, biroz kuting'}];
      const box=db.inbox[to]=own(db.inbox,to)||[];
      if(box.length>=300)return [429,{error:'Qabul qiluvchining qutisi to\'lgan'}];
      const n=nextN();box.push({n,from:user.id,name:user.name,text:t,ts:Date.now()});save();return [200,{n}];
    }
    if(method==='POST'&&path==='inbox'){
      const ack=Number(body.ack)||0,box=own(db.inbox,user.id)||[];
      const rest=box.filter(m=>m.n>ack);
      if(rest.length!==box.length){rest.length?db.inbox[user.id]=rest:delete db.inbox[user.id];save()}
      return [200,{messages:rest}];
    }
    return [404,{error:'Topilmadi'}];
  }

  const handle=(req,res,user)=>{
    const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
    const url=new URL(req.url,'http://x'),chunks=[];let size=0;
    req.on('data',d=>{size+=d.length;if(size>(url.pathname==='/api/social/group'?600000:20000))return req.destroy();chunks.push(d)});
    req.on('end',()=>{
      let body={};
      try{const s=Buffer.concat(chunks).toString();if(s)body=JSON.parse(s)||{}}catch(e){return send(400,{error:'JSON xato'})}
      try{send(...run(req.method,url.pathname.slice('/api/social/'.length),url.searchParams,body,user))}
      catch(e){console.log(e.stack);send(500,{error:'Server xatosi'})}
    });
  };
  handle.can=(a,b)=>a!==b&&!!own(db.users,a)&&!!own(db.users,b)&&!db.users[a].blocked.includes(b)&&!db.users[b].blocked.includes(a);
  handle.topic=()=>db.pin?db.pin.text:'';
  handle.live=()=>0;
  handle.link=()=>db.link||'';
  handle.setLink=u=>{db.link=u;save()};
  return handle;
};
