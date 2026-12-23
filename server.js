// Eski server kodi server.orig.js da turadi. Bu fayl unga coin yo'lini qo'shib ishga tushiradi.
const fs=require('fs'),path=require('path'),Module=require('module');
const file=path.join(__dirname,'server.orig.js');
if(!fs.existsSync(file))throw new Error('server.orig.js topilmadi: eski server.js ni shu nomga o\'zgartiring');
const src=fs.readFileSync(file,'utf8'),mark="case 'POST /api/game':";
if(!src.includes(mark))throw new Error('server.orig.js ichida kerakli joy topilmadi');
const route="case 'POST /api/coins':{const a=needUser(req),r=require('./coins')(a,json(),allLessons(),today());save();return {body:r}}\n    ";
const m=new Module(file,module);
m.filename=file;m.paths=Module._nodeModulePaths(__dirname);
m._compile(src.replace(mark,()=>route+mark),file);
