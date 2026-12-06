const test=require('node:test'),assert=require('node:assert/strict');
const operations=require('../src/services/driverOperations'),journeys=require('../src/services/journeys');
const costs=require('../src/services/blOperationalCosts'),scoped=require('../src/services/billDriverOperations');
const user={id:'staff',role:'ADMIN'};
function fixture(){
 const bill={id:'bill',billNumber:'BL-1',jobId:'job',journeyId:'journey',version:1,files:[],registerData:{},containers:[{number:'C1',size:'20'}]};
 const work={id:'work',number:'BON-1',recordingPolicy:'POST_DELIVERY',status:'DRAFT',billId:'bill',containerKey:'C1',containerNumber:'C1',size:'20',rateType:'RB',receivedDate:'2026-02-01',wageSnapshot:{pricingStatus:'PRICED',unit:'RIT',quantity:'1',unitPrice:'125000.00',amount:'125000.00',tariffId:'saved-rate'},deliveries:[{id:'delivery',billId:'bill',containerNumber:'C1',recipient:'Owner',destination:'Destination',receivedDate:'2026-02-01',items:[{owner:'Owner',collyCount:2,collyType:'SAK',goodsType:'Rice'}]}]};
 const journey={id:'journey',number:'J1',version:1,bills:[bill],files:[],data:{driverOperations:{works:[work],budgets:[],recaps:[],quotaRequests:[]}}},charges=[],logs=[];
 const tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jptTariff:{findMany:async()=>assert.fail('saved snapshot must not query tariffs')},shippingJourney:{findUnique:async()=>journey,update:async({data})=>{if(data.data)journey.data=data.data;if(data.version)journey.version++;return journey;}},seaBill:{findUnique:async()=>bill,update:async()=>{bill.version++;return bill;}},jobCharge:{findMany:async()=>charges,findUnique:async({where})=>charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,create:async({data})=>{const c={id:'c'+charges.length,...data,payments:[]};charges.push(c);return c;},update:async({where,data})=>Object.assign(charges.find(c=>c.id===where.id),data),delete:async()=>assert.fail('linked financial history must never be deleted')},directorApproval:{findMany:async()=>[]},activityLog:{create:async x=>logs.push(x)}};
 return {bill,journey,charges,tx,work,logs};
}
const before=f=>JSON.stringify({journey:f.journey,bill:f.bill,charges:f.charges,logs:f.logs});
async function record(f){await costs.syncWork(f.tx,user,'journey','work');return f.journey.data.driverOperations.works[0];}
test('payroll creation estimates and payment mutations are absent including the internal journey cost bypass',()=>{
 for(const name of ['wageEstimate','createWage','voidWage','paymentRequest','recordWagePayment'])assert.equal(operations[name],undefined,name);
 assert.equal(journeys.createCost,undefined);
 for(const method of [operations.saveWork,costs.syncWork,scoped.deleteWork])assert.equal(typeof method,'function');
});
test('retired payroll routes fall through without storage access even for authenticated staff',()=>{
 const fs=require('node:fs'),path=require('node:path'),filename=path.resolve(__dirname,'../src/routes/journeys.js'),module={exports:{}};
 const blocked=new Proxy({},{get(){assert.fail('retired route touched storage');}});
 const localRequire=id=>id==='../middleware/auth'?{authenticate:(_req,_res,next)=>next(),authorize:()=>((_req,_res,next)=>next())}:id==='../prisma'?blocked:require(require.resolve(id,{paths:[path.dirname(filename)]}));
 new Function('require','module','exports',fs.readFileSync(filename,'utf8'))(localRequire,module,module.exports);
 const router=module.exports;
 for(const url of ['/journey/driver-operations/wages','/journey/driver-operations/wages/estimate','/journey/driver-operations/wages/recap/void','/journey/driver-operations/wages/recap/payment-request','/journey/driver-operations/wages/recap/payments','/journey/operational-costs']){
  let denied=false;router.handle({method:'POST',url,user},{},error=>{assert.ifError(error);denied=true;});assert.equal(denied,true,url);
 }
 const routes=router.stack.filter(l=>l.route);for(const endpoint of ['/:id/driver-operations/wages/preview','/:id/driver-operations/works'])assert(routes.some(l=>l.route.path===endpoint&&l.route.methods.post));
});
test('automatic sync deduplicates an exact active expense with absent metadata but rejects a missing linked root',async()=>{
 for(const mode of ['linked','missing','stale']){
  const f=fixture(),work=await record(f);if(mode==='missing')delete work.operationalCost;if(mode==='stale'){work.operationalCost={chargeId:'old-rejected'};const previous=before(f);await assert.rejects(costs.syncWork(f.tx,user,'journey','work'),e=>e.status===409);assert.equal(before(f),previous);continue;}
  const snapshot=JSON.stringify(f.charges[0].tariffSnapshot),version=f.journey.version,logs=f.logs.length;
  assert.equal((await costs.syncWork(f.tx,user,'journey','work')).changed,mode==='missing');assert.equal(f.charges.length,1);assert.equal(f.journey.version,version+(mode==='missing'?1:0));assert.equal(f.journey.data.driverOperations.works[0].operationalCost.chargeId,f.charges[0].id);assert.equal(f.logs.length,logs);assert.equal(JSON.stringify(f.charges[0].tariffSnapshot),snapshot);
 }
});
test('replacement sync retains rejected immutable expense history with just one active charge',async()=>{
 const f=fixture(),work=await record(f),old=f.charges[0],snapshot=JSON.stringify(old.tariffSnapshot);
 work.wageSnapshot.unitPrice='150000.00';work.wageSnapshot.amount='150000.00';await costs.syncWork(f.tx,user,'journey','work');await costs.syncWork(f.tx,user,'journey','work');
 assert.equal(f.charges.length,2);assert.equal(old.status,'REJECTED');assert.equal(old.tariffKey,null);assert.equal(JSON.stringify(old.tariffSnapshot),snapshot);assert.equal(old.actualAmount.toFixed(2),'125000.00');assert.equal(f.charges.filter(c=>c.tariffKey==='OPS_WORK:work').length,1);
});
test('delete protects paid and invoiced historical expenses after their exact tariff key is removed',async()=>{
 for(const status of ['APPROVED','PROPOSED','REJECTED','VOID'])for(const guard of ['payments','invoiceItem']){
  const f=fixture();await record(f);const charge=f.charges[0];charge.tariffKey=null;charge.status=status;charge[guard]=guard==='payments'?[{id:'historical-payment'}]:{id:'historical-invoice'};
  const previous=before(f);await assert.rejects(scoped.deleteWork(f.tx,user,'bill','work',{version:f.journey.version}),e=>e.status===409&&/pembayaran\/invoice/i.test(e.message));assert.equal(before(f),previous);
 }
});
test('sync cannot duplicate a linked paid or invoiced historical expense after its exact tariff key is removed',async t=>{
 for(const guard of ['payments','invoiceItem'])await t.test(guard,async()=>{
  const f=fixture();await record(f);const charge=f.charges[0];charge.tariffKey=null;charge[guard]=guard==='payments'?[{id:'historical-payment'}]:{id:'historical-invoice'};
  const previous=before(f);
  try{await costs.syncWork(f.tx,user,'journey','work');}catch(error){assert.equal(error.status,409);}
  assert.equal(f.charges.length,1,'linked historical expense must not be duplicated');assert.equal(before(f),previous);
 });
});
test('historical payroll IDs work references and even voided recaps still prevent source deletion',async()=>{
 for(const mode of ['payrollId','recap-workIds','recap-lines','voided-recap']){
  const f=fixture();if(mode==='payrollId')f.work.payrollId='old-payroll';else f.journey.data.driverOperations.recaps=[{id:'old-payroll',...(mode==='recap-lines'?{lines:[{workId:'work'}]}:{workIds:['work']}),...(mode==='voided-recap'?{voidedAt:'2026-01-03'}:{})}];
  const previous=before(f);await assert.rejects(scoped.deleteWork(f.tx,user,'bill','work',{version:1}),e=>e.status===409&&/rekap upah/i.test(e.message));assert.equal(before(f),previous);
  if(mode==='payrollId'){await assert.rejects(operations.saveWork(f.tx,user,'journey','work',{version:1,work:f.work}),e=>e.status===409&&/rekap upah/i.test(e.message));assert.equal(before(f),previous);}
 }
});
test('each selected work remains financially guarded without a mixed payroll recap writer',async()=>{
 const f=fixture();await record(f);f.journey.data.driverOperations.works.push({...structuredClone(f.journey.data.driverOperations.works[0]),id:'second',operationalCost:null});await costs.syncWork(f.tx,user,'journey','second');
 f.charges[0].payments=[{id:'paid'}];f.charges[1].invoiceItem={id:'invoiced'};
 for(const work of f.journey.data.driverOperations.works){work.rateType='RK';const previous=before(f);await assert.rejects(costs.syncWork(f.tx,user,'journey',work.id),e=>e.status===409);assert.equal(before(f),previous);}
 assert.equal(f.charges.length,2);assert.deepEqual(f.journey.data.driverOperations.recaps,[]);
});
