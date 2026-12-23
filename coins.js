// Coinlar: har akkauntda db.accounts[id].c ichida saqlanadi. Takror yuborilsa ikki marta berilmaydi.
const WORTH=[10,20,30],GIFT=50;
const ytId=l=>(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/.exec(l.youtube||'')||[])[1];
// Ilovadagi kalit bilan bir xil: YouTube ID yoki Java hashCode(drive+title)
const appKey=l=>{const id=ytId(l);if(id)return id;let h=0;for(const ch of (l.drive||'')+(l.title||'')){for(let i=0;i<ch.length;i++)h=(Math.imul(31,h)+ch.charCodeAt(i))|0}return (h>>>0).toString(16)};
module.exports=(a,body,lessons,today)=>{
  const c=a.c=a.c||{n:0,paid:{},gifts:[],start:today};
  const keys=new Set(lessons.map(x=>appKey(x.l)));
  const paid=body&&typeof body.paid==='object'&&body.paid?body.paid:{};
  for(const [k,v] of Object.entries(paid)){
    if(!keys.has(k)||!WORTH.includes(v))continue;
    const had=Object.prototype.hasOwnProperty.call(c.paid,k)?c.paid[k]:0;
    if(v>had){c.n+=v-had;c.paid[k]=v}
  }
  // Sovg'a kuni akkaunt yoshidan juda katta bo'la olmaydi
  const max=today-c.start+35;
  for(const d of Array.isArray(body&&body.gifts)?body.gifts.slice(0,600):[]){
    if(Number.isInteger(d)&&d>0&&d%7===0&&d<=max&&!c.gifts.includes(d)){c.gifts.push(d);c.n+=GIFT}
  }
  return {uid:String(a.id),coins:c.n,paid:c.paid,gifts:c.gifts};
};
