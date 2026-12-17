// Compatibility API name; source-only PL reading, never B/L reconciliation.
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const {fail,audit}=require('./jpt');
const importer=require('./packingImport'),register=require('./blRegister'),sea=require('./seaBills'),files=require('./jobFiles');
const hash=value=>createHash('sha256').update(value).digest('hex');
function basis(bill){const d=bill.registerData?.partnerPackingDocument;return hash(JSON.stringify(d?{sourceFileId:d.sourceFileId,sourceHash:d.sourceHash,status:d.status,issues:d.issues,groups:d.groups,containers:d.containers,sourceHeader:d.sourceHeader,headings:d.headings,parser:d.parser,warnings:d.warnings}:null));}
async function guard(tx,id,version){
 const bill=await register.get(tx,id);
 fail(!require('./registerLifecycle').isTrashed(bill),'B/L dalam sampah: hanya baca.',409);
 await sea.getBill(tx,bill.jobId,id,version);
 if(bill.journeyId){const parent=bill.journey||await tx.shippingJourney.findUnique({where:{id:bill.journeyId}});fail(parent,'Pengiriman induk tidak tersedia. Muat ulang sebelum membaca sumber.',409);require('./journeys').mutable(parent);}
 return bill;
}
function response(document){return {status:document.status,issues:document.issues,containers:[...new Set([...(document.containers||[]).map(c=>c.number),...document.groups.map(g=>g.containerNumber)].filter(Boolean))]};}
async function apply(tx,user,id,fileId,body){
 const bill=await guard(tx,id,body.version),version=bill.version,file=bill.files.find(f=>f.id===fileId&&f.category==='PACKING_LIST'&&f.filename);
 fail(file,'Select an attached partner Packing List',404);
 const buffer=await fs.readFile(files.filePath(file.filename)),sourceHash=hash(buffer);
 const parsed=file.mimeType===importer.MIME?await importer.readOriginal(buffer,{summaryOnly:true}):{parser:'MANUAL_ONLY',groups:[],containers:[],sourceHeader:{},warnings:[]};
 // COLY is an explicit supported unit only when the parser reports no ambiguous
 // unit/extra-column evidence. Never turn incomplete parser items into guessed units.
 const ambiguousUnit=(parsed.warnings||[]).some(w=>/satuan|unit kemasan|outside supported cargo columns|unsupported table column/i.test(w));
 const groups=parsed.groups.map(g=>({...g,sourceFileId:file.id,items:(g.items||[]).map(i=>({...i,packageUnit:ambiguousUnit?null:i.packageUnit??(i.quantity!=null?'KOLI':null)}))})),issues=[];
 for(const container of parsed.containers||[])if(!groups.some(g=>g.containerNumber===container.number))issues.push(`Rincian penerima/barang ${container.number} belum lengkap.`);
 if(!groups.length||parsed.parser==='MANUAL_ONLY')issues.push('Rincian sumber belum terbaca. File asli disimpan; unggah XLSX yang didukung atau baca ulang sumber setelah diperbaiki.');
 for(const g of groups){if(!g.recipientName)issues.push('Penerima sumber belum lengkap.');if(!(g.items||[]).length)issues.push(`Rincian barang ${g.containerNumber} belum lengkap.`);if(g.items.some(i=>!i.description||!Number.isInteger(i.packages)))issues.push(`Rincian barang ${g.containerNumber} belum lengkap; jumlah sumber tidak boleh diabaikan.`);}
 for(const warning of parsed.warnings||[]){
  // The legacy parser emits this notice even without a volume column/value.
  if(/^M3\/TN values/.test(warning)&&!groups.some(g=>g.items.some(i=>i.sourceVolume!=null)))continue;
  issues.push(warning);
 }
 const now=new Date().toISOString(),document={sourceFileId:file.id,sourceHash,status:!groups.length?'UNREADABLE':issues.length?'PARTIAL':'READY',issues:[...new Set(issues)],groups,containers:parsed.containers||[],sourceHeader:parsed.sourceHeader||{},headings:parsed.headings||[],parser:parsed.parser,warnings:parsed.warnings||[],readAt:now,readById:user.id};
 const old=bill.registerData?.partnerPackingDocument;
 if(documentShape(old)&&old.detailsHash===basis(bill)&&old.sourceFileId===file.id&&old.sourceHash===sourceHash&&basis(bill)===basis({registerData:{partnerPackingDocument:document}}))return {fileId:file.id,version:bill.version,document:response(old)};
 const registerData={...bill.registerData,partnerPackingDocument:document,partnerPackingDocumentHistory:[...(bill.registerData?.partnerPackingDocumentHistory||[]),...(old?[old]:[])],packingImports:[...(bill.registerData?.packingImports||[])]};
 if(!registerData.packingImports.some(r=>r.hash===sourceHash&&r.sourceFileId===file.id))registerData.packingImports.push({hash:sourceHash,sourceFileId:file.id,parser:parsed.parser,sourceOnly:true,status:document.status,importedAt:now,importedById:user.id});
 document.detailsHash=basis({registerData});
 await require('./packingRecap').invalidateShared(tx,user,bill);
 if(registerData.internalRecap)registerData.internalRecap={...registerData.internalRecap,valid:false};
 const saved=await tx.seaBill.updateMany({where:{id,version},data:{registerData,version:{increment:1}}});
 fail(saved.count===1,'Sea document changed; reload before saving',409);
 await audit(tx,user,'PARTNER_PACKING_DOCUMENT_READ','JobOrder',bill.jobId,{seaBillId:id,sourceFileId:file.id,sourceHash,status:document.status,issues:document.issues});
 return {fileId:file.id,version:version+1,document:response(document)};
}
async function upload(tx,user,id,body,file){
 const bill=await guard(tx,id,body.version),buffer=await fs.readFile(files.filePath(file.filename)),sourceHash=hash(buffer);
 if(file.mimetype===importer.MIME)await importer.readOriginal(buffer,{summaryOnly:true});
 let existing;for(const candidate of bill.files.filter(f=>f.category==='PACKING_LIST'&&f.filename)){try{if(hash(await fs.readFile(files.filePath(candidate.filename)))===sourceHash){existing=candidate;break;}}catch(error){if(error.code!=='ENOENT')throw error;}}
 if(existing)return {...await apply(tx,user,id,existing.id,body),retained:false};
 await sea.attach(tx,user,bill.jobId,id,{version:body.version,category:'PACKING_LIST',note:'Partner original; source-only document reading.'},file);
 const current=await register.get(tx,id),attached=current.files.find(f=>f.filename===file.filename&&f.category==='PACKING_LIST');fail(attached,'Attached Packing List could not be read back',409);
 return {...await apply(tx,user,id,attached.id,{version:current.version}),retained:true};
}
function documentShape(d){
 const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
 return object(d)&&['READY','PARTIAL','UNREADABLE'].includes(d.status)
  &&typeof d.sourceFileId==='string'&&/^[a-f0-9]{64}$/.test(d.sourceHash)
  &&Array.isArray(d.groups)&&d.groups.every(g=>object(g)&&Array.isArray(g.items)&&g.items.every(object))
  &&Array.isArray(d.containers)&&d.containers.every(object)
  &&Array.isArray(d.issues)&&d.issues.every(w=>typeof w==='string')
  &&Array.isArray(d.warnings)&&d.warnings.every(w=>typeof w==='string')
  &&Array.isArray(d.headings)&&d.headings.every(w=>typeof w==='string')&&object(d.sourceHeader);
}
function verifyDetails(bill){
 const document=bill.registerData?.partnerPackingDocument;
 if(document==null){fail(!bill.registerData?.partnerPackingAuto,'PL mitra tersimpan: baca ulang sumber untuk membuat dokumen PL.',409);return;}
 fail(documentShape(document),'Rincian sumber PL mitra tidak valid. Baca ulang sumber.',409);
 fail(document.detailsHash===basis(bill),'Rincian sumber PL mitra berubah. Baca ulang sumber.',409);
 fail(bill.files?.some(f=>f.id===document.sourceFileId&&f.category==='PACKING_LIST'&&f.filename),'Sumber PL mitra tidak tersedia. Baca ulang sumber.',409);
}
async function verifySource(bill){
 verifyDetails(bill);const document=bill.registerData?.partnerPackingDocument;if(!document)return;
 const file=bill.files.find(f=>f.id===document.sourceFileId&&f.category==='PACKING_LIST');let buffer;
 const unavailable=message=>Object.assign(new Error(message),{status:409,code:'PARTNER_PL_ORIGINAL_UNVERIFIED'});
 try{buffer=await fs.readFile(files.filePath(file.filename));}catch(error){if(error.code==='ENOENT')throw unavailable('File sumber PL mitra tidak ditemukan. Unggah ulang atau baca ulang sumber.');throw error;}
 if(hash(buffer)!==document.sourceHash)throw unavailable('File sumber PL mitra berubah. Baca ulang sumber.');
}
module.exports={apply,guard,basis,upload,verifySource,verifyDetails};

