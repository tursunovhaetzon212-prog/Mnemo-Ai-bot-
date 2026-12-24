// Ovozli muloqot: WebSocket orqali ovoz bo'laklari xonadagilarga uzatiladi (kutubxonasiz).
const crypto=require('crypto');
module.exports=({userOf,social,photoOf})=>{
  const rooms=new Map();let seq=0;
  const frame=(op,data)=>{const n=data.length,h=n<126?Buffer.from([0x80|op,n]):n<65536?Buffer.from([0x80|op,126,n>>8,n&255]):null;
    if(!h){const b=Buffer.alloc(10);b[0]=0x80|op;b[1]=127;b.writeUInt32BE(n,6);return Buffer.concat([b,data])}return Buffer.concat([h,data])};
  const roster=room=>{const set=rooms.get(room);if(!set)return;
    for(const me of set){const members=[...set].map(c=>({k:c.k,id:c.id,name:c.name,photo:photoOf(c.id),muted:c.muted,hand:c.hand,self:c===me}));
      me.sock.write(frame(1,Buffer.from(JSON.stringify({members,topic:room==='group'?social.topic():''}))))}};
  function leave(c){const set=rooms.get(c.room);if(!set||!set.delete(c))return;clearInterval(c.timer);c.sock.destroy();set.size?roster(c.room):rooms.delete(c.room)}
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
  function upgrade(req,sock){
    const refuse=code=>sock.end('HTTP/1.1 '+code+'\r\nConnection: close\r\n\r\n');
    sock.on('error',()=>{});
    const url=new URL(req.url,'http://x'),key=req.headers['sec-websocket-key'];
    if(url.pathname!=='/api/call'||!key)return refuse('404 Not Found');
    let user;try{user=userOf(req)}catch(e){console.log(e.message)}
    if(!user)return refuse('401 Unauthorized');
    const peer=url.searchParams.get('peer');
    if(peer&&!social.can(user.id,peer))return refuse('403 Forbidden');
    const room=peer?'dm:'+[user.id,peer].sort().join(':'):'group';
    const set=rooms.get(room)||new Set();
    for(const x of set)if(x.id===user.id)leave(x); // bir odam bir marta
    const live=rooms.get(room)||new Set();
    if(live.size>=30)return refuse('429 Too Many Requests');
    rooms.set(room,live);
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+
      crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
    sock.setNoDelay(true);
    const c={sock,room,id:user.id,name:user.name,k:seq=(seq+1)%65536,muted:true,hand:false,seen:Date.now()};
    live.add(c);
    c.timer=setInterval(()=>{if(Date.now()-c.seen>45000)return leave(c);sock.write(frame(9,Buffer.alloc(0)))},15000);
    let buf=Buffer.alloc(0);
    sock.on('data',d=>{
      c.seen=Date.now();buf=Buffer.concat([buf,d]);
      while(buf.length>=2){
        const op=buf[0]&15;let n=buf[1]&127,at=2;
        if(!(buf[1]&128)||n===127)return leave(c);
        if(n===126){if(buf.length<4)return;n=buf.readUInt16BE(2);at=4}
        if(n>4000)return leave(c);
        if(buf.length<at+4+n)return;
        const mask=buf.subarray(at,at+4),data=Buffer.from(buf.subarray(at+4,at+4+n));
        for(let i=0;i<n;i++)data[i]^=mask[i&3];
        buf=buf.subarray(at+4+n);message(c,op,data);
      }
    });
    sock.on('close',()=>leave(c));sock.on('end',()=>leave(c));
    roster(room);
  }
  return {upgrade,count:()=>(rooms.get('group')||{size:0}).size};
};
