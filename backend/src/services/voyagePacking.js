const {createHash,randomUUID}=require('node:crypto'),ExcelJS=require('exceljs');
const {isDeepStrictEqual}=require('node:util');
const {fail,text,integer,audit}=require('./jpt'),register=require('./blRegister'),sea=require('./seaBills'),{calendarDate}=require('./registerFields');
const sources=require('./voyagePackingSources'),{verifySavedSource}=require('./packingEditor');
const {MAX_BILLS,MAX_CONTAINER_ROWS}=require('../../../shared/voyagePackingLimits.json');
const CATEGORY='INTERNAL_PACKING_RECAP',kind='VOYAGE_PACKING';
const optional=(v,label,max=250)=>text(typeof v==='string'?v.trim():v,label,max,true);
const canonical=v=>String(v||'').toUpperCase().replace(/^(?:KM|MV|KMP|VOY|VOYAGE|V)[.\s]+/,'').replace(/[^A-Z0-9]/g,'');
const fingerprint=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const deadlineKeys=['etaDate','storageUntil','demurrageFrom','emptyReturnDue'];
const journeyScope=journey=>journey?{...Object.fromEntries(['id','vesselName','voyageNumber','vesselId','voyageId','period','destination','departureDate','arrivalDate','notes'].map(key=>[key,journey[key]??null])),deadlines:Object.fromEntries(deadlineKeys.map(key=>[key,journey.data?.deadlines?.[key]??null]))}:null;
const scheduleDate=value=>calendarDate(value instanceof Date?value.toISOString():value);
function schedule(journey,input){
 const source=journey?{departureDate:journey.departureDate,arrivalDate:journey.arrivalDate,...require('./journeys').deadlineDates(journey)}:input;
 return Object.fromEntries(['departureDate','arrivalDate',...deadlineKeys].map(key=>[key,scheduleDate(source[key])]));
}
const activeBills=bills=>bills.filter(bill=>!require('./registerLifecycle').isTrashed(bill)&&!bill.deletedAt&&!bill.archivedAt&&!bill.registerData?.archivedAt);
const packingSource=packing=>Object.fromEntries(['status','sourceFileIds','groups','scopeConfirmed','comparisonBasis','sourceIdentity'].map(key=>[key,packing[key]??null]));
const linkedSources=bills=>bills.filter(bill=>!sources.hasEditor(bill)).flatMap(bill=>sources.linkedSources(bill).map(source=>({billId:bill.id,...source})));
function assertEditorFields(edit,source,fields){
 for(const field of fields)if(Object.hasOwn(edit,field))fail(isDeepStrictEqual(edit[field]??null,source[field]??null),'Identitas dan rincian cetak mengikuti editor Packing List.',409);
}
function sourceSignature(journey,bills){
 const ordered=[...bills].sort((a,b)=>a.id.localeCompare(b.id)),scope=require('./documentScope');
 const references=ordered.flatMap(bill=>require('./journeys').billDocumentFiles(bill).flatMap(file=>[{filename:file.filename,bill:{id:bill.id,billNumber:bill.billNumber}},...(file.scope?.billIds||[]).map((id,index)=>({filename:file.filename,bill:{id,billNumber:file.scope.billNumbers?.[index]||null}}))]));
 const records=ordered.map(original=>{
  if(sources.hasEditor(original))return {id:original.id,journeyId:original.journeyId??null,vesselName:original.vesselName??null,voyageNumber:original.voyageNumber??null,voyageId:original.voyageId??null,period:original.voyage?.period??original.registerData?.period??null,portOfDischarge:original.portOfDischarge??null,document:sources.editorRecord(original)};
  // Rebuild scope from source ownership, not transient annotations on API reads.
  const bill={...original,files:(original.files||[]).map(file=>scope.metadata(original,file,references))};
  if(sources.hasPartnerMetadata(bill))return {id:bill.id,version:bill.version,billNumber:bill.billNumber,document:sources.documentRecord(bill)};
  const containers=register.normalize({},bill).containers,reviewed=sources.review(bill,containers);
  return {id:bill.id,version:bill.version,contentVersion:bill.contentVersion??null,billNumber:bill.billNumber,journeyId:bill.journeyId??null,vesselName:bill.vesselName??null,voyageNumber:bill.voyageNumber??null,voyageId:bill.voyageId??null,period:bill.registerData?.period??null,declaredPackages:bill.packages??null,cargoGroups:bill.registerData?.cargoGroups??null,cargoMappingAcceptance:bill.registerData?.cargoMappingAcceptance??null,declaredUnit:bill.packageUnit||bill.registerData?.register?.packageUnit||null,cargoDescription:bill.registerData?.register?.cargoDescription??null,portOfDischarge:bill.portOfDischarge??null,sender:bill.shipperName??null,recipient:bill.consigneeName??null,packing:packingSource(reviewed.packing),warnings:reviewed.warnings,files:reviewed.files.map(file=>({id:file.id,filename:file.filename,name:file.originalName??null,number:file.externalNumber??null,date:file.documentDate?new Date(file.documentDate).toISOString():null,scope:file.scope})),rows:containers.map(container=>({container,...sources.row(bill,container,containers,{},reviewed)}))};
 });
 const linked=linkedSources(ordered);
 return fingerprint({journey:journeyScope(journey),records,...(linked.length?{linkedSources:linked}:{})});
}
function outputStatus(journey){
 const pointer=journey.data?.voyagePacking;
 if(!pointer?.filename)return {outputStatus:'DRAFT',savedAt:null};
 const bills=activeBills(journey.bills||[]);
 const ids=pointer.billIds||[],savedAt=pointer.generatedAt||null;
 const complete=ids.length>0&&new Set(ids).size===ids.length&&ids.length===bills.length&&bills.every(bill=>ids.includes(bill.id)&&bill.files?.some(file=>file.filename===pointer.filename&&file.category===CATEGORY));
 // Legacy pointers prove publication, but cannot prove that current sources match.
 if(!complete||!pointer.sourceSignature)return {outputStatus:'CHANGED',savedAt};
 try{return {outputStatus:sourceSignature(journey,bills)===pointer.sourceSignature?'SAVED':'CHANGED',savedAt};}
 catch(error){if(!error.status||error.status<400||error.status>=500)throw error;return {outputStatus:'CHANGED',savedAt};}
}
const missing=value=>value==null||typeof value==='string'&&!value.trim();
const billLabel=bill=>bill.billNumber?.trim()?`B/L ${bill.billNumber}`:`B/L ${bill.registerNumber||bill.billId||bill.id} (nomor belum diisi)`;
// The editor currently reports both proof and byte failures as 409. Only the
// explicit byte failures can be printed as draft; do not treat proof failures as missing facts.
const editorByteFailures=new Set([
 'File sumber tidak tersedia. Pilih atau unggah ulang sumber.',
 'File sumber PL berubah. Pilih atau unggah ulang sumber.',
]);
async function read(tx,body,{allowDraft=false,current=false,reviewedNumber}={}){
 const tolerant=allowDraft===true,checkCompleteness=tolerant||current===true;
 const documentScope=body.outputScope??'VOYAGE';fail(['BILL','VOYAGE'].includes(documentScope),'Pilih lingkup dokumen PL yang valid.');
 const selection=body.selection;fail(documentScope!=='BILL'||selection?.length===1,'Pilih tepat satu B/L untuk dokumen PL B/L.');fail(Array.isArray(selection)&&selection.length&&selection.length<=MAX_BILLS&&selection.every(r=>r&&typeof r.id==='string'&&Number.isInteger(r.version)&&r.version>0)&&new Set(selection.map(r=>r.id)).size===selection.length,`Pilih 1 sampai ${MAX_BILLS} B/L beserta versi terbaru.`);
 const blockingIssues=[],blockingBillIds=new Set(),issues=[],used=new Set(),warnings=[];
 const block=(billId,message,code)=>{
  if(billId)blockingBillIds.add(billId);
  blockingIssues.push(message);
  if(tolerant)issues.push({code,billId,message});
 };
 const bills=[];for(const r of [...selection].sort((a,b)=>a.id.localeCompare(b.id))){
  const bill=await register.get(tx,r.id);await sea.getBill(tx,bill.jobId,bill.id,r.version);
  fail(!bill.archivedAt&&!bill.registerData?.archivedAt,'Pengiriman arsip hanya baca.',409);
  if(checkCompleteness)fail(bill.version===r.version,'Sea document changed; reload before saving',409);
  if(!tolerant)fail(bill.billNumber,'Lengkapi nomor B/L sebelum membuat rekap dari B/L.');
  if(checkCompleteness&&missing(bill.billNumber))block(bill.id,`${billLabel(bill)}: lengkapi nomor B/L.`, 'MISSING_BILL_NUMBER');
  bills.push(bill);
 }
 fail(!bills.some(b=>b.journeyId)||new Set(bills.map(b=>b.journeyId)).size===1,'Pilih B/L dalam pengiriman yang sama.');
 const first=bills[0];fail(tolerant||first.journeyId||first.vesselName&&first.voyageNumber,'Lengkapi kapal dan voyage pada pengiriman.');
 fail(bills.every(b=>!b.deletedAt&&!require('./registerLifecycle').isTrashed(b)),'B/L di Sampah hanya baca.',409);
 const journey=first.journeyId?await tx.shippingJourney.findUnique({where:{id:first.journeyId},include:{bills:{include:{files:true,allocations:register.include.allocations}}}}):null;
 if(first.journeyId){
  fail(journey,'Pengiriman tidak ditemukan.',404);require('./journeys').mutable(journey);fail(bills.every(b=>(!sources.hasEditor(b)&&b.registerData?.partnerPackingDocument)||require('./journeys').compatible(journey,b)),'Identitas B/L berbeda dengan pengiriman.',409);
  // Independent/editor voyage publication is all-active, not a client-controlled subset.
  const active=activeBills(journey.bills);fail(bills.every(b=>active.some(member=>member.id===b.id)),'B/L bukan anggota aktif pengiriman ini. Muat ulang.',409);const automatic=active.some(b=>sources.hasEditor(b)||sources.hasPartnerMetadata(b)||sources.partnerFiles(b).length);
  if(automatic&&documentScope==='VOYAGE')fail(active.length===bills.length&&active.every(b=>bills.some(selected=>selected.id===b.id)),'Pilih seluruh B/L aktif pada pengiriman untuk PL gabungan otomatis.',409);
 }
 // The editor owns the published rows, but cannot publish without its proven original.
 // Keep partner validation unchanged for B/Ls that do not have an editor revision.
 const editorRecords=new Map(),unavailableEditors=new Set(),partnerSourceIssues=new Map();
 for(const [index,bill] of bills.entries()){
  if(sources.hasEditor(bill)){
   const record=sources.editorRecord(bill,index); // Malformed editor data still fails closed.
   let issue;
   const prefix=`B/L ${bill.billNumber}: `;
   try{await verifySavedSource(bill);}catch(error){
    if(error.status!==409)throw error;
    issue=error.message.startsWith(prefix)?error.message.slice(prefix.length):error.message;
    if(tolerant&&!editorByteFailures.has(issue))throw error;
   }
   if(issue){
    const {sourceDocument}=record;
    sourceDocument.status='PARTIAL';sourceDocument.issues.push(issue);
    for(const row of record.rows)row.sourceStatus='PARTIAL';
   }
   editorRecords.set(bill.id,record);
   if(issue)unavailableEditors.add(bill.id);
  }else if(bill.registerData?.partnerPackingAuto||bill.registerData?.partnerPackingDocument){
   if(tolerant){
    const file=bill.files?.find(f=>f.id===bill.registerData.partnerPackingDocument?.sourceFileId);
    fail(!file?.billId||file.billId===bill.id,`${billLabel(bill)}: sumber PL mitra bukan milik B/L ini.`,409);
   }
   try{await require('./partnerPackingAuto').verifySource(bill);}catch(error){if(error.code!=='PARTNER_PL_ORIGINAL_UNVERIFIED')throw error;partnerSourceIssues.set(bill.id,error.message);}
  }
 }
 const editorFirst=bills.some(sources.hasEditor),sourceFirst=editorFirst||bills.some(b=>b.registerData?.partnerPackingDocument);
 fail(!editorFirst||documentScope!=='VOYAGE'||journey,'Pilih pengiriman kapal untuk membuat PL gabungan dari editor.',409);
 const voyageIds=[...new Set([journey?.voyageId,...bills.map(b=>b.voyageId)].filter(Boolean))],masterPeriods=[];
 for(const id of voyageIds){const voyage=await tx.voyage.findUnique({where:{id}});fail(voyage,'Periode voyage tidak ditemukan.',404);masterPeriods.push(voyage.period);}
 const knownPeriods=[...new Set([journey?.period,...masterPeriods,...bills.map(b=>b.voyage?.period||b.registerData?.period)].filter(Boolean))];fail(knownPeriods.length<=1,'Pilih periode voyage yang sama.');
 const scopeFields=[['vesselName','kapal','MISSING_VESSEL'],['voyageNumber','voyage','MISSING_VOYAGE']];
 const strictScope=scopeFields.every(([field])=>bills.every(b=>canonical(b[field])===canonical(first[field])));
 // Blanks are not conflicting identities inside a proven journey. Independent
 // partner documents retain the same administrative-identity exception as above.
 if(tolerant&&journey){
  const {vesselKey,voyageKey}=require('./vessels');
  const scoped=sourceFirst?bills.filter(b=>sources.hasEditor(b)||!b.registerData?.partnerPackingDocument):bills;
  for(const [field] of scopeFields){
   const key=sourceFirst?(field==='vesselName'?vesselKey:voyageKey):canonical;
   fail(new Set(scoped.filter(b=>!missing(b[field])).map(b=>key(b[field]))).size<=1,'Pilih B/L pada kapal dan voyage yang sama.');
  }
 }else fail(sourceFirst&&journey||strictScope,'Pilih B/L pada kapal dan voyage yang sama.');
 if(checkCompleteness){
  // Unlinked multi-B/L selection still needs explicit matching identities.
  fail(journey||bills.length===1||bills.every(b=>scopeFields.every(([field])=>!missing(b[field]))),'Pilih pengiriman yang sama jika kapal atau voyage belum lengkap.');
  const identity=journey||first;
  const issueBillId=documentScope==='BILL'&&!journey?first.id:null;
  for(const [field,label,code] of scopeFields){
   if(missing(identity[field]))block(issueBillId,`Lengkapi ${label} pada pengiriman.`,code);
   else if(journey&&!sourceFirst&&(!strictScope||missing(first[field])))for(const bill of bills.filter(b=>missing(b[field]))){
    block(bill.id,`${billLabel(bill)}: lengkapi ${label} pada B/L.`,code);
   }
  }
 }
 const periods=[...new Set(bills.map(b=>b.voyageId).filter(Boolean))];fail(periods.length<=1,'Pilih periode voyage yang sama.');
 const input=body.config||{};fail(typeof input==='object'&&!Array.isArray(input),'Isi konfigurasi rekap yang valid.');const edits=input.records||[],rowEdits=input.rows||[];fail(Array.isArray(edits)&&edits.length<=MAX_BILLS,`Isi maksimal ${MAX_BILLS} kelompok B/L yang valid.`);fail(Array.isArray(rowEdits)&&rowEdits.length<=MAX_CONTAINER_ROWS,`Isi maksimal ${MAX_CONTAINER_ROWS} baris kontainer yang valid.`);
 fail(edits.every(r=>r&&typeof r==='object'&&!Array.isArray(r))&&rowEdits.every(r=>r&&typeof r==='object'&&!Array.isArray(r)),'Isi kelompok dan kontainer yang valid.');
 fail(new Set(edits.map(r=>r.billId)).size===edits.length&&edits.every(r=>bills.some(b=>b.id===r.billId)),'Pilihan kelompok B/L tidak valid.');
 const records=bills.map((bill,index)=>{
  const edit=edits.find(r=>r.billId===bill.id)||{},editor=sources.hasEditor(bill);
  const document=editor?editorRecords.get(bill.id):sources.documentRecord(bill,index);
  if(document){
   if(editor)assertEditorFields(edit,document,['sender','recipient']);
   else for(const field of ['sender','recipient'])if(Object.hasOwn(edit,field))fail((edit[field]??null)===(document[field]??null),'Identitas cetak mengikuti sumber PL mitra.',409);
   for(const row of document.rows){
    const override=rowEdits.find(r=>r.key===row.key)||{};
    const cargo=['description','quantity','unit','sourceType'];
    if(editor)assertEditorFields(override,row,[...cargo,'number','seal','size','containerType','items','sourceDescription','recipients','sources','sender','recipient']);
    else for(const field of cargo)if(Object.hasOwn(override,field))fail((override[field]??null)===(row[field]??null),'Rincian cetak mengikuti sumber PL mitra.',409);
    used.add(row.key);
   }
   const label=tolerant?billLabel(bill):`B/L ${bill.billNumber}`;
   if(partnerSourceIssues.has(bill.id))block(bill.id,`${label}: ${partnerSourceIssues.get(bill.id)}`,'PARTNER_SOURCE_UNAVAILABLE');
   if(document.sourceDocument.status!=='READY')block(bill.id,`${label}: PL ${document.sourceDocument.status}. ${(document.sourceDocument.issues||[]).join(' ')}`,unavailableEditors.has(bill.id)?'EDITOR_SOURCE_UNAVAILABLE':'INCOMPLETE_PACKING_SOURCE');
   return document;
  }
  if(sources.partnerFiles(bill).length){block(bill.id,`${tolerant?billLabel(bill):`B/L ${bill.billNumber}`}: PL mitra belum dibaca. Unggah atau baca ulang sumber.`,'PARTNER_SOURCE_UNREAD');return {billId:bill.id,billNumber:bill.billNumber,version:bill.version,order:index,rows:[],sender:null,recipient:null};}
  const normalized=register.normalize({},bill),source=normalized.containers;
  if(!source.length){const message=tolerant?`${billLabel(bill)}: isi kontainer.`:'Isi kontainer pada B/L '+bill.billNumber+'.';fail(tolerant||editorFirst,message);block(bill.id,message,'MISSING_CONTAINER_ROWS');}
  const reviewed=sources.review(bill,source);warnings.push(...reviewed.warnings);
  const rows=source.map((c,i)=>{const key=bill.id+':'+c.number;fail(!used.has(key),'Nomor kontainer duplikat dalam satu B/L.');used.add(key);const r=rowEdits.find(r=>r.key===key)||{},derived=sources.row(bill,c,source,r,reviewed,{allowIncomplete:tolerant||sourceFirst||documentScope==='BILL'});warnings.push(...derived.sourceWarnings.map(w=>`B/L ${bill.billNumber}, kontainer ${c.number}: ${w}`));return {key,number:c.number,seal:c.seal||null,size:c.size||null,...(c.containerType||c.sourceType?{containerType:c.containerType||c.sourceType}:{}),sourceDescription:c.goodsDescription||null,...derived,notes:optional(r.notes,'Catatan kontainer',500),order:r.order==null?i:integer(r.order,'Urutan',0,1000)};}).sort((a,b)=>a.order-b.order||a.key.localeCompare(b.key));
  return {billId:bill.id,billNumber:bill.billNumber,version:bill.version,...(normalized.cargoMappingAcceptance?{cargoMappingAcceptance:normalized.cargoMappingAcceptance}:{}),...(normalized.cargoGroups!==undefined?{cargoGroups:normalized.cargoGroups}:{}),sourceSender:bill.shipperName||null,sourceRecipient:bill.consigneeName||null,sender:optional(edit.sender,'Pengirim cetak')||bill.shipperName?.trim()||null,recipient:optional(edit.recipient,'Penerima / tujuan lapangan')||bill.consigneeName?.trim()||null,order:edit.order==null?index:integer(edit.order,'Urutan B/L',0,1000),rows};
 }).sort((a,b)=>a.order-b.order||(a.billNumber??'').localeCompare(b.billNumber??''));
 fail(used.size<=MAX_CONTAINER_ROWS&&rowEdits.every(r=>used.has(r.key))&&new Set(rowEdits.map(r=>r.key)).size===rowEdits.length,`Pilih maksimal ${MAX_CONTAINER_ROWS} kontainer yang valid.`);
 // Legacy read-only voyage projections can still represent incomplete cargo.
 // Current previews and publication require actionable cargo facts.
 if(checkCompleteness||sourceFirst||documentScope==='BILL')for(const record of records)if(!record.sourceDocument)for(const row of record.rows){
  const manualGroups=(row.sources||[]).filter(s=>s.category==='MANUAL').flatMap(s=>s.groups||[]);
  const facts=manualGroups.length?manualGroups.flatMap(g=>g.dataLevel==='SUMMARY'?[{quantity:g.summaryPackages,unit:g.packageUnit,description:g.goodsSummary,recipient:g.recipientName}]:(g.items||[]).map(i=>({quantity:i.packages,unit:i.packageUnit,description:i.description,recipient:g.recipientName}))):[{quantity:row.quantity,unit:row.unit,description:row.description,recipient:record.recipient}];
  const missing=[facts.some(f=>f.quantity==null)?'jumlah':null,facts.some(f=>!f.unit)?'satuan':null,facts.some(f=>!f.description?.trim())?'uraian':null,facts.some(f=>!f.recipient?.trim())?'penerima':null].filter(Boolean);
  if(missing.length){
   const label=tolerant?billLabel(record):`B/L ${record.billNumber}`;
   block(record.billId,`${label}, kontainer ${row.number}: lengkapi ${missing.join(', ')} pada B/L / rincian manual.`,'INCOMPLETE_CARGO_ROW');
  }
 }
 warnings.push(...blockingIssues);
 const identities=new Map();for(const record of records)for(const row of record.rows){const key=canonical(row.number),others=identities.get(key)||[];for(const other of others)if(row.seal&&other.seal&&canonical(row.seal)!==canonical(other.seal))warnings.push(`Konflik segel kontainer ${row.number} antar B/L: ${other.billNumber} (${other.seal}) / ${record.billNumber} (${row.seal}). Identitas sumber dipertahankan.`);identities.set(key,[...others,{billNumber:record.billNumber,seal:row.seal}]);}
 // Group presentation only; source records, cargo groups and acceptance audits stay per B/L.
 const recipients=new Map(),documents=new Set();let editorContainerCount=0;
 const presented=records.flatMap(record=>{
  if(!record.sourceDocument)return [record];
  if(record.editorRevision){
   editorContainerCount+=new Set(record.rows.map(row=>recipientKey(row.number)).filter(Boolean)).size;
   return record.rows.map(row=>({...record,sender:row.sender,recipient:row.recipient,rows:[{...row,sourceBillIds:[record.billId],sourceBillNumbers:[record.billNumber],sourceFileIds:record.sourceFileId?[record.sourceFileId]:[]}]}));
  }
  if(documents.has(record.sourceHash))return [];documents.add(record.sourceHash);
  const origins=records.filter(r=>!r.editorRevision&&r.sourceHash===record.sourceHash),sourceBillIds=origins.map(r=>r.billId),sourceBillNumbers=origins.map(r=>r.billNumber);
  return record.rows.map(row=>({...record,sender:row.sender,recipient:row.recipient,originRecords:origins,rows:[{...row,sourceBillIds,sourceBillNumbers,sourceFileIds:origins.map(r=>r.sourceFileId),sources:origins.flatMap(origin=>origin.rows[row.order]?.sources||[])}]}));
 });
 for(const record of presented){
  const recipient=recipientKey(record.recipient),sender=recipientKey(record.sender);
  const recipientId=JSON.stringify(recipient?['NAME',recipient]:['UNKNOWN',record.billId]);
  if(!recipients.has(recipientId))recipients.set(recipientId,new Map());
  const senders=recipients.get(recipientId),senderId=JSON.stringify(sender?['NAME',sender]:['UNKNOWN',record.billId]);
  if(!senders.has(senderId))senders.set(senderId,{key:editorFirst?JSON.stringify([recipientId,senderId]):record.billId,billId:record.billId,billIds:[],sender:record.sender,recipient:record.recipient,billNumbers:[],rows:[]});
  const group=senders.get(senderId);for(const origin of record.originRecords||[record]){if(!group.billIds.includes(origin.billId))group.billIds.push(origin.billId);if(!group.billNumbers.includes(origin.billNumber))group.billNumbers.push(origin.billNumber);}
  group.rows.push(...record.rows.map(row=>({...row,billId:record.billId,billNumber:record.billNumber})));
 }
 const groups=[...recipients.values()].flatMap(senders=>[...senders.values()]);
 // Keep the legacy single-record projection, never label a merged group with one B/L's audit.
 for(const group of groups)if(group.billIds.length===1){const record=records.find(r=>r.billId===group.billId);if(record.cargoMappingAcceptance)group.cargoMappingAcceptance=record.cargoMappingAcceptance;if(record.cargoGroups!==undefined)group.cargoGroups=record.cargoGroups;}else delete group.billId;
 const containerCount=editorContainerCount+presented.reduce((count,r)=>count+(r.sourceDocument?0:r.rows.length),0)+[...documents].reduce((count,hash)=>count+new Set(records.find(r=>!r.editorRevision&&r.sourceHash===hash).rows.map(row=>row.number||row.key)).size,0);
 const draft=blockingIssues.length>0,orderedSelection=records.map(r=>({id:r.billId,version:r.version}));
 const defaultNumber=()=>checkCompleteness&&draft
  ?`RPL-KAPAL-${fingerprint({documentScope,selection:orderedSelection}).slice(0,8).toUpperCase()}`
  :`RPL-KAPAL-${new Date().getUTCFullYear()}-${randomUUID().slice(0,8).toUpperCase()}`;
 const masthead=(field,label,max)=>{
  if(journey&&checkCompleteness&&missing(journey[field]))return journey[field]??null;
  if(sourceFirst&&journey)return journey[field];
  return editorFirst?first[field]:optional(input[field],label,max)||first[field];
 };
 const data={kind,documentScope,sourceFirst,draft,blockingIssues,journeyId:first.journeyId||null,period:knownPeriods[0]||null,journeyScope:journeyScope(journey),journeyBillIds:journey?activeBills(journey.bills).map(bill=>bill.id).sort():null,warnings,number:optional(input.number,'Nomor rekap',100)||reviewedNumber||defaultNumber(),title:optional(input.title,'Judul cetak',100)||'PACKING LIST KANTOR C',vesselName:masthead('vesselName','Kapal cetak',200),voyageNumber:masthead('voyageNumber','Voyage cetak',100),...schedule(journey,input),notes:optional(input.notes,'Catatan rekap',2000),records,groups,containerCount,selection:orderedSelection,notice:'Rekap utama perjalanan berdasarkan PL mitra yang diperiksa dan/atau B/L / manual. Bukan bukti verifikasi atau izin pelepasan barang.'};
 const linked=linkedSources(bills);if(linked.length)data.linkedSources=linked;
 if(issues.length)data.issues=issues;
 data.fingerprint=fingerprint(data);
 // Correction-link IDs are derived from blockers without changing legacy fingerprints.
 if(blockingBillIds.size)data.blockingBillIds=[...blockingBillIds].sort();
 return {bills,data};
}
function configOf(data){const editable=data.records.filter(r=>!r.editorRevision);return {number:data.number,title:data.title,vesselName:data.vesselName,voyageNumber:data.voyageNumber,departureDate:data.departureDate,arrivalDate:data.arrivalDate,etaDate:data.etaDate,storageUntil:data.storageUntil,demurrageFrom:data.demurrageFrom,emptyReturnDue:data.emptyReturnDue,notes:data.notes,records:editable.map(r=>({billId:r.billId,sender:r.sender,recipient:r.recipient,order:r.order})),rows:editable.flatMap(r=>r.rows.map(c=>({key:c.key,sourceType:c.sourceType,description:c.description,quantity:c.quantity,unit:c.unit,notes:c.notes,order:c.order})))};}
async function save(tx,user,body,file,expected){
 fail(body.confirmed===true,'Periksa pilihan B/L, periode voyage, dan isi cetakan.');
 // Recheck the submitted inputs, not generated rows that could turn inferred facts into overrides.
 const {bills,data}=await read(tx,{selection:body.selection,outputScope:body.outputScope??expected.documentScope??'VOYAGE',config:body.config},{allowDraft:true,reviewedNumber:expected.number});
 fail(!data.draft,'PL masih draf: '+data.blockingIssues.join(' '),409);
 fail(data.fingerprint===body.fingerprint&&data.fingerprint===expected.fingerprint,'Data berubah. Buat pratinjau rekap ulang.',409);
 const snapshot=JSON.parse(JSON.stringify({...data,generatedAt:new Date().toISOString(),generatedById:user.id,generatedByName:user.name||user.id}));
 for(const bill of bills){const row=await tx.seaBillFile.create({data:{billId:bill.id,category:CATEGORY,contentVersion:bill.contentVersion,...file,uploadedById:user.id,note:'Rekap Packing List kapal; '+data.number}});await tx.seaBill.update({where:{id:bill.id},data:{registerData:{...bill.registerData,[data.documentScope==='BILL'?'billPacking':'voyagePacking']:{filename:file.filename,number:data.number}},version:{increment:1}}});await audit(tx,user,'VOYAGE_PACKING_CREATED','JobOrder',bill.jobId,{seaBillId:bill.id,fileId:row.id,snapshot});}
 if(data.journeyId&&data.documentScope==='VOYAGE'){const journey=await tx.shippingJourney.findUnique({where:{id:data.journeyId}});require('./journeys').mutable(journey);await tx.shippingJourney.update({where:{id:data.journeyId},data:{data:{...journey.data,voyagePacking:{filename:file.filename,number:data.number,fingerprint:data.fingerprint,sourceSignature:sourceSignature(journey,await Promise.all(bills.map(b=>register.get(tx,b.id)))),billIds:bills.map(b=>b.id),generatedAt:snapshot.generatedAt,generatedById:user.id}},version:{increment:1}}});}
 return snapshot;
}
async function savedSnapshot(tx,billId,fileId){const bill=await register.get(tx,billId),file=bill.files.find(f=>f.id===fileId&&f.category===CATEGORY);fail(file,'Pilih rekap kapal yang tersimpan.',404);const logs=await tx.activityLog.findMany({where:{entity:'JobOrder',entityId:bill.jobId,action:'VOYAGE_PACKING_CREATED',AND:[{metadata:{path:['seaBillId'],equals:billId}},{metadata:{path:['fileId'],equals:fileId}}]},orderBy:{createdAt:'desc'},take:1});const log=logs.find(l=>l.metadata?.fileId===fileId&&l.metadata?.seaBillId===billId);fail(log?.metadata?.snapshot?.kind===kind,'Snapshot rekap kapal tidak ditemukan.',404);return log.metadata.snapshot;}
function pages(data){return data.groups.flatMap(g=>Array.from({length:Math.max(1,Math.ceil(g.rows.length/24))},(_,i)=>({...g,rows:g.rows.slice(i*24,(i+1)*24).map(row=>({...row,headerRecipient:g.recipient})),continued:i>0,offset:i*24})));}
const date=v=>v?new Date(v).toISOString().slice(0,10):'';
const recipientKey=value=>String(value||'').trim().replace(/\s+/g,' ').toUpperCase();
const weightText=c=>c.sourceWeight==null?'':`${c.sourceWeightBasis==='GROSS'?'Berat kotor':'Berat sumber'}: ${c.sourceWeight}${c.sourceWeightUnit==='KG'?' KG':' (satuan tidak tercantum)'}`;
function cargoParts(c){
 const value=[c.containerType?'Tipe: '+c.containerType:null,c.description,weightText(c),c.quantity==null?'':`${c.quantity} ${c.unit||''}`.trim(),...(c.recipients||[]).map(r=>[(c.recipients.length===1&&recipientKey(c.headerRecipient)&&recipientKey(r.name)===recipientKey(c.headerRecipient))?'':r.name,r.address,r.phone,r.notes,r.instructions,r.quantity==null?'':`${r.quantity} ${r.unit||''}`.trim()].filter(Boolean).join(' | ')),c.notes].filter(Boolean).join('\n');
 const lines=value.split('\n').flatMap(line=>Array.from({length:Math.max(1,Math.ceil(line.length/25))},(_,i)=>line.slice(i*25,(i+1)*25)));
 return Array.from({length:Math.ceil(lines.length/24)},(_,i)=>lines.slice(i*24,(i+1)*24).join('\n'));
}
function editorItemsSheet(book,data){
 const records=data.records.filter(record=>record.editorRevision);
 if(!records.length)return;
 const sheet=book.addWorksheet('Barang PL');
 sheet.columns=['B/L','Kontainer','Uraian barang','Jumlah barang','Satuan','Penerima','ID B/L','ID Berkas','Sumber','Revisi'].map(header=>({header,width:24}));
 for(const record of records)for(const row of record.rows)for(const item of row.items){
  sheet.addRow([record.billNumber,row.number,item.description,item.quantity,item.unit,row.recipient,record.billId,record.sourceFileId,record.sourceDocument.source.mode,record.editorRevision]);
 }
 sheet.views=[{state:'frozen',ySplit:1}];
}
async function workbook(data){const book=new ExcelJS.Workbook();book.creator='PT SCMU';
 const groups=data.groups.map(g=>({...g,rows:g.rows.map(c=>({...c,cargo:cargoParts({...c,headerRecipient:g.recipient}).join('\n')}))}));
 const notice=data.notice==='Rekap utama perjalanan berdasarkan PL mitra yang diperiksa dan/atau B/L / manual. Bukan bukti verifikasi atau izin pelepasan barang.'?'Rekap perjalanan. Bukan bukti verifikasi atau izin pelepasan barang.':data.notice;
 const warnings=(data.warnings||[]).filter(w=>!/(?:PL mitra belum dikonfirmasi; gunakan B\/L \/ manual sampai sumber diperiksa\.|PL mitra tersedia; B\/L \/ manual dipilih secara eksplisit, bukan tambahan ke total PL\.)$/.test(w));
 const printTitle=data.draft?`DRAF — ${data.title||'PACKING LIST KANTOR C'}`:data.title;
 const printed=require('./packingFieldOutput').photoSheet(book,'Packing List Kapal',{...data,title:printTitle,printNotes:[...data.records.flatMap(r=>(r.cargoGroups||[]).map(g=>`B/L ${r.billNumber} | Kelompok muatan: ${g.containerCount} x ${g.containerType||'—'} | ${g.description||''}${g.sourceWeight==null?'':` | Berat kelompok: ${g.sourceWeight}${g.sourceWeightUnit?' '+g.sourceWeightUnit:''}`} | ${r.cargoMappingAcceptance?'Pencocokan diterima admin berdasarkan tipe dan jumlah pada B/L: '+g.containerNumbers.join(', '):'Ringkasan sumber B/L; bukan alokasi per kontainer.'}`)),...warnings.map(w=>'PERHATIAN: '+w),data.notes?'CATATAN: '+data.notes:null,notice]},groups,data);
 if(data.draft)printed.headerFooter.oddFooter='&LDRAF | PT SCMU&C&P / &N';
 editorItemsSheet(book,data);
 const details=book.addWorksheet('Sumber B-L');details.columns=['B/L','Kontainer','Segel sumber','Ukuran','Uraian sumber','Uraian cetak','Jumlah kemasan','Satuan','Pengirim sumber','Penerima sumber','Pengirim cetak','Tujuan cetak','Catatan','Jenis sumber','Status sumber','Peringatan','Berkas sumber','Segel PL mitra','Penerima PL mitra','Tipe kontainer sumber','Berat sumber','Satuan berat sumber','Dasar berat sumber','Asal berat sumber'].map(header=>({header,width:25}));for(const r of data.records)for(const c of r.rows)details.addRow([r.billNumber,c.number,c.seal,c.size,c.sourceDescription,c.description,c.quantity,c.unit,r.sourceSender,r.editorRevision?c.recipient:r.sourceRecipient,r.sender,r.editorRevision?c.recipient:r.recipient,c.notes,c.sourceType,c.sourceStatus,(c.sourceWarnings||[]).join('; '),(c.sources||[]).map(s=>s.name||s.billNumber).join('; '),(c.sources||[]).flatMap(s=>(s.groups||[]).map(g=>g.sealNumber)).filter(Boolean).join('; '),(c.recipients||[]).map(r=>[r.name,r.address,r.phone,r.notes,r.instructions].filter(Boolean).join(' | ')).join('; '),c.containerType,c.blSourceWeight?.sourceWeight??c.sourceWeight,c.blSourceWeight?c.blSourceWeight.sourceWeightUnit:c.sourceWeightUnit,c.blSourceWeight?.sourceWeightBasis??c.sourceWeightBasis,(c.blSourceWeight||c.sourceWeight!=null)?'BILL_OF_LADING':null]);const cargo=book.addWorksheet('Kelompok muatan B-L');cargo.columns=['B/L','ID kelompok','Tipe kontainer','Jumlah kontainer','Uraian sumber','Berat sumber','Satuan berat sumber','Kandidat kontainer (bukan alokasi)','Status pemetaan','Dasar penerimaan','Diterima oleh','Diterima pada'].map(header=>({header,width:25}));for(const record of data.records)for(const group of record.cargoGroups||[])cargo.addRow([record.billNumber,group.id,group.containerType,group.containerCount,group.description,group.sourceWeight,group.sourceWeightUnit,group.containerNumbers.join('; '),group.mappingStatus,record.cargoMappingAcceptance?.basis,record.cargoMappingAcceptance?.acceptedById,record.cargoMappingAcceptance?.acceptedAt]);details.views=[{state:'frozen',ySplit:1}];return book;}
const available=bill=>Boolean(bill.registerData?.voyagePacking?.filename&&bill.files?.some(f=>f.filename===bill.registerData.voyagePacking.filename&&f.category===CATEGORY));
module.exports={CATEGORY,kind,available,outputStatus,read,save,savedSnapshot,configOf,pages,workbook};
