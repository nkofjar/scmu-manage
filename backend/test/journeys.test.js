const test=require('node:test'),assert=require('node:assert/strict'),service=require('../src/services/journeys');
function deadlineFixture(){
 const row={id:'parent',version:3,arrivalDate:'2026-11-20T00:00:00.000Z',departureDate:null,data:{driverOperations:{works:[{id:'untouched'}]},voyagePacking:{custom:'preserve'}},files:[],bills:[presentationBill('a',{registerData:{operational:{deadlines:{storageUntil:'2026-01-01',custom:'evidence'}}}}),presentationBill('b',{registerData:{operational:{deadlines:{storageUntil:'2026-02-01'}}}})]},writes=[],logs=[];
 const tx={shippingJourney:{findUnique:async()=>structuredClone(row),updateMany:async q=>{writes.push(q);if(q.where.version!==row.version||row.deletedAt||row.archivedAt)return {count:0};Object.assign(row,q.data,{version:row.version+1});return {count:1};}},activityLog:{create:async({data})=>{logs.push(data);return data;}}};
 return {row,tx,writes,logs};
}
test('journey deadline save reloads canonical authority and preserves conflicting legacy evidence and unrelated JSON',async()=>{
 const f=deadlineFixture(),original=structuredClone(f.row),before=await service.deadlines(f.tx,'parent');
 assert.deepEqual(before.deadlines,{etaDate:original.arrivalDate,storageUntil:null,demurrageFrom:null,emptyReturnDue:null});
 assert.deepEqual(before.legacyDeadlines.map(x=>x.deadlines),original.bills.map(x=>x.registerData.operational.deadlines));
 assert.equal(service.present(f.row).deadlinesConfigured,false);
 const saved=await service.saveDeadlines(f.tx,{id:'staff'},'parent',{version:3,deadlines:{etaDate:'2026-11-21',storageUntil:'2026-11-23',demurrageFrom:'2026-11-24',emptyReturnDue:null}});
 assert.equal(saved.version,4);assert.equal(saved.deadlines.etaDate,'2026-11-21T00:00:00.000Z');assert.equal(saved.deadlines.storageUntil,'2026-11-23T00:00:00.000Z');
 assert.deepEqual(saved,await service.deadlines(f.tx,'parent'));assert.deepEqual(f.row.data.driverOperations,original.data.driverOperations);assert.deepEqual(f.row.data.voyagePacking,original.data.voyagePacking);assert.deepEqual(f.row.bills,original.bills);
 assert.equal(f.row.arrivalDate,saved.deadlines.etaDate);assert.equal(service.present(f.row).deadlinesConfigured,true);assert.deepEqual(service.present(f.row).deadlines,saved.deadlines);
 assert.deepEqual(f.writes[0].where,{id:'parent',version:3,archivedAt:null,deletedAt:null});assert.equal(f.logs[0].action,'JOURNEY_DEADLINES_UPDATED');
});
test('journey deadlines validate dates and lifecycle, including a race after the initial read',async()=>{
 const valid={etaDate:'2026-11-20',storageUntil:'2026-11-21',demurrageFrom:'2026-11-22',emptyReturnDue:null};
 for(const change of [{version:2},{version:undefined},{deadlines:null},{deadlines:[]},{deadlines:{...valid,storageUntil:'2026-02-30'}},{deadlines:{...valid,etaDate:'not-a-date'}},{deadlines:{...valid,storageUntil:'2026-11-23'}}]){
  const f=deadlineFixture();await assert.rejects(service.saveDeadlines(f.tx,{id:'staff'},'parent',{version:3,deadlines:valid,...change}));assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
 for(const field of ['archivedAt','deletedAt']){const f=deadlineFixture();f.row[field]=new Date();await assert.rejects(service.saveDeadlines(f.tx,{id:'staff'},'parent',{version:3,deadlines:valid}),e=>e.status===409);assert.equal(f.writes.length,0);}
 const f=deadlineFixture();f.tx.shippingJourney.updateMany=async()=>({count:0});await assert.rejects(service.saveDeadlines(f.tx,{id:'staff'},'parent',{version:3,deadlines:valid}),e=>e.status===409);assert.equal(f.logs.length,0);assert.equal(f.row.version,3);
});
test('deadline HTTP GET and PUT share envelope and stale PUT cannot overwrite persisted authority',async()=>{
 const express=require('express'),prisma=require('../src/prisma'),f=deadlineFixture(),saved=[];let server;
 for(const [model,methods]of Object.entries(f.tx))for(const [method,fn]of Object.entries(methods)){saved.push([prisma[model],method,prisma[model][method]]);prisma[model][method]=fn;}
 const originalTransaction=prisma.$transaction;prisma.$transaction=async fn=>fn(prisma);
 try{
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:'staff',role:'ADMIN'};next();});app.use('/journeys',require('../src/routes/journeys'));app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
  server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));const root=`http://127.0.0.1:${server.address().port}/journeys/parent/deadlines`;
  let response=await fetch(root);assert.equal(response.status,200);const before=await response.json();assert.equal(before.legacyDeadlines.length,2);
  response=await fetch(root,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({version:3,deadlines:{etaDate:'2026-11-25',storageUntil:'2026-11-26'}})});assert.equal(response.status,200);const updated=await response.json();assert.equal(updated.version,4);assert.deepEqual(updated,await (await fetch(root)).json());
  response=await fetch(root,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({version:3,deadlines:{}})});assert.equal(response.status,409);assert.equal(f.row.version,4);
 }finally{for(const [model,method,fn]of saved)model[method]=fn;prisma.$transaction=originalTransaction;if(server)await new Promise(resolve=>server.close(resolve));}
});
test('journey identity arrival edits keep configured ETA synchronized without changing other JSON',async()=>{
 const f=deadlineFixture();f.row.data.deadlines={etaDate:f.row.arrivalDate,storageUntil:'2026-12-01T00:00:00.000Z'};f.tx.shippingJourney.update=async({data})=>{Object.assign(f.row,data,{version:f.row.version+1});return f.row;};
 await service.save(f.tx,{id:'staff'},'parent',{version:3,arrivalDate:'2026-11-26'});assert.equal(f.row.data.deadlines.etaDate,'2026-11-26T00:00:00.000Z');assert.equal(f.row.data.deadlines.storageUntil,'2026-12-01T00:00:00.000Z');
});
test('linked B/L operational projection uses journey authority with legacy evidence and no conflicting fallback',()=>{
 const workspace=require('../src/services/blWorkspace'),f=deadlineFixture(),bill={...f.row.bills[0],journey:f.row};f.row.data.deadlines={storageUntil:'2027-01-01T00:00:00.000Z'};
 const projected=workspace.operationalOf(bill);assert.deepEqual(projected.deadlines,service.deadlineDates(f.row));assert.equal(projected.deadlineScope,'JOURNEY');assert.deepEqual(projected.legacyDeadlines,bill.registerData.operational.deadlines);
 assert.equal(workspace.operationalOf({...bill,journey:undefined}).deadlines.storageUntil,null);assert.equal(workspace.operationalOf({...bill,journey:undefined}).deadlineScope,'JOURNEY');
 const standalone=workspace.operationalOf({...bill,journeyId:null,journey:null});assert.equal(standalone.deadlines.storageUntil,'2026-01-01');assert.equal(standalone.deadlineScope,'BL');
});
test('linked B/L old workspace writes reject date changes but preserve exact legacy dates on packing saves',async t=>{
 const workspace=require('../src/services/blWorkspace'),register=require('../src/services/blRegister'),sea=require('../src/services/seaBills'),f=deadlineFixture();
 const bill={...f.row.bills[0],version:2,files:[],containers:[],journey:f.row};const original=structuredClone(bill.registerData.operational.deadlines),writes=[];
 t.mock.method(register,'get',async()=>bill);t.mock.method(sea,'getBill',async()=>bill);
 const tx={seaBill:{update:async({data})=>{writes.push(data);Object.assign(bill,data);}},activityLog:f.tx.activityLog};
 const body={version:2,operational:workspace.defaultOperational()};body.operational.deadlines={storageUntil:'2026-12-01'};
 await assert.rejects(workspace.update(tx,{id:'staff'},bill.id,body),e=>e.status===409);assert.equal(writes.length,0);
 for(const echo of [undefined,original,workspace.operationalOf(bill).deadlines]){
  body.operational.deadlines=echo;body.operational.packing.headerNumber='Packing unrelated edit';const result=await workspace.update(tx,{id:'staff'},bill.id,body);
  assert.deepEqual(writes.at(-1).registerData.operational.deadlines,original);assert.equal(result.operational.deadlineScope,'JOURNEY');assert.deepEqual(result.operational.deadlines,service.deadlineDates(f.row));assert.equal(result.operational.packing.headerNumber,'Packing unrelated edit');
 }
 f.row.archivedAt=new Date();await assert.rejects(workspace.update(tx,{id:'staff'},bill.id,body),e=>e.status===409);
});
test('B/L projection and summary query load journey deadlines so reminder counts ignore legacy dates',async()=>{
 const register=require('../src/services/blRegister'),f=deadlineFixture();assert.equal(register.include.journey.select.arrivalDate,true);assert.equal(register.include.journey.select.data,true);
 const bill={...f.row.bills[0],createdAt:new Date(),containers:[],files:[],allocations:[],journey:f.row,job:{status:'ACTIVE'}};f.row.data.deadlines={storageUntil:'2999-01-01T00:00:00.000Z'};let factsQuery;
 const tx={seaBill:{count:async()=>1,findMany:async q=>{if(q.select)factsQuery=q;return [bill];}}};
 let result=await register.list(tx,{});assert.equal(result.summary.deadlineAlerts,0);assert.equal(factsQuery.select.journeyId,true);assert.equal(factsQuery.select.journey.select.data,true);
 f.row.data.deadlines.storageUntil='2000-01-01T00:00:00.000Z';result=await register.list(tx,{});assert.equal(result.summary.deadlineAlerts,1);
 delete f.row.data.deadlines;result=await register.list(tx,{});assert.equal(result.summary.deadlineAlerts,0);
});
test('B/L public read exposes effective deadlines without leaking parent operational JSON',()=>{
 const register=require('../src/services/blRegister'),f=deadlineFixture(),bill={...f.row.bills[0],journey:f.row};
 const result=register.present(bill);assert.deepEqual(result.operational.deadlines,service.deadlineDates(f.row));assert.equal(result.operational.deadlineScope,'JOURNEY');assert.deepEqual(result.operational.legacyDeadlines,bill.registerData.operational.deadlines);assert.equal(result.journey.data,undefined);assert.deepEqual(result.journey.deadlines,service.deadlineDates(f.row));
});
test('persisted operational projection preserves exact legacy deadline absence and strips read-only metadata',()=>{
 const workspace=require('../src/services/blWorkspace'),f=deadlineFixture();
 for(const legacy of [undefined,null,{storageUntil:'legacy-invalid-evidence',extra:{keep:true}}]){
  const bill={journeyId:'parent',journey:f.row,registerData:{operational:{packing:{headerStatus:'READY'},...(legacy!==undefined?{deadlines:legacy}:{})}}};
  const raw=workspace.persistedOperationalOf(bill);assert.equal(Object.hasOwn(raw,'deadlines'),legacy!==undefined);if(legacy!==undefined)assert.deepEqual(raw.deadlines,legacy);assert.equal(Object.hasOwn(raw,'deadlineScope'),false);assert.equal(Object.hasOwn(raw,'legacyDeadlines'),false);
  raw.packing.headerStatus='DRAFT';assert.equal(bill.registerData.operational.packing.headerStatus,'READY');
 }
 f.row.departureDate='2026-11-01T00:00:00.000Z';const schedule=workspace.effectiveSchedule({journeyId:'parent',journey:f.row,registerData:{register:{arrivalDate:'2000-01-01'}}});assert.equal(schedule.arrivalDate,f.row.arrivalDate);assert.equal(schedule.departureDate,f.row.departureDate);assert.equal(schedule.journeyVersion,3);assert.equal(require('../src/services/blRegister').include.journey.select.departureDate,true);assert.equal(require('../src/services/blRegister').include.journey.select.version,true);
});
test('journey origin persists on empty voyages, is editable, and flows through detail, list and XLSX',async()=>{
 const row={id:'origin-journey',version:1,files:[],bills:[],data:{retained:true}},writes=[],logs=[];
 const tx={shippingJourney:{create:async({data})=>{Object.assign(row,data,{data:{...row.data,...data.data}});return structuredClone(row);},findUnique:async({where})=>{assert.equal(where.id,row.id);return structuredClone(row);},findMany:async()=>[structuredClone(row)],update:async({where,data})=>{assert.equal(where.id,row.id);writes.push(data);Object.assign(row,data,{version:row.version+1});return row;}},activityLog:{create:async({data})=>logs.push(data)}};
 const user={id:'staff'},created=await service.save(tx,user,null,{origin:'  Surabaya  '});
 assert.equal(row.data.origin,'Surabaya');assert.equal(created.origin,'Surabaya');assert.deepEqual(created.origins,['Surabaya']);
 assert.equal((await service.list(tx)).data[0].origin,'Surabaya');assert.deepEqual(service.summary(row).origins,['Surabaya']);
 const prisma=require('../src/prisma'),originalFindMany=prisma.shippingJourney.findMany,express=require('express');let server;
 prisma.shippingJourney.findMany=tx.shippingJourney.findMany;
 try{
  const app=express();app.use((req,res,next)=>{req.user={id:'staff',role:'ADMIN'};next();});app.use('/journeys',require('../src/routes/journeys'));app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const response=await fetch(`http://127.0.0.1:${server.address().port}/journeys/export.xlsx`);assert.equal(response.status,200);
  const workbook=new(require('exceljs').Workbook)();await workbook.xlsx.load(await response.arrayBuffer());assert.equal(workbook.getWorksheet('Pengiriman').getCell('E2').value,'Surabaya');
 }finally{prisma.shippingJourney.findMany=originalFindMany;if(server)await new Promise(resolve=>server.close(resolve));}
 row.bills=[presentationBill('origin-a',{portOfLoading:'Makassar'}),presentationBill('origin-b',{portOfLoading:'Ambon'})];
 const originals=structuredClone(row.bills);
 await assert.rejects(service.save(tx,user,row.id,{version:0,origin:'Jakarta'}),error=>error.status===422||error.status===409);
 await assert.rejects(service.save(tx,user,row.id,{version:1,origin:[]} ),error=>error.status===422);
 assert.equal(writes.length,0);
 const edited=await service.save(tx,user,row.id,{version:1,origin:'Jakarta'});
 assert.equal(edited.origin,'Jakarta');assert.deepEqual(edited.origins,['Jakarta','Makassar','Ambon']);
 assert.deepEqual(edited.bills.map(b=>b.portOfLoading),['Makassar','Ambon']);assert.deepEqual(row.bills,originals);assert.equal(row.data.retained,true);
 await service.save(tx,user,row.id,{version:2,notes:'Unrelated'});assert.equal(row.data.origin,'Jakarta');
 const cleared=await service.save(tx,user,row.id,{version:3,origin:''});
 assert.equal(cleared.origin,null);assert.equal(row.data.origin,null);assert.deepEqual(cleared.origins,['Makassar','Ambon']);assert.deepEqual(row.bills,originals);
 delete row.data.origin;await service.save(tx,user,row.id,{version:4,notes:'Historical'});assert(!Object.hasOwn(row.data,'origin'));
});

