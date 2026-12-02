// Offline bandwidth estimate using the project's actual Game.snapshot output
// and its original WS compression settings. No TCP/TLS/live Render inference.
import {Game,newCharacter} from '../server/game.js';
import {StateEncoder} from '../server/state-stream.js';
import {StateDecoder} from '../shared/state-delta.js';
import {ZONES,getStats} from '../shared/content.js';
import {deflateRawSync,constants} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
const seconds=30;
function bytes(message){
 const raw=Buffer.from(JSON.stringify(message));
 const n=raw.length>=1024?deflateRawSync(raw,{level:3,memLevel:7,finishFlush:constants.Z_SYNC_FLUSH}).length-4:raw.length;
 return n+(n<126?2:n<65536?4:10);
}
function run(name,zone,count,moving){
 let rng=12345;const random=()=>((rng=(Math.imul(rng,1664525)+1013904223)>>>0)/4294967296);
 const g=new Game({random}),start=Date.parse('2026-10-23T03:11:00Z');g.now=start;
 const players=[],enc=[],dec=[],rev=[];
 for(let i=0;i<count;i++){
  const p=g.addPlayer(newCharacter('bench'+i,'Bench'+i,['guardian','mage','ranger'][i%3]));
  p.level=30;const z=ZONES[zone];p.zone=zone;p.x=(zone==='forest'?30:z.spawn[0]+i%3)*32+16;p.y=(zone==='forest'?37:z.spawn[1]+i%3)*32+16;
  p.hp=getStats(p).maxHp;p.mp=getStats(p).maxMp;p.invulnerableUntil=start+999999;g.worlds.get(zone);
  players.push(p);enc.push(new StateEncoder());dec.push(new StateDecoder());rev.push(-1);
 }
 let old=0,optimized=0,encodingMs=0,decodeMs=0,frames=0;
 for(let i=0;i<seconds*20;i++){
  if(moving)for(let j=0;j<players.length;j++){
   const p=players[j];g.setInput(p,{x:Math.sin(i/25+j)*.5,y:Math.cos(i/21+j)*.5,seq:i+1});
   if(i%20===0)g.action(p,{type:'attack',skill:'basic'});
  }
  g.tick(.05,start+i*50);
  if(i%2!==0)continue;
  for(let j=0;j<count;j++){
   const p=players[j],full=rev[j]!==p.revision,s=g.snapshot(p,full);rev[j]=p.revision;
   const legacy={event:'state',data:s};old+=bytes(legacy);
   const t=performance.now(),prepared=enc[j].prepare(s);enc[j].commit(prepared);const msg={event:'stateFrame',data:prepared.frame};encodingMs+=performance.now()-t;
   optimized+=bytes(msg);const a=performance.now(),reconstructed=dec[j].accept(JSON.parse(JSON.stringify(msg)).data);decodeMs+=performance.now()-a;
   assert.deepEqual(reconstructed,JSON.parse(JSON.stringify(s)));frames++;
  }
 }
 return {name,players:count,seconds,frames,baselineBytes:old,optimizedBytes:optimized,reductionPct:Number((100*(1-optimized/old)).toFixed(1)),baselineMBPerPlayerHour:Number((old/count/seconds*3600/1e6).toFixed(2)),optimizedMBPerPlayerHour:Number((optimized/count/seconds*3600/1e6).toFixed(2)),encodeMsPerFrame:Number((encodingMs/frames).toFixed(3)),decodeMsPerFrame:Number((decodeMs/frames).toFixed(3))};
}
console.log(JSON.stringify({note:'Snapshot frames only, original no-context compression threshold 1024; excludes FX, chat, asset and TCP/TLS overhead.',scenarios:[run('town idle','town',1,false),run('forest active movement and attacks','forest',4,true),run('forest active movement and attacks','forest',12,true),run('large field 24 players','meadow_reach_4',24,true)]},null,2));
