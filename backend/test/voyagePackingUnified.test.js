const test=require('node:test'),assert=require('node:assert/strict'),service=require('../src/services/voyagePacking');
const fs=require('node:fs'),{createHash,randomUUID}=require('node:crypto'),files=require('../src/services/jobFiles');
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture(){
 const journey={id:'journey',version:1,vesselName:'KM UJI',voyageNumber:'10',period:'2026-11',data:{keep:'existing'}};
 const bills=[1,2].map(n=>({id:'b'+n,journeyId:journey.id,jobId:'job'+n,version:1,contentVersion:1,billNumber:'BL'+n,vesselName:journey.vesselName,voyageNumber:journey.voyageNumber,packages:999,shipperName:'SAME',consigneeName:'SCMU',containers:[{number:'CONT'+n,seal:'BL-SEAL'}],files:[],allocations:[],shipment:{mode:'SEA',status:'PENDING'},registerData:{containers:[{number:'CONT'+n,seal:'BL-SEAL',size:'20',goodsDescription:'BL cargo'}]}}));
 const logs=[];const tx={seaBill:{findFirst:async({where})=>bills.find(b=>b.id===where.id),findUnique:async({where})=>bills.find(b=>b.id===where.id),update:async({where,data})=>{const b=bills.find(b=>b.id===where.id);Object.assign(b,{...data,version:b.version+1});return b;}},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},shippingJourney:{findUnique:async({where})=>where.id===journey.id?journey:null,update:async({data})=>Object.assign(journey,{...data,version:journey.version+1})},seaBillFile:{create:async({data})=>{const f={...data,id:'f'+logs.length};bills.find(b=>b.id===data.billId).files.push(f);return f;}},activityLog:{create:async({data})=>logs.push(data),findMany:async()=>logs}};
 journey.bills=bills;
 return {tx,bills,journey,logs,body:{selection:bills.map(b=>({id:b.id,version:1})),config:{number:'RPL'}}};
}
const {attachPartner,signDocument}=require('./helpers/voyagePartnerDocumentFixture');
function partner(bill){return attachPartner(bill);}
test('one recap preserves independent partner and optional manual BL provenance',async()=>{
 const f=fixture();partner(f.bills[0]);const {data}=await service.read(f.tx,f.body),row=data.records[0].rows[0];
 assert.equal(row.sourceType,'PARTNER_PL');assert.equal(data.records[1].rows[0].sourceType,'BL_MANUAL');assert.equal(data.groups.length,2);assert.equal(data.journeyId,'journey');
 assert.equal(row.quantity,7);assert.equal(row.unit,'SAK');assert.equal(row.description,'Rice');assert.deepEqual(row.recipients,[{name:'Shop A',address:'Address A',phone:'123',notes:'Handle gently',instructions:null,quantity:7,unit:'SAK'}]);assert.equal(row.sources[0].id,'pl');assert.equal(row.sources[0].groups[0].items[0].sourceRow,4);assert.equal(data.records[1].rows[0].quantity,null);assert.equal(data.draft,true,'Mixed output requires complete manual cargo');
 assert.equal(service.configOf(data).rows[0].sourceType,'PARTNER_PL');
});
module.exports={fixture,partner};

test('missing or changed partner originals are actionable drafts without weakening metadata checks',async()=>{
 for(const changed of [false,true]){
  const f=fixture(),bill=f.bills[0];partner(bill);
  const expected=(await service.read(f.tx,f.body)).data,path=files.filePath(bill.files[0].filename);
  if(changed)fs.appendFileSync(path,'changed');else fs.unlinkSync(path);
  const {data}=await service.read(f.tx,f.body);
  assert.equal(data.draft,true);assert(data.blockingBillIds.includes(bill.id));
  assert.match(data.blockingIssues.join(' '),/B\/L BL1: File sumber PL mitra (berubah|tidak ditemukan)/);
  assert.equal(data.records[0].rows[0].sourceType,'PARTNER_PL');
  await assert.rejects(service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:expected.fingerprint},{filename:'no.xlsx'},expected),{status:409});
  assert.equal(f.logs.length,0);
  bill.registerData.partnerPackingDocument.detailsHash='invalid';
  await assert.rejects(service.read(f.tx,f.body),/Rincian sumber PL mitra berubah/);
 }
});

function savedEditor(bill,n,mode){
 let filename;
 const name=mode==='EXCEL'?'Partner.xlsx':'Reference.pdf';
 const source={mode};
 if(mode!=='MANUAL'){
  filename=`editor-file-${n}-${randomUUID()}${mode==='EXCEL'?'.xlsx':'.pdf'}`;
  const bytes=Buffer.from(`${mode==='EXCEL'?'PK\u0003\u0004':'%PDF-1.7\n'}Synthetic original for ${bill.billNumber}`);
  fs.writeFileSync(files.filePath(filename),bytes);
  Object.assign(source,{fileId:'editor-file-'+n,name,hash:sha256(bytes)});
  bill.files.push({id:source.fileId,billId:bill.id,filename,originalName:name,size:bytes.length,mimeType:mode==='EXCEL'?require('../src/services/packingImport').MIME:'application/pdf',category:mode==='EXCEL'?'PACKING_LIST':'FINAL'});
 }
 const editor=bill.registerData.packingEditor={revision:`c5d417b6-ef47-498b-9205-${String(n).padStart(12,'0')}`,source,sender:'Editor sender',groups:[{recipient:'Editor receiver '+n,containerNumber:'PL-CONT-'+n,seal:'PL-SEAL-'+n,containerType:'40HC',items:[{description:'Rice '+n,quantity:n,unit:'SAK'}]}]};
 (bill.history??=[]).unshift({billId:bill.id,version:bill.version,action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:structuredClone(editor),...(filename?{packingEditorFilename:filename}:{}),...(mode==='PDF'?{packingEditorPdfNumbers:[bill.billNumber]}:{})}});
 return editor;
}

test('large server-owned editor cargo is not repeated in the publication request',async()=>{
 const f=fixture();
 for(const [i,bill] of f.bills.entries()){
  const editor=savedEditor(bill,i+1,'MANUAL');
  const group=editor.groups[0];
  group.items=Array.from({length:180},(_,n)=>({description:String(n).padEnd(3000,'x'),quantity:n,unit:'KOLI'}));
 }
 const {data}=await service.read(f.tx,f.body);
 assert.equal(data.draft,false);
 assert(Buffer.byteLength(JSON.stringify(data.records.flatMap(record=>record.rows.map(row=>row.description))))>1024*1024);
 const {voyageConfig}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs');
 const payload={selection:data.selection,outputScope:data.documentScope,config:voyageConfig(data),fingerprint:data.fingerprint,confirmed:true};
 assert(Buffer.byteLength(JSON.stringify(payload))<2048);
 assert.deepEqual(service.configOf(data).rows,[]);
 const result=await service.save(f.tx,{id:'staff'},payload,{filename:'large.xlsx'},data);
 assert.deepEqual(result.records.map(record=>record.rows[0].items.length),[180,180]);
});

