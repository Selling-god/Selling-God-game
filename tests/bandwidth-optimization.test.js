import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {Game,newCharacter} from '../server/game.js';
import {StateEncoder} from '../server/state-stream.js';
import {StateDecoder,stateDiff,applyStateDiff} from '../shared/state-delta.js';
import {Network} from '../client/net.js';
import {CharacterStore} from '../server/store.js';
import {serveStatic} from '../server/static.js';

const wire=x=>JSON.parse(JSON.stringify(x));
const example=()=>({t:100,zone:'town',self:{x:1,hp:40,cooldowns:{}},players:[],mobs:[{id:'mob',hp:50,x:50}],events:[{id:'e'}],profile:{gold:5}});
test('lossless changes, deletions, array insert/remove, nulls and nested fields',()=>{
  const a=example(),b=wire(a);b.t++;b.self.cooldowns.basic=50;b.mobs[0].hp=0;b.mobs.push({id:'second'});delete b.profile;delete b.events;b.party=null;
  assert.deepEqual(applyStateDiff(a,wire(stateDiff(a,b))),b);assert.ok(a.profile);assert.equal(a.mobs.length,1);
  const c=wire(b);c.mobs.pop();c.self.cooldowns={};c.party={members:[1]};
  assert.deepEqual(applyStateDiff(b,wire(stateDiff(b,c))),c);
});
test('per-peer keyframes, skipped sends and receiver mutation isolation',()=>{
  const e=new StateEncoder({keyframeEvery:3}),d=new StateDecoder(),a=example();
  const first=e.prepare(a);e.commit(first);const rendered=d.accept(wire(first.frame));rendered.self.hp=-99;
  const skipped=e.prepare({...a,t:200});assert.equal(skipped.seq,2);
  const second=e.prepare({...a,t:300});e.commit(second);assert.equal(second.frame.base,1);assert.equal(d.accept(wire(second.frame)).self.hp,40);
  const third=e.prepare({...a,t:400});assert.ok(third.frame.state);e.commit(third);assert.equal(d.accept(wire(third.frame)).t,400);
  const moved=e.prepare({...a,t:500,zone:'forest'});assert.ok(moved.frame.state);e.commit(moved);assert.equal(d.accept(wire(moved.frame)).zone,'forest');
  assert.throws(()=>new StateDecoder().accept(wire(second.frame)),/baseline/);
  assert.throws(()=>d.accept(wire(second.frame)),/sequence/);
});
test('actual game snapshots match legacy JSON frame for movement, profile revisions, cooldowns and events',()=>{
  const g=new Game(),p=g.addPlayer(newCharacter(randomUUID(),'DeltaTest','ranger')),q=g.addPlayer(newCharacter(randomUUID(),'Other','mage'));
  const e=new StateEncoder(),d=new StateDecoder();let rev=-1;const start=g.now;
  for(let i=0;i<100;i++){
    if(i===10){p.gold+=10;g.mark(p);}if(i===30)g.teleport(p,'forest',976,1200);if(i===60)g.teleport(p,'town',784,688);
    if(i%3===0)g.setInput(p,{x:Math.cos(i),y:Math.sin(i),seq:i+1});
    if(i===20)q.active=false;
    g.tick(.05,start+i*50);g.tick(.05,start+i*50+50);
    const full=rev!==p.revision,raw=g.snapshot(p,full),prepared=e.prepare(raw);rev=p.revision;e.commit(prepared);
    assert.deepEqual(d.accept(wire(prepared.frame)),wire(raw));
  }
});
test('browser Network negotiates delta, dispatches complete states, accepts legacy and reconnects on missing baseline',async()=>{
  const previousWS=globalThis.WebSocket,previousLocation=globalThis.location;
  class FakeSocket{constructor(){this.sent=[];}send(data){this.sent.push(JSON.parse(data));}close(code){this.closed=code;}receive(event,data){this.onmessage({data:JSON.stringify({event,data})});}}
  globalThis.WebSocket=FakeSocket;globalThis.location={protocol:'http:',host:'localhost'};
  try{
    const n=new Network(async()=>({devId:'dev'})),seen=[];n.on('state',s=>seen.push(s));await n.connect();const ws=n.ws;ws.onopen();assert.equal(ws.sent[0].data.stateDelta,1);
    ws.receive('connected',{});const e=new StateEncoder(),a=example(),f=e.prepare(a);e.commit(f);ws.receive('stateFrame',f.frame);
    const b={...a,t:200},f2=e.prepare(b);e.commit(f2);ws.receive('stateFrame',f2.frame);assert.deepEqual(seen,[a,b]);
    ws.receive('state',a);assert.deepEqual(seen.at(-1),a);
    ws.receive('stateFrame',{seq:9,base:8,patch:[0,b]});assert.equal(ws.closed,4002);
    await n.connect();const next=n.ws;next.receive('stateFrame',new StateEncoder().prepare(a).frame);assert.deepEqual(seen.at(-1),a);
  }finally{globalThis.WebSocket=previousWS;if(previousLocation===undefined)delete globalThis.location;else globalThis.location=previousLocation;}
});
test('exact duplicate saves share pending write and skip successful repeat, same revision changes still persist',async()=>{
  const s=new CharacterStore({url:'http://mock.invalid',key:'secret'}),p=newCharacter(randomUUID(),'Dedup','mage');const saved=[];
  s.request=async(_route,opt)=>{saved.push(opt.body.state);await new Promise(r=>setTimeout(r,5));};
  await Promise.all([s.save(p),s.save(p),s.save(p)]);await s.save(p);assert.equal(saved.length,1);
  await s.save({...p,x:p.x+1});assert.equal(saved.length,2);assert.equal(saved[1].revision,p.revision);
  await Promise.all([s.save(p),s.save({...p,x:p.x+2}),s.save(p)]);assert.equal(saved.length,5);assert.equal(saved.at(-1).x,p.x);
  let fail=true;s.request=async(_route,opt)=>{if(fail){fail=false;throw new Error('network');}saved.push(opt.body.state);};
  await assert.rejects(s.save({...p,x:p.x+3}));await s.save(p);assert.equal(saved.length,6);
});
test('static ETag revalidation and byte ranges preserve complete asset bytes',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'starfall-static-')),file=path.join(dir,'music.mp3'),bytes=Buffer.from('0123456789');await fs.writeFile(file,bytes);
  const server=http.createServer(async(req,res)=>{try{await serveStatic(req,res,file,await fs.stat(file),'audio/mpeg');}catch{res.destroy();}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
  try{
    let r=await fetch(url);const etag=r.headers.get('etag');assert.equal(r.status,200);assert.equal(await r.text(),bytes.toString());assert.ok(etag);assert.equal(r.headers.get('cache-control'),'public, max-age=86400');
    r=await fetch(url,{headers:{'If-None-Match':etag}});assert.equal(r.status,304);assert.equal(await r.text(),'');
    r=await fetch(url,{headers:{Range:'bytes=2-5'}});assert.equal(r.status,206);assert.equal(r.headers.get('content-range'),'bytes 2-5/10');assert.equal(await r.text(),'2345');
    r=await fetch(url,{headers:{Range:'bytes=-3'}});assert.equal(r.status,206);assert.equal(await r.text(),'789');
    r=await fetch(url,{headers:{Range:'bytes=10-'}});assert.equal(r.status,416);
    r=await fetch(url,{headers:{Range:'bytes=0-2','If-Range':'"old"'}});assert.equal(r.status,200);assert.equal(await r.text(),bytes.toString());
    r=await fetch(url,{method:'HEAD'});assert.equal(r.headers.get('content-length'),'10');assert.equal(await r.text(),'');
    await fs.writeFile(file,'abcdefghij');r=await fetch(url,{headers:{'If-None-Match':etag}});assert.equal(r.status,200);assert.notEqual(r.headers.get('etag'),etag);assert.equal(await r.text(),'abcdefghij');
  }finally{await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
