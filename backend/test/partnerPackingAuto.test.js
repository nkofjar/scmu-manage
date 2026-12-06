const test=require('node:test');
const assert=require('node:assert/strict');
const ExcelJS=require('exceljs');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const files=require('../src/services/jobFiles');
const importer=require('../src/services/packingImport');
function bill(){return {id:'a',jobId:'j',version:1,contentVersion:1,billNumber:'BL-A',vesselName:'KM TEST',voyageNumber:'01',containers:[{number:'SPNU2942265',seal:'57100563',size:'20'}],files:[],allocations:[],registerData:{financial:{keep:true},operational:{deadlines:{etaDate:'2020-01-01',evidence:'original'},unloading:{status:'PENDING'}}},shipment:{mode:'SEA',status:'PENDING'}};}
function fixture(record){return {seaBill:{findUnique:async()=>record,findFirst:async()=>record,update:async({data})=>{if(data.registerData)record.registerData=data.registerData;if(data.version)record.version++;return record;},updateMany:async({where,data})=>{if(where.version!==record.version)return {count:0};if(data.registerData)record.registerData=data.registerData;if(data.version)record.version++;return {count:1};}},seaBillFile:{findMany:async()=>[]},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},activityLog:{create:async()=>{}}};}
async function workbook({count=12,number='SPNU2942265',seal='57100563',headers=[]}={}){const book=new ExcelJS.Workbook(),s=book.addWorksheet('PL');for(const h of headers)s.addRow(h);s.addRow([`${number} / SEAL ${seal}`]);s.addRow(['MERK: Recipient']);s.addRow(['COLY','NAMA BARANG','M3/TN']);s.addRow([count,'Goods',0.8]);return Buffer.from(await book.xlsx.writeBuffer());}
async function withSource(options,run){const record=bill(),filename='auto-'+randomUUID()+'.xlsx',target=path.join(process.env.TMPDIR,filename),original=files.filePath;await fs.writeFile(target,await workbook(options));record.files=[{id:'source',category:'PACKING_LIST',filename,mimeType:importer.MIME,originalName:'partner.xlsx'}];files.filePath=()=>target;try{await run(record,fixture(record));}finally{files.filePath=original;await fs.unlink(target);}}
test('source reader persists document details without confirming or changing B/L cargo',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 await withSource({},async(record,tx)=>{const before=structuredClone(record.registerData),result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.equal(result.matching,undefined);assert.deepEqual(result.document.containers,['SPNU2942265']);assert.equal(result.fileId,'source');assert.equal(result.version,2);assert.deepEqual(record.registerData.operational,before.operational);assert.deepEqual(record.registerData.financial,before.financial);const d=record.registerData.partnerPackingDocument;assert.equal(d.groups[0].items[0].packages,12);assert.equal(d.groups[0].items[0].volumeCbm,null);assert.equal(d.sourceHash.length,64);await auto.verifySource(record);});
});
test('source details integrity is independent from B/L identities and manual corrections',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({},async(record,tx)=>{
  await auto.apply(tx,{id:'staff'},'a','source',{version:1});
  for(const mutate of [b=>b.containers=[],b=>b.billNumber='CHANGED',b=>b.vesselName='Other',b=>b.registerData.manualPacking={groups:[]},b=>b.registerData.operational.packing={groups:[]}]){const b=structuredClone(record);mutate(b);assert.doesNotThrow(()=>auto.verifyDetails(b));}
  for(const mutate of [d=>d.groups[0].items[0].packages=99,d=>d.containers=[],d=>d.sourceHeader={billNumber:'FORGED'},d=>d.status='READY',d=>d.issues=[],d=>d.warnings=[],d=>d.sourceHash='changed',d=>d.sourceFileId='foreign']){const b=structuredClone(record);mutate(b.registerData.partnerPackingDocument);assert.throws(()=>auto.verifyDetails(b),e=>e.status===409);}
 });
});
test('automatic routes accept multipart and explicit reread, preserve committed originals and clean only uncommitted or duplicate uploads',async()=>{
 const express=require('express'),jpt=require('../src/services/jpt'),sea=require('../src/services/seaBills');
 const auto=require('../src/services/partnerPackingAuto'),register=require('../src/services/blRegister');
 const originals={mutableJob:jpt.mutableJob,upload:auto.upload,transaction:jpt.transaction,uploadAny:files.uploadAny,validateAttachment:files.validateAttachment,removeFile:files.removeFile,guard:auto.guard,attach:sea.attach,apply:auto.apply,get:register.get};
 const record=bill();let removed=[],failTransaction=false,uploaded=false,duplicate=false,calls=0;
 jpt.transaction=async cb=>{if(failTransaction)throw Object.assign(new Error('stale'),{status:409});return cb({});};
 files.uploadAny=(req,res,done)=>{req.file={filename:'uploaded.xlsx',originalname:'partner.xlsx',size:10,mimetype:importer.MIME};req.body={version:1};uploaded=true;done();};files.validateAttachment=async()=>{};files.removeFile=async name=>removed.push(name);
 jpt.mutableJob=async()=>({});register.get=async()=>record;auto.guard=async()=>record;auto.upload=async()=>({fileId:duplicate?'old':'new',version:2,document:{status:'READY',issues:[],containers:['SPNU2942265']},retained:!duplicate});
 auto.apply=async()=>{calls++;return {fileId:'old',version:2,document:{status:'READY',issues:[],containers:['SPNU2942265']}};};
 const key=require.resolve('../src/routes/packingImport');delete require.cache[key];const router=require(key);
 assert(router.stack.some(l=>l.route?.path==='/:id/packing-import/automatic'),'multipart automatic endpoint is registered');
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:'staff',role:'ADMIN'};next();});app.use(router);app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port;
 try{let response=await fetch(url+'/a/packing-import/automatic',{method:'POST'});assert.equal(response.status,201);assert.equal((await response.json()).fileId,'new');assert(uploaded);assert.deepEqual(removed,[]);duplicate=true;response=await fetch(url+'/a/packing-import/automatic',{method:'POST'});assert.equal(response.status,201);assert.deepEqual(removed,['uploaded.xlsx']);failTransaction=true;response=await fetch(url+'/a/packing-import/automatic',{method:'POST'});assert.equal(response.status,409);assert.deepEqual(removed,['uploaded.xlsx','uploaded.xlsx']);failTransaction=false;response=await fetch(url+'/a/packing-import/old/automatic',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({version:2})});assert.equal(response.status,200);assert.equal(calls,1);
  duplicate=false;const removalsBefore=removed.length,handler=router.stack.find(layer=>layer.route?.path==='/:id/packing-import/automatic').route.stack.at(-1).handle;let serializationError;
  await handler({params:{id:'a'},user:{id:'staff'}},{status(){return this;},json(){throw new Error('response serialization failed after commit');}},error=>{serializationError=error;});
  assert.match(serializationError.message,/serialization/);assert.equal(removed.length,removalsBefore,'committed original survives response failure');
 }
 finally{await new Promise(r=>server.close(r));Object.assign(jpt,{transaction:originals.transaction,mutableJob:originals.mutableJob});Object.assign(files,{uploadAny:originals.uploadAny,validateAttachment:originals.validateAttachment,removeFile:originals.removeFile});Object.assign(auto,{guard:originals.guard,apply:originals.apply});auto.upload=originals.upload;sea.attach=originals.attach;register.get=originals.get;delete require.cache[key];}
});
test('upload service attaches once and deduplicates byte-identical sources without B/L mutations',async()=>{
 const auto=require('../src/services/partnerPackingAuto'),sea=require('../src/services/seaBills');await withSource({},async(record,tx)=>{record.files=[];let attachments=0;const original=sea.attach;sea.attach=async(tx,user,jobId,id,body,file)=>{attachments++;assert.equal(body.category,'PACKING_LIST');assert.equal(body.version,1);record.files.push({id:'new',category:'PACKING_LIST',filename:file.filename,mimeType:file.mimetype,originalName:file.originalname});record.version++;};try{const uploaded={filename:'test.xlsx',mimetype:importer.MIME,originalname:'test.xlsx'};const result=await auto.upload(tx,{id:'staff'},'a',{version:1},uploaded);assert.equal(result.document.status,'PARTIAL');assert.equal(result.version,3);assert.equal(result.retained,true);const duplicate=await auto.upload(tx,{id:'staff'},'a',{version:3},uploaded);assert.equal(duplicate.fileId,'new');assert.equal(duplicate.version,3);assert.equal(duplicate.retained,false);assert.equal(attachments,1);assert.equal(record.registerData.packingImports.length,1);}finally{sea.attach=original;}});
});
test('reread is idempotent and explicit replacement retains history and all manual corrections',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({},async(record,tx)=>{
  record.registerData.operational.packing={status:'CONFIRMED',groups:[{description:'CORRECTED'}]};record.registerData.manualPacking={groups:[{description:'manual'}]};const manual=structuredClone(record.registerData.operational),before=structuredClone(record.registerData.manualPacking);
  await auto.apply(tx,{id:'staff'},'a','source',{version:1});const first=structuredClone(record.registerData.partnerPackingDocument);
  assert.equal((await auto.apply(tx,{id:'staff'},'a','source',{version:2})).version,2);assert.equal(record.registerData.partnerPackingDocumentHistory.length,0);
  record.vesselName='DIFFERENT';assert.equal((await auto.apply(tx,{id:'staff'},'a','source',{version:2})).version,2);
  await fs.writeFile(files.filePath(record.files[0].filename),await workbook({count:99}));await assert.rejects(auto.verifySource(record),e=>e.status===409);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:2});assert.equal(result.version,3);assert.equal(record.registerData.partnerPackingDocument.groups[0].items[0].packages,99);assert.deepEqual(record.registerData.partnerPackingDocumentHistory,[first]);assert.deepEqual(record.registerData.operational,manual);assert.deepEqual(record.registerData.manualPacking,before);assert.equal(record.registerData.packingImports.length,2);await auto.verifySource(record);
 });
});
test('summary-only recipients preserve unknown counts while incomplete item rows remain partial',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({count:null},async(record,tx)=>{const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.equal(record.registerData.partnerPackingDocument.groups[0].items[0].packages,null);});
 await withSource({},async(record,tx)=>{const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);book.worksheets[0].spliceRows(4,1);await book.xlsx.writeFile(target);const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');const g=record.registerData.partnerPackingDocument.groups[0];assert.deepEqual(g.items,[]);assert.equal(g.summaryPackages,undefined);assert.equal(g.packageUnit,undefined);});
});
test('source heading differences are accepted but internally conflicting source headers remain partial',async()=>{
 const auto=require('../src/services/partnerPackingAuto');for(const headers of [[['KM OTHER V. 02']],[['NO B/L: FOREIGN']],[['KAPAL: KM TEST'],['KAPAL: KM OTHER']]])await withSource({headers},async(record,tx)=>{const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.equal(record.registerData.partnerPackingDocument.groups.length,1);});
 await withSource({},async(record,tx)=>{const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);book.worksheets[0].addRow([5,null,1]);await book.xlsx.writeFile(target);const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert(result.document.issues.some(w=>/no description/.test(w)));});
});
test('automatic writes reject stale versions, archives, trash, closed jobs and locked journeys without writes',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({},async(record,tx)=>{for(const mutate of [b=>b.version=9,b=>b.archivedAt='2026-01-01',b=>b.registerData.archivedAt='2026-01-01',b=>b.registerData.trash={deletedAt:'2026-01-01'},b=>{b.journeyId='voyage';b.journey={id:'voyage',archivedAt:'2026-01-01'};}]){const candidate=structuredClone(record);mutate(candidate);const isolated=fixture(candidate);let writes=0;isolated.seaBill.updateMany=async()=>{writes++;return {count:1};};await assert.rejects(auto.apply(isolated,{id:'staff'},'a','source',{version:1}),e=>e.status===409);assert.equal(writes,0);}tx.jobOrder.findUnique=async()=>({status:'CLOSED'});await assert.rejects(auto.apply(tx,{id:'staff'},'a','source',{version:1}),e=>e.status===409);});
});
test('source reading retains differing equipment size and flags ambiguous quantity units',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 for(const mutation of [s=>s.getCell('A1').value+=' / 40 FT',s=>s.getCell('A3').value='COLY (SAK)'])await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);mutation(book.worksheets[0]);await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.equal(record.registerData.operational.packing,undefined);assert.equal(record.registerData.partnerPackingDocument.groups[0].size,record.registerData.partnerPackingDocument.containers[0].size);if(!record.registerData.partnerPackingDocument.groups[0].size)assert(result.document.issues.some(i=>/satuan|unit/i.test(i)));
 });
});
test('automatic parsing cannot hide foreign incomplete container headers or explicit non-Colli row units',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 for(const mutate of [s=>{s.addRow(['ABCD1234567 / SEAL']);s.addRow(['MERK: Foreign']);s.addRow([5,'Foreign cargo']);},s=>{s.getCell('D3').value='SATUAN';s.getCell('D4').value='SAK';}])await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);mutate(book.worksheets[0]);await book.xlsx.writeFile(target);
  assert.equal((await auto.apply(tx,{id:'staff'},'a','source',{version:1})).document.status,'PARTIAL');assert.equal(record.registerData.operational.packing,undefined);
 });
});
test('automatic provenance retains complete parsed header and source warnings outside identity normalization',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({headers:[['MITRA: Partner Original'],['ETD: 2026-11-19']]},async(record,tx)=>{
  await auto.apply(tx,{id:'staff'},'a','source',{version:1});const saved=record.registerData.partnerPackingDocument;
  assert.equal(saved.sourceHeader.partnerName,'Partner Original');assert.equal(saved.sourceHeader.departureDate,'2026-11-19');assert(saved.warnings.some(w=>/M3\/TN/.test(w)));assert.equal(saved.parser,'BILBA_COLUMNS_V1');
 });
});
test('automatic upload never supersedes existing explicit manual cargo corrections',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({},async(record,tx)=>{
  record.registerData.manualPacking={status:'CONFIRMED',groups:[{id:'manual',goodsSummary:'Corrected manually'}]};const before=structuredClone(record.registerData.manualPacking);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.deepEqual(record.registerData.manualPacking,before);assert.equal(record.registerData.operational.packing,undefined);
 });
});
test('saved partner summary corrections are not silently bypassed by automatic upload',async()=>{
 const auto=require('../src/services/partnerPackingAuto');await withSource({},async(record,tx)=>{
  record.registerData.partnerPackingSummaries={source:{sourceHash:'old',mode:'MANUAL',summary:{header:{},rows:[{containerNumber:'SPNU2942265',quantities:[{unit:'SAK',quantity:5}]}]}}};const before=structuredClone(record.registerData.partnerPackingSummaries);
  assert.equal((await auto.apply(tx,{id:'staff'},'a','source',{version:1})).document.status,'PARTIAL');assert.deepEqual(record.registerData.partnerPackingSummaries,before);
 });
});
test('authenticated backend route fixture uploads actual multipart XLSX, reads committed ownership and cleans stale staged bytes',async t=>{
 const express=require('express'),multer=require('multer'),jpt=require('../src/services/jpt'),prisma=require('../src/prisma');
 const record=bill(),tx=fixture(record),root=await fs.mkdtemp(path.join(process.env.TMPDIR,'packing-route-')),logs=[];
 tx.seaBillFile.create=async({data})=>{const file={...data,id:randomUUID()};record.files.push(file);return file;};tx.seaBillRevision={create:async({data})=>data};
 tx.activityLog.create=async({data})=>{logs.push(structuredClone(data));return data;};
 const originalReads={findUnique:prisma.seaBill.findUnique,findMany:prisma.seaBillFile.findMany,cargo:prisma.seaBillCargo.findMany};prisma.seaBill.findUnique=tx.seaBill.findUnique;prisma.seaBillFile.findMany=tx.seaBillFile.findMany;prisma.seaBillCargo.findMany=async()=>[];t.mock.method(jpt,'transaction',async fn=>fn(tx));t.mock.method(jpt,'mutableJob',async()=>({status:'IN_PROGRESS'}));
 let removalDone;
 t.mock.method(files,'filePath',name=>path.join(root,name));t.mock.method(files,'removeFile',async name=>{await fs.unlink(path.join(root,name));removalDone?.();});t.mock.method(files,'uploadAny',multer({storage:multer.diskStorage({destination:root,filename:(req,file,done)=>done(null,randomUUID()+'.xlsx')})}).single('file'));
 const routeKeys=['../src/routes/packingImport','../src/routes/blRegister'].map(name=>require.resolve(name));routeKeys.forEach(key=>delete require.cache[key]);
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-role'])req.user={id:'staff',role:req.headers['x-test-role']};next();});app.use('/api/bl-register',require('../src/routes/blRegister'));app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const url='http://127.0.0.1:'+server.address().port+'/api/bl-register/a',buffer=await workbook();
 const upload=async(version,role='ADMIN')=>{const body=new FormData();body.set('version',String(version));body.set('file',new Blob([buffer],{type:importer.MIME}),'partner.xlsx');return fetch(url+'/packing-import/automatic',{method:'POST',headers:role?{'x-test-role':role}:{},body});};
 try{
  assert.equal((await upload(1,null)).status,401);assert.equal((await upload(1,'CUSTOMER')).status,403);assert.deepEqual(await fs.readdir(root),[]);
  const response=await upload(1);assert.equal(response.status,201);const result=await response.json();assert.equal(result.document.status,'PARTIAL');assert.equal(result.version,3);assert.equal(record.files.length,1);
  let read=await fetch(url,{headers:{'x-test-role':'ADMIN'}});const persisted=await read.json();assert.equal(read.status,200,JSON.stringify(persisted));assert.equal(persisted.id,'a');assert.equal(persisted.version,result.version);assert.equal(persisted.registerData.partnerPackingDocument.sourceFileId,result.fileId);assert.equal(persisted.files.find(f=>f.id===result.fileId).billId,'a');assert.equal(persisted.registerData.partnerPackingDocument.parser,'BILBA_COLUMNS_V1');
  const originalNames=await fs.readdir(root);assert.equal(originalNames.length,1);assert.equal((await upload(1)).status,409);assert.deepEqual(await fs.readdir(root),originalNames);assert.equal(record.files.length,1);
  // The response is sent before the route's finally finishes unlinking the duplicate.
  const removed=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Duplicate upload cleanup did not complete')),3000);removalDone=()=>{clearTimeout(timer);resolve();};});
  assert.equal((await upload(3)).status,201);await removed;assert.deepEqual(await fs.readdir(root),originalNames);assert.equal(record.files.length,1);
  read=await fetch(url,{headers:{'x-test-role':'ADMIN'}});assert.equal((await read.json()).registerData.partnerPackingDocument.sourceFileId,result.fileId);assert(logs.some(log=>log.action==='PARTNER_PACKING_DOCUMENT_READ'&&log.metadata.sourceFileId===result.fileId));
 }finally{await new Promise(resolve=>server.close(resolve));prisma.seaBill.findUnique=originalReads.findUnique;prisma.seaBillFile.findMany=originalReads.findMany;prisma.seaBillCargo.findMany=originalReads.cargo;routeKeys.forEach(key=>delete require.cache[key]);await fs.rm(root,{recursive:true,force:true});}
});
test('unrecognized QTY tables and UOM units require attention rather than inventing empty summaries or KOLI',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 for(const header of [['QTY','NAMA BARANG','UNIT'],['COLY','NAMA BARANG','UOM']])await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);book.worksheets[0].getRow(3).values=header;book.worksheets[0].getRow(4).values=[12,'Rice','SAK'];await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL',header.join('/'));assert.equal(record.registerData.operational.packing,undefined);assert(result.document.issues.length);
 });
});
test('unknown ITEM cargo tables remain partial instead of fabricating a complete summary',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);
  book.worksheets[0].getRow(3).values=['QTY','ITEM','UOM'];book.worksheets[0].getRow(4).values=[12,'Rice','SAK'];await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});
  assert.equal(result.document.status,'PARTIAL');assert.equal(record.registerData.operational.packing,undefined);
  assert(record.registerData.partnerPackingDocument.warnings.some(w=>result.document.issues.includes(w)));
  assert.equal(record.registerData.packingImports[0].status,'PARTIAL');
 });
});
test('decorated UNIT source headers reject SAK rather than silently forcing KOLI',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);
  book.worksheets[0].getRow(3).values=['COLY','NAMA BARANG','UNIT (SAK)'];book.worksheets[0].getRow(4).values=[12,'Rice','SAK'];await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});
  assert.equal(result.document.status,'PARTIAL');assert.equal(record.registerData.operational.packing,undefined);
  assert(record.registerData.partnerPackingDocument.warnings.some(w=>/satuan|unit/i.test(w)&&result.document.issues.includes(w)));
 });
});
test('unknown nonempty source content fails closed independent of cargo header vocabulary',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 for(const rows of [[['AMOUNT','CONTENTS','MEASURE'],[12,'Rice','SAK']],[['Rice packed in twelve sacks']],[['QTY','ITEM','UOM'],[12,'Rice','SAK'],['COLY','NAMA BARANG'],[3,'Known cargo']]])await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);book.worksheets[0].spliceRows(3,2,...rows);await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL',JSON.stringify(rows));assert.equal(record.registerData.operational.packing,undefined);
  assert(record.registerData.partnerPackingDocument.warnings.some(w=>result.document.issues.includes(w)));
 });
});
test('recipient-only source metadata and comments remain unknown summaries without invented cargo',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);
  book.worksheets[0].spliceRows(3,2,['ALAMAT: Warehouse 12'],['TELP: 08123456789'],['CATATAN: Call before delivery'],['NOTE: Keep dry']);book.worksheets[0].insertRow(1,['PACKING LIST']);book.worksheets[0].insertRow(2,['NO B/L: BL-A']);await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');
  const group=record.registerData.partnerPackingDocument.groups[0];assert.equal(group.summaryPackages,undefined);assert.equal(group.packageUnit,undefined);assert.deepEqual(group.items,[]);
 });
});
test('supported repeated and dimension headers and labeled comments preserve exact COLY cargo',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);
  book.worksheets[0].insertRows(4,[['P','L','T'],['CATATAN: Keep dry'],['NO B/L: BL-A']]);book.worksheets[0].addRow(['SUB TOTAL',null,null]);book.worksheets[0].addRow(['NOTE: Call before delivery']);await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');
  const items=record.registerData.partnerPackingDocument.groups[0].items;assert.equal(items.length,1);assert.equal(items[0].packages,12);assert.equal(items[0].packageUnit,'KOLI');
 });
});
test('decorated source unit variants reject rather than guess, while exact KOLI stays supported',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 for(const [header,unit,expected] of [['SATUAN / SAK','SAK','PARTIAL'],['UOM-SAK','SAK','PARTIAL'],['UNIT_SAK','SAK','PARTIAL'],['UNIT (KOLI)','KOLI','PARTIAL'],['UOM','KOLI','READY']])await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);book.worksheets[0].getRow(3).values=['COLY','NAMA BARANG',header];book.worksheets[0].getRow(4).values=[12,'Rice',unit];await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,expected,header);
  if(header==='UOM')assert.equal(record.registerData.partnerPackingDocument.groups[0].items[0].packageUnit,'KOLI');else assert.equal(record.registerData.partnerPackingDocument.groups[0].items[0].packageUnit,null);
 });
});
test('nonempty cargo cells outside recognized columns cannot be silently discarded',async()=>{
 const auto=require('../src/services/partnerPackingAuto');
 await withSource({},async(record,tx)=>{
  const target=files.filePath(record.files[0].filename),book=new ExcelJS.Workbook();await book.xlsx.readFile(target);book.worksheets[0].getCell('D4').value='SAK';await book.xlsx.writeFile(target);
  const result=await auto.apply(tx,{id:'staff'},'a','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.equal(record.registerData.operational.packing,undefined);
  assert(record.registerData.partnerPackingDocument.warnings.some(w=>result.document.issues.includes(w)));
 });
});
module.exports={bill,fixture,workbook,withSource};
