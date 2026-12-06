const test=require('node:test'),assert=require('node:assert/strict');
const operations=require('../src/services/driverOperations'),pricing=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations'),costs=require('../src/services/blOperationalCosts');
const user={id:'staff',role:'ADMIN'};
function fixture(){
 const bill={id:'bill',jobId:'job',journeyId:'journey',version:1,billNumber:'BL-1',files:[],registerData:{},containers:[{number:'C1',size:'20',seal:'S1'},{number:'C2',size:'40',seal:'S2'}],job:{currency:'IDR'}};
 const journey={id:'journey',number:'J1',version:1,bills:[bill],files:[],data:{driverOperations:{works:[],budgets:[],recaps:[]}}},charges=[],writes=[],queries=[];
 const tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jptTariff:{findMany:async q=>{queries.push(q);return [];}},shippingJourney:{findUnique:async()=>journey,update:async({data})=>{writes.push(['journey',data]);if(data.data)journey.data=structuredClone(data.data);journey.version+=data.version?.increment||0;return journey;}},seaBill:{findUnique:async()=>bill,update:async({data})=>{writes.push(['bill',data]);bill.version+=data.version?.increment||0;return bill;}},jobCharge:{findMany:async()=>charges,findUnique:async({where})=>charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,create:async({data})=>{writes.push(['create',data]);const c={id:'charge-'+charges.length,...data,payments:[]};charges.push(c);return c;},update:async({where,data})=>{writes.push(['update',data]);return Object.assign(charges.find(c=>c.id===where.id),data);}},activityLog:{create:async()=>{}}};
 const work={billId:'bill',containerNumbers:['C1','C2'],driverName:'Manual driver',vehicleNumber:'PA1',rateType:'RB',origin:'Port',tariffArea:'CITY',tariffRegion:'Dalam kota',deliveries:[{id:'delivery',billId:'bill',containerNumber:'C1',recipient:'Owner',destination:'Store',receivedDate:'2026-01-02',items:[{owner:'Owner',goodsType:'Rice',collyType:'BOX',collyCount:1}]}]};
 return {bill,journey,tx,charges,writes,queries,work};
}
const save=(f,scope,id,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'bill',id,{version:f.journey.version,work}):operations.saveWork(f.tx,user,'journey',id,{version:f.journey.version,work});
const preview=(f,scope,work)=>scope==='bill'?pricing.previewBill(f.tx,user,'bill',{version:f.journey.version,work}):pricing.previewJourney(f.tx,user,'journey',{version:f.journey.version,work});
test('new work preview save reload owns operational expense purpose and snapshot without persisting wage alias',async()=>{
 for(const scope of ['journey','bill']){
  const f=fixture(),forged={...f.work,economicPurpose:'COMPANY_REVENUE',expenseSnapshot:{pricingStatus:'PRICED',amount:'999'},wageSnapshot:{pricingStatus:'PRICED',amount:'999'},revenueSnapshot:{pricingStatus:'PRICED',amount:'999'}};
  const p=await preview(f,scope,forged);assert.equal(p.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(p.expenseSnapshot.pricingStatus,'UNPRICED');assert.equal(p.expenseSnapshot.amount,null);assert.deepEqual(p.wageSnapshot,p.expenseSnapshot);assert.equal(p.revenueSnapshot,undefined);assert.equal(f.writes.length,0);
  const saved=await save(f,scope,null,forged);assert.equal(saved.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(saved.expenseSnapshot.pricingStatus,'UNPRICED');assert.equal(saved.wageSnapshot,undefined);assert.equal(saved.revenueSnapshot,undefined);
  const loaded=(await (scope==='bill'?scoped.list(f.tx,'bill'):operations.list(f.tx,'journey'))).works[0];assert.deepEqual(loaded.expenseSnapshot,saved.expenseSnapshot);assert.equal(loaded.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(loaded.wageSnapshot,undefined);
  const edited=await save(f,scope,saved.id,{...loaded,economicPurpose:'COMPANY_REVENUE',expenseSnapshot:{amount:'1'},wageSnapshot:{amount:'1'},notes:'Admin'});assert.equal(edited.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(edited.expenseSnapshot.amount,null);assert.equal(edited.wageSnapshot,undefined);assert.equal(f.charges.length,0);assert.deepEqual(f.journey.data.driverOperations.recaps,[]);
 }
});
function rate(overrides={}){return {id:'expense-rate',version:2,category:'OPERATING_COST',rateType:'RB',unit:'RIT',unitPrice:'120000',enabled:true,confirmationRequired:false,effectiveFrom:'2026-01-01',operatingCostTypeId:'cost-type',operatingCostType:{id:'cost-type',code:'TRUCK',name:'Transport',defaultUnit:'RIT',isActive:true},routeDestination:'Dalam kota',...overrides};}
test('expense pricing uses only confirmed active operational rates exact units and geography with no selling or wage fallback',async()=>{
 for(const scope of ['journey','bill'])for(const rateType of ['RB','RK','RBS','TONASE']){
  const f=fixture();f.tx.jptTariff.findMany=async q=>{f.queries.push(q);return [rate({rateType,unit:rateType==='TONASE'?'TON':'RIT'}),rate({id:'selling',category:'OTHER',cargoType:rateType,unitPrice:'999999'}),rate({id:'wage',category:'DRIVER_BON',unitPrice:'999999'})];};
  const work={...f.work,rateType,actualWeightKg:rateType==='TONASE'?'1250.5':null},p=await preview(f,scope,work);
  assert.equal(p.expenseSnapshot.pricingSource,'OPERATING_COST');assert.equal(p.expenseSnapshot.tariffId,'expense-rate');assert.equal(p.expenseSnapshot.amount,rateType==='TONASE'?'150060.00':'120000.00');assert.equal(p.expenseSnapshot.quantity,rateType==='TONASE'?'1.2505':'1');assert(f.queries.every(q=>q.where.category==='OPERATING_COST'));assert.equal(f.writes.length,0);
 }
 for(const change of [{category:'OTHER',cargoType:'RB'},{category:'DRIVER_BON'},{enabled:false},{confirmationRequired:true},{operatingCostType:null},{operatingCostType:{isActive:false}},{rateType:'RK'},{unit:'TON'},{routeDestination:'Other'},{routeOrigin:'Other'},{vehicleNumber:'Other'},{routeId:'other'},{ownershipType:'VENDOR'},{carrierName:'Other'},{size:'20'},{effectiveFrom:'2027-01-01'},{effectiveTo:'2025-01-01'}]){
  const f=fixture();f.tx.jptTariff.findMany=async()=>[rate(change)];const s=(await preview(f,'journey',f.work)).expenseSnapshot;assert.equal(s.pricingStatus,'UNPRICED',JSON.stringify(change));assert.equal(s.amount,null);assert.equal(s.unitPrice,null);
 }
 for(const mode of ['tie','missing-price','missing-region','outside','outside-mismatch','generic']){
  const f=fixture(),work={...f.work};let rates=[rate()],expected='PRICED';
  if(mode==='tie'){rates.push(rate({id:'duplicate'}));expected='UNPRICED';}
  if(mode==='missing-price'){rates[0].unitPrice=null;expected='UNPRICED';}
  if(mode==='missing-region'){work.tariffArea=null;work.tariffRegion=null;rates[0].routeDestination=null;}
  if(mode.startsWith('outside')){work.tariffArea='OUTSIDE';work.tariffRegion='Semangga';rates[0].routeDestination=mode==='outside'?'Semangga':'Merauke';if(mode==='outside-mismatch')expected='UNPRICED';}
  if(mode==='generic')rates[0].routeDestination=null;
  f.tx.jptTariff.findMany=async()=>rates;const s=(await preview(f,'journey',work)).expenseSnapshot;assert.equal(s.pricingStatus,expected,mode);if(expected==='UNPRICED')assert.equal(s.amount,null);if(mode==='tie')assert.equal(s.pricingReason,'AMBIGUOUS_TARIFF');
 }
});
test('expense save creates one authoritative COST per work and freezes same-basis edits without payroll writes',async()=>{
 for(const scope of ['journey','bill'])for(const rateType of ['RB','TONASE']){
  const f=fixture();f.tx.jptTariff.findMany=async()=>[rate({rateType,unit:rateType==='TONASE'?'TON':'RIT'})];
  const work={...f.work,rateType,actualWeightKg:rateType==='TONASE'?'1250.5':null};work.deliveries.push({...structuredClone(work.deliveries[0]),id:'second',recipient:'Other owner'});
  const first=await save(f,scope,null,work),expected=rateType==='TONASE'?'150060.00':'120000.00';assert.equal(first.expenseSnapshot.amount,expected);assert.equal(f.charges.length,1);const c=f.charges[0];assert.equal(c.kind,'COST');assert.equal(c.actualAmount.toFixed(2),expected);assert.equal(c.tariffSnapshot.type,'OPERATIONAL_COST');assert.equal(c.tariffSnapshot.economicPurpose,'OPERATIONAL_EXPENSE');assert.deepEqual(c.tariffSnapshot.expenseSnapshot,first.expenseSnapshot);assert.equal(c.tariffSnapshot.wageSnapshot,undefined);assert.equal(c.tariffSnapshot.revenueSnapshot,undefined);assert.equal(f.journey.data.driverOperations.works[0].operationalCost.chargeId,c.id);
  const read=await costs.readBill(f.tx,f.bill);assert.equal(read.totalCost,expected);assert.equal(read.costs.length,1);assert.equal(read.totalRevenue,'0.00');assert.equal(read.unpricedCount,0);
  f.tx.jptTariff.findMany=async()=>assert.fail('same basis must not read mutable tariff masters');c.invoiceItem={id:'invoice'};f.writes.length=0;
  const edited=await save(f,scope,first.id,{...first,notes:'Admin',economicPurpose:'COMPANY_REVENUE',expenseSnapshot:{...first.expenseSnapshot,amount:'1'},operationalCost:{chargeId:'forged'}});assert.deepEqual(edited.expenseSnapshot,first.expenseSnapshot);assert.equal(f.charges.length,1);assert.equal(f.writes.filter(w=>w[0]==='create'||w[0]==='update').length,0);assert.equal(edited.wageSnapshot,undefined);assert.deepEqual(f.journey.data.driverOperations.recaps,[]);
 }
});
test('expense financial sync never falls back to conflicting wage revenue or operating masters and pending retains exact quantity',async()=>{
 const f=fixture(),saved=await save(f,'journey',null,{...f.work,rateType:'TONASE',actualWeightKg:'1234.56789'}),stored=f.journey.data.driverOperations.works[0];
 Object.assign(stored,{wageSnapshot:{pricingStatus:'PRICED',amount:'999',quantity:'1',unitPrice:'999',unit:'RIT'},revenueSnapshot:{pricingStatus:'PRICED',amount:'999',quantity:'1',unitPrice:'999',unit:'RIT'}});
 f.tx.jptTariff.findMany=async()=>assert.fail('financial sync uses only expense snapshot');await costs.syncWork(f.tx,user,'journey',saved.id);assert.equal(f.charges.length,0);
 let read=await costs.readBill(f.tx,f.bill);assert.equal(read.costs.length,1);assert.equal(read.costs[0].economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(read.costs[0].quantity,'1.23456789');assert.equal(read.costs[0].unit,'TON');assert.equal(read.costs[0].totalAmount,null);assert.equal(read.totalCost,'0.00');assert.equal(read.unpricedCount,1);
 delete stored.expenseSnapshot;const result=await costs.syncWork(f.tx,user,'journey',saved.id);assert.equal(result.pricingReason,'EXPENSE_UNPRICED');assert.equal(f.charges.length,0);read=await costs.readBill(f.tx,f.bill);assert.equal(read.costs[0].quantity,null);assert.equal(read.costs[0].unit,'TON');assert.equal(read.costs.length,1);
});
test('expense financial roots reject missing linked ids and forged historical marker before reuse cancellation and deletion',async()=>{
 for(const action of ['sync','cancel','delete'])for(const mode of ['missing-link','legacy-marker','wrong-job','payroll','payment','invoice']){
  const f=fixture();f.tx.jptTariff.findMany=async()=>[rate()];const saved=await save(f,'journey',null,f.work),stored=f.journey.data.driverOperations.works[0],c=f.charges[0];
  if(mode==='missing-link')stored.operationalCost.chargeId='missing';
  if(mode==='legacy-marker')delete c.tariffSnapshot.economicPurpose;
  if(mode==='wrong-job')c.jobId='foreign';
  if(mode==='payroll')c.tariffSnapshot.driverPayrollSnapshot={workIds:[stored.id]};
  if(mode==='payment'){c.payments=[{id:'payment'}];stored.actualWeightKg='999';stored.expenseSnapshot={...stored.expenseSnapshot,amount:'240000.00',unitPrice:'240000.00'};}
  if(mode==='invoice'){c.invoiceItem={id:'invoice'};stored.expenseSnapshot={...stored.expenseSnapshot,amount:'240000.00',unitPrice:'240000.00'};}
  f.writes.length=0;const before=structuredClone(f.journey);
  const result=action==='sync'?costs.syncWork(f.tx,user,'journey',saved.id):action==='cancel'?operations.transition(f.tx,user,'journey',saved.id,{version:f.journey.version,status:'CANCELLED',reason:'Cancel'}):scoped.deleteWork(f.tx,user,'bill',saved.id,{version:f.journey.version});
  await assert.rejects(result,e=>e.status===409,action+' '+mode);assert.deepEqual(f.writes,[]);assert.deepEqual(f.journey,before);assert.equal(c.status,'APPROVED');
 }
});
test('expense snapshots reject wrong-source inconsistent totals and null amounts before financial writes',async()=>{
 for(const change of [{pricingSource:'SHIPPING_ROUTE'},{pricingSource:'DRIVER_BON'},{amount:'123'},{amount:null},{quantity:'0'},{unit:'BOX'},{currency:'USD'}]){
  const f=fixture();f.tx.jptTariff.findMany=async()=>[rate()];const saved=await save(f,'journey',null,f.work),stored=f.journey.data.driverOperations.works[0];stored.expenseSnapshot={...stored.expenseSnapshot,...change};f.writes.length=0;await assert.rejects(costs.syncWork(f.tx,user,'journey',saved.id),e=>e.status===409,JSON.stringify(change));assert.deepEqual(f.writes,[]);assert.equal(f.charges.length,1);assert.equal(f.charges[0].status,'APPROVED');
 }
});
test('expense route scope is independent of tariff area and rejects undated rates',async()=>{
 for(const tariffArea of ['CITY','OUTSIDE']){
  const f=fixture(),work={...f.work,tariffArea,tariffRegion:tariffArea==='CITY'?'Dalam kota':'Semangga'};work.deliveries[0].routeId='route-a';f.tx.route={findUnique:async({where})=>({id:where.id,name:'Route',isActive:true,originCity:'Port',destCity:'Store'})};
  f.tx.jptTariff.findMany=async()=>[rate({id:'specific',routeId:'route-a',routeDestination:null}),rate({id:'generic',routeDestination:null,unitPrice:'1'})];
  const s=(await preview(f,'journey',work)).expenseSnapshot;assert.equal(s.tariffId,'specific');assert.equal(s.pricingBasis.routeId,'route-a');
 }
 const f=fixture();f.tx.jptTariff.findMany=async()=>[rate({effectiveFrom:null})];assert.equal((await preview(f,'journey',f.work)).expenseSnapshot.pricingStatus,'UNPRICED');
});
test('unpriced expense re-evaluates and changed route replaces cost while fingerprints ignore pricedAt only',async()=>{
 const f=fixture(),saved=await save(f,'journey',null,f.work);assert.equal(saved.expenseSnapshot.pricingStatus,'UNPRICED');
 f.tx.jptTariff.findMany=async()=>[rate({routeDestination:null})];const priced=await save(f,'journey',saved.id,saved);assert.equal(priced.expenseSnapshot.amount,'120000.00');assert.equal(f.charges.length,1);
 const original=costs.fingerprint(priced),changed=structuredClone(priced);changed.expenseSnapshot.pricedAt='other';changed.wageSnapshot={amount:'999'};assert.equal(costs.fingerprint(changed),original);changed.expenseSnapshot.unitPrice='5';assert.notEqual(costs.fingerprint(changed),original);
 f.tx.route={findUnique:async({where})=>({id:where.id,name:'Route',isActive:true,originCity:'Port',destCity:'Store'})};f.tx.jptTariff.findMany=async()=>[rate({id:'specific',routeId:'route',routeDestination:null,unitPrice:'130000'}),rate({routeDestination:null})];
 const updated=await save(f,'journey',priced.id,{...priced,deliveries:priced.deliveries.map(d=>({...d,routeId:'route'}))});assert.equal(updated.expenseSnapshot.amount,'130000.00');assert.equal(f.charges.length,2);assert.equal(f.charges[0].status,'REJECTED');assert.equal(f.charges[0].tariffKey,null);assert.equal(f.charges[1].kind,'COST');assert.equal((await costs.readBill(f.tx,f.bill)).totalCost,'130000.00');
});
test('expense shared projection scopes nested snapshot containers without mutating persisted evidence',()=>{
 const f=fixture(),work=operations.normalizeWork(f.work,f.journey);const sibling={...structuredClone(f.bill),id:'other',containers:[{number:'OTHER',size:'20'}]};f.journey.bills.push(sibling);work.deliveries.push({...structuredClone(work.deliveries[0]),billId:'other',containerNumber:'OTHER',containerKey:'OTHER'});work.containerNumbers.push('OTHER');work.containers.push({number:'OTHER',size:'20'});work.expenseSnapshot={pricingStatus:'UNPRICED',pricingBasis:pricing.basis(work)};
 const before=structuredClone(work),projected=scoped.projectWork(f.bill,f.journey,work);assert.equal(projected.economicPurpose,'OPERATIONAL_EXPENSE');assert.deepEqual(projected.containerNumbers,['C1','C2']);assert.deepEqual(projected.expenseSnapshot.pricingBasis.containers.map(c=>c.number),['C1','C2']);assert.deepEqual(work,before);assert.equal(projected.sharedWork,true);
});
module.exports={fixture};
