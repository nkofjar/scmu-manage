const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const costs=require('../src/services/blOperationalCosts'),pricing=require('../src/services/bonratePricing');
const user={id:'staff',role:'ADMIN'};
function fixture(revenue=true){
 const bill={id:'bill',jobId:'job',journeyId:'journey',version:1,billNumber:'BL1',registerData:{},files:[],allocations:[],containers:[{number:'C1',size:'20'}]};
 const work={id:'work',number:'BON1',recordingPolicy:'POST_DELIVERY',...(revenue?{economicPurpose:'COMPANY_REVENUE'}:{}),status:'DRAFT',billId:'bill',containerNumber:'C1',containerKey:'C1',containerNumbers:['C1'],containers:[{number:'C1',size:'20',seal:null}],size:'20',driverName:'Driver',vehicleNumber:'P123',rateType:'RB',receivedDate:'2026-01-02',tariffArea:'CITY',tariffRegion:'Dalam kota',wageUnit:'RIT',tripCount:1,items:[],deliveries:[{id:'child',billId:'bill',containerNumber:'C1',recipient:'Owner',destination:'Town',receivedDate:'2026-01-02',items:[{owner:'Owner',goodsType:'Rice',collyType:'BOX',collyCount:1}]}]};
 const journey={id:'journey',number:'J1',version:1,bills:[bill],files:[],data:{driverOperations:{works:[work],recaps:[],budgets:[],quotaRequests:[]}}},charges=[],writes=[];
 const tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jptTariff:{findMany:async()=>['RB','RK'].map((cargoType,i)=>({id:'rate-'+cargoType,version:1,category:'OTHER',cargoType,unit:'RIT',unitPrice:i?'200':'100',routeDestination:'Dalam kota',enabled:true,confirmationRequired:false}))},shippingJourney:{findUnique:async()=>journey,update:async({data})=>{writes.push('journey');if(data.data)journey.data=data.data;if(data.version)journey.version++;return journey;}},seaBill:{findUnique:async()=>bill,update:async()=>{writes.push('bill');bill.version++;return bill;}},jobCharge:{findUnique:async({where})=>charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,create:async({data})=>{writes.push('charge-create');const c={id:'c'+charges.length,...data,payments:[]};charges.push(c);return c;},update:async({where,data})=>{writes.push('charge-update');return Object.assign(charges.find(c=>c.id===where.id),data);}},activityLog:{create:async()=>writes.push('audit')}};
 return {bill,work,journey,tx,charges,writes,revenue};
}
const currentWork=f=>f.journey.data.driverOperations.works[0];
async function seed(f){f.work[f.revenue?'revenueSnapshot':'wageSnapshot']=await pricing.snapshot(f.tx,f.work);await costs.syncWork(f.tx,user,'journey','work');f.writes.length=0;return f.charges[0];}
function archive(work){const bytes=Buffer.from('%PDF-1.4\nimmutable historical Bonrate\n%%EOF');const dispatch={id:'archive',documentType:'BONRATE',workId:'work',journeyId:'journey',billId:'bill',billIds:['bill'],pdfBase64:bytes.toString('base64'),pdfSha256:createHash('sha256').update(bytes).digest('hex')};work.dispatches=[dispatch];work.bonrateIssued=true;return bytes;}
async function rejectWithoutWrites(f,action){const before=JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill});f.writes.length=0;await assert.rejects(action,e=>e.status===409||e.status===422);assert.deepEqual(f.writes,[]);assert.equal(JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill}),before);}
const save=(f,scope,work)=>scope==='bill'?require('../src/services/billDriverOperations').saveWork(f.tx,user,'bill','work',{version:f.journey.version,work}):require('../src/services/driverOperations').saveWork(f.tx,user,'journey','work',{version:f.journey.version,work});
const preview=(f,scope,body)=>pricing[scope==='bill'?'previewBill':'previewJourney'](f.tx,user,scope==='bill'?'bill':'journey',body);
test('payroll recap references block both save scopes and direct sync before any writes',async()=>{
 for(const shape of ['workIds','lines','empty-workIds-with-lines'])for(const action of ['journey','bill','sync']){
  const f=fixture(false);await seed(f);
  f.journey.data.driverOperations.recaps=[{id:'historical-payroll',voidedAt:'2026-01-03',...(shape==='workIds'?{workIds:['work']}:shape==='lines'?{lines:[{workId:'work'}]}:{workIds:[],lines:[{workId:'work'}]})}];
  await rejectWithoutWrites(f,()=>action==='sync'?costs.syncWork(f.tx,user,'journey','work'):save(f,action,{...currentWork(f),notes:'Must remain locked'}));
 }
});
test('metadata financial roots are resolved independently of current tariff keys for both economic purposes',async t=>{
 for(const revenue of [false,true])for(const mode of ['missing-linked','missing-linked-current','rejected-payment','rejected-invoice','void-payment','void-invoice','different-current-payment','different-current-invoice','different-current-active'])await t.test(`${revenue?'revenue':'legacy cost'} ${mode}`,async()=>{
  const f=fixture(revenue),old=await seed(f);old.tariffKey=null;
  if(mode==='missing-linked')f.charges.splice(0);
  else if(mode==='missing-linked-current'){old.tariffKey='OPS_WORK:work';currentWork(f)[revenue?'revenue':'operationalCost'].chargeId='missing';}
  else if(mode.startsWith('different-current')){f.charges.push({...old,id:'replacement',tariffKey:'OPS_WORK:work',payments:[]});if(mode.endsWith('active'))old.status='APPROVED';else{old.status='REJECTED';if(mode.endsWith('payment'))old.payments=[{id:'paid'}];else old.invoiceItem={id:'invoiced'};}}
  else{old.status=mode.startsWith('rejected')?'REJECTED':'VOID';if(mode.endsWith('payment'))old.payments=[{id:'paid'}];else old.invoiceItem={id:'invoiced'};}
  await rejectWithoutWrites(f,()=>costs.syncWork(f.tx,user,'journey','work'));
 });
});
test('equal fingerprint repairs durable financial metadata without replacing charges or duplicating staged writes',async()=>{
 for(const revenue of [false,true])for(const staged of [false,true]){
  const f=fixture(revenue),charge=await seed(f),field=revenue?'revenue':'operationalCost',expected=structuredClone(currentWork(f)[field]);
  delete currentWork(f)[field];f.writes.length=0;const version=f.journey.version;
  if(staged){await save(f,'journey',{...currentWork(f),notes:'Administrative edit'});assert.equal(f.writes.filter(w=>w==='journey').length,1);}
  else{const result=await costs.syncWork(f.tx,user,'journey','work');assert.equal(result.changed,true);assert.equal(f.writes.filter(w=>w==='journey').length,1);}
  assert.deepEqual(currentWork(f)[field],expected);assert.equal(f.journey.version,version+1);assert.equal(f.charges.length,1);assert.equal(f.charges[0],charge);assert(!f.writes.some(w=>['charge-update','charge-create','bill'].includes(w)));
  f.writes.length=0;assert.equal((await costs.syncWork(f.tx,user,'journey','work')).changed,false);assert.deepEqual(f.writes,[]);
 }
});
test('equal fingerprint never calls an absent actual amount priced or replaces its historical charge',async()=>{
 const f=fixture(false),charge=await seed(f);charge.actualAmount=null;f.writes.length=0;
 const result=await costs.syncWork(f.tx,user,'journey','work');
 assert.equal(result.changed,true);assert.equal(currentWork(f).operationalCost.pricingStatus,'UNPRICED');assert.equal(currentWork(f).operationalCost.pricingReason,'MISSING_ACTUAL_AMOUNT');assert.equal(currentWork(f).operationalCost.chargeId,charge.id);
 assert.equal(f.charges.length,1);assert.equal(charge.actualAmount,null);assert.deepEqual(f.writes,['journey']);
});
test('root ownership and snapshot semantics fail closed before equal-fingerprint reuse or replacement',async t=>{
 const changes={job:c=>c.jobId='foreign-job',bill:c=>c.tariffSnapshot.billId='foreign-bill',work:c=>c.tariffSnapshot.workId='foreign-work',journey:c=>c.tariffSnapshot.journeyId='foreign-journey',source:c=>c.tariffSnapshot.source='MANUAL',type:c=>c.tariffSnapshot.type='MANUAL_COST',payroll:c=>c.tariffSnapshot.driverPayrollSnapshot={workIds:['work']},driverBon:c=>c.tariffSnapshot.driverBonId='bon',key:c=>c.tariffKey='OPS_WORK:other'};
 for(const revenue of [false,true])for(const root of ['current','metadata'])for(const [name,change]of Object.entries(changes).filter(([name])=>root!=='current'||name!=='key'))await t.test(`${revenue?'revenue':'cost'} ${root} ${name}`,async()=>{
  const f=fixture(revenue),old=await seed(f);if(root==='current')delete currentWork(f)[revenue?'revenue':'operationalCost'];else old.tariffKey=null;
  change(old);
  await rejectWithoutWrites(f,()=>costs.syncWork(f.tx,user,'journey','work'));
 });
});
test('retired unlinked historical metadata remains compatible without hiding source lifecycle locks',async()=>{
 for(const revenue of [false,true])for(const status of ['REJECTED','VOID']){
  const f=fixture(revenue),old=await seed(f);old.status=status;old.tariffKey=null;const frozen=JSON.stringify(old.tariffSnapshot);
  await costs.syncWork(f.tx,user,'journey','work');assert.equal(f.charges.length,2);assert.equal(old.status,status);assert.equal(JSON.stringify(old.tariffSnapshot),frozen);assert.equal(currentWork(f)[revenue?'revenue':'operationalCost'].chargeId,f.charges[1].id);
 }
 for(const revenue of [false,true])for(const mode of ['archived-linked-bill','closed-job']){
  const f=fixture(revenue),old=await seed(f);old.status='REJECTED';old.tariffKey=null;
  if(mode==='archived-linked-bill')f.bill.archivedAt='2026-01-01';else f.tx.jobOrder.findUnique=async()=>({id:'job',status:'CLOSED'});
  await rejectWithoutWrites(f,()=>costs.syncWork(f.tx,user,'journey','work'));
 }
});
test('missing tariff key preserves active linked finance for unchanged work and rejects repricing',async()=>{
 for(const revenue of [false,true])for(const finance of ['payment','invoice']){const f=fixture(revenue),old=await seed(f);old.tariffKey=null;if(finance==='payment')old.payments=[{id:'paid'}];else old.invoiceItem={id:'invoice'};assert.equal((await costs.syncWork(f.tx,user,'journey','work')).changed,false);assert.deepEqual(f.writes,[]);currentWork(f)[revenue?'revenueSnapshot':'wageSnapshot'].tariffVersion++;await rejectWithoutWrites(f,()=>costs.syncWork(f.tx,user,'journey','work'));}
});
test('save chain preserves omitted or forged server financial roots and denies paid/invoiced repricing with zero writes',async t=>{
 for(const revenue of [false,true])for(const scope of ['journey','bill'])for(const finance of ['payment','invoice'])for(const client of ['omit','forge'])for(const status of ['DRAFT','SUBMITTED','VERIFIED'])await t.test(`${revenue?'revenue':'legacy'} ${scope} ${finance} ${client} ${status}`,async()=>{
  const f=fixture(revenue),old=await seed(f);old.tariffKey=null;if(finance==='payment')old.payments=[{id:'paid'}];else old.invoiceItem={id:'invoice'};archive(currentWork(f));currentWork(f).status=status;
  const input={...currentWork(f),instructions:'Administrative correction'};delete input.revenue;delete input.operationalCost;if(client==='forge'){input.revenue={chargeId:'forged'};input.operationalCost={chargeId:'forged'};}
  await save(f,scope,input);assert.equal(currentWork(f).status,status);assert.equal(currentWork(f)[revenue?'revenue':'operationalCost'].chargeId,old.id);assert.equal(f.charges.length,1);
  await rejectWithoutWrites(f,()=>save(f,scope,{...input,rateType:'RK'}));
 });
});
test('issued DRAFT preview reprices read-only in both scopes while payroll lifecycle and stale guards remain',async()=>{
 for(const scope of ['journey','bill']){
  const f=fixture(),old=await seed(f),bytes=archive(currentWork(f)),body={version:f.journey.version,work:{...currentWork(f),rateType:'RK'}};
  const before=JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill});
  assert.equal((await preview(f,scope,body)).revenueSnapshot.amount,'200.00');assert.deepEqual(f.writes,[]);assert.equal(JSON.stringify({charges:f.charges,journey:f.journey,bill:f.bill}),before);assert.deepEqual(require('../src/services/driverDispatch').pdf(currentWork(f).dispatches[0]),bytes);assert.equal(old.status,'APPROVED');
  for(const mode of ['payroll','archived','stale','status','source']){
   const guarded=fixture();await seed(guarded);archive(currentWork(guarded));
   if(mode==='payroll')currentWork(guarded).payrollId='payroll';if(mode==='archived')guarded.journey.archivedAt='2026-01-01';if(mode==='status')currentWork(guarded).status='CANCELLED';if(mode==='source')guarded.bill.containers[0].size='40';
   await rejectWithoutWrites(guarded,()=>preview(guarded,scope,{version:mode==='stale'?0:guarded.journey.version,work:{...currentWork(guarded),rateType:'RK'}}));
  }
 }
});
test('priced edits after historical BONRATE replace only unlinked charges in both scopes and preserve exact archived PDF',async()=>{
 for(const revenue of [false,true])for(const scope of ['journey','bill']){
  const f=fixture(revenue),old=await seed(f),w=currentWork(f),bytes=archive(w),frozen=JSON.stringify(old.tariffSnapshot);
  await save(f,scope,{...w,rateType:'RK'});
  assert.equal(f.charges.length,2);assert.equal(old.status,'REJECTED');assert.equal(old.tariffKey,null);assert.equal(JSON.stringify(old.tariffSnapshot),frozen);assert.equal(f.charges[1].actualAmount.toFixed(2),'200.00');
  assert.deepEqual(require('../src/services/driverDispatch').pdf(currentWork(f).dispatches[0]),bytes);
 }
});
