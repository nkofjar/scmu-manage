// Registered by manualEntryStagingCleanup.test.js; no manifest changes needed.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),Module=require('node:module');
const {randomUUID,createHash}=require('node:crypto');
function isolated(file,boundaries){
 const filename=path.resolve(__dirname,'../src',file),loaded=new Module(filename,module);
 loaded.filename=filename;loaded.paths=Module._nodeModulePaths(path.dirname(filename));
 loaded.require=name=>{assert(Object.hasOwn(boundaries,name),`Unapproved dependency: ${name}`);return boundaries[name];};
 loaded._compile(require('node:fs').readFileSync(filename,'utf8'),filename);return loaded.exports;
}
const fail=(condition,message,status=422)=>{if(!condition)throw Object.assign(Error(message),{status});};
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(process.env.SCMU_TEST_SCRATCH,'manual-pdf-upload-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const bytes=Buffer.from('%PDF-1.7\nSYNTHETIC ONLY\n'),file={filename:'synthetic.pdf',originalname:'Synthetic.pdf',mimetype:'application/pdf',size:bytes.length,path:path.join(dir,'synthetic.pdf')};
 await fs.writeFile(file.path,bytes);
 const user={id:'staff',role:'ADMIN'},rows=[],calls=[];
 const db={bLImportSession:{create:async({data})=>{const row={id:randomUUID(),...data};rows.push(row);return row;}},seaBill:{findMany:async()=>[]}};
 const service=isolated('services/documentBatch.js',{
  'node:fs/promises':fs,'node:crypto':require('node:crypto'),'./jpt':{fail,text:v=>v,STAFF:['ADMIN']},
  './jobFiles':{validateAttachment:async value=>{calls.push('validate');assert.equal(value,file);}},
  './blImports':{get:async(tx,actor,id)=>{assert.equal(tx,db);assert.equal(actor,user);return rows.find(row=>row.id===id);}},
  './blRegister':{},'./seaBills':{},'./registerLifecycle':{notTrashed:{}},
  './blReader':{read:async()=>{calls.push('read');return {pages:[]};}},
  './blParser':{parse:()=>({documentType:'UNKNOWN',fields:{},referenceBillNumbers:[]})},
  './packingEditor':{pdfReferences:()=>[]},
 });
 return {file,bytes,user,db,rows,calls,service};
}

test('dedicated manual PDF preparation marks new staging and preserves the existing batch response and proof',async t=>{
 const f=await fixture(t);let attempts=0;
 const result=await f.service.prepareManualEntryPdf(f.db,f.user,f.file,()=>attempts++);
 assert.equal(attempts,1);assert.equal(result.id,f.rows[0].id);assert.equal(result.mimeType,'application/pdf');
 assert.equal(f.rows[0].extracted.manualEditor,true);assert.equal(f.rows[0].extracted.batch,true);
 assert.deepEqual(f.rows[0].extracted.manualEntryPdfProof,{hash:createHash('sha256').update(f.bytes).digest('hex'),referenceCount:0});
 assert.deepEqual(result.targets,[]);assert.deepEqual(result.fields,{});assert.deepEqual(f.calls,['validate','read']);
});

test('historical prepare never upgrades staging even when an upload object carries a client marker',async t=>{
 const f=await fixture(t);f.file.manualEditor=true;
 const result=await f.service.prepare(f.db,f.user,f.file);
 assert.equal(result.id,f.rows[0].id);assert.equal(f.rows[0].extracted.batch,true);
 assert.equal(f.rows[0].extracted.manualEditor,undefined);
});

test('manual preparation rejects absent or non-PDF upload and nonstaff before reading or creating staging',async t=>{
 const f=await fixture(t);
 for(const file of [undefined,{...f.file,mimetype:'image/png'}])await assert.rejects(()=>f.service.prepareManualEntryPdf(f.db,f.user,file),{status:415});
 await assert.rejects(()=>f.service.prepareManualEntryPdf(f.db,{id:'customer',role:'CUSTOMER'},f.file),{status:403});
 assert.deepEqual(f.rows,[]);assert.deepEqual(f.calls,[]);
});

test('authenticated manual PDF endpoint uses staged upload coordinator, ignores client marker, and rejects JSON before upload',async t=>{
 const express=require('express'),router=express.Router(),actor={id:'staff',role:'ADMIN'},calls=[];
 const db={},file={mimetype:'application/pdf'},data={id:randomUUID(),batch:true,mimeType:'application/pdf',targets:[]};
 isolated('routes/journeys.js',{
  express:{Router:()=>router},'../prisma':db,
  '../middleware/auth':{
   authenticate:(req,res,next)=>req.headers['x-actor']?(req.user=actor,next()):res.sendStatus(401),
   authorize:()=>(req,res,next)=>req.headers['x-role']==='CUSTOMER'?res.sendStatus(403):next(),
  },
  '../services/jpt':{STAFF:['ADMIN'],fail,route:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next)},
  '../services/driverOperations':{},'../services/journeys':{},'../services/journeyLifecycle':{},
  '../services/jobFiles':{uploadAny:(req,res,next)=>{calls.push('upload');req.file=file;next();}},
  '../services/journeyManualEntry':{},'../services/driverDispatch':{},'../services/savedShipmentEditor':{},
  '../middleware/rateLimiter':{uploadLimiter:(req,res,next)=>next(),batchUploadLimiter:(req,res,next)=>next()},
  '../services/documentFilePurge':{prepareStagedUpload:async(upload,work)=>{assert.equal(upload,file);calls.push('coordinator');return work(db);}},
  '../services/documentBatch':{prepareManualEntryPdf:async(...args)=>{assert.deepEqual(args,[db,actor,file]);calls.push('manual');return data;}},
 });
 assert(router.stack.some(layer=>layer.route?.path==='/manual-entry/pdf-source'&&layer.route.methods.post),'manual PDF upload endpoint missing');
 const app=express();app.use(express.json());app.use('/api/journeys',router);
 app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url=`http://127.0.0.1:${server.address().port}/api/journeys/manual-entry/pdf-source`;
 const request=headers=>fetch(url,{method:'POST',headers,body:JSON.stringify({manualEditor:true})});
 assert.equal((await request({'content-type':'application/json'})).status,401);
 assert.equal((await request({'x-actor':'staff','x-role':'CUSTOMER','content-type':'application/json'})).status,403);
 assert.equal((await request({'x-actor':'staff','content-type':'application/json'})).status,415);
 assert.deepEqual(calls,[]);
 const response=await request({'x-actor':'staff','content-type':'multipart/form-data; boundary=synthetic'});
 assert.equal(response.status,201);assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(await response.json(),data);assert.deepEqual(calls,['upload','coordinator','manual']);
});
