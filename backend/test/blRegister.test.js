const test = require('node:test');
const assert = require('node:assert/strict');
const sea = require('../src/services/seaBills');
const register = require('../src/services/blRegister');
function store() {
 const state={jobs:[],shipments:[],bills:[],documents:[],logs:[]};
 const model=key=>({create:async({data})=>{const row={id:key+state[key].length,version:1,files:[],allocations:[],history:[],contentVersion:1,internalStatus:'SEA_UNCHECKED',releaseStatus:'SEA_RELEASE_PENDING',...data};state[key].push(row);return row},findUnique:async({where})=>state[key].find(x=>x.id===where.id),findFirst:async({where})=>state[key].find(x=>Object.entries(where).every(([k,v])=>typeof v==='object'?v.equals ? String(x[k]).toLowerCase()===v.equals.toLowerCase():true:x[k]===v)),findMany:async()=>state[key],update:async({where,data})=>{const row=state[key].find(x=>x.id===where.id);for(const [k,v] of Object.entries(data))row[k]=v&&v.increment?row[k]+v.increment:v;return row}});
 const tx={jobOrder:model('jobs'),shipment:model('shipments'),seaBill:model('bills'),jobDocument:model('documents'),activityLog:model('logs'),packingList:{findMany:async()=>[]},seaBillCargo:{findMany:async()=>[]},seaBillRevision:{create:async()=>({})},company:{findUnique:async()=>({id:'scmu',isInternal:true,isActive:true,name:'SCMU'})}};
 const find=tx.seaBill.findUnique; tx.seaBill.findUnique=async q=>{const row=await find(q);if(row){row.shipment=state.shipments.find(x=>x.id===row.shipmentId);row.job=state.jobs.find(x=>x.id===row.jobId);row.allocations=[];}return row};
 tx.seaBill.findFirst=async({where})=>{if(typeof where.id==='string')return tx.seaBill.findUnique({where});if(where.registerNumber)return state.bills.find(x=>x.registerNumber===where.registerNumber);assert(where.billNumber?.equals,'Unexpected B/L predicate');return state.bills.find(x=>x.id!==where.id?.not&&!x.registerData?.trash?.deletedAt&&x.billNumber?.toLowerCase()===where.billNumber.equals.toLowerCase());};
 return {tx,state};
}
test('one-form BL creation persists real linked receiving job, pending sea leg, document and operations; rejects duplicates before writes',async()=>{
 const {tx,state}=store(); const body={billNumber:'BL-1',carrierName:'SPIL',containers:[{number:'AB',size:'21'}],register:{customerName:'Owner'}};
 const result=await register.create(tx,{id:'staff'},body);
 assert.equal(result.jobId,state.jobs[0].id);assert.equal(result.shipmentId,state.shipments[0].id);assert.equal(result.containers[0].size,'21');assert.ok(result.registerNumber);
 assert.equal(state.jobs[0].jobType,'RECEIVER');assert.equal(state.shipments[0].mode,'SEA');assert.equal(state.shipments[0].status,'PENDING');assert.equal(state.shipments[0].carrierId,undefined);
 assert.equal(state.documents.length,1);assert.equal(result.internalStatus,'SEA_UNCHECKED');assert.equal(result.releaseStatus,'SEA_RELEASE_PENDING');assert.equal(result.receiptStatus,'SEA_NOT_RECEIVED');
 await assert.rejects(register.create(tx,{id:'staff'},body),/already/);assert.equal(state.jobs.length,1);
 const draft=await register.create(tx,{id:'staff'},{containers:[]});assert.equal(draft.billNumber,null);assert.equal(draft.registerIdentity,null);assert.equal(draft.workflow.matching,undefined);assert.equal(state.jobs.length,2);
});
test('new manual and reviewed B/Ls inherit their selected journey origin without rewriting historical children',async()=>{
 const {tx,state}=store(),user={id:'staff',role:'ADMIN'},journeys=require('../src/services/journeys'),batch=require('../src/services/documentBatch'),before={id:'same-journey',version:1,period:'2026',data:{origin:'Surabaya'},files:[],bills:[]};
 tx.shippingJourney={findUnique:async()=>before,update:async()=>{before.version++;return before;}};
 const old={id:'old-bill',journeyId:before.id,portOfLoading:'Makassar',registerData:{},files:[],allocations:[],containers:[]};before.bills.push(old);
 const manual=await register.create(tx,user,{journeyId:before.id});assert.equal(manual.portOfLoading,'Surabaya');
 const session={id:'synthetic-upload',createdById:user.id,expiresAt:new Date(Date.now()+60000),mimeType:'application/pdf',filename:'synthetic-jr.pdf',originalName:'Synthetic B/L.pdf',hash:'synthetic',size:1,extracted:{batch:true,parser:'TEST',fields:{portOfLoading:'PDF DIFFERENT'}}};
 tx.bLImportSession={findUnique:async({where})=>{assert.equal(where.id,session.id);return session;},update:async({where,data})=>{assert.equal(where.id,session.id);Object.assign(session,data);return session;}};
 tx.seaBill.findMany=async({where})=>{assert(where.AND&&where.OR,'Expected a B/L target lookup');return [];};
 tx.seaBillFile={findMany:async()=>[],create:async({data})=>{const file={id:'uploaded-file',...data};state.bills.find(b=>b.id===data.billId).files.push(file);return file;}};
 const upload=await batch.commit(tx,user,{sessionId:session.id,journeyId:before.id,confirmed:true,documentType:'BILL_OF_LADING',action:'CREATE',fields:{billNumber:'NEW-REVIEWED',portOfLoading:'PDF DIFFERENT'}});
 const reviewed=await register.get(tx,upload.createdBillIds[0]);
 assert.equal(reviewed.portOfLoading,'Surabaya');assert.equal(reviewed.registerData.blSourceData.originalFields.portOfLoading,'PDF DIFFERENT');assert.equal(reviewed.registerData.blSourceData.reviewedFields.portOfLoading,'PDF DIFFERENT');
 const fresh=await register.create(tx,user,{portOfLoading:'DOCUMENT ORIGIN'},{newJourney:journeys.present(before)});assert.equal(fresh.portOfLoading,'Surabaya');
 assert.deepEqual(state.jobs.map(job=>job.originCity),['Surabaya','Surabaya','Surabaya']);
 assert.deepEqual(state.shipments.map(shipment=>shipment.originCity),['Surabaya','Surabaya','Surabaya']);
 assert.equal(old.portOfLoading,'Makassar');
 before.data.origin=null;
 const distinct=await register.create(tx,user,{journeyId:before.id,portOfLoading:'Ambon'});assert.equal(distinct.portOfLoading,'Ambon');
 before.data.origin='Surabaya';
 const later=await register.create(tx,user,{journeyId:before.id});assert.equal(later.portOfLoading,'Surabaya');
 assert.equal(distinct.portOfLoading,'Ambon');
});
test('operations update is optimistic, audited, keyed by container number and does not invalidate matched BL',async()=>{
 const {tx,state}=store();let row=await register.create(tx,{id:'staff'},{billNumber:'B',containers:[{number:'A',size:'20'},{number:'B',size:'40'}]});
 const stored=state.bills[0];stored.internalStatus='SEA_MATCHED';stored.releaseStatus='SEA_RELEASE_CONFIRMED';
 row=await register.update(tx,{id:'staff'},row.id,{version:1,containers:[{number:'B',status:'DOORING'},{number:'A'}]});
 assert.equal(row.version,2);assert.equal(row.containers[0].size,'40');assert.equal(row.containers[0].status,'DOORING');assert.equal(row.internalStatus,'SEA_MATCHED');assert.equal(row.releaseStatus,'SEA_RELEASE_CONFIRMED');
 await assert.rejects(register.update(tx,{id:'staff'},row.id,{version:1,notes:'stale'}),/changed/);
 state.jobs[0].status='CLOSED';await assert.rejects(register.update(tx,{id:'staff'},row.id,{version:2,notes:'locked'}),/closed/);
});
test('register list builds bounded server pagination and filters with full filtered summary',async()=>{
 let options;const tx={seaBill:{count:async()=>3,findMany:async args=>{options=args;return []}},$queryRaw:async()=>[]};
 const result=await register.list(tx,{page:'2',limit:'2',search:'box',month:'2026-10',vessel:'vessel',port:'port',status:'DOORING'});
 assert.equal(result.total,3);assert.equal(result.totalPages,2);assert.equal(options.skip,2);assert.equal(options.take,2);assert.ok(result.summary);assert.match(JSON.stringify(options.where),/vessel/);
 await assert.rejects(register.list(tx,{month:'2026-13'}),/Month/);await assert.rejects(register.list(tx,{limit:'0'}),/Limit/);
});
test('partial container saves retain seal and operations by number, never array position',()=>{
 const before={containers:[{number:'A',seal:'sealA'},{number:'B',seal:'sealB'}],registerData:{containers:[{number:'A',size:'21',driverName:'Driver A'},{number:'B',size:'40',driverName:'Driver B'}]}};
 const result=register.normalize({containers:[{number:'B',status:'DOORING'},{number:'A'}]},before);
 assert.equal(result.containers[0].seal,'sealB');assert.equal(result.containers[0].driverName,'Driver B');assert.equal(result.containers[1].size,'21');
});
test('explicit charges record exact revenue and immutable snapshot without director or payments; replay cannot duplicate',async()=>{
 const {tx,state}=store();const bill=await register.create(tx,{id:'staff'},{billNumber:'CHARGE',containers:[{number:'A',size:'20'}]});
 const recorded=[];const tariff={id:'rate',code:'D20',description:'Dooring 20',category:'DOORING',size:'20',unit:'CONTAINER',unitPrice:'3750000',currency:'IDR',enabled:true,confirmationRequired:false,vatIncluded:true,vatRate:'1.1'};
 tx.jptTariff={findMany:async()=>[tariff]};tx.jobCharge={findFirst:async({where})=>recorded.find(x=>x.tariffKey===where.tariffKey),create:async({data})=>{const row={id:'charge'+recorded.length,...data};recorded.push(row);return row},findUnique:async({where})=>recorded.find(x=>x.id===where.id)};
 const forbidden=new Proxy({},{get(){assert.fail('direct charge must not access director approvals or payments');}});tx.directorApproval=forbidden;tx.payment=forbidden;
 const result=await register.charges(tx,{id:'staff'},bill.id,{version:1,tariffIds:['rate']});
 assert.equal(result.jobId,bill.jobId);assert.equal(recorded[0].status,'APPROVED');assert.equal(recorded[0].kind,'REVENUE');assert.equal(recorded[0].estimatedAmount.toFixed(2),'3750000.00');assert.equal(recorded[0].actualAmount.toFixed(2),'3750000.00');assert.equal(recorded[0].tariffSnapshot.approvalPolicy,'NONE');assert.deepEqual(result.approvals,[]);
 assert.equal(recorded[0].tariffSnapshot.billId,bill.id);assert.equal(recorded[0].tariffSnapshot.line.vatIncluded,false);assert.equal(recorded[0].tariffSnapshot.line.vatRate,null);
 const audit=state.logs.find(log=>log.action==='CHARGE_RECORDED');assert(audit);assert.equal(audit.metadata.chargeId,recorded[0].id);assert.equal(audit.metadata.seaBillId,bill.id);assert.equal(state.logs.some(log=>log.action==='CHARGE_PROPOSED'||log.action==='DIRECTOR_APPROVAL_SUBMITTED'),false);
 tariff.unitPrice='1';assert.equal(recorded[0].tariffSnapshot.line.unitPrice,'3750000.00');
 const previous=JSON.stringify({charges:recorded,logs:state.logs});
 await assert.rejects(register.charges(tx,{id:'staff'},bill.id,{version:1,tariffIds:['rate']}),/changed/);
 await assert.rejects(register.charges(tx,{id:'staff'},bill.id,{version:2,tariffIds:['rate']}),/already/);assert.equal(recorded.length,1);assert.equal(JSON.stringify({charges:recorded,logs:state.logs}),previous);
});
test('register reads retain each container return date without the retired job closure workflow',()=>{
 const bill={containers:[{number:'A'},{number:'B'}],registerData:{containers:[{number:'A',status:'EMPTY_RETURNED',emptyReturnedAt:'2026-10-01'},{number:'B',status:'STRIPPED',freeTimeUntil:'2020-01-01'}]}};
 const rows=register.normalize({},bill).containers;
 assert.equal(rows[0].status,'EMPTY_RETURNED');assert.equal(rows[1].status,'STRIPPED');assert.equal(rows[1].emptyReturnedAt,null);assert.match(rows[1].freeTimeUntil,/2020-01-01/);
});
test('legacy editor preserves operational extras when submitting only number and seal',async()=>{
 const {tx,state}=store();const row=await register.create(tx,{id:'staff'},{billNumber:'LEGACY',containers:[{number:'A',size:'21',driverName:'Driver'}]});
 state.bills[0].containers=[{number:'A',seal:'s',size:'21',driverName:'Driver'}];tx.seaBillCargo.deleteMany=async()=>({count:0});
 await sea.updateBill(tx,{id:'staff'},row.jobId,row.id,{version:1,containers:[{number:'A',seal:'s'}]});
 assert.equal(state.bills[0].containers[0].size,'21');assert.equal(state.bills[0].containers[0].driverName,'Driver');
});
test('identity changes use existing matched BL revision-note and invalidation protections',async()=>{
 const {tx,state}=store();const row=await register.create(tx,{id:'staff'},{billNumber:'IDENTITY',containers:[{number:'A',seal:'s'}]});const bill=state.bills[0];
 bill.approvedSnapshot=sea.contentSnapshot(bill);bill.internalStatus='SEA_MATCHED';bill.releaseStatus='SEA_RELEASE_CONFIRMED';
 tx.seaBillCargo.deleteMany=async()=>({count:0});
 await assert.rejects(register.update(tx,{id:'staff'},row.id,{version:1,consigneeName:'Changed'}),/Revision note/);
 assert.equal(bill.version,1);assert.equal(bill.internalStatus,'SEA_MATCHED');
 const saved=await register.update(tx,{id:'staff'},row.id,{version:1,consigneeName:'Changed',revisionNote:'Correct consignee from source'});
 assert.equal(saved.internalStatus,'SEA_UNCHECKED');assert.equal(saved.releaseStatus,'SEA_RELEASE_PENDING');assert.equal(state.documents[0].status,'PENDING');
});
test('register invalid container structure and empty-return state fail validation, not server errors',()=>{
 for(const containers of [{},[null],[{number:'A',status:'EMPTY_RETURNED'}]]) assert.throws(()=>register.normalize({containers}),err=>err.status===422);
});
test('register validates register object, chronological schedule and explicit version before database edits',()=>{
 for(const body of [{register:'bad'},{register:{dateMeaning:'VESSEL',departureDate:'2026-10-02',arrivalDate:'2026-10-01'}}]) assert.throws(()=>register.normalize(body),err=>err.status===422);
});
test('register validates operational containers while preserving unknown legacy size and explicit date meaning',()=>{
 const clean=register.normalize({register:{arrivalDate:'2026-10-01'},containers:[{number:'b',size:'21',status:'DOORING',plannedDeliveryAt:'2026-10-02'},{number:'a'}]});
 assert.equal(clean.register.dateMeaning,'UNCONFIRMED');assert.equal(clean.containers[0].size,'21');assert.equal(clean.containers[1].size,null);
 assert.throws(()=>register.normalize({containers:[{number:'a',size:'22'}]}),/Size/);
 assert.throws(()=>register.normalize({containers:[{number:'a',status:'DONE'}]}),/status/);
 assert.throws(()=>register.normalize({containers:[{number:'a'},{number:'A'}]}),/distinct/);
 assert.throws(()=>register.normalize({containers:[{number:'a',gateOutAt:'2026-10-02',emptyReturnedAt:'2026-10-01'}]}),/chronological/);
});

