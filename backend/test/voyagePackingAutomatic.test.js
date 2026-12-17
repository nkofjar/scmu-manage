const test=require('node:test'),assert=require('node:assert/strict');
const service=require('../src/services/voyagePacking');

// All persistence is synthetic; the isolated preload denies shared DB/env reads.
function fixture(){
 const journey={id:'journey',version:1,vesselName:'KM UJI',voyageNumber:'10',period:'2026-11',data:{keep:'existing'}};
 const bills=[1,2].map(n=>({id:'b'+n,journeyId:journey.id,jobId:'job'+n,version:1,contentVersion:1,billNumber:'BL'+n,vesselName:journey.vesselName,voyageNumber:journey.voyageNumber,shipperName:'Sender',consigneeName:'Receiver',containers:[{number:'CONT'+n,seal:'SEAL'+n}],files:[],allocations:[],shipment:{mode:'SEA',status:'PENDING'},registerData:{containers:[{number:'CONT'+n,seal:'SEAL'+n,size:'20',goodsDescription:'BL cargo'}]}}));
 const writes=[];
 const tx={
  seaBill:{findFirst:async({where})=>bills.find(b=>b.id===where.id),findUnique:async({where})=>bills.find(b=>b.id===where.id),update:async({where,data})=>{writes.push(['bill',where.id]);const b=bills.find(b=>b.id===where.id);Object.assign(b,{...data,version:b.version+1});return b;}},
  jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},
  shippingJourney:{findUnique:async({where})=>where.id===journey.id?journey:null,update:async({data})=>{writes.push(['journey']);return Object.assign(journey,{...data,version:journey.version+1});}},
  seaBillFile:{create:async({data})=>{writes.push(['file',data.billId]);const file={...data,id:'f'+writes.length};bills.find(b=>b.id===data.billId).files.push(file);return file;}},
  activityLog:{create:async({data})=>{writes.push(['audit']);return data;}}
 };
 journey.bills=bills;
 return {tx,bills,journey,writes,body:{selection:bills.map(b=>({id:b.id,version:b.version})),config:{number:'RPL-AUTO'}}};
}
test('two independent original XLSX uploads aggregate through real preview save historical read and workbook readback',async t=>{
 const fs=require('node:fs/promises'),path=require('node:path'),ExcelJS=require('exceljs'),{randomUUID,createHash}=require('node:crypto');
 const auto=require('../src/services/partnerPackingAuto'),files=require('../src/services/jobFiles'),importer=require('../src/services/packingImport');
 const f=fixture(),root=await fs.mkdtemp(path.join(process.env.TMPDIR,'packing-integration-')),logs=[],originals=[];
 t.mock.method(files,'filePath',name=>path.join(root,name));
 f.tx.seaBill.updateMany=async({where,data})=>{const b=f.bills.find(b=>b.id===where.id&&b.version===where.version);if(!b)return {count:0};Object.assign(b,{registerData:data.registerData,version:b.version+1});return {count:1};};
 f.tx.seaBillRevision={create:async({data})=>data};
 f.tx.seaBillFile.findMany=async({where})=>f.bills.flatMap(b=>b.files.filter(file=>where.filename.in.includes(file.filename)).map(file=>({filename:file.filename,bill:{id:b.id,billNumber:b.billNumber}})));
 f.tx.activityLog.create=async({data})=>{logs.push(structuredClone(data));return data;};
 f.tx.activityLog.findMany=async({where})=>logs.filter(log=>log.action===where.action&&log.entityId===where.entityId);
 try{
  const blContainers=structuredClone(f.bills.map(b=>b.containers)),sourceNumbers=['SPNU2942265','ABCD1234567'];
  for(const [i,b] of f.bills.entries()){
   const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Original');sheet.addRow(['NO B/L: SOURCE-REF-'+i]);sheet.addRow([sourceNumbers[i]+' / SEAL SOURCE-SEAL-'+i]);sheet.addRow(['MERK: Shop '+i]);sheet.addRow(['COLY','NAMA BARANG']);sheet.addRow([i?19:7,i?'Sugar':'Rice']);
   const buffer=Buffer.from(await book.xlsx.writeBuffer()),filename=randomUUID()+'.xlsx';await fs.writeFile(files.filePath(filename),buffer,{flag:'wx'});originals.push({filename,hash:createHash('sha256').update(buffer).digest('hex')});
   const result=await auto.upload(f.tx,{id:'staff'},b.id,{version:b.version},{filename,originalname:'partner-'+b.id+'.xlsx',mimetype:importer.MIME,size:buffer.length});
   assert.equal(result.document.status,'READY');assert.equal(result.retained,true);assert.equal(result.version,b.version);assert.equal(b.registerData.partnerPackingDocument.sourceFileId,result.fileId);assert.equal(Object.hasOwn(b.registerData,'partnerPackingAuto'),false);assert.equal(Object.hasOwn(b.registerData,'operational'),false);
  }
  const selection=f.bills.map(b=>({id:b.id,version:b.version})),{data}=await service.read(f.tx,{selection,config:{number:'REAL-AUTO'}});
  assert.equal(data.documentScope,'VOYAGE');assert.equal(data.sourceFirst,true);assert.equal(data.draft,false);assert.equal(data.containerCount,2);assert.deepEqual(data.records.map(r=>r.rows[0].number),sourceNumbers);assert.deepEqual(f.bills.map(b=>b.containers),blContainers);assert.deepEqual(data.records.map(r=>r.rows[0].quantity),[7,19]);assert(data.records.every(r=>r.rows[0].sourceType==='PARTNER_PL'));assert.deepEqual(data.records.flatMap(r=>r.rows[0].sources.map(s=>s.billId)),['b1','b2']);
  const buffer=Buffer.from(await (await service.workbook(data)).xlsx.writeBuffer());await fs.writeFile(files.filePath('aggregate.xlsx'),buffer,{flag:'wx'});
  const snapshot=await service.save(f.tx,{id:'staff'},{selection,confirmed:true,fingerprint:data.fingerprint},{filename:'aggregate.xlsx',originalName:'aggregate.xlsx',mimeType:importer.MIME,size:buffer.length},data);
  assert.deepEqual(f.journey.data.voyagePacking.billIds,['b1','b2']);assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
  for(const b of f.bills){const file=b.files.find(file=>file.category===service.CATEGORY);assert.deepEqual(await service.savedSnapshot(f.tx,b.id,file.id),snapshot);assert.equal(b.registerData.partnerPackingDocument.groups[0].items[0].packages,b.id==='b1'?7:19);}
  const readback=new ExcelJS.Workbook();await readback.xlsx.load(await fs.readFile(files.filePath('aggregate.xlsx')));const rows=readback.getWorksheet('Sumber B-L').getSheetValues().filter(Boolean).slice(1);assert.deepEqual(rows.map(r=>[r[1],r[7],r[8],r[14]]),[['BL1',7,'KOLI','PARTNER_PL'],['BL2',19,'KOLI','PARTNER_PL']]);
  for(const source of originals)assert.equal(createHash('sha256').update(await fs.readFile(files.filePath(source.filename))).digest('hex'),source.hash);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
const scopeConflict=error=>error.status===409&&/seluruh B\/L aktif/i.test(error.message);
function sourceDocument(bill){
 const auto=require('../src/services/partnerPackingAuto');
 bill.files.push({id:'pl-'+bill.id,filename:'partner-'+bill.id+'.xlsx',category:'PACKING_LIST',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 // PL identity is independent of the administrative B/L link.
 const number='SOURCE-'+bill.id;
 bill.registerData.partnerPackingDocument={status:'READY',sourceFileId:'pl-'+bill.id,sourceHash:require('node:crypto').createHash('sha256').update('synthetic-source-'+bill.id).digest('hex'),issues:[],warnings:[],groups:[{id:'group-'+bill.id,containerNumber:number,sealNumber:'SOURCE-SEAL',sourceFileId:'pl-'+bill.id,recipientName:'Shop',items:[{id:'item-'+bill.id,description:'Rice',packages:7,packageUnit:'SAK'}]}],containers:[{number,seal:'SOURCE-SEAL',size:'40'}],sourceHeader:{billNumber:'SOURCE-REFERENCE'},headings:['COLY','NAMA BARANG'],parser:'SOURCE_ONLY_FIXTURE'};
 bill.registerData.partnerPackingDocument.detailsHash=auto.basis(bill);
 assert.equal(Object.hasOwn(bill.registerData,'partnerPackingAuto'),false);
 assert.equal(Object.hasOwn(bill.registerData,'operational'),false);
}


test('new source-only preview awaits current source-byte verification before rendering rows',async t=>{
 const f=fixture();sourceDocument(f.bills[0]);
 const auto=require('../src/services/partnerPackingAuto'),calls=[];
 t.mock.method(auto,'verifySource',async bill=>{await Promise.resolve();calls.push(bill.id);throw Object.assign(new Error('source bytes changed'),{status:409});});
 await assert.rejects(service.read(f.tx,f.body),error=>error.status===409&&error.message==='source bytes changed');
 assert.deepEqual(calls,['b1']);assert.deepEqual(f.writes,[]);
});

test('source-only full active scope publishes all bills and re-verifies every source-only document at save',async t=>{
 const f=fixture();f.bills.forEach(sourceDocument);
 const calls=[];t.mock.method(require('../src/services/partnerPackingAuto'),'verifySource',async bill=>{calls.push(bill.id);});
 const {data}=await service.read(f.tx,f.body);
 assert.deepEqual(data.selection,f.body.selection);assert(data.records.every(r=>r.rows[0].sourceType==='PARTNER_PL'));assert.deepEqual(data.records.map(r=>r.rows[0].number),['SOURCE-b1','SOURCE-b2']);
 const saved=await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'all-active.xlsx'},data);
 assert.deepEqual(calls,['b1','b2','b1','b2']);assert.deepEqual(saved.journeyBillIds,['b1','b2']);
 assert.deepEqual(f.journey.data.voyagePacking.billIds,['b1','b2']);assert.equal(f.journey.data.keep,'existing');
 assert(f.bills.every(b=>b.files.some(file=>file.filename==='all-active.xlsx')));
 assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 f.bills[0].registerData.partnerPackingDocument.groups[0].items[0].packages=8;
 assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');
});

test('adding an active bill after source-only preview rejects save on its fresh transaction read before writes',async t=>{
 const f=fixture();sourceDocument(f.bills[0]);
 t.mock.method(require('../src/services/partnerPackingAuto'),'verifySource',async()=>{});
 const {data}=await service.read(f.tx,f.body),previousPointer={filename:'existing.xlsx',billIds:['historic']};
 f.journey.data.voyagePacking=previousPointer;
 const added=structuredClone(f.bills[1]);Object.assign(added,{id:'b3',jobId:'job3',billNumber:'BL3'});f.bills.push(added);
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'rejected.xlsx'},data),scopeConflict);
 assert.deepEqual(f.writes,[]);assert.strictEqual(f.journey.data.voyagePacking,previousPointer);
});

