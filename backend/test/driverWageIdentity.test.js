const test=require('node:test'),assert=require('node:assert/strict');
function fixture(){
 const a={id:'a',jobId:'job',journeyId:'j',billNumber:'BL-A',version:1,containers:[{number:'C1',size:'20'},{number:'SHARED',size:'20'}],registerData:{},files:[{id:'own',filename:'own.pdf',originalName:'Own receipt',category:'POD'}],allocations:[]};
 const b={...structuredClone(a),id:'b',billNumber:'BL-B',containers:[{number:'C2',size:'20'},{number:'SHARED',size:'20'}],files:[{id:'foreign',filename:'foreign.pdf',originalName:'Foreign receipt',category:'POD'}]};
 const work={id:'work-a',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',status:'DRAFT',driverName:'Driver',vehicleNumber:'PA123',origin:'Port',destination:'Warehouse',rateType:'RB',receivedDate:'2026-01-02',receiptReference:'REC1',items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Goods'}],evidenceFileIds:['own']};
 const parent={id:'j',number:'J1',version:1,data:{driverOperations:{works:[work,{...work,id:'work-b',billId:'b',containerNumber:'C2',containerKey:'C2',evidenceFileIds:['foreign']},{...work,id:'unmapped',billId:null,containerNumber:'SHARED',containerKey:'SHARED',evidenceFileIds:[]}],budgets:[{containerKey:'C1',number:'C1',size:'20',rb:2,rk:1}],recaps:[{id:'secret-payroll',amount:'999'}]}},bills:[a,b],files:[]};
 const writes=[],tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jobCharge:{findUnique:async()=>null,findMany:async()=>[]},directorApproval:{findMany:async()=>[]},jptTariff:{findMany:async()=>[]},seaBill:{findUnique:async({where})=>[a,b].find(bill=>bill.id===where.id),update:async({where,data})=>{writes.push(data);const bill=[a,b].find(b=>b.id===where.id);bill.version+=data.version?.increment||0;return bill;}},shippingJourney:{findUnique:async()=>parent,update:async({data})=>{writes.push(data);if(data.data)parent.data=structuredClone(data.data);parent.version+=data.version?.increment||0;return parent;}},activityLog:{create:async({data})=>data}};
 return {a,b,parent,work,tx,writes};
}
const operations=require('../src/services/driverOperations');
const {INTERNAL_COMPANY_ID}=require('../src/services/access');
const d={id:'d',name:'Same Name',isActive:true,companyId:INTERNAL_COMPANY_ID,employmentType:'INTERNAL',licenseClass:'BII',licenseExpiry:'2028-01-01',company:{id:INTERNAL_COMPANY_ID,name:'SCMU',isActive:true,isInternal:true}};
const v={id:'v',registrationNo:'PA123',isActive:true,companyId:INTERNAL_COMPANY_ID,ownershipType:'OWN',company:d.company};
function masters(){return {company:{findUnique:async({where})=>where.id===INTERNAL_COMPANY_ID?d.company:null},driver:{findUnique:async({where})=>where.id==='d'?d:null,findMany:async()=>[d,{...d,id:'d2'}]},vehicle:{findUnique:async({where})=>where.id==='v'?v:null,findMany:async()=>[v]},shippingJourney:{findMany:async()=>[{data:{driverOperations:{works:[{id:'old',driverName:'Same Name',vehicleNumber:'PA123'}]}}}]},seaBill:{findMany:async()=>[]}};}
test('operational expense saves and reloads manual and master identities without payroll APIs',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const mapped of [false,true]){
  const f=fixture(),user={id:'staff',role:'ADMIN'},models=masters();Object.assign(f.tx,{driver:models.driver,vehicle:models.vehicle,company:models.company});
  const work={...f.work,driverId:mapped?'d':null,vehicleId:mapped?'v':null,identityPolicy:null,deliveries:[{id:'actual',billId:'a',containerNumber:'C1',recipient:'Owner',destination:'Warehouse',items:f.work.items,receivedDate:f.work.receivedDate,evidenceFileIds:['own']}]};
  const saved=await(scope==='bill'?scoped.saveWork(f.tx,user,'a',null,{version:1,work}):operations.saveWork(f.tx,user,'j',null,{version:1,work}));
  assert.equal(saved.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(saved.status,'DRAFT');assert.equal(saved.driverId,mapped?'d':null);assert.equal(saved.wageSnapshot,undefined);
  const reload=(await(scope==='bill'?scoped.list(f.tx,'a'):operations.list(f.tx,'j'))).works.find(w=>w.id===saved.id);assert.equal(reload.driverId,saved.driverId);assert.deepEqual(reload.expenseSnapshot,saved.expenseSnapshot);assert.equal(reload.economicPurpose,'OPERATIONAL_EXPENSE');
 }
});
test('historical driver wage snapshots survive unrelated save and reload; payroll locks remain immutable',async()=>{
 const f=fixture(),user={id:'staff',role:'ADMIN'};Object.assign(f.work,{driverId:'d1',driverEmploymentType:'INTERNAL',wageSnapshot:{pricingStatus:'PRICED',amount:'150000.00',driverId:'d1'}});
 f.work.wageSnapshot.pricingBasis=require('../src/services/bonratePricing').basis(operations.normalizeWork(f.work,f.parent,f.work));const before=structuredClone(f.work.wageSnapshot),saved=await operations.saveWork(f.tx,user,'j','work-a',{version:1,work:{...f.work,notes:'Unrelated edit'}});assert.deepEqual(saved.wageSnapshot,before);assert.equal(saved.driverId,'d1');assert.deepEqual((await operations.list(f.tx,'j')).works.find(w=>w.id==='work-a').wageSnapshot,before);
 const stored=f.parent.data.driverOperations.works.find(w=>w.id==='work-a');stored.payrollId='historic-payroll';stored.status='VERIFIED';const parent=structuredClone(f.parent),writes=f.writes.length;
 await assert.rejects(operations.transition(f.tx,user,'j','work-a',{version:2,status:'CANCELLED',reason:'No double pay'}),e=>e.status===409);await assert.rejects(operations.saveWork(f.tx,user,'j','work-a',{version:2,work:{...stored,notes:'Forbidden'}}),e=>e.status===409);assert.deepEqual(f.parent,parent);assert.equal(f.writes.length,writes);
});
test('retired payroll APIs are absent for tonnage, colliding driver names, vendor and unmapped history',()=>{
 for(const employment of ['INTERNAL','VENDOR',null])for(const rateType of ['RB','TONASE']){
  const f=fixture();Object.assign(f.work,{status:'VERIFIED',rateType,driverId:employment?'d1':null,driverEmploymentType:employment,driverName:'Same Name'});f.parent.data.driverOperations.works.push({...f.work,id:'other',driverId:'d2',driverName:' same   name '});const before=structuredClone(f.parent);
  for(const name of ['wageEstimate','wageSelection','createWage','paymentRequest','recordWagePayment'])assert.equal(Object.hasOwn(operations,name),false,name);
  assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);
 }
});
