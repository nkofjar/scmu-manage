const test=require('node:test');
const assert=require('node:assert/strict');
const packing=require('../src/services/internalPacking');
const recap=require('../src/services/packingRecap');
const header=require('../src/services/registerPackingHeader');

// All storage calls use synthetic transactions. Run with isolated-backend-preload.cjs.
function fixture(){
 const journey={id:'journey',version:1,departureDate:null,arrivalDate:null,data:{}};
 const bill={id:'A',jobId:'job-A',version:3,contentVersion:1,billNumber:'BL-A',journeyId:journey.id,journey,shipment:{mode:'SEA',status:'PENDING'},vesselName:'KM TEST',voyageNumber:'11',containers:[{number:'TEST1234567',seal:'SEAL',size:'40'}],allocations:[],files:[{id:'partner',filename:'partner.xlsx',originalName:'Partner.xlsx',category:'PACKING_LIST'}],registerData:{operational:{packing:{status:'CONFIRMED',sourceFileIds:['partner'],groups:[{id:'g',sourceFileId:'partner',containerNumber:'TEST1234567',sealNumber:'SEAL',recipientName:'Shop',items:[{id:'i',description:'Cargo',packages:2,volumeCbm:'1.0000'}]}]}}}};
 const sibling={...structuredClone(bill),id:'B',jobId:'job-B',billNumber:'BL-B',registerData:{}};
 const writes=[],logs=[],membershipReads=[];
 const project=(value,select)=>select?Object.fromEntries(Object.entries(select).filter(([,enabled])=>enabled).map(([key,spec])=>[key,spec===true?value[key]:Array.isArray(value[key])?value[key].map(row=>project(row,spec.select)):project(value[key],spec.select)])):value;
 const tx={shippingJourney:{findUnique:async args=>{
  assert.equal(args.where.id,journey.id);
  if(args.include?.bills||args.select?.bills)membershipReads.push(args);
  return structuredClone(project({...journey,...(args.include?.bills||args.select?.bills?{bills:[bill,sibling]}:{})},args.select));
 }},seaBill:{findUnique:async()=>structuredClone(bill),findFirst:async()=>structuredClone(bill),update:async({data})=>{writes.push(data);Object.assign(bill,{registerData:data.registerData,version:bill.version+1});return structuredClone(bill);}},seaBillFile:{findMany:async()=>[],create:async({data})=>{writes.push(data);const row={...data,id:'generated'};bill.files.push(row);return row;}},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},activityLog:{create:async({data})=>logs.push(data)}};
 return {bill,sibling,journey,tx,writes,logs,membershipReads};
}
const request=f=>({version:f.bill.version,sourceType:'PARTNER_PL',documentNumber:'PL-TEST',acceptWarnings:true});
const selection=f=>[{id:f.bill.id,version:f.bill.version}];
const user={id:'admin',role:'ADMIN'};
const file={filename:'generated.xlsx',originalName:'PL.xlsx',mimeType:'application/octet-stream',size:100};
function loadRouter(name,dependencies){
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const filename=path.resolve(__dirname,'../src/routes',name+'.js'),module={exports:{}};
 const localRequire=id=>{assert(Object.hasOwn(dependencies,id),`Unexpected route dependency: ${id}`);return dependencies[id];};
 vm.runInNewContext('(function(require,module,exports){'+fs.readFileSync(filename,'utf8')+'\n})',{Buffer,Promise})(localRequire,module,module.exports);
 return module.exports;
}
function invoke(router,path,req,res={},method='post'){
 const layer=router.stack.find(layer=>layer.route?.path===path&&layer.route.methods[method]);assert(layer,`Missing route ${method} ${path}`);
 return new Promise((resolve,reject)=>{res.json=value=>resolve(value);layer.route.stack.at(-1).handle(req,res,reject);});
}

