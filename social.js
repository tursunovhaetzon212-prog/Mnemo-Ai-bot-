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
  const recent=new Map();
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
      online:Date.now()-u.seen<120000,photo:photoOf(id),admin:isAdmin(id)};
  }
  const ranking=()=>{const ids=Object.keys(db.users).sort((a,b)=>score(db.users[b])-score(db.users[a]));return {ids,ranks:new Map(ids.map((id,i)=>[id,i+1]))}};

  function run(method,path,query,body,user){
    const u=me(user);if(path!=='inbox')u.seen=Date.now(); // fon tekshiruvi onlayn hisoblanmaydi
    if(method==='POST'&&path==='me'){u.lessons=int(body.lessons);u.streak=int(body.streak);u.coins=int(body.coins);save();return [200,{}]}
    if(method==='GET'&&path==='users'){
      const q=String(query.get('q')||'').toLowerCase(),{ids,ranks}=ranking();
      return [200,{total:ids.length,me:card(user.id,user.id,ranks),users:ids.filter(id=>db.users[id].name.toLowerCase().includes(q)).slice(0,60).map(id=>card(id,user.id,ranks))}];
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
    if(method==='GET'&&path==='group')
      return [200,{messages:db.group.filter(m=>!u.blocked.includes(m.from)).map(m=>({n:m.n,from:m.from,name:(own(db.users,m.from)||m).name,text:m.text,ts:m.ts,mine:m.from===user.id,canDelete:m.from===user.id||isAdmin(user.id)}))}];
    if(method==='POST'&&path==='group'){
      const t=text(body.text);if(!t)return [400,{error:'Xabar bo\'sh'}];
      if(tooFast(user.id))return [429,{error:'Juda tez yozyapsiz, biroz kuting'}];
      db.group.push({n:nextN(),from:user.id,name:user.name,text:t,ts:Date.now()});db.group=db.group.slice(-200);save();return [200,{}];
    }
    if(method==='POST'&&path==='group/delete'){
      const before=db.group.length;
      db.group=db.group.filter(m=>!(m.n===body.n&&(m.from===user.id||isAdmin(user.id))));
      if(db.group.length!==before)save();return [200,{}];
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

  return (req,res,user)=>{
    const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
    const url=new URL(req.url,'http://x'),chunks=[];let size=0;
    req.on('data',d=>{size+=d.length;if(size>20000)return req.destroy();chunks.push(d)});
    req.on('end',()=>{
      let body={};
      try{const s=Buffer.concat(chunks).toString();if(s)body=JSON.parse(s)||{}}catch(e){return send(400,{error:'JSON xato'})}
      try{send(...run(req.method,url.pathname.slice('/api/social/'.length),url.searchParams,body,user))}
      catch(e){console.log(e.stack);send(500,{error:'Server xatosi'})}
    });
  };
};
