// Explicit page groups only. Never infer B/L identities or modify the source PDF.
const fs=require('node:fs/promises');
const {createHash,randomUUID}=require('node:crypto');
const {fail,OPERATORS,transaction}=require('./jpt');
const imports=require('./blImports'),files=require('./jobFiles');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
class SplitRejection extends Error {
 constructor(message,status=422){super(message);this.status=status;}
}
const validateBeforeSplit=(condition,message,status)=>{if(!condition)throw new SplitRejection(message,status);};
const splitRejection=error=>error instanceof SplitRejection?{splitRejected:true,message:error.message}:null;
async function split(db,user,id,body){
 fail(OPERATORS.includes(user?.role),'Hanya staf internal yang dapat memisahkan dokumen.',403);
 const source=await imports.get(db,user,id);
 fail(source.extracted?.batch===true,'Bukan sesi unggah massal.',400);
 fail(!source.extracted.saved&&!source.extracted.splitSource,'Pisahkan hanya unggahan asli yang belum disimpan.',409);
 fail(source.mimeType==='application/pdf','Pemisahan hanya tersedia untuk PDF.',415);
 const ranges=body?.ranges;
 fail(Array.isArray(ranges)&&ranges.length>=2&&ranges.length<=40&&ranges.every(r=>r&&Number.isSafeInteger(r.start)&&Number.isSafeInteger(r.end)&&r.start>=1&&r.end>=r.start&&r.end-r.start<10),'Isi 2 sampai 40 rentang halaman; maksimal 10 halaman per B/L.');
 const used=new Set();for(const range of ranges)for(let n=range.start;n<=range.end;n++){fail(!used.has(n),'Rentang halaman tidak boleh tumpang tindih.');used.add(n);}
 const normalized=ranges.map(({start,end})=>({start,end})),key=JSON.stringify(normalized);
 const result=async manifest=>({sourceSessionId:source.id,sourcePageCount:manifest.pageCount,documents:await Promise.all(manifest.children.map(child=>require('./documentBatch').present(db,user,child.id)))});
 if(source.extracted.split){fail(source.extracted.split.key===key,'PDF sudah dipisahkan dengan rentang berbeda. Unggah ulang untuk mengubahnya.',409);return result(source.extracted.split);}
 // Do not mark manifest conflicts, transaction errors or response readback failures:
 // an earlier/concurrent operation may already have split this source.
 const stat=await fs.stat(files.filePath(source.filename));validateBeforeSplit(stat.isFile()&&stat.size>0&&stat.size<=5*1024*1024,'PDF maksimal 5 MB.',422);
 const bytes=await fs.readFile(files.filePath(source.filename));validateBeforeSplit(bytes.length===source.size&&digest(bytes)===source.hash,'File sumber berubah. Unggah ulang dokumen.',409);
 let task;const staged=[],owned=[];
 try{
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,stopAtErrors:true,verbosity:0});
  let pdf;try{pdf=await task.promise;}catch{validateBeforeSplit(false,'PDF tidak dapat dipisahkan; gunakan PDF valid tanpa kata sandi.',422);}
  validateBeforeSplit(pdf.numPages>=2&&pdf.numPages<=100,'Gunakan PDF berisi 2 sampai 100 halaman.',422);
  validateBeforeSplit(normalized.every(r=>r.end<=pdf.numPages),'Rentang melewati jumlah halaman PDF.',400);
  let total=0;
  for(const {start,end}of normalized){
   let childBytes;try{childBytes=Buffer.from(await pdf.extractPages([{document:null,includePages:Array.from({length:end-start+1},(_,n)=>start+n-1)}]));}catch{validateBeforeSplit(false,'Halaman PDF tidak dapat dipisahkan dengan aman.',422);}
   total+=childBytes.length;validateBeforeSplit(childBytes.length>0&&childBytes.length<=5*1024*1024&&total<=20*1024*1024,'Hasil pemisahan terlalu besar.',422);
   const filename=randomUUID()+'.pdf',childId=randomUUID(),destination=files.filePath(filename);
   const handle=await fs.open(destination,'wx');owned.push(filename);try{await handle.writeFile(childBytes);}finally{await handle.close();}
   const originalName=source.originalName.replace(/\.pdf$/i,'').slice(0,210)+` - pages ${start}-${end}.pdf`;
   staged.push({id:childId,filename,originalName,mimeType:'application/pdf',size:childBytes.length,hash:digest(childBytes),createdById:user.id,expiresAt:source.expiresAt,extracted:{batch:true,...(source.extracted.manualEditor===true?{manualEditor:true}:{}),parser:'MANUAL_ONLY',documentType:'UNKNOWN',fields:{},referenceBillNumbers:[],pages:[],pageCount:end-start+1,warnings:['Halaman dipilih admin. Periksa file dan isi setiap B/L secara manual sebelum menyimpan.'],splitSource:{sessionId:source.id,filename:source.filename,originalName:source.originalName,hash:source.hash,startPage:start,endPage:end,pageCount:pdf.numPages}}});
  }
  const manifest={key,pageCount:pdf.numPages,children:staged.map(({id})=>({id}))};
  await transaction(async tx=>{
   const current=await imports.get(tx,user,id);fail(!current.extracted.saved&&!current.extracted.split&&current.hash===source.hash,'Sesi sumber berubah. Muat ulang sebelum memisahkan.',409);
   for(const data of staged)await tx.bLImportSession.create({data});
   await tx.bLImportSession.update({where:{id},data:{extracted:{...current.extracted,pageCount:pdf.numPages,split:manifest}}});
  });
  return await result(manifest);
 }catch(error){
  // A failed acknowledgement may follow a committed transaction: never unlink
  // any child whose staged row exists, or when the safety read itself fails.
  try{const retained=await db.bLImportSession.findMany({where:{filename:{in:owned}},select:{filename:true}}),names=new Set(retained.map(row=>row.filename));for(const name of owned)if(!names.has(name))await fs.unlink(files.filePath(name)).catch(()=>{});}catch{}
  throw error;
 }finally{if(task)await task.destroy();}
}
module.exports={split,splitRejection};
