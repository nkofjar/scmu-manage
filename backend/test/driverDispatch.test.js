const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./billDriverOperations.test');
const operations=require('../src/services/driverOperations'),scoped=require('../src/services/billDriverOperations');
const service=(()=>{try{return require('../src/services/driverDispatch');}catch(e){if(e.code==='MODULE_NOT_FOUND')return {};throw e;}})();
const user={id:'staff',role:'ADMIN'};
function setup(){const f=fixture();f.work.receivedDate=null;f.work.receiptReference=null;f.work.evidenceFileIds=[];f.work.taskDate='2027-01-02';f.work.instructions='Collect sealed container';f.a.containers[0].seal='SEAL-01';f.parent.vesselName='Kapal SCMU';f.parent.voyageNumber='V01';f.tx.company={findFirst:async()=>({id:'decoy',name:'Wrong internal header',isInternal:true,isActive:true}),findUnique:async({where})=>where.id===require('../src/services/access').INTERNAL_COMPANY_ID?{id:where.id,name:'SCMU Logistics',isInternal:true,isActive:true,address:null,phone:null,email:null}:null};return f;}
test('retired dispatch entrypoints deny before receipt without writes',async()=>{
 const f=setup(),before=structuredClone(f.parent);for(const fn of [service.issueBill,service.issueJourney])await assert.rejects(fn(f.tx,user,'a','work-a',{version:1,documentType:'TRANSPORT_ORDER',confirmed:true}),e=>e.status===410);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);
});
test('draft editing preserves identity IDs, original names and dispatch history but permits future task date',async()=>{
 const f=setup();Object.assign(f.work,{driverId:'d',vehicleId:'v',driverEmploymentType:'INTERNAL',driverCompanyId:'co',driverCompanyName:'Company',dispatches:[{id:'immutable',driverName:'Original'}]});
 const saved=await scoped.saveWork(f.tx,user,'a','work-a',{version:1,work:{...f.work,driverId:undefined,vehicleId:undefined,driverName:'Replacement',vehicleNumber:'FAKE',dispatches:[],receivedDate:null,taskDate:'2027-03-01',instructions:'Handle with care'}});
 assert.equal(saved.driverId,'d');assert.equal(saved.vehicleId,'v');assert.equal(saved.driverName,'Driver');assert.equal(saved.vehicleNumber,'PA123');assert.equal(saved.taskDate,'2027-03-01');assert.equal(saved.receivedDate,null);assert.equal(saved.instructions,'Handle with care');assert.deepEqual(saved.dispatches,[{id:'immutable',driverName:'Original'}]);
});
test('retired dispatch denies incomplete cancelled stale archived and sibling assignments with 410',async()=>{
 assert.equal(typeof service.issueBill,'function');
 for(const change of ['missing-driver','cancelled','stale','archived','sibling','conflict']){
  const f=setup();let id='work-a',version=1;if(change==='missing-driver')f.work.driverName=null;if(change==='cancelled')f.work.status='CANCELLED';if(change==='stale')version=9;if(change==='archived')f.parent.archivedAt=new Date();if(change==='sibling')id='work-b';if(change==='conflict'){f.work.containerKey='SHARED';f.work.containerNumber='SHARED';f.a.containers[1].seal='A';f.b.containers[1].seal='B';}
  await assert.rejects(service.issueBill(f.tx,user,'a',id,{version,documentType:'TRANSPORT_ORDER',confirmed:true}),e=>e.status===410,change);assert.equal(f.writes.length,0,change);
 }
});
test('persisted historical dispatch bytes reprint without consulting current master',async()=>{
 const f=setup(),saved=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'DELIVERY_NOTE'}),bytes=service.pdf(saved);f.tx.company.findUnique=async()=>assert.fail('History read must not query current header');f.parent.archivedAt=new Date();f.work.driverName='Changed';const stored=await service.getBill(f.tx,'a','work-a',saved.id);assert.deepEqual(service.pdf(stored),bytes);assert.equal(stored.driverName,'Driver');assert.equal(f.writes.length,0);
});
module.exports={setup,user};
