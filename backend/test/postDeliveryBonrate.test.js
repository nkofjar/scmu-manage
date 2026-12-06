const test=require('node:test'),assert=require('node:assert/strict');
const ops=require('../src/services/driverOperations'),dispatch=require('../src/services/driverDispatch');
function fixture(){
 const a={id:'a',jobId:'job',journeyId:'j',billNumber:'BL-A',version:1,containers:[{number:'C1',size:'20'},{number:'SHARED',size:'20'}],registerData:{},files:[{id:'own',filename:'own.pdf',originalName:'Own receipt',category:'POD'}],allocations:[]};
 const b={...structuredClone(a),id:'b',billNumber:'BL-B',containers:[{number:'C2',size:'20'},{number:'SHARED',size:'20'}],files:[{id:'foreign',filename:'foreign.pdf',originalName:'Foreign receipt',category:'POD'}]};
 const work={id:'work-a',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',status:'DRAFT',driverName:'Driver',vehicleNumber:'PA123',origin:'Port',destination:'Warehouse',rateType:'RB',receivedDate:'2026-01-02',receiptReference:'REC1',items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Goods'}],evidenceFileIds:['own']};
 const parent={id:'j',number:'J1',version:1,data:{driverOperations:{works:[work,{...work,id:'work-b',billId:'b',containerNumber:'C2',containerKey:'C2',evidenceFileIds:['foreign']},{...work,id:'unmapped',billId:null,containerNumber:'SHARED',containerKey:'SHARED',evidenceFileIds:[]}],budgets:[{containerKey:'C1',number:'C1',size:'20',rb:2,rk:1}],recaps:[{id:'secret-payroll',amount:'999'}]}},bills:[a,b],files:[]};
 const writes=[],tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jobCharge:{findUnique:async()=>null,findMany:async()=>[]},directorApproval:{findMany:async()=>[]},jptTariff:{findMany:async()=>[]},seaBill:{findUnique:async({where})=>[a,b].find(bill=>bill.id===where.id),update:async({where,data})=>{writes.push(data);const bill=[a,b].find(b=>b.id===where.id);bill.version+=data.version?.increment||0;return bill;}},shippingJourney:{findUnique:async()=>parent,update:async({data})=>{writes.push(data);if(data.data)parent.data=structuredClone(data.data);parent.version+=data.version?.increment||0;return parent;}},activityLog:{create:async({data})=>data}};
 return {a,b,parent,work,tx,writes};
}
const user={id:'staff',name:'Staff',role:'ADMIN'};
function setup(){const f=fixture(),company={id:'dd597ed2-fad1-5482-ab82-8f2bb84d8852',name:'SCMU',isInternal:true,isActive:true};f.tx.driver={findUnique:async()=>({id:'driver',name:'Driver',isActive:true,employmentType:'INTERNAL',companyId:'dd597ed2-fad1-5482-ab82-8f2bb84d8852',company})};f.tx.vehicle={findUnique:async()=>({id:'vehicle',registrationNo:'PA123',isActive:true,ownershipType:'OWN',companyId:'dd597ed2-fad1-5482-ab82-8f2bb84d8852',company})};f.tx.company={findUnique:async({where})=>({id:where.id,name:'SCMU',isInternal:true,isActive:true})};return f;}
function input(f){return {...f.work,driverId:'driver',vehicleId:'vehicle',items:[],deliveries:[{id:'delivery',billId:'a',containerNumber:'C1',recipient:'Owner One',destination:'Store One',items:[{owner:'Owner One',collyCount:2,collyType:'SAK',goodsType:'Rice',packageWeightKg:25}],receivedDate:'2026-01-02',receiptReference:'RECEIPT-001',evidenceFileIds:['own']}]};}
test('new saved work enforces POST_DELIVERY and operational expense despite client policy or purpose; legacy edits remain unclassified',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const policy of [undefined,null,'LEGACY','POST_DELIVERY']){
  const f=setup(),work={...input(f),recordingPolicy:policy,economicPurpose:'DRIVER_WAGE',wageSnapshot:{pricingStatus:'PRICED',amount:'999999'},revenueSnapshot:{pricingStatus:'PRICED',amount:'999999'}};
  const save=(id,version,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version,work}):ops.saveWork(f.tx,user,'j',id,{version,work});
  const saved=await save(null,1,work);assert.equal(saved.recordingPolicy,'POST_DELIVERY');assert.equal(saved.receivedDate,'2026-01-02');assert.equal(saved.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(saved.expenseSnapshot.pricingStatus,'UNPRICED');assert.equal(saved.expenseSnapshot.amount,null);assert.equal(saved.wageSnapshot,undefined);
  const edited=await save(saved.id,2,{...saved,recordingPolicy:null,economicPurpose:null});assert.equal(edited.recordingPolicy,'POST_DELIVERY');assert.equal(edited.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(edited.wageSnapshot,undefined);
  const reloaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);assert.equal(reloaded.economicPurpose,'OPERATIONAL_EXPENSE');assert.deepEqual(reloaded.expenseSnapshot,edited.expenseSnapshot);assert.equal(reloaded.wageSnapshot,undefined);
  const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);assert.equal(stored.economicPurpose,'OPERATIONAL_EXPENSE');assert.deepEqual(stored.expenseSnapshot,edited.expenseSnapshot);assert.equal(stored.wageSnapshot,undefined);
 }
 for(const scope of ['journey','bill']){
  const f=fixture(),work={...f.work,recordingPolicy:'POST_DELIVERY',economicPurpose:'COMPANY_REVENUE',revenueSnapshot:{pricingStatus:'PRICED',amount:'999999'}};
  const saved=await (scope==='bill'?scoped.saveWork(f.tx,user,'a','work-a',{version:1,work}):ops.saveWork(f.tx,user,'j','work-a',{version:1,work}));assert.notEqual(saved.recordingPolicy,'POST_DELIVERY');assert.equal(Object.hasOwn(saved,'economicPurpose'),false);assert.equal(saved.revenueSnapshot,undefined);
  const reloaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);assert.equal(Object.hasOwn(reloaded,'economicPurpose'),false);assert.equal(reloaded.revenueSnapshot,undefined);assert.equal(Object.hasOwn(f.parent.data.driverOperations.works.find(w=>w.id===saved.id),'economicPurpose'),false);
 }
});
test('completed children without uploads save reload and print read-only in both scopes',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const rateType of ['RB','RK','TONASE','RBS'])for(const selection of [[],undefined]){
  const f=setup(),work={...input(f),rateType,driverId:null,vehicleId:null};f.parent.data.driverOperations.recaps=[];work.deliveries[0].evidenceFileIds=selection;delete work.evidenceFileIds;const budgets=structuredClone(f.parent.data.driverOperations.budgets);
  const saved=await(scope==='bill'?scoped.saveWork(f.tx,user,'a',null,{version:1,work}):ops.saveWork(f.tx,user,'j',null,{version:1,work}));assert.equal(saved.receivedDate,'2026-01-02');assert.deepEqual(saved.evidenceFileIds,[]);assert.deepEqual(saved.deliveries[0].evidenceFileIds,[]);
  const reload=(await(scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);assert.deepEqual(reload.deliveries[0].evidenceFileIds,[]);
  const printed=await(scope==='bill'?dispatch.printBill(f.tx,user,'a',saved.id,{version:2,paperColor:'PINK'}):dispatch.printJourney(f.tx,user,'j',saved.id,{version:2,paperColor:'PINK'})),issued=printed.snapshot;assert(printed.bytes.length>1000);assert.deepEqual(issued.evidenceFileIds,[]);assert.deepEqual(issued.deliveries[0].evidenceFileIds,[]);assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).status,'DRAFT');assert.equal(f.parent.version,2);assert.deepEqual(f.parent.data.driverOperations.budgets,budgets);assert.deepEqual(ops.usage(ops.state(f.parent),'C1'),{rb:0,rk:0});
 }
});

