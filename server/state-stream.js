import {stateDiff} from '../shared/state-delta.js';

// Per connection, so private profiles never cross between players.
// Prepare/commit is intentional: a dropped volatile write must not become the
// next baseline. WebSocket ordering guarantees all accepted frames are ordered.
export class StateEncoder{
  constructor({keyframeEvery=50}={}){this.seq=0;this.state=null;this.keyframeEvery=keyframeEvery;}
  prepare(snapshot,{force=false}={}){
    // Match exactly the legacy JSON wire format: omit undefined fields, copy
    // live references such as cooldowns, and normalize numeric JSON values.
    const state=JSON.parse(JSON.stringify(snapshot)),seq=this.seq+1;
    const key={seq,state};
    let frame=key;
    if(!force&&this.state&&this.state.zone===state.zone&&seq%this.keyframeEvery!==0){
      const patch=stateDiff(this.state,state);
      const delta={seq,base:this.seq,...(patch===undefined?{}:{patch})};
      if(JSON.stringify(delta).length<JSON.stringify(key).length)frame=delta;
    }
    return {frame,state,seq};
  }
  commit(prepared){this.state=prepared.state;this.seq=prepared.seq;}
}
