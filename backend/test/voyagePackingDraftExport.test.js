const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
const ExcelJS=require('exceljs'),prisma=require('../src/prisma');
const service=require('../src/services/voyagePacking'),router=require('../src/routes/voyagePacking'),files=require('../src/services/jobFiles');
const mime=require('../src/services/packingImport').MIME;

function fixture(t,{draft=true}={}){
 const journey={id:'voyage',vesselName:draft?null:'KM UJI',voyageNumber:draft?null:'12',data:{voyagePacking:{filename:'historical.xlsx'}},version:1};
 const bills=[1,2].map(n=>({id:`b${n}`,jobId:`job${n}`,journeyId:journey.id,version:1,contentVersion:1,billNumber:draft&&n===2?null:`BL${n}`,vesselName:journey.vesselName,voyageNumber:journey.voyageNumber,shipperName:'Sender',consigneeName:'Shop',packageUnit:'SAK',packages:3,containers:[{number:`CONT${n}`,seal:`SEAL${n}`}],files:[],allocations:[],registerData:{containers:[{number:`CONT${n}`,goodsDescription:'Rice'}]},shipment:{mode:'SEA',status:'PENDING'}}));
 journey.bills=bills;
 const writes=[];
 const deny=(...args)=>{writes.push(args);assert.fail('draft path must not write');};
 for(const [model,methods] of Object.entries({
  seaBill:{findUnique:async({where})=>bills.find(b=>b.id===where.id),findFirst:async({where})=>bills.find(b=>b.id===where.id&&b.jobId===where.jobId),update:deny},
  jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},
  shippingJourney:{findUnique:async({where})=>where.id===journey.id?journey:null,update:deny},
  seaBillFile:{findMany:async()=>[],create:deny},seaBillCargo:{findMany:async()=>[]},activityLog:{create:deny},
 }))for(const [method,fn] of Object.entries(methods)){
  prisma[model][method]=fn;
  t.after(()=>{delete prisma[model][method];});
 }
 t.mock.method(prisma,'$transaction',deny);
 t.mock.method(fs,'writeFile',deny);
 const body={selection:bills.map(({id,version})=>({id,version})),outputScope:'VOYAGE',config:{number:'PL UJI/12'}};
 return {journey,bills,writes,body};
}
function editor(bill,source={mode:'MANUAL'}){
 const packingEditor=bill.registerData.packingEditor={revision:'8b60ecca-73c5-48f3-97cf-e2add64ea899',source,sender:'Sender',groups:[{recipient:'Shop',containerNumber:'EDITOR-CONT',seal:'SEAL',containerType:'40HC',items:[{description:'Rice',quantity:3,unit:'SAK'}]}]};
 return packingEditor;
}
function post(path,body){
 const handler=router.stack.find(layer=>layer.route?.path===path&&layer.route.methods.post)?.route.stack[0].handle;
 assert.equal(typeof handler,'function',`missing POST ${path}`);
 const response={headers:{},json(data){this.data=data;return this;},type(value){this.headers.type=value;return this;},attachment(value){this.headers.filename=value;return this;},send(value){this.buffer=value;return this;}};
 return new Promise((resolve,reject)=>{Promise.resolve(handler({body,user:{id:'staff'}},response,reject)).then(()=>resolve(response),reject);});
}
const preview='/voyage-packing/preview',download='/voyage-packing/draft-export',final='/voyage-packing';
const codes=data=>data.issues.map(issue=>issue.code);
const confirmed=(body,data)=>({...body,confirmed:true,fingerprint:data.fingerprint});

