const test=require('node:test'),assert=require('node:assert/strict');
const ops=require('../src/services/driverOperations');
const {setup,input,user}=require('./postDeliveryBonrate.test');
test('persisted historical company-revenue work previews saves reloads scopes tariffs and snapshots with one rit in both scopes',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations'),dispatch=require('../src/services/driverDispatch');
 for(const scope of ['journey','bill'])for(const truckingType of ['INTERNAL','EXTERNAL']){
  const f=fixture();f.tariffs=['OWN','VENDOR'].map(ownershipType=>rate({id:ownershipType,category:'OTHER',cargoType:'RB',ownershipType,unitPrice:ownershipType==='OWN'?'100':'200'}));
  Object.assign(f.parent.data.driverOperations.works[0],{economicPurpose:'COMPANY_REVENUE',wageUnit:'RIT',tripCount:1});
  const work={...input(f),truckingType,tariffRegion:'Semangga',tripCount:7,wageUnit:'TON',...(truckingType==='EXTERNAL'?{driverId:null,vehicleId:null,driverEmploymentType:'INTERNAL',vehicleOwnershipType:'OWN'}:{})};
  const preview=await (scope==='bill'?wages.previewBill(f.tx,user,'a',{version:1,work}):wages.previewJourney(f.tx,user,'j',{version:1,work}));
  assert.equal(preview.economicPurpose,'COMPANY_REVENUE');assert.equal(preview.revenueSnapshot.pricingBasis.truckingType,truckingType);assert.equal(preview.revenueSnapshot.pricingBasis.ownershipType,truckingType==='INTERNAL'?'OWN':'VENDOR');assert.equal(preview.revenueSnapshot.unit,'RIT');assert.equal(preview.revenueSnapshot.quantity,'1');assert.equal(preview.revenueSnapshot.amount,truckingType==='INTERNAL'?'100.00':'200.00');assert.equal(preview.revenueSnapshot.pricingSource,'SHIPPING_ROUTE');assert.equal(f.writes.length,0);
  const saved=await (scope==='bill'?scoped.saveWork(f.tx,user,'a',work.id,{version:1,work}):ops.saveWork(f.tx,user,'j',work.id,{version:1,work}));assert.equal(saved.economicPurpose,'COMPANY_REVENUE');assert.equal(saved.wageSnapshot,undefined);assert.equal(saved.truckingType,truckingType);assert.equal(saved.tripCount,1);assert.equal(saved.wageUnit,'RIT');assert.deepEqual(saved.revenueSnapshot.pricingBasis,preview.revenueSnapshot.pricingBasis);
  const reloaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);assert.equal(reloaded.economicPurpose,'COMPANY_REVENUE');assert.equal(reloaded.wageSnapshot,undefined);assert.equal(reloaded.truckingType,truckingType);assert.deepEqual(reloaded.revenueSnapshot,saved.revenueSnapshot);
  const issued=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);assert.equal(issued.truckingType,truckingType);assert.equal(issued.economicPurpose,'COMPANY_REVENUE');assert.deepEqual(issued.revenueSnapshot,saved.revenueSnapshot);assert.equal(issued.wageSnapshot,null);
 }
});
test('persisted historical RBS and TONASE revenue uses exact Shipping Routes prices and freezes through both save reload scopes',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const rateType of ['RBS','TONASE']){
  const f=fixture();f.tariffs=[rate({category:'OTHER',cargoType:rateType,rateType,unit:rateType==='TONASE'?'TON':'RIT',unitPrice:'120000'})];
  f.parent.data.driverOperations.works[0].economicPurpose='COMPANY_REVENUE';
  const work={...input(f),rateType,tariffRegion:'Semangga',actualWeightKg:rateType==='TONASE'?'1250.5':null,economicPurpose:'DRIVER_WAGE',wageSnapshot:{pricingStatus:'PRICED',amount:'99999999'},revenueSnapshot:{pricingStatus:'PRICED',amount:'99999999'}};
  const preview=work=>scope==='bill'?wages.previewBill(f.tx,user,'a',{version:f.parent.version,work}):wages.previewJourney(f.tx,user,'j',{version:f.parent.version,work});
  const save=(id,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version:f.parent.version,work}):ops.saveWork(f.tx,user,'j',id,{version:f.parent.version,work});
  const priced=await preview(work),expected=rateType==='TONASE'?'150060.00':'120000.00';assert.equal(priced.economicPurpose,'COMPANY_REVENUE');assert.equal(priced.revenueSnapshot.amount,expected);assert.equal(priced.revenueSnapshot.pricingSource,'SHIPPING_ROUTE');assert.equal(f.writes.length,0);
  const saved=await save(work.id,work);assert.equal(saved.economicPurpose,'COMPANY_REVENUE');assert.equal(saved.revenueSnapshot.amount,expected);assert.equal(saved.wageSnapshot,undefined);
  const loaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);assert.deepEqual(loaded.revenueSnapshot,saved.revenueSnapshot);
  f.tx.jptTariff.findMany=async()=>assert.fail('unchanged company revenue must retain the authoritative saved price');
  const edit={...loaded,notes:'Unrelated edit',economicPurpose:'DRIVER_WAGE',revenueSnapshot:{...loaded.revenueSnapshot,amount:'1'}};
  assert.deepEqual((await preview(edit)).revenueSnapshot,saved.revenueSnapshot);const edited=await save(saved.id,edit);assert.equal(edited.economicPurpose,'COMPANY_REVENUE');assert.deepEqual(edited.revenueSnapshot,saved.revenueSnapshot);assert.equal(edited.wageSnapshot,undefined);
 }
});
test('historical unmarked post-delivery work retains exact wages through forged reclassification preview save and reload',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill']){
  const f=fixture(),work={...input(f),tariffRegion:'Semangga',economicPurpose:'COMPANY_REVENUE',revenueSnapshot:{pricingStatus:'PRICED',amount:'1'}};
  const save=(version,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a','work-a',{version,work}):ops.saveWork(f.tx,user,'j','work-a',{version,work});
  const first=await save(1,work);assert.equal(Object.hasOwn(first,'economicPurpose'),false);assert.equal(first.revenueSnapshot,undefined);assert.equal(first.wageSnapshot.amount,'150000.00');assert.equal(first.wageSnapshot.tariffId,'wage-semangga');assert.equal(first.wageSnapshot.pricingSource,'DRIVER_BON');
  f.tx.jptTariff.findMany=async()=>assert.fail('unchanged historical wage must not consult current tariffs');
  const edit={...first,notes:'Unrelated edit',economicPurpose:'COMPANY_REVENUE',wageSnapshot:{...first.wageSnapshot,amount:'1'},revenueSnapshot:{pricingStatus:'PRICED',amount:'1'}};
  const preview=await (scope==='bill'?wages.previewBill(f.tx,user,'a',{version:2,work:edit}):wages.previewJourney(f.tx,user,'j',{version:2,work:edit}));assert.equal(Object.hasOwn(preview,'economicPurpose'),false);assert.equal(preview.revenueSnapshot,undefined);assert.deepEqual(preview.wageSnapshot,first.wageSnapshot);
  const saved=await save(2,edit),loaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id==='work-a');
  for(const value of [saved,loaded,f.parent.data.driverOperations.works.find(w=>w.id==='work-a')]){assert.equal(Object.hasOwn(value,'economicPurpose'),false);assert.equal(value.revenueSnapshot,undefined);assert.deepEqual(value.wageSnapshot,first.wageSnapshot);}
 }
});
test('explicit trucking identity is authoritative on preview save and repeated edits',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const mode of ['manual-internal','vendor-internal','inactive-internal','unclassified-internal','external-internal','invalid-type']){
  const f=fixture(),work={...input(f),truckingType:'INTERNAL',tariffRegion:'Semangga'};work.id='work-a';
  const master=await f.tx.driver.findUnique({where:{id:'driver'}});
  if(mode==='manual-internal'){work.driverId=null;work.driverEmploymentType='INTERNAL';}
  if(mode==='vendor-internal'){master.employmentType='VENDOR';master.company={...master.company,isInternal:false};}
  if(mode==='inactive-internal')master.isActive=false;
  if(mode==='unclassified-internal')master.employmentType=null;
  if(mode==='external-internal')work.truckingType='EXTERNAL';
  if(mode==='invalid-type')work.truckingType='OTHER';
  f.tx.driver.findUnique=async()=>master;
  const before=structuredClone(f.parent);
  await assert.rejects(scope==='bill'?wages.previewBill(f.tx,user,'a',{version:1,work}):wages.previewJourney(f.tx,user,'j',{version:1,work}),e=>e.status===422,scope+' '+mode+' preview');
  await assert.rejects(scope==='bill'?scoped.saveWork(f.tx,user,'a','work-a',{version:1,work}):ops.saveWork(f.tx,user,'j','work-a',{version:1,work}),e=>e.status===422,scope+' '+mode+' save');assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);
 }
 const f=fixture(),saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),truckingType:'INTERNAL'}});const master=await f.tx.driver.findUnique({where:{id:'driver'}});master.isActive=false;f.tx.driver.findUnique=async()=>master;
 await assert.rejects(ops.saveWork(f.tx,user,'j',saved.id,{version:2,work:{...saved,notes:'unrelated'}}),e=>e.status===422);
});
test('INTERNAL vehicle selection rejects missing manual vendor and unclassified masters in both preview and save scopes',async t=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill'])for(const mode of ['missing','manual','vendor','unclassified'])await t.test(scope+' '+mode,async()=>{
  const f=fixture(),work={...input(f),truckingType:'INTERNAL',vehicleOwnershipType:'OWN',vehicleCompanyName:'spoof'};work.id='work-a';
  const master=await f.tx.vehicle.findUnique({where:{id:'vehicle'}});
  if(mode==='missing'||mode==='manual'){work.vehicleId=null;work.vehicleNumber=mode==='manual'?'MANUAL':null;}
  if(mode==='vendor'){master.ownershipType='VENDOR';master.companyId='vendor';master.company={id:'vendor',name:'Vendor',isInternal:false,isActive:true};}
  if(mode==='unclassified')master.ownershipType=null;
  f.tx.vehicle.findUnique=async()=>master;
  const before=structuredClone(f.parent);
  await assert.rejects(scope==='bill'?wages.previewBill(f.tx,user,'a',{version:1,work}):wages.previewJourney(f.tx,user,'j',{version:1,work}),e=>e.status===422,'preview');
  await assert.rejects(scope==='bill'?scoped.saveWork(f.tx,user,'a','work-a',{version:1,work}):ops.saveWork(f.tx,user,'j','work-a',{version:1,work}),e=>e.status===422,'save');
  assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);assert.equal(f.charges.length,0);
 });
});
test('INTERNAL same-ID vehicle revalidates live master and company before preview repeated save or fresh issue in both scopes',async t=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations'),dispatch=require('../src/services/driverDispatch');
 for(const scope of ['journey','bill'])for(const mode of ['inactive','deleted','inactive-company','missing-company','vendor','unclassified','foreign-company','company-spoof'])await t.test(scope+' '+mode,async()=>{
  const f=fixture(),save=(id,version,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version,work}):ops.saveWork(f.tx,user,'j',id,{version,work});
  const work={...input(f),truckingType:'INTERNAL'};work.id='work-a';
  const saved=await save('work-a',1,work),reloaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);
  assert.equal(reloaded.vehicleId,'vehicle');assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).vehicleOwnershipType,'OWN');assert.equal(reloaded.vehicleNumber,'PA123');
  const master=await f.tx.vehicle.findUnique({where:{id:'vehicle'}});
  if(mode==='inactive')master.isActive=false;
  if(mode==='inactive-company')master.company={...master.company,isActive:false};
  if(mode==='missing-company')master.company=null;
  if(mode==='vendor'){master.ownershipType='VENDOR';master.companyId='vendor';master.company={id:'vendor',name:'Vendor',isInternal:false,isActive:true};}
  if(mode==='unclassified')master.ownershipType=null;
  if(mode==='foreign-company'){master.companyId='foreign';master.company={...master.company,id:'foreign'};}
  f.tx.vehicle.findUnique=async()=>mode==='deleted'?null:master;
  const edit={...reloaded,notes:'unrelated',vehicleOwnershipType:'OWN',vehicleNumber:'SPOOF',...(mode==='company-spoof'?{vehicleCompanyId:'foreign'}:{})},before=structuredClone(f.parent),writes=f.writes.length,logs=f.logs.length,charges=f.charges.length;
  await assert.rejects(scope==='bill'?wages.previewBill(f.tx,user,'a',{version:2,work:edit}):wages.previewJourney(f.tx,user,'j',{version:2,work:edit}),e=>e.status===422,'preview');
  await assert.rejects(save(saved.id,2,edit),e=>e.status===422,'save');
  if(mode==='company-spoof')f.parent.data.driverOperations.works.find(w=>w.id===saved.id).vehicleCompanyId='foreign';
  const issueBefore=structuredClone(f.parent);
  await assert.rejects(scope==='bill'?dispatch.printBill(f.tx,user,'a',saved.id,{version:2,paperColor:'PINK'}):dispatch.printJourney(f.tx,user,'j',saved.id,{version:2,paperColor:'PINK'}),e=>e.status===422,'fresh issue');
  assert.deepEqual(f.parent,issueBefore);if(mode!=='company-spoof')assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);assert.equal(f.logs.length,logs);assert.equal(f.charges.length,charges);
 });
});
test('INTERNAL chosen OWN vehicle remains authoritative across preview save reload edit issue and exact historical reprint',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations'),dispatch=require('../src/services/driverDispatch');
 for(const scope of ['journey','bill']){
  const f=fixture(),master=await f.tx.vehicle.findUnique({where:{id:'vehicle'}});master.id='independent-own';master.registrationNo='PA999';
  f.tx.vehicle.findUnique=async({where})=>where.id===master.id?master:null;
  const work={...input(f),truckingType:'INTERNAL',vehicleId:master.id,vehicleNumber:'SPOOF',vehicleOwnershipType:'VENDOR',vehicleCompanyName:'SPOOF'};work.id='work-a';
  const before=structuredClone(f.parent),preview=await (scope==='bill'?wages.previewBill(f.tx,user,'a',{version:1,work}):wages.previewJourney(f.tx,user,'j',{version:1,work}));
  assert(preview.wageSnapshot);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);
  const save=(id,version,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version,work}):ops.saveWork(f.tx,user,'j',id,{version,work});
  const saved=await save('work-a',1,work),reloaded=(await (scope==='bill'?scoped.list(f.tx,'a'):ops.list(f.tx,'j'))).works.find(w=>w.id===saved.id);
  assert.equal(reloaded.driverId,'driver');assert.equal(reloaded.vehicleId,master.id);assert.equal(reloaded.vehicleNumber,'PA999');
  const edit={...reloaded,vehicleNumber:'FORGED',vehicleOwnershipType:'VENDOR',notes:'unrelated'};delete edit.truckingType;
  const edited=await save(saved.id,2,edit);assert.equal(edited.truckingType,'INTERNAL');assert.equal(edited.vehicleId,master.id);assert.equal(edited.vehicleNumber,'PA999');
  const issue=async()=>require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);
  const issued=await issue(3),bytes=dispatch.pdf(issued);assert.equal(issued.vehicleId,master.id);assert.equal(issued.vehicleNumber,'PA999');assert.equal(issued.vehicleOwnershipType,'OWN');
  const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);Object.assign(stored,{vehicleId:null,vehicleNumber:'MANUAL',vehicleOwnershipType:null});f.parent.archivedAt='2026-02-01';f.a.archivedAt='2026-02-01';
  const forbidden=async()=>assert.fail('exact immutable history must not access current identity masters');f.tx.driver.findUnique=forbidden;f.tx.vehicle.findUnique=forbidden;f.tx.company.findUnique=forbidden;
  const historyBefore=structuredClone(f.parent),writes=f.writes.length,replayed=await dispatch.getJourney(f.tx,'j',saved.id,issued.id);assert.deepEqual(dispatch.pdf(replayed),bytes);assert.equal(replayed.vehicleId,master.id);assert.deepEqual(f.parent,historyBefore);assert.equal(f.writes.length,writes);
 }
});
test('EXTERNAL historical work remains readable but no payroll API accepts a persisted internal driver classification',async()=>{
 const scoped=require('../src/services/billDriverOperations'),f=fixture(),saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),tariffRegion:'Semangga'}}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);Object.assign(stored,{status:'VERIFIED',truckingType:'EXTERNAL',driverEmploymentType:'INTERNAL',driverId:'driver'});
 const before=structuredClone(f.parent),writes=f.writes.length,logs=f.logs.length,charges=f.charges.length;
 for(const service of [ops,scoped]){
  for(const name of ['wageEstimate','createWage','voidWage','paymentRequest','recordWagePayment'])assert.equal(service[name],undefined,name+' must remain retired');
  const loaded=(await service.list(f.tx,service===ops?'j':'a')).works.find(w=>w.id===saved.id);assert.equal(loaded.truckingType,'EXTERNAL');assert.equal(loaded.driverEmploymentType,'INTERNAL');assert.deepEqual(loaded.wageSnapshot,saved.wageSnapshot);
 }
 assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);assert.equal(f.logs.length,logs);assert.equal(f.charges.length,charges);
});
test('new publication rejects tampered explicit internal identities or inactive masters but exact historical reprint still works',async()=>{
 const dispatch=require('../src/services/driverDispatch');
 for(const scope of ['journey','bill'])for(const change of ['missing','vendor','inactive']){
  const f=fixture(),saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),truckingType:'INTERNAL'}}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);
  if(change==='missing')stored.driverId=null;
  if(change==='vendor')stored.driverEmploymentType='VENDOR';
  if(change==='inactive'){const master=await f.tx.driver.findUnique({where:{id:'driver'}});master.isActive=false;f.tx.driver.findUnique=async()=>master;}
  const issue=()=>scope==='bill'?dispatch.printBill(f.tx,user,'a',saved.id,{version:2,paperColor:'PINK'}):dispatch.printJourney(f.tx,user,'j',saved.id,{version:2,paperColor:'PINK'});
  if(change!=='inactive')assert.throws(()=>ops.ready(stored),e=>e.status===422);
  const before=structuredClone(f.parent);await assert.rejects(issue(),e=>e.status===422);assert.deepEqual(f.parent,before);
 }
});
test('new dispatch snapshots preserve every selected container even without a child plus tariff area',async()=>{
 const dispatch=require('../src/services/driverDispatch');for(const scope of ['journey','bill']){
  const f=fixture();f.a.containers.push({number:'SECOND',size:'40',seal:'S2'});
  const saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),containerNumbers:['C1','SECOND'],tariffArea:'CITY',truckingType:'INTERNAL'}});
  const issued=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);
  assert.deepEqual(issued.containers,saved.containers);assert.deepEqual(issued.containerNumbers,['C1','SECOND']);assert.equal(issued.tariffArea,'CITY');assert.equal(issued.tripCount,1);
  f.parent.archivedAt='2026-02-01';f.parent.data.driverOperations.works.find(w=>w.id===saved.id).driverId=null;f.tx.driver.findUnique=async()=>assert.fail('exact immutable reprint must not resolve current master');
  const replay=await dispatch.getJourney(f.tx,'j',saved.id,issued.id);assert.deepEqual(dispatch.pdf(replay),dispatch.pdf(issued));
 }
});
test('rate type edits reset historical units trips and reprice through both save reload scopes while omitted type is unchanged',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations');
 for(const scope of ['journey','bill']){
  const f=fixture();Object.assign(f.parent.data.driverOperations.works[0],{rateType:'TONASE',wageUnit:'SAK',tripCount:4,recordingPolicy:'POST_DELIVERY'});f.tariffs=[rate({rateType:'TONASE',unit:'SAK',unitPrice:'10'}),rate({category:'OTHER',cargoType:'RB',unit:'RIT',unitPrice:'20'})];
  const save=(id,version,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version,work}):ops.saveWork(f.tx,user,'j',id,{version,work});
  let saved=await save('work-a',1,{...input(f),rateType:'TONASE',actualWeightKg:'1250',tariffRegion:'Semangga'});assert.equal(saved.wageUnit,'SAK');assert.equal(saved.tripCount,4);
  const edit={...f.parent.data.driverOperations.works.find(w=>w.id===saved.id),notes:'unrelated'};delete edit.rateType;
  saved=await save(saved.id,2,edit);assert.equal(saved.rateType,'TONASE');assert.equal(saved.wageUnit,'SAK');assert.equal(saved.tripCount,4);
  const changed={...f.parent.data.driverOperations.works.find(w=>w.id===saved.id),rateType:'RB',wageUnit:'SAK',tripCount:4};
  const preview=await (scope==='bill'?wages.previewBill(f.tx,user,'a',{version:3,work:changed}):wages.previewJourney(f.tx,user,'j',{version:3,work:changed}));assert.equal(preview.wageSnapshot.amount,'20.00');
  saved=await save(saved.id,3,changed);const reloaded=(await scoped.list(f.tx,'a')).works.find(w=>w.id===saved.id);assert.equal(reloaded.wageUnit,'RIT');assert.equal(reloaded.tripCount,1);assert.deepEqual(saved.wageSnapshot,reloaded.wageSnapshot);
 }
});
test('historical missing trucking basis freezes unchanged edits but adding or changing explicit type reprices even with equal ownership',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture(),work={...historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),vehicleOwnershipType:'OWN'};
 f.tariffs=[rate({ownershipType:'OWN',unitPrice:'100'})];const old=await wages.snapshot(f.tx,work);assert.equal(Object.hasOwn(old.pricingBasis,'truckingType'),false);
 f.tx.jptTariff.findMany=async()=>assert.fail('unchanged historical basis must freeze');assert.deepEqual(await wages.snapshot(f.tx,{...work,notes:'admin'},{...work,wageSnapshot:old}),old);
 f.tx.jptTariff.findMany=async()=>[rate({ownershipType:'OWN',unitPrice:'200'}),rate({ownershipType:'VENDOR',unitPrice:'300'})];
 const internal=await wages.snapshot(f.tx,{...work,truckingType:'INTERNAL'},{...work,wageSnapshot:old});assert.equal(internal.amount,'200.00');assert.equal(internal.pricingBasis.truckingType,'INTERNAL');
 const external=await wages.snapshot(f.tx,{...work,truckingType:'EXTERNAL'},{...work,truckingType:'INTERNAL',wageSnapshot:internal});assert.equal(external.amount,'300.00');assert.equal(external.pricingBasis.ownershipType,'VENDOR');assert.equal(work.vehicleOwnershipType,'OWN');
});
function rate(overrides={}){return {id:'wage-semangga',version:3,code:'WAGE',category:'DRIVER_BON',enabled:true,confirmationRequired:false,rateType:'RB',unit:'RIT',size:'20',routeOrigin:null,routeDestination:'Semangga',vehicleNumber:null,unitPrice:'150000',...overrides};}
// Unless a test explicitly creates with workId=null, these fixtures edit persisted unmarked historical wage/COST work.
function historicalWork(input,row){const work=ops.normalizeWork(input,row);delete work.economicPurpose;return work;}
function fixture(){const f=setup();f.parent.data.driverOperations.works[0].recordingPolicy='POST_DELIVERY';f.parent.data.driverOperations.recaps=[];f.tariffs=[rate(),rate({id:'generic',routeDestination:null,unitPrice:'1'}),rate({id:'town',routeDestination:'Dalam Kota',unitPrice:'90000'})];f.queries=[];f.logs=[];f.charges=[];f.tx.jobCharge={findUnique:async({where})=>f.charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,findMany:async()=>f.charges,create:async({data})=>{const row={id:'cost-'+(f.charges.length+1),...data};f.charges.push(row);return row;},update:async({where,data})=>Object.assign(f.charges.find(c=>c.id===where.id),data)};f.tx.activityLog.create=async({data})=>{f.logs.push(data);return data;};f.tx.jptTariff={findMany:async query=>{f.queries.push(query);return f.tariffs;}};return f;}
test('explicit Semangga region prices one work once regardless of mixed owners or town children',async()=>{
 const f=fixture(),work={...input(f),tariffRegion:' Semangga ',cargoCategory:'MIXED'};work.deliveries.push({...structuredClone(work.deliveries[0]),id:'second',destination:'Dalam Kota',recipient:'Owner Two',items:[{owner:'Owner Two',collyCount:3,collyType:'BOX',goodsType:'Oil'}]});
 const saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});assert.equal(saved.tariffRegion,'Semangga');assert.equal(saved.cargoCategory,'MIXED');assert.equal(saved.actualWeightKg,null);assert.equal(saved.wageSnapshot.pricingStatus,'PRICED');assert.equal(saved.wageSnapshot.amount,'150000.00');assert.equal(saved.wageSnapshot.quantity,'1');assert.equal(saved.wageSnapshot.tariffId,'wage-semangga');assert.equal(saved.wageSnapshot.unit,'RIT');assert.equal(saved.status,'DRAFT');assert(f.queries.some(q=>q.where.category==='DRIVER_BON'));
});
test('preview is read-only and bill-scoped saves return authoritative RBS and TONASE wages',async()=>{
 const wages=require('../src/services/bonratePricing'),scoped=require('../src/services/billDriverOperations');
 for(const rateType of ['RBS','TONASE']){const f=fixture();f.tariffs=[rate({rateType,unit:rateType==='TONASE'?'TON':'RIT',unitPrice:'120000'})];const work={...input(f),rateType,tariffRegion:'Semangga',actualWeightKg:rateType==='TONASE'?'1250.5':null,cargoCategory:'NON_MIXED',wageSnapshot:{amount:'99999999',pricingStatus:'PRICED'}};const before=structuredClone(f.parent),writes=f.writes.length,logs=f.logs.length;
 const preview=await wages.previewJourney(f.tx,user,'j',{version:1,work});assert.equal(preview.wageSnapshot.amount,rateType==='TONASE'?'150060.00':'120000.00');assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);assert.equal(f.logs.length,logs);
 assert.deepEqual((await wages.previewBill(f.tx,user,'a',{version:1,work})).wageSnapshot.pricingBasis,preview.wageSnapshot.pricingBasis);
 const saved=await scoped.saveWork(f.tx,user,'a','work-a',{version:1,work});assert.equal(saved.wageSnapshot.amount,preview.wageSnapshot.amount);assert.equal(saved.tariffRegion,'Semangga');assert.equal(saved.cargoCategory,'NON_MIXED');assert.equal(saved.actualWeightKg,work.actualWeightKg);
 const reloaded=(await scoped.list(f.tx,'a')).works.find(w=>w.id===saved.id);assert.deepEqual(reloaded.wageSnapshot,saved.wageSnapshot);
 const current=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);f.tariffs[0].unitPrice='900000';const history=await wages.previewBill(f.tx,user,'a',{version:2,work:{...current,notes:'admin edit',cargoCategory:'MIXED'}});assert.deepEqual(history.wageSnapshot,current.wageSnapshot);
 await assert.rejects(wages.previewBill(f.tx,user,'b',{version:2,work:{...current,id:saved.id}}),e=>e.status===404);await assert.rejects(wages.previewJourney(f.tx,user,'j',{version:1,work}),e=>e.status===409);assert.equal(f.parent.version,2);
 }
});
test('historical company-revenue preview HTTP endpoints enforce auth, version and ownership without writes',async()=>{
 const express=require('express'),jwt=require('jsonwebtoken'),prisma=require('../src/prisma'),f=fixture(),original={};for(const k of Object.keys(f.tx).concat(['user','$transaction']))original[k]=prisma[k];const oldSecret=process.env.JWT_SECRET;process.env.JWT_SECRET='driver-work-wage-fixture';let server;f.tariffs=f.tariffs.map(r=>({...r,category:'OTHER',cargoType:r.rateType}));
 try{f.parent.data.driverOperations.works[0].economicPurpose='COMPANY_REVENUE';Object.assign(prisma,f.tx);prisma.user={findUnique:async()=>({...user,isActive:true})};prisma.$transaction=async fn=>fn(f.tx);const app=express();app.use(express.json());app.use('/api/journeys',require('../src/routes/journeys'));app.use('/api/bl-register',require('../src/routes/blRegister'));app.use(require('../src/middleware/errorHandler').errorHandler);server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const headers={'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({id:user.id},process.env.JWT_SECRET)},work={...input(f),tariffRegion:'Semangga'},before=structuredClone(f.parent);
 for(const path of ['journeys/j','bl-register/a']){const url=`http://127.0.0.1:${server.address().port}/api/${path}/driver-operations/wages/preview`,body=JSON.stringify({version:1,work});assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body})).status,401);const response=await fetch(url,{method:'POST',headers,body});assert.equal(response.status,200);const preview=await response.json();assert.equal(preview.economicPurpose,'COMPANY_REVENUE');assert.equal(preview.revenueSnapshot.amount,'150000.00');assert.equal(preview.revenueSnapshot.tariffId,'wage-semangga');assert.equal(preview.revenueSnapshot.pricingSource,'SHIPPING_ROUTE');assert.equal((await fetch(url,{method:'POST',headers,body:JSON.stringify({version:2,work})})).status,409);}
 assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }finally{if(server)await new Promise(r=>server.close(r));Object.assign(prisma,original);if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;}
});
test('unknown wage never guesses generic, service, expired, ambiguous or package weights',async()=>{
 const wages=require('../src/services/bonratePricing');
 for(const mode of ['region','exact','category','expired','size','origin','vehicle','ambiguous','price','weight']){const f=fixture(),work={...input(f),tariffRegion:'Semangga'};f.tariffs=[rate()];let reason='NO_MATCHING_TARIFF';if(mode==='region'){work.tariffRegion=null;reason='MISSING_REGION';}if(mode==='exact')f.tariffs=[rate({routeDestination:null})];if(mode==='category')f.tariffs=[rate({category:'SERVICE'})];if(mode==='expired')f.tariffs=[rate({effectiveTo:'2025-12-31'})];if(mode==='size')f.tariffs=[rate({size:'40'})];if(mode==='origin')f.tariffs=[rate({routeOrigin:'Elsewhere'})];if(mode==='vehicle')f.tariffs=[rate({vehicleNumber:'OTHER'})];if(mode==='ambiguous'){f.tariffs.push(rate({id:'duplicate'}));reason='AMBIGUOUS_TARIFF';}if(mode==='price'){f.tariffs[0].unitPrice=null;reason='MISSING_PRICE';}if(mode==='weight'){work.rateType='TONASE';f.tariffs=[rate({rateType:'TONASE',unit:'TON'})];reason='MISSING_ACTUAL_WEIGHT';}
 const snapshot=(await wages.previewJourney(f.tx,user,'j',{version:1,work})).wageSnapshot;assert.equal(snapshot.pricingStatus,'UNPRICED',mode);assert.equal(snapshot.pricingReason,reason,mode);assert.equal(snapshot.amount,null);assert.equal(snapshot.unitPrice,null);const saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});assert.equal(saved.wageSnapshot.amount,null);assert.equal(saved.cargoCategory,null);assert.equal(saved.actualWeightKg,null);
 }
});
test('same basis locks server snapshot while explicit weight, territory and type changes reprice',async()=>{
 const f=fixture(),work={...input(f),tariffRegion:'Semangga',actualWeightKg:'1000',cargoCategory:'MIXED'};const first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});f.tariffs[0].unitPrice='200000';let stored=f.parent.data.driverOperations.works.find(w=>w.id===first.id);
 const edited=await ops.saveWork(f.tx,user,'j',first.id,{version:2,work:{...stored,notes:'admin',cargoCategory:'NON_MIXED',wageSnapshot:{...stored.wageSnapshot,amount:'1'},deliveries:stored.deliveries.map(d=>({...d,recipient:'Other owner',items:d.items.map(i=>({...i,owner:'Other owner'}))}))}});assert.deepEqual(edited.wageSnapshot,first.wageSnapshot);
 const weight=await ops.saveWork(f.tx,user,'j',first.id,{version:3,work:{...edited,actualWeightKg:'2000'}});assert.equal(weight.wageSnapshot.amount,'150000.00','weight is not a pricing basis for rit-based RB');
 const region=await ops.saveWork(f.tx,user,'j',first.id,{version:4,work:{...weight,tariffRegion:'Dalam Kota'}});assert.equal(region.wageSnapshot.amount,'90000.00');
 const type=await ops.saveWork(f.tx,user,'j',first.id,{version:5,work:{...region,rateType:'RK'}});assert.equal(type.wageSnapshot.pricingStatus,'UNPRICED');assert.equal(type.wageSnapshot.amount,null);
});
test('RBS and TONASE publication freezes wage fields and PDF labels without financial promotion',async()=>{
 const dispatch=require('../src/services/driverDispatch');
 for(const scope of ['bill','journey'])for(const rateType of ['RBS','TONASE']){const f=fixture();f.tariffs=[rate({rateType,unit:rateType==='TONASE'?'TON':'RIT'})];const work={...input(f),rateType,tariffRegion:'Semangga',cargoCategory:'MIXED',actualWeightKg:rateType==='TONASE'?'2500':null},saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});const forbidden=async()=>assert.fail('publication never creates wages or charges');f.tx.jobCharge=new Proxy({},{get:()=>forbidden});f.tx.directorApproval=new Proxy({},{get:()=>forbidden});const issued=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a',saved.id);assert.equal(issued.cargoCategory,'MIXED');assert.equal(issued.tariffRegion,'Semangga');assert.equal(issued.actualWeightKg,work.actualWeightKg);assert.deepEqual(issued.wageSnapshot,saved.wageSnapshot);assert.equal(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).status,'DRAFT');const bytes=dispatch.pdf(issued);
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;let text='';for(let n=1;n<=pdf.numPages;n++)text+=(await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');await pdf.cleanup();for(const expected of ['SURAT JALAN MOBIL','PT. SBN',rateType])assert(text.includes(expected),expected);for(const retired of ['Kategori muatan','Jenis perhitungan upah','Semangga','150000.00'])assert(!text.includes(retired),'Print-only technical block stays absent: '+retired);
 f.tariffs=[];f.parent.archivedAt='2026-02-01';const replay=await dispatch.getJourney(f.tx,'j',saved.id,issued.id);assert.deepEqual(dispatch.pdf(replay),bytes);assert.deepEqual(replay.wageSnapshot,issued.wageSnapshot);
 }
});
test('retired payroll leaves historical RBS and TONASE snapshots and recap history intact without live pricing',async()=>{
 const scoped=require('../src/services/billDriverOperations');
 for(const rateType of ['RBS','TONASE']){
  const f=fixture();f.tariffs=[rate({rateType,unit:rateType==='TONASE'?'TON':'RIT'})];const saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),rateType,tariffRegion:'Semangga',actualWeightKg:rateType==='TONASE'?'1250':null}}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);
  stored.status='VERIFIED';stored.payrollId='historical-payroll';f.parent.data.driverOperations.recaps=[{id:stored.payrollId,status:'PAID',amount:saved.wageSnapshot.amount,workIds:[saved.id],lines:[{workId:saved.id,...structuredClone(saved.wageSnapshot)}]}];
  const historical=structuredClone(f.parent.data.driverOperations.recaps);f.tx.jptTariff.findMany=async()=>assert.fail('historical reads must not query current rates');
  for(const pricingStatus of ['PRICED','UNPRICED']){
   if(pricingStatus==='UNPRICED'){stored.wageSnapshot.pricingStatus=pricingStatus;stored.wageSnapshot.amount=null;}
   const before=structuredClone(f.parent),writes=f.writes.length,logs=f.logs.length,charges=f.charges.length;
   for(const service of [ops,scoped]){assert.equal(service.wageEstimate,undefined);const loaded=(await service.list(f.tx,service===ops?'j':'a')).works.find(w=>w.id===saved.id);assert.deepEqual(loaded.wageSnapshot,stored.wageSnapshot);assert.equal(loaded.wageSnapshot.pricingStatus,pricingStatus);}
   assert.deepEqual(ops.state(f.parent).recaps,historical);assert(ops.payrollDeleteBlockedReason(ops.state(f.parent),stored));assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);assert.equal(f.logs.length,logs);assert.equal(f.charges.length,charges);
  }
 }
});
test('preview retains lifecycle, payroll, issued and historical source guards without side effects',async()=>{
 const wages=require('../src/services/bonratePricing');for(const scope of ['bill','journey'])for(const change of ['stale','archived','deleted','payroll','issued','submitted','foreign-child','missing-id','size','reassign-dispatch']){const f=fixture(),saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),tariffRegion:'Semangga'}}),stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id),work=structuredClone(stored);let version=2;if(change==='stale')version=1;if(change==='archived')f.a.archivedAt='2026-02-01';if(change==='deleted')f.parent.deletedAt='2026-02-01';if(change==='payroll')stored.payrollId='payroll';if(change==='issued')stored.dispatches=[{documentType:'BONRATE'}];if(change==='submitted')stored.status='SUBMITTED';if(change==='foreign-child')work.deliveries[0].billId='b';if(change==='missing-id')work.id='missing';if(change==='size')f.a.containers[0].size='40';if(change==='reassign-dispatch'){stored.dispatches=[{documentType:'TRANSPORT_ORDER'}];work.billId='b';f.b.containers.push({number:'C1',size:'20'});work.deliveries[0].billId='b';work.deliveries[0].evidenceFileIds=['foreign'];}const before=structuredClone(f.parent),writes=f.writes.length,logs=f.logs.length;
 const result=scope==='bill'?wages.previewBill(f.tx,user,'a',{version,work}):wages.previewJourney(f.tx,user,'j',{version,work});if(['issued','submitted'].includes(change))assert.deepEqual((await result).wageSnapshot,stored.wageSnapshot);else await assert.rejects(result,e=>[404,409,422].includes(e.status),`${scope} ${change}`);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);assert.equal(f.logs.length,logs);}
});
test('unpriced draft re-evaluates newly configured rate including explicit zero without preview writes',async()=>{
 const f=fixture(),wages=require('../src/services/bonratePricing');f.tariffs=[];const saved=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),tariffRegion:'Semangga'}});assert.equal(saved.wageSnapshot.pricingStatus,'UNPRICED');f.tariffs=[rate({unitPrice:'0'})];const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id),before=structuredClone(f.parent),preview=await wages.previewJourney(f.tx,user,'j',{version:2,work:stored});assert.equal(preview.wageSnapshot.pricingStatus,'PRICED');assert.equal(preview.wageSnapshot.amount,'0.00');assert.deepEqual(f.parent,before);const edited=await ops.saveWork(f.tx,user,'j',saved.id,{version:2,work:stored});assert.equal(edited.wageSnapshot.amount,'0.00');f.tariffs[0].unitPrice='1000';assert.equal((await wages.previewJourney(f.tx,user,'j',{version:3,work:edited})).wageSnapshot.amount,'0.00');
});
test('preview resolves every selected source container before pricing and ignores forged sizes',async()=>{
 const wages=require('../src/services/bonratePricing');for(const scope of ['bill','journey']){
  const f=fixture();f.a.containers.push({number:'SECOND',size:'40',seal:'S2'});f.tariffs=[rate(),rate({id:'generic',size:null,unitPrice:'200'})];
  const work={...input(f),id:'work-a',containerNumbers:['C1','SECOND'],containers:[{number:'C1',size:'20'},{number:'SECOND',size:'20'}],tariffRegion:'Semangga'};
  delete work.containerNumber;
  const call=work=>scope==='bill'?wages.previewBill(f.tx,user,'a',{version:1,work}):wages.previewJourney(f.tx,user,'j',{version:1,work});
  const before=structuredClone(f.parent),s=(await call(work)).wageSnapshot;assert.equal(s.tariffId,'generic');assert.deepEqual(s.pricingBasis.containers,[{number:'C1',size:'20'},{number:'SECOND',size:'40'}]);
  const numbersOnly={...work};delete numbersOnly.containers;assert.deepEqual((await call(numbersOnly)).wageSnapshot.pricingBasis,s.pricingBasis);
  assert.deepEqual(f.parent,before);assert.equal(f.charges.length,0);
  await assert.rejects(call({...work,containerNumbers:['C1','C2']}),e=>[409,422].includes(e.status));
  if(scope==='journey')await assert.rejects(call({...work,billId:null}),e=>e.status===422);
  for(const containerNumbers of [[],['C1',' c1 '],false,['MISSING']])await assert.rejects(call({...work,containerNumbers}),e=>[409,422].includes(e.status));
  f.b.containers.push({number:'SECOND',size:'20',seal:'different'});await assert.rejects(call(work),e=>e.status===409);
 }
});
test('old frozen bases missing clean-bonrate fields preserve unrelated edits but never hide changed identity or trips',async()=>{
 const wages=require('../src/services/bonratePricing');
 for(const generation of ['scoped','unit-quantity','legacy']){
  const f=fixture(),work=historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),old=await wages.snapshot(f.tx,work);
  delete old.pricingBasis.containers;delete old.pricingBasis.tariffArea;
  if(generation!=='scoped')for(const field of ['routeId','ownershipType','carrierName'])delete old.pricingBasis[field];
  if(generation==='legacy')for(const field of ['unit','quantity'])delete old.pricingBasis[field];
  f.tx.jptTariff.findMany=async()=>assert.fail('unchanged frozen wages must not read current catalogs');
  assert.deepEqual(await wages.snapshot(f.tx,{...work,notes:'Unrelated',tripCount:1,containers:[{number:work.containerNumber,size:work.size}]},{...work,wageSnapshot:old}),old,generation);
  f.tx.jptTariff.findMany=async()=>[rate({unitPrice:'99'})];
  assert.equal((await wages.snapshot(f.tx,{...work,tripCount:2},{...work,wageSnapshot:old})).amount,'198.00');
  const changed=await wages.snapshot(f.tx,{...work,containerNumber:'OTHER',containers:[{number:'OTHER',size:'20'}]},{...work,wageSnapshot:old});assert.equal(changed.amount,'99.00');
 }
});
test('mixed container sizes only match generic tariffs and identities belong to the pricing basis',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture(),work={...historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),containerNumbers:['C1','C2'],containers:[{number:'C1',size:'20',seal:'S1'},{number:'C2',size:'40',seal:'S2'}]};
 f.tariffs=[rate()];let s=await wages.snapshot(f.tx,work);assert.equal(s.pricingStatus,'UNPRICED');assert.equal(s.amount,null);
 f.tariffs.push(rate({id:'generic-size',size:null,unitPrice:'200'}));s=await wages.snapshot(f.tx,work);assert.equal(s.tariffId,'generic-size');assert.equal(s.amount,'200.00');assert.deepEqual(s.pricingBasis.containers,[{number:'C1',size:'20'},{number:'C2',size:'40'}]);assert.equal(s.pricingBasis.size,'');
 f.tariffs[1].unitPrice='300';assert.deepEqual(await wages.snapshot(f.tx,{...work,containers:[...work.containers].reverse()},{...work,wageSnapshot:s}),s);
 const next={...work,containers:[{number:'C1',size:'20'},{number:'C3',size:'40'}],containerNumbers:['C1','C3']};assert.equal((await wages.snapshot(f.tx,next,{...work,wageSnapshot:s})).amount,'300.00');
});
test('explicit tariff area canonicalizes city and decouples region selection from child route scope',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture();
 assert.deepEqual(wages.fields({tariffArea:'CITY',tariffRegion:'ignored'}).tariffRegion,'Dalam kota');
 assert.equal(wages.fields({tariffArea:'OUTSIDE',tariffRegion:' Semangga '}).tariffArea,'OUTSIDE');
 assert.equal(wages.fields({}, {tariffArea:'CITY',tariffRegion:'Dalam kota'}).tariffArea,'CITY');
 for(const tariffArea of ['OTHER','city'])assert.throws(()=>wages.fields({tariffArea}),e=>e.status===422);
 assert.throws(()=>wages.fields({tariffArea:'OUTSIDE',tariffRegion:''}),e=>e.status===422);
 assert.throws(()=>wages.fields({tariffArea:'OUTSIDE',tariffRegion:'Dalam Kota'}),e=>e.status===422);
 const work={...historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),tariffArea:'OUTSIDE'};work.deliveries[0].routeId='child-route';
 f.tariffs=[rate({id:'child-specific',category:'OTHER',cargoType:'RB',routeId:'child-route',unitPrice:'999'}),rate({id:'explicit-region',category:'OTHER',cargoType:'RB',unitPrice:'123'})];
 const s=await wages.snapshot(f.tx,work);assert.equal(s.amount,'123.00');assert.equal(s.pricingBasis.routeId,null);assert.equal(s.pricingBasis.tariffArea,'OUTSIDE');
 work.routeId='parent-route';f.tariffs.push(rate({id:'parent',category:'OTHER',cargoType:'RB',routeId:'parent-route',unitPrice:'456'}));assert.equal((await wages.snapshot(f.tx,work)).amount,'456.00');
});
test('explicit outside region requires an active Shipping Routes wage but missing unit or price remains unknown',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture(),work={...historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),tariffArea:'OUTSIDE'};
 for(const patch of [{category:'DRIVER_BON'},{enabled:false},{confirmationRequired:true},{effectiveTo:'2025-01-01'},{cargoType:'SERVICE'},{routeDestination:'Other'}]){f.tariffs=[rate({category:'OTHER',cargoType:'RB',...patch})];await assert.rejects(wages.snapshot(f.tx,work),e=>e.status===422,JSON.stringify(patch));}
 f.tariffs=[rate({category:'OTHER',cargoType:'RB',unit:'TON',unitPrice:null})];let s=await wages.snapshot(f.tx,work);assert.equal(s.pricingStatus,'UNPRICED');assert.equal(s.pricingReason,'NO_MATCHING_TARIFF');assert.equal(s.amount,null);
 f.tariffs=[rate({category:'OTHER',cargoType:'RB',unitPrice:null})];s=await wages.snapshot(f.tx,work);assert.equal(s.pricingReason,'MISSING_PRICE');assert.equal(s.amount,null);
});
test('RIT quantity uses positive integer tripCount, independent of containers and child deliveries',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture();
 assert.equal(wages.fields({rateType:'RB'}).tripCount,1);
 assert.equal(wages.fields({rateType:'RB',tripCount:3}).tripCount,1);
 assert.equal(wages.fields({rateType:'RB'},{rateType:'RB',tripCount:2}).tripCount,2);
 for(const tripCount of [0,-1,1.5,'2',null,NaN,Infinity])assert.throws(()=>wages.fields({rateType:'RB',tripCount}),e=>e.status===422,String(tripCount));
 const work={...historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),tripCount:3,containers:[{number:'C1',size:'20'},{number:'C2',size:'20'}]};
 const s=await wages.snapshot(f.tx,work);assert.equal(s.quantity,'3');assert.equal(s.amount,'450000.00');
 const changed=await wages.snapshot(f.tx,{...work,tripCount:2},{...work,wageSnapshot:s});assert.equal(changed.quantity,'2');assert.equal(changed.amount,'300000.00');
});
test('new units derive from rate type while historical units and trips survive only unchanged rate type',()=>{
 const wages=require('../src/services/bonratePricing');
 assert.equal(wages.fields({rateType:'TONASE'}).wageUnit,'TON');
 assert.equal(wages.fields({rateType:'RB'}).wageUnit,'RIT');
 assert.throws(()=>wages.fields({rateType:'RK',wageUnit:' sak '}),e=>e.status===422);
 assert.throws(()=>wages.fields({wageUnit:'SAK'},{wageUnit:'RIT'}),e=>e.status===422);
 assert.equal(wages.fields({wageUnit:' sak '},{wageUnit:'SAK'}).wageUnit,'SAK');
 assert.equal(wages.fields({}, {wageUnit:'SAK'}).wageUnit,'SAK');
 assert.equal(wages.fields({wageUnit:'TON'},{wageUnit:'SAK'}).wageUnit,'SAK');
 assert.equal(wages.fields({rateType:'TONASE',wageUnit:'RIT',tripCount:8},{rateType:'RB',wageUnit:'RIT',tripCount:3}).wageUnit,'TON');
 assert.equal(wages.fields({rateType:'TONASE',tripCount:8},{rateType:'RB',wageUnit:'SAK',tripCount:3}).tripCount,1);
 assert.equal(wages.fields({rateType:'RB',wageUnit:'TON',tripCount:9}).wageUnit,'RIT');
 assert.equal(wages.fields({rateType:'RB',wageUnit:'TON',tripCount:9},{rateType:'RB',wageUnit:'SAK',tripCount:4}).tripCount,4);
 assert.throws(()=>wages.fields({rateType:'RB',wageUnit:'BOX'}),e=>e.status===422);
});
test('SAK wages sum 20 explicit sacks across owners once and freeze by quantity rather than owners',async()=>{
 const f=fixture(),wages=require('../src/services/bonratePricing');f.tariffs=[rate({unit:'SAK',unitPrice:'30000'})];
 const work={...input(f),tariffRegion:'Semangga',wageUnit:' sak ',cargoCategory:'MIXED'};
 work.deliveries[0].items=[{owner:'One',goodsType:'Rice',collyType:' sak ',collyCount:8},{owner:'One',goodsType:'Oil',collyType:'BOX',collyCount:999}];
 work.deliveries.push({...structuredClone(work.deliveries[0]),id:'two',recipient:'Two',items:[{owner:'Two',goodsType:'Rice',collyType:'sAk',collyCount:12},{owner:'Two',goodsType:'Rice',collyType:'SAKS',collyCount:500}]});
 Object.assign(f.parent.data.driverOperations.works[0],{wageUnit:'SAK',recordingPolicy:'POST_DELIVERY'});
 const first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});assert.equal(first.wageUnit,'SAK');assert.equal(first.wageSnapshot.unit,'SAK');assert.equal(first.wageSnapshot.quantity,'20');assert.equal(first.wageSnapshot.amount,'600000.00');assert.equal(first.wageSnapshot.pricingSource,'DRIVER_BON');assert.equal(first.wageSnapshot.pricingBasis.unit,'SAK');assert.equal(first.wageSnapshot.pricingBasis.quantity,'20');
 f.tariffs[0].unitPrice='40000';const stored=f.parent.data.driverOperations.works.find(w=>w.id===first.id),edit={...stored,deliveries:stored.deliveries.map(d=>({...d,recipient:'renamed',items:d.items.map(i=>({...i,owner:'renamed'}))}))};
 const preview=await wages.previewBill(f.tx,user,'a',{version:2,work:edit});assert.deepEqual(preview.wageSnapshot,first.wageSnapshot);
 const same=await ops.saveWork(f.tx,user,'j',first.id,{version:2,work:edit});assert.deepEqual(same.wageSnapshot,first.wageSnapshot);
 const changed=structuredClone(same);changed.deliveries[1].items[0].collyCount=13;const second=await ops.saveWork(f.tx,user,'j',first.id,{version:3,work:changed});assert.equal(second.wageSnapshot.quantity,'21');assert.equal(second.wageSnapshot.amount,'840000.00');
});
test('Shipping Routes OTHER exact cargo type wins over legacy wage and SERVICE prices',async()=>{
 const wages=require('../src/services/bonratePricing');
 for(const rateType of ['RB','RK','RBS','TONASE'])for(const wageUnit of ['RIT','SAK','TON']){
  const f=fixture();f.tariffs=[rate({id:'legacy',rateType,unit:wageUnit}),rate({id:'service',category:'SERVICE',cargoType:rateType,rateType:null,unit:wageUnit,unitPrice:'1'}),rate({id:'route',category:'OTHER',cargoType:rateType,rateType:null,unit:wageUnit,size:null,unitPrice:'30000'})];
  const work={...input(f),rateType,wageUnit,tariffRegion:'Semangga',actualWeightKg:'1250.5'};work.deliveries[0].items=[{owner:'One',goodsType:'Rice',collyType:'SAK',collyCount:20}];
  // Independent units are historical coverage; new work derives its unit.
  Object.assign(f.parent.data.driverOperations.works[0],{rateType,wageUnit,recordingPolicy:'POST_DELIVERY'});
  const snapshot=(await wages.previewJourney(f.tx,user,'j',{version:1,work})).wageSnapshot;
  assert.equal(snapshot.tariffId,'route',rateType+' '+wageUnit);assert.equal(snapshot.pricingSource,'SHIPPING_ROUTE');assert.equal(snapshot.quantity,wageUnit==='TON'?'1.2505':wageUnit==='SAK'?'20':'1');assert.equal(snapshot.amount,wageUnit==='TON'?'37515.00':wageUnit==='SAK'?'600000.00':'30000.00');assert.equal(f.charges.length,0);
 }
});
test('missing sack quantity and actual TON weight stay unknown without legacy fallback',async()=>{
 const wages=require('../src/services/bonratePricing');for(const wageUnit of ['SAK','TON']){const f=fixture();f.tariffs=[rate(),rate({category:'OTHER',cargoType:'RB',rateType:null,unit:wageUnit})];const work={...input(f),tariffRegion:'Semangga',wageUnit};f.parent.data.driverOperations.works[0].wageUnit=wageUnit;work.deliveries[0].items=[{owner:'One',goodsType:'Rice',collyType:'BOX',collyCount:20,weightKg:'50000'}];const s=(await wages.previewJourney(f.tx,user,'j',{version:1,work})).wageSnapshot;assert.equal(s.pricingReason,wageUnit==='SAK'?'MISSING_SACK_QUANTITY':'MISSING_ACTUAL_WEIGHT');assert.equal(s.amount,null);assert.equal(f.queries.length,0);}
});
test('legacy PRICED snapshots with old basis remain byte-for-byte frozen until the effective unit or basis changes',async()=>{
 const wages=require('../src/services/bonratePricing');for(const rateType of ['RB','TONASE']){const f=fixture(),work=historicalWork({...input(f),rateType,tariffRegion:'Semangga',actualWeightKg:'1250.5'},f.parent);const {unit,quantity,routeId,ownershipType,carrierName,...oldBasis}=wages.basis(work),old={pricingStatus:'PRICED',amount:'321.00',unit:rateType==='TONASE'?'TON':'RIT',quantity:rateType==='TONASE'?'1.2505':'1',pricingBasis:oldBasis,pricedAt:'old-time'};f.tx.jptTariff.findMany=async()=>assert.fail('unchanged old snapshot cannot query tariffs');assert.deepEqual(await wages.snapshot(f.tx,work,{...work,wageSnapshot:old}),old);f.tx.jptTariff.findMany=async()=>[];assert.equal((await wages.snapshot(f.tx,{...work,wageUnit:'SAK'},{...work,wageSnapshot:old})).pricingStatus,'UNPRICED');}
});
test('catalog OTHER retains SAK service pricing while every legacy wage rate and unit rejects creation with 410',async()=>{
 const tariffs=require('../src/services/jptTariffs'),rows=[],logs=[],tx={jptTariff:{findMany:async()=>rows,create:async({data})=>{const row={id:'tariff-'+rows.length,version:1,...data};rows.push(row);return row;}},activityLog:{create:async({data})=>{logs.push(data);return data;}}};
 const body={code:'SACK',description:'Service revenue',category:'OTHER',cargoType:'RB',rateType:null,routeDestination:'Semangga',unit:'SAK',unitPrice:'30000',currency:'IDR',vatIncluded:false,enabled:true,confirmationRequired:false};
 const service=await tariffs.save(tx,user,null,body);assert.equal(service.unit,'SAK');assert.equal(service.category,'OTHER');assert.equal(service.unitPrice.toFixed(2),'30000.00');assert.equal(service.vatIncluded,false);assert.equal(service.vatRate,null);
 const before=JSON.stringify(rows),logsBefore=JSON.stringify(logs);
 for(const rateType of ['RB','RK','RBS','TONASE'])for(const unit of ['RIT','SAK','TON'])await assert.rejects(tariffs.save(tx,user,null,{...body,category:'DRIVER_BON',rateType,unit,effectiveFrom:'2026-01-01'}),e=>e.status===410);
 await assert.rejects(tariffs.save(tx,user,null,{...body,category:'OPERATING_COST',operatingCostTypeId:'cost'}),e=>e.status===422);
 assert.equal(JSON.stringify(rows),before);assert.equal(JSON.stringify(logs),logsBefore);
});
test('Shipping Route source ambiguity never falls back and eligibility excludes every wrong scope',async()=>{
 const wages=require('../src/services/bonratePricing'),route=rate({id:'route',category:'OTHER',cargoType:'RB',rateType:null,unitPrice:'30000'});
 for(const [label,change] of Object.entries({disabled:{enabled:false},unconfirmed:{confirmationRequired:true},service:{category:'SERVICE'},cargo:{cargoType:'rb'},unknown:{cargoType:'RB cargo'},region:{routeDestination:'Other'},unit:{unit:'SAK'},size:{size:'40'},origin:{routeOrigin:'Other'},vehicle:{vehicleNumber:'Other'},expired:{effectiveTo:'2025-12-31'},future:{effectiveFrom:'2027-01-01'},route:{routeId:'other-route'},ownership:{ownershipType:'VENDOR'},carrier:{carrierName:'Other'}})){
  const f=fixture();f.tariffs=[{...route,...change}];const s=(await wages.previewJourney(f.tx,user,'j',{version:1,work:{...input(f),tariffRegion:'Semangga'}})).wageSnapshot;assert.equal(s.pricingReason,'NO_MATCHING_TARIFF',label);
 }
 const f=fixture();f.tariffs=[route,{...route,id:'duplicate'},rate()];let s=(await wages.previewJourney(f.tx,user,'j',{version:1,work:{...input(f),tariffRegion:'Semangga'}})).wageSnapshot;assert.equal(s.pricingReason,'AMBIGUOUS_TARIFF');assert.equal(s.amount,null);assert(!f.queries.some(q=>q.where.category==='DRIVER_BON'));
 f.tariffs=[{...route,unitPrice:null},rate()];s=(await wages.previewJourney(f.tx,user,'j',{version:1,work:{...input(f),tariffRegion:'Semangga'}})).wageSnapshot;assert.equal(s.pricingReason,'MISSING_PRICE');
});
test('legacy DRIVER_BON catalog edits reclassification and deletion reject with 410 without rewriting history',async()=>{
 const tariffs=require('../src/services/jptTariffs'),current=rate({id:'edit',rateType:'RB',unit:'RIT',description:'Old',effectiveFrom:'2026-01-01',vatIncluded:true,vatRate:'11'}),before=structuredClone(current);
 const forbidden=async()=>assert.fail('retired wage catalog mutations must not write, audit or check overlaps');
 const tx={jptTariff:{findUnique:async()=>current,findMany:forbidden,create:forbidden,updateMany:forbidden,deleteMany:forbidden},activityLog:{create:forbidden}};
 for(const category of ['DRIVER_BON','OTHER','OPERATING_COST']){
  await assert.rejects(tariffs.save(tx,user,current.id,{version:3,description:'New',category,rateType:'RK',unitPrice:'30000'}),e=>e.status===410);
  await assert.rejects(tariffs.saveCostEntry(tx,user,'rate',current.id,{version:3,name:'New',category,rateType:'RK',unitPrice:'30000'}),e=>e.status===410);
 }
 await assert.rejects(tariffs.createOperatingEntry(tx,user,{name:'New',category:'DRIVER_BON',rateType:'RB',unit:'SAK',unitPrice:'30000'}),e=>e.status===410);
 await assert.rejects(tariffs.deleteCostEntry(tx,user,'rate',current.id,{version:3}),e=>e.status===410);
 assert.deepEqual(current,before);
});
module.exports={rate,fixture};
test('effective route changes reprice saved wages and replace automatic costs despite identical route text',async()=>{
 for(const scope of ['work','child'])for(const generation of ['modern','legacy','unit-quantity']){
  const f=fixture();f.tx.route={findUnique:async({where})=>({id:where.id,name:where.id,isActive:true,originCity:'Port',destCity:'Semangga'})};
  f.tariffs=['route-a','route-b'].map((routeId,i)=>rate({id:routeId,category:'OTHER',cargoType:'RB',rateType:null,routeId,unitPrice:i?'200':'100'}));
  const work={...input(f),tariffRegion:'Semangga'};if(scope==='work')work.routeId='route-a';else work.deliveries[0].routeId='route-a';
  const first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});assert.equal(first.wageSnapshot.amount,'100.00');
  assert.equal(f.charges.find(c=>c.tariffKey==='OPS_WORK:'+first.id).actualAmount.toFixed(2),'100.00');
  if(generation!=='modern'){const stored=f.parent.data.driverOperations.works.find(w=>w.id===first.id);for(const field of ['routeId','ownershipType','carrierName',...(generation==='legacy'?['unit','quantity']:[])])delete stored.wageSnapshot.pricingBasis[field];}
  const edit=structuredClone(first);if(scope==='work')edit.routeId='route-b';else edit.deliveries[0].routeId='route-b';
  const second=await ops.saveWork(f.tx,user,'j',first.id,{version:2,work:edit});
  assert.equal(second.origin,first.origin);assert.equal(second.destination,first.destination);assert.equal(second.wageSnapshot.amount,'200.00',scope);assert.equal(second.wageSnapshot.tariffId,'route-b');assert.equal(second.wageSnapshot.pricingBasis.routeId,'route-b');
  const current=f.charges.filter(c=>c.tariffKey==='OPS_WORK:'+first.id);assert.equal(current.length,1);assert.equal(current[0].actualAmount.toFixed(2),'200.00');assert.equal(current[0].kind,'COST');
  const reloaded=(await ops.list(f.tx,'j')).works.find(w=>w.id===first.id);assert.deepEqual(reloaded.wageSnapshot,second.wageSnapshot);
 }
});
test('normalized vehicle ownership matches scoped tariffs and changes reprice save and automatic cost',async()=>{
 const f=fixture();f.tariffs=['OWN','VENDOR'].map((ownershipType,i)=>rate({id:ownershipType,category:'OTHER',cargoType:'RB',rateType:null,ownershipType,unitPrice:i?'200':'100'}));
 const first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),tariffRegion:'Semangga'}});
 assert.equal(first.vehicleOwnershipType,'OWN');assert.equal(first.wageSnapshot.pricingStatus,'PRICED');assert.equal(first.wageSnapshot.amount,'100.00');assert.equal(first.wageSnapshot.pricingBasis.ownershipType,'OWN');
 f.tx.vehicle.findUnique=async()=>({id:'vendor-vehicle',registrationNo:first.vehicleNumber,isActive:true,ownershipType:'VENDOR',companyId:'vendor',company:{id:'vendor',name:'Vendor',isInternal:false,isActive:true}});
 const second=await ops.saveWork(f.tx,user,'j',first.id,{version:2,work:{...first,vehicleId:'vendor-vehicle',vehicleCompanyId:null}});
 assert.equal(second.vehicleNumber,first.vehicleNumber);assert.equal(second.wageSnapshot.amount,'200.00');assert.equal(second.wageSnapshot.tariffId,'VENDOR');assert.equal(second.wageSnapshot.pricingBasis.ownershipType,'VENDOR');assert.equal(f.charges.find(c=>c.tariffKey==='OPS_WORK:'+first.id).actualAmount.toFixed(2),'200.00');
});
test('carrier scope survives real preview save reload and changes replace the automatic cost',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture();
 f.tariffs=['Carrier A','Carrier B'].map((carrierName,i)=>rate({id:carrierName,carrierName,unitPrice:i?'200':'100'}));
 const work={...input(f),tariffRegion:'Semangga',carrierName:'Carrier A'};
 assert.equal((await wages.previewJourney(f.tx,user,'j',{version:1,work})).wageSnapshot.amount,'100.00');
 const first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work});assert.equal(first.carrierName,'Carrier A');assert.equal(first.wageSnapshot.amount,'100.00');
 const loaded=(await require('../src/services/billDriverOperations').list(f.tx,'a')).works.find(w=>w.id===first.id);assert.equal(loaded.carrierName,'Carrier A');
 const second=await ops.saveWork(f.tx,user,'j',first.id,{version:2,work:{...first,carrierName:'Carrier B'}});assert.equal(second.wageSnapshot.amount,'200.00');assert.equal(f.charges.find(c=>c.tariffKey==='OPS_WORK:'+first.id).actualAmount.toFixed(2),'200.00');
 const {carrierName,...omitted}=second;const third=await ops.saveWork(f.tx,user,'j',first.id,{version:3,work:omitted});assert.equal(third.carrierName,'Carrier B');assert.deepEqual(third.wageSnapshot,second.wageSnapshot);
});
test('carrier matching inputs are normalized in the basis and changed carriers reprice snapshots',async()=>{
 const wages=require('../src/services/bonratePricing'),f=fixture(),work=historicalWork({...input(f),tariffRegion:'Semangga'},f.parent);work.carrierName='Carrier A';
 f.tariffs=['Carrier A','Carrier B'].map((carrierName,i)=>rate({id:carrierName,carrierName,unitPrice:i?'200':'100'}));
 const first=await wages.snapshot(f.tx,work);assert.equal(first.amount,'100.00');
 f.tariffs[0].unitPrice='999';assert.deepEqual(await wages.snapshot(f.tx,{...work,carrierName:' CARRIER   A '},{...work,wageSnapshot:first}),first);
 const second=await wages.snapshot(f.tx,{...work,carrierName:'Carrier B'},{...work,wageSnapshot:first});assert.equal(second.amount,'200.00');assert.equal(second.pricingBasis.carrierName,'CARRIERB');
});
test('both historical basis generations freeze unchanged scope through unrelated saves without tariff reads',async()=>{
 const wages=require('../src/services/bonratePricing');for(const generation of ['legacy','unit-quantity']){
  const f=fixture(),first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),tariffRegion:'Semangga'}}),stored=f.parent.data.driverOperations.works.find(w=>w.id===first.id);
  for(const field of ['routeId','ownershipType','carrierName',...(generation==='legacy'?['unit','quantity']:[])])delete stored.wageSnapshot.pricingBasis[field];
  const historical=structuredClone(stored.wageSnapshot);f.tx.jptTariff.findMany=async()=>assert.fail('unchanged historical basis must not read tariffs');
  const saved=await ops.saveWork(f.tx,user,'j',stored.id,{version:2,work:{...stored,notes:'Unrelated edit',cargoCategory:'MIXED'}});
  assert.deepEqual(saved.wageSnapshot,historical,generation);assert.deepEqual((await ops.list(f.tx,'j')).works.find(w=>w.id===stored.id).wageSnapshot,historical);assert.equal(f.charges.find(c=>c.tariffKey==='OPS_WORK:'+stored.id).actualAmount.toFixed(2),historical.amount);
 }
});
test('historical omitted scope changes never qualify as unchanged legacy or unit-quantity basis',async()=>{
 const wages=require('../src/services/bonratePricing');for(const generation of ['legacy','unit-quantity'])for(const field of ['routeId','childRoute','vehicleOwnershipType','carrierName']){
  const f=fixture(),work={...historicalWork({...input(f),tariffRegion:'Semangga'},f.parent),vehicleOwnershipType:'OWN',carrierName:'Carrier A'};work.deliveries[0].routeId='route-a';
  if(field!=='childRoute')work.routeId='route-a';
  f.tariffs=[rate({id:'old',routeId:'route-a',ownershipType:'OWN',carrierName:'Carrier A',unitPrice:'100'})];
  const old=await wages.snapshot(f.tx,work);assert.equal(old.amount,'100.00');for(const name of ['routeId','ownershipType','carrierName',...(generation==='legacy'?['unit','quantity']:[])])delete old.pricingBasis[name];
  const next=structuredClone(work);if(field==='childRoute')next.deliveries[0].routeId='route-b';else next[field]=field==='routeId'?'route-b':field==='vehicleOwnershipType'?'VENDOR':'Carrier B';
  f.tariffs=[rate({id:'new',routeId:field==='routeId'||field==='childRoute'?'route-b':'route-a',ownershipType:next.vehicleOwnershipType,carrierName:next.carrierName,unitPrice:'200'})];
  const result=await wages.snapshot(f.tx,next,{...work,wageSnapshot:old});assert.equal(result.amount,'200.00',generation+' '+field);assert.equal(result.tariffId,'new');assert(Object.hasOwn(result.pricingBasis,'routeId'));
 }
});
test('actual total weight reprices TONASE only while retaining its decimal quantity',async()=>{
 const f=fixture();f.tariffs=[rate({rateType:'TONASE',unit:'TON',unitPrice:'120000'})];
 const first=await ops.saveWork(f.tx,user,'j','work-a',{version:1,work:{...input(f),rateType:'TONASE',tariffRegion:'Semangga',actualWeightKg:'1250.5'}});
 assert.equal(first.wageSnapshot.amount,'150060.00');
 const changed=await ops.saveWork(f.tx,user,'j',first.id,{version:2,work:{...first,actualWeightKg:'2500.5'}});
 assert.equal(changed.wageSnapshot.quantity,'2.5005');assert.equal(changed.wageSnapshot.amount,'300060.00');
});
