const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
// Do not initialize Prisma or fall back to a live database for a missing fixture delegate.
const prismaPath = require.resolve('../src/prisma');
const prisma = new Proxy({$transaction(){throw Error('Unconfigured fixture transaction');}}, {
  get(target, key) {
    if (Object.hasOwn(target, key)) return target[key];
    throw Error(`Unexpected Prisma delegate: ${String(key)}`);
  },
});
require.cache[prismaPath] = {id:prismaPath,filename:prismaPath,loaded:true,exports:prisma};
const files = require('../src/services/jobFiles');
const importer = require('../src/services/packingImport');
const imports = require('../src/services/blImports');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const group = (fields = {}) => ({recipient:null,containerNumber:null,seal:null,containerType:null,items:[],...fields});
const draft = (groups = [], sender = null) => ({sender,groups});
const staff = {id:'staff',role:'ADMIN'};

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'packing-editor-'));
  const localPath = name => path.join(root,name);
  t.mock.method(files,'filePath',localPath);
  t.mock.method(files,'removeFile',name=>fs.rm(localPath(name),{force:true}));
  t.mock.method(files,'uploadAny',multer({storage:multer.diskStorage({destination:root,filename:(_req,file,done)=>done(null,randomUUID()+path.extname(file.originalname))})}).single('file'));
  const bill = {id:'b',jobId:'job',journeyId:'journey',version:8,contentVersion:3,billNumber:'BL-00001',vesselName:'KM UJI',voyageNumber:'10',containers:[{number:'BLLU1234567',seal:'BL-SEAL'}],allocations:[],files:[],history:[],packages:123,shipperName:'Bill sender',consigneeName:'Bill recipient',internalStatus:'SEA_CHECKED',releaseStatus:'SEA_RELEASED',registerData:{partnerPackingDocument:{sentinel:true},register:{partyName:'Keep'},notes:'Keep untouched'},shipment:{mode:'SEA',status:'PENDING'},document:{id:'legacy',filename:null}};
  let state = {bills:{b:bill,other:{...structuredClone(bill),id:'other',files:[]}},sessions:{},revisions:[],audit:[],jobStatus:'OPEN',parent:{id:'journey',vesselName:bill.vesselName,voyageNumber:bill.voyageNumber,archivedAt:null,deletedAt:null}};
  const flags = {forceConflict:false,failAudit:false,beforeTransaction:null,failStageInsert:false,stageOwnershipReads:0};
  const adapter = db => ({
    seaBill:{
      findUnique: async ({where})=>{const row=db.bills[where.id];return row?structuredClone({...row,journey:db.parent,job:{status:db.jobStatus}}):null;},
      findFirst: async ({where})=>{const row=db.bills[where.id];return row?.jobId===where.jobId?structuredClone(row):null;},
      update:async({where,data})=>{
        const row=db.bills[where.id];Object.assign(row,{...data,version:row.version+data.version.increment});return structuredClone(row);
      },
      updateMany: async ({where,data})=>{
        const row=db.bills[where.id];
        if(flags.forceConflict||!row||row.version!==where.version)return {count:0};
        assert.deepEqual(Object.keys(data).sort(),['registerData','version']);
        Object.assign(row,{registerData:structuredClone(data.registerData),version:row.version+data.version.increment});return {count:1};
      },
    },
    seaBillFile:{
      findMany:async({where})=>Object.values(db.bills).flatMap(b=>b.files.filter(f=>where.filename.in.includes(f.filename)).map(f=>({...f,bill:{id:b.id,billNumber:b.billNumber}}))),
      create:async({data})=>{const row={id:randomUUID(),...data};db.bills[data.billId].files.push(row);return row;},
    },
    seaBillCargo:{findMany:async()=>[]},
    seaBillRevision:{create:async({data})=>{db.revisions.push(data);db.bills[data.billId].history.unshift(data);}},
    jobOrder:{findUnique:async()=>({status:db.jobStatus})},
    shippingJourney:{findUnique:async({include}={})=>db.parent?structuredClone({...db.parent,...(include?.bills?{bills:Object.values(db.bills).filter(bill=>bill.journeyId===db.parent.id)}:{})}):null},
    bLImportSession:{
      findUnique:async({where})=>structuredClone(db.sessions[where.id]||Object.values(db.sessions).find(s=>s.filename===where.filename)||null),
      create:async({data})=>{
        const row={id:randomUUID(),...data};db.sessions[row.id]=row;
        if(flags.failStageInsert)throw new Error('Stage insert did not return to the callback');
        return row;
      },
      delete:async({where})=>{assert.ok(db.sessions[where.id]);delete db.sessions[where.id];},
    },
    activityLog:{
      create:async({data})=>{if(flags.failAudit)throw new Error('audit failed');db.audit.push(data);},
      findMany:async({where})=>db.audit.filter(row=>row.action===where.action&&row.entityId===where.entityId),
    },
  });
  t.mock.method(prisma,'$transaction',async (fn,options)=>{
    assert.equal(options.isolationLevel,'Serializable');
    await flags.beforeTransaction?.();
    const working=structuredClone(state),result=await fn(adapter(working));
    if(flags.loseStageAck){
      flags.publishStage=()=>{state=working;};
      throw new Error('Stage acknowledgement lost while commit visibility is pending');
    }
    state=working;
    return result;
  });
  for(const [model,methods] of Object.entries(adapter(state))){
    const delegate=Object.fromEntries(Object.keys(methods).map(name=>[name,(...args)=>{
      if(model==='bLImportSession'&&name==='findUnique'&&args[0].where.filename){
        flags.stageOwnershipReads++;
        if(flags.failStageOwnershipRead)throw new Error('Stage ownership read unavailable');
      }
      return adapter(state)[model][name](...args);
    }]));
    Object.defineProperty(prisma,model,{configurable:true,value:delegate});
    t.after(()=>{delete prisma[model];});
  }
  const app = express();
  app.use(express.json());
  app.use((req,_res,next)=>{if(req.headers['x-role'])req.user={id:req.headers['x-id']||staff.id,role:req.headers['x-role']};next();});
  app.use('/bl-register',require('../src/routes/blRegister'));
  app.use('/operations',require('../src/routes/operations'));
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({message:error.message}));
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});});
  async function api(method, endpoint, data, {role='ADMIN',user='staff',binary=false}={}) {
    const headers = {...(role?{'x-role':role,'x-id':user}:{}),...(data&&!(data instanceof FormData)?{'Content-Type':'application/json'}:{})};
    const response = await fetch(`http://127.0.0.1:${server.address().port}${endpoint}`,{method,headers,body:data instanceof FormData?data:data?JSON.stringify(data):undefined});
    const body = response.headers.get('content-type')?.includes('json')?await response.json():binary?Buffer.from(await response.arrayBuffer()):await response.text();
    return {status:response.status,body};
  }
  const request = (method,suffix,data,{id='b',...options}={})=>api(method,`/bl-register/${id}${suffix}`,data,options);
  const preview = (data,opts)=>request('POST','/packing-editor/source',data,opts);
  const save = (data,opts)=>request('PUT','/packing-editor',data,opts);
  async function attach(bytes,name,category,mimeType,billId='b') {
    const file={id:randomUUID(),billId,filename:randomUUID()+path.extname(name),originalName:name,category,mimeType,size:bytes.length,contentVersion:3};
    await fs.writeFile(localPath(file.filename),bytes);state.bills[billId].files.push(file);return file;
  }
  return {get state(){return state;},flags,root,localPath,preview,save,attach,request,api};
}
function upload(bytes,name,type,mode,version=8,sourceFileId) {
  const form=new FormData();form.set('file',new Blob([bytes],{type}),name);form.set('version',version);form.set('mode',mode);if(sourceFileId)form.set('sourceFileId',sourceFileId);return form;
}
async function excel() {
  const w = new ExcelJS.Workbook();const s=w.addWorksheet('Packing');
  s.addRows([['PACKING LIST'],['MITRA: Excel sender'],['NO. BL: INDEPENDENT-REFERENCE'],['EXCL7654321 / SEAL: 0009'],['MERK: Excel recipient'],['COLY','NAMA BARANG'],[2,'Cargo A'],[null,'Uncounted cargo']]);
  return Buffer.from(await w.xlsx.writeBuffer());
}
test('Excel editor keeps explicitly printed equipment type, sender and per-item units without inventing quantities',async t=>{
  const f=await fixture(t);
  const w=new ExcelJS.Workbook(),s=w.addWorksheet('Packing');
  s.addRows([['PACKING LIST'],['PENGIRIM: Named sender'],['EXCL7654321 / SEAL: 0009 / TYPE: 40HC'],['MERK: Receiver'],['COLY','NAMA BARANG','UNIT'],[2,'Crates','KOLI'],[3,'Boxes','BOX'],[4,null,'PCS'],[null,'Unknown count','SAK']]);
  const bytes=Buffer.from(await w.xlsx.writeBuffer());
  const r=await f.preview(upload(bytes,'Units.xlsx',importer.MIME,'EXCEL'));
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(r.body.draft.sender,'Named sender');
  assert.deepEqual(r.body.draft.groups,[group({recipient:'Receiver',containerNumber:'EXCL7654321',seal:'0009',containerType:'40HC',items:[
    {description:'Crates',quantity:2,unit:'KOLI'},
    {description:'Boxes',quantity:3,unit:'BOX'},
    {description:null,quantity:4,unit:'PCS'},
    {description:'Unknown count',quantity:null,unit:'SAK'},
  ]})]);
});
async function pdf(pageNumbers) {
  return await new Promise((resolve,reject)=>{
    const doc = new PDFDocument({autoFirstPage:false});const chunks=[];
    doc.on('data',b=>chunks.push(b)).on('end',()=>resolve(Buffer.concat(chunks))).on('error',reject);
    for(const numbers of pageNumbers){
      doc.addPage();doc.text('BILL OF LADING');
      for(const number of numbers)doc.text(`B/L: ${number}`);
      doc.text('Shipper: Sender from original PDF').text('Consignee: Recipient from original PDF').text('ABCD1234567 / SEAL001 40 HC');
    }
    doc.end();
  });
}

