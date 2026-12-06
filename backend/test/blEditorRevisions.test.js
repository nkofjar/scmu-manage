const test = require('node:test');
const assert = require('node:assert/strict');
const register = require('../src/services/blRegister');
const sea = require('../src/services/seaBills');
const json = value => JSON.parse(JSON.stringify(value));
const user = {id:'editor',role:'ADMIN'};

// Real services, detached reads and a unique revision constraint. No shared DB.
function fixture() {
 const legacy = {id:'historical',billId:'bill',version:3,action:'SEA_BILL_UPDATED',snapshot:{billNumber:'OLDER',containers:[{number:'OLD',size:'unknown'}],source:{literal:' keep 001 '}},note:null,createdById:null};
 const state = {logs:[],writes:[],revisions:[json(legacy)],document:{id:'doc',status:'UPLOADED'},bill:{
  id:'bill',jobId:'job',shipmentId:'leg',documentId:'doc',version:7,contentVersion:2,
  registerNumber:'REG-001',registerAmount:'123.40',billNumber:'BL-001',documentKind:'BILL_OF_LADING',
  issueDate:'2026-10-01T00:00:00.000Z',onBoardDate:'2026-10-02T00:00:00.000Z',notifyPartyName:'Notify',
  packages:2,grossWeightKg:'12.300',volumeCbm:'0.4000',notes:'original note',reviewIssues:null,
  internalStatus:'SEA_MATCHED',releaseStatus:'SEA_RELEASE_CONFIRMED',files:[],allocations:[],
  containers:[{number:'BOX1',seal:'SEAL1',legacySource:{page:' 02 ',literal:'001'}}],
  registerData:{register:{partyName:'Old owner',reference1:'001',dateMeaning:'UNCONFIRMED'},containers:[{number:'BOX1',seal:'SEAL1',size:'21',driverName:'Old driver',sourceCell:' 003 '}],source:{fileId:'source',page:' 02 ',externalNumber:'00001',unknown:{exact:[null,' 001 ',false]}},internalPackingList:{sourceType:'UPLOADED',filename:'retained.pdf'},driverBons:[{id:'bon',status:'COMPLETED',financialSnapshot:{exact:'125.00'}}]},
 }};
 const job={id:'job',jobType:'RECEIVER',status:'DRAFT',currency:'IDR',jobNumber:'JOB-001'};
 const shipment={id:'leg',jobId:'job',mode:'SEA',status:'PENDING'};
 const read=()=>({...structuredClone(state.bill),shipment:structuredClone(shipment),job:structuredClone(job),document:structuredClone(state.document),history:structuredClone(state.revisions).sort((a,b)=>b.version-a.version)});
 const tx={
  seaBill:{findUnique:async()=>read(),findFirst:async({where})=>where.id==='bill'?read():null,update:async({data})=>{state.writes.push(json(data));for(const [key,value] of Object.entries(data)){if(key==='allocations')state.bill.allocations=value.create.map(json);else state.bill[key]=value?.increment?state.bill[key]+value.increment:json(value);}return read();}},
  jobOrder:{findUnique:async()=>structuredClone(job)},
  seaBillRevision:{create:async({data})=>{assert(!state.revisions.some(row=>row.version===data.version),'duplicate revision version');const row={id:'revision-'+data.version,...json(data)};state.revisions.push(row);return structuredClone(row);}},
  activityLog:{create:async({data})=>{state.logs.push(json(data));return data;}},
  seaBillCargo:{findMany:async()=>[],deleteMany:async()=>{state.writes.push({deleteAllocations:true});state.bill.allocations=[];return {count:0};}},
  packingList:{findMany:async()=>[]},
  jobDocument:{update:async({data})=>{Object.assign(state.document,json(data));return state.document;}},
 };
 // Any accidental finance/PL mutation fails closed, including an unexpected model.
 const guarded = new Proxy(tx,{get(target,key){assert(key in target,'Unexpected transaction model: '+String(key));return target[key];}});
 return {tx:guarded,state,legacy,read};
}

function assertRevision(state,before,note) {
 assert.equal(state.revisions.length,2,'one new complete revision');
 const revision=state.revisions[1];
 assert.equal(revision.version,8);assert.equal(revision.createdById,user.id);assert.equal(revision.note,note);
 assert.deepEqual(revision.snapshot.beforeForm.registerData,before.registerData);
 assert.deepEqual(revision.snapshot.beforeForm.containers,before.containers);
 assert.equal(revision.snapshot.beforeForm.version,7);
 assert.equal(revision.snapshot.receiptStatus,'SEA_NOT_RECEIVED');
 assert.equal(revision.snapshot.beforeForm.receiptStatus,'SEA_NOT_RECEIVED');
 assert.equal(revision.snapshot.beforeForm.registerNumber,'REG-001');
 assert.equal(revision.snapshot.beforeForm.registerAmount,'123.40');
 assert.deepEqual(revision.snapshot.registerData,state.bill.registerData);
 assert.deepEqual(revision.snapshot.registerData.source,before.registerData.source);
 assert.deepEqual(revision.snapshot.registerData.driverBons,before.registerData.driverBons);
 assert.deepEqual(revision.snapshot.registerData.internalPackingList,before.registerData.internalPackingList);
 assert.deepEqual(state.revisions[0],fixture().legacy);
 return revision;
}

test('unchanged normalized editor echoes are a no-op without revision, version or audit churn',async()=>{
 const {tx,state}=fixture();const original=json(state);
 const fresh=register.present(await register.get(tx,'bill'));
 const result=await register.update(tx,user,'bill',{version:7,register:fresh.register,containers:fresh.containers,registerAmount:fresh.registerAmount,registerNumber:fresh.registerNumber,notes:fresh.notes,revisionNote:'Nothing changed'});
 assert.deepEqual(json(state),original);
 assert.equal(result.version,7);
});

