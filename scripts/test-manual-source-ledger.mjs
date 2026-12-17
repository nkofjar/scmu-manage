// Bounded mounted contracts: real actor store, upload owner and split replacement; synthetic API only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
process.env.NODE_ENV='test';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{createServer}=require('vite');
const server=await createServer({envFile:false,configFile:false,root:fileURLToPath(new URL('../frontend/',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
const markers=new Map();globalThis.sessionStorage={getItem:k=>markers.get(k)||null,setItem:(k,v)=>markers.set(k,v),removeItem:k=>markers.delete(k)};
let mounted,live,actor=0,cases=0;
try {
 const {useShipmentDraftStore,replaceSplit}=await server.ssrLoadModule('/src/pages/BL/ManualShipmentEntry.jsx');
 const model=await server.ssrLoadModule('/src/pages/BL/manualShipmentModel.mjs');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const uuid=n=>'5e044947-4269-46af-947d-'+String(n).padStart(12,'0');
 const source=(n,parent)=>({id:uuid(n),originalName:'SYNTHETIC-'+n+'.pdf',mimeType:'application/pdf',documentType:'BILL_OF_LADING',pageCount:1,fields:{},warnings:[],...(parent?{splitSource:{sessionId:uuid(parent),originalName:'SYNTHETIC-parent.pdf',startPage:1,endPage:1,pageCount:2}}:{})});
 function Harness({actorKey}){const[state,store]=useShipmentDraftStore(actorKey,model.emptyManualShipment);live={state,store};return null;}
 const mount=async key=>{await act(async()=>{mounted=create(React.createElement(Harness,{actorKey:key}));});};
 const unmount=async()=>{await act(async()=>mounted.unmount());mounted=null;};
 const fresh=async()=>{if(mounted)await unmount();const key='ledger-synthetic-'+(++actor);await mount(key);return key;};
 const change=async update=>act(async()=>live.store.set(update));
 const attach=async n=>change(s=>({...s,draft:{...s.draft,bills:[{...model.emptyManualBill('row'),blSource:source(n)}]},selected:'row',selection:{}}));
 const batches=[];let inFlight=0,maxInFlight=0;
 const post=async(url,body)=>{assert.equal(url,'/journeys/manual-entry/staging/discard');assert.ok(body.sessionIds.length>0&&body.sessionIds.length<=100);inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);await Promise.resolve();batches.push(body.sessionIds);inFlight--;return {data:{discardedSessionIds:body.sessionIds,missingSessionIds:[]}};};
 const discard=async()=>act(async()=>live.store.discardSources(post));
 let key=await fresh();await attach(1);
 await change(s=>({...s,draft:{...s.draft,bills:s.draft.bills.map(b=>({...b,blSource:null}))}}));await unmount();await mount(key);
 assert.equal(typeof live.store.discardSources,'function','Actor-scoped store must own durable source cleanup');
 await discard();assert.deepEqual(batches.splice(0),[[uuid(1)]],'Detached PDF survives route remount');cases++;
 key=await fresh();await attach(2);await change(s=>({...s,draft:{...s.draft,bills:[]}}));await unmount();await mount(key);await discard();assert.deepEqual(batches.splice(0),[[uuid(2)]],'Removed PDF survives remount');cases++;
 await fresh();await attach(3);await change(s=>({...s,draft:{...s.draft,bills:[{...s.draft.bills[0],packingSource:{sessionId:uuid(4)}}]}}));await change(s=>({...s,draft:{...s.draft,bills:[]}}));await discard();assert.deepEqual(new Set(batches.flat()),new Set([uuid(3),uuid(4)]));batches.length=0;cases++;
 await fresh();await attach(10);api.get=async url=>({data:{sessionId:url.split('/').at(-1)}});
 await act(async()=>replaceSplit(live.store,'row',uuid(10),live.state.selection,[source(11,10),source(12,10)]));
 await change(s=>({...s,draft:{...s.draft,bills:[]}}));key='ledger-synthetic-'+actor;await unmount();await mount(key);await discard();assert.deepEqual(batches.splice(0),[[uuid(11),uuid(12)],[uuid(10)]],'Removed split children retire before parent');cases++;
 await fresh();for(let n=100;n<305;n++)await attach(n);await discard();assert.deepEqual(batches.map(b=>b.length),[100,100,5]);assert.equal(new Set(batches.flat()).size,205);assert.equal(maxInFlight,1);batches.length=0;cases++;
 await fresh();await attach(20);await act(async()=>replaceSplit(live.store,'row',uuid(20),live.state.selection,[source(21,20),source(22,20)]));
 let attempts=0;const uncertain=async()=>{attempts++;throw Error('Synthetic lost cleanup acknowledgement');};
 await act(async()=>live.store.discardSources(uncertain));await act(async()=>live.store.discardSources(uncertain));assert.equal(attempts,1,'No automatic or repeated uncertain cleanup and no parent retirement');cases++;
 await fresh();await attach(30);const generation=live.state.generation;const ticket=live.store.beginSource('row','blReading','pending');await change(s=>({...s,draft:{...s.draft,bills:s.draft.bills.map(b=>({...b,blReading:'pending'}))}}));
 await act(async()=>live.store.clear());assert.notEqual(live.state.generation,generation);let applied=false;
 await act(async()=>live.store.resolveSource(ticket,source(31),()=>{applied=true;},post));assert.equal(applied,false);assert.deepEqual(batches.splice(0),[[uuid(31)]],'Late old-generation upload is explicitly unused and cleaned');assert.equal(live.state.draft.bills.length,0);cases++;
 for(const phase of ['saving','recover','checking','replaying','saved']) {
  await fresh();await attach(40);const owner=live.store.beginSource('row','blReading','skipped');await change(s=>({...s,status:{phase},command:{operationId:uuid(900),bills:[{blSourceSessionId:uuid(40)}]}}));
  await act(async()=>live.store.resolveSource(owner,source(41),()=>assert.fail('Skipped source applied while fenced'),post));assert.deepEqual(batches.splice(0),[[uuid(41)]],'Unused late upload cleaned during '+phase);
  const fenced=live.state;await discard();assert.equal(live.state,fenced,'Cleanup cannot clear '+phase);assert.equal(batches.length,0);cases++;
 }
 await fresh();await attach(50);const duplicate=live.store.beginSource('row','blReading','skipped');await change(s=>({...s,status:{phase:'recover'},command:{bills:[{blSourceSessionId:uuid(50)}]}}));await act(async()=>live.store.resolveSource(duplicate,source(50),()=>assert.fail('Cannot apply duplicate claimed source'),post));assert.equal(batches.length,0,'Claimed source must never be retired as unused');cases++;
 await fresh();const aStore=live.store;await attach(60);const old=aStore.beginSource('row','blReading','late');await unmount();await mount('other-synthetic-actor');await act(async()=>aStore.resolveSource(old,source(61),()=>assert.fail('No matching token'),post));assert.deepEqual(batches.splice(0),[[uuid(61)]]);assert.equal(live.state.draft.bills.length,0,'Actor-isolated late source');cases++;
 key=await fresh();await attach(80);const persistent=live.store,owner=persistent.beginSource('row','blReading','retained');await change(s=>({...s,draft:{...s.draft,bills:s.draft.bills.map(b=>({...b,blReading:'retained'}))}}));await unmount();await act(async()=>persistent.resolveSource(owner,source(81),bill=>({...bill,blSource:source(81)}),post));await mount(key);assert.equal(live.state.draft.bills[0].blSource.id,uuid(81),'Valid result lands on real unmounted actor store');await discard();assert.deepEqual(new Set(batches.flat()),new Set([uuid(80),uuid(81)]));batches.length=0;cases++;
 await fresh();await attach(1000);for(let n=1001;n<1206;n++) {await change(s=>({...s,draft:{...s.draft,bills:[{...model.emptyManualBill('row'),blSource:source(n,1000)}]}}));}await discard();assert.deepEqual(batches.map(b=>b.length),[100,100,5,1]);assert.deepEqual(batches.at(-1),[uuid(1000)],'Large split family retires all child chunks before parent');batches.length=0;cases++;
 await fresh();const cross=live.store.beginSource('absent','blReading','old');await act(async()=>live.store.clear());await attach(85);await change(s=>({...s,status:{phase:'recover'},command:{bills:[{blSourceSessionId:uuid(85)}]}}));await act(async()=>live.store.resolveSource(cross,source(85),()=>assert.fail('Old generation applied'),post));assert.equal(batches.length,0,'Late old generation must not clean a source owned by new save');cases++;
 await fresh();const pendingA=live.store.beginSource('absent','blReading','a'),pendingB=live.store.beginSource('absent','blReading','b');let release;const gate=new Promise(r=>{release=r;});let concurrent=0,peak=0;
 const gatedPost=async(url,body)=>{concurrent++;peak=Math.max(peak,concurrent);await gate;concurrent--;return {data:{discardedSessionIds:body.sessionIds,missingSessionIds:[]}};};
 const first=live.store.resolveSource(pendingA,source(70),()=>assert.fail('Removed source applied'),gatedPost);const second=live.store.resolveSource(pendingB,source(71),()=>assert.fail('Removed source applied'),gatedPost);
 await Promise.resolve();release();await Promise.all([first,second]);assert.equal(peak,1,'Concurrent late responses serialize cleanup requests');cases++;
 console.log(`PASS ${cases} mounted source-ledger contracts (remount, split ordering, 205 IDs, uncertainty, generations, late results, actor isolation).`);
} finally {if(mounted)await act(async()=>mounted.unmount());await server.close();}
