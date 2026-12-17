const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),Module=require('node:module'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../src/services/blImportSplit.js');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function isolated(file,boundaries){const filename=path.resolve(__dirname,'../src',file),loaded=new Module(filename,module);loaded.filename=filename;loaded.paths=Module._nodeModulePaths(path.dirname(filename));loaded.require=name=>{assert(name in boundaries,`Unapproved dependency: ${name}`);return boundaries[name];};loaded._compile(require('node:fs').readFileSync(filename,'utf8'),filename);return loaded.exports;}
const fail=(condition,message,status=400)=>{if(!condition)throw Object.assign(Error(message),{status});};
async function fixture(t){
 const directory=await fs.mkdtemp(path.join(process.env.TMPDIR,'bl-split-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const PDFDocument=require('pdfkit'),doc=new PDFDocument({autoFirstPage:false}),chunks=[];
 doc.on('data',chunk=>chunks.push(chunk));const ready=new Promise(resolve=>doc.on('end',resolve));
 for(let n=1;n<=4;n++)doc.addPage().text(`SYNTHETIC BL PAGE ${n}`);doc.end();await ready;
 const bytes=Buffer.concat(chunks);await fs.writeFile(path.join(directory,'source.pdf'),bytes);
 const user={id:'admin',role:'ADMIN'},source={id:'source',filename:'source.pdf',originalName:'Synthetic.pdf',mimeType:'application/pdf',size:bytes.length,hash:hash(bytes),createdById:user.id,expiresAt:new Date(Date.now()+60000),extracted:{batch:true,parser:'PARENT_ONLY',fields:{billNumber:'DO NOT COPY'},warnings:['PARENT ONLY']}};
 const rows=new Map([[source.id,source]]),writes=[];
 const blocked=new Proxy({},{get:()=>()=>{throw Error('Unapproved database model');}});
 const db=new Proxy({bLImportSession:{findUnique:async({where})=>rows.get(where.id)||null,findMany:async({where})=>[...rows.values()].filter(row=>where.filename?.in?.includes(row.filename)),create:async({data})=>{writes.push(['create',data.id]);rows.set(data.id,structuredClone(data));return rows.get(data.id);},update:async({where,data})=>{writes.push(['update',where.id]);Object.assign(rows.get(where.id),structuredClone(data));return rows.get(where.id);}},$transaction:async work=>{const before=structuredClone([...rows]);try{return await work(db);}catch(error){rows.clear();for(const [id,row]of before)rows.set(id,row);throw error;}}},{get:(target,name)=>name in target?target[name]:blocked});
 const fail=(condition,message,status=400)=>{if(!condition)throw Object.assign(Error(message),{status});};
 const get=async(tx,actor,id)=>{const row=await tx.bLImportSession.findUnique({where:{id}});fail(row&&row.createdById===actor.id,'missing',404);fail(row.expiresAt>new Date(),'expired',410);return row;};
 const boundaries={'node:fs/promises':fs,'node:path':path,'node:crypto':require('node:crypto'),'./jpt':{fail,OPERATORS:['ADMIN'],transaction:work=>db.$transaction(work)},'./blImports':{get},'./jobFiles':{filePath:name=>{assert.equal(path.basename(name),name);return path.join(directory,name);}},'./documentBatch':{present:async(tx,actor,id)=>{const row=await get(tx,actor,id);return {id:row.id,originalName:row.originalName,mimeType:row.mimeType,expiresAt:row.expiresAt,...row.extracted,targets:[]};}}};
 const module={exports:{}};
 try{const code=await fs.readFile(root,'utf8');const loaded=new Module(root,module);loaded.filename=root;loaded.paths=Module._nodeModulePaths(path.dirname(root));loaded.require=name=>{assert(name in boundaries,`Unapproved dependency: ${name}`);return boundaries[name];};loaded._compile(code,root);module.exports=loaded.exports;}catch(error){if(error.code!=='ENOENT')throw error;}
 return {service:module.exports,db,rows,source,user,directory,bytes,writes};
}
async function pages(bytes){const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:0});try{const pdf=await task.promise,result=[];for(let n=1;n<=pdf.numPages;n++)result.push((await(await pdf.getPage(n)).getTextContent()).items.map(item=>item.str).join(' '));return result;}finally{await task.destroy();}}

test('explicit ranges create independent readable manual sessions without modifying original bytes',async t=>{
 const f=await fixture(t);assert.equal(typeof f.service.split,'function','explicit PDF split service is missing');
 const before=structuredClone(f.source),result=await f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:2},{start:3,end:4}]});
 assert.equal(result.sourceSessionId,'source');assert.equal(result.sourcePageCount,4);assert.equal(result.documents.length,2);
 assert.equal(hash(await fs.readFile(path.join(f.directory,'source.pdf'))),hash(f.bytes));
 assert.equal(f.source.hash,before.hash);assert.deepEqual(f.source.extracted.fields,before.extracted.fields);
 for(let n=0;n<2;n++){
  const child=result.documents[n],row=f.rows.get(child.id);assert.notEqual(row.filename,'source.pdf');
  assert.deepEqual(await pages(await fs.readFile(path.join(f.directory,row.filename))),[`SYNTHETIC BL PAGE ${n*2+1}`,`SYNTHETIC BL PAGE ${n*2+2}`]);
  assert.equal(row.hash,hash(await fs.readFile(path.join(f.directory,row.filename))));assert.equal(child.parser,'MANUAL_ONLY');assert.equal(child.documentType,'UNKNOWN');assert.equal(JSON.stringify(child.fields),'{}');assert.equal(child.referenceBillNumbers.length,0);
  assert.equal(child.splitSource.sessionId,'source');assert.equal(child.splitSource.filename,'source.pdf');assert.equal(child.splitSource.hash,f.source.hash);assert.equal(child.splitSource.startPage,n*2+1);assert.equal(child.splitSource.endPage,n*2+2);assert.equal(row.createdById,f.user.id);assert.equal(+row.expiresAt,+f.source.expiresAt);
 }
 assert.equal(f.source.extracted.split.children.length,2);
});