test('editor originals block preview and transactional publication with per-B/L correction links',async t=>{
 for(const [name,change] of Object.entries({
  missing:(_bill,file)=>fs.unlinkSync(files.filePath(file.filename)),
  changed:(_bill,file)=>fs.appendFileSync(files.filePath(file.filename),'changed but still has the format signature'),
  foreign:(_bill,file)=>{file.billId='foreign';},
  detached:bill=>{bill.files=[];},
  unproven:bill=>{bill.history=[];},
  'wrong revision':bill=>{bill.history[0].snapshot.packingEditor.revision=randomUUID();},
  'missing PDF proof':bill=>{delete bill.history[0].snapshot.packingEditorPdfNumbers;},
 }))await t.test(name,async()=>{
  const f=fixture(),[excel,pdf]=f.bills;
  savedEditor(excel,1,'EXCEL');savedEditor(pdf,2,'PDF');
  const bill=['changed','missing PDF proof'].includes(name)?pdf:excel,file=bill.files[0];
  const expected=(await service.read(f.tx,f.body)).data;
  assert.equal(expected.draft,false);
  change(bill,file);
  const {data}=await service.read(f.tx,f.body);
  assert.equal(data.draft,true);
  assert.deepEqual(data.blockingBillIds,[bill.id]);
  assert.match(data.blockingIssues.join(' '),new RegExp(`B/L ${bill.billNumber}:`));
  assert.equal(data.records.find(record=>record.billId===bill.id).rows[0].sourceType,'PACKING_EDITOR');
  assert.equal(data.records.find(record=>record.billId===bill.id).sourceDocument.status,'PARTIAL');
  await assert.rejects(service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:expected.fingerprint},{filename:'never.xlsx'},expected),{status:409});
  assert.equal(f.logs.length,0);assert(f.bills.every(b=>b.files.every(f=>f.category!==service.CATEGORY)));assert.equal(f.journey.data.voyagePacking,undefined);
 });
});

test('saved Excel, PDF and manual editors publish one exact active voyage with all independent rows, references and typed cargo',async()=>{
 const f=fixture(),[excel,pdf]=f.bills,manual={...structuredClone(pdf),id:'b3',jobId:'job3',billNumber:'BL3'};
 f.bills.push(manual);
 const sheet=savedEditor(excel,1,'EXCEL');savedEditor(pdf,2,'PDF');savedEditor(manual,3,'MANUAL');
 sheet.groups[0].items.push({description:'Boxes',quantity:2.5,unit:'BOX'},{description:'Empty bags',quantity:0,unit:'PCS'});
 sheet.groups.push({...structuredClone(sheet.groups[0]),recipient:'Another receiver',items:[{description:'Wheat',quantity:4,unit:'BAG'}]});
 excel.registerData.partnerPackingDocument={status:'UNREADABLE',sourceFileId:'stale-original'};
 pdf.containers=[];pdf.registerData.containers=[];
 manual.registerData.manualPacking={status:'CONFIRMED',groups:[{containerNumber:'NOT-PL'}]};
 const inactive=[b=>b.archivedAt='2026-11-02',b=>b.registerData.archivedAt='2026-11-02',b=>b.deletedAt='2026-11-02',b=>b.registerData.trash={deletedAt:'2026-11-02'}];
 inactive.forEach((disable,i)=>{const b={...structuredClone(manual),id:'inactive'+i,jobId:'inactive'+i};b.registerData.packingEditor=null;disable(b);f.bills.push(b);});
 const foreign={...structuredClone(excel),id:'foreign',jobId:'foreign',journeyId:'other'};
 f.tx.seaBill.findUnique=async({where})=>where.id===foreign.id?foreign:f.bills.find(b=>b.id===where.id);
 f.tx.seaBill.findFirst=f.tx.seaBill.findUnique;
 f.body.selection=[excel,pdf,manual].map(b=>({id:b.id,version:b.version}));
 await assert.rejects(service.read(f.tx,{...f.body,selection:f.body.selection.slice(0,2),allActive:false}),e=>e.status===409&&/seluruh B\/L aktif/.test(e.message));
 await assert.rejects(service.read(f.tx,{...f.body,selection:[...f.body.selection,{id:'foreign',version:1}]}),/pengiriman yang sama/);
 await assert.rejects(service.read(f.tx,{...f.body,selection:[...f.body.selection,{id:'inactive0',version:1}]}),e=>e.status===409);
 const blBefore=structuredClone(f.bills.map(b=>b.containers)),{data}=await service.read(f.tx,f.body);
 assert.equal(data.sourceFirst,true);assert.equal(data.draft,false);assert.equal(Object.hasOwn(data,'blockingBillIds'),false);
 assert.deepEqual(data.journeyBillIds,['b1','b2','b3']);assert.deepEqual(data.selection,f.body.selection);
 assert.deepEqual(data.records.map(r=>r.sourceDocument.source.mode),['EXCEL','PDF','MANUAL']);
 assert.deepEqual(data.groups.map(g=>[g.recipient,g.billIds,g.billNumbers,g.rows.map(c=>[c.number,c.seal,c.containerType,c.billId])]),[
  ['Editor receiver 1',['b1'],['BL1'],[['PL-CONT-1','PL-SEAL-1','40HC','b1']]],['Another receiver',['b1'],['BL1'],[['PL-CONT-1','PL-SEAL-1','40HC','b1']]],
  ['Editor receiver 2',['b2'],['BL2'],[['PL-CONT-2','PL-SEAL-2','40HC','b2']]],['Editor receiver 3',['b3'],['BL3'],[['PL-CONT-3','PL-SEAL-3','40HC','b3']]]]);
 assert.equal(new Set(data.groups.map(g=>g.key)).size,4);assert.equal(data.containerCount,3);
 assert.deepEqual(data.records.flatMap(r=>r.rows.flatMap(c=>c.sources.map(s=>s.billId))),['b1','b1','b2','b3']);
 assert.deepEqual(data.records[0].rows[0].items,sheet.groups[0].items);
 assert(!data.groups.flatMap(g=>g.rows).some(r=>r.description.includes('BL cargo')));
 const saved=await service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'editor-recap.xlsx'},data);
 assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 for(const b of [excel,pdf,manual])assert.deepEqual(await service.savedSnapshot(f.tx,b.id,b.files.find(file=>file.category===service.CATEGORY).id),saved);
 assert(f.bills.slice(3).every(b=>b.files.every(file=>file.category!==service.CATEGORY)));
 assert.deepEqual(f.bills.map(b=>b.containers),blBefore);
 const {printableVoyagePacking}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs'),html=printableVoyagePacking(data);
 const book=new (require('exceljs').Workbook)();await book.xlsx.load(await (await service.workbook(saved)).xlsx.writeBuffer());
 const cells=book.getWorksheet('Packing List Kapal').getSheetValues().flat().map(v=>v?.richText?.map(t=>t.text).join('')??v).join(' ');
 for(const printed of [html,cells])for(const value of ['BL1','BL2','BL3','Another receiver','PL-CONT-1','PL-CONT-2','PL-CONT-3','Rice 1 | 1 SAK','Boxes | 2.5 BOX','Empty bags | 0 PCS','Wheat | 4 BAG'])assert(printed.includes(value),value);
 const detailRows=book.getWorksheet('Sumber B-L').getSheetValues().filter(Boolean).slice(1);
 assert.deepEqual(detailRows.map(row=>[row[10],row[12]]),[['Editor receiver 1','Editor receiver 1'],['Another receiver','Another receiver'],['Editor receiver 2','Editor receiver 2'],['Editor receiver 3','Editor receiver 3']]);
 const itemRows=book.getWorksheet('Barang PL').getSheetValues().filter(Boolean).slice(1);
 assert.deepEqual(itemRows.map(r=>[r[1],r[3],r[4],r[5]]),[['BL1','Rice 1',1,'SAK'],['BL1','Boxes',2.5,'BOX'],['BL1','Empty bags',0,'PCS'],['BL1','Wheat',4,'BAG'],['BL2','Rice 2',2,'SAK'],['BL3','Rice 3',3,'SAK']]);
});