for(const [name,makeIncomplete,code,field] of [
 ['missing journey voyage despite populated B/L headers and print override',f=>{f.journey.voyageNumber=null;f.body.config.voyageNumber='Print override';},'MISSING_VOYAGE','voyageNumber'],
 ['missing journey vessel despite populated B/L headers',f=>{f.journey.vesselName='';},'MISSING_VESSEL','vesselName'],
 ['missing legacy B/L packages',f=>{f.bills[1].packages=null;},'INCOMPLETE_CARGO_ROW'],
 ['missing legacy B/L cargo description',f=>{f.bills[1].registerData.containers[0].goodsDescription=null;},'INCOMPLETE_CARGO_ROW'],
 ['missing legacy B/L cargo recipient',f=>{f.bills[1].consigneeName=null;},'INCOMPLETE_CARGO_ROW'],
 ['blank legacy B/L number',f=>{f.bills[1].billNumber='  ';},'MISSING_BILL_NUMBER'],
])test(`${name}: old and opt-in callers cannot publish`,async t=>{
 const f=fixture(t,{draft:false});makeIncomplete(f);
 const {data:legacy}=await service.read(prisma,f.body);
 assert.equal(legacy.draft,false,'retain the legacy read-only projection');
 t.mock.method(service,'workbook',()=>assert.fail('incomplete data must not reach workbook rendering'));
 await assert.rejects(post(final,confirmed(f.body,legacy)),error=>error.status===409&&/PL final/.test(error.message));
 await assert.rejects(service.save(prisma,{id:'staff'},confirmed(f.body,legacy),{filename:'must-not-write.xlsx'},legacy),error=>error.status===409&&/draf/i.test(error.message));
 const {data:draft}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(draft.draft,true);assert(codes(draft).includes(code));
 const {data:current}=await post(preview,f.body);
 assert.equal(current.draft,true);assert.deepEqual(current.blockingIssues,draft.blockingIssues);
 if(field){
  assert.equal(draft[field],f.journey[field],'B/L values and print overrides cannot fill the explicit journey blank');
  assert.equal(current[field],f.journey[field]);
  const replay=await post(preview,{...f.body,allowDraft:true,config:service.configOf(draft)});
  assert.equal(replay.data.fingerprint,draft.fingerprint);
 }
 await assert.rejects(post(final,confirmed(f.body,draft)),error=>error.status===409&&/PL final/.test(error.message));
 assert.deepEqual(f.writes,[]);
});

for(const [fact,clear] of [
 ['voyage',f=>{f.journey.voyageNumber=null;}],
 ['jumlah',f=>{f.bills[1].packages=null;}],
])test(`final route removes uncommitted workbook when the transaction finds missing ${fact}`,async t=>{
 const f=fixture(t,{draft:false}),stored=new Map(),previousPointer=f.journey.data.voyagePacking;
 const {data}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(data.draft,false);
 fs.writeFile.mock.mockImplementation(async(name,bytes,{flag})=>{assert.equal(flag,'wx');stored.set(name,bytes);});
 t.mock.method(files,'filePath',name=>name);
 t.mock.method(files,'removeFile',async name=>{assert(stored.delete(name),'cleanup must identify the exact uncommitted workbook');});
 prisma.$transaction.mock.mockImplementation(async run=>{
  assert.equal(stored.size,1);
  clear(f);
  return run(prisma);
 });
 await assert.rejects(post(final,confirmed(f.body,data)),error=>error.status===409&&/PL masih draf/.test(error.message)&&error.message.includes(fact));
 assert.equal(prisma.$transaction.mock.callCount(),1);assert.equal(files.removeFile.mock.callCount(),1);
 assert.equal(stored.size,0);assert.deepEqual(f.writes,[]);assert.strictEqual(f.journey.data.voyagePacking,previousPointer);
});

test('direct save does not promote an inferred quantity into a transaction-time override',async t=>{
 const f=fixture(t,{draft:false});delete f.body.config;
 const {data}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(data.draft,false);assert.equal(data.records[1].rows[0].quantity,3);
 f.bills[1].packages=null;
 await assert.rejects(service.save(prisma,{id:'staff'},confirmed(f.body,data),{filename:'never.xlsx'},data),error=>error.status===409&&/PL masih draf.*jumlah/.test(error.message));
 assert.deepEqual(f.writes,[]);
});

const longDescription='Cargo from the B/L. '.repeat(40).trim();
const longValueFrom=f=>{f.bills[0].registerData.containers[0].goodsDescription=longDescription;};
function workbookPayload(data,config){return {selection:data.selection,outputScope:data.documentScope,config,fingerprint:data.fingerprint};}
async function reopen(buffer){const book=new ExcelJS.Workbook();await book.xlsx.load(buffer);return book;}

test('draft export reopens an unchanged long B/L description and keeps exact scope and blanks',async t=>{
 const f=fixture(t);f.bills[0].registerData.containers[0].goodsDescription=null;
 f.bills[0].registerData.register={cargoDescription:longDescription};editor(f.bills[1]).groups[0].items[0].quantity=null;
 const {data}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(data.records[0].rows[0].description,longDescription);
 const {voyageConfig}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs');
 const payload=workbookPayload(data,voyageConfig(data));
 const result=await post(download,payload),book=await reopen(result.buffer);
 const detail=book.getWorksheet('Sumber B-L');assert.equal(detail.getCell('F2').value,longDescription);
 assert.equal(detail.getCell('A3').value,null);assert.equal(book.getWorksheet('Barang PL').getCell('D2').value,null);
 assert.match(book.getWorksheet('Packing List Kapal').getCell('A1').value,/^DRAF/);
 await assert.rejects(post(download,{...payload,selection:payload.selection.slice(0,1)}),{status:409});
 f.bills[0].registerData.register.cargoDescription=longDescription.replace('Cargo','Other');
 await assert.rejects(post(download,{...f.body,fingerprint:data.fingerprint}),{status:409});
 assert.deepEqual(f.writes,[]);
});