test('split propagates server-owned manual editor provenance only from a marked parent',async t=>{
 for(const marked of [false,true]){
  const f=await fixture(t);
  if(marked)f.source.extracted.manualEditor=true;
  const result=await f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:2},{start:3,end:4}],manualEditor:true});
  for(const document of result.documents)assert.equal(f.rows.get(document.id).extracted.manualEditor,marked?true:undefined);
  assert.equal(f.source.extracted.manualEditor,marked?true:undefined);
 }
});

test('rejects invalid groups, inaccessible and changed sources without creating files or rows',async t=>{
 const f=await fixture(t);
 for(const ranges of [undefined,[],[{start:1,end:4}],[{start:'1',end:2},{start:3,end:4}],[{start:0,end:2},{start:3,end:4}],[{start:2,end:1},{start:3,end:4}],[{start:1,end:2},{start:2,end:4}],[{start:1,end:2},{start:3,end:5}]])await assert.rejects(f.service.split(f.db,f.user,'source',{ranges}),e=>e.status===400);
 const body={ranges:[{start:1,end:2},{start:3,end:4}]};
 await assert.rejects(f.service.split(f.db,{...f.user,id:'other'},'source',body),e=>e.status===404);
 await assert.rejects(f.service.split(f.db,{...f.user,role:'CUSTOMER'},'source',body),e=>e.status===403);
 f.source.expiresAt=new Date(0);await assert.rejects(f.service.split(f.db,f.user,'source',body),e=>e.status===410);f.source.expiresAt=new Date(Date.now()+60000);
 f.source.mimeType='image/png';await assert.rejects(f.service.split(f.db,f.user,'source',body),e=>e.status===415);f.source.mimeType='application/pdf';
 f.source.extracted.saved={};await assert.rejects(f.service.split(f.db,f.user,'source',body),e=>e.status===409);delete f.source.extracted.saved;
 await fs.appendFile(path.join(f.directory,'source.pdf'),'changed');await assert.rejects(f.service.split(f.db,f.user,'source',body),e=>e.status===409);
 assert.equal(f.writes.length,0);assert.deepEqual(await fs.readdir(f.directory),['source.pdf']);
});

test('identical retry reuses child sessions, changed ranges conflict and omitted pages remain only in original',async t=>{
 const f=await fixture(t),body={ranges:[{start:4,end:4},{start:1,end:1}]};
 const first=await f.service.split(f.db,f.user,'source',body),again=await f.service.split(f.db,f.user,'source',body);
 assert.deepEqual(again.documents.map(d=>d.id),first.documents.map(d=>d.id));assert.equal(f.rows.size,3);
 for(const [index,page]of [4,1].entries()){const child=f.rows.get(first.documents[index].id);assert.deepEqual(await pages(await fs.readFile(path.join(f.directory,child.filename))),[`SYNTHETIC BL PAGE ${page}`]);}
 await assert.rejects(f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:2},{start:3,end:4}]}),e=>e.status===409);
});