test('whole-B/L editor ignores sibling editors and locks print identity, containers and cargo',async()=>{
 const f=fixture(),b=f.bills[0],editor=savedEditor(b,1,'PDF');f.bills[1].registerData.packingEditor=null;
 const body={...f.body,outputScope:'BILL',selection:[f.body.selection[0]]},{data}=await service.read(f.tx,body),row=data.records[0].rows[0];
 assert.equal(data.documentScope,'BILL');assert.equal(data.draft,false);assert.equal(data.records.length,1);assert.equal(row.number,editor.groups[0].containerNumber);
 for(const patch of [{sender:'Other sender'},{recipient:'Other receiver'}])await assert.rejects(service.read(f.tx,{...body,config:{records:[{billId:b.id,...patch}]}}),e=>e.status===409);
 for(const patch of [{number:'FORGED'},{seal:'FORGED'},{containerType:'FORGED'},{description:'FORGED'},{quantity:99},{unit:'FORGED'},{sourceType:'BL_MANUAL'},{items:[]}])await assert.rejects(service.read(f.tx,{...body,config:{rows:[{key:row.key,...patch}]}}),e=>e.status===409);
 const {voyageConfig}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs');
 assert.deepEqual((await service.read(f.tx,{...body,config:voyageConfig(data)})).data,data);
 await service.save(f.tx,{id:'admin'},{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'editor-bill.xlsx'},data);
 assert.equal(b.registerData.billPacking.filename,'editor-bill.xlsx');assert.equal(f.journey.data.voyagePacking,undefined);
});

test('saved editor blanks stay draft with exact B/L fix IDs and malformed data never falls back',async()=>{
 const f=fixture(),[b1,b2]=f.bills,editor=savedEditor(b1,1,'MANUAL');
 b2.registerData.register={packageUnit:'BOX'};
 editor.groups[0].items[0].quantity=null;
 const {data}=await service.read(f.tx,f.body);
 assert.equal(data.draft,true);assert.deepEqual(data.blockingBillIds,['b1']);assert.equal(data.records[0].rows[0].items[0].quantity,null);assert.equal(data.records[0].rows[0].number,'PL-CONT-1');
 await assert.rejects(service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'never.xlsx'},data),e=>e.status===409&&/draf/.test(e.message));
 assert.equal(f.logs.length,0);
 b2.files.push({id:'unread',filename:'unread.xlsx',category:'PACKING_LIST'});
 assert.deepEqual((await service.read(f.tx,f.body)).data.blockingBillIds,['b1','b2']);
 b2.files=[];b2.registerData.register={};
 assert.deepEqual((await service.read(f.tx,f.body)).data.blockingBillIds,['b1','b2']);
 b2.registerData.register={packageUnit:'BOX'};
 for(const field of ['recipient','containerNumber','seal','containerType']){
  const partial=structuredClone(editor);partial.groups[0].items[0].quantity=1;partial.groups[0][field]=null;b1.registerData.packingEditor=partial;
  const preview=(await service.read(f.tx,f.body)).data;
  assert.deepEqual(preview.blockingBillIds,['b1'],field);assert.equal(preview.records[0].sourceDocument.groups[0][field],null);
 }
 for(const malformed of [null,[],{...editor,revision:'not-a-uuid'},{...editor,groups:[{...editor.groups[0],items:[{description:'Rice',quantity:'3',unit:'BAG'}]}]}]){
  b1.registerData.packingEditor=malformed;
  await assert.rejects(service.read(f.tx,f.body),e=>e.status===409&&/Packing List/.test(e.message));
 }
});

test('legacy byte dedup retains both originals alongside changed saved rows of those same source bytes',async()=>{
 const f=fixture(),[first,second]=f.bills,edited={...structuredClone(second),id:'b3',jobId:'job3',billNumber:'BL3'};
 f.bills.push(edited);
 const one=partner(first),two=partner(second);
 second.files[0].filename=first.files[0].filename;two.sourceHash=one.sourceHash;signDocument(second);
 const editor=savedEditor(edited,3,'EXCEL');
 // Real ZIP-signature bytes are shared as content, not as an attachment path.
 // The partner verifier hashes them as-is; the editor independently proves its owned file.
 const original=fs.readFileSync(files.filePath(edited.files[0].filename));
 fs.writeFileSync(files.filePath(first.files[0].filename),original);
 one.sourceHash=two.sourceHash=editor.source.hash;signDocument(first);signDocument(second);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));
 const {data}=await service.read(f.tx,f.body);
 assert.equal(data.containerCount,2);assert.deepEqual(data.groups.map(g=>g.billIds),[['b1','b2'],['b3']]);
 assert.deepEqual(data.groups.map(g=>g.rows.map(r=>r.sources.map(s=>s.billId))),[[['b1','b2']],[['b3']]]);
 assert.match(data.groups[1].rows[0].description,/Rice 3 \| 3 SAK/);
});

test('an omitted active B/L that gains a saved editor invalidates a legacy subset before any writes',async()=>{
 const f=fixture();f.body.selection=f.body.selection.slice(0,1);
 const {data}=await service.read(f.tx,f.body);
 savedEditor(f.bills[1],2,'MANUAL');
 await assert.rejects(service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'omitted.xlsx'},data),e=>e.status===409&&/seluruh B\/L aktif/.test(e.message));
 assert.equal(f.logs.length,0);assert.equal(f.bills[0].files.length,0);assert.equal(f.journey.data.voyagePacking,undefined);
});