test('attachment-free child readiness is derived in aggregate and bill views without mutating history',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const status of ['DRAFT','REJECTED','SUBMITTED','VERIFIED','CANCELLED']){
  const f=setup(),work=input(f);f.parent.data.driverOperations.recaps=[];work.deliveries[0].evidenceFileIds=[];
  const saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);stored.status=status;
  const before=structuredClone(f.parent),expected=['SUBMITTED','VERIFIED'].includes(status)?'IN_BON':['DRAFT','REJECTED'].includes(status)?'READY':'MISSING';
  assert.equal((await ops.list(f.tx,'j')).works.find(w=>w.id===saved.id).evidenceStatus,expected,status);
  assert.equal((await scoped.list(f.tx,'a')).works.find(w=>w.id===saved.id).evidenceStatus,expected,status);
  assert.deepEqual(f.parent,before);assert.equal(f.writes.length,1);
 }
});
test('optional child selections still reject malformed, missing, sibling and wrong-category evidence',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const ids of [false,0,'own',['missing'],['foreign'],['own','own'],['supporting']]){
  const f=setup(),work=input(f);f.a.files.push({id:'supporting',filename:'supporting.pdf',category:'SUPPORTING'});work.deliveries[0].evidenceFileIds=ids;
  await assert.rejects(scope==='bill'?scoped.saveWork(f.tx,user,'a',null,{version:1,work}):ops.saveWork(f.tx,user,'j',null,{version:1,work}),e=>e.status===422,`${scope}: ${JSON.stringify(ids)}`);
  assert.equal(f.writes.length,0);
 }
});
test('provided optional child evidence is revalidated on edit and direct publication',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const action of ['edit','publish'])for(const change of ['missing','sibling','category']){
  const f=setup(),work=input(f),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work});
  if(change==='missing')f.a.files=[];else if(change==='category')f.a.files[0].category='SUPPORTING';else f.parent.data.driverOperations.works.find(w=>w.id===saved.id).deliveries[0].evidenceFileIds=['foreign'];
  const before=structuredClone(f.parent),writes=f.writes.length,version=f.parent.version,stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);
  const call=action==='edit'?(scope==='bill'?scoped.saveWork(f.tx,user,'a',saved.id,{version,work:stored}):ops.saveWork(f.tx,user,'j',saved.id,{version,work:stored})):(scope==='bill'?dispatch.printBill(f.tx,user,'a',saved.id,{version,paperColor:'PINK'}):dispatch.printJourney(f.tx,user,'j',saved.id,{version,paperColor:'PINK'}));
  await assert.rejects(call,e=>e.status===422,`${scope} ${action} ${change}`);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);
 }
});
test('post-delivery save rejects incomplete actuals or a different physical container, including edits',async()=>{
 for(const field of ['deliveries','recipient','items','owner','collyCount','collyType','goodsType','receivedDate','containerNumber']){
  const f=setup(),work=input(f);if(field==='deliveries')delete work.deliveries;else if(field==='containerNumber'){f.b.containers.push({number:'C1',size:'20'});work.deliveries.push({...work.deliveries[0],id:'two',billId:'b',containerNumber:'C2',evidenceFileIds:['foreign']});}else if(['owner','collyCount','collyType','goodsType'].includes(field))work.deliveries[0].items[0][field]=null;else work.deliveries[0][field]=field==='items'?[]:null;
  await assert.rejects(ops.saveWork(f.tx,user,'j',null,{version:1,work}),field);assert.equal(f.writes.length,0,field);
 }
 const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)});saved.deliveries[0].recipient=null;await assert.rejects(ops.saveWork(f.tx,user,'j',saved.id,{version:2,work:saved}));assert.equal(f.writes.length,1);
});
test('journey receipt evidence and child receipt references persist across same-container cross-B/L realization',async()=>{
 const f=setup(),work=input(f);f.b.containers.push({number:'C1',size:'20'});f.parent.files=[{id:'journey-receipt',filename:'receipt.pdf',category:'DELIVERY_RECEIPT'}];work.deliveries[0].evidenceFileIds=['journey-receipt'];work.deliveries.push({...work.deliveries[0],id:'second',billId:'b',recipient:'Owner Two',receivedDate:'2026-02-03',receiptReference:'RECEIPT-002',evidenceFileIds:['foreign']});delete work.items;
 const saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work});assert.equal(saved.receivedDate,'2026-02-03');assert.equal(saved.deliveries[0].receiptReference,'RECEIPT-001');assert.equal(saved.deliveries[1].receiptReference,'RECEIPT-002');
 assert.deepEqual(ops.usage(ops.state(f.parent),'C1'),{rb:0,rk:0});
 const scoped=require('../src/services/billDriverOperations');for(const billId of ['a','b']){const view=(await scoped.list(f.tx,billId)).works.find(w=>w.id===saved.id);assert.equal(view.recordingPolicy,'POST_DELIVERY');assert(!JSON.stringify(view).includes('journey-receipt'));assert(!JSON.stringify(view).includes(JSON.stringify(billId==='a'?'foreign':'own')));}
 for(const change of ['foreign','supporting','archived']){const g=setup(),w=input(g);g.parent.files=[{id:'journey',filename:'receipt.pdf',category:change==='supporting'?'SUPPORTING':'POD'}];w.deliveries[0].evidenceFileIds=[change==='foreign'?'foreign':'journey'];if(change==='archived')g.a.archivedAt=new Date();await assert.rejects(ops.saveWork(g.tx,user,'j',null,{version:1,work:w}));assert.equal(g.writes.length,0);}
});
test('BONRATE publishes a complete draft and remains immutable across versions, source edits and archived history',async()=>{
 const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)}),body={version:2,documentType:'BONRATE',confirmed:true};
 const snapshot=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);assert.equal(snapshot.documentType,'BONRATE');assert.equal(snapshot.receivedDate,'2026-01-02');assert.equal(snapshot.taskDate,'2026-01-02');assert.equal(snapshot.recordingPolicy,'POST_DELIVERY');assert.equal(snapshot.deliveries[0].receiptReference,'RECEIPT-001');const bytes=dispatch.pdf(snapshot);assert(bytes.length>1000);
 assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).status,'DRAFT');
 f.parent.data.driverOperations.works.find(w=>w.id===saved.id).instructions='CHANGED';
 const retry=await dispatch.getJourney(f.tx,'j',saved.id,snapshot.id);assert.equal(retry.id,snapshot.id);assert.deepEqual(dispatch.pdf(retry),bytes);assert.equal(f.parent.version,2);
 f.parent.archivedAt=new Date();f.a.archivedAt=new Date();assert.deepEqual(dispatch.pdf(await dispatch.getBill(f.tx,'a',saved.id,snapshot.id)),bytes);assert.equal((await dispatch.listBill(f.tx,'a',saved.id)).data.length,1);
 for(const type of ['TRANSPORT_ORDER','DELIVERY_NOTE']){const g=setup(),w=await ops.saveWork(g.tx,user,'j',null,{version:1,work:input(g)});await assert.rejects(dispatch.issueBill(g.tx,user,'a',w.id,{version:2,documentType:type,taskDate:'2026-01-02',confirmed:true}),e=>e.status===410);assert.equal(g.writes.length,1);}
 const legacy=setup();await assert.rejects(dispatch.issueBill(legacy.tx,user,'a','work-a',{version:1,documentType:'BONRATE',confirmed:true}),e=>e.status===410);assert.equal(legacy.writes.length,0);
});
test('journey publication and history return exact aggregate snapshot without leaking evidence into bill projections',async()=>{
 const f=setup(),work=input(f);f.parent.data.driverOperations.recaps=[];f.b.containers.push({number:'C1',size:'20'});f.parent.files=[{id:'journey-proof',filename:'journey.pdf',category:'POD'}];work.deliveries[0].evidenceFileIds=['journey-proof'];work.deliveries.push({...work.deliveries[0],id:'two',billId:'b',evidenceFileIds:['foreign']});const saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work});
 const snapshot=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);assert.deepEqual(snapshot.evidenceFileIds,['journey-proof','foreign']);assert.equal((await dispatch.listJourney(f.tx,'j',saved.id)).data[0].id,snapshot.id);assert.deepEqual(dispatch.pdf(await dispatch.getJourney(f.tx,'j',saved.id,snapshot.id)),dispatch.pdf(snapshot));await assert.rejects(dispatch.getJourney(f.tx,'j','work-b',snapshot.id),e=>e.status===404);
 for(const id of ['a','b']){const history=await dispatch.listBill(f.tx,id,saved.id);assert(!JSON.stringify(history.data.map(d=>({...d,pdfBase64:undefined}))).includes('journey-proof'));}
 const retry=await dispatch.getJourney(f.tx,'j',saved.id,snapshot.id);assert.equal(retry.id,snapshot.id);assert.equal(f.parent.version,2);
});
test('journey HTTP exposes aggregate BONRATE issue, history and immutable PDF with bill-route parity',async()=>{
 const express=require('express'),jwt=require('jsonwebtoken'),prisma=require('../src/prisma'),f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)});f.parent.data.driverOperations.budgets=[];const snapshot=require('./helpers/driverDispatchHistory').archive(f.parent.data.driverOperations.works.find(w=>w.id===saved.id),f.parent);const original={};for(const k of ['user','seaBill','shippingJourney','company','activityLog','$transaction'])original[k]=prisma[k];const oldSecret=process.env.JWT_SECRET;process.env.JWT_SECRET='post-delivery-test-secret';let server;
 try{Object.assign(prisma,f.tx);prisma.user={findUnique:async()=>({...user,isActive:true})};prisma.$transaction=async fn=>fn(f.tx);const app=express();app.use(express.json());app.use('/api/journeys',require('../src/routes/journeys'));app.use(require('../src/middleware/errorHandler').errorHandler);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api/journeys/j/driver-operations/works/${saved.id}`,headers={'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({id:user.id},process.env.JWT_SECRET)},body=JSON.stringify({version:2,documentType:'BONRATE'});assert.equal((await fetch(base+'/dispatch',{method:'POST',headers:{'Content-Type':'application/json'},body})).status,401);const issued=await fetch(base+'/dispatch',{method:'POST',headers,body});assert.equal(issued.status,410);const history=await fetch(base+'/dispatches',{headers});assert.equal(history.status,200);assert.equal((await history.json()).data[0].id,snapshot.id);const pdf=await fetch(base+`/dispatches/${snapshot.id}/pdf`,{headers});assert.equal(pdf.status,200);assert.equal(pdf.headers.get('cache-control'),'private, no-store');assert.deepEqual(Buffer.from(await pdf.arrayBuffer()),dispatch.pdf(snapshot));assert.equal((await fetch(base+'/dispatch',{method:'POST',headers,body})).status,410);assert.equal(f.parent.version,2);assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).status,'DRAFT');assert.deepEqual(f.parent.data.driverOperations.budgets,[]);
 }finally{if(server)await new Promise(r=>server.close(r));Object.assign(prisma,original);if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;}
});
test('BONRATE PDF prints actual deliveries once, receipt references, units and RB/RK title',async()=>{
 for(const rateType of ['RB','RK','TONASE','RBS']){const f=setup(),work=input(f);work.rateType=rateType;work.deliveries.push({...work.deliveries[0],id:'two',recipient:'Owner Two',items:[{owner:'Owner Two',collyCount:3,collyType:'DRUM',goodsType:'Oil'}],receivedDate:'2026-02-03',receiptReference:'RECEIPT-002'});const saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work});const snapshot=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),pdf=await getDocument({data:new Uint8Array(dispatch.pdf(snapshot)),useSystemFonts:true}).promise;let text='';for(let n=1;n<=pdf.numPages;n++)text+=(await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');await pdf.cleanup();for(const expected of ['SURAT JALAN MOBIL',`BONRATE ${rateType}`,'2026-02-03','2026-01-02','RECEIPT-001','RECEIPT-002','SAK','DRUM','25 kg/kemasan'])assert(text.includes(expected),expected);assert.equal(text.split('Rice').length-1,1);assert.equal(text.split('Oil').length-1,1);}
});
test('historically issued BONRATE permits administrative edits and unlinked cancellation with immutable bytes',async()=>{
 const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id),old=require('./helpers/driverDispatchHistory').archive(stored,f.parent),bytes=dispatch.pdf(old);await ops.saveWork(f.tx,user,'j',saved.id,{version:2,work:{...stored,notes:'Corrected after printing'}});assert.equal((await require('../src/services/billDriverOperations').list(f.tx,'a')).works.find(w=>w.id===saved.id).bonrateIssued,true);await ops.transition(f.tx,user,'j',saved.id,{version:3,status:'CANCELLED',reason:'Duplicate'});assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).status,'CANCELLED');assert.deepEqual(dispatch.pdf(await dispatch.getJourney(f.tx,'j',saved.id,old.id)),bytes);
});
test('post-delivery records accept manual identities on create and existing MASTER_IDS edits without trusting client classification',async()=>{
 for(const edit of [false,true]){const f=setup();let work=input(f),id=null,version=1;if(edit){const saved=await ops.saveWork(f.tx,user,'j',null,{version,work});work=saved;id=saved.id;version++;f.parent.data.driverOperations.works.find(w=>w.id===id).identityPolicy='MASTER_IDS';}Object.assign(work,{driverId:null,vehicleId:null,driverName:' Manual   Driver ',vehicleNumber:'pa 999',driverEmploymentType:'INTERNAL',vehicleOwnershipType:'OWN',identityPolicy:'MASTER_IDS'});const saved=await ops.saveWork(f.tx,user,'j',id,{version,work});assert.equal(saved.driverId,null);assert.equal(saved.vehicleId,null);assert.equal(saved.driverName,'Manual Driver');assert.equal(saved.vehicleNumber,'PA 999');assert.equal(saved.driverEmploymentType,null);assert.equal(saved.vehicleOwnershipType,null);assert.notEqual(saved.identityPolicy,'MASTER_IDS');assert.equal(saved.status,'DRAFT');}
 for(const field of ['driverName','vehicleNumber']){const f=setup(),work={...input(f),driverId:null,vehicleId:null};work[field]=' ';await assert.rejects(ops.saveWork(f.tx,user,'j',null,{version:1,work}),e=>[409,422].includes(e.status));assert.equal(f.writes.length,0);}
});
test('post-delivery validation cannot grandfather changed receipt categories or cross-container stored children',async()=>{
 for(const change of ['category','container']){const f=setup(),work=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)});if(change==='category')f.a.files[0].category='SUPPORTING';else{const stored=f.parent.data.driverOperations.works.find(w=>w.id===work.id);stored.deliveries[0].containerNumber='SHARED';stored.deliveries[0].containerKey='SHARED';}await assert.rejects(ops.saveWork(f.tx,user,'j',work.id,{version:2,work:f.parent.data.driverOperations.works.find(w=>w.id===work.id)}),e=>[409,422].includes(e.status));assert.equal(f.writes.length,1);}
});
test('bill-scoped completed child accepts journey receipt without exposing its evidence identifiers',async()=>{
 const f=setup();f.parent.files=[{id:'journey-proof',filename:'journey.pdf',category:'POD'}];const work=input(f);work.deliveries[0].evidenceFileIds=['journey-proof'];work.evidenceFileIds=['journey-proof'];const scoped=require('../src/services/billDriverOperations'),saved=await scoped.saveWork(f.tx,user,'a',null,{version:1,work});assert.equal(saved.recordingPolicy,'POST_DELIVERY');assert.deepEqual(saved.evidenceFileIds,[]);assert(!JSON.stringify(saved).includes('journey-proof'));const reload=(await scoped.list(f.tx,'a')).works.find(w=>w.id===saved.id);assert.deepEqual(reload,saved);assert.equal(f.parent.version,2);
});
test('separate realized works share receipt evidence and reference without reserving retired quota',async()=>{
 const f=setup(),budgets=structuredClone(f.parent.data.driverOperations.budgets);for(let i=0;i<2;i++){const saved=await ops.saveWork(f.tx,user,'j',null,{version:1+i,work:input(f)});assert.equal(saved.status,'DRAFT');assert.equal(saved.deliveries[0].receiptReference,'RECEIPT-001');}assert.deepEqual(ops.usage(ops.state(f.parent),'C1'),{rb:0,rk:0});assert.deepEqual(f.parent.data.driverOperations.budgets,budgets);
});

test('TONASE and RBS remain distinct saved rate types in aggregate and bill projections',async()=>{
 const scoped=require('../src/services/billDriverOperations');for(const rateType of ['TONASE','RBS']){const f=setup(),work={...input(f),rateType};f.parent.data.driverOperations.recaps=[];const saved=await scoped.saveWork(f.tx,user,'a',null,{version:1,work});assert.equal(saved.rateType,rateType);assert.equal((await scoped.list(f.tx,'a')).works.find(w=>w.id===saved.id).rateType,rateType);assert.equal((await ops.list(f.tx,'j')).works.find(w=>w.id===saved.id).rateType,rateType);const edited=await scoped.saveWork(f.tx,user,'a',saved.id,{version:2,work:{...f.parent.data.driverOperations.works.find(w=>w.id===saved.id),notes:'Edited'}});assert.equal(edited.rateType,rateType);}
});
test('all retired statuses reject before database access regardless of rate or role',async()=>{
 for(const rateType of ['RB','RK','TONASE','RBS'])for(const status of ['SUBMITTED','VERIFIED','REJECTED'])for(const role of ['ADMIN','SUPER_ADMIN']){
  let reads=0;const tx=new Proxy({},{get(){reads++;throw Error('Retired transition reached database');}});await assert.rejects(ops.transition(tx,{...user,role},'j','w',{version:1,status,rateType,proofChecked:true}),e=>e.status===410);assert.equal(reads,0);
 }
});

test('each child master route resolves authoritative destination and retains snapshot through edit and publication',async()=>{
 const f=setup();f.parent.data.driverOperations.recaps=[];let calls=0;f.tx.route={findUnique:async({where})=>{calls++;return {id:where.id,isActive:true,name:'Delivery route',originCity:'Port',originState:'Papua',destCity:'Store '+where.id,destState:'Papua'};}};const work=input(f);work.deliveries[0].routeId='one';work.deliveries[0].routeSnapshot={destCity:'FORGED'};work.deliveries[0].destination='FORGED';work.deliveries.push({...work.deliveries[0],id:'second',routeId:'two'});const saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work});assert.equal(calls,2);assert.equal(saved.deliveries[0].destination,'Store one, Papua');assert.equal(saved.deliveries[1].destination,'Store two, Papua');assert.equal(saved.deliveries[0].routeSnapshot.destCity,'Store one');
 f.tx.route.findUnique=async()=>{throw Error('unchanged historical route must not be reloaded');};const edit=structuredClone(saved);for(const d of edit.deliveries){d.destination='FORGED';d.routeSnapshot={destCity:'FORGED'};}const edited=await ops.saveWork(f.tx,user,'j',saved.id,{version:2,work:edit});assert.deepEqual(edited.deliveries,saved.deliveries);const snapshot=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);assert.deepEqual(snapshot.deliveries.map(d=>d.routeSnapshot),saved.deliveries.map(d=>d.routeSnapshot));assert.deepEqual((await dispatch.getJourney(f.tx,'j',saved.id,snapshot.id)).deliveries,snapshot.deliveries);
 for(const inactive of [null,{id:'inactive',isActive:false}]){const g=setup(),w=input(g);g.tx.route={findUnique:async()=>inactive};w.deliveries[0].routeId='inactive';await assert.rejects(ops.saveWork(g.tx,user,'j',null,{version:1,work:w}),e=>e.status===422&&/rute aktif/i.test(e.message));assert.equal(g.writes.length,0);}
});
test('persisted MASTER_IDS marker does not override valid manual identity readiness',async()=>{
 const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:{...input(f),driverId:null,vehicleId:null}});f.parent.data.driverOperations.works.find(w=>w.id===saved.id).identityPolicy='MASTER_IDS';const snapshot=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);assert.equal(snapshot.driverName,saved.driverName);assert.equal(f.parent.version,2);
});
test('retired quota creation and scheme selection methods are absent without altering historical budgets',async()=>{
 const f=setup(),before=structuredClone(f.parent);for(const name of ['setBudget','quotaRequest'])assert.equal(ops[name],undefined);
 for(const method of ['quotaContext','approveQuota'])assert.equal(ops[method],undefined,method);assert.deepEqual(f.parent,before);
});

test('non-quota works do not require quota-only reconciliation of legacy RB/RK bons',async()=>{
 for(const rateType of ['TONASE','RBS']){const f=setup();f.parent.data.driverBons=[{id:'legacy',status:'DRAFT',rbCount:1,rkCount:0}];f.parent.data.driverOperations.budgets=[];const saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:{...input(f),rateType}});assert.deepEqual(ops.usage(ops.state(f.parent),'C1'),{rb:0,rk:0});}
});
test('current BONRATE print needs neither confirmation nor budget and never changes financial state',async()=>{
 for(const scope of ['bill','journey'])for(const status of ['DRAFT','SUBMITTED','VERIFIED','REJECTED'])for(const rateType of ['RB','RK','RBS','TONASE']){const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:{...input(f),rateType}}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);stored.status=status;f.parent.data.driverOperations.budgets=[];for(const model of ['jobCharge','directorApproval','driverPayroll','jobPayment'])f.tx[model]=new Proxy({},{get(){assert.fail('Print must not access finance');}});const before=structuredClone(f.parent),writes=f.writes.length,printed=await dispatch[scope==='bill'?'printBill':'printJourney'](f.tx,user,scope==='bill'?'a':'j',saved.id,{version:2,paperColor:'WHITE'});assert.equal(printed.snapshot.rateType,rateType);assert(printed.bytes.length>1000);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);}
});
test('current print permits payroll-locked work without writes while mutation stays locked',async()=>{
 for(const scope of ['bill','journey']){const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);stored.payrollId='locked-payroll';const before=structuredClone(f.parent);const printed=await dispatch[scope==='bill'?'printBill':'printJourney'](f.tx,user,scope==='bill'?'a':'j',saved.id,{version:2,paperColor:'PINK'});assert(printed.bytes.length>1000);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,1);await assert.rejects(ops.saveWork(f.tx,user,'j',saved.id,{version:2,work:stored}),e=>e.status===409);}
});
test('direct publication keeps readiness, lifecycle, source ownership, optional evidence and version guards',async()=>{
 for(const scope of ['journey','bill'])for(const change of ['cancelled','unknown-status','parent-archived','parent-deleted','bill-archived','bill-register-archived','bill-deleted','sibling-archived','recipient','goods','received-date','completion-date','container-size','child-container','seal','missing-evidence','foreign-evidence','category','role','version','sibling-work']){
  const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);let actor=user,version=2,workId=saved.id;
  if(change==='cancelled')stored.status='CANCELLED';if(change==='unknown-status')stored.status='UNKNOWN';if(change==='parent-archived')f.parent.archivedAt='2026-01-03';if(change==='parent-deleted')f.parent.deletedAt='2026-01-03';if(change==='bill-archived')f.a.archivedAt='2026-01-03';if(change==='bill-register-archived')f.a.registerData.archivedAt='2026-01-03';if(change==='bill-deleted')f.a.registerData.trash={deletedAt:'2026-01-03'};
  if(change==='sibling-archived'){f.b.containers.push({number:'C1',size:'20'});stored.deliveries.push({...structuredClone(stored.deliveries[0]),id:'sibling',billId:'b',evidenceFileIds:['foreign']});f.b.archivedAt='2026-01-03';}
  if(change==='recipient')stored.deliveries[0].recipient=null;if(change==='destination')stored.deliveries[0].destination=null;if(change==='goods')stored.deliveries[0].items=[];if(change==='received-date')stored.deliveries[0].receivedDate='2999-01-01';if(change==='completion-date')stored.receivedDate='2026-01-01';if(change==='container-size')f.a.containers[0].size='40';if(change==='child-container')stored.deliveries[0].containerNumber='SHARED';if(change==='seal')f.a.containers[0].seal='NEW-SEAL';
  if(change==='missing-evidence')f.a.files=[];if(change==='foreign-evidence')stored.deliveries[0].evidenceFileIds=['foreign'];if(change==='category')f.a.files[0].category='SUPPORTING';if(change==='role')actor={...user,role:'CUSTOMER'};if(change==='version')version=1;if(change==='sibling-work')workId=scope==='bill'?'work-b':'missing';
  const before=structuredClone(f.parent);await assert.rejects(scope==='bill'?dispatch.printBill(f.tx,actor,'a',workId,{version,paperColor:'PINK'}):dispatch.printJourney(f.tx,actor,'j',workId,{version,paperColor:'PINK'}),e=>[403,404,409,422].includes(e.status),`${scope} ${change}`);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,1);
 }
});
test('unissued completed BONRATE can still be cancelled without allocating quota',async()=>{
 const scoped=require('../src/services/billDriverOperations');for(const scope of ['journey','bill']){const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)});f.parent.data.driverOperations.budgets=[];const move=body=>scope==='bill'?scoped.transition(f.tx,user,'a',saved.id,body):ops.transition(f.tx,user,'j',saved.id,body);await move({version:2,status:'CANCELLED',reason:'Recorded in error'});assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).status,'CANCELLED');assert.deepEqual(f.parent.data.driverOperations.budgets,[]);const writes=f.writes.length;await assert.rejects(scope==='bill'?dispatch.printBill(f.tx,user,'a',saved.id,{version:3,paperColor:'PINK'}):dispatch.printJourney(f.tx,user,'j',saved.id,{version:3,paperColor:'PINK'}),e=>e.status===409);assert.equal(f.writes.length,writes);}
});
test('printed draft exposes no payroll APIs and exact historical BONRATE never rerenders',async()=>{
 for(const scope of ['journey','bill']){
  const f=setup(),saved=await ops.saveWork(f.tx,user,'j',null,{version:1,work:input(f)}),snapshot=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id),issue=()=>scope==='bill'?dispatch.getBill(f.tx,'a',saved.id,snapshot.id):dispatch.getJourney(f.tx,'j',saved.id,snapshot.id),bytes=dispatch.pdf(snapshot);
  for(const name of ['wageEstimate','wageSelection','createWage'])assert.equal(ops[name],undefined);assert.equal(f.parent.version,2);
  const renderer=require('../src/services/bonratePdf'),original=renderer.renderBonratePdf;
  try{renderer.renderBonratePdf=async()=>{assert.fail('Saved immutable BONRATE must never rerender');};f.tx.company.findUnique=async()=>{assert.fail('Historical company must not be reloaded');};const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);stored.deliveries[0].recipient=null;stored.deliveries[0].evidenceFileIds=['deleted-proof'];f.parent.archivedAt='2026-01-03';f.a.archivedAt='2026-01-03';
   const replay=await issue();assert.equal(replay.id,snapshot.id);assert.deepEqual(dispatch.pdf(replay),bytes);assert.equal(f.parent.version,2);
   const historical=scope==='bill'?await dispatch.getBill(f.tx,'a',saved.id,snapshot.id):await dispatch.getJourney(f.tx,'j',saved.id,snapshot.id);assert.deepEqual(dispatch.pdf(historical),bytes);historical.pdfBase64=Buffer.from('corrupt saved PDF').toString('base64');assert.throws(()=>dispatch.pdf(historical),e=>e.status===409);assert.equal(f.writes.length,1);
  }finally{renderer.renderBonratePdf=original;}
 }
});
test('retired legacy dispatch denies both document types regardless of confirmation',async()=>{
 for(const documentType of ['TRANSPORT_ORDER','DELIVERY_NOTE'])for(const confirmed of [undefined,false,true]){const f=setup();await assert.rejects(dispatch.issueBill(f.tx,user,'a','work-a',{version:1,documentType,confirmed}),e=>e.status===410);assert.equal(f.writes.length,0);}
});
test('multi-container POST_DELIVERY saves and reloads one parent with authoritative identities in both scopes',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill']){
  const f=setup(),work=input(f);f.parent.data.driverOperations.recaps=[];
  f.a.containers.push({number:'C3',size:'40',seal:'SEAL-3'});
  work.containerNumbers=['C1','C3'];work.containers=[{number:'FORGED',size:'21',seal:'FORGED'}];
  work.deliveries.push({...structuredClone(work.deliveries[0]),id:'third',containerNumber:'C3'});
  const save=(id,version,w)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version,work:w}):ops.saveWork(f.tx,user,'j',id,{version,work:w});
  const saved=await save(null,1,work),expected=[{number:'C1',size:'20',seal:null},{number:'C3',size:'40',seal:'SEAL-3'}];
  assert.deepEqual(saved.containerNumbers,['C1','C3']);assert.deepEqual(saved.containers,expected);assert.equal(saved.containerNumber,'C1');assert.equal(saved.size,'20');
  const reload=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);
  assert.deepEqual(reload.containerNumbers,saved.containerNumbers);assert.deepEqual(reload.containers,expected);assert.equal(reload.evidenceStatus,'READY');
  const edited=await save(saved.id,2,{...reload,notes:'Unrelated edit'});assert.deepEqual(edited.containers,expected);
  assert.equal(f.parent.data.driverOperations.works.filter(w=>w.id===saved.id).length,1);assert.equal(f.writes.length,2);
 }
});
module.exports={setup,input,user};