test('save cannot publish a forged legacy subset after an omitted sibling gains source-only metadata',async()=>{
 for(const status of ['READY','PARTIAL','UNREADABLE']){
  const f=fixture();f.body.selection=f.body.selection.slice(0,1);
  const {data}=await service.read(f.tx,f.body);sourceDocument(f.bills[1]);f.bills[1].registerData.partnerPackingDocument.status=status;
  const original={filename:'previous.xlsx',billIds:['b1','b2']};f.journey.data.voyagePacking=original;
  await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,allActive:false,fingerprint:data.fingerprint},{filename:'subset.xlsx'},data),scopeConflict);
  assert.deepEqual(f.writes,[]);assert.strictEqual(f.journey.data.voyagePacking,original);
 }
});

test('source-only scope rejects omission of a manual active sibling and never accepts a selected-only source set',async()=>{
 const f=fixture();sourceDocument(f.bills[0]);f.body.selection=f.body.selection.slice(0,1);
 await assert.rejects(service.read(f.tx,f.body),scopeConflict);assert.deepEqual(f.writes,[]);
});

test('source-only scope excludes trash deleted and both archive representations',async t=>{
 const f=fixture();f.bills.forEach(sourceDocument);const inactiveTemplate=fixture().bills[1];
 const calls=[];t.mock.method(require('../src/services/partnerPackingAuto'),'verifySource',async bill=>{calls.push(bill.id);});
 const mutations=[b=>{b.registerData.trash={deletedAt:'2026-11-01'};},b=>{b.deletedAt='2026-11-01';},b=>{b.archivedAt='2026-11-01';},b=>{b.registerData.archivedAt='2026-11-01';}];
 mutations.forEach((mutate,i)=>{const b=structuredClone(inactiveTemplate);b.id='inactive'+i;b.registerData.partnerPackingDocument={status:'PARTIAL'};mutate(b);f.bills.push(b);});
 const {data}=await service.read(f.tx,f.body);
 assert.deepEqual(data.journeyBillIds,['b1','b2']);assert.deepEqual(data.selection,f.body.selection);assert.deepEqual(calls,['b1','b2']);
 await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'active-only.xlsx'},data);
 assert.deepEqual(f.journey.data.voyagePacking.billIds,['b1','b2']);assert(f.bills.slice(2).every(b=>!b.files.some(file=>file.filename==='active-only.xlsx')));
});