test('legacy BL editing preserves operational JSON without making operations material BL identity', () => {
  const original = sea.metadata({containers:[{number:'box1',seal:'s',size:'21',status:'DOORING',driverName:'Driver'}]});
  assert.equal(original.containers[0].size,'21');
  assert.equal(original.containers[0].driverName,'Driver');
  const snapshot = sea.contentSnapshot(original);
  assert.deepEqual(snapshot.containers,[{number:'BOX1',seal:'s'}]);
});

test('B/L workspace transcribes variable packing formats and keeps source details independent without rewriting source identity',()=>{
 const workspace=require('../src/services/blWorkspace');
 const bill={containers:[{number:'SPNU1',seal:'SEAL-BL',size:'40'}],files:[{id:'pl',category:'PACKING_LIST'}],packages:2,volumeCbm:require('../src/services/jpt').money('0.3000')};
 const operational=workspace.normalizeOperational({packing:{status:'CONFIRMED',headerStatus:'READY',headerNumber:'KPL-1',sourceFileIds:['pl'],groups:[{sourceFileId:'pl',containerNumber:'SPNU1',sealNumber:'SEAL-PL',size:'40',recipientName:'Penerima Demo',items:[{description:'Paket demo',quantity:'2',packages:2,volumeCbm:'0.3000'}]}]},deadlines:{storageUntil:'2026-04-23',demurrageFrom:'2026-05-02'},unloading:{status:'PENDING'}},bill);
 assert.equal(workspace.reconciliation,undefined);
 assert.equal(operational.packing.groups[0].items[0].description,'Paket demo');assert.equal(operational.packing.groups[0].sealNumber,'SEAL-PL');assert.equal(bill.containers[0].seal,'SEAL-BL');
});

