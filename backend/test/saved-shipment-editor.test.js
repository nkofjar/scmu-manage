const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const express=require('express');
const prismaPath=require.resolve('../src/prisma');
const prisma=new Proxy({$transaction(){throw Error('Unconfigured transaction');}},{get(t,k){if(Object.hasOwn(t,k))return t[k];throw Error(`Unexpected Prisma delegate ${String(k)}`);}});
require.cache[prismaPath]={id:prismaPath,filename:prismaPath,loaded:true,exports:prisma};
const service=()=>require('../src/services/savedShipmentEditor');
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const user={id:'staff',role:'ADMIN'};
const draft={sender:'Independent sender',groups:[{recipient:'Independent buyer',containerNumber:'PLXX1234567',seal:'PL-SEAL',containerType:'40HC',items:[{description:'Boxes',quantity:2,unit:'BOX'}]}]};
const hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(t){
 let state={journeys:[{id:'j',version:5,vesselName:'Ship',voyageNumber:'01',period:'2026-12',destination:'Port',departureDate:'2026-12-01T00:00:00.000Z',arrivalDate:'2026-12-03T00:00:00.000Z',archivedAt:null,deletedAt:null,data:{origin:'Origin',keep:'parent evidence',deadlines:{etaDate:'1999-01-01',storageUntil:'2026-12-07',demurrageFrom:'2026-12-08',emptyReturnDue:'2026-12-10'}}}],bills:[],jobs:[],shipments:[],documents:[],files:[],sessions:[],revisions:[],logs:[]};
 const flags={};let transactions=0;
 for(const id of ['a','b']){
  state.jobs.push({id:'job-'+id,status:'OPEN',currency:'IDR',jobNumber:'JOB-'+id});
  state.shipments.push({id:'leg-'+id,jobId:'job-'+id,mode:'SEA',status:'PENDING'});
  state.documents.push({id:'doc-'+id,status:'PENDING',filename:null});
  state.bills.push({id,jobId:'job-'+id,shipmentId:'leg-'+id,documentId:'doc-'+id,journeyId:'j',version:8,contentVersion:1,billNumber:'BL-'+id,registerIdentity:'BL-'+id.toUpperCase(),vesselName:'Ship',voyageNumber:'01',portOfDischarge:'Port',shipperName:'Sender',consigneeName:'Buyer',containers:[{number:'ABCD123456'+(id==='a'?'7':'8'),seal:'S'}],packages:0,grossWeightKg:0,volumeCbm:0,internalStatus:'SEA_UNCHECKED',releaseStatus:'SEA_RELEASE_PENDING',registerData:{register:{dateMeaning:'VESSEL'},operational:{deadlines:{storageUntil:'2001-01-01'},works:[],finance:{keep:true}},partnerPackingDocument:{sentinel:'independent'},blSourceData:{keep:'raw original'}}});
 }
 function adapter(db){
  const methods=(key,defaults={})=>({
   findUnique:async({where})=>{const r=db[key].find(r=>Object.entries(where).every(([k,v])=>r[k]===v));return r?{...clone(r),...(key==='sessions'?{expiresAt:new Date(r.expiresAt)}:{})}:null;},
   create:async({data})=>{if(key==='logs'&&(flags.failAudit||flags.failAction===data.action))throw Error('audit failed');const r={id:randomUUID(),...defaults,...clone(data)};db[key].push(r);return clone(r);},
   update:async({where,data})=>{const r=db[key].find(x=>x.id===where.id);assert.ok(r,key+' target exists');for(const [k,v]of Object.entries(data))r[k]=v?.increment?r[k]+v.increment:clone(v);return clone(r);},
  });
  const billOf=r=>r?clone({...r,journey:db.journeys.find(x=>x.id===r.journeyId),job:db.jobs.find(x=>x.id===r.jobId),shipment:db.shipments.find(x=>x.id===r.shipmentId),document:db.documents.find(x=>x.id===r.documentId),files:db.files.filter(x=>x.billId===r.id),allocations:[],history:db.revisions.filter(x=>x.billId===r.id).slice().reverse()}):null;
  const journeys=methods('journeys',{version:1,archivedAt:null,deletedAt:null}),bills=methods('bills',{version:1,contentVersion:1,internalStatus:'SEA_UNCHECKED',releaseStatus:'SEA_RELEASE_PENDING'});
  const updateMany=(key,delegate)=>async({where,data})=>{const r=db[key].find(x=>x.id===where.id&&x.version===where.version);if(!r||flags.conflict===key)return {count:0};await delegate.update({where,data});return {count:1};};
  return {
   shippingJourney:{...journeys,updateMany:updateMany('journeys',journeys),findFirst:async({where})=>clone(db.journeys.find(r=>r.activeKey===where.activeKey&&r.id!==where.id?.not)||null),findUnique:async({where})=>{const r=await journeys.findUnique({where});return r&&{...r,files:[],bills:db.bills.filter(b=>b.journeyId===r.id).map(billOf)};}},
   seaBill:{...bills,updateMany:updateMany('bills',bills),findUnique:async({where})=>billOf(db.bills.find(x=>x.id===where.id)),findFirst:async({where})=>billOf(db.bills.find(r=>where.registerNumber?r.registerNumber===where.registerNumber:where.billNumber?r.id!==where.id?.not&&r.billNumber?.toUpperCase()===where.billNumber.equals.toUpperCase():r.id===where.id&&r.jobId===where.jobId)),findMany:async()=>[]},
   jobOrder:methods('jobs',{status:'OPEN'}),shipment:{...methods('shipments'),findFirst:async({where})=>clone(db.shipments.find(r=>r.id===where.id&&r.jobId===where.jobId)||null)},jobDocument:methods('documents',{status:'PENDING'}),
   company:{findUnique:async()=>({id:'scmu',name:'SCMU',isActive:true,isInternal:true})},
   vessel:{findUnique:async({where})=>clone((db.vessels||[]).find(row=>row.id===where.id)||null)},voyage:{findUnique:async({where})=>clone((db.voyages||[]).find(row=>row.id===where.id)||null)},
   seaBillFile:{...methods('files'),findMany:async({where})=>db.files.filter(f=>where.filename.in.includes(f.filename)).map(f=>({...f,bill:db.bills.find(b=>b.id===f.billId)}))},
   packingList:{findMany:async()=>[]},seaBillCargo:{findMany:async()=>[]},seaBillRevision:methods('revisions'),activityLog:methods('logs'),
   bLImportSession:{...methods('sessions'),delete:async({where})=>{const at=db.sessions.findIndex(s=>s.id===where.id);assert.notEqual(at,-1);db.sessions.splice(at,1);}},
  };
 }
 t.mock.method(prisma,'$transaction',async(fn,opts)=>{transactions++;assert.equal(opts.isolationLevel,'Serializable');await flags.beforeTransaction?.();const working=clone(state);const result=await fn(adapter(working));state=working;if(flags.loseAck)throw Object.assign(Error('Commit acknowledgement lost'),{status:409});return result;});
 for(const [name,methods]of Object.entries(adapter(state))){Object.defineProperty(prisma,name,{configurable:true,value:Object.fromEntries(Object.keys(methods).map(k=>[k,(...a)=>adapter(state)[name][k](...a)]))});t.after(()=>delete prisma[name]);}
 const command=()=>({version:state.journeys[0].version,bills:state.bills.filter(b=>!b.registerData.trash?.deletedAt).map(({id,version})=>({id,version}))});
 return {get state(){return state;},flags,get transactions(){return transactions;},command,read:(billId)=>service().read(prisma,'j',{billId}),save:body=>service().save(prisma,user,'j',body)};
}
async function sourceFixture(t,f,{session=false,mode='EXCEL'}={}){
 const root=await fs.mkdtemp(path.join(process.env.TMPDIR,'saved-template-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const files=require('../src/services/jobFiles');t.mock.method(files,'filePath',name=>path.join(root,name));
 const bytes=mode==='EXCEL'?Buffer.from('PK synthetic saved source bytes'):Buffer.from('%PDF- synthetic saved source bytes'),filename='original.'+(mode==='EXCEL'?'xlsx':'pdf');await fs.writeFile(path.join(root,filename),bytes);
 const file={id:randomUUID(),billId:'a',filename,originalName:mode==='EXCEL'?'Independent original.xlsx':'Independent original.pdf',mimeType:mode==='EXCEL'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/pdf',category:mode==='EXCEL'?'PACKING_LIST':'DRAFT',contentVersion:1,size:bytes.length};
 let source;
 if(session){const row={...file,id:randomUUID(),hash:hash(bytes),createdById:user.id,extracted:{kind:'PACKING_EDITOR',billId:'a',version:8,mode,numbers:[]},expiresAt:new Date(Date.now()+60000).toISOString()};delete row.billId;f.state.sessions.push(row);source={mode,sessionId:row.id};}
 else{f.state.files.push(file);const editor={revision:randomUUID(),source:{mode,fileId:file.id,name:file.originalName,hash:hash(bytes)},...draft};f.state.bills[0].registerData.packingEditor=editor;f.state.revisions.push({billId:'a',version:8,action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:clone(editor),packingEditorFilename:filename,...(mode==='PDF'?{packingEditorPdfNumbers:[]}:{})}});source={mode,fileId:file.id};}
 return {file,source,bytes,filename:path.join(root,filename)};
}
test('read returns authoritative schedule, exact active membership, raw source and fresh packing revisions',async t=>{
 const f=fixture(t);f.state.bills[1].registerData.trash={deletedAt:'2026-12-01'};
 const r=await f.read();assert.equal(r.journey.origin,'Origin');assert.equal(r.deadlines.etaDate,'2026-12-03T00:00:00.000Z');assert.equal(r.deadlines.emptyReturnDue,'2026-12-10');assert.deepEqual(r.bills.map(b=>b.id),['a']);assert.deepEqual(r.bills[0].registerData.blSourceData,{keep:'raw original'});assert.equal(r.legacyDeadlines.length,1);assert.deepEqual(r.scope,{billId:null});
 await assert.rejects(()=>f.read('b'),{status:404});
});
test('whole save atomically updates schedule, operational B/L and real packing history without rewriting siblings or evidence',async t=>{
 const f=fixture(t),old=clone(f.state.bills[1]),body=f.command();delete f.state.bills[0].registerData.partnerPackingDocument;body.journey={arrivalDate:'2026-12-04',origin:'New origin'};body.deadlines={storageUntil:'2026-12-09',demurrageFrom:'2026-12-10',emptyReturnDue:null};body.bills[0].bill={shipperName:'Corrected'};body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:null};
 const r=await f.save(body);assert.equal(f.transactions,1);assert.equal(r.journey.arrivalDate.slice(0,10),'2026-12-04');assert.equal(r.deadlines.emptyReturnDue,null);assert.equal(r.bills[0].shipperName,'Corrected');assert.deepEqual(r.bills[0].registerData.packingEditor.groups,draft.groups);assert.ok(r.bills[0].registerData.packingEditor.revision);assert.equal(r.bills[0].version,11);assert.deepEqual(f.state.bills[1],old);assert.deepEqual(r.bills[1].registerData.partnerPackingDocument,{sentinel:'independent'});assert.equal(f.state.revisions.filter(x=>x.action==='PACKING_EDITOR_SAVED').length,1);assert.equal(f.state.journeys[0].data.keep,'parent evidence');
});
test('late deadline audit failure rolls schedule, two bill writes and packing revisions back',async t=>{
 const f=fixture(t);delete f.state.bills[1].registerData.partnerPackingDocument;const before=clone(f.state),body=f.command();body.journey={origin:'Changed'};body.deadlines={emptyReturnDue:'2026-12-15'};body.bills[0].bill={shipperName:'Changed'};body.bills[1].packing={draft,source:{mode:'MANUAL'},baseRevision:null};f.flags.failAction='JOURNEY_DEADLINES_UPDATED';
 await assert.rejects(()=>f.save(body),/audit failed/);assert.deepEqual(f.state,before);
});
test('scope, stale version, exact membership, duplicate IDs and forged revisions fail closed',async t=>{
 const f=fixture(t),before=clone(f.state);
 const inputs=[{...f.command(),version:4},{...f.command(),bills:[{id:'a',version:8}]},{...f.command(),bills:[{id:'a',version:8},{id:'a',version:8}]},{...f.command(),billId:'a',journey:{origin:'Not allowed'}},{...f.command(),billId:'a'},{...f.command(),newBills:[],removeBills:['b']}];
 const stale=f.command();stale.bills[1].version=7;inputs.push(stale);
 const forged=f.command();forged.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:'forged'};inputs.push(forged);
 const missing=f.command();missing.bills[0].packing={draft,source:{mode:'MANUAL'}};inputs.push(missing);
 for(const body of inputs){await assert.rejects(()=>f.save(body));assert.deepEqual(f.state,before);}
});
test('selected bill scope cannot change parent or sibling and returns selected full projection',async t=>{
 const f=fixture(t),parent=clone(f.state.journeys[0]),sibling=clone(f.state.bills[1]);const r=await f.save({version:5,billId:'a',bills:[{id:'a',version:8,bill:{consigneeName:'Selected'}}]});assert.deepEqual(r.scope,{billId:'a'});assert.deepEqual(r.bills.map(b=>b.id),['a']);assert.equal(r.bills[0].consigneeName,'Selected');assert.deepEqual({...f.state.journeys[0],version:parent.version},parent);assert.deepEqual(f.state.bills[1],sibling);
});
test('archive, trash, parent concurrency and invalid deadline ordering reject the whole save',async t=>{
 const f=fixture(t);for(const key of ['archivedAt','deletedAt']){f.state.journeys[0][key]='2026-12-01';await assert.rejects(()=>f.save(f.command()),{status:409});f.state.journeys[0][key]=null;}
 f.state.bills[0].archivedAt='2026-12-01';const body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:null};await assert.rejects(()=>f.save(body),{status:409});delete f.state.bills[0].archivedAt;
 const invalid=f.command();invalid.deadlines={storageUntil:'2026-12-10',demurrageFrom:'2026-12-09'};await assert.rejects(()=>f.save(invalid));
 f.flags.beforeTransaction=()=>{f.state.journeys[0].version++;};await assert.rejects(()=>f.save(f.command()),{status:409});
});
test('new manual B/L composes existing graph creation and packing save in same scope',async t=>{
 const f=fixture(t),ids=f.state.bills.map(b=>b.id),body=f.command();body.newBills=[{clientKey:randomUUID(),bill:{billNumber:'NEW-001',shipperName:'New sender',consigneeName:'New buyer',containers:[]},packingList:draft}];const r=await f.save(body);assert.equal(f.transactions,1);assert.equal(r.bills.length,3);assert.deepEqual(r.bills.slice(0,2).map(b=>b.id),ids);const b=r.bills[2];assert.equal(b.billNumber,'NEW-001');assert.equal(b.portOfLoading,'Origin');assert.equal(f.state.jobs.length,3);assert.equal(f.state.shipments.length,3);assert.equal(f.state.documents.length,3);assert.deepEqual(b.registerData.packingEditor.groups,draft.groups);await assert.rejects(()=>f.save(body),{status:409});assert.equal(f.state.bills.length,3);
});
test('real routes expose authenticated no-store editor read and atomic PUT',async t=>{
 const f=fixture(t),app=express();app.use(express.json());app.use((req,res,next)=>{req.user=user;next();});app.use('/journeys',require('../src/routes/journeys'));app.use((e,req,res,next)=>res.status(e.status||500).json({message:e.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));const url=`http://127.0.0.1:${server.address().port}/journeys/j/template-editor`;let r=await fetch(url);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);r=await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(f.command())});assert.equal(r.status,200,JSON.stringify(await r.json()));
});
test('existing Excel source is verified through real packing.save before bill identity version changes',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f),base=f.state.bills[0].registerData.packingEditor.revision,body=f.command();body.bills[0].packing={draft:{...draft,sender:'Corrected independent'},source:s.source,baseRevision:base};body.bills[0].bill={shipperName:'B/L correction'};const r=await f.save(body);assert.equal(f.transactions,1);assert.equal(r.bills[0].registerData.packingEditor.source.fileId,s.file.id);assert.equal(r.bills[0].registerData.packingEditor.source.hash,hash(s.bytes));assert.equal(r.bills[0].shipperName,'B/L correction');assert.deepEqual(await fs.readFile(s.filename),s.bytes);assert.deepEqual(r.bills[0].registerData.blSourceData,{keep:'raw original'});assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');
});
test('staged original snapshot version survives a simultaneous register edit and attaches once',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f,{session:true}),body=f.command();body.bills[0].packing={draft,source:s.source,baseRevision:null,workingSet:'INDEPENDENT'};body.bills[0].bill={consigneeName:'Updated'};const r=await f.save(body);assert.equal(f.state.sessions.length,0);assert.equal(f.state.files.length,1);assert.equal(r.bills[0].consigneeName,'Updated');assert.equal(r.bills[0].registerData.packingEditor.source.mode,'EXCEL');assert.deepEqual(await fs.readFile(s.filename),s.bytes);
});
test('changed bytes, shared file source and missing immutable revision cannot manufacture proof',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f),body=f.command();body.bills[0].packing={draft,source:s.source,baseRevision:f.state.bills[0].registerData.packingEditor.revision};const before=clone(f.state);await fs.appendFile(s.filename,'changed');await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);await fs.writeFile(s.filename,s.bytes);f.state.revisions=[];await assert.rejects(()=>f.save(body),{status:409});f.state.revisions=before.revisions;f.state.files.push({...s.file,id:'shared',billId:'b'});await assert.rejects(()=>f.save(body));
});
test('explicit manual working set marker survives another save; unknown saved manual stays independent',async t=>{
 const f=fixture(t);delete f.state.bills[0].registerData.partnerPackingDocument;let body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:null,workingSet:'INDEPENDENT'};let r=await f.save(body);assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');delete f.state.bills[0].registerData.templatePackingWorkingSet;body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:r.bills[0].registerData.packingEditor.revision};r=await f.save(body);assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');
});
test('B/L working cargo is separately versioned and never rewrites original or independent rows',async t=>{
 const f=fixture(t);await sourceFixture(t,f);const old=clone(f.state.bills[0].registerData),body=f.command();body.bills[0].blPackingDraft={...draft,sender:'Manual B/L sender'};const r=await f.save(body);assert.equal(r.bills[0].version,9);assert.deepEqual(r.bills[0].registerData.detachedBlPackingDraft,{...draft,sender:'Manual B/L sender'});assert.deepEqual(r.bills[0].registerData.blSourceData,old.blSourceData);assert.deepEqual(r.bills[0].registerData.packingEditor,old.packingEditor);
});
test('full operational container edits preserve finance, original data and sibling identity',async t=>{
 const f=fixture(t),old=clone(f.state.bills[0].registerData),body=f.command();body.bills[0].bill={containers:[{number:'ABCD1234567',seal:'CORRECTED',size:'40',status:'GATE_OUT',containerType:'40HC',goodsDescription:'Operator correction',driverName:'Driver',vendorName:'Vendor',vehicleNumber:'XX 1',destinationAddress:'Address',notes:'Keep',gateOutAt:'2026-12-05',plannedDeliveryAt:'2026-12-06',strippedAt:null,emptyReturnedAt:null,freeTimeUntil:'2026-12-09'}]};const r=await f.save(body),c=r.bills[0].containers[0];assert.equal(c.status,'GATE_OUT');assert.equal(c.driverName,'Driver');assert.equal(c.goodsDescription,'Operator correction');assert.equal(c.seal,'CORRECTED');assert.deepEqual(r.bills[0].registerData.operational.finance,old.operational.finance);assert.deepEqual(r.bills[0].registerData.blSourceData,old.blSourceData);assert.equal(r.bills[1].version,8);
});
test('whole identity correction reuses normal child revisions and preserves original ports and graph IDs',async t=>{
 const f=fixture(t),before=clone(f.state),body=f.command();body.journey={vesselName:'Corrected Ship',voyageNumber:'02',destination:'Corrected Port'};const r=await f.save(body);assert.equal(r.journey.vesselName,'Corrected Ship');for(const [i,b]of r.bills.entries()){assert.equal(b.vesselName,'Corrected Ship');assert.equal(b.voyageNumber,'02');assert.equal(b.portOfDischarge,'Corrected Port');assert.equal(b.jobId,before.bills[i].jobId);assert.deepEqual(b.registerData.blSourceData,before.bills[i].registerData.blSourceData);}assert.equal(f.state.revisions.filter(x=>x.action==='SEA_BILL_UPDATED').length,2);
});
test('new staged PDF and Excel reuse manual entry attachment proofs inside one append transaction',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f,{session:true}),excel=f.state.sessions[0];excel.extracted={kind:'MANUAL_ENTRY_PACKING',mode:'EXCEL'};
 const bytes=Buffer.from('%PDF- synthetic server-inspected original'),pdf={id:randomUUID(),filename:'bill.pdf',originalName:'Original B/L.pdf',mimeType:'application/pdf',size:bytes.length,hash:hash(bytes),createdById:user.id,expiresAt:new Date(Date.now()+60000).toISOString(),extracted:{batch:true,documentType:'BILL_OF_LADING',fields:{billNumber:'NEW-PDF'},manualEntryPdfProof:{hash:hash(bytes),referenceCount:1}}};await fs.writeFile(path.join(path.dirname(s.filename),pdf.filename),bytes);f.state.sessions.push(pdf);
 const body=f.command();body.newBills=[{clientKey:randomUUID(),bill:{billNumber:'NEW-PDF',containers:[]},packingList:draft,blSourceSessionId:pdf.id,packingSourceSessionId:excel.id,blPackingDraft:{...draft,sender:'PDF working sender'}}];const r=await f.save(body);assert.equal(f.transactions,1);const child=r.bills.find(b=>b.billNumber==='NEW-PDF');assert.ok(child);assert.equal(child.registerData.templatePackingWorkingSet,'INDEPENDENT');assert.equal(child.registerData.packingEditor.source.mode,'EXCEL');assert.equal(child.files.length,2);assert.equal(f.state.sessions.length,1);assert.equal(f.state.sessions[0].extracted.manualEntryClaimed,true);assert.equal(child.registerData.blSourceData.sessionId,pdf.id);assert.equal(child.registerData.blSourceData.hash,hash(bytes));assert.deepEqual(await fs.readFile(path.join(path.dirname(s.filename),'bill.pdf')),bytes);
});
test('new append late failure rolls back all existing edits, newly created graph and staged claims',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f,{session:true});f.state.sessions[0].extracted={kind:'MANUAL_ENTRY_PACKING',mode:'EXCEL'};const before=clone(f.state),body=f.command();body.journey={origin:'Unsaved origin'};body.bills[0].bill={shipperName:'Unsaved sender'};body.newBills=[{clientKey:randomUUID(),bill:{billNumber:'ROLLBACK',containers:[]},packingList:draft,packingSourceSessionId:s.source.sessionId}];f.flags.failAction='PACKING_EDITOR_SAVED';await assert.rejects(()=>f.save(body),/audit failed/);assert.deepEqual(f.state,before);
});
test('new numberless draft correlation keys are persisted, unique and cannot be reused',async t=>{
 const f=fixture(t),key=randomUUID(),body=f.command();body.newBills=[{clientKey:key,bill:{containers:[]},packingList:null}];const r=await f.save(body);assert.equal(r.bills[2].billNumber,null);assert.equal(r.bills[2].registerData.templateEntryKey,key);assert.equal(r.bills[2].registerData.templatePackingWorkingSet,'BILL');const again=f.command();again.newBills=body.newBills;await assert.rejects(()=>f.save(again),{status:409});assert.equal(f.state.bills.length,3);const duplicate=f.command();duplicate.newBills=[{...body.newBills[0],clientKey:randomUUID()}];duplicate.newBills.push(clone(duplicate.newBills[0]));await assert.rejects(()=>f.save(duplicate));
});
test('legacy independent source cannot be silently converted to manual but field-only edits preserve it',async t=>{
 const f=fixture(t),before=clone(f.state),body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:null};await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);delete body.bills[0].packing;body.bills[0].bill={shipperName:'Changed'};const r=await f.save(body);assert.deepEqual(r.bills[0].registerData.partnerPackingDocument,before.bills[0].registerData.partnerPackingDocument);
});
test('final PDF source identity is checked after simultaneous B/L number correction',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f,{mode:'PDF'});f.state.revisions[0].snapshot.packingEditorPdfNumbers=['BL-A'];const before=clone(f.state),body=f.command();body.bills[0].packing={draft,source:s.source,baseRevision:f.state.bills[0].registerData.packingEditor.revision};body.bills[0].bill={billNumber:'DIFFERENT-BL'};await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);
});
test('bill-only rename validates retained PDF source after register update and rolls back',async t=>{
 const f=fixture(t);await sourceFixture(t,f,{mode:'PDF'});f.state.revisions[0].snapshot.packingEditorPdfNumbers=['BL-A'];const before=clone(f.state),body=f.command();body.bills[0].bill={billNumber:'OTHER'};await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);
});
const appendRow=(bill={})=>({clientKey:randomUUID(),bill:{containers:[],...bill},packingList:null});
function blankParent(f){Object.assign(f.state.journeys[0],{vesselName:null,voyageNumber:null,destination:null,activeKey:null});f.state.bills=[];}
test('existing blank parent acquires first appended identity through normal assignment',async t=>{
 const f=fixture(t);blankParent(f);const body=f.command();body.newBills=[appendRow({vesselName:'First',voyageNumber:'99',portOfDischarge:'New port'})];const r=await f.save(body);assert.equal(r.journey.vesselName,'First');assert.equal(r.journey.voyageNumber,'99');assert.equal(r.journey.destination,'New port');assert.ok(f.state.journeys[0].activeKey);assert.equal(f.state.journeys.length,1);
});
test('blank-parent conflicting second append rolls back parent acquisition and every graph',async t=>{
 const f=fixture(t);blankParent(f);const before=clone(f.state),body=f.command();body.newBills=[appendRow({vesselName:'First'}),appendRow({vesselName:'Second'})];await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);
});
test('blank-parent active-key collision rejects without creating children',async t=>{
 const f=fixture(t);blankParent(f);const fields={vesselName:'First',voyageNumber:'99',destination:'New port',period:'2026-12'};f.state.journeys.push({...fields,id:'other',activeKey:require('../src/services/journeys').keyOf(fields)});const before=clone(f.state),body=f.command();body.newBills=[appendRow({vesselName:'First',voyageNumber:'99',portOfDischarge:'New port'})];await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);
});
test('appended children inherit authoritative master IDs and validate links',async t=>{
 const f=fixture(t);Object.assign(f.state.journeys[0],{vesselId:'vessel',voyageId:'voyage'});const links=require('../src/services/vessels');let seen=[];t.mock.method(links,'links',async(tx,body)=>{seen.push(clone(body));assert.equal(body.vesselId,'vessel');assert.equal(body.voyageId,'voyage');return {vesselId:body.vesselId,voyageId:body.voyageId};});const body=f.command();body.newBills=[appendRow()];const r=await f.save(body);assert.equal(r.bills[2].vesselId,'vessel');assert.equal(r.bills[2].voyageId,'voyage');assert.equal(seen.length,1);
 const before=clone(f.state),next=f.command();next.newBills=[appendRow()];links.links.mock.restore();t.mock.method(links,'links',async()=>{throw Object.assign(Error('inactive voyage'),{status:409});});await assert.rejects(()=>f.save(next),/inactive voyage/);assert.deepEqual(f.state,before);
});
test('own null or malformed packing cannot be silently replaced without explicit command',async t=>{
 const f=fixture(t);delete f.state.bills[0].registerData.partnerPackingDocument;
 for(const invalid of [null,{},[],{revision:'bad',source:{mode:'MANUAL'},...draft}]){f.state.bills[0].registerData.packingEditor=invalid;const before=clone(f.state),body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:null};await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);}
});
test('explicit invalid reset recovers malformed metadata but preserves historical legacy source guard',async t=>{
 const f=fixture(t);delete f.state.bills[0].registerData.partnerPackingDocument;f.state.bills[0].registerData.packingEditor={revision:'bad',source:{mode:'MANUAL'}};const body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:null,replaceInvalid:true};const r=await f.save(body);assert.equal(r.bills[0].registerData.packingEditor.source.mode,'MANUAL');assert.notEqual(r.bills[0].registerData.packingEditor.revision,'bad');
 const next=f.command();f.state.bills[1].registerData.packingEditor=null;next.bills[1].packing={draft,source:{mode:'MANUAL'},baseRevision:null,replaceInvalid:true};const before=clone(f.state);await assert.rejects(()=>f.save(next),{status:409});assert.deepEqual(f.state,before);
});
test('explicit invalid upload still validates staged source and saves immutable history',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f,{session:true});f.state.bills[0].registerData.packingEditor=null;let body=f.command();body.bills[0].packing={draft,source:s.source,baseRevision:null,replaceInvalid:true};const before=clone(f.state);await fs.appendFile(s.filename,'bad');await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);await fs.writeFile(s.filename,s.bytes);const r=await f.save(body);assert.equal(r.bills[0].registerData.packingEditor.source.mode,'EXCEL');assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');
});
test('independent retained PDF cannot relabel BILL; omitted role and manual reset preserve independent evidence',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f,{mode:'PDF'});f.state.bills[0].registerData.templatePackingWorkingSet='INDEPENDENT';let body=f.command();body.bills[0].packing={draft,source:s.source,baseRevision:f.state.bills[0].registerData.packingEditor.revision,workingSet:'BILL'};const before=clone(f.state);await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);
 delete body.bills[0].packing.workingSet;let r=await f.save(body);assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:r.bills[0].registerData.packingEditor.revision,workingSet:'INDEPENDENT'};r=await f.save(body);assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');assert.equal(r.bills[0].registerData.packingEditor.source.mode,'MANUAL');assert.ok(r.bills[0].files.some(x=>x.id===s.file.id));
 body=f.command();body.bills[0].packing={draft,source:{mode:'MANUAL'},baseRevision:r.bills[0].registerData.packingEditor.revision,workingSet:'BILL'};const retained=clone(f.state);await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,retained);
});
test('EXCEL source remains independent despite requested BILL role',async t=>{
 const f=fixture(t),s=await sourceFixture(t,f),body=f.command();body.bills[0].packing={draft,source:s.source,baseRevision:f.state.bills[0].registerData.packingEditor.revision,workingSet:'BILL'};const r=await f.save(body);assert.equal(r.bills[0].registerData.templatePackingWorkingSet,'INDEPENDENT');
});
test('append requires UUID clientKey including missing/null and rejects duplicate/reused keys before graph writes',async t=>{
 const f=fixture(t);for(const key of [undefined,null,'bad',1]){const body=f.command();body.newBills=[appendRow()];if(key===undefined)delete body.newBills[0].clientKey;else body.newBills[0].clientKey=key;const before=clone(f.state),transactions=f.transactions;await assert.rejects(()=>f.save(body),{status:422});assert.deepEqual(f.state,before);assert.equal(f.transactions,transactions);}
 const body=f.command(),row=appendRow();body.newBills=[row,clone(row)];const before=clone(f.state);await assert.rejects(()=>f.save(body),{status:422});assert.deepEqual(f.state,before);
 f.state.bills[0].registerData.templateEntryKey=row.clientKey;f.state.bills[0].registerData.trash={deletedAt:'2026-12-01'};const again=f.command();again.newBills=[row];const retained=clone(f.state);await assert.rejects(()=>f.save(again),{status:409});assert.deepEqual(f.state,retained);
});
test('reused append identity rejects before any existing mutation or audit attempt',async t=>{
 const f=fixture(t),row=appendRow();f.state.bills[0].registerData.templateEntryKey=row.clientKey;const before=clone(f.state),body=f.command();body.bills[0].bill={shipperName:'Must not write'};body.newBills=[row];f.flags.failAudit=true;await assert.rejects(()=>f.save(body),{status:409});assert.deepEqual(f.state,before);
});
test('definite rollback rejects are distinguished from lost commit acknowledgements',async t=>{
 const f=fixture(t);await assert.rejects(()=>f.save({...f.command(),version:4}),e=>e.templateEditorRejected===true);const body=f.command();body.journey={origin:'Committed'};f.flags.loseAck=true;await assert.rejects(()=>f.save(body),e=>e.templateEditorRejected===undefined);assert.equal(f.state.journeys[0].data.origin,'Committed');
});

