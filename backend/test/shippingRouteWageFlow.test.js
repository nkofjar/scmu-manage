const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,user}=require('./blOperationalCosts.test');
const operations=require('../src/services/driverOperations'),scoped=require('../src/services/billDriverOperations'),costs=require('../src/services/blOperationalCosts');

test('persisted historical revenue retains one RIT or explicit TON total through preview save reload in both scopes',async()=>{
 const wages=require('../src/services/bonratePricing');
 for(const scope of ['bill','journey'])for(const wageUnit of ['RIT','TON']){
  const f=fixture();f.bill.allocations=[];f.journey.number='J-FIXTURE';f.tx.seaBill.findUnique=async()=>f.bill;
  f.tx.company={findUnique:async()=>({id:'internal',name:'Synthetic company',isInternal:true,isActive:true})};f.tx.directorApproval={findMany:async()=>[]};
  const rateType=wageUnit==='TON'?'TONASE':'RB';Object.assign(f.work,{economicPurpose:'COMPANY_REVENUE',containerKey:'C1',rateType,wageUnit,tripCount:1});f.work.containerKey=require('../src/services/driverTariffs').key(f.work.containerNumber);
  f.rates.splice(0,f.rates.length,{id:'new-route',version:1,category:'OTHER',cargoType:rateType,unit:wageUnit,unitPrice:'120000',routeDestination:'Dalam kota',size:null,enabled:true,confirmationRequired:false});
  const work={...f.work,driverName:'Synthetic driver',vehicleNumber:'PA FIXTURE',rateType,wageUnit:wageUnit==='TON'?'RIT':'TON',tripCount:3,actualWeightKg:'1250.5',tariffArea:'CITY',tariffRegion:'ignored',deliveries:[1,2].map(i=>({...structuredClone(f.work.deliveries[0]),id:'delivery-'+i,destination:'Different child '+i,items:[{owner:'Owner '+i,collyType:'SAK',collyCount:999,goodsType:'Rice',packageWeightKg:50000}]}))};
  const expected=wageUnit==='RIT'?'120000.00':'150060.00',quantity=wageUnit==='RIT'?'1':'1.2505';
  const preview=await(scope==='bill'?wages.previewBill(f.tx,user,'bill',{version:1,work}):wages.previewJourney(f.tx,user,'journey',{version:1,work}));assert.equal(preview.wageSnapshot.amount,expected);assert.equal(f.charges.length,0);
  const saved=await(scope==='bill'?scoped.saveWork(f.tx,user,'bill',work.id,{version:1,work}):operations.saveWork(f.tx,user,'journey',work.id,{version:1,work}));assert.equal(saved.tripCount,1);assert.equal(saved.wageUnit,wageUnit);assert.equal(saved.tariffArea,'CITY');assert.equal(saved.tariffRegion,'Dalam kota');assert.equal(saved.actualWeightKg,'1250.5');assert.equal(saved.economicPurpose,'COMPANY_REVENUE');assert.equal(saved.wageSnapshot,undefined);assert.equal(saved.revenueSnapshot.quantity,quantity);assert.equal(saved.revenueSnapshot.amount,expected);assert.deepEqual(saved.revenueSnapshot.pricingBasis,preview.revenueSnapshot.pricingBasis);
  assert.equal(f.charges.length,1);assert.equal(f.charges[0].actualAmount.toFixed(2),expected);assert.equal(f.charges[0].kind,'REVENUE');
  const loaded=(await scoped.list(f.tx,'bill')).works.find(w=>w.id===saved.id);assert.equal(loaded.tripCount,1);assert.equal(loaded.tariffArea,'CITY');assert.deepEqual(loaded.revenueSnapshot,saved.revenueSnapshot);
  f.tx.jptTariff.findMany=async()=>assert.fail('saved snapshot must be authoritative after save');await costs.syncWork(f.tx,user,'journey',saved.id);assert.equal(f.charges.length,1);
  const dispatch=require('../src/services/driverDispatch'),issued=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.journey,'bill',saved.id);assert.equal(issued.revenueSnapshot.amount,expected);assert(dispatch.pdf(issued).length>0);assert.equal(f.charges.length,1);
 }
});

