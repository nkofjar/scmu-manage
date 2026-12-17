const router=require('express').Router(),prisma=require('../prisma');
const {authenticate,authorize}=require('../middleware/auth');
const {STAFF,route,transaction,fail}=require('../services/jpt');
const operations=require('../services/driverOperations');
const service=require('../services/journeys'),lifecycle=require('../services/journeyLifecycle'),files=require('../services/jobFiles');
router.use(authenticate,authorize(...STAFF));
router.get('/',route(async(req,res)=>res.json(await transaction(tx=>service.list(tx,req.query)))));
router.post('/',route(async(req,res)=>res.status(201).json(await transaction(tx=>service.save(tx,req.user,null,req.body)))));
const manualEntry=require('../services/journeyManualEntry');
router.post('/manual-entry/staging/discard',route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 return res.json(await require('../services/manualEntryStagingCleanup').discard(prisma,req.user,req.body));
}));
router.post('/manual-entry/pdf-source',require('../middleware/rateLimiter').batchUploadLimiter,route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 fail(req.is('multipart/form-data'),'Unggah PDF sebagai multipart/form-data.',415);
 await new Promise((resolve,reject)=>files.uploadAny(req,res,e=>e?reject(e):resolve()));
 const data=await require('../services/documentFilePurge').prepareStagedUpload(req.file,db=>
  require('../services/documentBatch').prepareManualEntryPdf(db,req.user,req.file));
 return res.status(201).json(data);
}));
router.post('/manual-entry/packing-source',require('../middleware/rateLimiter').uploadLimiter,route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 fail(req.is('multipart/form-data'),'Unggah file Excel sebagai multipart/form-data.',415);
 await new Promise((resolve,reject)=>files.uploadAny(req,res,e=>e?reject(e):resolve()));
 const data=await require('../services/documentFilePurge').prepareStagedUpload(req.file,db=>
  require('../services/packingEditor').stageManualEntryExcel(db,req.user,req.file,()=>{}));
 return res.status(201).json(data);
}));
router.post('/manual-entry',route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 try{return res.status(201).json(await manualEntry.save(prisma,req.user,req.body));}
 catch(error){const rejection=manualEntry.rejection(error);if(!rejection)throw error;return res.status(rejection.status).json(rejection.body);}
}));
router.get('/manual-entry/:operationId',route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 return res.json(await manualEntry.read(prisma,req.user,req.params.operationId));
}));
router.get('/manual-entry/pdf-source/:sessionId',route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 return res.json(await manualEntry.qualifyPdf(prisma,req.user,req.params.sessionId));
}));
router.get('/export.xlsx',route(async(req,res)=>{
 const rows=[];let page=1,result;do{result=await service.list(prisma,{...req.query,page,limit:200});fail(result.pages<=500,'Batasi filter ekspor.');rows.push(...result.data);page++;}while(page<=result.pages);
 const book=new(require('exceljs').Workbook)(),sheet=book.addWorksheet('Pengiriman');sheet.columns=[['number','Pengiriman'],['vesselName','Kapal'],['voyageNumber','Voyage'],['period','Periode'],['origins','Pelabuhan asal'],['destination','Tujuan'],['billCount','Jumlah B/L'],['containerCount','Kontainer'],['documentCount','Dokumen'],['arrivalDate','Tanggal tiba']].map(([key,header])=>({key,header,width:24}));for(const row of rows)sheet.addRow({...row,origins:row.origins.join(', ')});sheet.views=[{state:'frozen',ySplit:1}];res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('pengiriman-kapal.xlsx');await book.xlsx.write(res);res.end();
}));
router.get('/dashboard',route(async(req,res)=>res.json(await transaction(tx=>require('../services/journeyOverview').dashboard(tx)))));
router.get('/driver-options',route(async(req,res)=>res.json(await require('../services/driverIdentity').options(prisma))));
const templateEditor=require('../services/savedShipmentEditor');
router.get('/:id/template-editor',route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 return res.json(await templateEditor.read(prisma,req.params.id,req.query));
}));
router.put('/:id/template-editor',route(async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 try{return res.json(await templateEditor.save(prisma,req.user,req.params.id,req.body));}
 catch(error){if(!error.templateEditorRejected)throw error;return res.status(error.status).json({message:error.message,templateEditorRejected:true});}
}));
router.get('/:id',route(async(req,res)=>res.json(service.present(await service.get(prisma,req.params.id)))));
router.put('/:id',route(async(req,res)=>res.json(await transaction(tx=>service.save(tx,req.user,req.params.id,req.body)))));
router.get('/:id/deadlines',route(async(req,res)=>res.json(await service.deadlines(prisma,req.params.id))));
router.put('/:id/deadlines',route(async(req,res)=>res.json(await transaction(tx=>service.saveDeadlines(tx,req.user,req.params.id,req.body)))));
router.get('/:id/files',route(async(req,res)=>res.json(await service.documents(prisma,req.params.id))));
router.post('/:id/files/:fileId/link',route(async(req,res)=>res.json(await transaction(tx=>service.linkFile(tx,req.user,req.params.id,req.params.fileId,req.body)))));
router.put('/:id/files/:fileId/link',route(async(req,res)=>res.json(await transaction(tx=>service.setFileLinks(tx,req.user,req.params.id,req.params.fileId,req.body)))));
router.post('/:id/files/download',route(async(req,res)=>{fail(Array.isArray(req.body.fileIds)&&req.body.fileIds.length>0&&req.body.fileIds.length<=100,'Pilih 1 sampai 100 dokumen.');const docs=await service.documents(prisma,req.params.id,true),selected=[...new Set(req.body.fileIds)].map(id=>docs.data.find(f=>f.id===id));fail(selected.every(Boolean),'Dokumen tidak ditemukan pada pengiriman ini.',404);await Promise.all(selected.map(f=>require('node:fs/promises').access(files.filePath(f.filename))));const zip=require('archiver')('zip');zip.on('error',e=>res.destroy(e));zip.on('warning',e=>res.destroy(e));res.on('close',()=>zip.abort());res.type('application/zip').attachment('dokumen-pengiriman.zip');zip.pipe(res);selected.forEach((f,i)=>zip.file(files.filePath(f.filename),{name:`${i+1}-${f.originalName.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')}`}));await zip.finalize();}));
router.post('/:id/files',require('../middleware/rateLimiter').uploadLimiter,route(async(req,res)=>{let saved=false;try{await new Promise((resolve,reject)=>files.uploadAny(req,res,e=>e?reject(e):resolve()));const data=await transaction(tx=>service.attach(tx,req.user,req.params.id,req.body,req.file));saved=true;res.status(201).json(data);}finally{if(!saved&&req.file)await files.removeFile(req.file.filename);}}));
router.post('/:id/packing-files',require('../middleware/rateLimiter').uploadLimiter,route(async(req,res)=>{let saved=false;try{await new Promise((resolve,reject)=>files.uploadAny(req,res,e=>e?reject(e):resolve()));const data=await transaction(tx=>service.attachPacking(tx,req.user,req.params.id,req.body,req.file));saved=true;res.status(201).json(data);}finally{if(!saved&&req.file)await files.removeFile(req.file.filename);}}));
router.post('/:id/driver-operations/evidence',require('../middleware/rateLimiter').uploadLimiter,route(async(req,res)=>{let saved=false;try{await new Promise((resolve,reject)=>files.uploadAny(req,res,e=>e?reject(e):resolve()));const data=await transaction(tx=>service.attachDriverEvidence(tx,req.user,req.params.id,req.body,req.file));saved=true;res.status(201).json(data);}finally{if(!saved&&req.file)await files.removeFile(req.file.filename);}}));
router.get('/:id/files/:fileId',route(async(req,res)=>{const row=await service.get(prisma,req.params.id),file=row.files.find(f=>f.id===req.params.fileId);fail(file,'File tidak ditemukan pada pengiriman ini.',404);await new Promise((resolve,reject)=>res.download(files.filePath(file.filename),file.originalName,e=>e?reject(e):resolve()));}));
router.delete('/:id/files/:fileId',route(async(req,res)=>{const result=await transaction(tx=>service.removeFile(tx,req.user,req.params.id,req.params.fileId,req.body));const cleanup=await require('../services/documentFilePurge').purge(result.filename);res.json({removed:true,version:result.version,...cleanup});}));
router.get('/:id/costs',route(async(req,res)=>res.json(await service.costs(prisma,req.params.id))));
router.get('/:id/shared-cost-recap',route(async(req,res)=>res.set('Cache-Control','private, no-store').json(await transaction(tx=>require('../services/journeySharedCostRecap').read(tx,req.params.id)))));
router.get('/:id/shared-cost-recap.pdf',route(async(req,res)=>{const report=require('../services/journeySharedCostRecap'),data=await transaction(tx=>report.read(tx,req.params.id));res.type('application/pdf').attachment('rekapan-biaya-bersama.pdf').set('Cache-Control','private, no-store').send(await report.pdf(data));}));
router.post('/:id/driver-bons/estimate',route(async()=>{fail(false,'Catatan bon lama hanya dapat dibaca. Gunakan Bonrate setelah pengantaran.',410);}));

