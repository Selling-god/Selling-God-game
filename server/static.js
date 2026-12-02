import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Cache only small validators, not whole assets. Content hashes stay correct
// across redeploys even if an edited file has the same size or timestamp.
const validators=new Map();
async function etagFor(file,stat){
  const stamp=`${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  const cached=validators.get(file);
  if(cached?.stamp===stamp)return cached.promise;
  const promise=(async()=>{
    const hash=createHash('sha256');
    for await(const chunk of fs.createReadStream(file))hash.update(chunk);
    return '"'+hash.digest('base64url')+'"';
  })();
  validators.set(file,{stamp,promise});
  if(validators.size>2048)validators.delete(validators.keys().next().value);
  try{return await promise;}catch(e){if(validators.get(file)?.promise===promise)validators.delete(file);throw e;}
}
function cacheControl(file){
  const ext=path.extname(file);
  // Keep code and HTML revalidation on every load; assets can be reused.
  if(ext==='.mp3')return 'public, max-age=86400';
  if(ext==='.png')return 'public, max-age=3600';
  return 'no-cache';
}
function parseRange(value,size){
  const match=/^bytes=(\d*)-(\d*)$/.exec(value||'');
  if(!match||(!match[1]&&!match[2]))return null; // Unsupported/multiple: send full.
  if(!size)return false;
  const a=match[1]?Number(match[1]):null,b=match[2]?Number(match[2]):null;
  if((a!==null&&!Number.isSafeInteger(a))||(b!==null&&!Number.isSafeInteger(b)))return false;
  if(a===null)return b>0?{start:Math.max(0,size-b),end:size-1}:false;
  if(a>=size||(b!==null&&b<a))return false;
  return {start:a,end:b===null?size-1:Math.min(b,size-1)};
}
export async function serveStatic(req,res,file,stat,type){
  const etag=await etagFor(file,stat);
  const lastModified=stat.mtime.toUTCString();
  const headers={'Content-Type':type,'Cache-Control':cacheControl(file),'ETag':etag,'Last-Modified':lastModified,'Accept-Ranges':'bytes'};
  const noneMatch=req.headers['if-none-match'];
  const ims=req.headers['if-modified-since'];
  const matches=noneMatch?String(noneMatch).split(',').some(x=>x.trim()==='*'||x.trim().replace(/^W\//,'')===etag):ims&&Math.floor(stat.mtimeMs/1000)*1000<=Date.parse(ims);
  if(matches){res.writeHead(304,headers);return res.end();}
  const ifRange=req.headers['if-range'];
  const rangeAllowed=!ifRange||ifRange===etag||(!String(ifRange).startsWith('W/')&&!String(ifRange).startsWith('"')&&Math.floor(stat.mtimeMs/1000)*1000<=Date.parse(ifRange));
  const range=rangeAllowed?parseRange(req.headers.range,stat.size):null;
  if(range===false){res.writeHead(416,{...headers,'Content-Range':`bytes */${stat.size}`,'Content-Length':0});return res.end();}
  if(range){
    res.writeHead(206,{...headers,'Content-Range':`bytes ${range.start}-${range.end}/${stat.size}`,'Content-Length':range.end-range.start+1});
  }else res.writeHead(200,{...headers,'Content-Length':stat.size});
  if(req.method==='HEAD')return res.end();
  const stream=fs.createReadStream(file,range||undefined);
  res.on('close',()=>stream.destroy());
  stream.on('error',()=>res.destroy()).pipe(res);
}