test('packing editor route marks only pre-write input validation as safe to correct and retry',async t=>{
  const f=await fixture(t),payload={version:8,source:{mode:'MANUAL'},draft:draft()};
  const before=structuredClone(f.state);
  let transactions=0;
  f.flags.beforeTransaction=()=>{transactions++;};
  for(const input of [{...payload,version:true},{...payload,source:{mode:'EXCEL'}},{...payload,draft:draft([group({items:[{quantity:-1}]})])}]){
    const invalid=await f.save(input);
    assert.equal(invalid.status,422);assert.equal(invalid.body.editorValidation,true);
  }
  assert.equal(transactions,0);
  f.flags.beforeTransaction=()=>{throw Object.assign(new Error('late validation'),{status:422});};
  const late=await f.save(payload);
  assert.equal(late.status,422);assert.equal(Object.hasOwn(late.body,'editorValidation'),false);
  assert.deepEqual(f.state,before);
});

test('editor API and final B/L publication recheck real original bytes while archive stays downloadable',async t=>{
  const f=await fixture(t),original=await excel(),{voyageConfig}=await import('../../frontend/src/pages/BL/voyagePackingPrint.mjs');
  const staged=await f.preview(upload(original,'Original.xlsx',importer.MIME,'EXCEL'));
  assert.equal(staged.status,200,JSON.stringify(staged.body));
  const edited=draft([group({recipient:'Edited buyer',containerNumber:'TEST1234567',seal:'E1',containerType:'40HC',items:[{description:'Edited item',quantity:2.5,unit:'BOX'}]})],'Edited sender');
  const written=await f.save({version:8,source:{mode:'EXCEL',sessionId:staged.body.source.sessionId},draft:edited});
  assert.equal(written.status,200,JSON.stringify(written.body));
  const read=await f.request('GET',''),editor=written.body.registerData.packingEditor;
  assert.deepEqual(read.body.registerData.packingEditor,editor);
  const file=f.state.bills.b.files[0],name=f.localPath(file.filename);
  assert.equal(file.id,editor.source.fileId);assert.equal(editor.source.hash,digest(original));
  const endpoint='/operations/voyage-packing';
  const body={selection:[{id:'b',version:read.body.version}],outputScope:'BILL'};
  const ready=await f.api('POST',endpoint+'/preview',body);
  assert.equal(ready.status,200,JSON.stringify(ready.body));assert.equal(ready.body.draft,false);
  const publish={...body,config:voyageConfig(ready.body),fingerprint:ready.body.fingerprint,confirmed:true};
  const before=structuredClone(f.state),entries=await fs.readdir(f.root);
  f.flags.beforeTransaction=()=>fs.appendFile(name,'changed after route preview, before transaction');
  const raced=await f.api('POST',endpoint,publish,{binary:true});
  f.flags.beforeTransaction=null;
  assert.equal(raced.status,409,JSON.stringify(Buffer.isBuffer(raced.body)?'binary':raced.body));
  assert.match(raced.body.message,/B\/L BL-00001.*berubah/);
  assert.deepEqual(f.state,before);assert.deepEqual(await fs.readdir(f.root),entries,'no orphan output workbook');
  await fs.writeFile(name,original);
  const published=await f.api('POST',endpoint,publish,{binary:true});
  assert.equal(published.status,200,JSON.stringify(Buffer.isBuffer(published.body)?'binary':published.body));
  const book=new ExcelJS.Workbook();await book.xlsx.load(published.body);
  assert.deepEqual(book.getWorksheet('Barang PL').getRow(2).values.slice(1,7),['BL-00001','TEST1234567','Edited item',2.5,'BOX','Edited buyer']);
  assert.deepEqual(await fs.readFile(name),original);
  const recap=f.state.bills.b.files.find(row=>row.category==='INTERNAL_PACKING_RECAP');
  assert.ok(recap);
  await fs.unlink(name);
  const blocked=await f.api('POST',endpoint+'/preview',{...body,selection:[{id:'b',version:f.state.bills.b.version}]});
  assert.equal(blocked.status,200);assert.equal(blocked.body.draft,true);assert.deepEqual(blocked.body.blockingBillIds,['b']);
  const denied=await f.api('POST',endpoint,{...body,selection:blocked.body.selection,config:voyageConfig(blocked.body),fingerprint:blocked.body.fingerprint,confirmed:true},{binary:true});
  assert.equal(denied.status,409);assert.equal(f.state.bills.b.files.filter(row=>row.category==='INTERNAL_PACKING_RECAP').length,1);
  f.state.bills.b.archivedAt=new Date();f.state.parent.archivedAt=new Date();
  const snapshot=await f.api('GET',`${endpoint}/b/${recap.id}`);
  assert.equal(snapshot.status,200);assert.equal(snapshot.body.fingerprint,ready.body.fingerprint);
  const download=await f.request('GET',`/files/${recap.id}`,null,{binary:true});
  assert.equal(download.status,200);assert.deepEqual(download.body,published.body);
});

