const {fail,integer,text}=require('./jpt');
const workspace=require('./blWorkspace');
const {canonical}=require('./packingImport');
const optional=(v,label,max=500)=>text(typeof v==='string'?v.trim():v,label,max,true);
function summary(entries){
 const units=[...new Set(entries.map(e=>e.unit))];
 return {quantity:entries.length&&units.length===1&&units[0]&&entries.every(e=>e.quantity!=null)?entries.reduce((n,e)=>n+e.quantity,0):null,unit:entries.length&&units.length===1?units[0]:null};
}
function groupCount(g){return summary(g.dataLevel==='SUMMARY'?[{quantity:g.summaryPackages,unit:g.packageUnit}]:g.items.map(i=>({quantity:i.packages,unit:i.packageUnit||null})));}
function review(bill,containers){
 const automatic=bill.registerData?.partnerPackingAuto;
 if(automatic){
  fail(automatic.status==='MATCHED',`B/L ${bill.billNumber}: PL mitra perlu perhatian. Cocokkan otomatis atau perbaiki sumber: ${(automatic.issues||[]).join(' ')}`,409);
  fail(automatic.basisHash===require('./partnerPackingAuto').basis(bill)&&bill.files?.some(f=>f.id===automatic.sourceFileId&&f.category==='PACKING_LIST'&&f.filename),`B/L ${bill.billNumber}: pencocokan PL mitra sudah berubah. Cocokkan otomatis kembali sebelum membuat PL gabungan.`,409);
 }
 fail(new Set(containers.map(c=>canonical(c.number))).size===containers.length,'Nomor kontainer duplikat / pemetaan ambigu dalam satu B/L.',409);
 const packing=workspace.operationalOf(bill).packing,warnings=[],mapped=new Map(),files=partnerFiles(bill).filter(f=>f.filename),ids=packing.sourceFileIds||[];
 const warn=message=>warnings.push(`B/L ${bill.billNumber}: ${message}`);
 if(files.length&&packing.status==='CONFIRMED'&&!packing.groups.length)warn('PL mitra dikonfirmasi tetapi rincian belum lengkap / belum dipetakan.');
 if(files.length&&packing.status!=='CONFIRMED')warn('PL mitra belum dikonfirmasi; gunakan B/L / manual sampai sumber diperiksa.');
 const invalid=new Map(),seen=new Set();
 for(const [index,raw] of (files.length?packing.groups:[]).entries()){
  const key=canonical(raw.containerNumber),container=containers.find(c=>canonical(c.number)===key);
  if(!container){warn('Kelompok PL mitra belum dipetakan ke kontainer B/L ini.');continue;}
  let normalized;
  try{
   fail(!raw.id||!seen.has(raw.id),'ID kelompok PL mitra duplikat.',409);if(raw.id)seen.add(raw.id);
   fail(new Set((raw.items||[]).map(i=>i.id).filter(Boolean)).size===(raw.items||[]).filter(i=>i.id).length,'ID barang PL mitra duplikat.',409);
   fail(packing.status==='CONFIRMED','PL mitra belum dikonfirmasi.',409);
   const file=files.find(f=>f.id===raw.sourceFileId);
   fail(file&&ids.includes(file.id),'Berkas sumber PL mitra tidak lengkap.',409);
   fail(file.scope?.type!=='SHARED'||packing.scopeConfirmed===true,'Pemetaan sumber bersama belum dikonfirmasi.',409);
   fail(raw.dataLevel==='SUMMARY'||raw.items?.length,'Rincian PL mitra belum lengkap.',409);
   normalized=workspace.packingGroup({...raw,id:raw.id||`group-${index}`,items:(raw.items||[]).map((i,n)=>({...i,id:i.id||`item-${index}-${n}`}))},index,bill,ids,true);
  }catch(error){if(!error.status||error.status<400||error.status>=500)throw error;const message=`B/L ${bill.billNumber}, kontainer ${container.number}: ${error.message}`;warnings.push(message);invalid.set(key,[...(invalid.get(key)||[]),message]);continue;}
  if(raw.dataLevel==='SUMMARY'&&!raw.packageUnit)normalized.packageUnit=null;
  mapped.set(key,[...(mapped.get(key)||[]),normalized]);
 }
 let manual=null;
 if(!files.length&&bill.registerData?.manualPacking?.status==='CONFIRMED'){
  manual=require('./manualPacking').normalize(bill.registerData.manualPacking,bill);
  // Summary normalization has a legacy KOLI default; output must preserve unknown units.
  manual.groups.forEach((group,index)=>{const raw=bill.registerData.manualPacking.groups[index];if(group.dataLevel==='SUMMARY'&&!raw.packageUnit)group.packageUnit=null;});
  for(const group of manual.groups)fail(group.containerNumber&&containers.some(c=>canonical(c.number)===canonical(group.containerNumber)),'PL manual: petakan setiap kelompok ke kontainer B/L ini sebelum membuat PL.',409);
 }
 return {packing,files,mapped,invalid,warnings,manual};
}
function row(bill,container,containers,edit,reviewed,options={}){
 if(bill.registerData?.partnerPackingAuto){
  fail(!edit.sourceType||['AUTO','PARTNER_PL'].includes(edit.sourceType),'PL otomatis wajib menggunakan sumber mitra yang cocok, bukan B/L / manual.',409);
  // Echoed config is checked against derived source values below.
 }
 const key=canonical(container.number),groups=reviewed.mapped.get(key)||[],issues=[...(reviewed.invalid.get(key)||[])],ready=groups.length>0&&!issues.length;
 fail(edit.sourceType==null||['AUTO','PARTNER_PL','BL_MANUAL'].includes(edit.sourceType),'Pilih sumber kontainer yang valid.');
 const sourceType=!edit.sourceType||edit.sourceType==='AUTO'?(ready?'PARTNER_PL':'BL_MANUAL'):edit.sourceType;
 fail(sourceType!=='PARTNER_PL'||ready,'Sumber PL mitra belum dikonfirmasi atau pemetaan kontainer tidak lengkap.',409);
 if(sourceType==='BL_MANUAL'&&ready)issues.push('PL mitra tersedia; B/L / manual dipilih secara eksplisit, bukan tambahan ke total PL.');
 // Source-document conflicts survive a switch to partner cargo; neither seal is rewritten.
 const cargoSeals=[...String(container.goodsDescription||'').matchAll(/\(\s*SEAL\s*:\s*([^)]*?)\s*\)/gi)].map(match=>match[1].trim()).filter(Boolean);
 for(const seal of new Set(cargoSeals))if(container.seal&&canonical(seal)!==canonical(container.seal))issues.push(`Konflik segel kolom B/L dan uraian muatan: ${container.seal} / ${seal}. Segel sumber dipertahankan; periksa dokumen asli sebelum operasi.`);
 const cargo=require('./blRegister').normalize({},bill);
 const acceptedGroup=sourceType==='BL_MANUAL'&&cargo.cargoMappingAcceptance?cargo.cargoGroups.find(g=>g.containerNumbers.includes(container.number)):null;
 let description,quantity,unit,recipients,sources;
 if(sourceType==='PARTNER_PL'){
  recipients=groups.map(g=>({name:g.recipientName,address:g.recipientAddress,phone:g.recipientPhone,notes:g.notes,...(g.instructions!==undefined?{instructions:g.instructions}:{}),...groupCount(g)}));
  ({quantity,unit}=summary(recipients));
  description=[...new Set(groups.flatMap(g=>g.dataLevel==='SUMMARY'?[g.goodsSummary]:g.items.map(i=>i.description)).filter(Boolean))].join('; ')||null;
  sources=[...new Set(groups.map(g=>g.sourceFileId))].map(id=>{const file=reviewed.files.find(f=>f.id===id);return {id:file.id,billId:bill.id,containerNumber:container.number,filename:file.filename,name:file.originalName,category:file.category,number:file.externalNumber||null,date:file.documentDate?new Date(file.documentDate).toISOString():null,scope:file.scope||null,sourceIdentity:reviewed.packing.sourceIdentity||null,groups:groups.filter(g=>g.sourceFileId===id)};});
  const identity=reviewed.packing.sourceIdentity||{};
  for(const [field,label] of [['vesselName','kapal'],['voyageNumber','voyage'],['billNumber','nomor B/L']])if(identity[field]&&bill[field]&&canonical(identity[field])!==canonical(bill[field]))issues.push(`Konflik ${label} B/L dan PL mitra: ${bill[field]} / ${identity[field]}. Identitas sumber dipertahankan; periksa sebelum operasi.`);
  const seals=[...new Set(groups.map(g=>g.sealNumber).filter(Boolean))];
  if(seals.length>1||seals.some(s=>container.seal&&canonical(s)!==canonical(container.seal)))issues.push('Konflik segel B/L dan PL mitra: '+[container.seal,...seals].filter(Boolean).join(' / ')+'. Segel sumber dipertahankan; periksa sebelum operasi.');
  if(groups.some(g=>g.size&&container.size&&g.size!==container.size))issues.push('Konflik ukuran kontainer B/L dan PL mitra.');
 }else{
  const manualGroups=(reviewed.manual?.groups||[]).filter(g=>canonical(g.containerNumber)===key);
  if(manualGroups.length){
   recipients=manualGroups.map(g=>({name:g.recipientName,address:g.recipientAddress,phone:g.recipientPhone,notes:g.notes,instructions:g.instructions||null,...groupCount(g)}));
   ({quantity,unit}=summary(recipients));
   description=manualGroups.flatMap(g=>g.dataLevel==='SUMMARY'?[g.goodsSummary]:(g.items||[]).map(i=>[i.description,i.packages==null?null:`${i.packages}${i.packageUnit?' '+i.packageUnit:''}`].filter(Boolean).join(' | '))).filter(Boolean).join('\n')||null;
   if(manualGroups.length===1&&manualGroups[0].items.length===1)description=manualGroups[0].items[0].description;
   sources=[{billId:bill.id,billNumber:bill.billNumber,containerNumber:container.number,category:'MANUAL',manual:{basis:reviewed.manual.basis,recordedAt:bill.registerData.manualPacking.recordedAt||null,recordedById:bill.registerData.manualPacking.recordedById||null},sourceFileIds:reviewed.manual.sourceFileIds,groups:manualGroups}];
   for(const [field,value] of Object.entries({description,quantity,unit}))if(Object.hasOwn(edit,field))fail((edit[field]??null)===(value??null),'Rincian manual tersimpan berubah; perbarui sumber manual sebelum membuat PL.',409);
  }else{
  const supplied=Object.hasOwn(edit,'quantity'),blank=edit.quantity==null||typeof edit.quantity==='string'&&!edit.quantity.trim();
  fail(blank||typeof edit.quantity==='number'||typeof edit.quantity==='string'&&/^\d+$/.test(edit.quantity.trim()),'Isi jumlah kemasan berupa bilangan bulat.');
  const declaredUnit=optional(bill.packageUnit||bill.registerData?.register?.packageUnit,'Satuan B/L',30)?.toUpperCase()||null;
  quantity=supplied?(blank?null:integer(edit.quantity,'Jumlah kemasan',0,1000000)):containers.length===1&&declaredUnit&&Number.isInteger(bill.packages)?bill.packages:null;
  unit=optional(edit.unit,'Satuan',30)?.toUpperCase()||(!supplied?declaredUnit:null);
  fail(options.allowIncomplete||quantity==null||unit,'Isi satuan untuk jumlah barang.');
  const sourceDescription=container.goodsDescription||acceptedGroup?.description||bill.registerData?.register?.cargoDescription||null;
  // Replay configs echo derived text; only an actual edit is subject to the print override limit.
  description=edit.description===sourceDescription?sourceDescription:optional(edit.description,'Uraian cetak')||sourceDescription;
  recipients=[{name:bill.consigneeName||null,address:null,phone:null,notes:null,quantity,unit}];
  sources=[{billId:bill.id,billNumber:bill.billNumber,containerNumber:container.number,category:'BILL_OF_LADING',contentVersion:bill.contentVersion||null,description:container.goodsDescription||bill.registerData?.register?.cargoDescription||null,declaredPackages:bill.packages??null,declaredUnit,seal:container.seal||null}];
 }
 if(bill.registerData?.partnerPackingAuto){
  fail(sourceType==='PARTNER_PL','Pemetaan PL otomatis tidak lengkap. Cocokkan otomatis kembali.',409);
  for(const [field,value] of Object.entries({description,quantity,unit}))if(Object.hasOwn(edit,field))fail((edit[field]??null)===(value??null),'Jumlah, satuan dan uraian PL otomatis mengikuti dokumen mitra.',409);
 }
 }
 const rawWeight=Object.fromEntries(['sourceWeight','sourceWeightUnit','sourceWeightBasis'].filter(key=>Object.hasOwn(container,key)).map(key=>[key,container[key]]));
 const weight=sourceType==='BL_MANUAL'?rawWeight:Object.keys(rawWeight).length?{blSourceWeight:rawWeight}:{};
 return {...weight,...(acceptedGroup?{cargoMappingGroupId:acceptedGroup.id}:{}),sourceType,sourceStatus:sourceType==='PARTNER_PL'?'CONFIRMED':ready?'MANUAL_SELECTED':reviewed.files.length?'PARTNER_INCOMPLETE':'BL_MANUAL',sourceWarnings:issues,description,quantity,unit,recipients,sources};
}
const partnerFiles=bill=>[...(bill.files||[]).filter(file=>file.category==='PACKING_LIST'),...(bill.allocations||[]).flatMap(allocation=>allocation.packingList?.document?.filename?[{...allocation.packingList.document,category:'PACKING_LIST',source:'LINKED_PACKING',packingListId:allocation.packingListId}]:[])];
// Register reads intentionally project only the legacy document filename.
const linkedSources=bill=>partnerFiles(bill).filter(file=>file.source==='LINKED_PACKING').map(file=>({packingListId:file.packingListId??null,filename:file.filename})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
const hasPartnerMetadata=bill=>['partnerPackingAuto','partnerPackingDocument'].some(key=>Object.hasOwn(bill.registerData||{},key));
// A source document is a complete PL, not an allocation against B/L containers.
function documentRecord(bill,index=0){
 const document=bill.registerData?.partnerPackingDocument;
 if(!document){fail(!hasPartnerMetadata(bill),'PL mitra tersimpan: baca ulang sumber untuk membuat dokumen PL.',409);return null;}
 require('./partnerPackingAuto').verifyDetails(bill);
 const file=bill.files.find(f=>f.id===document.sourceFileId),header=document.sourceHeader||{};
 const sender=header.senderName||header.shipperName||header.partnerName||null;
 const groups=[...document.groups,...document.containers.filter(c=>!document.groups.some(g=>canonical(g.containerNumber)===canonical(c.number||c.containerNumber))).map(c=>({containerNumber:c.number||c.containerNumber,sealNumber:c.seal,size:c.size,items:[]}))];
 const rows=groups.map((group,n)=>{
  const container=(document.containers||[]).find(c=>canonical(c.number||c.containerNumber)===canonical(group.containerNumber))||{};
  const {quantity,unit}=groupCount({...group,items:group.items||[]});
  const description=group.dataLevel==='SUMMARY'?group.goodsSummary||null:(group.items||[]).map(i=>[i.description,(group.items||[]).length>1&&i.packages!=null?`${i.packages}${i.packageUnit?' '+i.packageUnit:''}`:null].filter(Boolean).join(' | ')).filter(Boolean).join('\n')||null;
  const recipient=group.recipientName||header.recipientName||header.consigneeName||null;
  return {key:`${bill.id}:PL:${n}`,number:group.containerNumber||container.number||null,seal:group.sealNumber||container.seal||null,size:group.size||container.size||null,containerType:group.containerType||container.containerType||null,sourceDescription:description,description,quantity,unit,sourceType:'PARTNER_PL',sourceStatus:document.status,sourceWarnings:[...(document.issues||[])],sender,recipient,recipients:[{name:recipient,address:group.recipientAddress||null,phone:group.recipientPhone||null,notes:group.notes||null,instructions:group.instructions||null,quantity,unit}],sources:[{id:file.id,billId:bill.id,billNumber:bill.billNumber,sourceHash:document.sourceHash,filename:file.filename,name:file.originalName||null,category:'PACKING_LIST',sourceHeader:header,groups:[group]}],notes:null,order:n};
 });
 return {billId:bill.id,billNumber:bill.billNumber,version:bill.version,sourceFileId:document.sourceFileId,sourceHash:document.sourceHash,sourceDocument:document,sourceSender:sender,sourceRecipient:header.recipientName||header.consigneeName||null,sender,recipient:header.recipientName||header.consigneeName||rows[0]?.recipient||null,order:index,rows};
}
const hasEditor=bill=>Object.hasOwn(bill.registerData||{},'packingEditor');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const nullableText=value=>value===null||typeof value==='string';
const editorGroupFields=['recipient','containerNumber','seal','containerType'];
function editorRecord(bill,index=0){
 if(!hasEditor(bill))return null;
 const editor=bill.registerData.packingEditor;
 const validItem=item=>object(item)&&nullableText(item.description)&&nullableText(item.unit)&&(item.quantity===null||Number.isFinite(item.quantity)&&item.quantity>=0&&item.quantity<=Number.MAX_SAFE_INTEGER);
 const validGroup=group=>object(group)&&editorGroupFields.every(field=>nullableText(group[field]))&&Array.isArray(group.items)&&group.items.every(validItem);
 fail(object(editor)&&typeof editor.revision==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(editor.revision)
  &&nullableText(editor.sender)&&object(editor.source)&&['EXCEL','PDF','MANUAL'].includes(editor.source.mode)
  &&['fileId','name','hash'].every(field=>!Object.hasOwn(editor.source,field)||typeof editor.source[field]==='string'&&editor.source[field].trim())
  &&Array.isArray(editor.groups)&&editor.groups.every(validGroup),`B/L ${bill.billNumber}: Rincian editor Packing List tersimpan tidak valid. Perbaiki di editor.`,409);
 const source={mode:editor.source.mode,...Object.fromEntries(['fileId','name','hash'].filter(field=>Object.hasOwn(editor.source,field)).map(field=>[field,editor.source[field]]))};
 const sender=editor.sender,issues=[];
 if(!sender?.trim())issues.push('Lengkapi pengirim.');
 if(!editor.groups.length)issues.push('Isi kelompok kontainer dan rincian barang.');
 const groups=editor.groups.map((group,index)=>{
  const {recipient,containerNumber,seal,containerType}=group,items=group.items.map(({description,quantity,unit})=>({description,quantity,unit}));
  const missing=[!recipient?.trim()?'penerima':null,!containerNumber?.trim()?'nomor kontainer':null,!seal?.trim()?'segel':null,!containerType?.trim()?'tipe kontainer':null,!items.length?'rincian barang':null,items.some(i=>!i.description?.trim())?'uraian barang':null,items.some(i=>i.quantity==null)?'jumlah barang':null,items.some(i=>!i.unit?.trim())?'satuan barang':null].filter(Boolean);
  if(missing.length)issues.push(`Kelompok ${index+1}: lengkapi ${missing.join(', ')}.`);
  return {recipient,containerNumber,seal,containerType,items};
 });
 const status=issues.length?'PARTIAL':'READY',recipient=groups[0]?.recipient??null;
 const rows=groups.map((group,order)=>{
  // An item owns its quantity and unit; no container/package total is inferred.
  // The text projection also serves older preview and HTML print consumers.
  const description=group.items.map(item=>[item.description,item.quantity==null?item.unit:`${item.quantity}${item.unit?.trim()?' '+item.unit:''}`].filter(value=>value?.trim()).join(' | ')).filter(Boolean).join('\n')||null;
  return {key:`${bill.id}:EDITOR:${order}`,number:group.containerNumber,seal:group.seal,size:null,containerType:group.containerType,items:group.items,sourceDescription:description,description,quantity:null,unit:null,sourceType:'PACKING_EDITOR',sourceStatus:status,sourceWarnings:[],sender,recipient:group.recipient,recipients:[{name:group.recipient,quantity:null,unit:null}],sources:[{id:source.fileId??null,billId:bill.id,billNumber:bill.billNumber,name:source.name??null,sourceHash:source.hash??null,category:'PACKING_EDITOR',mode:source.mode,revision:editor.revision,groups:[group]}],notes:null,order};
 });
 return {billId:bill.id,billNumber:bill.billNumber,version:bill.version,editorRevision:editor.revision,sourceFileId:source.fileId??null,sourceHash:source.hash??null,sourceDocument:{revision:editor.revision,source,sender,groups,status,issues},sourceSender:sender,sourceRecipient:recipient,sender,recipient,order:index,rows};
}
module.exports={review,row,documentRecord,editorRecord,hasEditor,hasPartnerMetadata,partnerFiles,linkedSources};