test('editor revision, provenance and item changes invalidate both current output and save callback without touching immutable history',async()=>{
 for(const change of [e=>e.revision='c5d417b6-ef47-498b-9205-000000000099',e=>e.source.hash='b'.repeat(64),e=>e.groups[0].items[0].quantity++]){
  const f=fixture(),editor=savedEditor(f.bills[0],1,'EXCEL');f.bills[1].registerData.register={packageUnit:'BOX'};
  const first=(await service.read(f.tx,f.body)).data,saved=await service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:first.fingerprint},{filename:'editor-original.xlsx'},first);
  assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
  f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const preview=(await service.read(f.tx,f.body)).data;
  change(editor);
  assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');
  await assert.rejects(service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:preview.fingerprint},{filename:'never.xlsx'},preview),e=>e.status===409);
  assert.equal(f.logs.length,2);assert.deepEqual(await service.savedSnapshot(f.tx,'b1','f0'),saved);
 }
});
test('all selected BLs retain independent and manual sources; unread attachment requires explicit reread before save',async()=>{
 const f=fixture();partner(f.bills[0]);
 const draft=structuredClone(f.bills[1]);Object.assign(draft,{id:'b3',jobId:'job3',billNumber:'BL3',packages:null});
 draft.containers=[{number:'CONT3',seal:'SEAL3'},{number:'CONT4',seal:'SEAL4'}];draft.registerData.containers=draft.containers.map(c=>({...c,goodsDescription:'Draft BL cargo'}));
 draft.files=[{id:'draft-pl',filename:'unread.xlsx',category:'PACKING_LIST'}];delete draft.registerData.partnerPackingDocument;
 f.bills.push(draft);f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));
 f.body.config.rows=[{key:'b2:CONT2',sourceType:'BL_MANUAL',description:'Explicit manual cargo',quantity:4,unit:'BOX'}];
 const {data}=await service.read(f.tx,f.body);
 assert.deepEqual(data.selection,f.body.selection,'Every selected bill survives regardless of partner attachment availability');
 assert.deepEqual(data.records.map(r=>r.rows.map(c=>[c.key,c.sourceType,c.quantity,c.description])),[[['b1:PL:0','PARTNER_PL',7,'Rice']],[['b2:CONT2','BL_MANUAL',4,'Explicit manual cargo']],[]]);
 assert.equal(data.draft,true);assert.match(data.blockingIssues.join(' '),/baca ulang/);assert.equal(data.records.length,3,'Unread source remains visible, never omitted or converted to B/L cargo');
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'never.xlsx'},data),e=>e.status===409);assert.equal(f.logs.length,0);
 draft.files=[];f.body.config.rows.push(...draft.containers.map(c=>({key:'b3:'+c.number,quantity:0,unit:'BOX'})));
 const ready=(await service.read(f.tx,f.body)).data;assert.equal(ready.draft,false);assert.equal(ready.containerCount,4);
 const saved=await service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:ready.fingerprint},{filename:'all-active.xlsx'},ready);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));f.body.config=service.configOf(saved);
 const fresh=(await service.read(f.tx,f.body)).data;assert.deepEqual(fresh.groups,ready.groups);assert.deepEqual(fresh.records.map(r=>r.rows),ready.records.map(r=>r.rows));
 for(const bill of f.bills){const file=bill.files.find(file=>file.category===service.CATEGORY);assert(file,'Output attached to '+bill.id);assert.deepEqual(await service.savedSnapshot(f.tx,bill.id,file.id),saved);}
 assert.equal(f.logs.length,3);assert.deepEqual(f.journey.data.voyagePacking.billIds,['b1','b2','b3']);
});
test('recipient-first sender subblocks merge exact identities only and retain stable per-BL row origins',async()=>{
 const f=fixture(),template=structuredClone(f.bills[1]);
 for(let n=3;n<=10;n++)f.bills.push({...structuredClone(template),id:'b'+n,jobId:'job'+n,billNumber:'BL'+n,containers:[{number:'CONT'+n,seal:'S'+n}],registerData:{containers:[{number:'CONT'+n,seal:'S'+n}]}});
 const identities=[['Warehouse A','Sender One'],['Warehouse B','Sender One'],[' warehouse   a ',' sender one '],['Warehouse A','Sender Two'],['WAREHOUSE A','Sender Two'],['Warehouse-A','Sender One'],[null,'Sender One'],['  ','Sender One'],['Warehouse A',null],['Warehouse A',' ']];
 f.bills.forEach((bill,i)=>{[bill.consigneeName,bill.shipperName]=identities[i];});
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));f.body.config.records=f.bills.map((b,i)=>({billId:b.id,order:i}));
 const original=JSON.stringify(f.bills),{data}=await service.read(f.tx,f.body);
 assert.deepEqual(data.groups.map(g=>g.billNumbers),[['BL1','BL3'],['BL4','BL5'],['BL9'],['BL10'],['BL2'],['BL6'],['BL7'],['BL8']]);
 assert.deepEqual(data.records.map(r=>r.billNumber),f.bills.map(b=>b.billNumber),'records stay source-scoped, not regrouped');
 assert.deepEqual(data.groups[0].billIds,['b1','b3']);assert.equal(data.groups[0].sender,'Sender One');assert.equal(data.groups[0].recipient,'Warehouse A');
 assert.deepEqual(data.groups.flatMap(g=>g.rows.map(r=>[r.billId,r.billNumber,r.key])),[['b1','BL1','b1:CONT1'],['b3','BL3','b3:CONT3'],['b4','BL4','b4:CONT4'],['b5','BL5','b5:CONT5'],['b9','BL9','b9:CONT9'],['b10','BL10','b10:CONT10'],['b2','BL2','b2:CONT2'],['b6','BL6','b6:CONT6'],['b7','BL7','b7:CONT7'],['b8','BL8','b8:CONT8']]);
 assert.equal(data.containerCount,10);assert.equal(JSON.stringify(f.bills),original);
 f.body.config.records[2].order=0;f.body.config.records[0].order=1;
 const reordered=(await service.read(f.tx,f.body)).data;
 assert.deepEqual(reordered.groups[0].billNumbers,['BL3','BL1']);assert.equal(reordered.groups[0].recipient,'warehouse   a');assert.equal(reordered.records[0].sourceRecipient,' warehouse   a ');
 // Keep the missing-name grouping assertion above, then supply complete print inputs for new publication.
 for(const record of f.body.config.records)if(['b7','b8'].includes(record.billId))record.recipient='Warehouse '+record.billId;
 f.body.config.rows=reordered.records.flatMap(r=>r.rows.map(row=>({key:row.key,quantity:3,unit:'BOX',description:'Cargo '+r.billNumber})));
 const complete=(await service.read(f.tx,f.body,{allowDraft:true})).data;assert.equal(complete.draft,false);
 const saved=await service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:complete.fingerprint},{filename:'recipients.xlsx'},complete);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));assert.deepEqual((await service.read(f.tx,f.body)).data.groups,complete.groups);
 for(const bill of f.bills)assert.deepEqual((await service.savedSnapshot(f.tx,bill.id,bill.files[0].id)).groups,saved.groups);
 const workbook=await service.workbook(saved),book=new(require('exceljs').Workbook)();await book.xlsx.load(await workbook.xlsx.writeBuffer());
 const bands=[];book.getWorksheet('Packing List Kapal').eachRow(row=>row.eachCell(cell=>{if((!cell.isMerged||cell.master.address===cell.address)&&typeof cell.value==='string'&&cell.value.startsWith('NO.BL:'))bands.push(cell.value);}));
 assert.deepEqual(bands,reordered.groups.map(g=>'NO.BL: '+g.billNumbers.join(', ')));assert.equal(book.getWorksheet('Sumber B-L').rowCount,11);
});
test('identity matching preserves punctuation and never merges missing senders or recipients',async()=>{
 for(const [sender,recipient,expected]of [['S.A.M.E','SCMU',2],['SAME','SC-MU',2],['SAME',null,2],[null,'SCMU',2],['  ','SCMU',2],[' same ',' scmu ',1]]){
  const f=fixture();f.bills[1].shipperName=sender;f.bills[1].consigneeName=recipient;
  assert.equal((await service.read(f.tx,f.body)).data.groups.length,expected,JSON.stringify([sender,recipient]));
 }
 const f=fixture();f.bills[1].billNumber='BL1';const {data}=await service.read(f.tx,f.body);assert.deepEqual(data.groups[0].billNumbers,['BL1']);assert.deepEqual(data.groups[0].billIds,['b1','b2']);assert.equal(data.groups[0].rows.length,2);
});
test('merged multi-BL save reload and workbook pagination retain all origins and independent source evidence',async()=>{
 const f=fixture();
 for(const [i,bill]of f.bills.entries()){
  bill.containers=Array.from({length:15},(_,n)=>({number:n===0?'CONT1':`BOX${i}${n}`,seal:`SEAL${i}${n}`,containerType:'20FG'}));
  bill.registerData.containers=structuredClone(bill.containers);
  bill.registerData.cargoGroups=[{id:'cargo',containerType:'20FG',containerCount:15,description:'SOURCE '+i,sourceWeight:i?'2000.00':'1000.00',sourceWeightUnit:'KG',containerNumbers:bill.containers.map(c=>c.number),mappingStatus:'SUGGESTED'}];
 }
 f.body.config.records=[{billId:'b1',order:1},{billId:'b2',order:0}];
 const before=JSON.stringify(f.bills),{data}=await service.read(f.tx,f.body),group=data.groups[0];
 assert.equal(data.groups.length,1);assert.deepEqual(group.billNumbers,['BL2','BL1']);assert.deepEqual(group.billIds,['b2','b1']);assert.equal(group.rows.length,30);
 assert(!Object.hasOwn(group,'cargoGroups'));assert(!Object.hasOwn(group,'cargoMappingAcceptance'));assert.equal(group.rows[15].sourceType,'BL_MANUAL');assert.equal(group.rows[15].quantity,null);assert(group.rows.every(r=>!Object.hasOwn(r,'sourceWeight')));
 assert.match(data.warnings.join(' '),/Konflik segel kontainer CONT1 antar B\/L/);assert.equal(JSON.stringify(f.bills),before);
 const paged=service.pages(data);assert.deepEqual(paged.map(p=>[p.rows.length,p.offset,p.continued]),[[24,0,false],[6,24,true]]);assert.deepEqual(paged.flatMap(p=>p.rows.map(r=>r.key)),group.rows.map(r=>r.key));
 f.body.config.rows=group.rows.map(row=>({key:row.key,quantity:3,unit:'BOX',description:'Per-container cargo'}));
 const complete=(await service.read(f.tx,f.body,{allowDraft:true})).data;assert.equal(complete.draft,false);
 assert.deepEqual(complete.groups[0].rows.map(r=>r.key),group.rows.map(r=>r.key));
 const saved=await service.save(f.tx,{id:'admin'},{...f.body,confirmed:true,fingerprint:complete.fingerprint},{filename:'multi.xlsx'},complete);
 for(const bill of f.bills){const file=bill.files.find(x=>x.filename==='multi.xlsx'),fresh=await service.savedSnapshot(f.tx,bill.id,file.id);assert.deepEqual(fresh,saved);}
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const fresh=(await service.read(f.tx,f.body)).data;assert.deepEqual(fresh.groups,complete.groups);assert.deepEqual(fresh.records.map(r=>r.cargoGroups),data.records.map(r=>r.cargoGroups));
 const output=await service.workbook(saved),book=new(require('exceljs').Workbook)();await book.xlsx.load(await output.xlsx.writeBuffer());
 const sheet=book.getWorksheet('Packing List Kapal'),values=[];sheet.eachRow(row=>row.eachCell(cell=>{if(!cell.isMerged||cell.master.address===cell.address)values.push(String(cell.value||''));}));
 const text=values.join('\n');assert(text.includes('NO.BL: BL2, BL1'));assert.match(text,/lanjutan/);assert.match(text,/Konflik segel/);
 for(const row of group.rows)assert(values.includes(row.number),'printed origin '+row.key);assert.equal(values.filter(v=>v==='CONT1').length,2);
 for(const weight of ['1000.00','2000.00'])assert.equal(text.split(weight).length-1,1,'group weight printed once, never divided');
 const details=book.getWorksheet('Sumber B-L');assert.equal(details.rowCount,31);assert.deepEqual([2,17].map(n=>details.getRow(n).getCell(1).value),['BL2','BL1']);
 const cargo=book.getWorksheet('Kelompok muatan B-L');assert.equal(cargo.rowCount,3);assert.deepEqual([2,3].map(n=>cargo.getRow(n).getCell(6).value),['2000.00','1000.00']);
 const raw=[];book.getWorksheet('Snapshot sumber').eachRow((row,n)=>{if(n>1)raw.push(row.getCell(1).value);});assert.deepEqual(JSON.parse(raw.join('')),saved);
});
test('schedule changes invalidate current publication and preview without rewriting saved snapshots',async()=>{
 for(const key of ['departureDate','arrivalDate','etaDate','storageUntil','demurrageFrom','emptyReturnDue']){
  const f=fixture();f.bills.forEach(bill=>{bill.packageUnit='BOX';});f.journey.departureDate='2026-11-01';f.journey.arrivalDate='2026-11-02';f.journey.data.deadlines={etaDate:'2026-11-02',storageUntil:'2026-11-03',demurrageFrom:'2026-11-04',emptyReturnDue:'2026-11-05'};
  const {data}=await service.read(f.tx,f.body);await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'original.xlsx'},data);
  assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');const file=f.bills[0].files[0],old=JSON.stringify(await service.savedSnapshot(f.tx,'b1',file.id));
  f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const preview=(await service.read(f.tx,f.body)).data;
  if(['departureDate','arrivalDate'].includes(key))f.journey[key]='2026-11-10';else f.journey.data.deadlines[key]='2026-11-10';
  assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED',key);
  await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:preview.fingerprint},{filename:'rejected.xlsx'},preview),e=>e.status===409);
  assert.equal(f.logs.length,2);assert(f.bills.every(b=>b.files.length===1));assert.equal(JSON.stringify(await service.savedSnapshot(f.tx,'b1',file.id)),old);
 }
});
test('journey schedule overrides print date edits while standalone legacy dates remain manual',async()=>{
 const f=fixture(),dates={etaDate:'2026-11-18',storageUntil:'2026-11-20',demurrageFrom:'2026-11-21',emptyReturnDue:'2026-11-25'};
 f.journey.departureDate=new Date('2026-11-10');f.journey.arrivalDate=new Date('2026-11-17');f.journey.data.deadlines=dates;
 const keys=['departureDate','arrivalDate',...Object.keys(dates)];f.body.config={...f.body.config,...Object.fromEntries(keys.map(k=>[k,'2030-01-01']))};
 const {data}=await service.read(f.tx,f.body);
 for(const key of keys)assert.equal(data[key],new Date(key==='departureDate'?'2026-11-10':['arrivalDate','etaDate'].includes(key)?'2026-11-17':dates[key]).toISOString(),key);
 assert.deepEqual(data.journeyScope.deadlines,dates);assert.equal(service.configOf(data).etaDate,data.etaDate);assert.equal(service.configOf(data).emptyReturnDue,data.emptyReturnDue);
 delete f.journey.data.deadlines;
 const inherited=(await service.read(f.tx,f.body)).data;assert.equal(inherited.etaDate,new Date('2026-11-17').toISOString(),'existing journey arrival is canonical ETA even without deadline JSON');
 f.journey.data.deadlines=dates;f.journey.arrivalDate=null;
 const cleared=(await service.read(f.tx,f.body)).data;assert.equal(cleared.arrivalDate,null,'stale raw ETA cannot resurrect cleared canonical arrival');assert.equal(cleared.etaDate,null);
 delete f.journey.data.deadlines;f.journey.departureDate=null;
 const blank=(await service.read(f.tx,f.body)).data;for(const key of keys)assert.equal(blank[key],null,'unknown journey date cannot be invented by print config: '+key);
 for(const bill of f.bills)bill.journeyId=null;
 const manual=(await service.read(f.tx,f.body)).data;for(const key of keys)assert.equal(manual[key],new Date('2030-01-01').toISOString(),'standalone manual date: '+key);
});
test('Excel suppresses the single header recipient name but preserves allocations, instructions and source details',async()=>{
 const f=fixture(),{data}=await service.read(f.tx,f.body),g=data.groups[0];g.recipient='TOKO UTAMA';
 g.rows[0].recipients=[{name:'  toko  utama ',quantity:0,unit:'DUS',address:'Gudang A',phone:'081',notes:'Tunggu bayar',instructions:'Pintu belakang'}];
 data.records[0].rows[0].recipients=g.rows[0].recipients;
 const before=structuredClone(data),book=await service.workbook(data),loaded=new (require('exceljs').Workbook)();await loaded.xlsx.load(await book.xlsx.writeBuffer());
 const cells=[];loaded.getWorksheet('Packing List Kapal').eachRow(r=>r.eachCell(c=>{if(typeof c.value==='string')cells.push(c.value);}));
 const text=cells.join('\n').replace(/\n/g,'');assert.doesNotMatch(text,/toko  utama/);
 for(const value of ['PENERIMA: TOKO UTAMA','Gudang A','081','Tunggu bayar','Pintu belakang','0 DUS'])assert(text.includes(value));
 assert.match(JSON.stringify(loaded.getWorksheet('Sumber B-L').getSheetValues()),/toko  utama/,'original recipient remains in source detail');
 g.rows[0].recipients.push({name:'TOKO LAIN',quantity:2,unit:'SAK'});
 const multi=await service.workbook(data);assert.match(JSON.stringify(multi.getWorksheet('Packing List Kapal').getSheetValues()),/toko  utama/);assert.match(JSON.stringify(multi.getWorksheet('Packing List Kapal').getSheetValues()),/TOKO LAIN/);
 data.groups[0].rows[0].recipients.pop();assert.deepEqual(data,before);
});
test('journey scope rejects archived/deleted journeys, trash bills, mixed linkage and periods',async()=>{
 for(const change of [f=>f.journey.archivedAt='2026-11-01',f=>f.journey.deletedAt='2026-11-01',f=>f.bills[0].registerData.trash={deletedAt:'2026-11-01'},f=>f.bills[1].journeyId='other',f=>f.bills[1].journeyId=null,f=>{f.bills[0].voyage={period:'2026-10'};f.bills[1].voyage={period:'2026-11'};},f=>f.journey.voyageNumber='11']){
  const f=fixture();change(f);await assert.rejects(service.read(f.tx,f.body));
 }
});
test('saving mixed sources replaces journey current pointer while retaining previous file revisions and snapshots',async()=>{
 const f=fixture();partner(f.bills[0]);f.bills[1].registerData.register={packageUnit:'SAK'};const first=(await service.read(f.tx,f.body)).data;
 const saved=await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:first.fingerprint},{filename:'recap1.xlsx'},first);
 assert.equal(f.journey.data.voyagePacking.filename,'recap1.xlsx');assert.equal(f.journey.data.keep,'existing');assert.equal(f.journey.data.voyagePacking.fingerprint,saved.fingerprint);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const next=(await service.read(f.tx,f.body)).data;await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:next.fingerprint},{filename:'recap2.xlsx'},next);
 assert.equal(f.journey.data.voyagePacking.filename,'recap2.xlsx');assert.equal(f.bills[0].files.filter(f=>f.category===service.CATEGORY).length,2);
 assert.equal((await service.savedSnapshot(f.tx,'b1','f0')).records[0].rows[0].sources[0].groups[0].recipientName,'Shop A');
});
test('workbook prints independent recipients, provenance and partner seal without rewriting BL evidence',async()=>{
 const f=fixture();partner(f.bills[0]);f.bills[0].registerData.partnerPackingDocument.groups[0].sealNumber='PARTNER-SEAL';signDocument(f.bills[0]);const {data}=await service.read(f.tx,f.body),row=data.records[0].rows[0];assert.equal(row.seal,'PARTNER-SEAL');assert.equal(f.bills[0].containers[0].seal,'BL-SEAL');assert.doesNotMatch(data.warnings.join(' '),/Konflik segel/);
 const book=await service.workbook(data);const printable=JSON.stringify(book.getWorksheet('Packing List Kapal').getSheetValues()).replace(/\\n/g,'');assert.match(printable,/Shop A/);assert.match(printable,/Address A/);assert.match(printable,/123/);assert.match(printable,/Handle gently/);assert.match(printable,/PARTNER-SEAL/);
 const sources=JSON.stringify(book.getWorksheet('Sumber B-L').getSheetValues());assert.match(sources,/PARTNER_PL/);assert.match(sources,/PARTNER-SEAL/);assert.match(sources,/Original.xlsx/);
 const buffer=await book.xlsx.writeBuffer();assert(buffer.byteLength>1000);
});
test('Excel distinguishes missing package quantities from the known container and recipient counts',async()=>{
 const ExcelJS=require('exceljs'),f=fixture();f.body.selection=[f.body.selection[0]];f.bills[0].packages=null;
 f.bills[0].containers=Array.from({length:6},(_,i)=>({number:'CONT'+(i+1)}));f.bills[0].registerData.containers=structuredClone(f.bills[0].containers);
 const {data}=await service.read(f.tx,f.body),book=await service.workbook(data),loaded=new ExcelJS.Workbook();await loaded.xlsx.load(await book.xlsx.writeBuffer());
 const values=[];loaded.getWorksheet('Packing List Kapal').eachRow(row=>row.eachCell(cell=>values.push(typeof cell.value==='string'?cell.value:cell.value?.richText?.map(t=>t.text).join('')||'')));
 const printed=values.join('\n').replace(/\n/g,'');
 assert.match(printed,/JML CONT: 6/);assert.doesNotMatch(printed,/belum diisi|belum diketahui|belum dicatat|tidak dialokasikan/i);
 assert.doesNotMatch(printed,/Jumlah penerima belum diketahui|Jumlah kontainer belum diketahui|total B\/L tidak dialokasikan/);
 for(const c of f.bills[0].containers)assert(printed.includes(c.number));
 const details=loaded.getWorksheet('Sumber B-L');assert.equal(details.rowCount,7);for(let n=2;n<=details.rowCount;n++){assert.equal(details.getRow(n).getCell(7).value,null);assert.equal(details.getRow(n).getCell(8).value,null);}
});
test('legacy duplicate reviewed groups never bypass explicit reread or double count partner cargo',async()=>{
 const f=fixture();f.bills[0].files=[{id:'pl',filename:'unread.xlsx',category:'PACKING_LIST'}];f.bills[0].registerData.operational={packing:{status:'CONFIRMED',groups:[{id:'duplicate'},{id:'duplicate'}]}};
 const {data}=await service.read(f.tx,f.body);assert.deepEqual(data.records[0].rows,[]);assert.equal(data.draft,true);assert.match(data.warnings.join(' '),/baca ulang/i);
 f.body.config.rows=[{key:'b1:CONT1',sourceType:'PARTNER_PL'}];await assert.rejects(service.read(f.tx,f.body));
});
test('summary partner units remain unknown when absent and incomplete confirmed attachments surface warnings',async()=>{
 const f=fixture();partner(f.bills[0]);const document=f.bills[0].registerData.partnerPackingDocument,g=document.groups[0];Object.assign(g,{dataLevel:'SUMMARY',summaryPackages:12,packageUnit:null,goodsSummary:'Cargo',items:[]});document.status='PARTIAL';document.issues=['Satuan sumber belum terbaca'];signDocument(f.bills[0]);
 const row=(await service.read(f.tx,f.body)).data.records[0].rows[0];assert.equal(row.unit,null);assert.equal(row.quantity,null);assert.deepEqual(row.sourceWarnings,document.issues);
 document.groups=[];document.status='UNREADABLE';document.issues=['PL mitra belum lengkap'];signDocument(f.bills[0]);const {data}=await service.read(f.tx,f.body);assert.equal(data.draft,true);assert.match(data.warnings.join(' '),/PL mitra.*lengkap/i);
});
test('selected reviewed source changes between preview and save reject before file writes even without a version change',async()=>{
 for(const change of [b=>b.registerData.partnerPackingDocument.groups[0].recipientAddress='Changed',b=>b.registerData.partnerPackingDocument.groups[0].items[0].packages=9,b=>b.files[0].filename='replacement.xlsx',b=>b.registerData.partnerPackingDocument.status='PARTIAL',b=>b.registerData.partnerPackingDocument.groups[0].containerNumber='OTHER']){
  const f=fixture();partner(f.bills[0]);const {data}=await service.read(f.tx,f.body);change(f.bills[0]);await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'no.xlsx'},data),e=>e.status===409);assert.equal(f.logs.length,0);assert(!f.bills.some(b=>b.files.some(f=>f.filename==='no.xlsx')));
 }
});
test('shared independent partner source requires no legacy confirmation or B/L container matching',async()=>{
 const f=fixture();partner(f.bills[0]);f.tx.seaBillFile.findMany=async()=>[{filename:f.bills[0].files[0].filename,bill:{id:'b2',billNumber:'BL2'}}];
 let data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].sourceType,'PARTNER_PL');assert.doesNotMatch(data.warnings.join(' '),/bersama|dipetakan/);
 f.bills[0].registerData.partnerPackingDocument.groups[0].containerNumber='UNRELATED';signDocument(f.bills[0]);data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].number,'UNRELATED');assert.equal(data.records[0].rows[0].quantity,7);
});
test('partner recipients and cargo cannot be forged or switched to manual by client edits',async()=>{
 const f=fixture();partner(f.bills[0]);const data=(await service.read(f.tx,f.body)).data;
 for(const edit of [{description:'FORGED'},{quantity:500},{unit:'BOX'},{sourceType:'BL_MANUAL'},{sourceType:'RECEIVING_REPORT'}]){f.body.config.rows=[{key:'b1:PL:0',...edit}];await assert.rejects(service.read(f.tx,f.body),e=>e.status===409);}
 f.body.config.rows=[{key:'b1:PL:0',recipients:[{name:'FORGED'}],sources:[]}];const row=(await service.read(f.tx,f.body)).data.records[0].rows[0];assert.deepEqual(row.recipients,data.records[0].rows[0].recipients);assert.deepEqual(row.sources,data.records[0].rows[0].sources);
});
test('BL aggregate needs one container and explicit unit; receiving actuals and internal PL are never planned cargo',async()=>{
 const f=fixture();f.bills[0].registerData.receivingReport={status:'CONFIRMED',groups:[{summaryPackages:555,packageUnit:'SAK'}]};f.bills[0].registerData.internalPackingList={sourceType:'RECEIVING_REPORT'};let data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].quantity,null);
 f.bills[0].registerData.register={packageUnit:'SAK'};data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].quantity,999);assert.equal(data.records[0].rows[0].unit,'SAK');
 f.bills[0].containers.push({number:'EXTRA'});f.bills[0].registerData.containers.push({number:'EXTRA'});data=(await service.read(f.tx,f.body)).data;assert(data.records[0].rows.every(r=>r.quantity===null));
});
test('missing manual package counts preserve known container identities and only explain real multi-container BL totals',async()=>{
 const cases=[
  {count:1,packages:null,unit:null},
  {count:1,packages:120,unit:null},
  {count:1,packages:null,unit:'SAK'},
  {count:6,packages:null,unit:null},
  {count:6,packages:120,unit:null},
  {count:6,packages:120,unit:'SAK'},
  {count:6,packages:0,unit:'SAK'},
  {count:1,packages:120,unit:'SAK',expected:120},
  {count:1,packages:0,unit:'SAK',expected:0},
  {count:6,packages:120,unit:'SAK',manual:0,expected:0},
 ];
 for(const scenario of cases){
  const f=fixture(),bill=f.bills[0];f.body.selection=[f.body.selection[0]];
  bill.packages=scenario.packages;bill.registerData.register={packageUnit:scenario.unit};
  bill.containers=Array.from({length:scenario.count},(_,i)=>({number:'CONT'+(i+1),seal:'SEAL'+i}));bill.registerData.containers=structuredClone(bill.containers);
  if(Object.hasOwn(scenario,'manual'))f.body.config.rows=bill.containers.map(c=>({key:bill.id+':'+c.number,quantity:scenario.manual,unit:'BOX'}));
  const {data}=await service.read(f.tx,f.body),rows=data.records[0].rows;
  assert.equal(data.containerCount,scenario.count);assert.deepEqual(rows.map(r=>r.number),bill.containers.map(c=>c.number));assert.deepEqual(rows.map(r=>r.seal),bill.containers.map(c=>c.seal));
  for(const row of rows){
   assert.equal(row.quantity,scenario.expected??null);assert.equal(row.unit,Object.hasOwn(scenario,'manual')?'BOX':scenario.unit);assert.equal(row.sources[0].declaredPackages,scenario.packages);
   assert.deepEqual(row.sourceWarnings,[],'Missing optional package data is blank, not a warning');
   assert.doesNotMatch(row.sourceWarnings.join(' '),/(?:jumlah|total) kontainer.*(?:belum|tidak) diketahui/i);
  }
 }
});
test('different partner units do not collapse to a misleading container total',async()=>{
 const f=fixture();partner(f.bills[0]);const g=f.bills[0].registerData.partnerPackingDocument.groups[0];g.items.push({id:'i2',description:'Boxes',packages:3,packageUnit:'BOX'});signDocument(f.bills[0]);const row=(await service.read(f.tx,f.body)).data.records[0].rows[0];assert.equal(row.quantity,null);assert.equal(row.unit,null);assert.deepEqual(row.sources[0].groups[0].items.map(i=>[i.packages,i.packageUnit]),[[7,'SAK'],[3,'BOX']]);assert.match(row.description,/7 SAK/);assert.match(row.description,/3 BOX/);
});
test('confirmed partner package warnings never describe the known container count as unknown',async()=>{
 for(const count of [1,6])for(const kind of ['mixed','unknown','zero']){
  const f=fixture(),bill=f.bills[0];partner(bill);f.body.selection=[f.body.selection[0]];f.body.outputScope='BILL';
  bill.containers=Array.from({length:count},(_,i)=>({number:'CONT'+(i+1),seal:'BL-SEAL'}));bill.registerData.containers=structuredClone(bill.containers);
  const packing=bill.registerData.partnerPackingDocument,g=packing.groups[0];
  packing.groups=Array.from({length:count},(_,i)=>({...structuredClone(g),id:'other'+i,containerNumber:'CONT'+(i+1)}));packing.groups[0]=g;
  if(kind==='mixed')g.items.push({id:'i2',description:'Boxes',packages:3,packageUnit:'BOX'});
  if(kind==='unknown')Object.assign(g,{dataLevel:'SUMMARY',summaryPackages:12,goodsSummary:'Cargo',packageUnit:null,items:[]});
  if(kind==='zero')g.items[0].packages=0;
  if(kind==='unknown'){packing.status='PARTIAL';packing.issues=['Satuan belum terbaca'];}signDocument(bill);
  const {data}=await service.read(f.tx,f.body),row=data.records[0].rows[0];
  assert.equal(data.containerCount,count);assert.deepEqual(data.records[0].rows.map(r=>r.number),bill.containers.map(c=>c.number));assert.equal(row.sourceType,'PARTNER_PL');
  assert.equal(row.quantity,kind==='zero'?0:null);assert.equal(row.unit,kind==='zero'?'SAK':null);
  assert.deepEqual(row.recipients.map(r=>r.quantity),kind==='zero'?[0]:[null]);
  assert.deepEqual(row.sourceWarnings,packing.issues,'Missing source data stays explicit, never fabricated');
  assert.doesNotMatch(data.warnings.join(' '),/(?:jumlah|total) kontainer.*(?:belum|tidak) diketahui/i);
 }
});
test('same physical container across BLs retains each identity and exposes conflicting seals',async()=>{
 const f=fixture();f.bills[1].containers[0]={number:'CONT1',seal:'OTHER'};f.bills[1].registerData.containers[0]={number:'CONT1',seal:'OTHER'};const {data}=await service.read(f.tx,f.body);assert.match(data.warnings.join(' '),/Konflik segel/);assert.equal(data.records[0].rows[0].seal,'BL-SEAL');assert.equal(data.records[1].rows[0].seal,'OTHER');assert.equal(data.groups.length,1);
});
test('long recipient output uses continuation rows with sufficient height and never drops the last recipient',async()=>{
 const f=fixture();f.bills[0].registerData.manualPacking={status:'CONFIRMED',basis:'Explicit saved recipient evidence',sourceFileIds:[],groups:Array.from({length:80},(_,i)=>({id:'g'+i,containerNumber:'CONT1',recipientName:'Recipient '+i,items:[{id:'item'+i,description:'Rice',packages:7,packageUnit:'SAK'}]}))};const {data}=await service.read(f.tx,f.body);const book=await service.workbook(data),sheet=book.getWorksheet('Packing List Kapal');assert.match(JSON.stringify(sheet.getSheetValues()),/Recipient 79/);
 sheet.eachRow(row=>{for(const index of [3,7]){const value=row.getCell(index).value;if(typeof value==='string'&&value.includes('Recipient '))assert(row.height>=value.split('\n').length*14+12);}});
});
test('master voyage period lookup rejects a mismatched journey period when register does not include voyage relation',async()=>{
 const f=fixture();for(const bill of f.bills)bill.voyageId='voyage';f.tx.voyage={findUnique:async()=>({id:'voyage',period:'2025-11'})};await assert.rejects(service.read(f.tx,f.body),/periode/i);
});
test('journey scope metadata is snapshotted and changing its period invalidates reviewed output',async()=>{
 const f=fixture();const {data}=await service.read(f.tx,f.body);assert.equal(data.period,'2026-11');f.journey.period='2026-12';await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'no.xlsx'},data),e=>e.status===409);assert.equal(f.logs.length,0);
});
test('ambiguous canonical container aliases in manual BL cannot allocate the same source twice',async()=>{
 const f=fixture();f.bills[0].containers.push({number:'CONT-1'});f.bills[0].registerData.containers.push({number:'CONT-1'});await assert.rejects(service.read(f.tx,f.body),/duplikat/i);
});
test('operations HTTP preview and save return a real mixed-source workbook and readable historical snapshot',async()=>{
 const express=require('express'),prisma=require('../src/prisma'),fs=require('node:fs/promises'),files=require('../src/services/jobFiles'),ExcelJS=require('exceljs'),f=fixture();partner(f.bills[0]);f.bills[1].registerData.register={packageUnit:'SAK'};f.tx.seaBillFile.findMany=async()=>[];f.tx.seaBillCargo={findMany:async()=>[]};const restore=[];
 for(const [model,methods] of Object.entries(f.tx))for(const [method,fn] of Object.entries(methods)){const original=prisma[model][method];restore.push(()=>prisma[model][method]=original);prisma[model][method]=fn;}
 const originalTransaction=prisma.$transaction;prisma.$transaction=async work=>work(prisma);restore.push(()=>prisma.$transaction=originalTransaction);
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-role'])req.user={id:'admin',role:req.headers['x-test-role']};next();});app.use('/operations',require('../src/routes/operations'));app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const root=`http://127.0.0.1:${server.address().port}/operations/voyage-packing`,headers={'Content-Type':'application/json','x-test-role':'ADMIN'};
 try{
  assert.equal((await fetch(root+'/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(f.body)})).status,401);
  const preview=await fetch(root+'/preview',{method:'POST',headers,body:JSON.stringify(f.body)});const data=await preview.json();assert.equal(preview.status,200,JSON.stringify(data));assert.equal(data.records[0].rows[0].sourceType,'PARTNER_PL');
  const response=await fetch(root,{method:'POST',headers,body:JSON.stringify({...f.body,config:service.configOf(data),fingerprint:data.fingerprint,confirmed:true})});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/spreadsheetml/);const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()));assert(book.getWorksheet('Packing List Kapal'));
  const filename=f.journey.data.voyagePacking.filename;assert((await fs.stat(files.filePath(filename))).size>1000);const recap=f.bills[0].files.find(f=>f.category===service.CATEGORY),snapshot=await fetch(root+'/b1/'+recap.id,{headers});assert.equal(snapshot.status,200);assert.equal((await snapshot.json()).records[0].rows[0].recipients[0].name,'Shop A');
 }finally{await new Promise(r=>server.close(r));for(const fn of restore.reverse())fn();for(const filename of new Set(f.bills.flatMap(b=>b.files.filter(f=>f.category===service.CATEGORY).map(f=>f.filename))))await files.removeFile(filename);}
});