test('unchanged material form date and Decimal echoes do not create a spurious material revision',async()=>{
 const {tx,state}=fixture();const original=json(state);
 const fresh=register.present(await register.get(tx,'bill'));
 await register.update(tx,user,'bill',{version:7,billNumber:fresh.billNumber,documentKind:fresh.documentKind,issueDate:'2026-10-01',onBoardDate:'2026-10-02',notifyPartyName:'Notify',carrierName:'',vesselName:'',voyageNumber:'',portOfLoading:'',portOfDischarge:'',shipperName:'',consigneeName:'',grossWeightKg:'12.3',volumeCbm:'0.4',packages:2,reviewIssues:'',register:fresh.register,containers:fresh.containers});
 assert.deepEqual(json(state),original);
});

test('sequential register edits append immutable revisions while retaining old and new historical shapes',async()=>{
 const {tx,state}=fixture();
 await register.update(tx,user,'bill',{version:7,register:{reference1:'002'},revisionNote:'First correction'});
 const evidence=json(state.revisions);
 await register.update(tx,user,'bill',{version:8,notes:'Corrected note',revisionNote:'Second correction'});
 assert.equal(state.revisions.length,3);
 assert.deepEqual(state.revisions.slice(0,2),evidence);
 const fresh=register.present(await register.get(tx,'bill'));
 assert.equal(fresh.history[0].version,9);assert.equal(fresh.history[0].note,'Second correction');
 assert.equal(fresh.history[0].snapshot.beforeForm.registerData.register.reference1,'002');
 assert.equal(fresh.history[0].snapshot.beforeForm.notes,'original note');
 assert.equal(fresh.history[0].snapshot.notes,'Corrected note');
 assert.deepEqual(fresh.history[2],fixture().legacy);
});

test('unchanged save still rejects stale versions and invalid edits fail before revision or form writes',async()=>{
 const {tx,state}=fixture();const original=json(state);
 await assert.rejects(register.update(tx,user,'bill',{version:6}),/changed/);
 await assert.rejects(register.update(tx,user,'bill',{version:7,register:{partyName:'New'},revisionNote:'x'.repeat(2001)}),/Revision note/);
 assert.deepEqual(json(state),original);
 const result=await register.update(tx,user,'bill',{version:7});
 assert.equal(result.version,7);assert.deepEqual(json(state),original);
});

test('material-only edit retains complete register and source evidence without adding a second history row',async()=>{
 const {tx,state,read}=fixture();const before=read();
 await register.update(tx,user,'bill',{version:7,notifyPartyName:'Correct notify',revisionNote:'Notify correction'});
 const revision=assertRevision(state,before,'Notify correction');
 assert.equal(revision.snapshot.beforeForm.notifyPartyName,'Notify');
 assert.equal(revision.snapshot.notifyPartyName,'Correct notify');
 assert.equal(revision.snapshot.receiptStatus,'SEA_NOT_RECEIVED');
});

test('register-only edit retains its exact previous form and all historical shapes',async()=>{
 const {tx,state,read}=fixture();const before=read();
 await register.update(tx,user,'bill',{version:7,register:{partyName:'New owner'},revisionNote:'Correct register'});
 assertRevision(state,before,'Correct register');
 const fresh=register.present(await register.get(tx,'bill'));
 assert.equal(fresh.register.partyName,'New owner');assert.deepEqual(fresh.history[1],fixture().legacy);
});

test('combined material and manual edit produces one complete revision, never a duplicate material row',async()=>{
 const {tx,state,read}=fixture();const before=read();
 const result=await register.update(tx,user,'bill',{version:7,billNumber:'BL-002',register:{partyName:'New owner'},containers:[{number:'BOX1',driverName:'New driver'}],revisionNote:'Source corrected'});
 const revision=assertRevision(state,before,'Source corrected');
 assert.equal(revision.action,'SEA_BILL_UPDATED');assert.equal(revision.snapshot.billNumber,'BL-002');
 assert.equal(revision.snapshot.beforeForm.billNumber,'BL-001');
 assert.equal(result.version,8);assert.equal(result.register.partyName,'New owner');
 assert.equal(revision.snapshot.registerData.containers[0].driverName,'New driver');
 assert.equal(result.internalStatus,'SEA_UNCHECKED');
});

test('extras-only edit appends complete before-form evidence and survives a fresh GET without financial or PL writes',async()=>{
 const {tx,state,read}=fixture();const before=read();
 const result=await register.update(tx,user,'bill',{version:7,containers:[{number:'BOX1',driverName:'New driver'}],revisionNote:'Driver corrected'});
 assertRevision(state,before,'Driver corrected');
 assert.equal(result.version,8);assert.equal(result.internalStatus,'SEA_MATCHED');
 assert.equal(result.history.length,2,'save response includes the newly appended revision');
 const fresh=register.present(await register.get(tx,'bill'));
 assert.equal(fresh.containers[0].driverName,'New driver');assert.equal(fresh.history.length,2);
 assert.deepEqual(fresh.history[0].snapshot.beforeForm.registerData,before.registerData);
 assert.deepEqual(state.bill.registerData.source,before.registerData.source);
 assert.deepEqual(state.bill.registerData.driverBons,before.registerData.driverBons);
 assert.deepEqual(state.bill.registerData.internalPackingList,before.registerData.internalPackingList);
 assert.equal(state.bill.allocations.length,0);
});