test('linked VESSEL register dates are a separate read-only projection, including explicit parent blanks',()=>{
 const bill={id:'date-bill',journeyId:'journey',journey:{id:'journey',departureDate:'2026-11-01',arrivalDate:'2026-11-03',version:2,data:{deadlines:{etaDate:'2020-01-01'}}},containers:[],files:[],allocations:[],registerData:{register:{dateMeaning:'VESSEL',departureDate:'2026-10-01',arrivalDate:'2026-10-02'}}};
 const original=structuredClone(bill.registerData);
 let row=register.present(bill);
 assert.deepEqual(row.effectiveRegisterDates,{departureDate:'2026-11-01T00:00:00.000Z',arrivalDate:'2026-11-03T00:00:00.000Z'});
 assert.equal(row.register.arrivalDate,'2026-10-02T00:00:00.000Z');assert.deepEqual(bill.registerData,original);
 bill.journey.departureDate=null;bill.journey.arrivalDate=null;
 assert.deepEqual(register.present(bill).effectiveRegisterDates,{departureDate:null,arrivalDate:null});
 for(const dateMeaning of ['DOCUMENT','CONTAINER','UNCONFIRMED']){bill.registerData.register.dateMeaning=dateMeaning;assert.equal(register.present(bill).effectiveRegisterDates,undefined);}
 bill.registerData.register.dateMeaning='VESSEL';delete bill.journeyId;delete bill.journey;
 assert.equal(register.present(bill).effectiveRegisterDates,undefined);
});