test('transaction failure rolls back staged rows and removes only owned child files',async t=>{
 const f=await fixture(t),create=f.db.bLImportSession.create;let count=0;f.db.bLImportSession.create=async query=>{if(++count===2)throw Error('synthetic transaction rejection');return create(query);};
 await assert.rejects(f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:2},{start:3,end:4}]}),/synthetic transaction rejection/);
 assert.equal(f.rows.size,1);assert.deepEqual(await fs.readdir(f.directory),['source.pdf']);assert.equal(hash(await fs.readFile(path.join(f.directory,'source.pdf'))),hash(f.bytes));
});

test('malformed PDF is rejected without staged writes',async t=>{
 const f=await fixture(t),bytes=Buffer.from('%PDF-not-a-valid-pdf');await fs.writeFile(path.join(f.directory,'source.pdf'),bytes);f.source.hash=hash(bytes);f.source.size=bytes.length;
 await assert.rejects(f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:1},{start:2,end:2}]}),e=>e.status===422);assert.equal(f.writes.length,0);
});

test('split child commit retains original provenance in durable metadata and source cannot commit as a single BL',async t=>{
 const f=await fixture(t),result=await f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:2},{start:3,end:4}]}),child=f.rows.get(result.documents[0].id);
 const bill={id:'bill',jobId:'job',version:1,files:[],registerData:{}},audits=[];
 const tx={bLImportSession:f.db.bLImportSession,seaBill:{findMany:async()=>[],update:async({data})=>Object.assign(bill,data)}};
 const jpt={fail,text:v=>v,integer:v=>v,choice:v=>v,STAFF:['ADMIN'],audit:async(...args)=>audits.push(args)};
 const service=isolated('services/documentBatch.js',{'node:fs/promises':fs,'node:crypto':require('node:crypto'),'./jpt':jpt,'./jobFiles':{},'./blImports':{get:async(tx,user,id)=>f.rows.get(id)},'./blRegister':{create:async()=>bill,get:async()=>bill},'./seaBills':{attach:async(tx,user,job,id,body,file)=>bill.files.push({id:'file',filename:file.filename,category:body.category})},'./registerLifecycle':{notTrashed:{}}});
 await service.commit(tx,f.user,{sessionId:child.id,confirmed:true,documentType:'BILL_OF_LADING',action:'CREATE',fields:{billNumber:'MANUAL-1'}});
 assert.deepEqual(bill.registerData.documentImports[0].splitSource,child.extracted.splitSource);
 assert.deepEqual(bill.registerData.blSourceData.splitSource,child.extracted.splitSource);
 assert.equal(audits[0][5].splitSource.filename,'source.pdf');
 await assert.rejects(service.commit(tx,f.user,{sessionId:'source',confirmed:true,documentType:'BILL_OF_LADING',action:'CREATE',fields:{billNumber:'WRONG'}}),e=>e.status===409);
});