test('staff can save a partial manual draft, with ordinary GET projection and no B/L changes',async t=>{
  const f=await fixture(t);const old=structuredClone(f.state.bills.b);
  const payload={version:8,source:{mode:'MANUAL'},draft:draft([group({recipient:'  Buyer  ',seal:' 000-02 ',items:[{description:' ',quantity:0,unit:null},{description:'One',quantity:1.25,unit:' kg '}]})],'  ')};
  assert.equal((await f.save(payload,{role:null})).status,401);
  assert.equal((await f.save(payload,{role:'CUSTOMER'})).status,403);
  for(const source of [{mode:'MANUAL',fileId:'foreign'},{mode:'EXCEL'},{mode:'PDF',fileId:'f',sessionId:'s'}])assert.equal((await f.save({...payload,source})).status,422);
  assert.equal((await f.save({...payload,version:true})).status,422);
  assert.equal((await f.save({...payload,draft:draft([group({items:[{quantity:'2 cartons'}]})])})).status,422);
  assert.equal((await f.save({...payload,draft:draft([group({items:[{quantity:-1}]})])})).status,422);
  for(const change of [s=>{s.parent=null;},s=>{s.parent.archivedAt=new Date();},s=>{s.parent.deletedAt=new Date();},s=>{s.jobStatus='CLOSED';},s=>{s.bills.b.archivedAt=new Date();},s=>{s.bills.b.registerData.trash={deletedAt:'now'};},s=>{s.bills.b.shipment.status='CANCELLED';}]){
    const initial=structuredClone(f.state);change(f.state);
    assert.equal((await f.save(payload)).status,409);
    Object.assign(f.state,initial);
  }
  const saved=await f.save(payload);assert.equal(saved.status,200,JSON.stringify(saved.body));
  const editor=saved.body.registerData.packingEditor;
  assert.match(editor.revision,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  assert.deepEqual(editor,{revision:editor.revision,source:{mode:'MANUAL'},...draft([group({recipient:'Buyer',seal:'000-02',items:[{description:null,quantity:0,unit:null},{description:'One',quantity:1.25,unit:'kg'}]})])});
  assert.equal(saved.body.version,9);
  for(const key of ['contentVersion','billNumber','containers','packages','shipperName','consigneeName','internalStatus','releaseStatus','files'])assert.deepEqual(f.state.bills.b[key],old[key],key);
  for(const key of Object.keys(old.registerData))assert.deepEqual(f.state.bills.b.registerData[key],old.registerData[key],key);
  const read=await f.request('GET','');assert.equal(read.status,200);assert.deepEqual(read.body.registerData.packingEditor,editor);
  assert.equal((await f.save(payload)).status,409);
});

test('saved Excel is independent and reuses only owned compatible originals with provenance',async t=>{
  const f=await fixture(t),bytes=await excel();
  const own=await f.attach(bytes,'Owned.xlsx','PACKING_LIST',importer.MIME);
  const untrusted=await f.attach(bytes,'Generic.xlsx','SUPPORTING',importer.MIME);
  const foreign=await f.attach(bytes,'Foreign.xlsx','PACKING_LIST',importer.MIME,'other');
  const shared={...foreign,id:randomUUID(),billId:'b'};f.state.bills.b.files.push(shared);
  for(const sourceFileId of [foreign.id,untrusted.id,shared.id])assert.equal((await f.preview({mode:'EXCEL',version:8,sourceFileId})).status,404);
  assert.equal((await f.preview({mode:'PDF',version:8,sourceFileId:own.id})).status,404);
  assert.equal((await f.preview({mode:'EXCEL',version:7,sourceFileId:own.id})).status,409);
  const before=structuredClone(f.state),r=await f.preview({mode:'EXCEL',version:8,sourceFileId:own.id});
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.deepEqual(f.state,before);
  assert.deepEqual(r.body.source,{mode:'EXCEL',fileId:own.id,name:'Owned.xlsx',previewHash:digest(bytes),previewVersion:8});
  assert.equal(r.body.id,'b');assert.equal(r.body.version,8);
  assert.equal(r.body.draft.sender,'Excel sender');
  assert.deepEqual(r.body.draft.groups,[group({containerNumber:'EXCL7654321',recipient:'Excel recipient',seal:'0009',items:[{description:'Cargo A',quantity:2,unit:'KOLI'},{description:'Uncounted cargo',quantity:null,unit:null}]})]);
  assert.ok(r.body.issues.length>0);
  const replacement=Buffer.concat([bytes,Buffer.from('changed after preview')]);
  await fs.writeFile(f.localPath(own.filename),replacement);
  const rejected=await f.save({version:8,source:r.body.source,draft:r.body.draft});
  assert.equal(rejected.status,409);assert.equal(rejected.body.editorSourceRetry,true);
  assert.deepEqual(f.state,before);
  await fs.writeFile(f.localPath(own.filename),bytes);
  const {previewHash,previewVersion,...unread}=r.body.source;
  assert.equal((await f.save({version:8,source:unread,draft:r.body.draft})).status,422);
  const rSave=await f.save({version:8,source:r.body.source,draft:r.body.draft});
  assert.equal(rSave.status,200,JSON.stringify(rSave.body));
  assert.deepEqual(rSave.body.registerData.packingEditor.source,{mode:'EXCEL',fileId:own.id,name:'Owned.xlsx',hash:digest(bytes)});
  assert.deepEqual(await fs.readFile(f.localPath(own.filename)),bytes);
  const verify = require('../src/services/packingEditor').verifySavedSource;
  await verify(f.state.bills.b);
  await assert.rejects(()=>verify({...f.state.bills.b,files:[]}),{status:409});
  await fs.writeFile(f.localPath(own.filename),Buffer.concat([bytes,Buffer.from('changed')]));
  await assert.rejects(()=>verify(f.state.bills.b),{status:409});
  assert.equal((await f.save({version:9,source:rSave.body.registerData.packingEditor.source,draft:r.body.draft})).status,409);
});

test('multipart stages original bytes; owned session claims exactly once and SUPPORTING stays reusable',async t=>{
  const f=await fixture(t),bytes=await excel();
  const r=await f.preview(upload(bytes,'Source.xlsx',importer.MIME,'EXCEL'));
  assert.equal(r.status,200,JSON.stringify(r.body));
  const {source}=r.body;assert.deepEqual(Object.keys(source).sort(),['mode','name','sessionId']);
  const session=f.state.sessions[source.sessionId];assert.ok(session);assert.equal(session.hash,digest(bytes));
  assert.equal(f.state.bills.b.version,8);assert.equal(f.state.bills.b.files.length,0);assert.equal(f.state.audit.length,0);
  assert.deepEqual(await fs.readFile(f.localPath(session.filename)),bytes);
  const payload={version:8,source,draft:r.body.draft};
  const foreign=await f.save(payload,{user:'another'});assert.equal(foreign.status,404);
  delete f.state.sessions[source.sessionId]; // Equivalent to the expired-session cleanup commit.
  const afterCleanup=structuredClone(f.state),missing=await f.save(payload);
  assert.equal(missing.status,404);assert.equal(missing.body.editorSourceRetry,true);
  assert.deepEqual(missing.body,foreign.body,'Do not reveal whether another user owns the session');
  assert.deepEqual(f.state,afterCleanup,'A removed staging session cannot mutate the B/L');
  f.state.sessions[source.sessionId]=session;
  assert.equal((await f.save(payload,{id:'other'})).status,409);
  assert.equal((await f.save({...payload,source:{...source,mode:'PDF'}})).status,409);
  await assert.rejects(()=>imports.save(prisma,staff,'b',{version:8,importSessionId:source.sessionId,importConfirmed:true,importCategory:'FINAL'}),{status:409});
  await assert.rejects(()=>imports.cancel(prisma,staff,source.sessionId),{status:409});
  f.state.sessions[source.sessionId].expiresAt=new Date(0);
  const expired=await f.save(payload);assert.equal(expired.status,410);assert.equal(expired.body.editorSourceRetry,true);
  f.state.sessions[source.sessionId].expiresAt=new Date(Date.now()+60000);
  f.flags.forceConflict=true;
  assert.equal((await f.save(payload)).status,409);
  f.flags.forceConflict=false;f.flags.failAudit=true;
  assert.equal((await f.save(payload)).status,500);
  assert.equal(f.state.bills.b.files.length,0);assert.equal(f.state.bills.b.version,8);assert.equal(f.state.revisions.length,0);assert.ok(f.state.sessions[source.sessionId]);
  assert.deepEqual(await fs.readFile(f.localPath(session.filename)),bytes);
  f.flags.failAudit=false;
  const saved=await f.save(payload);assert.equal(saved.status,200,JSON.stringify(saved.body));
  const first=saved.body.registerData.packingEditor;
  assert.equal(first.source.hash,digest(bytes));assert.equal(f.state.sessions[source.sessionId],undefined);
  const file=f.state.bills.b.files[0];assert.equal(file.category,'SUPPORTING');assert.equal(file.id,first.source.fileId);assert.equal(file.filename,session.filename);
  assert.equal((await f.save({...payload,version:9})).status,404);
  const edited=await f.save({version:9,source:first.source,draft:draft([], 'Edited')});
  assert.equal(edited.status,200,JSON.stringify(edited.body));assert.notEqual(edited.body.registerData.packingEditor.revision,first.revision);assert.equal(f.state.bills.b.files.length,1);
  assert.ok(f.state.revisions.some(v=>v.snapshot.packingEditor?.revision===first.revision&&JSON.stringify(v.snapshot).includes(file.filename)));
  const manual=await f.save({version:10,source:{mode:'MANUAL'},draft:draft()});assert.equal(manual.status,200);
  assert.equal((await f.save({version:11,source:first.source,draft:draft()})).status,200);
  assert.equal(f.state.bills.b.files.length,1);assert.deepEqual(await fs.readFile(f.localPath(file.filename)),bytes);
});

test('legacy detach protects active and historical editor originals before any writes',async t=>{
  const f=await fixture(t),bytes=await excel();
  const file=await f.attach(bytes,'Legacy.xlsx','PACKING_LIST',importer.MIME);
  const source=(await f.preview({mode:'EXCEL',version:8,sourceFileId:file.id})).body.source;
  assert.equal((await f.save({version:8,source,draft:draft()})).status,200);
  const tryDetach=async version=>{
    const response=await f.request('DELETE',`/files/${file.id}`,{version,reason:'Fixture only'});
    assert.equal(response.status,409,JSON.stringify(response.body));
    assert.match(response.body.message,/Packing List/);
    assert.deepEqual(await fs.readFile(f.localPath(file.filename)),bytes);
    assert.equal(f.state.bills.b.version,version);
  };
  await tryDetach(9);
  assert.equal((await f.save({version:9,source:{mode:'MANUAL'},draft:draft()})).status,200);
  await tryDetach(10);
  // Simulate a queued task and loss of the relation. The real worker must
  // still retain the immutable original from the editor revision filename.
  const scoped = require('../src/services/jpt');
  const one = {findMany:async()=>[],count:async()=>0};
  f.state.bills.b.files = [];
  let cleared = false;
  const purgeTx = {
    seaBillFile:one, jobDocument:one, bLImportSession:one, journeyFile:one, masterDocument:one,
    shippingJourney:one, jobCharge:one, directorApproval:one, activityLog:one,
    seaBill:{...one,findMany:async()=>[{registerData:f.state.bills.b.registerData}]},
    seaBillRevision:{...one,findMany:async()=>f.state.revisions.map(({snapshot})=>({snapshot}))},
    documentFilePurge:{findUnique:async()=>({filename:file.filename}),deleteMany:async()=>{cleared=true;}},
  };
  t.mock.method(scoped,'transaction',async fn=>fn(purgeTx));
  const purge = require('../src/services/documentFilePurge').purge;
  const deleted = t.mock.method(fs,'unlink',async()=>assert.fail('retained file must not be unlinked'));
  assert.deepEqual(await purge(file.filename),{cleanupPending:false,sharedFileRetained:true});
  assert.equal(cleared,true);
  assert.equal(deleted.mock.callCount(),0);
  assert.deepEqual(await fs.readFile(f.localPath(file.filename)),bytes);
});

test('new or saved PDF reads actual source, rejects explicit mismatch and multiple B/Ls, and never assigns an aggregate count to containers',async t=>{
  const f=await fixture(t);const bytes=await pdf([['BL-00001']]);
  const own=await f.attach(bytes,'Owned.pdf','LEGACY','application/pdf');
  const r=await f.preview({sourceFileId:own.id,mode:'PDF',version:8});
  assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(r.body.draft.sender,'Sender from original PDF');
  assert.deepEqual(r.body.draft.groups,[group({recipient:'Recipient from original PDF',containerNumber:'ABCD1234567',seal:'SEAL001'})]);
  const saved=await f.save({version:8,source:r.body.source,draft:r.body.draft});assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal(saved.body.billNumber,'BL-00001');assert.equal(f.state.bills.b.files.length,1);
  const mismatch=await pdf([['BL-00002']]);
  const wrong=await f.attach(mismatch,'Wrong.pdf','FINAL','application/pdf');
  assert.equal((await f.preview({version:9,mode:'PDF',sourceFileId:wrong.id})).status,409);
  for(const nums of [[['BL-00002']],[['BL-00001','BL-00002']],[['BL-00001'],['BL-00002']]]){
    const r=await f.preview(upload(await pdf(nums),'Rejected.pdf','application/pdf','PDF',9));
    assert.equal(r.status,409,JSON.stringify(r.body));
  }
  assert.equal(Object.keys(f.state.sessions).length,0);
  assert.equal((await fs.readdir(f.root)).length,2,'only existing approved fixture files remain');
  await fs.writeFile(f.localPath(own.filename),Buffer.from('invalid'));
  assert.equal((await f.save({version:9,source:saved.body.registerData.packingEditor.source,draft:r.body.draft})).status,409);
});

test('the legacy mutable PDF slot is not accepted in place of a stable B/L attachment',async t=>{
  const f=await fixture(t),bytes=await pdf([['BL-00001']]);
  const legacy=await f.attach(bytes,'Legacy only.pdf','LEGACY','application/pdf');
  Object.assign(f.state.bills.b,{files:[],document:legacy});
  assert.equal((await f.preview({version:8,mode:'PDF',sourceFileId:legacy.id})).status,404);
  assert.equal((await f.save({version:8,source:{mode:'PDF',fileId:legacy.id},draft:draft()})).status,404);
  assert.equal(f.state.bills.b.version,8);
  assert.deepEqual(await fs.readFile(f.localPath(legacy.filename)),bytes);
});

test('aggregate PDF cargo stays as an unallocated group; conflicting or unknown counts/units are never filled',()=>{
  const {pdfDraft}=require('../src/services/packingEditor');
  const result=pdfDraft({shipperName:'S',consigneeName:'R',packages:88,containers:[{number:'ABCD1234567',seal:'001',containerType:'40HC',goodsDescription:'Direct cargo'},{number:'EFGH7654321',containerType:'40HC'}],cargoGroups:[{containerType:'40HC',containerCount:2,description:'Shared cargo',sourceWeight:'600',sourceWeightUnit:'KG',containerNumbers:['ABCD1234567','EFGH7654321'],mappingStatus:'SUGGESTED'}]},[]);
  assert.deepEqual(result.draft,draft([
    group({recipient:'R',containerNumber:'ABCD1234567',seal:'001',containerType:'40HC',items:[{description:'Direct cargo',quantity:null,unit:null}]}),
    group({recipient:'R',containerNumber:'EFGH7654321',containerType:'40HC'}),
    group({recipient:'R',containerType:'40HC',items:[{description:'Shared cargo',quantity:null,unit:null}]}),
  ],'S'));
  assert.ok(result.issues.length);
});

test('preview rejects mixed modes and cleans invalid, stale, or uncommitted uploads',async t=>{
  const f=await fixture(t),bytes=await excel();
  assert.equal((await f.preview(upload(bytes,'Mix.xlsx',importer.MIME,'EXCEL',8,'existing'))).status,422);
  assert.equal((await f.preview(upload(bytes,'Wrong.pdf','application/pdf','PDF'))).status,415);
  assert.equal((await f.preview(upload(bytes,'Stale.xlsx',importer.MIME,'EXCEL',7))).status,409);
  const original=prisma.$transaction;
  t.mock.method(prisma,'$transaction',async()=>{throw new Error('transaction failed');});
  assert.equal((await f.preview(upload(bytes,'Fail.xlsx',importer.MIME,'EXCEL'))).status,500);
  assert.deepEqual(await fs.readdir(f.root),[]);
  assert.deepEqual(f.state.sessions,{});
  assert.equal(f.state.bills.b.version,8);
  t.mock.method(prisma,'$transaction',async (...args)=>{await original(...args);throw new Error('acknowledgement failed');});
  assert.equal((await f.preview(upload(bytes,'Retained.xlsx',importer.MIME,'EXCEL'))).status,500);
  const retained=Object.values(f.state.sessions)[0];assert.ok(retained);assert.deepEqual(await fs.readFile(f.localPath(retained.filename)),bytes);
});

test('standalone staging preserves upload bytes when commit visibility is pending',async t=>{
  const f=await fixture(t),bytes=await excel();
  const existing=await f.attach(bytes,'Existing.xlsx','PACKING_LIST',importer.MIME);
  f.flags.loseStageAck=true;
  const response=await f.preview(upload(bytes,'Pending.xlsx',importer.MIME,'EXCEL'));
  assert.equal(response.status,500);
  assert.deepEqual(f.state.sessions,{},'the transaction is not yet visible');
  assert.equal(typeof f.flags.publishStage,'function','the interactive callback returned successfully');
  f.flags.publishStage();
  f.flags.loseStageAck=false;
  const [stage]=Object.values(f.state.sessions);
  assert.deepEqual((await fs.readdir(f.root)).sort(),[existing.filename,stage.filename].sort());
  assert.deepEqual(await fs.readFile(f.localPath(stage.filename)),bytes);
  assert.equal(f.flags.stageOwnershipReads,0);
  assert.equal((await f.save({version:8,source:{mode:'EXCEL',sessionId:stage.id},draft:draft()})).status,200);
});

test('standalone staging cleans only its candidate when the interactive callback rejects',async t=>{
  const f=await fixture(t),bytes=await excel();
  const existing=await f.preview(upload(bytes,'Existing.xlsx',importer.MIME,'EXCEL'));
  assert.equal(existing.status,200);
  const before=structuredClone(f.state), names=await fs.readdir(f.root);

  // A cleanup decision cannot depend on a second database read succeeding.
  f.flags.failStageOwnershipRead=true;
  f.flags.beforeTransaction=()=>{f.state.bills.b.version++;};
  const stale=await f.preview(upload(bytes,'Stale at commit.xlsx',importer.MIME,'EXCEL'));
  assert.equal(stale.status,409);
  assert.deepEqual(await fs.readdir(f.root),names);
  assert.deepEqual(f.state,{...before,bills:{...before.bills,b:{...before.bills.b,version:9}}});

  f.flags.beforeTransaction=null;
  f.flags.failStageInsert=true;
  const rejected=await f.preview(upload(bytes,'Rejected insert.xlsx',importer.MIME,'EXCEL',9));
  assert.equal(rejected.status,500);
  assert.deepEqual(await fs.readdir(f.root),names);
  assert.deepEqual(f.state.sessions,before.sessions);
  assert.deepEqual(await fs.readFile(f.localPath(names[0])),bytes);
  assert.equal(f.flags.stageOwnershipReads,0);
});