test('complete read-only download rebuilds workbook without publication or archive writes',async t=>{
 const f=fixture(t,{draft:false}),before=structuredClone(f.journey);
 const {data}=await post(preview,{...f.body,allowDraft:true});assert.equal(data.draft,false);
 const result=await post(download,workbookPayload(data,service.configOf(data))),book=await reopen(result.buffer);
 assert.deepEqual(result.headers,{type:mime,filename:'PL_UJI_12.xlsx'});
 assert.doesNotMatch(book.getWorksheet('Packing List Kapal').getCell('A1').value,/^DRAF/);
 assert.deepEqual(f.journey,before);assert.deepEqual(f.writes,[]);
 await assert.rejects(post(download,{...f.body,fingerprint:'stale'}),{status:409});
});

test('final archive rereads complete long cargo and exact scope without permitting long user overrides',async t=>{
 const f=fixture(t,{draft:false});longValueFrom(f);editor(f.bills[1]);
 const {data}=await post(preview,{...f.body,allowDraft:true});assert.equal(data.draft,false);
 const withDescription=description=>post(preview,{...f.body,allowDraft:true,config:{...f.body.config,rows:[{key:'b1:CONT1',description}]}});
 for(const description of [longDescription+'x',' '+longDescription,longDescription.slice(0,-1)+'X']){
  await assert.rejects(withDescription(description),error=>error.status===422&&/Uraian cetak/.test(error.message));
 }
 const boundedDescription='X'.repeat(500);
 const {data:edited}=await withDescription(' '+boundedDescription+' ');
 assert.equal(edited.records[0].rows[0].description,boundedDescription);
 assert.equal(edited.records[0].rows[0].sourceDescription,longDescription);
 const {voyageConfig}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs');
 const payload=confirmed(workbookPayload(data,voyageConfig(data)),data);
 await assert.rejects(post(final,{...payload,fingerprint:'stale'}),{status:409});
 await assert.rejects(post(final,{...payload,selection:payload.selection.slice(0,1)}),{status:409});
 assert.deepEqual(f.writes,[]);
 const stored=new Map(),logs=[];
 fs.writeFile.mock.mockImplementation(async(name,bytes,{flag})=>{assert.equal(flag,'wx');assert(!stored.has(name));stored.set(name,Buffer.from(bytes));});
 t.mock.method(files,'filePath',name=>name);
 prisma.$transaction.mock.mockImplementation(async run=>run(prisma));
 prisma.seaBillFile.create=async({data:row})=>{const file={...row,id:`file-${row.billId}`};f.bills.find(b=>b.id===row.billId).files.push(file);return file;};
 prisma.seaBill.update=async({where,data:patch})=>{const bill=f.bills.find(b=>b.id===where.id);bill.registerData=patch.registerData;bill.version+=patch.version.increment;};
 prisma.activityLog.create=async({data:log})=>logs.push(log);
 prisma.activityLog.findMany=async()=>logs;t.after(()=>{delete prisma.activityLog.findMany;});
 prisma.shippingJourney.update=async({data:patch})=>{f.journey.data=patch.data;f.journey.version+=patch.version.increment;};
 const result=await post(final,payload),book=await reopen(result.buffer);
 const published=f.journey.data.voyagePacking;
 assert.deepEqual(result.headers,{type:mime,filename:'PL_UJI_12.xlsx'});
 assert.equal(book.getWorksheet('Sumber B-L').getCell('F2').value,longDescription);
 assert.doesNotMatch(book.getWorksheet('Packing List Kapal').getCell('A1').value,/^DRAF/);
 assert.equal(stored.size,1);assert.deepEqual(stored.get(published.filename),result.buffer);
 assert.deepEqual(published.billIds,['b1','b2']);assert.equal(published.fingerprint,data.fingerprint);
 for(const bill of f.bills){
  assert.equal(bill.files.length,1);assert.equal(bill.files[0].filename,published.filename);
  const snapshot=await service.savedSnapshot(prisma,bill.id,bill.files[0].id);
  assert.equal(snapshot.fingerprint,data.fingerprint);assert.deepEqual(snapshot.selection,payload.selection);
  assert.equal(snapshot.records[0].rows[0].description,longDescription);
 }
});