test('mounted legacy router preview, draft and issuance handlers deny automatic metadata before rendering or disk writes',async()=>{
 const paths={internalPacking:['/:id/internal-packing/preview','/:id/internal-packing/draft.xlsx','/:id/internal-packing'],packingRecap:['/packing-recaps/preview','/packing-recaps'],registerPackingHeader:['/packing-headers/preview','/packing-headers']};
 for(const name of Object.keys(paths))for(const target of ['bill','sibling'])for(const key of ['partnerPackingAuto','partnerPackingDocument','packingEditor']){
  const f=fixture();f[target].registerData[key]=structuredClone(key==='partnerPackingAuto'?automatic:key==='partnerPackingDocument'?documentOnly:null);
  const jpt=require('../src/services/jpt'),dependencies={'express':require('express'),'node:fs/promises':{writeFile:()=>assert.fail('Disk write on denied publication')},'node:crypto':require('node:crypto'),'../prisma':f.tx,'../services/jpt':{...jpt,transaction:()=>assert.fail('Denied initial preview must not start save transaction')},'../services/jobFiles':{filePath:()=>assert.fail('Denied publication must not resolve output path')}};
  dependencies['../services/'+name]={internalPacking:packing,packingRecap:recap,registerPackingHeader:header}[name];
  const router=loadRouter(name,dependencies);
  for(const path of paths[name])await assert.rejects(invoke(router,path,{params:{id:'A'},user,body:{...request(f),selection:selection(f),confirmed:true,acceptWarnings:true}}),denied);
  assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});
const denied=error=>error.status===409&&/PL gabungan.*voyage/i.test(error.message);
const automatic={status:'MATCHED',basisHash:'synthetic-basis',sourceHash:'synthetic-source',sourceFileId:'partner'};
const documentOnly={status:'READY',sourceFileId:'partner',sourceHash:'synthetic-source',detailsHash:'synthetic-details',issues:[],groups:[],containers:[],sourceHeader:{},headings:[],parser:'SOURCE_ONLY_FIXTURE'};
const sourceOnlyDenied=error=>denied(error)&&/PL B\/L/.test(error.message)&&/PL kapal/.test(error.message);

test('explicit BILL recap stays B/L-local while VOYAGE and historical unscoped output stay read-only',async()=>{
 const category='INTERNAL_PACKING_RECAP',bill={id:'A',jobId:'job-A',journeyId:'j',billNumber:'BL-A',files:['BILL','VOYAGE','legacy'].map(id=>({id,category,filename:id+'.xlsx'}))};
 const logs=bill.files.map(({id})=>({metadata:{seaBillId:bill.id,fileId:id,snapshot:{kind:'VOYAGE_PACKING',...(id==='legacy'?{}:{documentScope:id})}}}));
 const result=await require('../src/services/documentScope').annotate({activityLog:{findMany:async()=>logs}},bill);
 assert.deepEqual(result.files.map(f=>[f.id,f.scope.type,f.readOnly]),[['BILL','BL',false],['VOYAGE','VOYAGE',true],['legacy','VOYAGE',true]]);
});

test('document-only metadata denies all legacy publication helpers without an old automatic marker',async()=>{
 for(const metadata of [documentOnly,{...documentOnly,status:'PARTIAL'},{...documentOnly,status:'UNREADABLE'},{},null,false,'malformed']){
  const f=fixture();f.bill.registerData.partnerPackingDocument=structuredClone(metadata);
  assert.equal(Object.hasOwn(f.bill.registerData,'partnerPackingAuto'),false);
  const before=structuredClone(f.bill);
  assert.throws(()=>packing.snapshot(f.bill,'PARTNER_PL','PL'),sourceOnlyDenied);
  assert.throws(()=>recap.summarize([f.bill],'TEST'),sourceOnlyDenied);
  assert.throws(()=>header.snapshot([f.bill],'TEST'),sourceOnlyDenied);
  for(const kind of ['internal','recap','header'])await assert.rejects(kind==='internal'?packing.read(f.tx,'A',request(f)):(kind==='recap'?recap:header).read(f.tx,selection(f),'TEST'),sourceOnlyDenied);
  assert.deepEqual(f.bill,before);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});

test('legacy recap and header retain synchronous denial for selected automatic metadata',async()=>{
 for(const service of [recap,header])for(const metadata of [automatic,{...automatic,status:'NEEDS_ATTENTION'},{},null,false]){
  const f=fixture();f.bill.registerData.partnerPackingAuto=structuredClone(metadata);const before=structuredClone(f.bill);
  // Pure snapshot helpers must still reject selected automatic metadata.
  await assert.rejects(service.read(f.tx,selection(f),'TEST'),denied);
  assert.throws(()=>service===recap?recap.summarize([f.bill],'TEST'):header.snapshot([f.bill],'TEST'),denied);
  assert.deepEqual(f.bill,before);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});

test('omitted active source sibling denies every legacy current preview with nonautomatic A selected',async()=>{
 for(const kind of ['internal','recap','header'])for(const key of ['partnerPackingAuto','partnerPackingDocument'])for(const metadata of [automatic,documentOnly,{...automatic,status:'NEEDS_ATTENTION'},{...documentOnly,status:'PARTIAL'},{...documentOnly,status:'UNREADABLE'},{},null,false,'malformed']){
  const f=fixture();f.sibling.registerData[key]=structuredClone(metadata);
  const before=structuredClone([f.bill,f.sibling]);
  assert.equal(Object.hasOwn(f.bill.registerData,'partnerPackingAuto'),false);
  await assert.rejects(kind==='internal'?packing.read(f.tx,'A',request(f)):(kind==='recap'?recap:header).read(f.tx,selection(f),'TEST'),denied);
  assert.equal(f.membershipReads.length,1);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
  assert.deepEqual([f.bill,f.sibling],before);
 }
});

test('save rechecks reject automatic metadata introduced after a legacy preview without any writes',async()=>{
 for(const kind of ['internal','recap','header'])for(const target of ['bill','sibling'])for(const key of ['partnerPackingAuto','partnerPackingDocument'])for(const metadata of [automatic,documentOnly,null,false,{}]){
  const f=fixture(),body={selection:selection(f),headerNumber:'TEST',confirmed:true,acceptWarnings:true};
  const expected=kind==='internal'?(await packing.read(f.tx,'A',request(f))).data:(await (kind==='recap'?recap:header).read(f.tx,body.selection,'TEST')).data;
  assert.equal(f.membershipReads.length,1);
  // Keep A's version/source unchanged; save must use its injected transaction's fresh membership.
  const saving=fixture();saving[target].registerData[key]=structuredClone(metadata);
  const before=structuredClone([saving.bill,saving.sibling]);
  await assert.rejects(kind==='internal'?packing.save(saving.tx,user,'A',{...request(saving),confirmed:true,scheduleSignature:expected.scheduleSignature},file,expected):(kind==='recap'?recap:header).save(saving.tx,user,body,file.filename,file.size,expected),denied);
  assert.equal(saving.membershipReads.length,target==='sibling'?1:0);
  assert.equal(saving.writes.length,0);assert.equal(saving.logs.length,0);assert.deepEqual([saving.bill,saving.sibling],before);
 }
});

test('automatic legacy issuance denial leaves selected immutable history and file downloads available',async t=>{
 const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
 const directory=await fsp.mkdtemp(path.join(process.env.TMPDIR,'automatic-legacy-history-'));t.after(()=>fsp.rm(directory,{recursive:true,force:true}));
 const f=fixture(),snapshot={schema:2,documentNumber:'HISTORICAL',billId:'A',groups:[],historical:true};
 f.bill.registerData.partnerPackingAuto=structuredClone(automatic);f.bill.archivedAt=new Date('2026-01-01');
 f.tx.activityLog.findFirst=async()=>({metadata:{seaBillId:'A',snapshot}});
 const documents=require('../src/services/shipmentDocuments'),jpt=require('../src/services/jpt');
 const router=loadRouter('registerDocuments',{'express':require('express'),'../prisma':f.tx,'../middleware/auth':{authenticate:(_req,_res,next)=>next(),authorize:()=> (_req,_res,next)=>next()},'../services/jpt':jpt,'../services/seaBills':require('../src/services/seaBills'),'../services/shipmentDocuments':documents,'../services/jobFiles':{filePath:name=>path.join(directory,name)},'../middleware/rateLimiter':{uploadLimiter:(_req,_res,next)=>next()}});
 for(const category of ['INTERNAL_PACKING_LIST','INTERNAL_PACKING_RECAP','PACKING_HEADER']){
  const archived={id:category,filename:category+'.xlsx',originalName:category+'.xlsx',category};f.bill.files.push(archived);
  const bytes=Buffer.from('synthetic immutable archived bytes: '+category);await fsp.writeFile(path.join(directory,archived.filename),bytes);
  const req={params:{id:'A',fileId:archived.id}};
  if(category==='INTERNAL_PACKING_LIST')assert.deepEqual(await invoke(router,'/:id/files/:fileId/packing-output',req,{},'get'),snapshot);
  const response={download:(filename,_name,done)=>{response.json(fs.readFileSync(filename));done();}};
  assert.deepEqual(await invoke(router,'/:id/files/:fileId',req,response,'get'),bytes);
  assert.deepEqual(await fsp.readFile(path.join(directory,archived.filename)),bytes);
 }
 // Source inspection is not publication and must retain the original evidence.
 assert.equal(packing.sourceSnapshot(f.bill,'PARTNER_PL').groups[0].items[0].packages,2);
 assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
});

test('legacy publications without automatic metadata still save all three document types',async()=>{
 for(const kind of ['internal','recap','header']){
  const f=fixture(),body={selection:selection(f),headerNumber:'TEST',confirmed:true,acceptWarnings:true};
  if(kind==='internal'){
   const expected=(await packing.read(f.tx,'A',request(f))).data;
   await packing.save(f.tx,user,'A',{...request(f),confirmed:true,scheduleSignature:expected.scheduleSignature},file,expected);
   assert.equal(f.bill.registerData.internalPackingList.filename,file.filename);
  }else{
   const service=kind==='recap'?recap:header,expected=(await service.read(f.tx,body.selection,'TEST')).data;
   await service.save(f.tx,user,body,file.filename,file.size,expected);
   if(kind==='recap')assert.equal(f.bill.registerData.internalRecap.valid,true);
   else assert.equal(f.bill.registerData.operational.packing.headerStatus,'READY');
  }
  assert.equal(f.membershipReads.length,2);assert.equal(f.writes.length,2);assert.equal(f.logs.length,1);
  assert.equal(Object.hasOwn(f.bill.registerData,'partnerPackingAuto'),false);assert.equal(Object.hasOwn(f.sibling.registerData,'partnerPackingAuto'),false);
 }
});

test('inactive automatic siblings do not block legacy preview or save of active A',async()=>{
 const inactive=[{deletedAt:'2026-01-01'},{archivedAt:'2026-01-01'},{registerData:{archivedAt:'2026-01-01'}},{registerData:{trash:{deletedAt:'2026-01-01'}}}];
 for(const kind of ['internal','recap','header'])for(const state of inactive)for(const key of ['partnerPackingAuto','partnerPackingDocument']){
  const f=fixture();Object.assign(f.sibling,structuredClone(state));f.sibling.registerData[key]=null;
  const siblingBefore=structuredClone(f.sibling),body={selection:selection(f),headerNumber:'TEST',confirmed:true,acceptWarnings:true};
  const expected=kind==='internal'?(await packing.read(f.tx,'A',request(f))).data:(await (kind==='recap'?recap:header).read(f.tx,body.selection,'TEST')).data;
  if(kind==='internal')await packing.save(f.tx,user,'A',{...request(f),confirmed:true,scheduleSignature:expected.scheduleSignature},file,expected);
  else await (kind==='recap'?recap:header).save(f.tx,user,body,file.filename,file.size,expected);
  assert.equal(f.membershipReads.length,2);assert.equal(f.writes.length,2);assert.equal(f.logs.length,1);
  assert.deepEqual(f.sibling,siblingBefore);
 }
});

test('linked legacy publication fails closed when full journey membership is unavailable',async()=>{
 for(const kind of ['internal','recap','header'])for(const journey of [null,{id:'journey',bills:[]},{id:'journey'},{id:'journey',bills:[],archivedAt:'2026-01-01'}]){
  const f=fixture();f.tx.shippingJourney.findUnique=async()=>journey;
  await assert.rejects(kind==='internal'?packing.read(f.tx,'A',request(f)):(kind==='recap'?recap:header).read(f.tx,selection(f),'TEST'),error=>error.status===409&&/pratinjau/i.test(error.message));
  assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});

test('omitted active automatic sibling also denies internal drafts and alternate sources',async()=>{
 for(const sourceType of ['PARTNER_PL','MANUAL','RECEIVING_REPORT','BL_DRAFT'])for(const key of ['partnerPackingAuto','partnerPackingDocument']){
  const f=fixture();f.sibling.registerData[key]=null;
  await assert.rejects(packing.read(f.tx,'A',{...request(f),sourceType,draft:true}),denied);
  assert.equal(f.membershipReads.length,1);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});

test('automatic metadata denies every legacy internal current preview, including drafts and alternate sources',async()=>{
 for(const metadata of [automatic,{...automatic,status:'NEEDS_ATTENTION'},{},null,false])for(const sourceType of ['PARTNER_PL','MANUAL','RECEIVING_REPORT','BL_DRAFT']){
  const f=fixture();f.bill.registerData.partnerPackingAuto=structuredClone(metadata);const before=structuredClone(f.bill);
  await assert.rejects(packing.read(f.tx,'A',{...request(f),sourceType,draft:true}),denied);
  if(sourceType==='PARTNER_PL')assert.throws(()=>packing.snapshot(f.bill,sourceType,'PL'),denied);
  assert.deepEqual(f.bill,before);assert.equal(f.writes.length,0);assert.equal(f.logs.length,0);
 }
});
