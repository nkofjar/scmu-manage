const {randomUUID,createHash}=require('node:crypto');
const {fail,integer}=require('./jpt');
const scoped=require('./billDriverOperations'),operations=require('./driverOperations');
const deliveries=require('./driverDeliveries');
function sourceKey(work,type,date,container){
 const fields=['id','billId','containerNumber','size','driverId','driverName','vehicleId','vehicleNumber','origin','destination','routeId','routeSnapshot','rateType','instructions','items','deliveries','compliance','receivedDate','receiptReference','evidenceFileIds'];
 const source={documentType:type,taskDate:date,seal:container.seal||null,work:Object.fromEntries(fields.map(k=>[k,work[k]??null]))};
 const extendedFields=['containerNumbers','containers','truckingType','tariffArea','tripCount','economicPurpose','revenueSnapshot','cargoCategory','tariffRegion','actualWeightKg','wageUnit','wageSnapshot'];
 // Keep the exact historical payload/hash for work without the extended snapshot shape.
 // Add the new field only when present: historical v2 payload order/nulls stay exact.
 if(work.expenseSnapshot!==undefined)extendedFields.push('expenseSnapshot');
 const extended=work.expenseSnapshot!==undefined||extendedFields.some(k=>work[k]!=null);
 if(extended){source.signatureVersion=2;Object.assign(source.work,Object.fromEntries(extendedFields.map(k=>[k,work[k]??null])));}
 return (extended?'v2:':'')+createHash('sha256').update(JSON.stringify(source)).digest('hex');
}
function scopedSnapshot(snapshot,ctx){const result=structuredClone(snapshot);if(!ctx.aggregate){const allowed=new Set((ctx.bill.files||[]).map(f=>f.id));result.evidenceFileIds=(result.evidenceFileIds||[]).filter(id=>allowed.has(id));for(const d of result.deliveries||[])d.evidenceFileIds=d.billId===ctx.bill.id?(d.evidenceFileIds||[]).filter(id=>allowed.has(id)):[];}return result;}
// Compatibility exports deny retired issuance before storage access.
async function retiredIssuance(){fail(false,'Penerbitan dispatch lama telah dinonaktifkan. Gunakan cetak bonrate saat ini.',410);}
// Current print consumes authoritative work metadata without persistence.
async function buildSnapshot(tx,user,ctx,work,billId,{documentType,token,date,container,sourceSignature,paperColor}){
 const company=await require('./access').internalCompany(tx),workId=work.id;
 const id=randomUUID(),createdAt=new Date().toISOString();
 const snapshot={id,requestKey:token,documentType,number:`${documentType==='TRANSPORT_ORDER'?'ST':'SJ'}-${date.slice(0,4)}-${id.slice(0,8).toUpperCase()}`,taskDate:date,createdAt,createdById:user.id,journeyId:ctx.parent.id,journeyNumber:ctx.parent.number,billId,billNumber:ctx.bill.billNumber||null,workId,workNumber:work.number||null,driverId:work.driverId||null,driverName:work.driverName,driverEmploymentType:work.driverEmploymentType||null,driverCompanyId:work.driverCompanyId||null,driverCompanyName:work.driverCompanyName||null,vehicleId:work.vehicleId||null,vehicleNumber:work.vehicleNumber,vehicleOwnershipType:work.vehicleOwnershipType||null,vehicleCompanyId:work.vehicleCompanyId||null,vehicleCompanyName:work.vehicleCompanyName||null,vesselName:ctx.parent.vesselName||ctx.bill.vesselName||null,voyageNumber:ctx.parent.voyageNumber||ctx.bill.voyageNumber||null,containerNumber:work.containerNumber,size:String(work.size),seal:container.seal||null,origin:work.origin,destination:work.destination,rateType:work.rateType,instructions:work.instructions||null,items:structuredClone(work.items||[]),company:{id:company.id,name:company.name,address:company.address||null,phone:company.phone||null,email:company.email||null}};
 if(documentType==='BONRATE')snapshot.paperColor=paperColor||'PINK';
 snapshot.recordingPolicy=work.recordingPolicy||null;if(work.truckingType)snapshot.truckingType=work.truckingType;
 for(const field of ['containerNumbers','containers','tariffArea','tripCount','economicPurpose','revenueSnapshot','expenseSnapshot'])if(work[field]!==undefined)snapshot[field]=structuredClone(work[field]);
 snapshot.cargoCategory=work.cargoCategory||null;snapshot.tariffRegion=work.tariffRegion||null;snapshot.actualWeightKg=work.actualWeightKg||null;snapshot.wageUnit=work.wageUnit||(work.economicPurpose==='OPERATIONAL_EXPENSE'?work.expenseSnapshot?.unit:work.wageSnapshot?.unit)||null;
 if(work.economicPurpose!=='OPERATIONAL_EXPENSE')snapshot.wageSnapshot=structuredClone(work.wageSnapshot||null);
 snapshot.issuer={id:user.id,name:user.name||null,role:user.role};snapshot.source={journeyId:ctx.parent.id,journeyVersion:ctx.parent.version,billId,billVersion:ctx.bill.version,workId};snapshot.compliance=structuredClone(work.compliance||{});snapshot.evidenceFileIds=structuredClone(work.evidenceFileIds||[]);snapshot.receiptReference=work.receiptReference||null;snapshot.receivedDate=work.receivedDate||null;
 snapshot.sourceSignature=sourceSignature;snapshot.billId=work.billId||billId;snapshot.billNumber=ctx.parent.bills.find(b=>b.id===snapshot.billId)?.billNumber||null;snapshot.billIds=deliveries.billIds(work).length?deliveries.billIds(work):[billId];snapshot.routeId=work.routeId||null;snapshot.routeSnapshot=structuredClone(work.routeSnapshot||null);
 snapshot.deliveries=(work.deliveries||[]).map(d=>({...structuredClone(d),billNumber:ctx.parent.bills.find(b=>b.id===d.billId)?.billNumber||null}));
 return snapshot;
}
function validatePrint(user,body){
 fail(body&&['PINK','WHITE','LIGHT_BLUE'].includes(body.paperColor),'Warna kertas tidak valid.');
 fail(require('./jpt').STAFF.includes(user?.role),'Hanya staf internal dapat mencetak bonrate.',403);
 integer(body.version,'Versi');
}
async function currentPrint(tx,user,ctx,work,body){
 fail(work,'Bonrate tidak ditemukan.',404);
 fail(work.recordingPolicy==='POST_DELIVERY','Jenis dokumen tidak sesuai kebijakan pencatatan pekerjaan.',409);
 fail(['DRAFT','SUBMITTED','VERIFIED','REJECTED'].includes(work.status),'Pekerjaan dibatalkan tidak dapat dicetak.',409);
  // Printing reads current state only; payroll still locks all mutation entrypoints.
 deliveries.assertMutableSources(ctx.parent,work);
 const primary=ctx.parent.bills.find(b=>b.id===work.billId)||ctx.bill;
 const container=scoped.assertContainerIdentity(primary,ctx.parent,work.containerNumber||work.containerKey);
 scoped.currentWorkContainer(primary,work);
 operations.ready(work);
 if(deliveries.hasChildren(work))deliveries.validate(ctx.parent,work);
 if(work.truckingType)await require('./driverIdentity').resolve(tx,work,work,{allowUnclassified:true});
 const date=work.receivedDate,documentType='BONRATE';
 const snapshot=await buildSnapshot(tx,user,ctx,work,primary.id,{documentType,date,container,paperColor:body.paperColor,sourceSignature:sourceKey(work,documentType,date,container)});
 const bytes=await renderPdf(snapshot);
 return {bytes,filename:`${snapshot.number}-${body.paperColor}.pdf`,snapshot:scopedSnapshot(snapshot,ctx)};
}
async function printBill(tx,user,billId,workId,body){
 validatePrint(user,body);
 const ctx=await scoped.writable(tx,user,billId,body.version),work=scoped.selectedWork(ctx,workId);
 fail(!deliveries.billIds(work).some(id=>id!==billId),'Pekerjaan bersama harus dicetak melalui pengiriman.',409);
 return currentPrint(tx,user,ctx,work,body);
}
async function printJourney(tx,user,journeyId,workId,body){
 validatePrint(user,body);
 const journeys=require('./journeys'),parent=await journeys.get(tx,journeyId);journeys.mutable(parent,body.version);
 const work=operations.state(parent).works.find(w=>w.id===workId);fail(work,'Bonrate tidak ditemukan.',404);
 const bill=parent.bills.find(b=>b.id===work.billId);fail(bill,'B/L utama pekerjaan tidak ditemukan.',409);
 return currentPrint(tx,user,{parent,bill,aggregate:true},work,body);
}
async function listBill(tx,billId,workId){
 const ctx=await scoped.context(tx,billId),ops=operations.state(ctx.parent),work=ops.works.find(w=>w.id===workId);
 // Only immutable snapshots survive deletion; never use this fallback for issuance.
 const archived=(ops.archivedDispatches||[]).filter(d=>d.journeyId===ctx.parent.id&&d.workId===workId&&d.billId===billId&&!(d.billIds||[]).some(id=>id!==billId)&&!(d.deliveries||[]).some(child=>child.billId!==billId));
 const history=work?(work.dispatches||[]).filter(d=>d.workId===workId&&(d.billId===billId||d.billIds?.includes(billId))):archived;
 fail(work?(ctx.owns(work)||history.length):archived.length,'Bonrate tidak ditemukan pada B/L ini.',404);return {data:history.map(d=>scopedSnapshot(d,ctx))};
}
async function getBill(tx,billId,workId,dispatchId){const result=await listBill(tx,billId,workId),snapshot=result.data.find(d=>d.id===dispatchId&&(d.billId===billId||d.billIds?.includes(billId))&&d.workId===workId);fail(snapshot,'Surat tugas tidak ditemukan pada pekerjaan B/L ini.',404);return snapshot;}
function pdf(snapshot){fail(snapshot.pdfBase64,'Berkas PDF tersimpan tidak tersedia.',409);const bytes=Buffer.from(snapshot.pdfBase64,'base64');fail(createHash('sha256').update(bytes).digest('hex')===snapshot.pdfSha256,'Integritas PDF tersimpan tidak sesuai.',409);return bytes;}
async function renderPdf(snapshot){
 if(snapshot.documentType==='BONRATE')return require('./bonratePdf').renderBonratePdf(snapshot);
 const PDFDocument=require('pdfkit'),doc=new PDFDocument({size:'A4',margin:48,info:{Title:snapshot.number,Author:snapshot.company.name,CreationDate:new Date(snapshot.createdAt),ModDate:new Date(snapshot.createdAt)}});
 const chunks=[],done=new Promise((resolve,reject)=>{doc.on('data',chunk=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 doc.fontSize(16).text(snapshot.company.name);doc.fontSize(10);for(const field of ['address','phone','email'])if(snapshot.company[field])doc.text(snapshot.company[field]);
 const bonrate=snapshot.documentType==='BONRATE';doc.moveDown().fontSize(15).text(bonrate?'SURAT JALAN MOBIL':snapshot.documentType==='TRANSPORT_ORDER'?'SURAT TUGAS ANGKUTAN':'SURAT JALAN');if(bonrate)doc.fontSize(13).text(`BONRATE ${snapshot.rateType}`);doc.fontSize(10).text(snapshot.number).moveDown();
 const rows=[[bonrate?'Tanggal selesai':'Tanggal tugas',bonrate?snapshot.receivedDate:snapshot.taskDate],['Bonrate',snapshot.workNumber],['B/L',snapshot.billNumber],['Pengiriman',snapshot.journeyNumber],['Kapal',snapshot.vesselName],['Voyage',snapshot.voyageNumber],['Sopir',snapshot.driverName],['Perusahaan sopir',snapshot.driverCompanyName],['Kendaraan',snapshot.vehicleNumber],['Perusahaan kendaraan',snapshot.vehicleCompanyName],['Kontainer',snapshot.containerNumber],['Ukuran (ft)',snapshot.size],['Segel',snapshot.seal],['Asal',snapshot.origin],['Tujuan',snapshot.destination],['Jenis angkutan',snapshot.rateType],['Instruksi',snapshot.instructions]];
 for(const [label,value]of rows)if(value!=null&&value!=='')doc.text(`${label}: ${value}`,{lineGap:3});
 if(snapshot.items?.length&&!snapshot.deliveries?.length){doc.moveDown().fontSize(12).text('Rincian barang');doc.fontSize(10);snapshot.items.forEach((item,index)=>doc.text([`${index+1}.`,item.owner,item.collyCount,item.collyType,item.goodsType].filter(v=>v!=null&&v!=='').join(' '),{lineGap:3}));}
 for(const [index,child]of (snapshot.deliveries||[]).entries()){
  doc.moveDown().fontSize(12).text(`Pengantaran ${index+1}`);doc.fontSize(10);
  for(const [label,value]of [['B/L',child.billNumber],['Kontainer',child.containerNumber],['Penerima',child.recipient],['Tujuan',child.destination],['Tanggal diterima',child.receivedDate],['Nomor bukti serah terima',child.receiptReference],['Referensi lampiran bukti',(child.evidenceFileIds||[]).join(', ')]])if(value)doc.text(`${label}: ${value}`,{lineGap:3});
  for(const item of child.items||[])doc.text([item.owner,item.collyCount,item.collyType,item.goodsType,item.packageWeightKg==null?null:`${item.packageWeightKg} kg/kemasan`].filter(v=>v!=null&&v!=='').join(' '),{lineGap:3});
 }
 if(doc.y>doc.page.height-doc.page.margins.bottom-115)doc.addPage();
 const top=doc.y+24,width=(doc.page.width-doc.page.margins.left-doc.page.margins.right)/3;
 for(const [index,label]of ['SCMU','Sopir','Penerima'].entries()){const left=doc.page.margins.left+index*width;doc.fontSize(10).text(label,left,top,{width,align:'center'});doc.moveTo(left+15,top+65).lineTo(left+width-15,top+65).stroke();}
 doc.end();return done;
}
async function listJourney(tx,journeyId,workId){const parent=await require('./journeys').get(tx,journeyId),ops=operations.state(parent),work=ops.works.find(w=>w.id===workId),history=(work?.dispatches||ops.archivedDispatches||[]).filter(d=>d.workId===workId&&d.journeyId===journeyId);fail(work||history.length,'Bonrate tidak ditemukan.',404);return {data:structuredClone(history)};}
async function getJourney(tx,journeyId,workId,dispatchId){const result=await listJourney(tx,journeyId,workId),snapshot=result.data.find(d=>d.id===dispatchId);fail(snapshot,'Dokumen tidak ditemukan pada pekerjaan ini.',404);return snapshot;}
module.exports={printBill,printJourney,issueBill:retiredIssuance,listBill,getBill,issueJourney:retiredIssuance,listJourney,getJourney,pdf};