async function approvedModel(t,prepare=()=>{}){
 const f=fixture(t);prepare(f.state);
 for(const bill of f.state.bills){bill.documentKind='BILL_OF_LADING';bill.approvedSnapshot=clone(require('../src/services/seaBills').contentSnapshot(await prisma.seaBill.findUnique({where:{id:bill.id}})));bill.internalStatus='SEA_CHECKED';}
 const model=await import('../../frontend/src/pages/Shipments/savedShipmentModel.mjs');
 const base=await f.read(),local=model.hydrateTemplate(base);
 return {f,model,base,local};
}
for(const [name,parent,children,target] of [
 ['padded parent and children','  Ship  ',['  Ship  ','  Ship  '],'Ship'],
 ['padded parent with clean child','  Ship  ',['  Ship  ','Ship'],'Ship'],
 ['clean parent with padded child','Ship',['  Ship  ','Ship'],'Ship'],
 ['blank parent acquires already matching children',null,['Ship','Ship'],'Ship'],
 ['real identity change','Ship',['Ship','New ship'],'New ship'],
])test(`revision contract: ${name}`,async t=>{
 const {f,model,base,local}=await approvedModel(t,state=>{state.journeys[0].vesselName=parent;state.bills.forEach((b,i)=>b.vesselName=children[i]);});
 local.journey.vesselName=target;
 const changed=base.bills.filter(b=>b.vesselName!==target).map(b=>b.id),before=clone(f.state);
 const without=model.templateCommand(base,local);
 if(changed.length){await assert.rejects(()=>f.save(without),{status:422});assert.deepEqual(f.state,before);}
 local.bills.forEach(row=>{row.revisionNote='User correction '+row.key;});
 const command=model.templateCommand(base,local),saved=await f.save(command);
 assert.equal(model.matchesTemplateWrite(saved,base,command,local),true,'PUT receipt');
 assert.equal(model.matchesTemplateWrite(await f.read(),base,command,local),true,'GET readback');
 for(const old of before.bills){const fresh=f.state.bills.find(b=>b.id===old.id),history=f.state.revisions.filter(r=>r.billId===old.id);
  if(changed.includes(old.id)){assert.equal(fresh.vesselName,target);assert(fresh.version>old.version);assert.equal(history.length,1);assert.equal(history[0].note,'User correction '+old.id);assert.equal(fresh.internalStatus,'SEA_UNCHECKED');assert(!Object.hasOwn(history[0].snapshot,'revisionNote'));}
  else {assert.deepEqual(fresh,old,'unchanged child stays byte-for-byte intact');assert.equal(history.length,0);}
 }
 const reopened=await f.read(),again=model.templateCommand(reopened,model.hydrateTemplate(reopened)),oldBills=clone(f.state.bills),oldHistory=clone(f.state.revisions);
 await f.save(again);assert.deepEqual(f.state.bills,oldBills,'no phantom update after reopen');assert.deepEqual(f.state.revisions,oldHistory);
});
test('revision contract: direct approved correction requires user reason, rejects invalid reasons and verifies audit',async t=>{
 const {f,model,base,local}=await approvedModel(t);local.bills[0].fields.consigneeName='Corrected buyer';
 const before=clone(f.state);
 for(const reason of ['', '   ', 'x'.repeat(2001)]){local.bills[0].revisionNote=reason;await assert.rejects(async()=>f.save(model.templateCommand(base,local)));assert.deepEqual(f.state,before);}
 local.bills[0].revisionNote='  Buyer corrected from original  ';
 const command=model.templateCommand(base,local),saved=await f.save(command);
 assert.equal(model.matchesTemplateWrite(saved,base,command,local),true);assert.equal(saved.bills[0].history[0].note,'Buyer corrected from original');assert.equal(saved.bills[0].revisionNote,undefined);
 assert.deepEqual(f.state.bills[1],before.bills[1]);
});
for(const [parentKey,childKey,target] of [['voyageNumber','voyageNumber','01'],['destination','portOfDischarge','Port']])test(`revision contract: ${parentKey} uses historical child values`,async t=>{
 const {f,model,base,local}=await approvedModel(t,state=>{state.journeys[0][parentKey]='  '+target+'  ';state.bills[0][childKey]='  '+target+'  ';});
 const before=clone(f.state),without=model.templateCommand(base,local);
 await assert.rejects(()=>f.save(without),{status:422});assert.deepEqual(f.state,before);
 local.bills[0].revisionNote='Correct '+parentKey;local.bills[1].revisionNote='Must not revise matching child';
 const command=model.templateCommand(base,local),saved=await f.save(command);
 assert.equal(model.matchesTemplateWrite(saved,base,command,local),true);assert.equal(model.matchesTemplateWrite(await f.read(),base,command,local),true);
 assert.equal(f.state.bills[0][childKey],target);assert.equal(f.state.revisions[0].note,'Correct '+parentKey);assert.deepEqual(f.state.bills[1],before.bills[1]);
});
test('revision contract: real master IDs change only the affected child using validated links',async t=>{
 const {f,model,base,local}=await approvedModel(t,state=>{
  state.vessels=['old','new'].map(id=>({id,name:'Ship',normalizedName:'SHIP',isActive:true,aliases:[]}));
  state.voyages=['old-voyage','new-voyage'].map((id,i)=>({id,vesselId:i?'new':'old',normalizedNumber:'01',period:'2026-12',isActive:true}));
  Object.assign(state.journeys[0],{vesselId:'new',voyageId:'new-voyage'});
  state.bills.forEach((bill,i)=>Object.assign(bill,{vesselId:i?'new':'old',voyageId:i?'new-voyage':'old-voyage',documentKind:'BILL_OF_LADING'}));
 });
 const before=clone(f.state);local.bills[0].revisionNote='Correct master link';
 const command=model.templateCommand(base,local),saved=await f.save(command);
 assert.equal(saved.bills[0].vesselId,'new');assert.equal(saved.bills[0].voyageId,'new-voyage');assert.equal(f.state.revisions[0].note,'Correct master link');
 assert.deepEqual(f.state.bills[1],before.bills[1]);assert.equal(model.matchesTemplateWrite(saved,base,command,local),true);assert.equal(model.matchesTemplateWrite(await f.read(),base,command,local),true);
 const wrong=clone(saved);wrong.bills[0].voyageId='old-voyage';assert.equal(model.matchesTemplateWrite(wrong,base,command,local),false,'receipt checks implicit identity targets');
});
test('revision contract: missing reason on later child rolls back earlier child and its history',async t=>{
 const {f,model,base,local}=await approvedModel(t);local.journey.vesselName='Corrected ship';local.bills[0].revisionNote='First reason';
 const before=clone(f.state);await assert.rejects(()=>f.save(model.templateCommand(base,local)),{status:422});assert.deepEqual(f.state,before);
});
test('revision contract: unchanged blank parent never clears populated child identities or links',async t=>{
 const {f,model,base,local}=await approvedModel(t,state=>{
  Object.assign(state.journeys[0],{vesselName:null,voyageNumber:null,destination:null});
  Object.assign(state.bills[0],{vesselId:'retained-vessel',voyageId:'retained-voyage'});
 });
 local.deadlines.emptyReturnDue='2026-12-15';const before=clone(f.state.bills),command=model.templateCommand(base,local),saved=await f.save(command);
 assert.deepEqual(f.state.bills,before);assert.equal(f.state.revisions.length,0);assert.equal(model.matchesTemplateWrite(saved,base,command,local),true);assert.equal(model.matchesTemplateWrite(await f.read(),base,command,local),true);
});
test('revision contract: independent cargo-only correction retains reason on evidence history and verifies',async t=>{
 const {f,model,base,local}=await approvedModel(t);local.bills[0]=model.changeTemplateOperations(local.bills[0],{...local.bills[0].operations,sender:'Corrected cargo sender'});local.bills[0].revisionNote='Correct cargo sender';
 const before=clone(f.state.bills),command=model.templateCommand(base,local),saved=await f.save(command);
 assert.equal(model.matchesTemplateWrite(saved,base,command,local),true);assert.equal(model.matchesTemplateWrite(await f.read(),base,command,local),true);
 assert.equal(f.state.revisions.find(r=>r.billId==='a').note,'Correct cargo sender');assert.equal(saved.bills[0].internalStatus,before[0].internalStatus);assert.deepEqual(f.state.bills[1],before[1]);
});