// Fail closed on operators so fixtures exercise the real month predicate, not a permissive mock.
function matchesDateWhere(row,where){
 const {Prisma}=require('@prisma/client');
 return Object.entries(where).every(([key,value])=>{
  if(key==='AND')return value.every(part=>matchesDateWhere(row,part));
  if(key==='OR')return value.some(part=>matchesDateWhere(row,part));
  if(key==='NOT')return !matchesDateWhere(row,value);
  if(key==='journey')return value.is===null?!row.journey:!!row.journey&&matchesDateWhere(row.journey,value.is);
  const actual=key==='registerData'?value.path.reduce((item,part)=>item?.[part],row.registerData):row[key];
  if(value===null)return actual==null;
  return Object.entries(value).every(([op,expected])=>{
   if(op==='path')return true;
   if(op==='equals')return expected===Prisma.AnyNull?actual==null:actual===expected;
   if(op==='not')return expected===null?actual!=null:actual!==expected;
   if(op==='gte')return actual!=null&&(expected instanceof Date?new Date(actual)>=expected:actual>=expected);
   if(op==='lt')return actual!=null&&(expected instanceof Date?new Date(actual)<expected:actual<expected);
   assert.fail(`Unsupported date predicate ${key}.${op}`);
  });
 });
}
test('month query and list period use parent arrival only for linked VESSEL while creation filters remain independent',async()=>{
 const iso=day=>`2026-${day}T00:00:00.000Z`;
 const fixture=(id,meaning,arrival,parent,linked=true)=>({id,createdAt:iso('10-10'),journeyId:linked?'journey':null,journey:linked?{id:'journey',arrivalDate:parent,departureDate:null,data:{deadlines:{etaDate:iso('10-05')}}}:null,files:[],allocations:[],containers:[],registerData:{register:{dateMeaning:meaning,arrivalDate:arrival}}});
 const rows=[fixture('parent-oct','VESSEL',iso('09-01'),iso('10-01')),fixture('stale-oct','VESSEL',iso('10-01'),iso('11-01')),fixture('parent-blank','VESSEL',iso('10-01'),null),fixture('parent-end','VESSEL',iso('10-01'),iso('11-01')),fixture('document','DOCUMENT',iso('10-01'),iso('11-01')),fixture('container','CONTAINER',null,iso('11-01')),fixture('unknown','UNCONFIRMED',iso('10-01'),null),fixture('standalone','VESSEL',iso('10-01'),null,false),fixture('legacy-missing',undefined,null,null)];
 const query=require('../src/services/registerQuery');
 const built=await query.registerQuery({}, {month:'2026-10',dateFrom:'2026-09-01',dateTo:'2026-09-30'});
 const monthWhere=built.where.AND[1];
 assert.deepEqual(rows.filter(row=>matchesDateWhere(row,monthWhere)).map(row=>row.id),['parent-oct','document','container','unknown','standalone','legacy-missing']);
 assert.deepEqual(built.where.AND[2],{createdAt:{gte:new Date(iso('09-01')),lt:new Date(iso('10-01'))}});
 const tx={seaBill:{count:async()=>rows.length,findMany:async options=>{assert.equal(options.select?.journey?.select?.arrivalDate||options.include?.journey?.select?.arrivalDate,true);return rows;}}};
 const result=await register.list(tx,{month:'2026-10'});
 assert.equal(result.summary.periodRegisters,6);
 assert.deepEqual(result.data[0].effectiveRegisterDates,{departureDate:null,arrivalDate:iso('10-01')});
 assert.equal(result.data[0].register.arrivalDate,iso('09-01'));
});

test('B/L workspace requires manual confirmation evidence and discrepancy notes',()=>{
 const workspace=require('../src/services/blWorkspace');const bill={containers:[{number:'C1'}],files:[],packages:0,volumeCbm:0};
 assert.throws(()=>workspace.normalizeOperational({packing:{status:'CONFIRMED',sourceFileIds:[],groups:[]},unloading:{status:'PENDING'}},bill),/Pilih minimal satu PL mitra/);
 assert.throws(()=>workspace.normalizeOperational({packing:{status:'DRAFT',sourceFileIds:[],groups:[]},unloading:{status:'DISCREPANCY',inspectedAt:'2026-10-26',staffName:'Admin'}},bill),/Explain/);
});
