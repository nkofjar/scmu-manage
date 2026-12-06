'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const operations=require('../src/services/driverOperations'),scoped=require('../src/services/billDriverOperations'),pricing=require('../src/services/bonratePricing'),dispatch=require('../src/services/driverDispatch');
const user={id:'staff',role:'ADMIN'};
function fixture(){
 const bill={id:'a',jobId:'job',journeyId:'j',billNumber:'BL-A',version:1,containers:[{number:'C1',size:'20'}],registerData:{},files:[],allocations:[]};
 const work={id:'work',number:'BON-OLD',billId:'a',recordingPolicy:'POST_DELIVERY',economicPurpose:'COMPANY_REVENUE',status:'DRAFT',containerNumber:'C1',containerKey:'C1',containerNumbers:['C1'],containers:[{number:'C1',size:'20',seal:null}],size:'20',driverName:'Driver',vehicleNumber:'PA1',rateType:'RB',receivedDate:'2026-01-02',items:[],deliveries:[{id:'child',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',recipient:'Owner',destination:'Store',receivedDate:'2026-01-02',evidenceFileIds:[],items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Rice'}]}],dispatches:[]};
 const parent={id:'j',number:'J1',version:1,bills:[bill],files:[],data:{driverOperations:{works:[work],budgets:[],recaps:[]}}},writes=[],charges=[];
 const tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},seaBill:{findUnique:async()=>bill,update:async()=>writes.push('bill')},shippingJourney:{findUnique:async()=>parent,update:async({data})=>{writes.push('journey');if(data.data)parent.data=data.data;parent.version++;return parent;}},jptTariff:{findMany:async()=>[]},jobCharge:{findMany:async({include})=>{assert.equal(include.payments,true);assert.equal(include.invoiceItem,true);return charges;},findUnique:async({where})=>charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,delete:async()=>writes.push('charge-delete'),update:async()=>writes.push('charge-update')},directorApproval:{findMany:async()=>[{id:'historical-approval'}]},company:{findUnique:async({where})=>({id:where.id,name:'SCMU',isInternal:true,isActive:true})},activityLog:{create:async()=>writes.push('audit')}};
 return {tx,bill,parent,work,writes,charges};
}
function charge(f){return {id:'charge',jobId:'job',kind:'REVENUE',status:'APPROVED',tariffKey:'OPS_WORK:work',tariffSnapshot:{type:'BONRATE_REVENUE',economicPurpose:'COMPANY_REVENUE',source:'BONRATE',billId:'a',journeyId:'j',workId:'work'},payments:[],invoiceItem:null};}
function history(f){const bytes=Buffer.from('%PDF-1.4 historical immutable bytes');const d={id:'old',number:'SJ-OLD',documentType:'BONRATE',billId:'a',billIds:['a'],journeyId:'j',workId:'work',pdfBase64:bytes.toString('base64'),pdfSha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')};f.work.dispatches=[d];return d;}
const save=(f,scope,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a','work',{version:f.parent.version,work}):operations.saveWork(f.tx,user,'j','work',{version:f.parent.version,work});
const cancel=(f,scope)=>scope==='bill'?scoped.transition(f.tx,user,'a','work',{version:f.parent.version,status:'CANCELLED',reason:'Duplicate recording'}):operations.transition(f.tx,user,'j','work',{version:f.parent.version,status:'CANCELLED',reason:'Duplicate recording'});
test('deletion ignores obsolete director approval rows but still validates owned financial roots',async()=>{
 const f=fixture();f.charges.push(charge(f));f.work.revenue={chargeId:'charge'};
 f.tx.directorApproval=new Proxy({},{get(){assert.fail('Deleted approval workflow must not be queried');}});
 await scoped.deleteWork(f.tx,user,'a','work',{version:1});
 assert.equal(f.parent.data.driverOperations.works.length,0);assert(f.writes.includes('charge-delete'));
});
test('historical submitted and verified administrative saves and preview retain stored status in both scopes',async()=>{
 for(const scope of ['bill','journey'])for(const status of ['SUBMITTED','VERIFIED','REJECTED']){
  const f=fixture();f.work.status=status;const old=history(f),before=structuredClone(old);
  const body={version:1,work:{...structuredClone(f.work),notes:'Corrected recipient notes'}};
  await pricing[scope==='bill'?'previewBill':'previewJourney'](f.tx,user,scope==='bill'?'a':'j',body);
  assert.deepEqual(f.writes,[]);
  await save(f,scope,body.work);const stored=f.parent.data.driverOperations.works[0];
  assert.equal(stored.status,status);assert.equal(stored.notes,'Corrected recipient notes');assert.deepEqual(stored.dispatches,[before]);assert.deepEqual(dispatch.pdf(stored.dispatches[0]),dispatch.pdf(old));
 }
});
test('historical print alone does not block cancellation in either scope and original bytes survive',async()=>{
 for(const scope of ['bill','journey']){
  const f=fixture(),old=history(f),bytes=dispatch.pdf(old);f.work.status='VERIFIED';
  await cancel(f,scope);assert.equal(f.parent.data.driverOperations.works[0].status,'CANCELLED');assert.deepEqual(dispatch.pdf(f.parent.data.driverOperations.works[0].dispatches[0]),bytes);
 }
});
test('cancellation checks actual financial roots even for legacy non POST_DELIVERY work before any writes',async()=>{
 for(const scope of ['bill','journey'])for(const policy of [null,'POST_DELIVERY'])for(const mode of ['invoice','payment','payroll','recap','retired-invoice','retired-payment','missing-root','foreign-job','foreign-bill','foreign-work','foreign-journey','payroll-charge','foreign-key']){
  const f=fixture();f.work.recordingPolicy=policy;const c=charge(f);f.work.revenue={chargeId:c.id};f.charges.push(c);
  if(mode.includes('invoice'))c.invoiceItem={id:'invoice'};if(mode.includes('payment'))c.payments=[{id:'paid'}];if(mode.startsWith('retired')){c.status='VOID';c.tariffKey=null;}
  if(mode==='payroll')f.work.payrollId='payroll';if(mode==='recap')f.parent.data.driverOperations.recaps=[{id:'recap',workIds:['work'],voidedAt:'2026-01-03'}];if(mode==='missing-root')f.charges=[];
  if(mode==='missing-root')f.tx.jobCharge.findMany=async()=>[];
  if(mode==='foreign-job')c.jobId='foreign';if(mode==='foreign-bill')c.tariffSnapshot.billId='foreign';if(mode==='foreign-work')c.tariffSnapshot.workId='foreign';if(mode==='foreign-journey')c.tariffSnapshot.journeyId='foreign';if(mode==='foreign-key')c.tariffKey='OPS_WORK:foreign';if(mode==='payroll-charge')c.tariffSnapshot.driverPayrollSnapshot={workIds:['work']};
  const before=structuredClone(f.parent);await assert.rejects(cancel(f,scope),e=>e.status===409,scope+' '+mode);assert.deepEqual(f.writes,[]);assert.deepEqual(f.parent,before);
 }
});
test('current print permits payroll-linked historical work with zero writes while mutations stay locked',async()=>{
 const renderer=require('../src/services/bonratePdf'),original=renderer.renderBonratePdf;
 try{renderer.renderBonratePdf=async s=>Buffer.from('%PDF-current '+s.driverName);
  for(const scope of ['bill','journey']){
   const f=fixture();f.work.payrollId='payroll';f.work.status='VERIFIED';const old=history(f),before=structuredClone(f.parent);
   const result=await dispatch[scope==='bill'?'printBill':'printJourney'](f.tx,user,scope==='bill'?'a':'j','work',{version:1,paperColor:'WHITE'});
   assert.equal(result.bytes.toString(),'%PDF-current Driver');assert.deepEqual(f.writes,[]);assert.deepEqual(f.parent,before);assert.deepEqual(dispatch.pdf(f.work.dispatches[0]),dispatch.pdf(old));
   await assert.rejects(save(f,scope,f.work),e=>e.status===409);await assert.rejects(cancel(f,scope),e=>e.status===409);assert.deepEqual(f.writes,[]);
  }
 }finally{renderer.renderBonratePdf=original;}
});
test('all legacy issuance policies deny 410 before any storage or request inspection',async()=>{
 const tx=new Proxy({},{get(){assert.fail('Retired issuance accessed storage');}});
 for(const fn of [dispatch.issueBill,dispatch.issueJourney])for(const policy of [null,'POST_DELIVERY'])for(const documentType of ['BONRATE','DELIVERY_NOTE','TRANSPORT_ORDER',null]){
  await assert.rejects(fn(tx,{id:'staff',role:'SUPER_ADMIN'},'missing','missing',{version:0,documentType,recordingPolicy:policy}),e=>e.status===410);
 }
});
test('legacy bill dispatch route denies before opening any transaction',async()=>{
 const prisma=require('../src/prisma'),original=prisma.$transaction;prisma.$transaction=async()=>assert.fail('Retired route opened a transaction');
 try{
  const router=require('../src/routes/driverDispatch'),layer=router.stack.find(l=>l.route?.methods.post);
  const response=await new Promise((resolve,reject)=>layer.route.stack[0].handle({user,params:{id:'a',workId:'work'},body:{}},{status(code){this.code=code;return this;},json(body){resolve({code:this.code,body});}},reject));
  assert.equal(response.code,410);
 }finally{prisma.$transaction=original;}
});
test('deletion rejects a charge with a foreign source key even when snapshot owner matches',async()=>{
 const f=fixture(),c=charge(f);c.tariffKey='OPS_WORK:foreign';f.charges.push(c);f.work.revenue={chargeId:c.id};
 const before=structuredClone(f.parent);await assert.rejects(scoped.deleteWork(f.tx,user,'a','work',{version:1}),e=>e.status===409);assert.deepEqual(f.writes,[]);assert.deepEqual(f.parent,before);
});
module.exports={fixture,charge,history,save,cancel,user};
