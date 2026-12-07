// A DELETE timeout is not a rollback receipt. Keep the exact operation across
// navigation/reload until a definitive receipt or complete absence readback.
const states=new Map(),listeners=new Map();
const blocked=Object.freeze({blocked:true});
const anonymous=Object.freeze({pending:blocked,deleted:new Set()});
export const deletionStorageKey=scope=>`scmu.shipping-route-delete.v1:${encodeURIComponent(scope)}`;
const valid=record=>record?.schema===1&&typeof record.id==='string'&&!!record.id&&Number.isSafeInteger(record.version)&&record.version>0&&typeof record.token==='string'&&!!record.token;
export function deletionState(scope){
 if(!scope)return anonymous;
 if(!states.has(scope)){
  let pending;
  try{const raw=window.sessionStorage.getItem(deletionStorageKey(scope));pending=raw===null?null:JSON.parse(raw);if(raw!==null&&!valid(pending))pending=blocked;}
  catch{pending=blocked;}
  states.set(scope,{pending,deleted:new Set()});
 }
 return states.get(scope);
}
function publish(scope,state){states.set(scope,state);listeners.get(scope)?.forEach(listener=>listener());}
export function subscribeDeletion(scope,listener){
 if(!listeners.has(scope))listeners.set(scope,new Set());
 listeners.get(scope).add(listener);return()=>listeners.get(scope).delete(listener);
}
export function beginDeletion(scope,target){
 const state=deletionState(scope);
 if(!scope||state.pending)return null;
 const pending={schema:1,id:target.id,version:target.version,token:globalThis.crypto.randomUUID()};
 if(!valid(pending))return null;
 try{
  const raw=JSON.stringify(pending);window.sessionStorage.setItem(deletionStorageKey(scope),raw);
  if(window.sessionStorage.getItem(deletionStorageKey(scope))!==raw)throw Error('Delete guard was not persisted');
 }catch{publish(scope,{...state,pending:blocked});return null;}
 publish(scope,{...state,pending});return pending;
}
export function finishDeletion(scope,pending,deleted=false){
 const state=deletionState(scope);
 // A late callback from an old mount/request must never clear its successor.
 if(!pending?.token||state.pending?.token!==pending.token)return false;
 try{window.sessionStorage.removeItem(deletionStorageKey(scope));}
 catch{publish(scope,{...state,pending:blocked});return false;}
 publish(scope,{pending:null,deleted:deleted?new Set([...state.deleted,pending.id]):state.deleted});return true;
}
export function completeTariffList(payload){
 const rows=payload?.data;
 return Array.isArray(rows)&&rows.every(row=>typeof row?.id==='string'&&!!row.id)&&new Set(rows.map(row=>row.id)).size===rows.length
  &&(payload.total===undefined||Number.isSafeInteger(payload.total)&&payload.total===rows.length)
  &&(payload.page===undefined||payload.page===1)&&!payload.hasMore&&!payload.has_more&&!payload.next;
}