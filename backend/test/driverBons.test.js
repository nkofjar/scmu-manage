const test=require('node:test'),assert=require('node:assert/strict');
const service=require('../src/services/driverBons');
const {fixture}=require('./billDriverOperations.test');
test('all historical bon writes return 410 and preserve financial proposals snapshots and original PDF metadata', async()=>{
 const bon={id:'legacy',number:'BON-OLD',status:'COMPLETED',amount:'3750000.25',paymentStatus:'PAID',paymentDate:'2026-01-04',rateSnapshot:{amount:'3750000.25',lines:[{tariffId:'retired',unitPrice:'100.05'}]},createdById:'trusted'};
 const bill={id:'b',jobId:'j',version:1,registerData:{driverBons:[bon],driverCostProposals:[{bonId:'legacy',chargeId:'old-cost',approvalId:'old-approval',amount:bon.amount}],immutablePdf:{fileId:'archived-pdf',digest:'unchanged'}},containers:[],files:[],allocations:[],shipment:{mode:'SEA'}};
 const before=structuredClone(bill);let writes=0;
 const tx={seaBill:{findUnique:async()=>bill,update:async()=>{writes++;assert.fail('No historical writes');}},activityLog:{create:async()=>{writes++;assert.fail('No audit writes');}}};
 for(const id of [null,'legacy','foreign'])for(const patch of [{amount:'1'},{notes:'note'},{status:'DRAFT'},{paymentStatus:'UNPAID'}])await assert.rejects(service.save(tx,{role:'ADMIN'},'b',id,{version:1,bon:{...bon,...patch}}),e=>e.status===410);
 const listed=await service.list(tx,'b');assert.deepEqual(listed,{version:1,data:[bon]});assert.deepEqual(bill,before);assert.equal(writes,0);
});
test('retired legacy cost proposal has no callable service export',()=>{assert.equal(service.proposeCost,undefined);});
test('read-only non-child work projection preserves purpose-selected snapshots without financial writes',async()=>{
 const f=fixture();
 Object.assign(f.work,{economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{pricingStatus:'PRICED',amount:'123456',pricingBasis:{containers:[{number:'C1',size:'20'}]}}});
 const before=structuredClone(f.parent),result=await service.operations(f.tx,'a'),projected=result.works.find(w=>w.id===f.work.id);
 assert.equal(projected.economicPurpose,'OPERATIONAL_EXPENSE');assert.deepEqual(projected.expenseSnapshot,f.work.expenseSnapshot);
 assert(!Object.hasOwn(projected,'wageSnapshot'));assert(!Object.hasOwn(projected,'revenueSnapshot'));assert.equal(result.readOnly,true);assert.equal(f.writes.length,0);assert.deepEqual(f.parent,before);
});
