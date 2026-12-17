const {Prisma}=require('@prisma/client');
const {isDeepStrictEqual}=require('node:util');
const {fail,STAFF,audit}=require('./jpt');
const journeys=require('./journeys');
const register=require('./blRegister');
const packing=require('./packingEditor');
const manualEntry=require('./journeyManualEntry');
const {isTrashed}=require('./registerLifecycle');
const {calendarDate}=require('./registerFields');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(o,k)=>Object.hasOwn(o,k);
const JOURNEY=['vesselName','voyageNumber','period','origin','destination','departureDate','arrivalDate','notes','vesselId','voyageId'];
const CONTAINER=['number','seal','size','status','containerType','goodsDescription','destinationAddress','vehicleNumber','driverName','vendorName','notes','plannedDeliveryAt','gateOutAt','strippedAt','emptyReturnedAt','freeTimeUntil'];
function keys(value,allowed,label){fail(object(value),`${label} harus berupa objek.`);fail(Object.keys(value).every(k=>allowed.includes(k)),`${label} berisi kolom yang tidak diizinkan.`);}
function version(value){fail(Number.isSafeInteger(value)&&value>0&&value<=2147483647,'Versi tidak valid.');return value;}
function scopedId(value){fail(value==null||typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=100,'ID B/L tidak valid.');return value??null;}
function input(body){
 keys(body,['version','billId','journey','deadlines','bills','newBills'],'Editor pengiriman');version(body.version);const billId=scopedId(body.billId);
 fail(!billId||!own(body,'journey')&&!own(body,'deadlines')&&!own(body,'newBills'),'Editor satu B/L tidak dapat mengubah pengiriman atau menambah B/L.');
 if(own(body,'journey'))keys(body.journey,JOURNEY,'Pengiriman');
 if(own(body,'deadlines')){keys(body.deadlines,['storageUntil','demurrageFrom','emptyReturnDue'],'Batas waktu');for(const [k,v]of Object.entries(body.deadlines))calendarDate(v,k);}
 fail(Array.isArray(body.bills)&&body.bills.length<=1000,'Daftar B/L tidak valid.');
 const ids=new Set();for(const entry of body.bills){
  keys(entry,['id','version','bill','packing','blPackingDraft'],'B/L');fail(scopedId(entry.id)&&!ids.has(entry.id),'ID B/L harus unik.');ids.add(entry.id);version(entry.version);
  if(own(entry,'bill')){keys(entry.bill,['billNumber','shipperName','consigneeName','containers'],'Isian B/L');if(own(entry.bill,'containers')){fail(Array.isArray(entry.bill.containers),'Kontainer harus berupa daftar.');for(const c of entry.bill.containers)keys(c,CONTAINER,'Kontainer');}}
  if(own(entry,'blPackingDraft'))manualEntry.inputDraft(entry.blPackingDraft,'Rincian barang B/L');
  if(own(entry,'packing')){
   keys(entry.packing,['draft','source','baseRevision','workingSet','replaceInvalid'],'Packing List');fail(entry.packing.replaceInvalid===undefined||typeof entry.packing.replaceInvalid==='boolean','Perintah penggantian PL tidak valid.');fail(own(entry.packing,'baseRevision')&&(entry.packing.baseRevision===null||typeof entry.packing.baseRevision==='string'),'Revisi dasar PL wajib diisi.');
   keys(entry.packing.source,['mode','sessionId','fileId','previewHash','previewVersion'],'Sumber PL');
   fail(entry.packing.workingSet===undefined||['BILL','INDEPENDENT'].includes(entry.packing.workingSet),'Kelompok kerja PL tidak valid.');manualEntry.inputDraft(entry.packing.draft,'Packing List');
  }
 }
 if(own(body,'newBills'))fail(Array.isArray(body.newBills)&&body.newBills.length<=20,'Maksimal 20 B/L baru.');
 return {...body,billId};
}
async function envelope(db,id,billId){
 const row=await journeys.get(db,id),active=row.bills.filter(b=>!isTrashed(b));
 fail(!billId||active.some(b=>b.id===billId),'B/L tidak ditemukan pada pengiriman ini.',404);
 const bills=[];for(const child of active.filter(b=>!billId||b.id===billId))bills.push(register.present(await register.get(db,child.id)));
 // Each B/L is reread with immutable history: the parent list deliberately omits it.
 const {bills:ignored,...journey}=journeys.present({...row,bills:active},false);
 return {journey,deadlines:journeys.deadlineDates(row),legacyDeadlines:active.filter(b=>b.registerData?.operational?.deadlines).map(b=>({billId:b.id,billNumber:b.billNumber||null,deadlines:b.registerData.operational.deadlines})),bills,scope:{billId}};
}
async function read(db,id,{billId}={}){return envelope(db,id,scopedId(billId));}
// A callback-only transaction view is private to this outer Serializable scope.
// It is never exposed as a request option, nor does it initialize a second DB.
function composed(tx){let view;view=new Proxy(tx,{get(target,key){return key==='$transaction'?fn=>fn(view):Reflect.get(target,key);}});return view;}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function editorMetadata(saved){
 if(!object(saved)||!UUID.test(saved.revision)||!object(saved.source))return false;
 const source=saved.source;
 if(source.sessionId!==undefined)return false;
 if(source.mode==='MANUAL'){if(source.fileId!==undefined||source.hash!==undefined||source.name!==undefined)return false;}
 else if(!['PDF','EXCEL'].includes(source.mode)||typeof source.fileId!=='string'||!source.fileId||typeof source.name!=='string'||!source.name||typeof source.hash!=='string'||!/^[a-f0-9]{64}$/.test(source.hash))return false;
 try{return isDeepStrictEqual(packing.normalizeDraft(saved),{sender:saved.sender,groups:saved.groups});}catch{return false;}
}
function legacyPartner(bill){const data=bill.registerData||{};return own(data,'partnerPackingDocument')||own(data,'partnerPacking')||(bill.files||[]).some(f=>f.category==='PACKING_LIST')||(bill.allocations||[]).some(a=>a.packingList?.document?.filename);}
function workingSet(bill){const data=bill.registerData||{};return data.packingEditor?.source?.mode==='EXCEL'||data.templatePackingWorkingSet==='INDEPENDENT'||legacyPartner(bill)||own(data,'packingEditor')&&data.templatePackingWorkingSet!=='BILL'?'INDEPENDENT':'BILL';}
function revisionGuard(bill,entry){
 const data=bill.registerData||{},saved=data.packingEditor,valid=editorMetadata(saved);
 fail(entry.baseRevision===(valid?saved.revision:null),'Revisi PL berubah. Muat ulang sebelum menyimpan.',409);
 const proof=valid&&(bill.history||[]).some(r=>r.action===packing.SAVED&&isDeepStrictEqual(r.snapshot?.packingEditor,saved));
 if(own(data,'packingEditor'))fail(valid&&proof||entry.replaceInvalid===true,'Bukti revisi PL tidak tersedia. Unggah sumber atau reset secara eksplisit.',409);
 if((!valid||!proof)&&entry.source.mode==='MANUAL')fail(!legacyPartner(bill),'Sumber PL mitra lama harus dibaca atau diganti secara eksplisit sebelum menyimpan rincian.',409);
 // A client role is not source authority. Independent details stay independent,
 // including an explicit PDF-to-manual reset; EXCEL is always independent.
 if(entry.source.mode!=='EXCEL')fail(entry.workingSet!=='BILL'||workingSet(bill)!=='INDEPENDENT','Rincian PL independen tidak dapat diubah menjadi rincian B/L.',409);
}
async function patchEvidence(tx,user,id,entry,original){
 if(!own(entry,'blPackingDraft')&&!entry.packing)return;
 const bill=await register.get(tx,id),data={...bill.registerData};
 if(own(entry,'blPackingDraft'))data.detachedBlPackingDraft=manualEntry.inputDraft(entry.blPackingDraft,'Rincian barang B/L');
 if(entry.packing){const mode=entry.packing.source.mode;data.templatePackingWorkingSet=mode==='EXCEL'||workingSet(original)==='INDEPENDENT'?'INDEPENDENT':entry.packing.workingSet??original.registerData?.templatePackingWorkingSet??(own(original.registerData||{},'packingEditor')||mode!=='MANUAL'?'INDEPENDENT':'BILL');}
 if(isDeepStrictEqual(data,bill.registerData))return;
 const result=await tx.seaBill.updateMany({where:{id,version:bill.version},data:{registerData:data,version:{increment:1}}});fail(result.count===1,'B/L berubah. Muat ulang sebelum menyimpan.',409);
 const saved=await register.get(tx,id);await tx.seaBillRevision.create({data:{billId:id,version:saved.version,action:'TEMPLATE_BILL_DETAILS_UPDATED',createdById:user.id,snapshot:{registerData:saved.registerData}}});await audit(tx,user,'TEMPLATE_BILL_DETAILS_UPDATED','JobOrder',bill.jobId,{seaBillId:id});
}
async function write(tx,user,id,body,prepared){
 const view=composed(tx),before=await journeys.get(view,id);journeys.mutable(before,body.version);
 const active=before.bills.filter(b=>!isTrashed(b));const expected=body.billId?active.filter(b=>b.id===body.billId):active;
 if(prepared)fail(!prepared.input.entryKeys.some(key=>before.bills.some(b=>typeof b.registerData?.templateEntryKey==='string'&&b.registerData.templateEntryKey.toLowerCase()===key.toLowerCase())),'ID rincian B/L ini sudah digunakan. Muat ulang pengiriman.',409);
 fail(!body.billId||expected.length===1,'B/L tidak ditemukan pada pengiriman ini.',404);
 fail(expected.length===body.bills.length&&body.bills.every(e=>expected.some(b=>b.id===e.id)),'Keanggotaan B/L berubah. Muat ulang seluruh pengiriman.',409);
 const originals=new Map();for(const entry of body.bills){const bill=await register.get(view,entry.id);fail(bill.journeyId===id&&!isTrashed(bill)&&bill.version===entry.version,'B/L berubah. Muat ulang sebelum menyimpan.',409);originals.set(entry.id,bill);if(entry.bill||entry.packing||own(entry,'blPackingDraft'))await require('./seaBills').getBill(view,bill.jobId,bill.id,bill.version);if(entry.packing)revisionGuard(bill,entry.packing);}
 const fields=body.journey?journeys.normalize(body.journey,before):null;
 const transition=fields&&['vesselName','voyageNumber','destination','vesselId','voyageId'].some(k=>fields[k]!==before[k]&&(fields[k]??null)!==(before[k]??null));
 // Normal B/L service performs lifecycle, operational and revision checks. Only
 // its parent-identity compatibility read sees this explicitly authorized target.
 const childView=transition?new Proxy(view,{get(target,key){if(key!=='shippingJourney')return Reflect.get(target,key);return new Proxy(target.shippingJourney,{get(model,method){if(method!=='findUnique')return Reflect.get(model,method);return async query=>{const row=await model.findUnique(query);return row?.id===id&&!query.include?{...row,...fields}:row;};}});}}):view;
 for(const entry of body.bills){
  const original=originals.get(entry.id);
  // Source sessions and previewVersion are bound to the original version. Save
  // them first, then reread before register edits; never rewrite proof metadata.
  if(entry.packing)await packing.save(view,user,entry.id,{version:original.version,source:entry.packing.source,draft:entry.packing.draft});
  const identity=transition?{vesselName:fields.vesselName,voyageNumber:fields.voyageNumber,portOfDischarge:fields.destination,vesselId:fields.vesselId,voyageId:fields.voyageId,revisionNote:'Koreksi identitas pengiriman kapal.'}:{};
  if(entry.bill||transition){const current=await register.get(view,entry.id);await register.update(childView,user,entry.id,{...identity,...entry.bill,version:current.version});}
  await patchEvidence(view,user,entry.id,entry,original);
  if(entry.packing||entry.bill&&own(entry.bill,'billNumber')&&own(original.registerData||{},'packingEditor'))await packing.verifySavedSource(await register.get(view,entry.id));
 }
 if(body.billId){
  const after=await journeys.get(view,id);
  fail(isDeepStrictEqual(before.data,after.data)&&JOURNEY.filter(k=>k!=='origin').every(k=>isDeepStrictEqual(before[k],after[k])),'Perubahan B/L memengaruhi data bersama. Gunakan editor seluruh pengiriman.',409);
  for(const sibling of active.filter(b=>b.id!==body.billId)){const current=await register.get(view,sibling.id);fail(current.version===sibling.version&&isDeepStrictEqual(current.registerData,sibling.registerData),'Perubahan memengaruhi B/L lain. Gunakan editor seluruh pengiriman.',409);}
 }
 if(body.journey)await journeys.save(view,user,id,{...body.journey,version:(await journeys.get(view,id)).version});
 if(body.deadlines){const row=await journeys.get(view,id);await journeys.saveDeadlines(view,user,id,{version:row.version,deadlines:{...journeys.deadlineDates(row),...body.deadlines}});}
 if(prepared)await manualEntry.appendPrepared(view,user,id,prepared);
 return envelope(view,id,body.billId);
}
async function save(db,user,id,payload){
 fail(STAFF.includes(user?.role),'Hanya staf internal dapat mengubah pengiriman.',403);
 let body,prepared;
 try{body=input(payload);if(body.newBills?.length){const row=await journeys.get(db,id);prepared=await manualEntry.prepareAppend(db,user,{...row,...body.journey},body.newBills);}}
 catch(error){if([400,404,409,410,415,422].includes(error.status))error.templateEditorRejected=true;throw error;}
 let completed=false;
 try{return await db.$transaction(async tx=>{try{return await write(tx,user,id,body,prepared);}catch(error){if([400,404,409,410,415,422].includes(error.status))error.templateEditorRolledBack=true;throw error;}finally{completed=true;}},{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:20000});}
 catch(error){if(completed&&error.templateEditorRolledBack){error.templateEditorRejected=true;delete error.templateEditorRolledBack;}throw error;}
}
module.exports={read,save};
