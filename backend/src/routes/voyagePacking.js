const router=require('express').Router(),fs=require('node:fs/promises'),{randomUUID}=require('node:crypto'),prisma=require('../prisma'),{route,transaction,fail}=require('../services/jpt'),service=require('../services/voyagePacking'),files=require('../services/jobFiles');
router.post('/voyage-packing/preview',route(async(req,res)=>{
 const {allowDraft}=req.body;
 fail(allowDraft===undefined||typeof allowDraft==='boolean','Pilihan pratinjau draf harus berupa boolean.');
 res.json((await service.read(prisma,req.body,{allowDraft,current:true})).data);
}));
router.post('/voyage-packing/draft-export',route(async(req,res)=>{
 const {data}=await service.read(prisma,req.body,{allowDraft:true});
 fail(data.fingerprint===req.body.fingerprint,'Data berubah. Buat pratinjau ulang.',409);
 fail(data.draft,'PL sudah lengkap. Unduh melalui keluaran final, bukan ekspor draf.',409);
 const buffer=Buffer.from(await (await service.workbook(data)).xlsx.writeBuffer());
 const filename='DRAF-'+data.number.replace(/[^a-zA-Z0-9_-]/g,'_')+'.xlsx';
 res.type(require('../services/packingImport').MIME).attachment(filename).send(buffer);
}));
router.post('/voyage-packing',route(async(req,res)=>{
 fail(req.body.confirmed===true,'Periksa pratinjau sebelum menyimpan.');
 const {data}=await service.read(prisma,req.body,{allowDraft:true});
 fail(!data.draft,'Rincian PL belum lengkap atau ada bagian belum terbaca. Lengkapi sumber sebelum menyimpan PL final.',409);
 fail(data.fingerprint===req.body.fingerprint,'Data berubah. Buat pratinjau ulang.',409);
 const buffer=Buffer.from(await (await service.workbook(data)).xlsx.writeBuffer());
 const filename=randomUUID()+'.xlsx',originalName=data.number.replace(/[^a-zA-Z0-9_-]/g,'_')+'.xlsx',mimeType=require('../services/packingImport').MIME;
 await fs.writeFile(files.filePath(filename),buffer,{flag:'wx'});
 let reachedCommit=false;
 try{
  await transaction(async tx=>{
   const result=await service.save(tx,req.user,req.body,{filename,originalName,mimeType,size:buffer.length},data);
   reachedCommit=true;
   return result;
  });
 }catch(error){
  if(!reachedCommit||error.code==='P2034')await files.removeFile(filename);
  else{
   // Exact positive ownership resolves a lost acknowledgement; absence does not
   // prove rollback while a commit may still settle. Retain the bytes either way.
   let stored;
   try{stored=await prisma.seaBillFile.findFirst({where:{filename,category:service.CATEGORY},select:{id:true}});}catch{/* The original error still describes the unknown outcome. */}
   if(!stored)throw error;
   return res.type(mimeType).attachment(originalName).send(buffer);
  }
  throw error;
 }
 res.type(mimeType).attachment(originalName).send(buffer);
}));
router.get('/voyage-packing/:billId/:fileId',route(async(req,res)=>res.json(await service.savedSnapshot(prisma,req.params.billId,req.params.fileId))));
module.exports=router;
