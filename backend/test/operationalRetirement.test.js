const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
function isolated(file,deps){const filename=path.resolve(__dirname,'../src',file),module={exports:{}};const localRequire=id=>{if(Object.hasOwn(deps,id))return deps[id];if(id.startsWith('node:'))return require(id);throw new Error('Unexpected dependency: '+id);};new Function('require','module','exports','__filename','__dirname',fs.readFileSync(filename,'utf8'))(localRequire,module,module.exports,filename,path.dirname(filename));return module.exports;}
function routerPaths(file){return require('../src/routes/'+file).stack.filter(layer=>layer.route).flatMap(layer=>Object.keys(layer.route.methods).map(method=>method.toUpperCase()+' '+layer.route.path));}
test('journey and bill routers retire quota, payroll and old bon cost mutations but retain bonrate save, preview, print and auth',()=>{
 const journey=require('../src/routes/journeys'),bill=require('../src/routes/blRegister');
 for(const router of [journey,bill])assert.equal(router.stack[0].name,'authenticate');
 const retired=['GET /:id/driver-operations/payments','POST /:id/driver-operations/budgets','POST /:id/driver-operations/quota-requests','POST /:id/driver-operations/legacy-review','POST /:id/driver-operations/wages/estimate','POST /:id/driver-operations/wages','POST /:id/driver-operations/wages/:recapId/void','POST /:id/driver-operations/wages/:recapId/payment-request','POST /:id/driver-operations/wages/:recapId/payments','POST /:id/driver-bons/:bonId/cost'];
 const journeys=routerPaths('journeys'),bills=routerPaths('blRegister');
 assert(!journeys.includes('POST /:id/operational-costs'),'shared cost writes are retired');
 assert(journeys.includes('GET /:id/costs'));
 for(const endpoint of retired)assert(!journeys.includes(endpoint),'retired endpoint still mounted: '+endpoint);
 assert(!bills.includes('POST /:id/driver-bons/:bonId/cost'));
 for(const endpoints of [journeys,bills])for(const endpoint of ['GET /:id/driver-operations','POST /:id/driver-operations/works','PUT /:id/driver-operations/works/:workId','POST /:id/driver-operations/wages/preview'])assert(endpoints.includes(endpoint),endpoint);
 assert(bills.includes('POST /:id/operational-costs'));
 assert(journeys.includes('POST /:id/driver-operations/works/:workId/dispatch'));
 assert(journeys.includes('GET /:id/driver-operations/works/:workId/dispatches/:dispatchId/pdf'));
});
test('all B/L operational costs record immediately without director access, preserving the exact bill and amount',async()=>{
 const jpt=require('../src/services/jpt'),writes=[],audits=[];
 const bill={id:'bill',jobId:'job',version:4,files:[]};
 const service=isolated('services/blWorkspace.js',{'@prisma/client':require('@prisma/client'),'./jpt':{...jpt,audit:async(...args)=>audits.push(args)},'./transport':{costFields:async()=>({costSource:'INTERNAL',costCategory:'OTHER',vendorId:null}),operatingCostTypeSnapshot:async()=>null},'./seaBills':{getBill:async(tx,jobId,id,version)=>{assert.equal(jobId,'job');assert.equal(id,'bill');assert.equal(version,4);}},'./blRegister':{get:async()=>bill}});
 const tx={jobCharge:{create:async({data})=>{writes.push(data);return {...data,id:'charge'};}},seaBill:{update:async args=>writes.push(args)}};
 for(const context of [{},{driverBonId:'historical-bon',driverRateSnapshot:{amount:'30.00'}}]){
  const result=await service.createCost(tx,{id:'staff'},'bill',{version:4,quantity:'2',unitPrice:'15',description:'Handling',unit:'JOB',vatIncluded:true,vatRate:'11',pph23Applicable:true},context);
  assert.equal(result.charge.status,'APPROVED');assert.equal(result.charge.actualAmount,'30.00');assert.equal(result.charge.tariffSnapshot.approvalPolicy,'NONE');assert.equal(result.charge.tariffSnapshot.billId,'bill');assert.equal(result.approval,null);assert.equal(result.version,5);assert.equal(result.charge.tariffSnapshot.line.vatIncluded,false);assert.equal(result.charge.tariffSnapshot.line.vatRate,null);assert.equal(result.charge.tariffSnapshot.line.pph23Applicable,false);
 }
 assert.equal(audits.length,2);assert(audits.every(args=>args[2]==='BL_OPERATIONAL_COST_RECORDED'));
});
test('Bonrate status no longer submits or verifies work for quota/payroll but cancellation preserves historical state',async()=>{
 const operations=require('../src/services/driverOperations'),before={id:'work',status:'DRAFT',rateType:'RB',containerKey:'C',recordingPolicy:'POST_DELIVERY',billId:'bill',reason:null};
 for(const status of ['SUBMITTED','VERIFIED','REJECTED'])await assert.rejects(operations.transition(new Proxy({},{get(){throw new Error('obsolete status touched storage');}}),{id:'staff'},'journey','work',{status,version:1}),error=>error.status===410);
 const historical={budgets:[{containerKey:'C',rb:0,rk:0,lockedAt:'old'}],quotaRequests:[{id:'old',status:'SUBMITTED'}],recaps:[{id:'recap',voidedAt:'old'}],works:[before],archivedDispatches:[{id:'pdf',pdfBase64:'immutable'}]};
 const row={id:'journey',number:'J',version:1,data:{driverOperations:structuredClone(historical)},files:[],bills:[{id:'bill',registerData:{}}]},writes=[];
 const service=isolated('services/driverOperations.js',{'./jpt':require('../src/services/jpt'),'./journeys':{get:async()=>row,mutable:()=>{}},'./driverTariffs':{key:v=>v},'./registerLifecycle':{isTrashed:()=>false},'./driverDeliveries':{assertMutableSources:()=>{}},'./blOperationalCosts':{syncWork:async()=>{}}});
 const reads=[],tx={jobCharge:{findMany:async query=>{reads.push(query);return [];}},shippingJourney:{update:async({data})=>writes.push(data)},activityLog:{create:async()=>{}}};
 const result=await service.transition(tx,{id:'staff'},'journey','work',{version:1,status:'CANCELLED',reason:'Input duplicate'});
 assert.deepEqual(reads,[{where:{OR:[{tariffKey:'OPS_WORK:work'},{tariffSnapshot:{path:['workId'],equals:'work'}},{tariffSnapshot:{path:['driverPayrollSnapshot','workIds'],array_contains:['work']}}]},include:{payments:true,invoiceItem:true}}]);
 assert.equal(result.status,'CANCELLED');assert.equal(writes.length,1);for(const field of ['budgets','quotaRequests','recaps','archivedDispatches'])assert.deepEqual(writes[0].data.driverOperations[field],historical[field]);
});
function cancellationFixture(){
 const work={id:'work',billId:'bill',status:'VERIFIED',recordingPolicy:'POST_DELIVERY',economicPurpose:'COMPANY_REVENUE',revenue:{chargeId:'historical-root'},operationalCost:{chargeId:'cost-root'},dispatches:[{id:'pdf',pdfBase64:'immutable-original',sha256:'unchanged'}]};
 const row={id:'journey',number:'J',version:1,data:{driverOperations:{works:[work],recaps:[],budgets:[{lockedAt:'historical'}]}},files:[],bills:[{id:'bill',jobId:'job',registerData:{}}]};
 const charge=id=>({id,kind:'REVENUE',status:'VOID',jobId:'job',tariffKey:null,payments:[],invoiceItem:null,tariffSnapshot:{source:'BONRATE',type:'BONRATE_REVENUE',economicPurpose:'COMPANY_REVENUE',billId:'bill',journeyId:'journey',workId:'work'}});
 const charges=[charge('historical-root'),charge('cost-root'),{...charge('current-root'),tariffKey:'OPS_WORK:work'}],reads=[],writes=[],job={id:'job',status:'ACTIVE',seaBills:[],journeyCosts:[]};
 const tx={jobOrder:{findUnique:async({where})=>{assert.equal(where.id,'job');return job;}},jobCharge:{findMany:async query=>{
  reads.push(query);assert.deepEqual(query.include,{payments:true,invoiceItem:true});
  assert.equal(Object.hasOwn(query.where,'status'),false,'Financial root reads cannot filter out retired charge statuses');
  const roots=query.where.OR;
  assert(roots.some(r=>r.tariffKey==='OPS_WORK:work'));assert.deepEqual(roots.filter(r=>Object.hasOwn(r,'id')).map(r=>r.id),[work.revenue?.chargeId,work.operationalCost?.chargeId].filter(Boolean),'Persisted charge IDs must be read independently');
  assert(roots.some(r=>r.tariffSnapshot?.path.join('.')==='workId'));assert(roots.some(r=>r.tariffSnapshot?.path.join('.')==='driverPayrollSnapshot.workIds'));
  return charges;
 }},shippingJourney:{update:async args=>writes.push(args)},activityLog:{create:async args=>writes.push(args)}};
 const service=isolated('services/driverOperations.js',{'./jpt':require('../src/services/jpt'),'./journeys':{get:async()=>row,mutable:()=>{}},'./driverTariffs':{key:v=>v},'./registerLifecycle':require('../src/services/registerLifecycle'),'./driverDeliveries':require('../src/services/driverDeliveries'),'./blOperationalCosts':{syncWork:async()=>{}}});
 return {work,row,charges,reads,writes,job,call:()=>service.transition(tx,{id:'staff',role:'ADMIN'},'journey','work',{version:1,status:'CANCELLED',reason:'Duplicate'})};
}
for(const mode of ['payment','invoice','missing-revenue-root','missing-cost-root','malformed-root','foreign-job','foreign-bill','foreign-work','foreign-journey','wrong-kind','wrong-purpose','wrong-key','payroll-snapshot','legacy-bon','payroll-id','payroll-recap','payroll-lines','archived-source','closed-job'])test('cancellation rejects protected financial/source root without writes: '+mode,async()=>{
 const f=cancellationFixture(),charge=f.charges[0];
 if(mode==='payment')charge.payments=[{id:'payment',amount:'100.00'}];if(mode==='invoice')charge.invoiceItem={id:'invoice-item'};
 if(mode==='missing-revenue-root')f.charges.splice(0,1);if(mode==='missing-cost-root')f.charges.splice(1,1);if(mode==='malformed-root')f.work.revenue.chargeId={id:'historical-root'};
 if(mode==='foreign-job')charge.jobId='foreign';if(mode==='foreign-bill')charge.tariffSnapshot.billId='foreign';if(mode==='foreign-work')charge.tariffSnapshot.workId='foreign';if(mode==='foreign-journey')charge.tariffSnapshot.journeyId='foreign';
 if(mode==='wrong-kind')charge.kind='COST';if(mode==='wrong-purpose')delete charge.tariffSnapshot.economicPurpose;if(mode==='wrong-key')charge.tariffKey='OPS_WORK:foreign';
 if(mode==='payroll-snapshot')charge.tariffSnapshot.driverPayrollSnapshot={workIds:['work']};if(mode==='legacy-bon')charge.tariffSnapshot.driverBonId='old-bon';
 if(mode==='payroll-id')f.work.payrollId='payroll';if(mode==='payroll-recap')f.row.data.driverOperations.recaps=[{id:'payroll',voidedAt:'old',workIds:['work']}];if(mode==='payroll-lines')f.row.data.driverOperations.recaps=[{id:'payroll',lines:[{workId:'work'}]}];
 if(mode==='archived-source')f.row.bills[0].archivedAt='old';if(mode==='closed-job')f.job.status='CLOSED';
 const before=structuredClone({row:f.row,charges:f.charges});
 await assert.rejects(f.call,error=>error.status===409,mode);
 assert.deepEqual(f.writes,[]);assert.deepEqual({row:f.row,charges:f.charges},before);
 if(!mode.startsWith('payroll-')||mode==='payroll-snapshot')assert.equal(f.reads.length,1);
});
test('cancellation preserves historical documents and roots after resolving both metadata IDs and the current key',async()=>{
 const f=cancellationFixture(),before=structuredClone(f.row.data.driverOperations),charges=structuredClone(f.charges),result=await f.call();
 assert.equal(result.status,'CANCELLED');assert.equal(f.reads.length,1);assert.equal(f.writes.length,2);assert.deepEqual(f.charges,charges);
 const saved=f.writes[0].data.data.driverOperations;
 for(const key of ['dispatches','revenue','operationalCost'])assert.deepEqual(saved.works[0][key],before.works[0][key]);assert.deepEqual(saved.budgets,before.budgets);assert.deepEqual(saved.recaps,before.recaps);
});
test('overview and lifecycle ignore retired approval queues while retaining historical transaction locks',async()=>{
 const row={id:'j',version:1,data:{driverOperations:{works:[{id:'old',status:'SUBMITTED'}],quotaRequests:[{id:'q'}]}},bills:[],sharedJobId:'shared'};
 const jpt=require('../src/services/jpt'),journeys={get:async()=>row,summary:()=>({}),list:async()=>({data:[],total:0}),include:()=>({}),packingSources:async(tx,row)=>row};
 const lifecycle=isolated('services/journeyLifecycle.js',{'./jpt':jpt,'./journeys':journeys,'./shipmentTrashGuards':require('../src/services/shipmentTrashGuards'),'./shipmentTrash':{context:async()=>({blockers:[]})},'./registerLifecycle':{isTrashed:()=>false},'./driverOperations':require('../src/services/driverOperations')});
 const job={id:'shared',status:'BOOKED',_count:{seaBills:0},charges:[],payments:[],invoices:[],approvals:[]},user={id:'staff',role:'ADMIN'};
 const tx={jobOrder:{findUnique:async()=>job},shippingJourney:{findMany:async()=>[]},directorApproval:{count:async()=>1}};
 const ctx=await lifecycle.context(tx,user,'j');assert.equal(ctx.canDelete,true);assert.deepEqual(ctx.blockers,[]);
 for(const field of ['payments','invoices']){
  job[field]=[{status:'APPROVED'}];assert.equal((await lifecycle.context(tx,user,'j')).canDelete,false,field);job[field]=[];
 }
 job.charges=[{id:'recorded',jobId:'shared',status:'APPROVED',payments:[],invoiceItem:null,tariffSnapshot:{driverBonId:'old-bon'}}];job.approvals=[{status:'SUBMITTED'},{status:'APPROVED'}];assert.equal((await lifecycle.context(tx,user,'j')).canDelete,true);
 row.data.driverOperations.recaps=[{id:'payroll'}];assert.equal((await lifecycle.context(tx,user,'j')).canDelete,false);
 const overview=isolated('services/journeyOverview.js',{'./registerLifecycle':{isTrashed:()=>false},'./jpt':jpt,'./journeys':journeys});
 const dashboard=await overview.dashboard(tx);assert.equal(dashboard.tasks.pendingApprovals,undefined);
 const facts=isolated('services/journeyOverview.js',{'./registerLifecycle':{isTrashed:()=>false},'./jpt':jpt,'./voyagePacking':{outputStatus:()=>({})}}).facts(row);
 assert.equal(Object.hasOwn(facts,'pendingBons'),false,'retired submission counter is absent rather than renamed or zero-filled');
 assert.equal(Object.hasOwn(dashboard.tasks,'pendingBons'),false); assert.equal(Object.hasOwn(dashboard.tasks,'pendingApprovals'),false);
 const readOps=isolated('services/driverOperations.js',{'./jpt':jpt,'./journeys':{...journeys,documents:async()=>({data:[]}),summary:()=>({containers:[]})},'./driverTariffs':{key:v=>v},'./registerLifecycle':{isTrashed:()=>false},'./driverDeliveries':{activeBills:()=>[],billIds:()=>[]}});
 row.data.driverOperations.recaps=[];row.data.driverOperations.works=[];row.data.driverOperations.quotaRequests=[{id:'historical',approvalId:'old',status:'SUBMITTED'}];
 const historical=structuredClone(row.data);const result=await readOps.list({},'j');assert.deepEqual(result.quotaRequests,historical.driverOperations.quotaRequests);assert.deepEqual(row.data,historical);
});
test('retired payroll/quota service mutations fail closed before reading or writing historical data',async()=>{
 const operations=require('../src/services/driverOperations');
 for(const name of ['setBudget','quotaRequest','reviewLegacy','wageEstimate','createWage','voidWage','paymentRequest','recordWagePayment'])assert.equal(operations[name],undefined,name+' remains active');
 // The inactive director dispatcher is deleted: no compatibility mutation exports remain.
 const forbidden=new Proxy({},{get(){throw new Error('retired workflow touched storage');}});
 for(const name of ['quotaContext','approveQuota'])assert.equal(operations[name],undefined,name);
});
