const test=require('node:test'),assert=require('node:assert/strict');
const ExcelJS=require('exceljs'),fs=require('node:fs/promises'),path=require('node:path');
const files=require('../src/services/jobFiles'),importer=require('../src/services/packingImport'),auto=require('../src/services/partnerPackingAuto');
async function original(rows){const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('PL');rows.forEach(row=>sheet.addRow(row));return Buffer.from(await book.xlsx.writeBuffer());}
const sourceRows=[['MITRA: Source Sender'],['NO B/L: FOREIGN'],['KAPAL: KM SOURCE'],['VOYAGE: 99'],['ABCD1234567 / SEAL SOURCE / 40 FT'],['MERK: Source Receiver'],['COLY','NAMA BARANG'],[12,'Source goods']];
function fixture(){const bill={id:'b',jobId:'j',version:1,contentVersion:1,billNumber:'ADMIN',vesselName:'KM ADMIN',voyageNumber:'01',packages:999,shipperName:'BL Sender',consigneeName:'BL Receiver',containers:[{number:'SPNU2942265',seal:'BL-SEAL',size:'20'}],files:[],allocations:[],shipment:{mode:'SEA',status:'PENDING'},registerData:{operational:{packing:{status:'DRAFT',groups:[{description:'manual correction'}]},deadlines:{evidence:'keep'}},manualPacking:{groups:[{description:'keep manual'}]},partnerPackingAuto:{status:'NEEDS_ATTENTION',issues:['old mismatch']}}};
const logs=[],writes=[];const tx={seaBill:{findUnique:async()=>bill,findFirst:async()=>bill,updateMany:async({where,data})=>{if(where.version!==bill.version)return {count:0};writes.push(data);bill.registerData=data.registerData;bill.version++;return {count:1};}},seaBillFile:{findMany:async()=>[]},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},activityLog:{create:async({data})=>{logs.push(data);return data;}}};return {bill,tx,logs,writes};}
async function withSource(t,rows,run){const f=fixture(),root=await fs.mkdtemp(path.join(process.env.TMPDIR,'source-document-'));t.mock.method(files,'filePath',name=>path.join(root,name));await fs.writeFile(path.join(root,'original.xlsx'),await original(rows));f.bill.files=[{id:'source',billId:'b',filename:'original.xlsx',originalName:'partner.xlsx',mimeType:importer.MIME,category:'PACKING_LIST'}];try{await run({...f,root});}finally{await fs.rm(root,{recursive:true,force:true});}}
test('explicit source read persists whole PL independently of every differing B/L field and preserves corrections',async t=>{
 await withSource(t,sourceRows,async({bill,tx})=>{const before=structuredClone(bill),result=await auto.apply(tx,{id:'staff'},'b','source',{version:1});assert.equal(result.document?.status,'READY');assert.equal(result.matching,undefined);assert.deepEqual(result.document.containers,['ABCD1234567']);const d=bill.registerData.partnerPackingDocument;assert.equal(d.sourceFileId,'source');assert.equal(d.groups[0].items[0].packages,12);assert.equal(d.groups[0].containerNumber,'ABCD1234567');assert.equal(d.sourceHeader.billNumber,'FOREIGN');assert.equal(d.sourceHeader.partnerName,'Source Sender');assert.deepEqual(bill.registerData.operational,before.registerData.operational);assert.deepEqual(bill.registerData.manualPacking,before.registerData.manualPacking);assert.deepEqual(bill.containers,before.containers);assert.equal(bill.packages,999);assert.deepEqual(bill.registerData.partnerPackingAuto,before.registerData.partnerPackingAuto);await auto.verifySource(bill);});
});
test('partial date and source volume warnings retain completeness issues and cannot be edited undetected',async t=>{
 await withSource(t,[...sourceRows.slice(0,6),['COLY','NAMA BARANG','TGL','M3/TN'],[12,'Goods','19/11',0.8]],async({bill,tx})=>{
  const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),d=bill.registerData.partnerPackingDocument;
  assert.equal(result.document.status,'PARTIAL');assert(d.issues.some(w=>/Partial dates/.test(w)));assert(d.issues.some(w=>/M3\/TN/.test(w)));assert.equal(d.groups[0].items[0].volumeCbm,null);
  const changed=structuredClone(bill);changed.registerData.partnerPackingDocument.warnings=[];assert.throws(()=>auto.verifyDetails(changed),e=>e.status===409);
 });
});
test('ambiguous units and unknown quantities stay unknown rather than defaulting to KOLI or zero',async t=>{
 await withSource(t,[...sourceRows.slice(0,6),['COLY','NAMA BARANG','UNIT (SAK)'],[null,'Unknown amount','SAK'],[12,'Known amount','SAK']],async({bill,tx})=>{
  const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),d=bill.registerData.partnerPackingDocument;
  assert.equal(result.document.status,'PARTIAL');assert.equal(d.groups[0].items[0].packages,null);
  assert(d.groups[0].items.every(i=>i.packageUnit===null));assert(d.warnings.some(w=>/SAK/.test(w)));
 });
});
test('every parsed container is retained even without recipient cargo details',async t=>{
 await withSource(t,[...sourceRows,['EFGH1234567 / SEAL EXTRA / 20 FT']],async({bill,tx})=>{
  const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1});assert.equal(result.document.status,'PARTIAL');assert.deepEqual(result.document.containers,['ABCD1234567','EFGH1234567']);assert.equal(bill.registerData.partnerPackingDocument.containers.length,2);
 });
});
test('explicit reread repairs a damaged details hash instead of replaying invalid provenance',async t=>{
 await withSource(t,sourceRows,async({bill,tx,writes})=>{
  await auto.apply(tx,{id:'staff'},'b','source',{version:1});bill.registerData.partnerPackingDocument.detailsHash='damaged';
  assert.throws(()=>auto.verifyDetails(bill),e=>e.status===409);
  const reread=await auto.apply(tx,{id:'staff'},'b','source',{version:2});assert.equal(reread.version,3);assert.equal(writes.length,2);await auto.verifySource(bill);
 });
});
test('all source groups and containers survive without selection or B/L allocation',async t=>{
 const rows=[...sourceRows,['MERK: Second receiver'],['COLY','NAMA BARANG'],[0,'Printed zero'],['EFGH1234567 / SEAL SECOND / 20 FT'],['MERK: Third receiver'],['COLY','NAMA BARANG'],[7,'Other cargo']];
 await withSource(t,rows,async({bill,tx,root})=>{
  const bytes=await fs.readFile(path.join(root,'original.xlsx')),parsed=await importer.readOriginal(bytes,{summaryOnly:true});
  const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),d=bill.registerData.partnerPackingDocument;
  assert.equal(result.document.status,'READY');assert.equal(d.groups.length,3);assert.deepEqual(d.containers,parsed.containers);assert.deepEqual(d.groups.map(g=>[g.recipientName,g.containerNumber,g.sealNumber,g.size,g.items[0].packages]),[['Source Receiver','ABCD1234567','SOURCE','40',12],['Second receiver','ABCD1234567','SOURCE','40',0],['Third receiver','EFGH1234567','SECOND','20',7]]);
  assert.deepEqual(await fs.readFile(path.join(root,'original.xlsx')),bytes);assert.equal(d.sourceHash,require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
 });
});
test('unreadable PDF retains exact private original and replaces only current source document',async t=>{
 await withSource(t,sourceRows,async({bill,tx,root})=>{
  await auto.apply(tx,{id:'staff'},'b','source',{version:1});const previous=structuredClone(bill.registerData.partnerPackingDocument),manual=structuredClone(bill.registerData.operational);
  const bytes=Buffer.from('%PDF-1.4\nsynthetic unreadable fixture\n%%EOF');await fs.writeFile(path.join(root,'source.pdf'),bytes);bill.files.push({id:'pdf',billId:'b',category:'PACKING_LIST',filename:'source.pdf',mimeType:'application/pdf'});
  const result=await auto.apply(tx,{id:'staff'},'b','pdf',{version:2});assert.equal(result.document.status,'UNREADABLE');assert.deepEqual(result.document.containers,[]);assert(result.document.issues.length);assert(result.document.issues.every(issue=>!/transkripsi manual/.test(issue)),'new source documents expose reread/upload recovery only');assert.deepEqual(bill.registerData.partnerPackingDocumentHistory,[previous]);assert.deepEqual(bill.registerData.operational,manual);assert.equal(bill.files.length,2);assert.deepEqual(await fs.readFile(path.join(root,'source.pdf')),bytes);await auto.verifySource(bill);
  const reread=await auto.apply(tx,{id:'staff'},'b','source',{version:3});assert.equal(reread.document.status,'READY');assert.equal(reread.version,4);assert.equal(bill.registerData.packingImports.length,2);
 });
});
test('current attached source and original bytes are mandatory; verify never reparses or repairs',async t=>{
 await withSource(t,sourceRows,async({bill,tx,root})=>{
  await auto.apply(tx,{id:'staff'},'b','source',{version:1});const before=structuredClone(bill);
  for(const mutate of [b=>b.files=[],b=>b.files[0].id='other',b=>b.files[0].category='OTHER',b=>b.files[0].filename=null]){const changed=structuredClone(bill);mutate(changed);assert.throws(()=>auto.verifyDetails(changed),e=>e.status===409);}
  await assert.rejects(auto.apply(tx,{id:'staff'},'b','foreign',{version:2}),e=>e.status===404);
  await fs.writeFile(path.join(root,'original.xlsx'),Buffer.from('changed'));await assert.rejects(auto.verifySource(bill),e=>e.status===409);assert.deepEqual(bill,before);
  await fs.unlink(path.join(root,'original.xlsx'));await assert.rejects(auto.verifySource(bill),e=>e.status===409);assert.deepEqual(bill,before);
 });
});
test('optimistic final update rejects a version race without source audit or persisted document',async t=>{
 await withSource(t,sourceRows,async({bill,tx,logs})=>{
  const before=structuredClone(bill);tx.seaBill.updateMany=async({where})=>{assert.deepEqual(where,{id:'b',version:1});return {count:0};};
  await assert.rejects(auto.apply(tx,{id:'staff'},'b','source',{version:1}),e=>e.status===409);assert.deepEqual(bill,before);assert.deepEqual(logs,[]);
 });
});
test('corrupt source document shapes reject controlled 409 before consumers can crash',async t=>{
 await withSource(t,sourceRows,async({bill,tx})=>{
  await auto.apply(tx,{id:'staff'},'b','source',{version:1});
  for(const corrupt of [[],true,'invalid',{groups:null},{groups:[null]},{groups:[{items:null}]},{groups:[{items:[null]}]},{containers:null},{containers:[null]},{warnings:{}},{issues:{}},{status:'MATCHED'}]){
   const b=structuredClone(bill);b.registerData.partnerPackingDocument=Array.isArray(corrupt)||typeof corrupt!=='object'?corrupt:{...b.registerData.partnerPackingDocument,...corrupt};
   if(typeof b.registerData.partnerPackingDocument==='object')b.registerData.partnerPackingDocument.detailsHash=auto.basis(b);
   assert.throws(()=>auto.verifyDetails(b),e=>e.status===409,JSON.stringify(corrupt));await assert.rejects(auto.verifySource(b),e=>e.status===409);
  }
 });
});
test('invalid XLSX bytes reject before source persistence or attachment creation',async t=>{
 await withSource(t,sourceRows,async({bill,tx,root,writes,logs})=>{
  const before=structuredClone(bill);await fs.writeFile(path.join(root,'bad.xlsx'),Buffer.from('not a workbook'));
  await assert.rejects(auto.upload(tx,{id:'staff'},'b',{version:1},{filename:'bad.xlsx',mimetype:importer.MIME,originalname:'bad.xlsx'}),e=>e.status===415);
  bill.files.push({id:'bad',category:'PACKING_LIST',filename:'bad.xlsx',mimeType:importer.MIME});await assert.rejects(auto.apply(tx,{id:'staff'},'b','bad',{version:1}),e=>e.status===415);bill.files.pop();
  assert.deepEqual(bill,before);assert.deepEqual(writes,[]);assert.deepEqual(logs,[]);
 });
});
test('non-XLSX MIME never invokes workbook parser or fabricates supported source data',async t=>{
 await withSource(t,sourceRows,async({bill,tx})=>{
  bill.files[0].mimeType='application/octet-stream';t.mock.method(importer,'readOriginal',async()=>{assert.fail('unsupported MIME must not parse');});
  const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1});assert.equal(result.document.status,'UNREADABLE');assert.deepEqual(bill.registerData.partnerPackingDocument.groups,[]);assert.equal(bill.registerData.partnerPackingDocument.parser,'MANUAL_ONLY');
 });
});
test('reader and upload lifecycle gates block archives, closed jobs and archived or deleted parents before bytes or writes',async t=>{
 await withSource(t,sourceRows,async({bill,tx,root,writes})=>{
  const base=structuredClone(bill),cases=[
   {edit:b=>b.archivedAt='2026-01-01'},
   {edit:b=>b.registerData.archivedAt='2026-01-01'},
   {edit:b=>b.registerData.trash={deletedAt:'2026-01-01'}},
   {job:{status:'CLOSED'}},{job:{status:'CANCELLED'}},
   {edit:b=>{b.journeyId='v';b.journey={id:'v',archivedAt:'2026-01-01'};}},
   {edit:b=>{b.journeyId='v';b.journey={id:'v',deletedAt:'2026-01-01'};}},
   {edit:b=>{b.journeyId='v';},parent:{id:'v',archivedAt:'2026-01-01'}},
   {job:{status:'IN_PROGRESS',seaBills:[{journey:{archivedAt:'2026-01-01'}}]}},
   {job:{status:'IN_PROGRESS',journeyCosts:{deletedAt:'2026-01-01'}}}
  ];
  // Missing staged filename proves lifecycle validation wins before filesystem access.
  for(const c of cases){Object.keys(bill).forEach(k=>delete bill[k]);Object.assign(bill,structuredClone(base));c.edit?.(bill);tx.jobOrder.findUnique=async()=>c.job||{status:'IN_PROGRESS'};tx.shippingJourney={findUnique:async()=>c.parent};
   await assert.rejects(auto.apply(tx,{id:'staff'},'b','source',{version:1}),e=>e.status===409);
   await assert.rejects(auto.upload(tx,{id:'staff'},'b',{version:1},{filename:'missing.xlsx',mimetype:importer.MIME}),e=>e.status===409);
  }assert.deepEqual(writes,[]);
 });
});
test('missing linked journey rejects controlled 409 before reading a source',async t=>{
 await withSource(t,sourceRows,async({bill,tx,writes})=>{
  bill.journeyId='missing';tx.shippingJourney={findUnique:async()=>null};await assert.rejects(auto.apply(tx,{id:'staff'},'b','source',{version:1}),e=>e.status===409);assert.deepEqual(writes,[]);
 });
});
test('quantity-bearing cargo is not a structural subtotal or container heading',async t=>{
 const headings=[['ABCD1234567 / SEAL SRC / 40 FT'],['MERK: Receiver'],['COLY','NAMA BARANG'],[2,'Known goods']];
 for(const row of [[2,'SUB TOTALIZER MACHINE'],[7,'Spare ABCD1234567 / SEAL SRC / 40 FT']])await t.test(row[1],async t=>{
  await withSource(t,[...headings,row,['SUB TOTAL',null],[null,'ABCD1234567 / SEAL SRC / 40 FT']],async({bill,tx})=>{
   const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),d=bill.registerData.partnerPackingDocument;
   assert.equal(result.document.status,'READY');assert.equal(d.groups.length,1);assert.equal(d.containers.length,1);
   assert.deepEqual(d.groups[0].items.map(i=>[i.packages,i.description]),[[2,'Known goods'],row]);await auto.verifySource(bill);
  });
 });
});
test('nonempty unparseable measurements retain raw evidence and make the source partial',async t=>{
 const headings=[['ABCD1234567 / SEAL SRC / 40 FT'],['MERK: Receiver']];
 for(const sample of [
  {header:['COLY','NAMA BARANG','M3/TN'],row:[2,'Rice','12 TON'],raw:{sourceVolumeText:'12 TON'},parsed:{sourceVolume:null}},
  {header:['COLY','NAMA BARANG','UKURAN',null,null],row:[2,'Known goods','12 meters','1','1'],raw:{lengthCmText:'12 meters',widthCmText:'1',heightCmText:'1'},parsed:{lengthCm:null,widthCm:'1',heightCm:'1'}}
 ])await t.test(sample.row[2],async t=>{
  await withSource(t,[...headings,sample.header,sample.row],async({bill,tx})=>{
   const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),d=bill.registerData.partnerPackingDocument,item=d.groups[0].items[0];
   assert.equal(result.document.status,'PARTIAL');assert(d.issues.some(w=>/unparseable measurement/i.test(w)&&w.includes(sample.row[2])));
   for(const [key,value]of Object.entries({...sample.raw,...sample.parsed}))assert.equal(item[key],value,key);
   assert.equal(item.volumeCbm,null);assert.equal(item.packages,2);await auto.verifySource(bill);
  });
 });
});
test('source-only long description recipient and shop are preserved without manual normalization limits',async t=>{
 const text='D'.repeat(597)+'END',headings=[['ABCD1234567 / SEAL SRC / 40 FT']];
 for(const sample of [
  {name:'description',recipient:'Receiver',header:['COLY','NAMA BARANG'],row:[2,text],field:'description',expectedStatus:'READY'},
  {name:'unknown-count description',recipient:'Receiver',header:['COLY','NAMA BARANG'],row:[null,text],field:'description',expectedStatus:'PARTIAL'},
  {name:'fractional-count description',recipient:'Receiver',header:['COLY','NAMA BARANG'],row:[2.5,text],field:'description',expectedStatus:'PARTIAL'},
  {name:'recipient',recipient:text,header:['COLY','NAMA BARANG'],row:[2,'Known goods'],expectedStatus:'READY'},
  {name:'shop',recipient:'Receiver',header:['COLY','NAMA BARANG','TOKO'],row:[2,'Known goods',text],field:'shop',expectedStatus:'READY'}
 ])await t.test(sample.name,async t=>{
  await withSource(t,[...headings,[`MERK: ${sample.recipient}`],sample.header,sample.row],async({bill,tx,root})=>{
   const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),g=bill.registerData.partnerPackingDocument.groups[0];
   assert.equal(result.document.status,sample.expectedStatus);
   if(sample.field)assert.equal(g.items[0][sample.field],text);else {assert.equal(g.recipientName,text);assert.equal(g.sourceMark,text);}
   const manual=await importer.readOriginal(await fs.readFile(path.join(root,'original.xlsx')));
   if(manual.groups.length){assert(manual.groups[0].recipientName.length<=250);assert(manual.groups[0].sourceMark.length<=1500);for(const item of manual.groups[0].items){assert(item.description.length<=500);assert(!item.shop||item.shop.length<=200);}}
   await auto.verifySource(bill);
  });
 });
});
test('quantity-bearing source cargo takes precedence over every structural recognizer',async t=>{
 const cases=[
  {description:'NOTE: Keep dry rice'},
  {description:'MERK: Brand rice'},
  {description:'KAPAL: Cargo vessel rice'},
  {description:'MITRA: Cargo sender rice'},
  {description:'NO B/L: Cargo reference rice'},
  {description:'VOYAGE: Cargo voyage rice'},
  {description:'ETD: Cargo date rice'},
  {description:'ALAMAT: Cargo address rice'},
  {description:'KM CARGO V.99 rice'},
  {description:'NAMA BARANG rice',shop:'COLY branded'},
  {description:'TOTAL'},
  {description:'ABCD1234567 / SEAL CARGO / 20 FT'},
  {description:'EFGH1234567 / SEAL INCOMPLETE'}
 ];
 for(const sample of cases)await t.test(sample.description,async t=>{
  const rows=[['KAPAL: KM REAL'],['ABCD1234567 / SEAL SRC / 40 FT'],['MERK: Receiver'],['NAMA BARANG','COLY','TOKO'],['Known goods',2],[sample.description,7,sample.shop],['Other goods',3],['NOTE: Genuine note'],['KAPAL: KM REAL'],['SUB TOTAL',null],['NAMA BARANG','COLY','TOKO'],['MERK: Second receiver'],['Final goods',4]];
  await withSource(t,rows,async({bill,tx,root})=>{
   const bytes=await fs.readFile(path.join(root,'original.xlsx')),before=structuredClone(bill);
   const parsed=await importer.readOriginal(bytes,{summaryOnly:true});
   assert.deepEqual(parsed.headings,[],'cargo vessel text must not become a source heading');
   assert.deepEqual(parsed.sourceHeader,{vesselName:'KM REAL'},'cargo cells must not become source metadata');
   assert.deepEqual(parsed.totals,{containers:1,groups:2,items:4,packages:16});
   const result=await auto.apply(tx,{id:'staff'},'b','source',{version:1}),d=bill.registerData.partnerPackingDocument;
   assert.deepEqual(d.groups[0].items.map(i=>[i.description,i.packages]),[['Known goods',2],[sample.description,7],['Other goods',3]]);
   assert.equal(result.document.status,'READY');assert.deepEqual(d.groups.map(g=>g.recipientName),['Receiver','Second receiver']);
   assert.deepEqual(d.groups[1].items.map(i=>[i.description,i.packages]),[['Final goods',4]]);
   assert.deepEqual(d.containers,[{number:'ABCD1234567',seal:'SRC',size:'40'}]);assert.deepEqual(d.sourceHeader,{vesselName:'KM REAL'});
   assert.equal(d.groups[0].items[1].shop,sample.shop||null);
   assert.deepEqual(bill.registerData.operational,before.registerData.operational);assert.deepEqual(bill.registerData.manualPacking,before.registerData.manualPacking);
   assert.deepEqual(await fs.readFile(path.join(root,'original.xlsx')),bytes);await auto.verifySource(bill);
  });
 });
});
module.exports={original,sourceRows,fixture,withSource};
