const test=require('node:test'),assert=require('node:assert/strict');
const tariffs=require('../src/services/jptTariffs');
const {money}=require('../src/services/jpt');
const user={id:'staff',role:'ADMIN'};
const rate={id:'operating-rate',version:1,code:'OPS-RB',description:'Operational transport',category:'OPERATING_COST',rateType:'RB',unit:'RIT',unitPrice:'125000',size:null,routeId:null,ownershipType:null,operatingCostTypeId:'type',currency:'IDR',vatIncluded:false,vatRate:null,enabled:true,confirmationRequired:false,effectiveFrom:'2026-01-01',effectiveTo:null};
const type={id:'type',code:'TRANSPORT',name:'Transport',defaultUnit:'RIT',isActive:true};
test('operating master supports all four rate types with active type, exact units and no payroll scope',async()=>{
 const writes=[],tx={jptTariff:{create:async({data})=>{writes.push(data);return {id:'new',...data};}},operatingCostType:{findUnique:async()=>type},activityLog:{create:async()=>{}}};
 const {id,version,...body}=rate;
 for(const rateType of ['RB','RK','TONASE','RBS']){
  const saved=await tariffs.save(tx,user,null,{...body,rateType,unit:rateType==='TONASE'?'TON':'RIT'});
  assert.equal(saved.rateType,rateType);assert.equal(saved.ownershipType,null);
 }
 for(const patch of [{operatingCostTypeId:null},{unit:'CONTAINER'},{rateType:'TONASE',unit:'RIT'},{ownershipType:'VENDOR'},{unitPrice:'0'},{effectiveFrom:null}])await assert.rejects(tariffs.save(tx,user,null,{...body,...patch}),e=>e.status===422);
 assert.equal(writes.length,4);
});
test('manual B/L save is recorded immediately without director approval or payments',async t=>{
 const workspace=require('../src/services/blWorkspace'),register=require('../src/services/blRegister'),sea=require('../src/services/seaBills');
 const bill={id:'bill',jobId:'job',version:3,files:[]},writes=[];
 t.mock.method(register,'get',async()=>bill);t.mock.method(sea,'getBill',async()=>bill);
 const forbidden=new Proxy({},{get(){assert.fail('manual cost must not access approvals or payments');}});
 const tx={directorApproval:forbidden,payment:forbidden,jobCharge:{create:async({data})=>{writes.push(data);return {id:'manual',...data};}},seaBill:{update:async()=>{}},activityLog:{create:async()=>{}}};

 const result=await workspace.createCost(tx,user,bill.id,{version:3,quantity:'2',unitPrice:'120',description:'Actual expense',costSource:'INTERNAL'});
 assert.equal(result.charge.actualAmount,'240.00');assert.equal(result.charge.status,'APPROVED');assert.equal(result.charge.source,'MANUAL');assert.equal(result.charge.statusLabel,'Tercatat');assert.equal(result.charge.tariffSnapshot.approvalPolicy,'NONE');assert.equal(result.approval,null);assert.equal(result.version,4);
});
function fixture(){
 const bill={id:'bill',billNumber:'BL-1',jobId:'shared-job',journeyId:'journey',version:1,files:[],registerData:{},containers:[{number:'C-1',size:'20'}]},works=[];
 const journey={id:'journey',version:1,bills:[bill],files:[],data:{driverOperations:{works,budgets:[],recaps:[],quotaRequests:[]}}},charges=[],rates=[{...rate,operatingCostType:type}],logs=[];
 const tx={jobOrder:{findUnique:async()=>({id:'shared-job',status:'ACTIVE'})},jptTariff:{findMany:async()=>rates},shippingJourney:{findUnique:async()=>journey,update:async({data})=>{if(data.data)journey.data=data.data;if(data.version)journey.version++;return journey;}},seaBill:{update:async()=>{bill.version++;return bill;}},jobCharge:{findMany:async()=>charges,findUnique:async({where})=>charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,create:async({data})=>{const c={id:'c'+charges.length,...data,payments:[]};charges.push(c);return c;},update:async({where,data})=>Object.assign(charges.find(c=>c.id===where.id),data)},activityLog:{create:async x=>logs.push(x)}};
 const work={id:'work',number:'BON-1',recordingPolicy:'POST_DELIVERY',status:'DRAFT',billId:'bill',containerNumber:'C-1',size:'20',rateType:'RB',receivedDate:'2026-02-01',deliveries:[{id:'delivery',billId:'bill',containerNumber:'C-1',recipient:'Owner',destination:'Destination',receivedDate:'2026-02-01',items:[{owner:'Owner',collyCount:2,collyType:'KARUNG',goodsType:'Rice',packageWeightKg:50}]}]};works.push(work);
 return {bill,journey,charges,rates,tx,work,logs};
}
test('sync records a completed draft once using only operational tariff and preserves priced snapshot on master changes',async()=>{
 const service=require('../src/services/blOperationalCosts'),f=fixture();
 f.rates.push({...rate,id:'wage',category:'DRIVER_BON',unitPrice:'999999'},{...rate,id:'photo',category:'DOORING',unitPrice:'999999'});
 await service.syncWork(f.tx,user,f.journey.id,f.work.id);
 assert.equal(f.charges.length,1);assert.equal(f.charges[0].tariffKey,'OPS_WORK:work');assert.equal(f.charges[0].status,'APPROVED');assert.equal(f.charges[0].actualAmount.toFixed(2),'125000.00');assert.equal(f.charges[0].tariffSnapshot.approvalPolicy,'NONE');assert.equal(f.charges[0].tariffSnapshot.tariff.id,rate.id);
 f.rates[0].unitPrice='800000';await service.syncWork(f.tx,user,f.journey.id,f.work.id);assert.equal(f.charges.length,1);assert.equal(f.charges[0].actualAmount.toFixed(2),'125000.00');
});
test('no rate, tied rates, cross-B/L and incomplete tonnage stay unpriced without a zero charge',async()=>{
 const service=require('../src/services/blOperationalCosts');
 for(const [setup,reason]of [[f=>f.rates.splice(0),'NO_RATE'],[f=>f.rates.push({...f.rates[0],id:'tie'}),'AMBIGUOUS_RATE'],[f=>{f.journey.bills.push({...f.bill,id:'other-bill'});f.work.deliveries.push({...f.work.deliveries[0],id:'other',billId:'other-bill'});},'MULTIPLE_BL'],[f=>{f.work.rateType='TONASE';f.rates[0].rateType='TONASE';f.rates[0].unit='TON';f.work.deliveries[0].items[0].packageWeightKg=null;},'MISSING_ACTUAL_WEIGHT']]){
  const f=fixture();setup(f);const result=await service.syncWork(f.tx,user,'journey','work');assert.equal(result.pricingReason,reason);assert.equal(f.charges.length,0);assert.equal(f.journey.data.driverOperations.works[0].operationalCost.pricingStatus,'UNPRICED');
 }
});
test('unscoped reference prices never become automatic bonrate expenses',async()=>{
 const service=require('../src/services/blOperationalCosts');
 for(const unit of ['BL','CONTAINER','RIT','TON','DAY','DOCUMENT','FIXED']){
  const f=fixture();f.rates[0]={...f.rates[0],rateType:null,unit,effectiveFrom:null};
  assert.equal((await service.price(f.tx,f.work)).pricingReason,'NO_RATE');
  await service.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,0);
 }
});
test('specific operational rate beats generic and generic still prices multi-destination one rit once',async()=>{
 const service=require('../src/services/blOperationalCosts'),f=fixture();
 f.rates.push({...f.rates[0],id:'specific',size:'20',routeId:'route',unitPrice:'150000'});f.work.deliveries[0].routeId='route';
 assert.equal((await service.price(f.tx,f.work)).tariff.id,'specific');
 f.work.deliveries.push({...f.work.deliveries[0],id:'d2',routeId:'route-two'});
 const priced=await service.price(f.tx,f.work);assert.equal(priced.tariff.id,rate.id);assert.equal(priced.line.quantity,'1.0000');
 f.work.rateType='TONASE';f.rates[0].rateType='TONASE';f.rates[0].unit='TON';const tons=await service.price(f.tx,f.work);assert.equal(tons.pricingReason,'MISSING_ACTUAL_WEIGHT');assert.equal(tons.amount,undefined);
});
test('changed source replaces its old cost with rejected immutable history and cancellation removes it',async()=>{
 const service=require('../src/services/blOperationalCosts'),f=fixture();await service.syncWork(f.tx,user,'journey','work');
 f.journey.data.driverOperations.works[0].rateType='RK';await service.syncWork(f.tx,user,'journey','work');assert.equal(f.charges[0].status,'REJECTED');assert.equal(f.charges[0].tariffKey,null);assert.equal(f.charges[0].actualAmount.toFixed(2),'125000.00');assert.equal(f.journey.data.driverOperations.works[0].operationalCost.pricingReason,'NO_RATE');
 f.rates[0].rateType='RK';await service.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,2);
 f.journey.data.driverOperations.works[0].status='CANCELLED';await service.syncWork(f.tx,user,'journey','work');assert.equal(f.charges[1].status,'REJECTED');
});
test('priced financial links cannot be orphaned by an edit even after printing',async()=>{
 const service=require('../src/services/blOperationalCosts');for(const printed of [false,true]){const f=fixture();await service.syncWork(f.tx,user,'journey','work');const saved=f.journey.data.driverOperations.works[0];saved.rateType='RK';if(printed)saved.dispatches=[{documentType:'BONRATE'}];f.charges[0].payments=[{id:'paid'}];await assert.rejects(service.syncWork(f.tx,user,'journey','work'),e=>e.status===409);assert.equal(f.charges[0].status,'APPROVED');}
});
test('workspace read is exact B/L scoped, includes pending unpriced and never writes',async t=>{
 const workspace=require('../src/services/blWorkspace'),register=require('../src/services/blRegister'),f=fixture();t.mock.method(register,'get',async()=>f.bill);
 await require('../src/services/blOperationalCosts').syncWork(f.tx,user,'journey','work');
 f.charges.push({id:'other',jobId:f.bill.jobId,kind:'COST',status:'APPROVED',estimatedAmount:money(999),actualAmount:money(999),tariffSnapshot:{billId:'other-bill',line:{}}},{id:'revenue',jobId:f.bill.jobId,kind:'REVENUE',status:'APPROVED',estimatedAmount:money(999),actualAmount:money(999),tariffSnapshot:{billId:'bill'}},{id:'pending',jobId:f.bill.jobId,kind:'COST',status:'PROPOSED',estimatedAmount:money(100),tariffSnapshot:{billId:'bill'}});
 f.journey.data.driverOperations.works.push({...f.work,id:'pending-work',operationalCost:{pricingStatus:'UNPRICED',pricingReason:'NO_RATE'}});
 const version=f.bill.version,read=await workspace.get(f.tx,'bill');assert.equal(read.costs.length,3);assert.equal(read.totalCost,'125000.00');assert.equal(read.unpricedCount,1);assert.equal(read.costs.find(c=>c.id==='pending').statusLabel,'Menunggu persetujuan lama');assert.equal(read.costs.find(c=>c.workId==='pending-work').totalAmount,null);assert.equal(f.bill.version,version);
});
test('journey aggregates B/L exact costs and keeps shared historical costs outside totals',async()=>{
 const f=fixture(),service=require('../src/services/journeys');f.journey.sharedJobId='shared';await require('../src/services/blOperationalCosts').syncWork(f.tx,user,'journey','work');
 f.journey.bills.push({...f.bill,id:'sibling',billNumber:'BL-2'});
 f.charges.push({id:'legacy',jobId:'shared',kind:'COST',status:'APPROVED',estimatedAmount:money(77),actualAmount:money(77),tariffSnapshot:{type:'JOURNEY_COST'}},{id:'sibling-cost',jobId:f.bill.jobId,kind:'COST',status:'APPROVED',estimatedAmount:money(10),actualAmount:money(10),tariffSnapshot:{billId:'sibling',source:'MANUAL',approvalPolicy:'NONE'}},{id:'unscoped',jobId:f.bill.jobId,kind:'COST',status:'PROPOSED',estimatedAmount:money(12),tariffSnapshot:{}});
 const result=await service.costs(f.tx,'journey');assert.equal(result.totalCost,'125010.00');assert.equal(result.data.length,2);assert.equal(result.byBill.length,2);assert.equal(result.byBill.find(b=>b.billId==='bill').bonrateCost,'125000.00');assert.equal(result.byBill.find(b=>b.billId==='sibling').manualCost,'10.00');assert.equal(result.legacySharedCosts.length,2);
});
test('journey cost creation is retired with no internal payroll bypass while B/L sync and history reads remain available',()=>{
 const service=require('../src/services/journeys'),operations=require('../src/services/driverOperations');
 assert.equal(service.createCost,undefined);
 assert.equal(operations.createWage,undefined);assert.equal(operations.wageEstimate,undefined);
 assert.equal(typeof service.costs,'function');assert.equal(typeof require('../src/services/blOperationalCosts').syncWork,'function');
 const routes=require('../src/routes/journeys').stack.filter(l=>l.route);
 assert(!routes.some(l=>l.route.path==='/:id/operational-costs'&&l.route.methods.post));
 assert(routes.some(l=>l.route.path==='/:id/costs'&&l.route.methods.get));
});
test('operating tariffs cannot be forged into B/L service revenue estimates',()=>{assert.throws(()=>tariffs.estimate({containers:[{size:'20'}]},[{...rate,unit:'BL'}],[rate.id]),e=>e.status===422);});
test('saveWork hooks price new expense with generic operational rate without region and cancel in either scope',async()=>{
 const operations=require('../src/services/driverOperations'),scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill']){
  const f=fixture();f.bill.containers=[{number:'C-1',size:'20'}];f.bill.allocations=[];f.journey.number='J1';
  f.tx.seaBill.findUnique=async()=>f.bill;let journeyWrites=0;const update=f.tx.shippingJourney.update;f.tx.shippingJourney.update=async args=>{journeyWrites++;return update(args);};
  const input={...f.work,driverName:'Driver',vehicleNumber:'P123',items:[]};
  const saved=await (scope==='bill'?scoped.saveWork(f.tx,user,'bill',null,{version:1,work:input}):operations.saveWork(f.tx,user,'journey',null,{version:1,work:input}));
  assert.equal(f.charges.length,1);assert.equal(f.charges[0].kind,'COST');assert.equal(journeyWrites,1);assert.equal(f.journey.version,2);
  const modern=f.journey.data.driverOperations.works.find(w=>w.id===saved.id);assert.equal(modern.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(modern.expenseSnapshot.pricingStatus,'PRICED');assert.equal(modern.operationalCost.pricingStatus,'PRICED');assert.equal(modern.expenseSnapshot.amount,'125000.00');assert.equal(modern.revenueSnapshot,undefined);assert.equal(modern.wageSnapshot,undefined);
  await (scope==='bill'?scoped.transition(f.tx,user,'bill',saved.id,{version:2,status:'CANCELLED',reason:'Correction'}):operations.transition(f.tx,user,'journey',saved.id,{version:2,status:'CANCELLED',reason:'Correction'}));
  assert.equal(f.charges.length,1);assert.equal(f.charges[0].status,'REJECTED');assert.equal(journeyWrites,2);assert.equal(f.journey.data.driverOperations.works.find(w=>w.id===saved.id).status,'CANCELLED');
 }
});
test('B/L exposes explicit versioned sync route',()=>{const routes=require('../src/routes/blRegister').stack.filter(l=>l.route).map(l=>`${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);assert(routes.includes('POST /:id/operational-costs/sync'));});
test('administrative corrections preserve paid rate snapshot despite master repricing',async()=>{const f=fixture(),s=require('../src/services/blOperationalCosts');await s.syncWork(f.tx,user,'journey','work');f.rates[0].unitPrice='900000';f.charges[0].payments=[{id:'paid'}];const w=f.journey.data.driverOperations.works[0];w.deliveries[0].recipient='Corrected';w.deliveries[0].evidenceFileIds=['attachment'];w.driverName='Corrected Driver';await s.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,1);assert.equal(f.charges[0].actualAmount.toFixed(2),'125000.00');});
test('sync refuses closed source job and stale container even for unchanged priced work',async()=>{const s=require('../src/services/blOperationalCosts');for(const mode of ['closed','cancelled-job','container','size','seal','archived','superseded-archived']){const f=fixture();await s.syncWork(f.tx,user,'journey','work');if(['closed','cancelled-job'].includes(mode))f.tx.jobOrder={findUnique:async()=>({id:'shared-job',status:mode==='closed'?'CLOSED':'CANCELLED'})};else if(mode==='container')f.bill.containers=[];else if(mode==='size')f.bill.containers[0].size='40';else if(mode==='seal')f.bill.containers[0].seal='NEW';else if(mode==='archived')f.bill.archivedAt='2026-02-01';else{const next={...f.bill,id:'replacement'};f.journey.bills.push(next);f.bill.archivedAt='2026-02-01';const w=f.journey.data.driverOperations.works[0];w.billId=next.id;w.deliveries[0].billId=next.id;}await assert.rejects(s.syncWork(f.tx,user,'journey','work'),e=>e.status===409||e.status===422);assert.equal(f.charges.length,1);assert.equal(f.charges[0].status,'APPROVED');}});
test('active post-delivery draft container identity is locked until cancellation',async()=>{const s=require('../src/services/driverOperations');for(const status of ['DRAFT','CANCELLED']){const f=fixture();f.work.status=status;f.work.containerKey='C-1';if(status==='DRAFT')await assert.rejects(s.assertBillChange(f.tx,f.bill,[]),e=>e.status===409);else await s.assertBillChange(f.tx,f.bill,[]);}});
function savedWage(patch={}){return {pricingStatus:'PRICED',pricingReason:null,tariffRegion:'Semangga',rateType:'RB',quantity:'20',unit:'SAK',unitPrice:'30000.00',amount:'600000.00',currency:'IDR',tariffId:'shipping-wage',tariffVersion:4,code:'WAGE-SAK',routeOrigin:null,routeDestination:'Semangga',pricingBasis:{tariffRegion:'SEMANGGA',rateType:'RB',wageUnit:'SAK',quantity:'20',date:'2026-02-01',size:'20'},pricedAt:'2026-02-01T01:00:00.000Z',...patch};}
test('saved SAK wage records once without tariff lookup and rereads exact B/L and journey totals',async()=>{
 const f=fixture(),s=require('../src/services/blOperationalCosts');f.work.wageSnapshot=savedWage();
 f.tx.jptTariff.findMany=async()=>assert.fail('saved wage must not query any tariff master');
 await s.syncWork(f.tx,user,'journey','work');
 assert.equal(f.charges.length,1);const charge=f.charges[0],snapshot=charge.tariffSnapshot;
 assert.equal(charge.tariffKey,'OPS_WORK:work');assert.equal(charge.actualAmount.toFixed(2),'600000.00');assert.equal(charge.status,'APPROVED');
 assert.equal(snapshot.type,'OPERATIONAL_COST');assert.equal(snapshot.source,'BONRATE');assert.equal(snapshot.approvalPolicy,'NONE');
 assert.deepEqual(snapshot.wageSnapshot,f.work.wageSnapshot);assert.equal(snapshot.tariff.id,'shipping-wage');assert.equal(snapshot.tariff.version,4);assert.equal(snapshot.tariff.unitPrice,'30000.00');assert.equal(snapshot.operatingCostType,undefined);
 assert.match(snapshot.line.description,/Upah sopir/);assert.equal(snapshot.line.quantity,'20.0000');assert.equal(snapshot.line.unit,'SAK');assert.equal(snapshot.line.amount,'600000.00');
 f.journey.bills.push({...f.bill,id:'sibling',billNumber:'BL-2'});
 const before=JSON.stringify({charges:f.charges,bill:f.bill,journey:f.journey});
 for(let i=0;i<2;i++){const read=await s.readBill(f.tx,f.bill);assert.equal(read.costs.length,1);assert.equal(read.totalCost,'600000.00');assert.equal(read.costs[0].quantity,'20.0000');assert.equal((await s.readBill(f.tx,f.journey.bills[1])).costs.length,0);}
 const aggregate=await require('../src/services/journeys').costs(f.tx,'journey');assert.equal(aggregate.totalCost,'600000.00');assert.equal(aggregate.byBill.find(b=>b.billId==='bill').bonrateCost,'600000.00');assert.equal(aggregate.byBill.find(b=>b.billId==='sibling').totalCost,'0.00');
 assert.equal(JSON.stringify({charges:f.charges,bill:f.bill,journey:f.journey}),before);
 f.journey.data.driverOperations.works[0].wageSnapshot.pricedAt='2026-03-01T01:00:00.000Z';f.charges[0].payments=[{id:'paid'}];
 const version=f.bill.version;assert.equal((await s.syncWork(f.tx,user,'journey','work')).changed,false);assert.equal(f.charges.length,1);assert.equal(f.bill.version,version);assert.equal(snapshot.wageSnapshot.pricedAt,'2026-02-01T01:00:00.000Z');
});
test('multi-container wage creates one expense with complete identity and delivered tonnes once',async()=>{
 const f=fixture(),s=require('../src/services/blOperationalCosts');
 f.bill.containers.push({number:'C-2',size:'40',seal:'S2'});
 f.work.containerNumbers=['C-1','C-2'];f.work.containers=structuredClone(f.bill.containers);
 f.work.deliveries.push({...structuredClone(f.work.deliveries[0]),id:'second',containerNumber:'C-2',size:'40',seal:'S2'});
 f.work.wageSnapshot=savedWage({unit:'TON',quantity:'3.5',unitPrice:'100000.00',amount:'350000.00'});
 await s.syncWork(f.tx,user,'journey','work');
 assert.equal(f.charges.length,1);assert.equal(f.charges[0].actualAmount.toFixed(2),'350000.00');
 assert.deepEqual(f.charges[0].tariffSnapshot.containerNumbers,['C-1','C-2']);
 assert.deepEqual(f.charges[0].tariffSnapshot.containers,f.work.containers);
 await s.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,1);
});
test('sync revalidates every selected container including those without a child before reusing an expense',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const mutation of [f=>f.bill.containers.pop(),f=>f.bill.containers[1].size='40',f=>f.bill.containers[1].seal='REPLACED']){
  const f=fixture();f.bill.containers.push({number:'C-2',size:'20',seal:'S2'});
  f.work.containerNumbers=['C-1','C-2'];f.work.containers=structuredClone(f.bill.containers);f.work.wageSnapshot=savedWage();
  await s.syncWork(f.tx,user,'journey','work');mutation(f);
  await assert.rejects(s.syncWork(f.tx,user,'journey','work'),e=>e.status===409||e.status===422);
  assert.equal(f.charges.length,1);assert.equal(f.charges[0].status,'APPROVED');
 }
});
test('selected container identity changes invalidate a modern expense fingerprint',()=>{
 const f=fixture(),s=require('../src/services/blOperationalCosts');f.work.wageSnapshot=savedWage();
 f.work.containerNumbers=['C-1','C-2'];f.work.containers=[{number:'C-1',size:'20'},{number:'C-2',size:'20'}];
 const before=s.fingerprint(f.work);f.work.containers[1].seal='NEW';assert.notEqual(s.fingerprint(f.work),before);
});
test('saved UNPRICED wage never falls back and pending rows retain wage quantity unit and reason',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const [unit,quantity,reason]of [['SAK','20','NO_MATCHING_TARIFF'],['TON','2.5','AMBIGUOUS_TARIFF'],['TON',null,'MISSING_ACTUAL_WEIGHT']]){
  const f=fixture();f.work.wageSnapshot=savedWage({pricingStatus:'UNPRICED',pricingReason:reason,unit,quantity,amount:null,unitPrice:null,tariffId:null,tariffVersion:null});
  f.tx.jptTariff.findMany=async()=>assert.fail('UNPRICED saved wage must not fall back to operating prices');
  assert.equal((await s.syncWork(f.tx,user,'journey','work')).pricingReason,reason);assert.equal(f.charges.length,0);
  const read=await s.readBill(f.tx,f.bill),row=read.costs[0];assert.equal(row.unit,unit);assert.equal(row.quantity,quantity);assert.equal(row.pricingReason,reason);assert.equal(row.unitPrice,null);assert.equal(row.totalAmount,null);assert.equal(read.unpricedCount,1);
  delete f.work.operationalCost;assert.equal(s.billRows(f.bill,[],[f.work])[0].pricingReason,reason);
 }
});
test('saved wage price and pricing basis changes supersede while finance and issued guards retain history',async()=>{
 const s=require('../src/services/blOperationalCosts');
 const changes=[w=>{w.quantity='21';w.amount='630000.00';w.pricingBasis.quantity='21';},w=>{w.unitPrice='31000.00';w.amount='620000.00';},w=>w.tariffVersion++,w=>w.tariffId='replacement',w=>w.pricingBasis.tariffRegion='OTHER',w=>{w.pricingStatus='UNPRICED';w.pricingReason='NO_MATCHING_TARIFF';w.amount=null;w.unitPrice=null;}];
 for(const change of changes)for(const guard of ['none','payment','invoice','issued']){
  const f=fixture();f.work.wageSnapshot=savedWage();await s.syncWork(f.tx,user,'journey','work');const old=f.charges[0],snapshot=JSON.stringify(old.tariffSnapshot);
  const work=f.journey.data.driverOperations.works[0];
  if(guard==='payment')old.payments=[{id:'paid'}];if(guard==='invoice')old.invoiceItem={id:'invoiced'};if(guard==='issued')work.dispatches=[{documentType:'BONRATE'}];
  change(work.wageSnapshot);
  if(guard==='none'||guard==='issued'){
   await s.syncWork(f.tx,user,'journey','work');assert.equal(old.status,'REJECTED');assert.equal(old.tariffKey,null);assert.equal(old.actualAmount.toFixed(2),'600000.00');
   const priced=work.wageSnapshot.pricingStatus==='PRICED';assert.equal(f.charges.length,priced?2:1);assert.equal(f.charges.filter(c=>c.tariffKey==='OPS_WORK:work').length,priced?1:0);if(priced){assert.equal(f.charges[1].actualAmount.toFixed(2),work.wageSnapshot.amount);assert.equal((await s.syncWork(f.tx,user,'journey','work')).changed,false);}
  }else{await assert.rejects(s.syncWork(f.tx,user,'journey','work'),e=>e.status===409);assert.equal(old.status,'APPROVED');assert.equal(old.tariffKey,'OPS_WORK:work');assert.equal(f.charges.length,1);}
  assert.equal(JSON.stringify(old.tariffSnapshot),snapshot);
 }
});
test('saved PRICED wages support RIT TON and explicit numeric zero without replacing an unknown price with zero',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const patch of [{unit:'RIT',quantity:'1',unitPrice:'125000.00',amount:'125000.00'},{unit:'TON',quantity:'2.5',unitPrice:'30000.00',amount:'75000.00'},{unit:'SAK',quantity:'20',unitPrice:0,amount:0}]){
  const f=fixture();f.work.wageSnapshot=savedWage(patch);f.tx.jptTariff.findMany=async()=>assert.fail('saved wage must not query masters');
  await s.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,1);assert.equal(f.charges[0].actualAmount.toFixed(2),money(patch.amount).toFixed(2));
  const read=await s.readBill(f.tx,f.bill);assert.equal(read.unpricedCount,0);assert.equal(read.totalCost,money(patch.amount).toFixed(2));assert.equal(read.costs[0].pricingStatus,'PRICED');assert.equal(read.costs[0].unit,patch.unit);assert.equal(read.costs[0].quantity,money(patch.quantity).toFixed(4));
  assert.equal((await s.syncWork(f.tx,user,'journey','work')).changed,false);assert.equal(f.charges.length,1);
 }
});
test('saved full wage charges one B/L once across handovers but cross-B/L wages remain unallocated',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const crossBill of [false,true]){
  const f=fixture();f.work.wageSnapshot=savedWage();f.tx.jptTariff.findMany=async()=>assert.fail('saved wage must not query masters');
  f.work.deliveries.push({...f.work.deliveries[0],id:'second',billId:crossBill?'sibling':'bill'});if(crossBill)f.journey.bills.push({...f.bill,id:'sibling'});
  await s.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,crossBill?0:1);
  const total=await require('../src/services/journeys').costs(f.tx,'journey');assert.equal(total.totalCost,crossBill?'0.00':'600000.00');
  for(const bill of f.journey.bills){const read=await s.readBill(f.tx,bill);assert.equal(read.costs.length,1);if(crossBill){assert.equal(read.costs[0].pricingReason,'MULTIPLE_BL');assert.equal(read.costs[0].unit,'SAK');assert.equal(read.costs[0].quantity,'20');assert.equal(read.costs[0].totalAmount,null);}}
  await s.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,crossBill?0:1);
 }
});
test('GET retains approved historical operating price and finance links until an explicit guarded sync',async()=>{
 const s=require('../src/services/blOperationalCosts'),f=fixture();await s.syncWork(f.tx,user,'journey','work');
 f.charges[0].invoiceItem={id:'historical-invoice'};f.journey.data.driverOperations.works[0].wageSnapshot=savedWage();
 const before=JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill});
 const read=await s.readBill(f.tx,f.bill);assert.equal(read.costs.length,1);assert.equal(read.totalCost,'125000.00');
 assert.equal((await require('../src/services/journeys').costs(f.tx,'journey')).totalCost,'125000.00');
 assert.equal(JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill}),before);
 await assert.rejects(s.syncWork(f.tx,user,'journey','work'),e=>e.status===409);assert.equal(f.charges.length,1);assert.equal(f.charges[0].status,'APPROVED');
});
test('cost projection retains sub-four-decimal actual tonne quantities without rounding its basis',async()=>{
 const f=fixture(),s=require('../src/services/blOperationalCosts');
 f.work.wageSnapshot=savedWage({unit:'TON',quantity:'1.250555',unitPrice:'30000.00',amount:'37516.65'});
 const priced=await s.price(f.tx,f.work);assert.equal(priced.line.quantity,'1.250555');
 await s.syncWork(f.tx,user,'journey','work');
 assert.equal((await s.readBill(f.tx,f.bill)).costs[0].quantity,'1.250555');
});
test('new automatic expense snapshots retain trucking classification and driver without changing payment policy',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const truckingType of ['INTERNAL','EXTERNAL']){
  const f=fixture();Object.assign(f.work,{truckingType,driverId:truckingType==='INTERNAL'?'master-driver':null,driverName:truckingType+' Driver',wageSnapshot:savedWage()});
  await s.syncWork(f.tx,user,'journey','work');
  assert.equal(f.charges.length,1);const charge=f.charges[0],snapshot=charge.tariffSnapshot;
  assert.equal(snapshot.truckingType,truckingType);assert.equal(snapshot.driverId,f.work.driverId);assert.equal(snapshot.driverName,f.work.driverName);
  assert.equal(charge.costSource,'INTERNAL');assert.equal(charge.vendorId,null);assert.equal(charge.status,'APPROVED');assert.equal(snapshot.approvalPolicy,'NONE');assert.equal(charge.actualAmount.toFixed(2),'600000.00');
  const frozen=JSON.stringify(snapshot),work=f.journey.data.driverOperations.works[0];work.driverName='Administrative correction';
  assert.equal((await s.syncWork(f.tx,user,'journey','work')).changed,false);assert.equal(JSON.stringify(snapshot),frozen);assert.equal(f.charges.length,1);
 }
});
test('explicit trucking classification changes fingerprint even for identical wages while legacy signatures stay exact',async()=>{
 const s=require('../src/services/blOperationalCosts'),{digest}=require('../src/services/canonicalDigest');
 for(const modern of [false,true]){
  const f=fixture(),work=f.work;
  const legacyBasis={billIds:['bill'],containerKey:'C1',size:'20',rateType:'RB',receivedDate:'2026-02-01',routes:[null]};
  if(modern){work.wageSnapshot=savedWage();work.containerNumbers=['C-1'];work.containers=structuredClone(f.bill.containers);const {pricedAt,...wage}=work.wageSnapshot;legacyBasis.wageSnapshot=wage;legacyBasis.containers=[{number:'C1',size:'20',seal:''}];}
  const legacy=digest(legacyBasis);assert.equal(s.fingerprint(work),legacy);
  for(const absent of [null,undefined,'']){work.truckingType=absent;assert.equal(s.fingerprint(work),legacy);}
  work.truckingType='INTERNAL';const internal=s.fingerprint(work);assert.notEqual(internal,legacy);
  work.truckingType='EXTERNAL';assert.notEqual(s.fingerprint(work),internal);assert.notEqual(s.fingerprint(work),legacy);
 }
 for(const guard of ['none','payment','invoice','issued']){
  const f=fixture();f.work.truckingType='INTERNAL';f.work.wageSnapshot=savedWage();await s.syncWork(f.tx,user,'journey','work');
  const old=f.charges[0],snapshot=JSON.stringify(old.tariffSnapshot),work=f.journey.data.driverOperations.works[0];
  if(guard==='payment')old.payments=[{id:'paid'}];if(guard==='invoice')old.invoiceItem={id:'invoiced'};if(guard==='issued')work.dispatches=[{documentType:'BONRATE'}];
  work.truckingType='EXTERNAL';
  if(guard==='none'||guard==='issued'){
   await s.syncWork(f.tx,user,'journey','work');assert.equal(old.status,'REJECTED');assert.equal(f.charges.length,2);assert.equal(f.charges[1].tariffSnapshot.truckingType,'EXTERNAL');assert.equal(f.charges[1].actualAmount.toFixed(2),old.actualAmount.toFixed(2));assert.equal(f.charges[1].costSource,'INTERNAL');
   assert.equal((await s.readBill(f.tx,f.bill)).totalCost,'600000.00');assert.equal((await s.syncWork(f.tx,user,'journey','work')).changed,false);
  }else{await assert.rejects(s.syncWork(f.tx,user,'journey','work'),e=>e.status===409);assert.equal(f.charges.length,1);assert.equal(old.status,'APPROVED');}
  assert.equal(JSON.stringify(old.tariffSnapshot),snapshot);
 }
});
test('priced cost reads project frozen trucking driver and every selected container without multiplying charges',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const truckingType of ['INTERNAL','EXTERNAL']){
  const f=fixture();f.bill.containers.push({number:'C-2',size:'40',seal:'S2'});
  Object.assign(f.work,{truckingType,driverId:truckingType==='INTERNAL'?'master-driver':null,driverName:truckingType+' Driver',containerNumbers:['C-1','C-2'],containers:structuredClone(f.bill.containers),wageSnapshot:savedWage()});
  await s.syncWork(f.tx,user,'journey','work');const snapshot=f.charges[0].tariffSnapshot;
  Object.assign(f.journey.data.driverOperations.works[0],{truckingType:truckingType==='INTERNAL'?'EXTERNAL':'INTERNAL',driverId:'changed',driverName:'Changed Driver',containerNumbers:['C-1'],containers:[{number:'C-1',size:'20'}]});
  const before=JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill});
  const read=await s.readBill(f.tx,f.bill);assert.equal(read.costs.length,1);assert.equal(read.totalCost,'600000.00');assert.equal(read.unpricedCount,0);
  const row=read.costs[0];assert.equal(row.truckingType,truckingType);assert.equal(row.driverId,snapshot.driverId);assert.equal(row.driverName,snapshot.driverName);assert.deepEqual(row.containerNumbers,['C-1','C-2']);assert.deepEqual(row.containers,snapshot.containers);
  const aggregate=await require('../src/services/journeys').costs(f.tx,'journey');assert.equal(aggregate.data.length,1);assert.equal(aggregate.totalCost,'600000.00');assert.deepEqual(aggregate.data[0].containerNumbers,['C-1','C-2']);assert.equal(aggregate.data[0].truckingType,truckingType);
  assert.equal(JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill}),before);
 }
 const f=fixture();await s.syncWork(f.tx,user,'journey','work');
 for(const field of ['truckingType','driverId','driverName'])delete f.charges[0].tariffSnapshot[field];
 Object.assign(f.journey.data.driverOperations.works[0],{truckingType:'INTERNAL',driverId:'new-driver',driverName:'Current Driver'});
 const legacy=(await s.readBill(f.tx,f.bill)).costs[0];
 for(const field of ['truckingType','driverId','driverName','containerNumbers','containers'])assert.equal(legacy[field],null);
});
test('unpriced cost reads retain trucking and owned container identities without creating a charge',async()=>{
 const s=require('../src/services/blOperationalCosts');
 for(const truckingType of ['INTERNAL','EXTERNAL']){
  const f=fixture();f.bill.containers.push({number:'C-2',size:'40',seal:'S2'});
  Object.assign(f.work,{truckingType,driverId:truckingType==='INTERNAL'?'master-driver':null,driverName:truckingType+' Driver',containerNumbers:['C-1','C-2'],containers:structuredClone(f.bill.containers),wageSnapshot:savedWage({pricingStatus:'UNPRICED',pricingReason:'NO_MATCHING_TARIFF',amount:null,unitPrice:null})});
  const before=JSON.stringify(f.journey);
  const read=await s.readBill(f.tx,f.bill),row=read.costs[0];
  assert.equal(row.truckingType,truckingType);assert.equal(row.driverId,f.work.driverId);assert.equal(row.driverName,f.work.driverName);assert.deepEqual(row.containerNumbers,f.work.containerNumbers);assert.deepEqual(row.containers,f.work.containers);
  assert.equal(row.totalAmount,null);assert.equal(read.totalCost,'0.00');assert.equal(read.unpricedCount,1);assert.equal(f.charges.length,0);
  const aggregate=await require('../src/services/journeys').costs(f.tx,'journey');assert.equal(aggregate.data[0].truckingType,truckingType);assert.deepEqual(aggregate.data[0].containerNumbers,['C-1','C-2']);
  assert.equal(JSON.stringify(f.journey),before);
 }
});
module.exports={rate,type,user,fixture};