test('journey identity separates voyage periods and destinations; drafts are never silently merged',()=>{
 const base={vesselName:'KM. TANTO SIAP',voyageNumber:'V.165',period:'2026',destination:'Merauke'};
 assert.equal(service.keyOf(base),service.keyOf({...base,vesselName:'TANTO SIAP',voyageNumber:'165'}));
 assert.notEqual(service.keyOf(base),service.keyOf({...base,period:'2027'}));assert.notEqual(service.keyOf(base),service.keyOf({...base,destination:'Jayapura'}));
 assert.equal(service.keyOf({...base,voyageNumber:null}),null);assert.throws(()=>service.normalize({period:'2026-13'}));assert.throws(()=>service.normalize({departureDate:'2026-10-30',arrivalDate:'2026-10-01'}));
});
test('supporting document policy keeps B/L, partner PL, and delivery receipt on their owning tabs',()=>{
 const allowed=['SUPPORTING','RECEIVING_REPORT','PAYMENT_PROOF','DELIVERY_ORDER','INVOICE'];
 for(const category of allowed)assert.equal(service.isSupportingDocumentCategory(category),true,category);
 for(const category of ['DRAFT','FINAL','BILL_OF_LADING','PACKING_LIST','INTERNAL_PACKING_LIST','DELIVERY_RECEIPT','DRIVER_BON'])assert.equal(service.isSupportingDocumentCategory(category),false,category);
});
function uploadFixture(){
 const row={id:'parent',version:3,data:{},files:[],bills:[]},writes=[],logs=[];
 const tx={shippingJourney:{findUnique:async()=>row,update:async q=>{writes.push(q);row.version++;return row;}},journeyFile:{create:async({data})=>{const f={id:'file-'+row.files.length,...data};row.files.push(f);writes.push(f);return f;}},activityLog:{create:async({data})=>{logs.push(data);return data;}}};
 // Plain text attachments exercise real attachment validation without a filesystem mock.
 const file={filename:'fixture.txt',originalname:'fixture.txt',mimetype:'text/plain',size:10};
 return {row,tx,writes,logs,file};
}
test('supporting uploads retain general legacy categories but never accept reserved ownership categories',async()=>{
 for(const category of ['MANIFEST','WAYBILL','TAX_INVOICE','PPH23_CERTIFICATE','RELEASE']){
  const f=uploadFixture();await service.attach(f.tx,{id:'staff'},'parent',{version:3,category},f.file);
  assert.equal(f.row.files[0].category,category);assert.equal(f.logs[0].action,'JOURNEY_SUPPORTING_FILE_UPLOADED');assert.equal(f.row.version,4);
 }
 for(const category of ['DRAFT','FINAL','LEGACY','BILL_OF_LADING','PACKING_LIST','INTERNAL_PACKING_LIST','INTERNAL_PACKING_RECAP','PACKING_HEADER','DELIVERY_RECEIPT','POD','DRIVER_BON','UNRECOGNIZED_NEW_UPLOAD']){
  const f=uploadFixture();await assert.rejects(service.attach(f.tx,{id:'staff'},'parent',{version:3,category},f.file));assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
 for(const category of ['MANIFEST','WAYBILL','OLD_CUSTOM_CATEGORY'])assert.equal(service.isSupportingDocumentCategory(category),true);
 for(const category of ['LEGACY','INTERNAL_PACKING_RECAP','PACKING_HEADER','POD'])assert.equal(service.isSupportingDocumentCategory(category),false);
});
test('packing and driver upload boundaries enforce their policy, audit owner and optimistic lifecycle guards',async()=>{
 for(const [method,categories,action] of [['attachPacking',['PACKING_LIST'],'JOURNEY_PACKING_FILE_UPLOADED'],['attachDriverEvidence',['DELIVERY_RECEIPT','PAYMENT_PROOF'],'DRIVER_EVIDENCE_UPLOADED']]){
  for(const category of categories){const f=uploadFixture();await service[method](f.tx,{id:'staff'},'parent',{version:3,category},f.file);assert.equal(f.logs[0].action,action);assert.equal(f.row.files[0].category,category);}
  for(const category of ['FINAL','INTERNAL_PACKING_RECAP','DRIVER_BON','SUPPORTING',...(method==='attachPacking'?['DELIVERY_RECEIPT']:['PACKING_LIST'])]){
   const f=uploadFixture();await assert.rejects(service[method](f.tx,{id:'staff'},'parent',{version:3,category},f.file),e=>method==='attachPacking'?/Packing List/.test(e.message):/Bonrate/.test(e.message));assert.equal(f.writes.length,0);
  }
 }
 for(const method of ['attach','attachPacking','attachDriverEvidence'])for(const closed of ['stale','archivedAt','deletedAt']){
  const f=uploadFixture();if(closed!=='stale')f.row[closed]=new Date();
  await assert.rejects(service[method](f.tx,{id:'staff'},'parent',{version:closed==='stale'?2:3,category:method==='attach'?'SUPPORTING':method==='attachPacking'?'PACKING_LIST':'DELIVERY_RECEIPT'},f.file),e=>e.status===409);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});
test('packing HTTP upload persists on its owning endpoint and removes rejected multipart files',async()=>{
 const express=require('express'),fs=require('node:fs/promises'),prisma=require('../src/prisma'),jobFiles=require('../src/services/jobFiles');
 const f=uploadFixture(),saved=[],created=[];let server;
 const originalTransaction=prisma.$transaction;
 for(const [model,methods]of Object.entries(f.tx))for(const [method,fn]of Object.entries(methods)){saved.push([prisma[model],method,prisma[model][method]]);prisma[model][method]=fn;}
 prisma.$transaction=async fn=>fn(prisma);
 const originalUpload=jobFiles.uploadAny;
 jobFiles.uploadAny=(req,res,done)=>originalUpload(req,res,error=>{if(req.file)created.push(req.file.filename);done(error);});
 try{
  const app=express();app.use((req,res,next)=>{req.user={id:'staff',role:'ADMIN'};next();});app.use('/journeys',require('../src/routes/journeys'));app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
  server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));const root=`http://127.0.0.1:${server.address().port}/journeys/parent/packing-files`;
  const send=async(category,version)=>{const data=new FormData();data.set('category',category);data.set('version',String(version));data.set('file',new Blob(['packing source'],{type:'text/plain'}),'source.txt');return fetch(root,{method:'POST',body:data});};
  let response=await send('PACKING_LIST',3);assert.equal(response.status,201);const body=await response.json();assert.equal(body.id,f.row.files[0].id);assert.equal(f.logs[0].action,'JOURNEY_PACKING_FILE_UPLOADED');await fs.access(jobFiles.filePath(created[0]));
  for(const [category,version,closed,status]of [['FINAL',4,false,422],['PACKING_LIST',3,false,409],['PACKING_LIST',4,true,409]]){
   f.row.archivedAt=closed?new Date():null;response=await send(category,version);assert.equal(response.status,status);await assert.rejects(fs.access(jobFiles.filePath(created.at(-1))),e=>e.code==='ENOENT');assert.equal(f.row.files.length,1);
  }
 }finally{
  for(const [model,method,fn]of saved)model[method]=fn;prisma.$transaction=originalTransaction;jobFiles.uploadAny=originalUpload;if(server)await new Promise(resolve=>server.close(resolve));
  for(const name of created)await jobFiles.removeFile(name);
 }
});
test('parent counts physical containers and shared files once, with all B/L references retained',async()=>{
 const bill=(id,number,origin)=>({id,billNumber:number,jobId:'job-'+id,portOfLoading:origin,containers:[{number:'CONT1',seal:'S'}],registerData:{},files:[{id:'file-'+id,filename:'shared.xlsx',originalName:'rekap.xlsx',category:'INTERNAL_PACKING_RECAP'}],allocations:[]});
 const row={id:'parent',version:1,data:{},files:[{id:'note',filename:'note.txt',originalName:'note.txt',category:'SUPPORTING'}],bills:[bill('a','BL1','Surabaya'),bill('b','BL2','Makassar')]};
 const tx={shippingJourney:{findUnique:async()=>row}};const counts=service.summary(row);assert.equal(counts.billCount,2);assert.equal(counts.containerCount,1);assert.equal(counts.documentCount,2);assert.equal(counts.containers[0].billIds.length,2);
 const docs=await service.documents(tx,'parent');assert.equal(docs.data.length,2);assert.deepEqual(docs.data.find(f=>f.originalName==='rekap.xlsx').billNumbers,['BL1','BL2']);assert(docs.data.every(f=>f.filename===undefined));
});
test('filename deduplication keeps raw evidence aliases including hidden legacy and linked packing IDs',async()=>{
 const common={filename:'shared.txt',originalName:'Shared',category:'SUPPORTING'};
 const row={id:'j',version:1,files:[{...common,id:'journey-a'},{...common,id:'journey-b'}],bills:[{id:'bill',billNumber:'BL1',registerData:{},files:[{...common,id:'bill-file'}],document:{...common,id:'legacy-document'},allocations:[{packingList:{document:{...common,id:'packing-document'}}}]}]};
 const result=await service.documents({shippingJourney:{findUnique:async()=>row}},'j');assert.equal(result.data.length,1);assert.deepEqual(new Set(result.data[0].evidenceIds),new Set(['journey-a','journey-b','bill-file','legacy-document','packing-document']));assert.equal(result.data[0].filename,undefined);
});
test('filename deduplication exposes every category alias without changing the primary document owner',async()=>{
 const common={filename:'mixed.txt',originalName:'Mixed'};
 const row={id:'j',version:1,files:[{...common,id:'support',category:'SUPPORTING'},{...common,id:'receipt',category:'DELIVERY_RECEIPT'}],bills:[{id:'bill',billNumber:'BL1',registerData:{},files:[{...common,id:'pod',category:'POD'},{...common,id:'payment',category:'PAYMENT_PROOF'}],document:{...common,id:'legacy'},allocations:[{packingList:{document:{...common,id:'packing'}}}]}]};
 const before=structuredClone(row),result=await service.documents({shippingJourney:{findUnique:async()=>row}},'j');
 assert.equal(result.data.length,1);const file=result.data[0];assert.equal(file.id,'support');assert.equal(file.category,'SUPPORTING');
 assert.deepEqual(file.evidenceAliases,[{id:'support',category:'SUPPORTING'},{id:'receipt',category:'DELIVERY_RECEIPT'},{id:'pod',category:'POD'},{id:'payment',category:'PAYMENT_PROOF'},{id:'legacy',category:'FINAL'},{id:'packing',category:'PACKING_LIST'}]);
 assert.deepEqual(file.evidenceIds,file.evidenceAliases.map(alias=>alias.id));assert.equal(file.filename,undefined);assert.deepEqual(row,before);
});
function presentationBill(id,extra={}){
 return {id,billNumber:'BL-'+id,jobId:'job-'+id,journeyId:'parent',registerData:{},containers:[],files:[],allocations:[],...extra};
}
test('journey child query loads linked packing document metadata, not only its physical filename',()=>{
 const packing=service.include().bills.include.allocations.include.packingList;
 assert.equal(packing.select.document,true);
 assert.equal(packing.select.id,true);assert.equal(packing.select.externalNumber,true);
 assert.deepEqual(require('../src/services/blRegister').include.allocations.include.packingList.select.document,{select:{filename:true}});
});
test('journey B/L files include legacy B/L and linked packing sources without physical filename aliases',()=>{
 const attachment={id:'source',filename:'source.xlsx',originalName:'source.xlsx',category:'PACKING_LIST'};
 const legacy={id:'legacy',filename:'bill.pdf',originalName:'bill.pdf',mimeType:'application/pdf'};
 const linked={id:'linked',filename:'linked.xlsx',originalName:'linked.xlsx',mimeType:'application/vnd.ms-excel'};
 const bill=presentationBill('a',{document:legacy,files:[attachment,{...attachment,id:'source-alias'}],allocations:[{packingListId:'packing',packages:0,packingList:{document:linked}},{packingListId:'alias',packages:0,packingList:{document:{...attachment,id:'linked-alias'}}}]});
 const row={id:'parent',number:'PGR-1',files:[],bills:[bill]},before=structuredClone(row);
 const files=service.present(row).bills[0].files;
 assert.deepEqual(files.map(f=>f.id),['source','legacy','linked']);
 assert.deepEqual(files.map(f=>f.source),['ATTACHMENT','LEGACY_BL','LINKED_PACKING']);
 assert.equal(files[1].category,'FINAL');assert.equal(files[2].packingListId,'packing');
 assert.equal(files[2].originalName,'linked.xlsx');assert.equal(files[2].mimeType,'application/vnd.ms-excel');
 assert(files.every(f=>f.filename===undefined));assert.deepEqual(row,before);
});
test('journey B/L packing scope finds sibling legacy allocations and common file aliases without inheriting unrelated sources',()=>{
 const shared={filename:'shared.xlsx',originalName:'shared.xlsx',category:'PACKING_LIST'};
 const row={id:'parent',number:'PGR-1',files:[{...shared,id:'common'},{...shared,id:'unrelated',filename:'unrelated.xlsx'}],bills:[
  presentationBill('b',{allocations:[{packingListId:'packing',packages:0,packingList:{document:{...shared,id:'linked'}}}]}),
  presentationBill('a',{files:[{...shared,id:'attached'}]}),
  presentationBill('c',{files:[{...shared,id:'unique',filename:'unique.xlsx'}]}),
 ]},before=structuredClone(row),result=service.present(row);
 for(const bill of result.bills.slice(0,2)){
  assert.equal(bill.files.length,1);assert.deepEqual(bill.files[0].scope,{type:'SHARED',billIds:['a','b'],billNumbers:['BL-a','BL-b'],journeyId:'parent'});
  assert.equal(bill.files[0].mappingWarning,require('../src/services/documentScope').MAPPING_WARNING);
 }
 assert.equal(result.bills[2].files[0].scope.type,'BL');assert.deepEqual(result.bills[2].files[0].scope.billIds,['c']);
 assert.deepEqual(row,before);
});
test('journey common source stays shared even when linked to only one B/L',()=>{
 const source={filename:'common.xlsx',originalName:'common.xlsx',category:'PACKING_LIST'};
 const row={id:'parent',number:'PGR-1',files:[{...source,id:'common'}],bills:[presentationBill('a',{journeyId:null,files:[{...source,id:'attached'}]})]};
 const file=service.present(row).bills[0].files[0];
 assert.deepEqual(file.scope,{type:'SHARED',billIds:['a'],billNumbers:['BL-a'],journeyId:'parent'});
 assert.equal(file.mappingWarning,require('../src/services/documentScope').MAPPING_WARNING);
});
test('journey B/L voyage outputs retain read-only provenance through filename aliases',()=>{
 const recap={filename:'voyage.xlsx',originalName:'voyage.xlsx',category:'INTERNAL_PACKING_RECAP'};
 const row={id:'parent',number:'PGR-1',files:[],bills:[
  presentationBill('a',{registerData:{voyagePacking:{filename:recap.filename}},files:[{...recap,id:'current'}]}),
  presentationBill('b',{files:[{...recap,id:'sibling'},{...recap,id:'historical',filename:'historical.xlsx',scope:{type:'VOYAGE',billIds:['b'],billNumbers:['BL-b'],journeyId:'parent'},readOnly:true},{...recap,id:'bill-recap',filename:'bill.xlsx'}]}),
 ]},before=structuredClone(row),result=service.present(row);
 for(const file of [result.bills[0].files[0],...result.bills[1].files.slice(0,2)]){
  assert.equal(file.scope.type,'VOYAGE',file.id);assert.equal(file.readOnly,true,file.id);assert.equal(file.mappingWarning,null);
 }
 assert.equal(result.bills[1].files[2].scope.type,'BL');assert.equal(result.bills[1].files[2].readOnly,false);
 assert.deepEqual(row,before);
});
test('journey B/L presentation retains scope owners already annotated outside the loaded children',()=>{
 const file={id:'shared',filename:'shared.xlsx',category:'PACKING_LIST',scope:{type:'SHARED',billIds:['a','external'],billNumbers:['BL-a','BL-external'],journeyId:'parent'}};
 const row={id:'parent',files:[],bills:[presentationBill('a',{files:[file]})]};
 const presented=service.present(row).bills[0].files[0];
 assert.deepEqual(presented.scope,file.scope);assert.equal(presented.mappingWarning,require('../src/services/documentScope').MAPPING_WARNING);
});
test('B/L attachment rejects a different vessel or destination and closed parent states',async()=>{
 const row={id:'parent',vesselName:'TANTO SIAP',voyageNumber:'165',period:'2026',destination:'Merauke',data:{},files:[],bills:[]};const tx={shippingJourney:{findUnique:async()=>row,findFirst:async()=>null}};
 assert.equal((await service.forBill(tx,{id:'admin'},{journeyId:'parent',vesselName:'KM TANTO SIAP',voyageNumber:'165',portOfDischarge:'MERAUKE'})).id,'parent');
 await assert.rejects(service.forBill(tx,{}, {journeyId:'parent',vesselName:'OTHER'}),e=>e.status===409);row.deletedAt=new Date();await assert.rejects(service.forBill(tx,{}, {journeyId:'parent'}),e=>e.status===409);
});
test('cost aggregation loads each job once and keeps proposed amounts out of approved totals',async()=>{
 const row={id:'parent',data:{},files:[],bills:[{id:'a',jobId:'same',registerData:{}},{id:'b',jobId:'same',registerData:{}}],sharedJobId:'shared'};let query;
 const {Prisma}=require('@prisma/client');const tx={shippingJourney:{findUnique:async()=>row},jobCharge:{findMany:async q=>{query=q;return[{id:'c1',jobId:'shared',kind:'COST',status:'APPROVED',estimatedAmount:new Prisma.Decimal('1000'),actualAmount:new Prisma.Decimal('1000')},{id:'c2',jobId:'same',kind:'COST',status:'PROPOSED',estimatedAmount:new Prisma.Decimal('9000')}];}}};
 const result=await service.costs(tx,'parent');assert.deepEqual(query.where.jobId.in,['same','shared']);assert.equal(result.approvedCost,'0.00');assert.equal(result.data.length,0);assert.equal(result.legacySharedCosts.length,2);assert.equal(result.legacySharedCosts[0].actualAmount,'1000.00');
});