test('historical SAK shipping route wage save -> B/L cost -> journey recap -> immutable bonrate for both scopes',async()=>{
 for(const scope of ['bill','journey']){
  const f=fixture();f.bill.allocations=[];f.journey.number='J-FIXTURE';f.tx.seaBill.findUnique=async()=>f.bill;
  f.tx.company={findUnique:async()=>({id:'internal',name:'Synthetic company',isInternal:true,isActive:true})};
  f.tx.directorApproval={findMany:async()=>[]};
  f.rates.splice(0,f.rates.length,{id:'shipping-sak',version:7,code:'SYNTHETIC',description:'Semangga sacks',category:'OTHER',cargoType:'TONASE',rateType:null,unit:'SAK',unitPrice:'30000',routeDestination:'Semangga',enabled:true,confirmationRequired:false,effectiveFrom:null,effectiveTo:null});
  const work={...f.work,id:undefined,driverName:'Synthetic driver',vehicleNumber:'PA FIXTURE',rateType:'TONASE',wageUnit:'SAK',tariffRegion:'Semangga',cargoCategory:'MIXED',deliveries:[7,13].map((quantity,i)=>({...structuredClone(f.work.deliveries[0]),id:'delivery-'+i,recipient:'Recipient '+i,destination:i?'Semangga':'Dalam kota',items:[{owner:'Owner '+i,collyType:'SAK',collyCount:quantity,goodsType:'Synthetic rice'},{owner:'Owner '+i,collyType:'BOX',collyCount:99,goodsType:'Non sack'}]}))};
  f.work.wageUnit='SAK';f.work.rateType='TONASE';
  const saved=await (scope==='bill'?scoped.saveWork(f.tx,user,'bill',f.work.id,{version:1,work}):operations.saveWork(f.tx,user,'journey',f.work.id,{version:1,work}));
  assert.equal(saved.wageUnit,'SAK');assert.equal(saved.wageSnapshot.pricingSource,'SHIPPING_ROUTE');assert.equal(saved.wageSnapshot.quantity,'20');assert.equal(saved.wageSnapshot.amount,'600000.00');
  assert.equal(f.charges.length,1);assert.equal(f.charges[0].kind,'COST');assert.equal(f.charges[0].tariffKey,'OPS_WORK:'+saved.id);assert.equal(f.charges[0].actualAmount.toFixed(2),'600000.00');assert.deepEqual(f.charges[0].payments,[]);
  assert.equal(f.charges[0].status,'APPROVED');assert.equal(f.charges[0].tariffSnapshot.approvalPolicy,'NONE');
  assert.equal(operations.createWage,undefined);assert.equal(operations.wageEstimate,undefined);assert.equal(require('../src/services/journeys').createCost,undefined);
  assert.deepEqual(f.journey.data.driverOperations.recaps,[]);assert.equal(saved.payrollId,undefined);
  f.tx.jptTariff.findMany=async()=>assert.fail('readback and sync must use saved wages, never reprice');
  await costs.syncWork(f.tx,user,'journey',saved.id);assert.equal(f.charges.length,1);
  const read=await costs.readBill(f.tx,f.bill),line=read.costs.find(row=>row.workId===saved.id);
  assert.equal(read.totalCost,'600000.00');assert.equal(line.unit,'SAK');assert.equal(line.quantity,'20.0000');assert.equal(line.unitPrice,'30000.00');
  const projected=(await scoped.list(f.tx,'bill')).works.find(row=>row.id===saved.id);assert.equal(projected.wageUnit,'SAK');assert.deepEqual(projected.wageSnapshot,saved.wageSnapshot);
  const recap=await require('../src/services/journeys').costs(f.tx,'journey');assert.equal(recap.totalCost,'600000.00');assert.equal(recap.byBill.find(b=>b.billId==='bill').bonrateCost,'600000.00');
  const dispatch=require('../src/services/driverDispatch'),issued=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.journey,'bill',saved.id),bytes=dispatch.pdf(issued);
  assert.equal(issued.wageUnit,'SAK');assert.equal(issued.wageSnapshot.amount,'600000.00');
  assert.equal(f.charges.length,1);assert.equal(saved.status,'DRAFT');
  const repeated=await dispatch.getBill(f.tx,'bill',saved.id,issued.id);assert.deepEqual(dispatch.pdf(repeated),bytes);
 }
});
