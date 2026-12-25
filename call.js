// Ovozli muloqot: WebSocket orqali ovoz bo'laklari xonadagilarga uzatiladi (kutubxonasiz).
// /api/events — telefonga doimiy ulanish: qo'ng'iroq jiringlashi va yangi xabarlar shu orqali boradi.
const crypto=require('crypto');
module.exports=({userOf,social,photoOf,prepareRing=()=>{}})=>{
  const RING_MS=Number(process.env.RING_MS)||45000,PONG_MS=Number(process.env.PONG_MS)||5000;
  const rooms=new Map(),info=new Map(),phones=new Map(),groupRung={at:0};let seq=0;
  const frame=(op,data)=>{const n=data.length,h=n<126?Buffer.from([0x80|op,n]):n<65536?Buffer.from([0x80|op,126,n>>8,n&255]):null;
    if(!h){const b=Buffer.alloc(10);b[0]=0x80|op;b[1]=127;b.writeUInt32BE(n,6);return Buffer.concat([b,data])}return Buffer.concat([h,data])};
  const json=(sock,o)=>{if(!sock.destroyed)sock.write(frame(1,Buffer.from(JSON.stringify(o))))};
  const seconds=m=>m&&m.since?Math.round((Date.now()-m.since)/1000):0;

  // ---- telefonlar (bildirishnoma ulanishi) ----
  const notify=(id,o)=>{let sent=false;for(const c of phones.get(id)||[]){json(c.sock,o);sent=true}return sent};
  // telefon haqiqatda internetda ekanini ping bilan tekshiramiz
  const reachable=id=>new Promise(done=>{
    const list=[...(phones.get(id)||[])];
    if(!list.length)return done(false);
    let over=false;const finish=v=>{if(!over){over=true;clearTimeout(t);done(v)}};
    const t=setTimeout(()=>finish(false),PONG_MS);
    for(const c of list){c.waiting.push(()=>finish(true));if(!c.sock.destroyed)c.sock.write(frame(9,Buffer.alloc(0)))}
  });
  const busy=(id,room)=>[...rooms].some(([name,set])=>name!==room&&[...set].some(c=>c.id===id));

  const roster=room=>{const set=rooms.get(room);if(!set)return;const m=info.get(room)||{};
    for(const me of set){const members=[...set].map(c=>({k:c.k,id:c.id,name:c.name,photo:photoOf(c.id),muted:c.muted,hand:c.hand,self:c===me}));
      json(me.sock,{members,topic:room==='group'?social.topic():'',state:m.state||'',seconds:seconds(m)})}};

  // qo'ng'iroq tugadi: yozuv bir marta qoldiriladi va jiringlash to'xtatiladi
  function close(room,status){
    const m=info.get(room);if(!m||m.closed)return;m.closed=true;clearTimeout(m.timer);info.delete(room);
    if(room==='group'){
      for(const id of m.rung)notify(id,{type:'cancel',group:true,from:m.caller});
      if(m.since&&seconds(m)>0)social.groupLog(m.caller,'📞 Umumiy ovozli muloqot tugadi • '+duration(seconds(m)));
      return;
    }
    notify(m.callee,{type:'cancel',from:m.caller});
    social.callLog(m.caller,m.callee,status,status==='done'?seconds(m):0);
  }
  const duration=s=>s<60?s+' soniya':s<3600?Math.floor(s/60)+' daq '+s%60+' son':Math.floor(s/3600)+' soat '+Math.floor(s%3600/60)+' daq';
  // chaqiruvchiga natijani aytib, shaxsiy xonani yopamiz
  function finish(room,status){
    const set=rooms.get(room),m=info.get(room);
    if(set&&m){for(const c of set)json(c.sock,{members:[],topic:'',state:status,seconds:seconds(m)})}
    close(room,status);
    if(set){for(const c of set){clearInterval(c.timer);c.sock.end()}rooms.delete(room)}
  }

  function leave(c,replaced){
    const set=rooms.get(c.room);if(!set||!set.delete(c))return;clearInterval(c.timer);c.sock.destroy();
    if(replaced)return;
    const m=info.get(c.room);
    if(c.room!=='group'&&m){ // shaxsiy qo'ng'iroq: bir tomon chiqsa, tugaydi
      finish(c.room,m.since?'done':'missed');
      if(!set.size)rooms.delete(c.room);
      return;
    }
    if(set.size)roster(c.room);else{rooms.delete(c.room);close(c.room,'done')}
  }
  function message(c,op,data){
    if(op===8)return leave(c);
    if(op===9)return c.sock.write(frame(10,data));
    if(op===2){ // ovoz
      if(c.muted||data.length>2000)return;
      const head=Buffer.from([c.k>>8,c.k&255]),out=frame(2,Buffer.concat([head,data]));
      for(const x of rooms.get(c.room)||[])if(x!==c&&x.sock.writableLength<20000)x.sock.write(out);
    }else if(op===1){
      try{const m=JSON.parse(data);c.muted=!!m.muted;c.hand=!!m.hand;roster(c.room)}catch(e){}
    }
  }

  async function ring(room,c,peer){
    const m={caller:c.id,callee:peer,state:'checking',since:0,rung:[],closed:false};info.set(room,m);
    const alive=()=>info.get(room)===m&&!m.closed;
    if(room==='group'){
      m.state='ringing';
      if(Date.now()-groupRung.at>60000){
        groupRung.at=Date.now();prepareRing(c.name,true);
        for(const id of social.members(c.id))if(!busy(id,room)&&notify(id,{type:'call',group:true,from:c.id,name:c.name}))m.rung.push(id);
      }
      m.timer=setTimeout(()=>{if(!alive()||m.since)return;m.state='noanswer';for(const id of m.rung)notify(id,{type:'cancel',group:true,from:c.id});roster(room)},RING_MS);
      return roster(room);
    }
    roster(room);
    if(busy(peer,room))return finish(room,'busy');
    prepareRing(c.name,false);
    const ok=await reachable(peer);
    if(!alive()||m.since)return;
    if(!ok)return finish(room,'offline');
    m.state='ringing';notify(peer,{type:'call',from:c.id,name:c.name,photo:photoOf(c.id)});roster(room);
    m.timer=setTimeout(()=>{if(alive()&&!m.since)finish(room,'noanswer')},RING_MS);
  }

  // ikkinchi odam qo'shildi: suhbat boshlandi
  function answered(room,c){
    const m=info.get(room),set=rooms.get(room);
    if(!m||m.since||!set||![...set].some(x=>x.id!==c.id))return;
    m.since=Date.now();m.state='active';clearTimeout(m.timer);
    // shu akkauntning boshqa telefonlari jiringlashdan to'xtaydi
    notify(c.id,{type:'cancel',from:m.caller,group:room==='group'});
  }

  // websocket kadrlarini o'qish
  function reader(sock,max,on,bad){
    let buf=Buffer.alloc(0);
    return d=>{
      buf=Buffer.concat([buf,d]);
      while(buf.length>=2){
        const op=buf[0]&15;let n=buf[1]&127,at=2;
        if(!(buf[1]&128)||n===127)return bad();
        if(n===126){if(buf.length<4)return;n=buf.readUInt16BE(2);at=4}
        if(n>max)return bad();
        if(buf.length<at+4+n)return;
        const mask=buf.subarray(at,at+4),data=Buffer.from(buf.subarray(at+4,at+4+n));
        for(let i=0;i<n;i++)data[i]^=mask[i&3];
        buf=buf.subarray(at+4+n);on(op,data);
      }
    };
  }
  const accept=(sock,key)=>{sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+
    crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');sock.setNoDelay(true)};

  function events(sock,key,user){
    accept(sock,key);
    const c={sock,seen:Date.now(),waiting:[]},set=phones.get(user.id)||new Set();
    while(set.size>=4){const old=set.values().next().value;set.delete(old);clearInterval(old.timer);old.sock.destroy()}
    set.add(c);phones.set(user.id,set);
    const drop=()=>{clearInterval(c.timer);sock.destroy();set.delete(c);if(!set.size&&phones.get(user.id)===set)phones.delete(user.id)};
    c.timer=setInterval(()=>{if(Date.now()-c.seen>100000)return drop();sock.write(frame(9,Buffer.alloc(0)))},40000);
    const read=reader(sock,4000,(op,data)=>{if(op===8)return drop();if(op===9)return sock.write(frame(10,data));if(op===10)c.waiting.splice(0).forEach(f=>f())},drop);
    sock.on('data',d=>{c.seen=Date.now();read(d)});sock.on('close',drop);sock.on('end',drop);
    // ulanish paytida kutayotgan qo'ng'iroq bo'lsa, darhol jiringlaydi
    for(const [room,m] of info)if(room!=='group'&&m.callee===user.id&&m.state==='ringing')json(sock,{type:'call',from:m.caller,name:social.nameOf(m.caller),photo:photoOf(m.caller)});
  }

  function upgrade(req,sock){
    const refuse=code=>sock.end('HTTP/1.1 '+code+'\r\nConnection: close\r\n\r\n');
    sock.on('error',()=>{});
    const url=new URL(req.url,'http://x'),key=req.headers['sec-websocket-key'];
    if(!['/api/call','/api/events'].includes(url.pathname)||!key)return refuse('404 Not Found');
    let user;try{user=userOf(req)}catch(e){console.log(e.message)}
    if(!user)return refuse('401 Unauthorized');
    if(url.pathname==='/api/events')return events(sock,key,user);
    const peer=url.searchParams.get('peer');
    if(peer&&!social.can(user.id,peer))return refuse('403 Forbidden');
    const room=peer?'dm:'+[user.id,peer].sort().join(':'):'group';
    for(const x of rooms.get(room)||[])if(x.id===user.id)leave(x,true); // bir odam bir marta
    const live=rooms.get(room)||new Set();
    if(live.size>=30)return refuse('429 Too Many Requests');
    rooms.set(room,live);
    accept(sock,key);
    const c={sock,room,id:user.id,name:user.name,k:seq=(seq+1)%65536,muted:true,hand:false,seen:Date.now()};
    live.add(c);
    c.timer=setInterval(()=>{if(Date.now()-c.seen>45000)return leave(c);sock.write(frame(9,Buffer.alloc(0)))},15000);
    const read=reader(sock,4000,(op,data)=>message(c,op,data),()=>leave(c));
    sock.on('data',d=>{c.seen=Date.now();read(d)});
    sock.on('close',()=>leave(c));sock.on('end',()=>leave(c));
    answered(room,c);
    if(url.searchParams.get('ring')==='1'&&live.size===1&&!info.has(room))ring(room,c,peer);else roster(room);
  }

  social.notify=notify;
  social.decline=(id,from)=>{
    const room='dm:'+[id,from].sort().join(':'),m=info.get(room);
    if(m&&m.callee===id&&!m.since)finish(room,'declined');
  };
  return {upgrade,count:()=>(rooms.get('group')||{size:0}).size};
};
