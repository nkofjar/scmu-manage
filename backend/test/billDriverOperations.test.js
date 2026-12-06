const test=require('node:test'),assert=require('node:assert/strict');
const scoped=(()=>{try{return require('../src/services/billDriverOperations');}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;return {};}})();
function fixture(){
 const a={id:'a',jobId:'job',journeyId:'j',billNumber:'BL-A',version:1,containers:[{number:'C1',size:'20'},{number:'SHARED',size:'20'}],registerData:{},files:[{id:'own',filename:'own.pdf',originalName:'Own receipt',category:'POD'}],allocations:[]};
 const b={...structuredClone(a),id:'b',billNumber:'BL-B',containers:[{number:'C2',size:'20'},{number:'SHARED',size:'20'}],files:[{id:'foreign',filename:'foreign.pdf',originalName:'Foreign receipt',category:'POD'}]};
 const work={id:'work-a',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',status:'DRAFT',driverName:'Driver',vehicleNumber:'PA123',origin:'Port',destination:'Warehouse',rateType:'RB',receivedDate:'2026-01-02',receiptReference:'REC1',items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Goods'}],evidenceFileIds:['own']};
 const parent={id:'j',number:'J1',version:1,data:{driverOperations:{works:[work,{...work,id:'work-b',billId:'b',containerNumber:'C2',containerKey:'C2',evidenceFileIds:['foreign']},{...work,id:'unmapped',billId:null,containerNumber:'SHARED',containerKey:'SHARED',evidenceFileIds:[]}],budgets:[{containerKey:'C1',number:'C1',size:'20',rb:2,rk:1}],recaps:[{id:'secret-payroll',amount:'999'}]}},bills:[a,b],files:[]};
 const writes=[],tx={jobOrder:{findUnique:async()=>({id:'job',status:'ACTIVE'})},jobCharge:{findUnique:async()=>null,findMany:async()=>[]},directorApproval:{findMany:async()=>[]},jptTariff:{findMany:async()=>[]},seaBill:{findUnique:async({where})=>[a,b].find(bill=>bill.id===where.id),update:async({where,data})=>{writes.push(data);const bill=[a,b].find(b=>b.id===where.id);bill.version+=data.version?.increment||0;return bill;}},shippingJourney:{findUnique:async()=>parent,update:async({data})=>{writes.push(data);if(data.data)parent.data=structuredClone(data.data);parent.version+=data.version?.increment||0;return parent;}},activityLog:{create:async({data})=>data}};
 return {a,b,parent,work,tx,writes};
}
test('selected bill management returns only owned work, evidence and containers, never payroll or sibling rows',async()=>{
 assert.equal(typeof scoped.list,'function','scoped list is implemented');const f=fixture(),result=await scoped.list(f.tx,'a');
 assert.deepEqual(result.works.map(w=>w.id),['work-a']);assert.deepEqual(result.files.map(f=>f.evidenceId),['own']);assert.deepEqual(result.containers.map(c=>c.number),['C1','SHARED']);assert.equal(result.mappingRequired,true);assert.equal(result.version,1);assert.equal(result.recaps,undefined);assert.equal(result.payments,undefined);assert.equal(result.works[0].evidenceStatus,'READY');assert(!JSON.stringify(result).includes('foreign.pdf'));
});
test('scoped CRUD rejects sibling work, containers, evidence and explicit reassignment before writing',async()=>{
 assert.equal(typeof scoped.saveWork,'function','scoped save is implemented');
 for(const change of ['foreign-work','foreign-container','foreign-evidence','foreign-bill','unmapped','stale','archived','trashed']){
  const f=fixture();let id='work-a',work={...f.work};
  if(change==='foreign-work')id='work-b';if(change==='unmapped')id='unmapped';if(change==='foreign-container')work.containerNumber='C2';if(change==='foreign-evidence')work.evidenceFileIds=['foreign'];if(change==='foreign-bill')work.billId='b';if(change==='archived')f.a.archivedAt=new Date();if(change==='trashed')f.a.registerData.trash={deletedAt:'2026-01-03'};
  await assert.rejects(scoped.saveWork(f.tx,{id:'staff',role:'ADMIN'},'a',id,{version:change==='stale'?2:1,work}),change);assert.equal(f.writes.length,0,change);
 }
 const f=fixture(),saved=await scoped.saveWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,work:{...f.work,billId:undefined,containerNumber:'SHARED',deliveries:[{id:'completed',billId:'a',containerNumber:'SHARED',recipient:'Owner',destination:'Warehouse',items:f.work.items,receivedDate:f.work.receivedDate,evidenceFileIds:['own']}]}});assert.equal(saved.billId,'a');assert.equal(saved.status,'DRAFT');assert.equal(f.parent.version,2);assert.equal(f.parent.data.driverOperations.works.find(w=>w.id==='work-b').billId,'b');
});
test('scoped status allows owned cancellation but retired verification cannot advance state',async()=>{
 for(const id of ['work-b','unmapped']){const f=fixture();await assert.rejects(scoped.transition(f.tx,{id:'staff',role:'ADMIN'},'a',id,{version:1,status:'CANCELLED',reason:'No delivery'}),e=>e.status===404);assert.equal(f.writes.length,0);}
 for(const status of ['SUBMITTED','VERIFIED','REJECTED']){const f=fixture();await assert.rejects(scoped.transition(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,status}),e=>e.status===410);assert.equal(f.writes.length,0);}
 const f=fixture();await scoped.transition(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,status:'CANCELLED',reason:'Duplicate'});assert.equal(f.parent.data.driverOperations.works[0].status,'CANCELLED');
});
test('scoped evidence upload attaches only to selected B/L and advances shared version',async()=>{
 assert.equal(typeof scoped.attachEvidence,'function','scoped upload is implemented');const f=fixture(),created=[];
 f.tx.seaBillFile={create:async({data})=>{const file={...data,id:'new-proof'};created.push(file);f.a.files.push(file);return file;}};
 const result=await scoped.attachEvidence(f.tx,{id:'staff',role:'ADMIN'},'a',{version:1},{filename:'receipt.txt',originalname:'receipt.txt',mimetype:'text/plain',size:5});
 assert.equal(result.id,'new-proof');assert.equal(created[0].billId,'a');assert.equal(created[0].category,'DELIVERY_RECEIPT');assert.equal(f.b.files.length,1);assert.equal(f.parent.version,2);assert.equal(f.a.version,2);
 const g=fixture();g.parent.archivedAt=new Date();await assert.rejects(scoped.attachEvidence(g.tx,{id:'staff',role:'ADMIN'},'a',{version:1},{filename:'x',size:5}));assert.equal(g.writes.length,0);
});
test('register exposes scoped modern work and evidence HTTP routes',()=>{
 const routes=require('../src/routes/blRegister').stack.filter(layer=>layer.route).map(layer=>`${Object.keys(layer.route.methods)[0].toUpperCase()} ${layer.route.path}`);
 for(const route of ['GET /:id/driver-operations','POST /:id/driver-operations/works','PUT /:id/driver-operations/works/:workId','POST /:id/driver-operations/works/:workId/status','POST /:id/driver-operations/evidence'])assert(routes.includes(route),route);
});
test('shared work container projections never expose sibling-only identities or wage basis',()=>{
 const f=fixture();Object.assign(f.work,{containerNumbers:['C1','C2'],containers:[{number:'C1',size:'20'},{number:'C2',size:'20',seal:'SIBLING'}],wageSnapshot:{pricingStatus:'PRICED',amount:'100',pricingBasis:{containers:[{number:'C1',size:'20'},{number:'C2',size:'20'}]}},deliveries:[{billId:'a',containerNumber:'C1',items:[]},{billId:'b',containerNumber:'C2',items:[]}]});
 const before=JSON.stringify(f.work),row=scoped.projectWork(f.a,f.parent,f.work);
 assert.deepEqual(row.containerNumbers,['C1']);assert.deepEqual(row.containers,[{number:'C1',size:'20'}]);assert.deepEqual(row.wageSnapshot.pricingBasis.containers,[{number:'C1',size:'20'}]);assert(!JSON.stringify(row).includes('C2'));assert.equal(JSON.stringify(f.work),before);
});
test('container choices never expose sibling B/L identifiers',async()=>{
 const f=fixture(),result=await scoped.list(f.tx,'a');assert.deepEqual(result.containers.find(c=>c.number==='SHARED').billIds,['a']);
});
test('scoped mutation responses use the same work allowlist and evidence projection as GET',async()=>{
 for(const [from,status] of [['DRAFT','CANCELLED'],['SUBMITTED','CANCELLED'],['VERIFIED','CANCELLED'],['REJECTED','CANCELLED']]){
  const f=fixture();Object.assign(f.work,{status:from,amount:'999',payments:[{amount:'999'}],privatePayroll:'secret'});
  if(['REJECTED','CANCELLED'].includes(status))f.work.evidenceFileIds=['own','foreign'];
  const result=await scoped.transition(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,status,proofChecked:true,reason:'Reviewed'});
  const listed=(await scoped.list(f.tx,'a')).works.find(w=>w.id==='work-a');
  assert.deepEqual(result,listed,status);assert.equal(result.amount,undefined);assert.equal(result.privatePayroll,undefined);assert.deepEqual(result.evidenceFileIds,['own']);
  assert.equal(f.parent.version,2);assert.equal(f.parent.data.driverOperations.works.find(w=>w.id==='work-b').status,'DRAFT');
 }
 const f=fixture(),saved=await scoped.saveWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,work:f.work});
 assert.deepEqual(saved,(await scoped.list(f.tx,'a')).works.find(w=>w.id===saved.id));
});
test('scoped readiness validates original evidence rather than its safe response projection',async()=>{
 for(const ids of [['own','foreign'],['own','deleted'],['own','own']]){
  const f=fixture();f.work.evidenceFileIds=ids;
  const result=await scoped.list(f.tx,'a');
  assert.equal(result.works[0].evidenceStatus,'UPLOADED',JSON.stringify(ids));
  assert(!result.works[0].evidenceFileIds.includes('foreign'));assert(!result.works[0].evidenceFileIds.includes('deleted'));
  await assert.rejects(scoped.saveWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,work:f.work}),e=>e.status===422);assert.equal(f.writes.length,0);
 }
});
test('scoped readiness checks stored container size without normalizing stale work into READY',async()=>{
 for(const status of ['DRAFT','REJECTED']){
  const f=fixture();Object.assign(f.work,{status,size:'40'});
  const result=await scoped.list(f.tx,'a');assert.equal(result.works[0].size,'40');assert.equal(result.works[0].evidenceStatus,'UPLOADED');
  if(status==='DRAFT')await assert.rejects(scoped.transition(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,status:'SUBMITTED'}),e=>e.status===410);
  assert.equal(f.writes.length,0);
 }
});
test('shared container choices use selected B/L size and seal regardless of sibling ordering',async()=>{
 for(const siblingFirst of [true,false]){
  const f=fixture();Object.assign(f.a.containers[1],{size:'40',seal:'SELECTED'});Object.assign(f.b.containers[1],{size:'20',seal:'SIBLING'});
  if(siblingFirst)f.parent.bills.reverse();
  const result=await scoped.list(f.tx,'a'),container=result.containers.find(c=>c.number==='SHARED');
  assert.equal(container.size,'40');assert.equal(container.seal,'SELECTED');assert.deepEqual(container.billIds,['a']);assert.equal(f.writes.length,0);
 }
});
test('scoped save rejects conflicting shared container identities before writing',async()=>{
 for(const field of ['size','seal'])for(const siblingFirst of [true,false])for(const workId of [null,'work-a']){
  const f=fixture();Object.assign(f.a.containers[1],{size:'40',seal:'SELECTED'});Object.assign(f.b.containers[1],{size:'40',seal:'SELECTED',[field]:field==='size'?'20':'SIBLING'});
  if(siblingFirst)f.parent.bills.reverse();
  await assert.rejects(scoped.saveWork(f.tx,{id:'staff',role:'ADMIN'},'a',workId,{version:1,work:{...f.work,containerNumber:'SHARED'}}),e=>e.status===409,`${field}, sibling first ${siblingFirst}, work ${workId}`);
  assert.equal(f.writes.length,0);assert.equal(f.parent.version,1);
 }
});
test('scoped transitions reject sibling identity conflicts even when aggregate work and budget agree',async()=>{
 for(const field of ['size','seal'])for(const status of ['SUBMITTED','VERIFIED','REJECTED','CANCELLED']){
  const f=fixture();Object.assign(f.a.containers[1],{size:'40',seal:'SELECTED'});Object.assign(f.b.containers[1],{size:field==='size'?'20':'40',seal:field==='seal'?'SIBLING':'SELECTED'});f.parent.bills.reverse();
  Object.assign(f.work,{containerNumber:'SHARED',containerKey:'SHARED',size:field==='size'?'20':'40',status:['VERIFIED','REJECTED'].includes(status)?'SUBMITTED':'DRAFT'});
  f.parent.data.driverOperations.budgets.push({containerKey:'SHARED',number:'SHARED',size:f.work.size,rb:2,rk:1});
  await assert.rejects(scoped.transition(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1,status,proofChecked:true,reason:'Reviewed'}),e=>e.status===(status==='CANCELLED'?409:410),`${field}: ${status}`);
  assert.equal(f.writes.length,0);assert.equal(f.parent.version,1);
 }
});
test('shared identity conflicts cannot be advertised READY even when selected work size agrees',async()=>{
 const f=fixture();Object.assign(f.work,{containerNumber:'SHARED',containerKey:'SHARED'});f.a.containers[1].seal='SELECTED';f.b.containers[1].seal='SIBLING';
 assert.equal((await scoped.list(f.tx,'a')).works[0].evidenceStatus,'UPLOADED');assert.equal(f.writes.length,0);
});
test('delete permanently removes owned work and reduces quota/counts without touching sibling or files',async()=>{
 const f=fixture();f.work.status='VERIFIED';const ops=require('../src/services/driverOperations'),before=structuredClone(f.parent.data.driverOperations),files=structuredClone([f.a.files,f.b.files]),sibling=structuredClone(f.b);
 const result=await scoped.deleteWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1});
 assert.deepEqual(result,{id:'work-a',deleted:true,version:2});assert.deepEqual(f.parent.data.driverOperations.works.map(w=>w.id),['work-b','unmapped']);assert.deepEqual(ops.usage(ops.state(f.parent),'C1'),{rb:0,rk:0});
 assert.equal((await scoped.list(f.tx,'a')).works.length,0);assert.deepEqual([f.a.files,f.b.files],files);assert.deepEqual(f.b,sibling);assert.deepEqual(f.parent.data.driverOperations.budgets,before.budgets);assert.deepEqual(f.parent.data.driverOperations.recaps,before.recaps);assert.equal(f.writes.length,1);
});
test('delete denies unsafe ownership, lifecycle, stale and payroll references without any writes',async()=>{
 for(const mode of ['foreign','unmapped','shared','stale','missing-version','archived-bill','register-archived','trashed-bill','archived-journey','trashed-journey','closed','cancelled-job','payroll','recap','voided-recap','payment-request','role']){
  const f=fixture();let workId='work-a',version=1,user={id:'staff',role:'ADMIN'};
  if(mode==='foreign')workId='work-b';if(mode==='unmapped')workId='unmapped';if(mode==='shared')f.work.deliveries=[{billId:'a'},{billId:'b'}];if(mode==='stale')version=2;if(mode==='missing-version')version=undefined;
  if(mode==='archived-bill')f.a.archivedAt=new Date();if(mode==='register-archived')f.a.registerData.archivedAt='2026-01-03';if(mode==='trashed-bill')f.a.registerData.trash={deletedAt:'2026-01-03'};if(mode==='archived-journey')f.parent.archivedAt=new Date();if(mode==='trashed-journey')f.parent.deletedAt=new Date();
  if(['closed','cancelled-job'].includes(mode))f.tx.jobOrder.findUnique=async()=>({id:'job',status:mode==='closed'?'CLOSED':'CANCELLED'});
  if(mode==='payroll')f.work.payrollId='payroll';if(['recap','voided-recap','payment-request'].includes(mode))f.parent.data.driverOperations.recaps.push({id:'recap',workIds:['work-a'],...(mode==='voided-recap'?{voidedAt:'2026-01-03'}:{})});if(mode==='payment-request')f.parent.data.driverOperations.paymentRequests=[{recapId:'recap',paymentId:'paid'}];if(mode==='role')user.role='CUSTOMER';
  const before=structuredClone(f.parent.data);await assert.rejects(scoped.deleteWork(f.tx,user,'a',workId,{version}),mode);assert.equal(f.writes.length,0,mode);assert.deepEqual(f.parent.data,before,mode);
 }
});
function costs(f,charges=[],approvals=[]){
 f.tx.jobCharge.findMany=async()=>charges;
 f.tx.jobCharge.delete=async({where})=>{f.writes.push({chargeDeleted:where.id});charges.splice(charges.findIndex(c=>c.id===where.id),1);};
 f.tx.directorApproval={findMany:async()=>approvals};return charges;
}
function autoCost(){return {id:'cost',kind:'COST',jobId:'job',tariffKey:'OPS_WORK:work-a',status:'APPROVED',actualAmount:'125.00',payments:[],invoiceItem:null,tariffSnapshot:{source:'BONRATE',type:'OPERATIONAL_COST',billId:'a',journeyId:'j',workId:'work-a'}};}
test('delete removes eligible auto cost and recap amount without any approval/payment/file/sibling writes',async()=>{
 const f=fixture(),charges=costs(f,[autoCost()]),before=structuredClone(f.b);f.work.operationalCost={chargeId:'cost'};
 await scoped.deleteWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1});
 assert.equal(charges.length,0);const rows=require('../src/services/blOperationalCosts').billRows(f.a,charges,f.parent.data.driverOperations.works);assert.deepEqual(require('../src/services/blOperationalCosts').totals(rows),{totalCost:'0.00',unpricedCount:0});
 assert.deepEqual(f.b,before);assert.equal(f.a.version,2);assert.equal(f.parent.version,2);assert.equal(f.writes.length,3);assert.deepEqual(f.writes[0],{chargeDeleted:'cost'});
});
test('delete financial locks and mismatched cost ownership reject before all writes',async()=>{
 for(const mode of ['payment','invoice','foreign-bill','foreign-job','foreign-journey','payroll-cost','manual-cost','dangling-cost']){
  const f=fixture(),charge=autoCost();if(mode==='payment')charge.payments=[{id:'payment'}];if(mode==='invoice')charge.invoiceItem={id:'invoice'};if(mode==='foreign-bill')charge.tariffSnapshot.billId='b';if(mode==='foreign-job')charge.jobId='other';if(mode==='foreign-journey')charge.tariffSnapshot.journeyId='other';if(mode==='payroll-cost')charge.tariffSnapshot.driverPayrollSnapshot={workIds:['work-a']};if(mode==='manual-cost')charge.tariffSnapshot.source='MANUAL';
  costs(f,mode==='dangling-cost'?[]:[charge],mode==='authorization'?[{id:'authorization'}]:[]);if(mode==='dangling-cost')f.work.operationalCost={chargeId:'missing'};
  await assert.rejects(scoped.deleteWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1}),e=>e.status===409,mode);assert.equal(f.writes.length,0,mode);assert.equal(f.parent.version,1);
 }
});
test('delete retains issued BONRATE bytes in snapshot-only history without restoring active work or leaking B/L',async()=>{
 const f=fixture(),dispatch=require('../src/services/driverDispatch'),ops=require('../src/services/driverOperations'),user={id:'staff',role:'ADMIN'};
 f.tx.company={findUnique:async()=>({id:'company',name:'Company',isActive:true,isInternal:true})};
 Object.assign(f.work,{recordingPolicy:'POST_DELIVERY',deliveries:[{id:'delivery',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',recipient:'Owner',destination:'Warehouse',receivedDate:'2026-01-02',items:f.work.items,evidenceFileIds:['own']}]});
 const issued=require('./helpers/driverDispatchHistory').archive(f.work,f.parent),bytes=dispatch.pdf(issued),original=structuredClone(issued),files=structuredClone(f.a.files),charges=costs(f,[autoCost()]),sibling=structuredClone(f.b);
 await scoped.deleteWork(f.tx,user,'a','work-a',{version:1});assert.equal(charges.length,0);assert.deepEqual(f.b,sibling);
 assert(!f.parent.data.driverOperations.works.some(w=>w.id==='work-a'));assert.deepEqual(f.parent.data.driverOperations.archivedDispatches,[original]);assert.deepEqual(f.a.files,files);assert(ops.references(ops.state(f.parent),'own'));
 f.tx.company.findUnique=async()=>assert.fail('Archive must not rerender');f.parent.archivedAt=new Date();
 assert.deepEqual((await dispatch.listBill(f.tx,'a','work-a')).data,[original]);assert.deepEqual(dispatch.pdf(await dispatch.getBill(f.tx,'a','work-a',issued.id)),bytes);
 assert.deepEqual((await dispatch.listJourney(f.tx,'j','work-a')).data,[original]);assert.deepEqual(dispatch.pdf(await dispatch.getJourney(f.tx,'j','work-a',issued.id)),bytes);
 for(const action of [()=>dispatch.getBill(f.tx,'b','work-a',issued.id),()=>dispatch.listBill(f.tx,'b','work-a'),()=>dispatch.getBill(f.tx,'a','work-b',issued.id),()=>dispatch.issueBill(f.tx,user,'a','work-a',{version:3,documentType:'BONRATE'}),()=>dispatch.issueJourney(f.tx,user,'j','work-a',{version:3,documentType:'BONRATE'})])await assert.rejects(action(),e=>[404,410].includes(e.status));
 assert.equal((await scoped.list(f.tx,'a')).works.length,0);
});
test('delete refuses missing corrupt or foreign issued snapshots before removing source or cost',async()=>{
 for(const mode of ['missing-bytes','corrupt','foreign-bill','foreign-work','foreign-journey','shared-snapshot','missing-issued-history']){
  const f=fixture(),bytes=Buffer.from('%PDF-fixture'),snapshot={id:'dispatch',documentType:'BONRATE',billId:'a',billIds:['a'],journeyId:'j',workId:'work-a',evidenceFileIds:['own'],pdfBase64:bytes.toString('base64'),pdfSha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex')};
  if(mode==='missing-bytes')delete snapshot.pdfBase64;if(mode==='corrupt')snapshot.pdfSha256='wrong';if(mode==='foreign-bill')snapshot.billId='b';if(mode==='foreign-work')snapshot.workId='work-b';if(mode==='foreign-journey')snapshot.journeyId='other';if(mode==='shared-snapshot')snapshot.billIds.push('b');f.work.dispatches=[snapshot];if(mode==='missing-issued-history'){f.work.bonrateIssued=true;f.work.dispatches=[];}costs(f,[autoCost()]);
  await assert.rejects(scoped.deleteWork(f.tx,{id:'staff',role:'ADMIN'},'a','work-a',{version:1}),e=>e.status===409,mode);assert.equal(f.writes.length,0,mode);
 }
});
test('work projection explains payroll and financial delete locks but issued PDF alone is not a lock',async()=>{
 for(const mode of ['unlocked','payroll','payment','invoice','shared','archived']){
  const f=fixture();if(mode==='payroll')f.work.payrollId='payroll';if(mode==='shared')f.work.deliveries=[{billId:'a',items:[]},{billId:'b',items:[]}];if(mode==='archived')f.parent.archivedAt=new Date();if(['payment','invoice'].includes(mode)){const charge=autoCost();charge[mode==='payment'?'payments':'invoiceItem']=mode==='payment'?[{id:'paid'}]:{id:'invoice'};costs(f,[charge]);}
  const work=(await scoped.list(f.tx,'a')).works[0];if(mode==='unlocked')assert.equal(work.deleteBlockedReason,null);else assert.equal(typeof work.deleteBlockedReason,'string',mode);assert.equal(f.writes.length,0);
 }
});
test('register DELETE route forwards exact scoped versioned request inside transaction',async t=>{
 const prisma=require('../src/prisma'),calls=[];t.mock.method(prisma,'$transaction',async fn=>fn('isolated-tx'));t.mock.method(scoped,'deleteWork',async(...args)=>{calls.push(args);return {id:'work-a',deleted:true,version:2};});
 const router=require('../src/routes/blRegister'),layer=router.stack.find(l=>l.route?.path==='/:id/driver-operations/works/:workId'&&l.route.methods.delete);assert(layer,'DELETE route registered');
 const req={user:{id:'staff',role:'ADMIN'},params:{id:'a',workId:'work-a'},body:{version:1}},result=await new Promise((resolve,reject)=>layer.route.stack[0].handle(req,{json:resolve},reject));
 assert.deepEqual(result,{id:'work-a',deleted:true,version:2});assert.deepEqual(calls,[['isolated-tx',req.user,'a','work-a',{version:1}]]);
});
module.exports={fixture};