test('opt-in preview keeps all active B/Ls, missing header and rows; legacy and final gates stay strict',async t=>{
 const f=fixture(t);editor(f.bills[0]);f.bills[1].containers=[];
 await assert.rejects(post(preview,f.body),/Lengkapi nomor B\/L/);
 await assert.rejects(post(preview,{...f.body,allowDraft:'true'}),{status:422});
 const {data}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(data.draft,true);assert.deepEqual(data.journeyBillIds,['b1','b2']);assert.deepEqual(data.selection,f.body.selection);
 assert.equal(data.records[1].billNumber,null);assert.deepEqual(data.records[1].rows,[]);
 assert.equal(data.vesselName,null);assert.equal(data.voyageNumber,null);
 assert.deepEqual(new Set(codes(data)),new Set(['MISSING_BILL_NUMBER','MISSING_VESSEL','MISSING_VOYAGE','MISSING_CONTAINER_ROWS']));
 assert(data.issues.every(issue=>typeof issue.message==='string'&&data.blockingIssues.includes(issue.message)));
 assert.deepEqual(data.blockingBillIds,['b2']);
 await assert.rejects(post(final,{...f.body,allowDraft:true,fingerprint:data.fingerprint}),/Periksa pratinjau/);
 await assert.rejects(post(final,{...f.body,allowDraft:true,fingerprint:data.fingerprint,confirmed:true}),error=>error.status===409&&/PL final/.test(error.message));
 assert.deepEqual(f.writes,[]);
});

test('draft XLSX rebuilds the preview, labels the print sheet and filename, and does not persist',async t=>{
 const f=fixture(t);
 for(const bill of f.bills)Object.assign(bill,{vesselName:'B/L vessel',voyageNumber:'B/L voyage'});
 Object.assign(f.body.config,{vesselName:'Print vessel',voyageNumber:'Print voyage'});
 const before=structuredClone(f.journey);
 const {data}=await post(preview,{...f.body,allowDraft:true});
 const {voyageConfig}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs');
 const payload={selection:data.selection,outputScope:data.documentScope,config:voyageConfig(data),fingerprint:data.fingerprint};
 const result=await post(download,payload);
 assert.deepEqual(result.headers,{type:mime,filename:'DRAF-PL_UJI_12.xlsx'});assert(Buffer.isBuffer(result.buffer));
 const book=new ExcelJS.Workbook();await book.xlsx.load(result.buffer);
 const printed=book.getWorksheet('Packing List Kapal');assert.match(printed.getCell('A1').value,/^DRAF\b.*PACKING LIST KANTOR C/);
 assert.equal(printed.getCell('A2').value,'KAPAL:  | VOY: ');
 assert.match(printed.headerFooter.oddFooter,/&LDRAF \| PT SCMU/);
 const detail=book.getWorksheet('Sumber B-L');assert.equal(detail.getCell('B2').value,'CONT1');assert.equal(detail.getCell('B3').value,'CONT2');
 assert.deepEqual(f.journey,before);assert.deepEqual(f.writes,[]);
 await assert.rejects(post(download,{...payload,fingerprint:'wrong'}),e=>e.status===409&&/pratinjau ulang/i.test(e.message));
 f.bills[0].registerData.containers[0].goodsDescription='Changed rice';
 await assert.rejects(post(download,payload),e=>e.status===409&&/pratinjau ulang/i.test(e.message));
});

test('a complete opt-in preview retains the legacy fingerprint and supports read-only export',async t=>{
 const f=fixture(t,{draft:false});
 const {data:legacy}=await post(preview,f.body),{data}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(data.draft,false);assert.deepEqual(data,legacy);
 const result=await post(download,{...f.body,fingerprint:data.fingerprint});
 assert.ok(result.buffer.length>0);assert.equal(result.headers.filename,'PL_UJI_12.xlsx');
 assert.deepEqual(f.writes,[]);
});

