const test=require('node:test');
const assert=require('node:assert/strict');
const packing=require('../src/services/internalPacking');
const header=require('../src/services/registerPackingHeader');
const ExcelJS=require('exceljs');
function fixture({legacy=true}={}){
 const journey={id:'journey',version:4,departureDate:'2026-11-01T00:00:00.000Z',arrivalDate:'2026-11-08T00:00:00.000Z',data:{deadlines:{storageUntil:'2026-11-10T00:00:00.000Z',demurrageFrom:'2026-11-11T00:00:00.000Z',emptyReturnDue:'2026-11-15T00:00:00.000Z'}}};
 const bill={id:'bl',jobId:'job',version:3,contentVersion:1,billNumber:'BL-TEST',vesselName:'KM TEST',voyageNumber:'11',journeyId:journey.id,journey:structuredClone(journey),shipment:{mode:'SEA',status:'PENDING'},containers:[{number:'CONT',seal:'SEAL',size:'40'}],files:[{id:'partner',filename:'partner.xlsx',category:'PACKING_LIST'}],allocations:[],registerData:{register:{departureDate:'2020-01-01',arrivalDate:'2020-01-02'},operational:{packing:{status:'CONFIRMED',sourceFileIds:['partner'],groups:[{id:'g',sourceFileId:'partner',containerNumber:'CONT',sealNumber:'SEAL',recipientName:'Shop',items:[{id:'i',description:'Cargo',packages:2,volumeCbm:'1.0000'}]}]},...(legacy?{deadlines:{etaDate:'2020-01-02',storageUntil:'2020-01-03',demurrageFrom:'2020-01-04',emptyReturnDue:'2020-01-05',evidence:'retained'}}:{})},historical:{snapshot:{departureDate:'2019-01-01'},filename:'archive.xlsx'}}};
 const logs=[],writes=[];const tx={shippingJourney:{findUnique:async({select}={})=>structuredClone({...journey,...(select?.bills?{bills:[bill]}:{})})},seaBill:{findUnique:async()=>structuredClone(bill),findFirst:async()=>structuredClone(bill),update:async({data})=>{writes.push(data);Object.assign(bill,{registerData:data.registerData,version:bill.version+1});return structuredClone(bill);}},seaBillFile:{findMany:async()=>[],create:async({data})=>{writes.push(data);const file={...data,id:'generated'};bill.files.push(file);return file;}},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},activityLog:{create:async({data})=>logs.push(data)}};
 return {bill,journey,tx,writes,logs};
}
const request=f=>({version:f.bill.version,sourceType:'PARTNER_PL',documentNumber:'PL-TEST',acceptWarnings:true,outputMode:'BOTH'});
const selection=f=>[{id:f.bill.id,version:f.bill.version}];
const file={filename:'generated.xlsx',originalName:'PL.xlsx',mimeType:'application/octet-stream',size:100};
const user={id:'admin',role:'ADMIN'};
test('internal PL publication rejects a parent schedule changed after preview with no writes',async()=>{
 for(const mutate of [j=>j.departureDate='2026-11-02T00:00:00.000Z',j=>j.arrivalDate='2026-11-09T00:00:00.000Z',j=>j.data.deadlines.storageUntil='2026-11-12T00:00:00.000Z',j=>j.data.deadlines.demurrageFrom='2026-11-13T00:00:00.000Z',j=>j.data.deadlines.emptyReturnDue='2026-11-16T00:00:00.000Z']){
  const f=fixture(),before=structuredClone(f.bill),preview=(await packing.read(f.tx,'bl',request(f))).data;mutate(f.journey);
  await assert.rejects(packing.read(f.tx,'bl',{...request(f),fingerprint:preview.fingerprint,scheduleSignature:preview.scheduleSignature}),e=>e.status===409);
  await assert.rejects(packing.save(f.tx,user,'bl',{...request(f),confirmed:true,scheduleSignature:preview.scheduleSignature},file,preview),e=>e.status===409);
  assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);assert.deepEqual(f.bill,before);
 }
});
test('Packing Header reads current parent dates and rejects schedule changes after workbook generation',async()=>{
 for(const mutate of [j=>j.departureDate='2026-11-02T00:00:00.000Z',j=>j.arrivalDate='2026-11-09T00:00:00.000Z',j=>j.data.deadlines.storageUntil='2026-11-12T00:00:00.000Z',j=>j.data.deadlines.demurrageFrom='2026-11-13T00:00:00.000Z']){
  const f=fixture(),preview=(await header.read(f.tx,selection(f),'KPL')).data;
  assert.equal(preview.records[0].departureDate,f.journey.departureDate);assert.equal(preview.records[0].arrivalDate,f.journey.arrivalDate);assert.equal(preview.records[0].storageUntil,f.journey.data.deadlines.storageUntil);assert.equal(preview.records[0].demurrageFrom,f.journey.data.deadlines.demurrageFrom);assert.match(preview.scheduleSignature,/^[a-f0-9]{64}$/);
  const buffer=await (await header.workbook(preview)).xlsx.writeBuffer();const loaded=new ExcelJS.Workbook();await loaded.xlsx.load(buffer);const cells=[];loaded.worksheets[0].eachRow(r=>r.eachCell(c=>cells.push(c.value)));assert(cells.some(v=>String(v).includes('Keluar: 2026-11-01 | Masuk: 2026-11-08')));assert(cells.some(v=>String(v).includes('Batas storage: 2026-11-10 | Mulai demurrage: 2026-11-11')));
  mutate(f.journey);
  await assert.rejects(header.save(f.tx,user,{selection:selection(f),headerNumber:'KPL',confirmed:true,acceptWarnings:true},'header.xlsx',100,preview),e=>e.status===409);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});
test('successful publication preserves legacy date evidence or absence and audit snapshots',async t=>{
 const fs=require('node:fs/promises'),path=require('node:path');const dir=await fs.mkdtemp(path.join(process.env.TMPDIR,'packing-history-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const archive=path.join(dir,'archive.xlsx'),archivedBytes=Buffer.from('synthetic immutable historical file');await fs.writeFile(archive,archivedBytes);
 for(const legacy of [true,false])for(const kind of ['internal','header','report']){
  const f=fixture({legacy}),original=structuredClone(f.bill.registerData);
  if(kind==='internal'){
   const preview=(await packing.read(f.tx,'bl',request(f))).data;
   await packing.save(f.tx,user,'bl',{...request(f),confirmed:true,scheduleSignature:preview.scheduleSignature},file,preview);
   assert.equal(f.bill.registerData.internalPackingList.scheduleSignature,preview.scheduleSignature);
   assert.deepEqual(f.logs.find(l=>l.action==='INTERNAL_PACKING_LIST_CREATED').metadata.snapshot,JSON.parse(JSON.stringify(preview)));
   assert(packing.ready({...f.bill,journey:f.journey}));f.journey.departureDate='2026-11-02T00:00:00.000Z';assert.equal(packing.ready({...f.bill,journey:f.journey}),false);
  }else if(kind==='header'){
   const preview=(await header.read(f.tx,selection(f),'KPL')).data;
   await header.save(f.tx,user,{selection:selection(f),headerNumber:'KPL',confirmed:true,acceptWarnings:true},'header.xlsx',100,preview);
   assert.deepEqual(f.logs.find(l=>l.action==='PACKING_HEADER_CREATED').metadata.snapshot,JSON.parse(JSON.stringify(preview)));
  }else await packing.saveReport(f.tx,user,'bl',{version:f.bill.version,report:{status:'DRAFT',sourceFileIds:[],groups:[],inspector:'',notes:''}});
  assert.deepEqual(f.bill.registerData.register,original.register);assert.deepEqual(f.bill.registerData.historical,original.historical);
  assert.equal(Object.hasOwn(f.bill.registerData.operational,'deadlines'),legacy);assert.deepEqual(f.bill.registerData.operational.deadlines,original.operational.deadlines);assert.equal(Object.hasOwn(f.bill.registerData.operational,'deadlineScope'),false);assert.equal(Object.hasOwn(f.bill.registerData.operational,'legacyDeadlines'),false);assert.deepEqual(await fs.readFile(archive),archivedBytes);
 }
});
test('linked confirmed publication requires a preview schedule token while previews and drafts remain available',async()=>{
 const f=fixture(),preview=(await packing.read(f.tx,'bl',request(f))).data;
 for(const token of [undefined,null,''])await assert.rejects(packing.read(f.tx,'bl',{...request(f),confirmed:true,scheduleSignature:token}),e=>e.status===409);
 await assert.rejects(packing.read(f.tx,'bl',{...request(f),fingerprint:'stale',scheduleSignature:preview.scheduleSignature}),e=>e.status===409);
 assert((await packing.read(f.tx,'bl',{...request(f),sourceType:'BL_DRAFT',draft:true,confirmed:true})).data.draft);
 const before=structuredClone(f.bill);f.journey.departureDate='2026-11-02T00:00:00.000Z';const current=(await packing.read(f.tx,'bl',request(f))).data;
 await assert.rejects(packing.save(f.tx,user,'bl',{...request(f),confirmed:true,scheduleSignature:current.scheduleSignature},file,preview),e=>e.status===409);
 assert.equal(f.writes.length,0);assert.deepEqual(f.bill,before);
});
test('internal workbook shows parent dates and unrelated parent version changes do not invalidate it',async()=>{
 const f=fixture(),preview=(await packing.read(f.tx,'bl',request(f))).data;
 const book=await packing.workbook(preview),loaded=new ExcelJS.Workbook();await loaded.xlsx.load(await book.xlsx.writeBuffer());const cells=[];loaded.eachSheet(s=>s.eachRow(r=>r.eachCell(c=>cells.push(c.value))));
 assert(cells.some(v=>String(v).includes('2026-11-01')));assert(cells.some(v=>String(v).includes('2026-11-08')));assert(cells.some(v=>String(v).includes('2026-11-10')));assert(cells.some(v=>String(v).includes('2026-11-11')));assert(!cells.some(v=>String(v).includes('2020-01-01')));
 f.journey.version++;assert.equal((await packing.read(f.tx,'bl',request(f))).data.scheduleSignature,preview.scheduleSignature);
});
test('standalone records retain legacy schedule and old signed-source metadata remains readable',async()=>{
 const f=fixture();delete f.bill.journeyId;delete f.bill.journey;const preview=(await packing.read(f.tx,'bl',request(f))).data;
 assert.equal(preview.departureDate,'2020-01-01T00:00:00.000Z');assert.equal(preview.arrivalDate,'2020-01-02T00:00:00.000Z');assert.equal(preview.storageUntil,'2020-01-03');
 await packing.save(f.tx,user,'bl',{...request(f),confirmed:true},file,preview);delete f.bill.registerData.internalPackingList.scheduleSignature;assert(packing.ready(f.bill));
});
test('fresh internal PL uses the current parent schedule, independently of the old source fingerprint',async()=>{
 const f=fixture(),original=structuredClone(f.bill.registerData);const first=(await packing.read(f.tx,'bl',request(f))).data;
 assert.equal(first.departureDate,f.journey.departureDate);assert.equal(first.arrivalDate,f.journey.arrivalDate);assert.equal(first.storageUntil,f.journey.data.deadlines.storageUntil);assert.equal(first.demurrageFrom,f.journey.data.deadlines.demurrageFrom);assert.match(first.scheduleSignature,/^[a-f0-9]{64}$/);
 f.journey.arrivalDate='2026-11-09T00:00:00.000Z';const next=(await packing.read(f.tx,'bl',request(f))).data;
 assert.equal(next.fingerprint,first.fingerprint);assert.notEqual(next.scheduleSignature,first.scheduleSignature);assert.equal(next.arrivalDate,f.journey.arrivalDate);assert.deepEqual(f.bill.registerData,original);assert.equal(f.writes.length,0);
});
