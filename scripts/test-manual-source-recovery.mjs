// Synthetic mounted save-hook regression; no live API, environment files or browser.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
process.env.NODE_ENV='test';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{createServer}=require('vite');
const server=await createServer({envFile:false,configFile:false,root:fileURLToPath(new URL('../frontend/',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
const markers=new Map();globalThis.sessionStorage={getItem:key=>markers.get(key)||null,setItem:(key,value)=>markers.set(key,value),removeItem:key=>markers.delete(key)};
let mounted,live,actor=0,posts=[];
try {
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const {useManualShipmentSave,useShipmentDraftStore}=await server.ssrLoadModule('/src/pages/BL/ManualShipmentEntry.jsx');
 const model=await server.ssrLoadModule('/src/pages/BL/manualShipmentModel.mjs');
 const pdfId='dce02fdc-be49-48b9-b34d-42d2ed8cef02',excelId='89c679a5-0c96-477f-bd69-a08fd4ea83eb',otherId='9b1525da-e008-4213-a331-cee25e9b1dd0';
 const packing=description=>({sender:'Edited '+description,groups:[{recipient:'Operator',containerNumber:description,seal:'Edited seal',containerType:'40 HC',items:[{description,quantity:'5',unit:'BOX'}]}]});
 const draft=()=>({journey:{...model.emptyManualShipment().journey,vesselName:'Retained vessel'},bills:[{
  ...model.emptyManualBill('row'),fields:{...model.emptyManualBill().fields,billNumber:'SYNTHETIC',cargoDescription:'Edited cargo'},
  blSource:{id:pdfId,documentType:'BILL_OF_LADING',containers:[{number:'ORIGINAL',seal:'Old',size:'40',containerType:'40HC',goodsDescription:'Source'}]},
  blContainers:[{number:'EDITED',seal:'Operator seal',size:'21',containerType:'21 CUSTOM',goodsDescription:'Operator goods'}],
  billPacking:{sourceId:pdfId,draft:packing('PDF independent')},excelPacking:packing('Excel independent'),packing:packing('Manual independent'),packingSource:{sessionId:excelId,name:'synthetic.xlsx'},
 },{...model.emptyManualBill('other'),blSource:{id:otherId,documentType:'BILL_OF_LADING',containers:[]}}]});
 function Harness({actorKey,initial}){const[state,store]=useShipmentDraftStore(actorKey,()=>initial);const save=useManualShipmentSave({store,status:state.status,enabled:true,canSubmit:()=>true});live={state,store,save};return null;}
 const mount=async initial=>{await act(async()=>{mounted=create(React.createElement(Harness,{actorKey:'synthetic-'+(++actor),initial}));});};
 const unmount=async()=>{await act(async()=>mounted.unmount());mounted=null;};
 const submit=async()=>act(async()=>live.save.submit({preventDefault(){}}));
 const failure=(status,data)=>Object.assign(Error('Synthetic response'),{response:{status,data}});
 let cases=0;
 for(const kind of ['BL','PACKING']) {
  const original=draft();await mount(original);const id=kind==='BL'?pdfId:excelId;
  api.post=async(url,body)=>{posts.push({url,body});throw failure(410,{manualEntryRejected:true,invalidSources:[{kind,sessionId:id}],message:'Synthetic expiry'});};
  const before=posts.length;await submit();
  assert.equal(live.state.status.phase,'edit');assert.equal(live.save.locked,false);assert.equal(live.state.command,null);
  assert.equal(live.state.status.message,'File perlu diunggah ulang. Isian Anda tetap ada.');
  const row=live.state.draft.bills[0];assert.equal(kind==='BL'?row.blSource:row.packingSource,null);
  assert.equal(kind==='BL'?row.packingSource:row.blSource,kind==='BL'?original.bills[0].packingSource:original.bills[0].blSource);
  for(const key of ['fields','blContainers','billPacking','excelPacking','packing']) assert.equal(row[key],original.bills[0][key],key+' retained');
  assert.equal(live.state.draft.journey,original.journey);assert.equal(live.state.draft.bills[1],original.bills[1]);
  assert.equal(posts.length,before+1,'No automatic POST replay');
  assert.equal(markers.size,0,'Definite rejection releases exact-command receipt fence');
  const outgoing=model.manualShipmentPayload(live.state.draft,crypto.randomUUID());
  assert.equal(outgoing.bills[0][kind==='BL'?'blSourceSessionId':'packingSourceSessionId'],undefined);
  assert.equal(outgoing.bills[0][kind==='BL'?'packingSourceSessionId':'blSourceSessionId'],kind==='BL'?excelId:pdfId);
  assert.equal(outgoing.bills[0].blPackingDraft.groups[0].items[0].description,'PDF independent');
  assert.equal(outgoing.bills[0].packingList.groups[0].items[0].description,'Excel independent');
  assert.equal(outgoing.bills[0].bill.containers[0].number,'EDITED');
  if(kind==='BL') {
   const replacement={...original.bills[0].blSource,id:'a58f3c7e-1460-411e-b112-a5f88b21e79a',fields:{billNumber:'SYNTHETIC',shipperName:'New source',consigneeName:'New recipient',cargoDescription:'New cargo'},packing:packing('Replacement source')};
   const reuploaded=model.applyBillSource(row,replacement);
   assert.equal(reuploaded.billPacking.draft.sender,'Edited PDF independent','Reupload preserves corrected detached PDF draft');
   assert.equal(reuploaded.billPacking.draft.groups[0].items[0].description,'PDF independent');
   assert.equal(reuploaded.excelPacking,row.excelPacking);assert.equal(reuploaded.blContainers,row.blContainers);
  }
  api.post=async(url,body)=>{posts.push({url,body});return {data:{operationId:body.operationId,journeyId:'1e1c61b9-2507-40fd-ae23-901583a0ee32',bills:body.bills.map((bill,index)=>({id:index?'cd958b37-f171-44df-8b38-0aa849aac5b3':'fe936ea2-a37d-4761-a917-c1b60711db83',version:1,packingRevision:bill.packingList===null?null:'dcf50cd2-6cc8-49b4-824a-580d20f2109e'}))}};};
  await submit();assert.equal(posts.length,before+2,'An explicit manual retry is enabled');assert.equal(live.state.status.phase,'saved','A new explicit save succeeds without the unavailable attachment');live.store.clear();await unmount();cases++;
 }
 for(const status of [404,409,410,500]) {
  const original=draft();await mount(original);api.post=async()=>{throw failure(status,{invalidSources:[{kind:'BL',sessionId:pdfId}],message:'Uncertain'});};await submit();
  assert.equal(live.state.status.phase,'recover');assert.equal(live.save.locked,true);assert.equal(live.state.draft,original);assert.ok(live.state.command);live.store.clear();await unmount();cases++;
 }
 for(const invalidSources of [[{kind:'BL',sessionId:otherId+'bad'}],[{kind:'UNTRUSTED',sessionId:pdfId}],null,[],[{kind:'BL',sessionId:pdfId},{kind:'PACKING',sessionId:'wrong'}]]) {
  const original=draft();await mount(original);api.post=async()=>{throw failure(410,{manualEntryRejected:true,invalidSources,message:'Retain source'});};await submit();
  assert.equal(live.state.status.phase,'edit');assert.equal(live.state.draft,original,'Malformed or unmatched invalidation is ignored atomically');await unmount();cases++;
 }
 console.log(`PASS ${cases} synthetic mounted source recovery cases: selective unlink, independent drafts/containers, explicit retry, uncertain-status fence and malformed-marker denial.`);
} finally {if(mounted)await act(async()=>mounted.unmount());await server.close();}
