const test=require('node:test'),assert=require('node:assert/strict');
const ops=require('../src/services/driverOperations');
test('container allowance counts trips across drivers and B/Ls, never goods rows or photos',()=>{
 const data={works:[{id:'a',containerKey:'C1',status:'SUBMITTED',rateType:'RB',items:[1,2,3],evidenceFileIds:['1','2']},{id:'b',containerKey:'C1',status:'VERIFIED',rateType:'RB',driverName:'Other'},{id:'c',containerKey:'C1',status:'DRAFT',rateType:'RB'},{id:'d',containerKey:'C1',status:'CANCELLED',rateType:'RK'},{id:'e',containerKey:'C2',status:'VERIFIED',rateType:'RB'}]};
 assert.deepEqual(ops.usage(data,'C1'),{rb:2,rk:0});
 assert.deepEqual(ops.usage(data,'C1','a'),{rb:1,rk:0});assert.equal(ops.checkCapacity,undefined);
});
test('legacy draft retains incomplete data; submission requires actual goods and delivery evidence',()=>{
 const row={id:'j',vesselName:'Vessel',voyageNumber:'1',files:[{id:'proof',filename:'p'}],bills:[]};const draft=ops.normalizeWork({items:[],evidenceFileIds:[],rateType:'RK'},row,{});assert.match(draft.number,/^BON-SCMU-/);assert.equal(draft.rateType,'RK');assert.equal(draft.status,'DRAFT');assert.throws(()=>ops.ready(draft));
 assert.throws(()=>ops.normalizeWork({items:[],receivedDate:'2026-02-30'},row));assert.throws(()=>ops.normalizeWork({items:[],evidenceFileIds:['foreign']},row));assert.throws(()=>ops.normalizeWork({items:[{collyCount:-1}]},row));assert.throws(()=>ops.normalizeWork({items:[],containerNumber:'unknown'},row));
});
test('work, quota and wage evidence remain referenced, including cancelled historical work',()=>{
 const data={works:[{evidenceFileIds:['receipt'],status:'CANCELLED'}],quotaRequests:[{evidenceFileIds:['instruction']}],paymentRequests:[{evidenceFileIds:['transfer']}]};for(const id of ['receipt','instruction','transfer'])assert(ops.references(data,id));assert(!ops.references(data,'unrelated'));
});
function workFixture(){
 const row={id:'j',number:'PGR-1',version:1,data:{},files:['DELIVERY_RECEIPT','POD','SUPPORTING','PAYMENT_PROOF','FINAL','PACKING_LIST','INTERNAL_PACKING_RECAP','MANIFEST'].map(category=>({id:category,category,filename:category+'.txt',originalName:category+'.txt'})),bills:[{id:'bill',billNumber:'BL1',containers:[{number:'CONT1',size:'20',seal:'S'}],registerData:{},files:[],allocations:[]}]},writes=[],logs=[];
 const tx={shippingJourney:{findUnique:async()=>row,update:async({data})=>{writes.push(data);if(data.data)row.data=structuredClone(data.data);row.version+=data.version?.increment||0;return row;}},activityLog:{create:async({data})=>{logs.push(data);return data;}}};
 const work={containerNumber:'CONT1',driverName:'Driver',vehicleNumber:'PA1234',origin:'Port',destination:'Warehouse',rateType:'RB',receivedDate:'2026-01-02',receiptReference:'REC1',items:[{owner:'Owner',collyCount:2,collyType:'BOX',goodsType:'Goods'}],evidenceFileIds:['DELIVERY_RECEIPT']};
 return {row,tx,writes,logs,work};
}
test('work save accepts POD and preserves grandfathered evidence through save and reload',async()=>{
 const f=workFixture();f.row.data.driverOperations={works:[{...ops.normalizeWork(f.work,f.row,{}),id:'legacy'}]};const saved=await ops.saveWork(f.tx,{id:'staff'},'j','legacy',{version:1,work:{...f.work,evidenceFileIds:['POD']}});assert.deepEqual(saved.evidenceFileIds,['POD']);
 // Old linked generic evidence remains usable, but cannot be added to another work.
 f.row.data.driverOperations.works[0].evidenceFileIds=['SUPPORTING','MANIFEST'];f.row.data.driverOperations.works[0].identityPolicy=null;
 const edited=await ops.saveWork(f.tx,{id:'staff'},'j',saved.id,{version:2,work:{...f.work,evidenceFileIds:undefined}});assert.deepEqual(edited.evidenceFileIds,['SUPPORTING','MANIFEST']);
 f.row.data.driverOperations.budgets=[{containerKey:'CONT1',number:'CONT1',size:'20',rb:2,rk:1}];
 const reload=(await ops.list(f.tx,'j')).works.find(w=>w.id===saved.id);assert.deepEqual(reload.evidenceFileIds,['SUPPORTING','MANIFEST']);assert.equal(reload.status,'DRAFT');
 for(const category of ['FINAL','PACKING_LIST','INTERNAL_PACKING_RECAP','SUPPORTING','MANIFEST','PAYMENT_PROOF']){
  const g=workFixture();await assert.rejects(ops.saveWork(g.tx,{id:'staff'},'j',null,{version:1,work:{...g.work,evidenceFileIds:[category]}}));assert.equal(g.writes.length,0);
 }
});
test('list derives evidence readiness and bill links without persisting workflow changes, including aliased legacy proofs',async()=>{
 const f=workFixture(),base=ops.normalizeWork(f.work,f.row,{});
 f.row.bills[0].files=[{id:'canonical',filename:'legacy.txt',originalName:'Legacy proof',category:'SUPPORTING'}];
 f.row.bills[0].document={id:'hidden-legacy',filename:'legacy.txt',originalName:'Legacy proof'};
 const rows=[
  {...base,id:'missing',evidenceFileIds:[]},
  {...base,id:'deleted',evidenceFileIds:['gone']},
  {...base,id:'incomplete',destination:null},
  {...base,id:'ready'},
  {...base,id:'rejected',status:'REJECTED'},
  {...base,id:'submitted',status:'SUBMITTED'},
  {...base,id:'verified',status:'VERIFIED'},
  {...base,id:'payroll',payrollId:'recap'},
  {...base,id:'cancelled',status:'CANCELLED'},
  {...base,id:'legacy',evidenceFileIds:['hidden-legacy']},
  {...base,id:'mixed',evidenceFileIds:['DELIVERY_RECEIPT','gone']}
 ];
 f.row.data.driverOperations={works:rows};const before=structuredClone(f.row);
 const result=await ops.list(f.tx,'j'),statuses=Object.fromEntries(result.works.map(w=>[w.id,w.evidenceStatus]));
 assert.deepEqual(statuses,{missing:'MISSING',deleted:'MISSING',incomplete:'UPLOADED',ready:'READY',rejected:'READY',submitted:'IN_BON',verified:'IN_BON',payroll:'IN_BON',cancelled:'UPLOADED',legacy:'READY',mixed:'UPLOADED'});
 assert.deepEqual(result.works.find(w=>w.id==='ready').billIds,['bill']);assert.deepEqual(f.row,before);assert.equal(f.writes.length,0);
 const legacy=result.files.find(file=>file.evidenceIds?.includes('hidden-legacy'));assert(legacy);assert.equal(legacy.filename,undefined);assert(legacy.evidenceIds.includes('canonical'));
 const edited=await ops.saveWork(f.tx,{id:'staff'},'j','legacy',{version:1,work:{...f.work,evidenceFileIds:['hidden-legacy']}});assert.deepEqual(edited.evidenceFileIds,['hidden-legacy']);
 assert.equal(f.row.data.driverOperations.works.find(w=>w.id==='legacy').evidenceStatus,undefined);
});
test('readiness tolerates incomplete legacy fields and cannot be spoofed by persisted or submitted derived values',async()=>{
 const f=workFixture(),base=ops.normalizeWork(f.work,f.row,{});
 f.row.data.driverOperations={works:[{...base,id:'legacy-incomplete',items:undefined,evidenceStatus:'READY'}]};
 const result=await ops.list(f.tx,'j');assert.equal(result.works[0].evidenceStatus,'UPLOADED');
 const saved=await ops.saveWork(f.tx,{id:'staff'},'j','legacy-incomplete',{version:1,work:{...f.work,evidenceStatus:'IN_BON',billIds:['foreign']}});assert.equal(saved.evidenceStatus,undefined);assert.equal(saved.billIds,undefined);assert.equal(saved.status,'DRAFT');
});
test('actual work saves reject stale, archived and trashed parents; verification stays retired',async()=>{
 for(const closed of ['stale','archivedAt','deletedAt']){
  const f=workFixture(),work={...ops.normalizeWork(f.work,f.row,{}),id:'work'};f.row.data.driverOperations={works:[work]};if(closed!=='stale')f.row[closed]=new Date();
  await assert.rejects(ops.saveWork(f.tx,{id:'staff'},'j','work',{version:closed==='stale'?2:1,work:f.work}),e=>e.status===409);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
 const f=workFixture(),work={...ops.normalizeWork(f.work,f.row,{}),id:'work'};f.row.data.driverOperations={works:[work]};
 await assert.rejects(ops.transition(f.tx,{id:'staff'},'j','work',{version:1,status:'VERIFIED',proofChecked:true}),e=>e.status===410);assert.equal(f.writes.length,0);
 assert.throws(()=>ops.ready({...work,evidenceFileIds:undefined}),e=>e.status===422);
});
test('retired quota and payment writers are absent while historical evidence remains referenced',async()=>{
 const f=workFixture();f.row.data.driverOperations={works:[],quotaRequests:[{id:'quota',status:'SUBMITTED',evidenceFileIds:['MANIFEST']}],paymentRequests:[{approvalId:'legacy-approval',recapId:'recap',evidenceFileIds:['PAYMENT_PROOF']}]};const before=structuredClone(f.row);
 for(const name of ['setBudget','quotaRequest','paymentRequest','recordWagePayment','createWage','wageEstimate','wageSelection'])assert.equal(Object.hasOwn(ops,name),false,name);
 for(const id of ['MANIFEST','PAYMENT_PROOF'])assert(ops.references(ops.state(f.row),id));assert.deepEqual(f.row,before);assert.equal(f.writes.length,0);
});

test('save and dispatch reject stale selected B/L ownership even when another active B/L retains the container',async()=>{
 for(const action of ['save','dispatch'])for(const change of ['detached','trashed','container-removed']){
  const f=workFixture(),work={...ops.normalizeWork({...f.work,billId:'bill'},f.row,{}),id:'work',status:'DRAFT'};
  f.row.bills.push({...structuredClone(f.row.bills[0]),id:'other',billNumber:'BL2'});
  if(change==='detached')f.row.bills.shift();
  if(change==='trashed')f.row.bills[0].registerData.trash={deletedAt:'2026-01-03'};
  if(change==='container-removed')f.row.bills[0].containers=[];
  f.row.data.driverOperations={works:[work],budgets:[{containerKey:'CONT1',number:'CONT1',size:'20',rb:2,rk:1}]};
  f.tx.company={findUnique:async({where})=>({id:where.id,name:'SCMU',isInternal:true,isActive:true})};await assert.rejects(action==='save'?ops.saveWork(f.tx,{id:'staff'},'j','work',{version:1,work}):require('../src/services/driverDispatch').issueJourney(f.tx,{id:'staff',role:'ADMIN'},'j','work',{version:1,documentType:'DELIVERY_NOTE',taskDate:'2026-01-02',confirmed:true}),e=>action==='dispatch'?e.status===410:[409,422].includes(e.status)&&/B\/L/.test(e.message));
  assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);assert.equal(work.status,'DRAFT');
 }
});
test('readiness rechecks current container identity and selected B/L ownership without changing historical in-bon state',async()=>{
 for(const change of ['detached','trashed','container-removed','size-changed','container-gone']){
  const f=workFixture(),base=ops.normalizeWork({...f.work,billId:'bill'},f.row,{});
  f.row.data.driverOperations={works:[{...base,id:'draft'},{...base,id:'rejected',status:'REJECTED'},{...base,id:'submitted',status:'SUBMITTED'},{...base,id:'verified',status:'VERIFIED'}]};
  if(change==='detached')f.row.bills[0].id='other';
  if(change==='trashed'){f.row.bills.push({...structuredClone(f.row.bills[0]),id:'other'});f.row.bills[0].registerData.trash={deletedAt:'2026-01-03'};}
  if(change==='container-removed'){f.row.bills.push({...structuredClone(f.row.bills[0]),id:'other'});f.row.bills[0].containers=[];}
  if(change==='size-changed')f.row.bills[0].containers[0].size='40';
  if(change==='container-gone')f.row.bills[0].containers=[];
  const before=structuredClone(f.row),result=await ops.list(f.tx,'j');
  assert.deepEqual(result.works.map(w=>w.evidenceStatus),['UPLOADED','UPLOADED','IN_BON','IN_BON'],change);assert.deepEqual(f.row,before);assert.equal(f.writes.length,0);
 }
});
test('current selected B/L and unscoped legacy work remain ready and save with shared receipt attachments',async()=>{
 const f=workFixture(),base=ops.normalizeWork(f.work,f.row,{});
 f.row.data.driverOperations={works:[{...base,id:'selected',billId:'bill'},{...base,id:'unscoped',receiptReference:'REC2'}],budgets:[{containerKey:'CONT1',number:'CONT1',size:'20',rb:2,rk:1}]};
 assert.deepEqual((await ops.list(f.tx,'j')).works.map(w=>w.evidenceStatus),['READY','READY']);
 await ops.saveWork(f.tx,{id:'staff'},'j','selected',{version:1,work:f.row.data.driverOperations.works[0]});
 await ops.saveWork(f.tx,{id:'staff'},'j','unscoped',{version:2,work:f.row.data.driverOperations.works[1]});
 assert.equal(f.writes.length,2);
});
test('historical payment proofs and policy survive unrelated work edits without creating approvals or payments',async()=>{
 for(const category of ['DELIVERY_RECEIPT','POD','SUPPORTING','PAYMENT_PROOF','FINAL','PACKING_LIST','INTERNAL_PACKING_RECAP','MANIFEST'])for(const policy of [undefined,'PAYMENT_PROOF']){
  const f=workFixture(),work={...ops.normalizeWork(f.work,f.row,{}),id:'legacy'};const request={approvalId:'historic-approval',recapId:'recap',paymentId:'historic-payment',paidAt:'2026-01-02',evidenceFileIds:[category]};if(policy)request.evidencePolicy=policy;
  f.row.data.driverOperations={works:[work],paymentRequests:[request],recaps:[{id:'recap',chargeId:'historic-charge',amount:'100.00'}]};const history=structuredClone(f.row.data.driverOperations);for(const model of ['jobPayment','directorApproval','jobCharge'])f.tx[model]=new Proxy({findMany:async()=>[]},{get(target,key){if(key==='findMany')return target.findMany;assert.fail('Historical edits must not mutate financial records');}});
  await ops.saveWork(f.tx,{id:'staff'},'j','legacy',{version:1,work:{...work,notes:'Unrelated edit'}});await ops.list(f.tx,'j');assert.deepEqual(f.row.data.driverOperations.paymentRequests,history.paymentRequests);assert.deepEqual(f.row.data.driverOperations.recaps,history.recaps);assert(ops.references(ops.state(f.row),category));assert.equal(f.writes.length,1);
 }
});
test('retired verification denies before reading even missing or stale evidence and ownership',async()=>{
 for(const status of ['SUBMITTED','VERIFIED','REJECTED']){let reads=0;const tx=new Proxy({},{get(){reads++;throw Error('Retired flow reached storage');}});await assert.rejects(ops.transition(tx,{id:'staff',role:'SUPER_ADMIN'},'missing','missing',{version:0,status,proofChecked:true}),e=>e.status===410);assert.equal(reads,0);}
});
test('historical RB and RK usage remains readable without a retired capacity mutation helper',()=>{
 const data={works:Array.from({length:6},(_,i)=>({id:String(i),containerKey:'C40',status:'VERIFIED',rateType:'RB'}))};assert.deepEqual(ops.usage(data,'C40'),{rb:6,rk:0});assert.equal(ops.checkCapacity,undefined);assert.deepEqual(ops.usage(data,'OTHER'),{rb:0,rk:0});
});
