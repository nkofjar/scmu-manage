const test=require('node:test'),assert=require('node:assert/strict');
const operations=require('../src/services/driverOperations'),scoped=require('../src/services/billDriverOperations'),dispatch=require('../src/services/driverDispatch');
const user={id:'staff',name:'Staff',role:'ADMIN'};
function fixture(){
 const bill={id:'a',jobId:'job',journeyId:'j',billNumber:'BL-A',version:1,containers:[{number:'C1',size:'20'}],registerData:{},files:[],allocations:[]};
 const parent={id:'j',number:'J1',version:1,data:{driverOperations:{works:[],budgets:[],recaps:[]}},bills:[bill],files:[]};
 const writes=[];
 const tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jobCharge:{findUnique:async()=>null,findMany:async()=>[]},directorApproval:{findMany:async()=>[]},jptTariff:{findMany:async()=>[]},company:{findUnique:async({where})=>({id:where.id,name:'SCMU',isInternal:true,isActive:true})},seaBill:{findUnique:async({where})=>parent.bills.find(b=>b.id===where.id)},shippingJourney:{findUnique:async()=>parent,update:async({data})=>{writes.push(['journey',data]);if(data.data)parent.data=structuredClone(data.data);parent.version+=data.version?.increment||0;return parent;}},activityLog:{create:async({data})=>{writes.push(['audit',data]);return data;}}};
 const work={billId:'a',containerNumber:'C1',driverName:'Manual Driver',vehicleNumber:'PA123',origin:'Port',destination:'Warehouse',rateType:'RB',items:[],deliveries:[{id:'delivery',billId:'a',containerNumber:'C1',recipient:'Owner One',destination:'Store One',items:[{owner:'Owner One',collyCount:2,collyType:'SAK',goodsType:'Rice'}],receivedDate:'2026-01-02',receiptReference:'REC-1',evidenceFileIds:[]}]};
 return {tx,parent,bill,writes,work};
}
function calls(f,scope){return {save:(id,work)=>scope==='bill'?scoped.saveWork(f.tx,user,'a',id,{version:f.parent.version,work}):operations.saveWork(f.tx,user,'j',id,{version:f.parent.version,work}),print:(id,paperColor,body={})=>scope==='bill'?dispatch.printBill(f.tx,user,'a',id,{version:f.parent.version,paperColor,...body}):dispatch.printJourney(f.tx,user,'j',id,{version:f.parent.version,paperColor,...body})};}
test('current Bonrate print renders selected color without any persistence in both scopes',async()=>{
 const renderer=require('../src/services/bonratePdf'),original=renderer.renderBonratePdf;
 try{renderer.renderBonratePdf=async snapshot=>Buffer.from('%PDF-current '+JSON.stringify(snapshot));
  for(const scope of ['bill','journey']){
   const f=fixture(),api=calls(f,scope),saved=await api.save(null,f.work),before=structuredClone(f.parent),writes=f.writes.length;
   for(const model of Object.values(f.tx))for(const method of ['create','createMany','update','updateMany','upsert','delete','deleteMany'])model[method]=async()=>assert.fail('Print attempted database mutation '+method);
   for(const name of ['jobCharge','payment','jobPayment','directorApproval','driverPayroll'])f.tx[name]=new Proxy({},{get(){assert.fail('Print accessed financial models');}});
   for(const color of ['PINK','WHITE','LIGHT_BLUE']){const result=await api.print(saved.id,color);assert(Buffer.isBuffer(result.bytes));assert(result.bytes.toString().startsWith('%PDF-current '));assert.equal(result.snapshot.paperColor,color);assert.equal(result.snapshot.deliveries[0].recipient,'Owner One');assert.equal(result.snapshot.economicPurpose,'OPERATIONAL_EXPENSE');assert.deepEqual(result.snapshot.expenseSnapshot,saved.expenseSnapshot);assert(!Object.hasOwn(result.snapshot,'wageSnapshot'));assert(result.filename.endsWith('.pdf'));}
   assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);
  }
 }finally{renderer.renderBonratePdf=original;}
});
test('print then edit and save uses current values and never changes immutable historical bytes',async()=>{
 const renderer=require('../src/services/bonratePdf'),original=renderer.renderBonratePdf;
 try{renderer.renderBonratePdf=async snapshot=>Buffer.from('%PDF-current '+JSON.stringify(snapshot));
  for(const scope of ['bill','journey'])for(const history of [false,true])for(const status of ['DRAFT','REJECTED']){
   const f=fixture(),api=calls(f,scope),saved=await api.save(null,f.work);
   let archived;
   if(history)archived=require('./helpers/driverDispatchHistory').archive(f.parent.data.driverOperations.works.find(w=>w.id===saved.id),f.parent);
   const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);stored.status=status;
   const first=await api.print(saved.id,'WHITE'),before=structuredClone(stored.dispatches),bytes=archived&&dispatch.pdf(archived);
   const edit=structuredClone(stored);edit.driverName='Corrected Driver';edit.vehicleNumber='PA999';edit.deliveries[0].recipient='Corrected Owner';edit.deliveries[0].destination='New Store';edit.deliveries[0].items[0].goodsType='New Goods';edit.notes='Corrected';
   const changed=await api.save(saved.id,edit),second=await api.print(saved.id,'LIGHT_BLUE');
   assert.equal(changed.driverName,'Corrected Driver');assert.equal(second.snapshot.driverName,'Corrected Driver');assert.equal(second.snapshot.deliveries[0].recipient,'Corrected Owner');assert.equal(second.snapshot.deliveries[0].destination,'New Store');assert.equal(second.snapshot.deliveries[0].items[0].goodsType,'New Goods');assert.equal(second.snapshot.paperColor,'LIGHT_BLUE');assert.notDeepEqual(first.bytes,second.bytes);
   assert.deepEqual(f.parent.data.driverOperations.works.find(w=>w.id===saved.id).dispatches,before);
   if(history){const old=scope==='bill'?await dispatch.getBill(f.tx,'a',saved.id,archived.id):await dispatch.getJourney(f.tx,'j',saved.id,archived.id);assert.deepEqual(dispatch.pdf(old),bytes);}
  }
 }finally{renderer.renderBonratePdf=original;}
});
test('HTTP print endpoints return direct PDF bytes with filename, no-store and no DB writes',async()=>{
 const express=require('express'),jwt=require('jsonwebtoken'),prisma=require('../src/prisma'),renderer=require('../src/services/bonratePdf'),originalRender=renderer.renderBonratePdf;
 const originals={},oldSecret=process.env.JWT_SECRET;for(const name of ['user','seaBill','shippingJourney','company','activityLog','$transaction'])originals[name]=prisma[name];
 let server;
 try{
  const f=fixture(),saved=await calls(f,'journey').save(null,f.work);renderer.renderBonratePdf=async snapshot=>Buffer.from('%PDF-HTTP '+snapshot.paperColor+' '+snapshot.deliveries[0].recipient);
  Object.assign(prisma,f.tx);prisma.user={findUnique:async()=>({...user,isActive:true})};prisma.$transaction=async fn=>fn(f.tx);process.env.JWT_SECRET='isolated-current-print';
  const app=express();app.use(express.json());app.use('/api/journeys',require('../src/routes/journeys'));app.use('/api/bl-register',require('../src/routes/blRegister'));app.use(require('../src/middleware/errorHandler').errorHandler);
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const origin=`http://127.0.0.1:${server.address().port}`,headers={'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({id:user.id},process.env.JWT_SECRET)},before=structuredClone(f.parent),writes=f.writes.length;
  for(const scope of ['bl-register/a','journeys/j']){
   const url=origin+'/api/'+scope+'/driver-operations/works/'+saved.id+'/print',body=JSON.stringify({version:f.parent.version,paperColor:'LIGHT_BLUE'});
   assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body})).status,401);
   const response=await fetch(url,{method:'POST',headers,body});assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/pdf');assert.match(response.headers.get('content-disposition'),/attachment; filename=".*LIGHT_BLUE\.pdf"/);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(Buffer.from(await response.arrayBuffer()).toString(),'%PDF-HTTP LIGHT_BLUE Owner One');
  }
  assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);
 }finally{if(server)await new Promise(r=>server.close(r));renderer.renderBonratePdf=originalRender;Object.assign(prisma,originals);if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;}
});
test('invalid print color, version and role reject before database access',async()=>{
 const tx=new Proxy({},{get(){assert.fail('Invalid print reached database');}});
 for(const fn of [dispatch.printBill,dispatch.printJourney]){
  for(const paperColor of [undefined,null,'pink','BLUE','',{},0])await assert.rejects(fn(tx,user,'id','work',{version:1,paperColor}),e=>e.status===422);
  for(const version of [undefined,null,'bad',0])await assert.rejects(fn(tx,user,'id','work',{version,paperColor:'PINK'}),e=>e.status===422);
  for(const role of ['CUSTOMER','DRIVER',undefined])await assert.rejects(fn(tx,{id:'external',role},'id','work',{version:1,paperColor:'PINK'}),e=>e.status===403);
 }
});
test('current prints enforce source, lifecycle, scope, completeness, identity and version even with historical dispatches',async()=>{
 for(const scope of ['bill','journey'])for(const change of ['version','missing','cancelled','unknown','parent-archived','parent-deleted','bill-archived','bill-register-archived','bill-deleted','recipient','goods','completion','future-date','size','seal','child-container','evidence','policy','identity']){
  const f=fixture(),api=calls(f,scope),saved=await api.save(null,f.work);
  const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);stored.dispatches=[{id:'historical',documentType:'BONRATE',pdfBase64:'historical'}];let body={},id=saved.id;
  if(change==='version')body.version=1;if(change==='missing')id='missing';if(change==='cancelled')stored.status='CANCELLED';if(change==='unknown')stored.status='UNKNOWN';if(change==='payroll')stored.payrollId='payroll';if(change==='parent-archived')f.parent.archivedAt='2026-01-03';if(change==='parent-deleted')f.parent.deletedAt='2026-01-03';if(change==='bill-archived')f.bill.archivedAt='2026-01-03';if(change==='bill-register-archived')f.bill.registerData.archivedAt='2026-01-03';if(change==='bill-deleted')f.bill.registerData.trash={deletedAt:'2026-01-03'};
  if(change==='recipient')stored.deliveries[0].recipient=null;if(change==='goods')stored.deliveries[0].items=[];if(change==='completion')stored.receivedDate='2026-01-01';if(change==='future-date')stored.deliveries[0].receivedDate='2999-01-01';if(change==='size')f.bill.containers[0].size='40';if(change==='seal')f.bill.containers[0].seal='NEW';if(change==='child-container')stored.deliveries[0].containerNumber='MISSING';if(change==='evidence')stored.deliveries[0].evidenceFileIds=['foreign'];if(change==='policy')stored.recordingPolicy=null;if(change==='identity'){stored.truckingType='INTERNAL';stored.driverId=null;stored.vehicleId=null;}
  const before=structuredClone(f.parent),writes=f.writes.length;await assert.rejects(api.print(id,'WHITE',body),e=>[403,404,409,422].includes(e.status),scope+' '+change);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);
 }
});
test('post-print saves still enforce payroll, financial, status, source and version guards',async()=>{
 for(const scope of ['bill','journey'])for(const historical of [false,true])for(const guard of ['payroll','invoice','payment','status','source','version','job']){
  const f=fixture(),api=calls(f,scope),saved=await api.save(null,f.work);if(historical)require('./helpers/driverDispatchHistory').archive(f.parent.data.driverOperations.works.find(w=>w.id===saved.id),f.parent);await api.print(saved.id,'PINK');const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id),edit=structuredClone(stored);edit.deliveries[0].receivedDate='2026-01-01';
  if(guard==='payroll')stored.payrollId='payroll';if(guard==='status')stored.status='CANCELLED';if(guard==='source')f.bill.archivedAt='2026-01-03';if(guard==='version')f.parent.version++;
  if(guard==='job')f.tx.jobOrder.findUnique=async()=>({id:'job',status:'CLOSED'});
  if(['invoice','payment'].includes(guard))f.tx.jobCharge.findUnique=async()=>({id:'charge',jobId:'job',kind:'COST',status:'APPROVED',tariffSnapshot:{type:'OPERATIONAL_COST',economicPurpose:'OPERATIONAL_EXPENSE',source:'BONRATE',billId:'a',journeyId:'j',workId:saved.id,sourceFingerprint:'changed'},payments:guard==='payment'?[{id:'payment'}]:[],invoiceItem:guard==='invoice'?{id:'invoice'}:null});
  const before=structuredClone(f.parent),writes=f.writes.length,version=guard==='version'?f.parent.version-1:f.parent.version;
  await assert.rejects(scope==='bill'?scoped.saveWork(f.tx,user,'a',saved.id,{version,work:edit}):operations.saveWork(f.tx,user,'j',saved.id,{version,work:edit}),e=>e.status===409,scope+' '+guard);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);
 }
});
test('real current print PDF is generated from current values after saving edits',async()=>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 for(const scope of ['bill','journey']){
  const f=fixture(),api=calls(f,scope),saved=await api.save(null,f.work),first=await api.print(saved.id,'PINK');assert(first.bytes.toString('ascii',0,5)==='%PDF-');
  const edit=structuredClone(f.parent.data.driverOperations.works[0]);edit.deliveries[0].recipient='New Recipient';edit.deliveries[0].items[0].goodsType='New Cargo';await api.save(saved.id,edit);const second=await api.print(saved.id,'LIGHT_BLUE');
  const pdf=await getDocument({data:new Uint8Array(second.bytes),useSystemFonts:true}).promise;let text='';for(let n=1;n<=pdf.numPages;n++)text+=(await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');await pdf.cleanup();assert(text.includes('New Recipient'));assert(text.includes('New Cargo'));assert.notDeepEqual(first.bytes,second.bytes);
 }
});
test('bill print never leaks sibling or shared work; journey print retains aggregate children',async()=>{
 const f=fixture();f.parent.bills.push({...structuredClone(f.bill),id:'b',billNumber:'BL-B'});
 const input=structuredClone(f.work);input.deliveries.push({...structuredClone(input.deliveries[0]),id:'second',billId:'b',recipient:'Sibling Recipient'});
 const shared=await calls(f,'journey').save(null,input),before=structuredClone(f.parent),writes=f.writes.length;
 await assert.rejects(dispatch.printBill(f.tx,user,'a',shared.id,{version:f.parent.version,paperColor:'PINK'}),e=>e.status===409);
 const printed=await dispatch.printJourney(f.tx,user,'j',shared.id,{version:f.parent.version,paperColor:'WHITE'});assert.deepEqual(printed.snapshot.deliveries.map(d=>d.billId),['a','b']);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,writes);
 const own=await calls(f,'journey').save(null,f.work);await assert.rejects(dispatch.printBill(f.tx,user,'b',own.id,{version:f.parent.version,paperColor:'WHITE'}),e=>e.status===404);
 assert.deepEqual(before.data.driverOperations.works[0].dispatches,[]);assert.equal(writes+2,f.writes.length);
});
test('priced real save-sync-print-edit-save-print preserves server financial links against omitted and forged client fields',async()=>{
 for(const scope of ['bill','journey'])for(const forged of [false,true]){
  const f=fixture(),charges=[];f.work.tariffRegion='Dalam kota';f.work.tariffArea='CITY';f.work.wageUnit='RIT';f.work.tripCount=1;
  f.tx.jptTariff.findMany=async()=>[{id:'rate',version:1,category:'OPERATING_COST',rateType:'RB',unit:'RIT',unitPrice:'150000',effectiveFrom:'2026-01-01',routeDestination:'Dalam kota',enabled:true,confirmationRequired:false,operatingCostType:{id:'cost-type',code:'COST',name:'Synthetic operational cost',defaultUnit:'RIT',isActive:true}}];
  f.tx.jobCharge={findMany:async()=>charges,findUnique:async({where})=>charges.find(c=>where.id?c.id===where.id:c.tariffKey===where.tariffKey)||null,create:async({data})=>{const charge={id:'charge-'+charges.length,...data,payments:[]};charges.push(charge);f.writes.push(['charge',data]);return charge;},update:async({where,data})=>{f.writes.push(['charge-update',data]);return Object.assign(charges.find(c=>c.id===where.id),data);}};
  f.tx.seaBill.update=async({data})=>{f.bill.version+=data.version?.increment||0;f.writes.push(['bill',data]);return f.bill;};
  const api=calls(f,scope),saved=await api.save(null,f.work);assert.equal(charges.length,1);assert.equal(charges[0].kind,'COST');assert.equal(charges[0].actualAmount.toFixed(2),'150000.00');
  const stored=f.parent.data.driverOperations.works.find(w=>w.id===saved.id),link=structuredClone(stored.operationalCost),financial=JSON.stringify(charges[0].tariffSnapshot),before=structuredClone(f.parent),writes=f.writes.length;
  await api.print(saved.id,'PINK');assert.equal(f.writes.length,writes);assert.deepEqual(f.parent,before);
  const edit=structuredClone(stored);edit.deliveries[0].recipient='Updated priced recipient';delete edit.revenue;delete edit.operationalCost;
  if(forged){edit.revenue={chargeId:'forged',sourceFingerprint:'forged'};edit.operationalCost={chargeId:'foreign'};}
  await api.save(saved.id,edit);const changed=f.parent.data.driverOperations.works.find(w=>w.id===saved.id);assert.deepEqual(changed.operationalCost,link);assert.equal(changed.revenue,undefined);assert.equal(charges.length,1);assert.equal(JSON.stringify(charges[0].tariffSnapshot),financial);
  const after=structuredClone(f.parent),afterWrites=f.writes.length,printed=await api.print(saved.id,'LIGHT_BLUE');assert.equal(printed.snapshot.deliveries[0].recipient,'Updated priced recipient');assert.equal(printed.snapshot.expenseSnapshot.amount,'150000.00');assert.deepEqual(f.parent,after);assert.equal(f.writes.length,afterWrites);
 }
});
module.exports={fixture,calls,user};
