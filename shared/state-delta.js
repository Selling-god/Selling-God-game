// Lossless JSON-state transport. No gameplay data is quantized or discarded.
// Operations: [0, replacement], [1, child edits], [2] (delete object key).
// A missing edit means the prior value is exactly unchanged.
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const object=v=>v!==null&&typeof v==='object';
export function stateDiff(before,after){
  if(before===after)return undefined;
  if(!object(before)||!object(after)||Array.isArray(before)!==Array.isArray(after))return [0,after];
  if(Array.isArray(after)&&before.length!==after.length)return [0,after];
  const edits=Object.create(null);let changed=false;
  for(const key of Object.keys(after)){
    const edit=own(before,key)?stateDiff(before[key],after[key]):[0,after[key]];
    if(edit!==undefined){edits[key]=edit;changed=true;}
  }
  for(const key of Object.keys(before))if(!own(after,key)){edits[key]=[2];changed=true;}
  return changed?[1,edits]:undefined;
}
export function applyStateDiff(before,edit){
  if(edit===undefined)return before;
  if(!Array.isArray(edit))throw new Error('Invalid state edit');
  if(edit[0]===0)return edit[1];
  if(edit[0]!==1||!object(before)||!object(edit[1]))throw new Error('Invalid state patch');
  const next=Array.isArray(before)?before.slice():{...before};
  for(const [key,child] of Object.entries(edit[1])){
    if(!Array.isArray(child))throw new Error('Invalid state child');
    if(child[0]===2){delete next[key];continue;}
    Object.defineProperty(next,key,{value:applyStateDiff(own(before,key)?before[key]:undefined,child),enumerable:true,writable:true,configurable:true});
  }
  return next;
}
export class StateDecoder{
  constructor(){this.seq=0;this.state=null;}
  accept(frame){
    if(!Number.isSafeInteger(frame?.seq)||frame.seq<=this.seq)throw new Error('Invalid state sequence');
    let state;
    if(own(frame,'state'))state=frame.state;
    else{
      if(!this.state||frame.base!==this.seq||frame.seq!==this.seq+1)throw new Error('Missing state baseline');
      state=applyStateDiff(this.state,frame.patch);
    }
    if(!state||!state.self||!Array.isArray(state.players)||!Array.isArray(state.mobs))throw new Error('Invalid state frame');
    this.seq=frame.seq;this.state=state;
    // UI and interpolation receive an independent snapshot, exactly as before.
    return structuredClone(state);
  }
}