test('split endpoint is authenticated, operator-gated and returns the agreed batch contract',async()=>{
 const router=require('express').Router(),calls=[],actor={id:'admin',role:'ADMIN'},db={safe:true};
 const definite=Object.assign(Error('Synthetic protected PDF'),{status:422});let failure;
 isolated('routes/blImports.js',{'express':{Router:()=>router},'../prisma':db,'../middleware/auth':{authenticate:(req,res,next)=>next(),authorize:(...roles)=>(req,res,next)=>{calls.push(roles);next();}},'../services/jpt':{STAFF:['ADMIN'],OPERATORS:['ADMIN'],route:fn=>fn,transaction:()=>{throw Error('Route must not put PDF work in a database transaction');}},'../services/jobFiles':{},'../services/blImports':{},'../middleware/rateLimiter':{batchUploadLimiter:(req,res,next)=>next(),uploadLimiter:(req,res,next)=>next()},'../services/blImportSplit':{splitRejection:error=>error===definite?{splitRejected:true,message:error.message}:null,split:async(...args)=>{assert.deepEqual(args,[db,actor,'source',{ranges:[{start:1,end:1},{start:2,end:2}]}]);if(failure)throw failure;return {documents:[],sourceSessionId:'source',sourcePageCount:2};}}});
 const layer=router.stack.find(layer=>layer.route?.path==='/batch/:id/split');assert(layer,'explicit split HTTP route is missing');assert.equal(layer.route.methods.post,true);
 const req={user:actor,params:{id:'source'},body:{ranges:[{start:1,end:1},{start:2,end:2}]}},res={setHeader(name,value){assert.equal(name,'Cache-Control');this.cache=value;},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
 const stack=layer.route.stack;await stack[0].handle(req,res,()=>{});await stack.at(-1).handle(req,res);assert.equal(res.code,201);assert.equal(res.cache,'private, no-store');assert.equal(res.data.sourceSessionId,'source');assert.deepEqual(calls,[['ADMIN']]);
 failure=definite;await stack.at(-1).handle(req,res);assert.equal(res.code,422);assert.deepEqual(res.data,{splitRejected:true,message:definite.message});
 failure=Object.assign(Error('Uncertain status 422'),{status:422});res.data=null;await assert.rejects(stack.at(-1).handle(req,res),error=>error===failure);assert.equal(res.data,null);
});

test('fixed owning journey fills only missing shared fields and preserves source identifiers and conflicts',async()=>{
 for(const provided of [{},{vesselName:'',voyageNumber:null,portOfDischarge:'   '},{vesselName:'OTHER VESSEL',voyageNumber:'OTHER VOYAGE',portOfDischarge:'OTHER PORT',vesselId:'source-vessel',voyageId:'source-voyage'}]){
  let actual;const parent={id:'journey',vesselName:'FIXED SHIP',voyageNumber:'007/A',destination:'FIXED PORT',vesselId:'parent-vessel',voyageId:'parent-voyage'},session={extracted:{batch:true,fields:{}},mimeType:'application/pdf'},tx={};
  const service=isolated('services/documentBatch.js',{'node:fs/promises':fs,'node:crypto':require('node:crypto'),'./jpt':{fail,text:v=>v,integer:v=>v,choice:v=>v,STAFF:['ADMIN']},'./jobFiles':{},'./blImports':{get:async()=>session},'./blRegister':{create:async(tx,user,fields)=>{actual=fields;throw Error('captured create guard boundary');}},'./seaBills':{},'./registerLifecycle':{notTrashed:{}},'./journeys':{get:async(tx,id)=>{assert.equal(id,'journey');return parent;},mutable:value=>assert.equal(value,parent)}});
  tx.seaBill={findMany:async()=>[]};await assert.rejects(service.commit(tx,{id:'admin',role:'ADMIN'},{sessionId:'s',journeyId:'journey',confirmed:true,documentType:'BILL_OF_LADING',action:'CREATE',fields:{billNumber:'MANUAL',...provided}}),/captured create guard boundary/);
  for(const [key,value]of [['vesselName',parent.vesselName],['voyageNumber',parent.voyageNumber],['portOfDischarge',parent.destination]])assert.equal(actual[key],provided[key]?.trim()?provided[key]:value);
  assert.equal(actual.vesselId,provided.vesselId);assert.equal(actual.voyageId,provided.voyageId);assert.equal(actual.journeyId,'journey');
 }
});

test('legacy single-import save rejects split parents and retains child provenance',async()=>{
 const splitSource={filename:'original.pdf',hash:'original-hash',sessionId:'parent',startPage:1,endPage:2,pageCount:4},session={id:'child',filename:'child.pdf',createdById:'admin',expiresAt:new Date(Date.now()+60000),hash:'child-hash',extracted:{parser:'MANUAL_ONLY',fields:{},splitSource}},bill={id:'bill',jobId:'job',version:1,registerData:{}};
 const tx={bLImportSession:{findUnique:async()=>session,delete:async()=>{}},seaBill:{update:async({data})=>Object.assign(bill,data)}};
 const service=isolated('services/blImports.js',{'node:fs/promises':fs,'node:crypto':require('node:crypto'),'./jpt':{fail,text:v=>v,audit:async()=>{}},'./jobFiles':{},'./blRegister':{create:async()=>bill,get:async()=>bill,present:v=>v},'./seaBills':{attach:async()=>{}}});
 await service.save(tx,{id:'admin'},null,{importSessionId:'child',importConfirmed:true,importCategory:'FINAL'});assert.deepEqual(bill.registerData.blImport.splitSource,splitSource);
 session.extracted.split={children:[]};await assert.rejects(service.save(tx,{id:'admin'},null,{importSessionId:'parent',importConfirmed:true,importCategory:'FINAL'}),e=>e.status===409);
});

test('existing file purge retains immutable original from committed historical split provenance',async()=>{
 let unlinked=false;const provenance={filename:'original.pdf',hash:'hash',startPage:1,endPage:2};
 const tx={documentFilePurge:{findUnique:async()=>({filename:'original.pdf'}),deleteMany:async()=>{}},seaBillFile:{count:async()=>0},jobDocument:{count:async()=>0},bLImportSession:{count:async()=>0,findMany:async()=>[]},journeyFile:{count:async()=>0},masterDocument:{count:async()=>0}};
 for(const model of ['shippingJourney','seaBill','seaBillRevision','jobCharge','directorApproval','activityLog'])tx[model]={findMany:async()=>model==='seaBill'?[{registerData:{documentImports:[{splitSource:provenance}]}}]:[]};
 const service=isolated('services/documentFilePurge.js',{'node:fs/promises':{unlink:async()=>{unlinked=true;}},'../prisma':new Proxy({},{get:()=>{throw Error('Shared DB forbidden');}}),'./jpt':{transaction:work=>work(tx)},'./jobFiles':{filePath:name=>name}});
 assert.deepEqual(await service.purge('original.pdf'),{cleanupPending:false,sharedFileRetained:true});assert.equal(unlinked,false);
});

test('post-commit response failure retains staged child bytes and retry recovers the same sessions',async t=>{
 const f=await fixture(t),find=f.db.bLImportSession.findUnique;let failed=false;
 f.db.bLImportSession.findUnique=async query=>{if(query.where.id!=='source'&&!failed){failed=true;throw Error('synthetic response read failure');}return find(query);};
 const body={ranges:[{start:1,end:2},{start:3,end:4}]};await assert.rejects(f.service.split(f.db,f.user,'source',body),error=>/synthetic response read failure/.test(error.message)&&!f.service.splitRejection?.(error));
 assert.equal(f.rows.size,3);assert.equal((await fs.readdir(f.directory)).length,3);
 const retry=await f.service.split(f.db,f.user,'source',body);assert.equal(retry.documents.length,2);
});

test('deduplicated child attachment still records durable original provenance',async()=>{
 const splitSource={filename:'original.pdf',hash:'original-hash',startPage:1,endPage:2},session={id:'child',filename:'child.pdf',mimeType:'application/pdf',hash:'same-hash',extracted:{batch:true,splitSource,fields:{}}},bill={id:'bill',jobId:'job',version:1,files:[{id:'old-file'}],registerData:{documentImports:[{hash:'same-hash',category:'FINAL',fileId:'old-file'}]}},audits=[];
 const tx={bLImportSession:{update:async()=>{}},seaBill:{findMany:async()=>[{id:'bill',version:1,registerData:{},job:{status:'ACTIVE'}}]}};
 const service=isolated('services/documentBatch.js',{'node:fs/promises':fs,'node:crypto':require('node:crypto'),'./jpt':{fail,text:v=>v,integer:v=>v,choice:v=>v,STAFF:['ADMIN'],audit:async(...args)=>audits.push(args)},'./jobFiles':{},'./blImports':{get:async()=>session},'./blRegister':{get:async()=>bill},'./seaBills':{getBill:async()=>bill},'./registerLifecycle':{notTrashed:{}}});
 const result=await service.commit(tx,{id:'admin',role:'ADMIN'},{sessionId:'child',confirmed:true,documentType:'BILL_OF_LADING',action:'ATTACH',fields:{billNumber:'MANUAL'},targets:[{id:'bill',version:1}]});
 assert.deepEqual(result.fileIds,['old-file']);assert.equal(audits.length,1);assert.deepEqual(audits[0][5].splitSource,splitSource);
});

test('encrypted source is rejected without staged writes',async t=>{
 const f=await fixture(t),Doc=require('pdfkit'),doc=new Doc({userPassword:'synthetic-only'}),chunks=[];doc.on('data',c=>chunks.push(c));const ready=new Promise(resolve=>doc.on('end',resolve));doc.text('synthetic encrypted one');doc.addPage().text('synthetic encrypted two');doc.end();await ready;
 const bytes=Buffer.concat(chunks);await fs.writeFile(path.join(f.directory,'source.pdf'),bytes);f.source.hash=hash(bytes);f.source.size=bytes.length;
 await assert.rejects(f.service.split(f.db,f.user,'source',{ranges:[{start:1,end:1},{start:2,end:2}]}),error=>{
  assert.equal(error.status,422);
  assert.deepEqual(f.service.splitRejection?.(error),{splitRejected:true,message:'PDF tidak dapat dipisahkan; gunakan PDF valid tanpa kata sandi.'});return true;
 });
 assert.equal(f.writes.length,0);assert.deepEqual(await fs.readdir(f.directory),['source.pdf']);
});

test('batch DTO exposes actual page count',async t=>{
 const f=await fixture(t),batch=require('../src/services/documentBatch');
 f.source.extracted.pages=[{number:1},{number:2},{number:3},{number:4}];
 const dto=await batch.present({...f.db,seaBill:{findMany:async()=>[]}},f.user,'source');assert.equal(dto.pageCount,4);
});

