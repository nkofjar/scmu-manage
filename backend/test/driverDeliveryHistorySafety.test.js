const test=require('node:test'),assert=require('node:assert/strict');
function fixture(){
 const a={id:'a',jobId:'job',journeyId:'j',billNumber:'BL-A',version:1,containers:[{number:'C1',size:'20'},{number:'SHARED',size:'20'}],registerData:{},files:[{id:'own',filename:'own.pdf',originalName:'Own receipt',category:'POD'}],allocations:[]};
 const b={...structuredClone(a),id:'b',billNumber:'BL-B',containers:[{number:'C2',size:'20'},{number:'SHARED',size:'20'}],files:[{id:'foreign',filename:'foreign.pdf',originalName:'Foreign receipt',category:'POD'}]};
 const work={id:'work-a',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',status:'DRAFT',driverName:'Driver',vehicleNumber:'PA123',origin:'Port',destination:'Warehouse',rateType:'RB',receivedDate:'2026-01-02',receiptReference:'REC1',items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Goods'}],evidenceFileIds:['own']};
 const parent={id:'j',number:'J1',version:1,data:{driverOperations:{works:[work,{...work,id:'work-b',billId:'b',containerNumber:'C2',containerKey:'C2',evidenceFileIds:['foreign']},{...work,id:'unmapped',billId:null,containerNumber:'SHARED',containerKey:'SHARED',evidenceFileIds:[]}],budgets:[{containerKey:'C1',number:'C1',size:'20',rb:2,rk:1}],recaps:[{id:'secret-payroll',amount:'999'}]}},bills:[a,b],files:[]};
 const writes=[],tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jobCharge:{findUnique:async()=>null,findMany:async()=>[]},directorApproval:{findMany:async()=>[]},jptTariff:{findMany:async()=>[]},seaBill:{findUnique:async({where})=>[a,b].find(bill=>bill.id===where.id),update:async({where,data})=>{writes.push(data);const bill=[a,b].find(b=>b.id===where.id);bill.version+=data.version?.increment||0;return bill;}},shippingJourney:{findUnique:async()=>parent,update:async({data})=>{writes.push(data);if(data.data)parent.data=structuredClone(data.data);parent.version+=data.version?.increment||0;return parent;}},activityLog:{create:async({data})=>data}};
 return {a,b,parent,work,tx,writes};
}
const operations=require('../src/services/driverOperations'),dispatch=require('../src/services/driverDispatch');
const user={id:'staff',role:'ADMIN'};
function input(f){return {...f.work,deliveries:[{id:'one',billId:'a',containerNumber:'C1',recipient:'A',destination:'A',items:f.work.items,receivedDate:'2026-01-02',evidenceFileIds:['own']},{id:'two',billId:'b',containerNumber:'C2',recipient:'B',destination:'B',items:f.work.items,receivedDate:'2026-02-03',evidenceFileIds:['foreign']}]};}
function company(f){f.tx.company={findUnique:async({where})=>({id:where.id,name:'SCMU',isInternal:true,isActive:true})};}
test('explicit flat B/L ownership rejects sibling receipts on create and edit',async()=>{
 for(const action of ['create','save']){
  const f=fixture();f.work.evidenceFileIds=['foreign'];
  await assert.rejects(operations.saveWork(f.tx,user,'j',action==='create'?null:'work-a',{version:1,work:f.work}),e=>e.status===422);
  assert.equal(f.writes.length,0);
 }
});
test('editable single-B/L multiple deliveries retain explicit primary quota container on roundtrip',async()=>{
 const f=fixture(),scoped=require('../src/services/billDriverOperations');f.a.containers.push({number:'C3',size:'20'});
 const work=input(f);work.containerNumber='C3';work.deliveries[1]={...work.deliveries[1],billId:'a',containerNumber:'C3',evidenceFileIds:['own']};
 await operations.saveWork(f.tx,user,'j','work-a',{version:1,work});
 const projected=(await scoped.list(f.tx,'a')).works.find(w=>w.id==='work-a');assert.equal(projected.containerNumber,'C3');assert.equal(projected.containerKey,'C3');
 const saved=await scoped.saveWork(f.tx,user,'a','work-a',{version:2,work:projected});assert.equal(saved.containerNumber,'C3');assert.equal(operations.state(f.parent).works.find(w=>w.id==='work-a').containerKey,'C3');
});
test('changed source seal never changes original history or enables retired issuance',async()=>{
 const f=fixture();f.a.containers[0].seal='S1';const old=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'DELIVERY_NOTE',seal:'S1'}),bytes=dispatch.pdf(old);f.a.containers[0].seal='S2';await assert.rejects(dispatch.issueBill(f.tx,user,'a','work-a',{version:1,documentType:'DELIVERY_NOTE',confirmed:true}),e=>e.status===410);assert.deepEqual(dispatch.pdf(await dispatch.getBill(f.tx,'a','work-a',old.id)),bytes);assert.equal((await dispatch.getBill(f.tx,'a','work-a',old.id)).seal,'S1');assert.equal(f.writes.length,0);
});
test('aggregate mutations reject archived primary and secondary sources before writes',async()=>{
 for(const id of ['a','b'])for(const legacy of [false,true])for(const action of ['create','edit','dispatch']){
  const f=fixture(),work=input(f);let version=1;
  if(action!=='create'){await operations.saveWork(f.tx,user,'j','work-a',{version,work});version++;}

  const bill=id==='a'?f.a:f.b;if(legacy)bill.registerData.archivedAt='2026-03-01';else bill.archivedAt=new Date('2026-03-01');const writes=f.writes.length;
  company(f);const call=action==='dispatch'?dispatch.issueJourney(f.tx,user,'j','work-a',{version,documentType:'DELIVERY_NOTE',taskDate:'2026-01-02',confirmed:true}):operations.saveWork(f.tx,user,'j',action==='create'?null:'work-a',{version,work});
  await assert.rejects(call,e=>e.status===(action==='dispatch'?410:409),`${id}/${legacy}/${action}`);assert.equal(f.writes.length,writes);
 }
});
test('historical dispatch membership survives removing secondary delivery without authorizing unrelated work',async()=>{
 const f=fixture();company(f);let work=await operations.saveWork(f.tx,user,'j','work-a',{version:1,work:input(f)});
 const saved=require('./helpers/driverDispatchHistory').archive(f.parent.data.driverOperations.works.find(w=>w.id==='work-a'),f.parent,{documentType:'DELIVERY_NOTE'}),bytes=dispatch.pdf(saved);
 work={...work,deliveries:work.deliveries.slice(0,1)};await operations.saveWork(f.tx,user,'j','work-a',{version:2,work});
 const historical=await dispatch.getBill(f.tx,'b','work-a',saved.id);assert.deepEqual(dispatch.pdf(historical),bytes);assert(!JSON.stringify(historical).includes('"own"'));
 assert.equal((await dispatch.listBill(f.tx,'b','work-a')).data.length,1);
 await assert.rejects(dispatch.issueBill(f.tx,user,'b','work-a',{version:4,documentType:'DELIVERY_NOTE',confirmed:true}),e=>e.status===410);
 await assert.rejects(dispatch.getBill(f.tx,'b','work-b',saved.id),e=>e.status===404);
 await assert.rejects(dispatch.getBill(f.tx,'missing','work-a',saved.id),e=>e.status===404||e.status===422);
});
test('legacy receipt-only edits preserve original historical bytes without new issuance',async()=>{
 const f=fixture(),first=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'DELIVERY_NOTE'}),bytes=dispatch.pdf(first);await operations.saveWork(f.tx,user,'j','work-a',{version:1,work:{...f.work,receivedDate:'2026-02-03',receiptReference:'REC2',evidenceFileIds:[]}});const current=operations.state(f.parent).works.find(w=>w.id==='work-a');assert.equal(current.receiptReference,'REC2');assert.deepEqual(dispatch.pdf(await dispatch.getBill(f.tx,'a','work-a',first.id)),bytes);assert.equal((await dispatch.getBill(f.tx,'a','work-a',first.id)).receiptReference,'REC1');await assert.rejects(dispatch.issueBill(f.tx,user,'a','work-a',{version:2,documentType:'DELIVERY_NOTE',confirmed:true}),e=>e.status===410);
});

test('retired aggregate submission and verification reject before all database access',async()=>{
 for(const status of ['SUBMITTED','VERIFIED','REJECTED']){
  let reads=0;const tx=new Proxy({},{get(){reads++;throw Error('Retired flow accessed database');}});
  await assert.rejects(operations.transition(tx,user,'missing','missing',{version:1,status,proofChecked:true}),e=>e.status===410);assert.equal(reads,0);
 }
});

test('retired bill submission and verification reject before all database access',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const status of ['SUBMITTED','VERIFIED','REJECTED'])for(const role of ['ADMIN','SUPER_ADMIN']){
  let reads=0;const tx=new Proxy({},{get(){reads++;throw Error('Retired bill flow accessed database');}});
  await assert.rejects(scoped.transition(tx,{...user,role},'missing','missing',{version:1,status,proofChecked:true}),e=>e.status===410);assert.equal(reads,0);
 }
});