router.post('/:id/driver-bons',route(async()=>{fail(false,'Catatan bon lama hanya dapat dibaca. Gunakan Bonrate setelah pengantaran.',410);}));
router.put('/:id/driver-bons/:bonId',route(async()=>{fail(false,'Catatan bon lama hanya dapat dibaca. Gunakan Bonrate setelah pengantaran.',410);}));

const dispatch=require('../services/driverDispatch');
router.post('/:id/driver-operations/works/:workId/print',route(async(req,res)=>{const result=await dispatch.printJourney(prisma,req.user,req.params.id,req.params.workId,req.body);res.type('application/pdf').attachment(result.filename).set('Cache-Control','private, no-store').send(result.bytes);}));
router.post('/:id/driver-operations/works/:workId/dispatch',route(async()=>{fail(false,'Penerbitan dokumen lama telah dinonaktifkan. Gunakan cetak Bonrate.',410);}));
router.get('/:id/driver-operations/works/:workId/dispatches',route(async(req,res)=>res.json(await transaction(tx=>dispatch.listJourney(tx,req.params.id,req.params.workId)))));
router.get('/:id/driver-operations/works/:workId/dispatches/:dispatchId/pdf',route(async(req,res)=>{const snapshot=await transaction(tx=>dispatch.getJourney(tx,req.params.id,req.params.workId,req.params.dispatchId));res.type('application/pdf').attachment(snapshot.number+'.pdf').set('Cache-Control','private, no-store').send(dispatch.pdf(snapshot));}));
router.post('/:id/driver-operations/wages/preview',route(async(req,res)=>res.json(await transaction(tx=>require('../services/bonratePricing').previewJourney(tx,req.user,req.params.id,req.body)))));
router.get('/:id/driver-operations',route(async(req,res)=>res.json(await transaction(tx=>operations.list(tx,req.params.id)))));

