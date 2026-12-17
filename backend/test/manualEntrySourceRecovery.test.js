const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID,createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const service = require('../src/services/journeyManualEntry');
const files = require('../src/services/jobFiles');
const journeys = require('../src/services/journeys');
const user = {id:'synthetic-staff',role:'ADMIN'};
const pdfMime='application/pdf',excelMime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function fixture(session) {
  let writes=0;
  const db={activityLog:{findUnique:async()=>null},bLImportSession:{findUnique:async()=>session},$transaction:async fn=>fn(db)};
  for(const name of ['shippingJourney','seaBill','jobOrder']) db[name]=new Proxy({},{get:()=>async()=>{writes++;throw Error('Unexpected persistence');}});
  return {db,get writes(){return writes;}};
}
const command = (id,kind) => ({operationId:randomUUID(),journey:{vesselName:'Synthetic',voyageNumber:'1',period:'2026',destination:'Synthetic port'},bills:[{bill:{billNumber:'SYNTHETIC'},packingList:kind==='PACKING'?{sender:'Retained',groups:[]}:null,[kind==='BL'?'blSourceSessionId':'packingSourceSessionId']:id}]});
async function rejected(f,body) {try{await service.save(f.db,user,body);assert.fail('Expected rejection');}catch(error){return service.rejection(error);}}
for(const kind of ['BL','PACKING']) for(const unavailable of ['missing','expired','bytes']) test(`${kind} ${unavailable} marks only the exact unavailable pre-write source`,async t=>{
  const id=randomUUID(),dir=await fs.mkdtemp(path.join(process.env.SCMU_TEST_SCRATCH,'manual-expiry-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  t.mock.method(files,'filePath',name=>path.join(dir,name));
  const session=unavailable==='missing'?null:{id,createdById:user.id,filename:'synthetic',originalName:kind==='BL'?'synthetic.pdf':'synthetic.xlsx',mimeType:kind==='BL'?pdfMime:excelMime,size:10,hash:'a'.repeat(64),expiresAt:new Date(Date.now()+(unavailable==='expired'?-1000:60000)),extracted:kind==='BL'?{batch:true,documentType:'BILL_OF_LADING',manualEntryPdfProof:{hash:'a'.repeat(64),referenceCount:1}}:{kind:'MANUAL_ENTRY_PACKING',mode:'EXCEL'}};
  const f=fixture(session),result=await rejected(f,command(id,kind));
  assert.equal(result?.body.manualEntryRejected,true);
  assert.deepEqual(result.body.invalidSources,[{kind,sessionId:id}]);
  assert.equal(f.writes,0);
});
for(const kind of ['BL','PACKING']) test(`${kind} hash invalidity and foreign ownership retain originals`,async t=>{
 const id=randomUUID(),dir=await fs.mkdtemp(path.join(process.env.SCMU_TEST_SCRATCH,'manual-integrity-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));t.mock.method(files,'filePath',name=>path.join(dir,name));
 const bytes=Buffer.from(kind==='BL'?'%PDF-synthetic':'PKsynthetic');await fs.writeFile(path.join(dir,'synthetic'),bytes);
 const session={id,createdById:user.id,filename:'synthetic',originalName:kind==='BL'?'synthetic.pdf':'synthetic.xlsx',mimeType:kind==='BL'?pdfMime:excelMime,size:bytes.length,hash:'a'.repeat(64),expiresAt:new Date(Date.now()+60000),extracted:kind==='BL'?{batch:true,documentType:'BILL_OF_LADING'}:{kind:'MANUAL_ENTRY_PACKING',mode:'EXCEL'}};
 for(const foreign of [false,true]) {session.createdById=foreign?'someone-else':user.id;const f=fixture(session),result=await rejected(f,command(id,kind));assert.equal(result?.body.manualEntryRejected,true);assert.equal(result.body.invalidSources,undefined);assert.equal(f.writes,0);}
});
for(const missing of ['parent','expiry','bytes']) test(`split ${missing} invalidation refers to the attached child, not the parent`,async t=>{
 const dir=await fs.mkdtemp(path.join(process.env.SCMU_TEST_SCRATCH,'manual-split-expiry-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));t.mock.method(files,'filePath',name=>path.join(dir,name));
 const bytes=Buffer.from('%PDF-synthetic'),hash=createHash('sha256').update(bytes).digest('hex');
 const childId=randomUUID(),parentId=randomUUID();await fs.writeFile(path.join(dir,'child'),bytes);
 const split={sessionId:parentId,filename:'parent',originalName:'parent.pdf',hash,startPage:1,endPage:1,pageCount:1};
 const child={id:childId,createdById:user.id,filename:'child',originalName:'child.pdf',mimeType:pdfMime,size:bytes.length,hash,expiresAt:new Date(Date.now()+60000),extracted:{batch:true,documentType:'UNKNOWN',splitSource:split}};
 const parent={...child,id:parentId,filename:'parent',originalName:'parent.pdf',expiresAt:new Date(Date.now()+(missing==='expiry'?-1000:60000)),extracted:{batch:true,split:{pageCount:1,key:JSON.stringify([{start:1,end:1}]),children:[{id:childId}]}}};
 t.mock.method(require('../src/services/blReader'),'read',async()=>({text:'Synthetic B/L'}));
 t.mock.method(require('../src/services/blParser'),'parse',()=>({documentType:'BILL_OF_LADING'}));
 t.mock.method(require('../src/services/packingEditor'),'pdfReferences',()=>['SYNTHETIC']);
 const f=fixture(child);f.db.bLImportSession.findUnique=async({where})=>where.id===childId?child:missing==='parent'?null:parent;
 const result=await rejected(f,command(childId,'BL'));assert.deepEqual(result?.body.invalidSources,[{kind:'BL',sessionId:childId}]);assert.equal(f.writes,0);
});
test('a source-shaped failure after persistence starts never authorizes unlinking',async t=>{
 const error=Object.assign(Error('Synthetic ambiguous write failure'),{status:410,manualEntryStageError:true,manualEntryUnavailable:{kind:'BL',sessionId:randomUUID()}});
 t.mock.method(journeys,'save',async()=>{throw error;});
 const f=fixture(null),body={operationId:randomUUID(),journey:{},bills:[]};
 const result=await rejected(f,body);assert.equal(result?.body.invalidSources,undefined);
});
