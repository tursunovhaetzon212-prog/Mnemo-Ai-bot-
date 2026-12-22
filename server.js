const http=require('http'),fs=require('fs'),crypto=require('crypto');
const {BOT_TOKEN,ADMIN_ID,DATA_DIR='/data',PORT=3000,RAILWAY_PUBLIC_DOMAIN:HOST}=process.env;
fs.mkdirSync(DATA_DIR,{recursive:true});
const FILE=DATA_DIR+'/db.json';
let db={courses:[],tokens:[]};
if(fs.existsSync(FILE))db=JSON.parse(fs.readFileSync(FILE));
db.users=db.users||{};let saveT;
const save=()=>{fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)};
const codes=new Map(),rand=()=>crypto.randomBytes(24).toString('hex');
const send=(r,s,b,t='application/json')=>{r.writeHead(s,{'Content-Type':t+'; charset=utf-8'});r.end(b)};
http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');let body='';
  req.on('data',d=>{body+=d;if(body.length>1e6)req.destroy()});
  req.on('end',()=>{try{
    if(u.pathname==='/api/courses'&&req.method==='GET')return send(res,200,JSON.stringify(db.courses));
    if(u.pathname==='/api/courses'&&req.method==='PUT'){
      if(!db.tokens.includes(req.headers.authorization))return send(res,401,'{}');
      const c=JSON.parse(body);if(!Array.isArray(c))throw 0;
      db.courses=c;save();return send(res,200,'{}');
    }
    if(u.pathname==='/api/login'&&req.method==='POST'){
      const exp=codes.get(body);codes.delete(body);
      if(!exp||exp<Date.now())return send(res,401,'{}');
      const token=rand();db.tokens=[...db.tokens.slice(-4),token];save();
      return send(res,200,JSON.stringify({token}));
    }
    if(u.pathname==='/open'){
      const c=(u.searchParams.get('c')||'').replace(/[^a-f0-9]/g,'');
      return send(res,200,`<meta name=viewport content="width=device-width"><body style="text-align:center;padding:40px;font:20px sans-serif"><a href="minimo://admin?c=${c}">Minimo admin panelini ochish</a>`,'text/html');
    }
    if(u.pathname==='/api/stats'&&req.method==='POST'){
      const b=JSON.parse(body),id=String(b.id||'');
      if(!/^[\w-]{8,64}$/.test(id))return send(res,400,'{}');
      const now=Date.now(),old=db.users[id];
      if(old&&now-old.ts<3000)return send(res,200,'{}');
      const num=(v,m)=>Math.max(0,Math.min(m,Math.floor(Number(v)||0)));
      db.users[id]={name:String(b.name||'').replace(/[\u0000-\u001f<>]/g,'').trim().slice(0,24),lessons:num(b.lessons,100000),secs:num(b.secs,1e8),streak:num(b.streak,5000),ts:now};
      clearTimeout(saveT);saveT=setTimeout(save,2000);
      return send(res,200,'{}');
    }
    if(u.pathname==='/api/leaderboard'&&req.method==='GET'){
      const me=u.searchParams.get('id')||'';
      const list=Object.entries(db.users).map(([id,x])=>({id,...x})).filter(x=>x.lessons>0||x.secs>0)
        .sort((a,b)=>b.lessons-a.lessons||b.secs-a.secs)
        .map((x,i)=>({rank:i+1,name:x.name||'Talaba '+x.id.slice(-4),lessons:x.lessons,secs:x.secs,streak:x.streak,me:x.id===me}));
      return send(res,200,JSON.stringify({total:list.length,top:list.slice(0,50),me:list.find(x=>x.me)||null}));
    }
    send(res,200,'Mnemo server ishlayapti','text/plain');
  }catch(e){send(res,400,'{}')}});
}).listen(PORT);
const tg=(m,b)=>fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
(async()=>{let offset=0;for(;;){try{
  const r=await tg('getUpdates',{offset,timeout:30});
  if(!r.ok)throw new Error(r.description);
  for(const x of r.result){offset=x.update_id+1;const m=x.message;if(!m)continue;
    let text='ID raqamingiz: '+m.from.id;
    if(String(m.from.id)===ADMIN_ID){const c=rand();codes.set(c,Date.now()+3e5);text=`Admin panel (5 daqiqa):\nhttps://${HOST}/open?c=${c}`}
    await tg('sendMessage',{chat_id:m.chat.id,text});
  }
}catch(e){console.log(e.message);await new Promise(s=>setTimeout(s,3000))}}})();