test('legacy journey and unlinked standalone explicit subsets remain available without source-only metadata',async t=>{
 const calls=[];t.mock.method(require('../src/services/partnerPackingAuto'),'verifySource',async bill=>{calls.push(bill.id);});
 for(const linked of [true,false]){
  const f=fixture();if(!linked)f.bills.forEach(b=>{b.journeyId=null;});
  Object.assign(f.bills[0],{packages:7,packageUnit:'SAK'});
  f.body.selection=f.body.selection.slice(0,1);const {data}=await service.read(f.tx,f.body);
  assert.deepEqual(data.selection,f.body.selection);
  await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'legacy-subset.xlsx'},data);
  assert(f.bills[0].files.some(file=>file.filename==='legacy-subset.xlsx'));assert.deepEqual(f.bills[1].files,[]);
 }
 assert.deepEqual(calls,[]);
});

test('source bytes changed after preview deny new save before any publication writes',async t=>{
 const f=fixture();sourceDocument(f.bills[0]);
 const fs=require('node:fs/promises'),{createHash}=require('node:crypto'),filePath=require('../src/services/jobFiles').filePath;
 let bytes=Buffer.from('synthetic original source bytes');
 f.bills[0].registerData.partnerPackingDocument.sourceHash=createHash('sha256').update(bytes).digest('hex');
 f.bills[0].registerData.partnerPackingDocument.detailsHash=require('../src/services/partnerPackingAuto').basis(f.bills[0]);
 const expectedPath=filePath(f.bills[0].files[0].filename);
 t.mock.method(fs,'readFile',async filename=>{assert.equal(filename,expectedPath);return bytes;});
 const {data}=await service.read(f.tx,f.body);bytes=Buffer.from('changed synthetic source bytes');
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'rejected.xlsx'},data),error=>error.status===409&&/sumber PL mitra berubah/i.test(error.message));
 assert.deepEqual(f.writes,[]);
});