router.post('/:id/driver-operations/works',route(async(req,res)=>res.status(201).json(await transaction(tx=>operations.saveWork(tx,req.user,req.params.id,null,req.body)))));
router.put('/:id/driver-operations/works/:workId',route(async(req,res)=>res.json(await transaction(tx=>operations.saveWork(tx,req.user,req.params.id,req.params.workId,req.body)))));
router.post('/:id/driver-operations/works/:workId/status',route(async(req,res)=>res.json(await transaction(tx=>operations.transition(tx,req.user,req.params.id,req.params.workId,req.body)))));

router.get('/:id/purge-context',route(async(req,res)=>res.json(await transaction(tx=>require('../services/shipmentPurge').context(tx,req.user,req.params.id)))));
router.delete('/:id/permanent',route(async(req,res)=>res.json(await transaction(tx=>require('../services/shipmentPurge').remove(tx,req.user,req.params.id,req.body)))));
router.get('/:id/lifecycle',route(async(req,res)=>res.json(await transaction(tx=>lifecycle.context(tx,req.user,req.params.id)))));
router.post('/:id/archive',route(async(req,res)=>res.json(await transaction(tx=>lifecycle.archive(tx,req.user,req.params.id,req.body)))));
router.delete('/:id',route(async(req,res)=>res.json(await transaction(tx=>lifecycle.remove(tx,req.user,req.params.id,req.body)))));
router.post('/:id/restore',route(async(req,res)=>res.json(await transaction(tx=>lifecycle.restore(tx,req.user,req.params.id,req.body)))));
router.get('/:id/activity',route(async(req,res)=>{const row=await service.get(prisma,req.params.id),ids=[...row.bills.map(b=>b.jobId),row.sharedJobId].filter(Boolean);res.json(await require('../services/pagination').listPage(prisma.activityLog,{where:{OR:[{entity:'ShippingJourney',entityId:row.id},{entity:'JobOrder',entityId:{in:ids}}]},include:{user:{select:{name:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}]},req.query));}));
module.exports=router;