test('draft scope, optimistic version and explicit malformed source metadata remain fail-closed',async t=>{
 const f=fixture(t);editor(f.bills[0]);const body={...f.body,allowDraft:true};
 await rejectBoth({...body,selection:body.selection.slice(0,1)},/seluruh B\/L aktif/i);
 await rejectBoth({...body,selection:[body.selection[0],{...body.selection[1],version:2}]},/document changed/i);
 editor(f.bills[0],{mode:'MANUAL',fileId:'not-a-manual-source'});
 await rejectBoth(body,/sumber/i);
 f.bills[0].registerData.packingEditor=null;
 await rejectBoth(body,/Packing List tersimpan tidak valid/i);
 delete f.bills[0].registerData.packingEditor;
 f.bills[1].journeyId='foreign';
 await rejectBoth(body,/pengiriman yang sama/i);
 assert.deepEqual(f.writes,[]);
 async function rejectBoth(payload,message){
  const reject=error=>(error.status===409||error.status===422)&&message.test(error.message);
  await assert.rejects(post(preview,payload),reject);
  await assert.rejects(post(download,{...payload,fingerprint:'stale'}),reject);
 }
});

test('proven but missing editor bytes remain actionable; foreign file and wrong proof fail closed',async t=>{
 const f=fixture(t),bill=f.bills[0],hash=createHash('sha256').update('test').digest('hex');
 // Missing file path is isolated and never opened for writing.
 const scratch=await fs.mkdtemp(path.join(process.env.TMPDIR,'voyage-draft-'));
 t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
 t.mock.method(files,'filePath',name=>path.join(scratch,name));
 const source={mode:'EXCEL',fileId:'original',name:'original.xlsx',hash};
 const packingEditor=editor(bill,source),file={id:source.fileId,billId:bill.id,filename:'original.xlsx',category:'PACKING_LIST',mimeType:mime};
 bill.files.push(file);bill.history=[{action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:structuredClone(packingEditor),packingEditorFilename:file.filename}}];
 const body={...f.body,allowDraft:true};
 const {data}=await post(preview,body);assert(codes(data).includes('EDITOR_SOURCE_UNAVAILABLE'));
 assert((await post(download,{...f.body,fingerprint:data.fingerprint})).buffer.length>0);
 file.billId='foreign';
 await assert.rejects(post(download,{...f.body,fingerprint:data.fingerprint}),e=>e.status===409&&/lampiran/i.test(e.message));
 file.billId=bill.id;bill.history[0].snapshot.packingEditor.revision='cb156ff7-ccbd-4a7a-bac8-5998cccaaca7';
 await assert.rejects(post(preview,body),e=>e.status===409&&/file asli/i.test(e.message));
 assert.deepEqual(await fs.readdir(scratch),[]);assert.deepEqual(f.writes,[]);
});

test('single unlinked B/L tolerates blank vessel and voyage, but missing facts do not mask conflicts among linked records',async t=>{
 const f=fixture(t),[first,second]=f.bills;
 first.journeyId=null;
 const body={selection:f.body.selection.slice(0,1),outputScope:'BILL',allowDraft:true};
 await assert.rejects(post(preview,{...body,allowDraft:false}),/Lengkapi kapal dan voyage/);
 const {data}=await post(preview,body);
 assert.deepEqual(codes(data),['MISSING_VESSEL','MISSING_VOYAGE']);
 assert((await post(download,{...body,fingerprint:data.fingerprint})).buffer.length>0,'omitted config number is reproducible');
 second.journeyId=null;
 await assert.rejects(post(preview,{...f.body,allowDraft:true}),/kapal atau voyage belum lengkap/i);
 first.journeyId=second.journeyId=f.journey.id;
 const added={...structuredClone(second),id:'b3',billNumber:'BL3',jobId:'job3',vesselName:'Other vessel'};f.bills.push(added);
 second.vesselName='Known vessel';
 await assert.rejects(service.read(prisma,{...f.body,selection:[...f.body.selection,{id:'b3',version:1}]},{allowDraft:true}),/kapal dan voyage yang sama/i);
});

test('a numeric row without a unit is draft, not filled from a guess',async t=>{
 const f=fixture(t,{draft:false});
 f.body.config.rows=[{key:'b1:CONT1',quantity:4}];
 await assert.rejects(post(preview,f.body),/Isi satuan/);
 const {data}=await post(preview,{...f.body,allowDraft:true});
 assert.equal(data.draft,true);assert.deepEqual(codes(data),['INCOMPLETE_CARGO_ROW']);
 assert.deepEqual(data.blockingBillIds,['b1']);assert.equal(data.records[0].rows[0].quantity,4);assert.equal(data.records[0].rows[0].unit,null);
 const result=await post(download,{...f.body,fingerprint:data.fingerprint});
 const book=new ExcelJS.Workbook();await book.xlsx.load(result.buffer);
 const detail=book.getWorksheet('Sumber B-L');assert.equal(detail.getCell('G2').value,4);assert.equal(detail.getCell('H2').value,null);
 assert.deepEqual(f.writes,[]);
});