test('source details changed after preview deny save before any publication writes',async t=>{
 const f=fixture();sourceDocument(f.bills[0]);
 const fs=require('node:fs/promises'),{createHash}=require('node:crypto'),auto=require('../src/services/partnerPackingAuto');
 const bytes=Buffer.from('synthetic unchanged source bytes'),document=f.bills[0].registerData.partnerPackingDocument;
 document.sourceHash=createHash('sha256').update(bytes).digest('hex');document.detailsHash=auto.basis(f.bills[0]);
 t.mock.method(fs,'readFile',async()=>bytes);
 const {data}=await service.read(f.tx,f.body);document.groups[0].items[0].packages=999;
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'rejected.xlsx'},data),error=>error.status===409&&/rincian sumber PL mitra berubah/i.test(error.message));
 assert.deepEqual(f.writes,[]);
});

test('saved history does not consult mutable source-only document bytes',async t=>{
 const f=fixture();sourceDocument(f.bills[0]);
 t.mock.method(require('../src/services/partnerPackingAuto'),'verifySource',async()=>{throw new Error('history must not verify current source');});
 const snapshot={kind:service.kind,records:[{billId:'b1',source:'immutable synthetic historical snapshot'}]};
 f.bills[0].files.push({id:'history',filename:'historic.xlsx',category:service.CATEGORY});
 f.tx.activityLog.findMany=async()=>[{metadata:{fileId:'history',seaBillId:'b1',snapshot}}];
 assert.deepEqual(await service.savedSnapshot(f.tx,'b1','history'),snapshot);assert.deepEqual(f.writes,[]);
});

test('source-only journey preview cannot omit any document status even with a forged opt-out',async()=>{
 for(const status of ['READY','PARTIAL','UNREADABLE']){
  const f=fixture();sourceDocument(f.bills[1]);f.bills[1].registerData.partnerPackingDocument.status=status;
  f.body.selection=f.body.selection.slice(0,1);f.body.allActive=false;f.body.config.allActive=false;
  await assert.rejects(service.read(f.tx,f.body),scopeConflict,status);
  assert.deepEqual(f.writes,[]);
 }
});

