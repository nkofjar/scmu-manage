const { Prisma } = require('@prisma/client');
const { isDeepStrictEqual } = require('node:util');
const { digest } = require('./canonicalDigest');
const { fail, text, STAFF, audit } = require('./jpt');
const pdfSource = require('./manualEntryBillSource');
const journeys = require('./journeys');
const register = require('./blRegister');
const packing = require('./packingEditor');
const { calendarDate } = require('./registerFields');

const ACTION = 'MANUAL_JOURNEY_ENTRY_COMMITTED';
const ENTITY = 'ManualJourneyEntry';
const MAX_BILLS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JOURNEY = ['vesselName','voyageNumber','period','destination','departureDate','arrivalDate','origin'];
const BILL = ['billNumber','carrierName','vesselName','voyageNumber','portOfLoading','portOfDischarge','shipperName','consigneeName','notes','revisionNote','issueDate','onBoardDate','notifyPartyName','grossWeightKg','registerAmount','register','containers'];
const REGISTER = ['dateMeaning','departureDate','arrivalDate','quantity20','quantity21','quantity40','cargoDescription','partyName','partyText','reference1','reference2','additionalDate1','additionalDate2','additionalNotes','documentPolicy','includeInPackingHeader','billingStatus','pph23Applicable'];
const CONTAINER_DATES = ['plannedDeliveryAt','gateOutAt','strippedAt','emptyReturnedAt','freeTimeUntil'];
const CONTAINER = ['number','seal','size','status','containerType','goodsDescription','destinationAddress','vehicleNumber','driverName','vendorName','notes',...CONTAINER_DATES];
const GROUP = ['recipient','containerNumber','seal','containerType','items'];
const ITEM = ['description','quantity','unit'];
const PARENT_FIELDS = [['vesselName','vesselName'],['voyageNumber','voyageNumber'],['portOfDischarge','destination']];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isUuid = value => typeof value === 'string' && UUID.test(value);
const json = value => JSON.parse(JSON.stringify(value));

class Rejection extends Error {
  constructor(error, prewrite = false) {
    super(error.message, {cause:error});
    this.status = error.status;
    this.existingJourneyId = error.existingJourneyId;
    const source = error.manualEntryUnavailable;
    if (prewrite && source && ['BL','PACKING'].includes(source.kind) && isUuid(source.sessionId)) {
      this.invalidSources = [{kind:source.kind,sessionId:source.sessionId}];
    }
  }
}
function rejectable(error, prewrite = false) {
  const sourceFailure = (error.manualEntryStageError === true || error.editorSourceRetry === true) && [404,409,410,415,422].includes(error.status);
  return sourceFailure || [409,422].includes(error.status) ? new Rejection(error,prewrite) : error;
}

// Only the source-validation phase may authorize dropping a staged attachment.
// Keep foreign sessions and integrity errors attached for explicit operator review.
async function excelSource(tx,user,id) {
  const session = await tx.bLImportSession.findUnique({where:{id}});
  const unavailable = (message,status) => Object.assign(new Error(message), {
    status,editorSourceRetry:true,manualEntryUnavailable:{kind:'PACKING',sessionId:id},
  });
  if (!session) throw unavailable('Pratinjau sumber PL tidak ditemukan. Unggah kembali file.',404);
  const owned = session.createdById === user.id && session.extracted?.kind === 'MANUAL_ENTRY_PACKING';
  if (owned && !(session.expiresAt > new Date())) throw unavailable('Pratinjau sumber PL kedaluwarsa. Unggah kembali file.',410);
  try { return await packing.manualEntryExcel(tx,user,id); }
  catch (error) {
    // This exact shared-reader error means ENOENT, not changed bytes/hash.
    if (owned && error.editorSourceRetry === true && error.status === 409 &&
        error.message === 'File sumber tidak tersedia. Pilih atau unggah ulang sumber.') {
      throw unavailable(error.message,error.status);
    }
    throw error;
  }
}
function checkKeys(value, allowed, label) {
  fail(object(value), `${label} harus berupa objek.`);
  fail(Object.keys(value).every(key => allowed.includes(key)), `${label} berisi kolom yang tidak diizinkan.`);
}
function checkOperationId(operationId) {
  fail(isUuid(operationId), 'ID operasi manual tidak valid.');
}
function inputDraft(draft,label) {
  checkKeys(draft,['sender','groups'],label);
  fail(Array.isArray(draft.groups) && draft.groups.length <= 500, `Kelompok ${label} tidak valid.`);
  for (const group of draft.groups) {
    checkKeys(group,GROUP,`Kelompok ${label}`);
    fail(Array.isArray(group.items) && group.items.length <= 500, `Baris barang ${label} tidak valid.`);
    for (const item of group.items) checkKeys(item,ITEM,`Barang ${label}`);
  }
  return packing.normalizeDraft(draft);
}
function inputOf(body, user) {
  checkKeys(body,['operationId','journey','bills'],'Entri manual');
  checkOperationId(body.operationId);
  checkKeys(body.journey,JOURNEY,'Pengiriman');
  const fields = journeys.normalize(body.journey);
  const origin = Object.hasOwn(body.journey,'origin') ? text(body.journey.origin,'Pelabuhan asal',200,true) : undefined;
  fail(Array.isArray(body.bills) && body.bills.length <= MAX_BILLS, `Entri manual maksimal ${MAX_BILLS} B/L.`);
  const sessions = new Set();
  const stageId = (value,label) => {
    if (value == null) return null;
    fail(isUuid(value), `ID sumber ${label} tidak valid.`);
    fail(!sessions.has(value), 'Sesi sumber hanya dapat digunakan sekali per entri.');
    sessions.add(value);
    return value;
  };
  const bills = body.bills.map((entry,index) => {
    const label = `B/L ${index+1}`;
    checkKeys(entry,['bill','packingList','blSourceSessionId','packingSourceSessionId','blPackingDraft'],label);
    const {bill,packingList} = entry;
    const blSessionId = stageId(entry.blSourceSessionId,label);
    const packingSessionId = stageId(entry.packingSourceSessionId,`PL ${label}`);
    fail(!packingSessionId || packingList !== null, `Isi draf Packing List untuk sumber Excel ${label}.`);
    checkKeys(bill,BILL,label);
    const inherited = {...bill};
    if (origin !== undefined) inherited.portOfLoading = origin;
    if (typeof bill.billNumber === 'string') inherited.billNumber = bill.billNumber.trim();
    for (const [key, parentKey] of PARENT_FIELDS) {
      if (inherited[key] == null || inherited[key] === '') inherited[key] = fields[parentKey];
    }
    for (const key of ['issueDate','onBoardDate']) calendarDate(bill[key],key);
    fail(bill.grossWeightKg == null || ['string','number'].includes(typeof bill.grossWeightKg), 'Gross weight must be a valid number');
    text(bill.revisionNote,'Revision note',2000,true);
    if (Object.hasOwn(bill,'register')) {
      checkKeys(bill.register,REGISTER,`Register ${label}`);
      for (const key of ['includeInPackingHeader','pph23Applicable']) {
        fail(bill.register[key] == null || typeof bill.register[key] === 'boolean', `${key} harus berupa nilai boolean.`);
      }
      for (const key of ['quantity20','quantity21','quantity40']) {
        const value = bill.register[key];
        fail(value == null || Number.isInteger(value) || typeof value === 'string' && (value === '' || /^\d+$/.test(value)), `${key} harus berupa bilangan bulat nonnegatif.`);
      }
    }
    if (Object.hasOwn(bill,'containers')) {
      fail(Array.isArray(bill.containers), `Kontainer ${label} harus berupa daftar.`);
      for (const row of bill.containers) {
        checkKeys(row,CONTAINER,`Kontainer ${label}`);
        text(row.containerType,'Tipe kontainer',100,true);
        for (const key of CONTAINER_DATES) calendarDate(row[key],key);
      }
    }
    const normalized = register.normalizeCreate(inherited,user);
    fail(journeys.compatible(fields,normalized.fields),`${label}: Kapal, voyage, atau tujuan berbeda dengan pengiriman baru.`,409);
    const draft = packingList === null ? null : inputDraft(packingList,`Packing List ${label}`);
    const blPackingDraft = Object.hasOwn(entry,'blPackingDraft') ? inputDraft(entry.blPackingDraft,`rincian PDF ${label}`) : null;
    return {bill:inherited, normalized, draft, blSessionId, packingSessionId, blPackingDraft};
  });
  const {operationId,journey} = body;
  return {operationId,journey,fields,origin,bills,fingerprint:digest({journey,bills:body.bills})};
}

// The existing audit PK is an immutable uniqueness fence scoped to the exact
// authenticated actor and operation. Unlike journey JSON it survives ordinary
// edits (and even an intentional purge) and does not change the public number.
const receiptKey = (actorId,operationId) => `manual-entry:${digest({actorId,operationId})}`;
async function stored(db, actorId, operationId) {
  const id = receiptKey(actorId,operationId);
  const row = await db.activityLog.findUnique({where:{id}});
  if (!row) return null;
  const {fingerprint, receipt} = row.metadata || {};
  fail(row.id === id && row.userId === actorId && row.action === ACTION && row.entity === ENTITY && validReceipt(receipt) && receipt.operationId === operationId && row.entityId === receipt.journeyId && typeof fingerprint === 'string' && /^[0-9a-f]{64}$/.test(fingerprint),'Bukti simpan entri manual tidak dapat diverifikasi.',500);
  return {fingerprint,receipt};
}
function validReceipt(receipt) {
  if (!object(receipt) || Object.keys(receipt).length !== 3 || !isUuid(receipt.operationId) || !isUuid(receipt.journeyId) || !Array.isArray(receipt.bills) || receipt.bills.length > MAX_BILLS) return false;
  const ids = new Set();
  return receipt.bills.every(row=>{
    if (!object(row) || Object.keys(row).length !== 3 || !isUuid(row.id) || ids.has(row.id) || !Number.isSafeInteger(row.version) || row.version <= 0 || (row.packingRevision !== null && !isUuid(row.packingRevision))) return false;
    ids.add(row.id);
    return true;
  });
}
function sameRequest(row, input) {
  if (row.fingerprint !== input.fingerprint) {
    throw new Rejection({status:409,message:'ID operasi ini sudah dipakai untuk data entri manual yang berbeda.'});
  }
  return row.receipt;
}
async function read(db,user,operationId) {
  checkOperationId(operationId);
  const row = await stored(db,user.id,operationId);
  fail(row,'Bukti simpan entri manual belum ditemukan.',404);
  return row.receipt;
}

// A split child is returned as MANUAL_ONLY by the shared splitter. Check its
// actual bytes before the create UI treats it as an eligible attachment.
async function qualifyPdf(db,user,sessionId) {
  fail(isUuid(sessionId), 'ID sumber B/L tidak valid.');
  const proof = await pdfSource.inspect(db,user,sessionId,{qualifySplit:true});
  const session = await pdfSource.sameSource(db,user,proof);
  return {sessionId:session.id};
}

function checkSaved(ok) {
  fail(ok,'Data entri manual yang tersimpan tidak dapat diverifikasi.',500);
}
function checkFile(row,attachment,session,category,id,actorId) {
  checkSaved(isUuid(attachment?.id) && row?.id === attachment.id && row.billId === id && row.uploadedById === actorId &&
    row.category === category && row.contentVersion === 1 && row.filename === session.filename && row.originalName === session.originalName &&
    row.mimeType === session.mimeType && row.size === session.size);
}
const pick = (row, keys) => Object.fromEntries(keys.map(key=>[key,row[key] ?? null]));
function sameValues(saved, expected) {
  return isDeepStrictEqual(json(pick(saved,Object.keys(expected))),json(expected));
}
function billPackingEvidence(bl, draft) {
  if (!draft) return {};
  return bl ? {blSourceData:{...bl.data.blSourceData,packingDraft:draft}} : {detachedBlPackingDraft:draft};
}
async function readCreated(tx, actorId, journeyId, input, children) {
  const saved = await tx.shippingJourney.findUnique({where:{id:journeyId},include:{files:true,bills:{include:{job:true,shipment:true,document:true,files:true,history:true,allocations:true}}}});
  checkSaved(saved?.id === journeyId && saved.createdById === actorId && saved.activeKey === journeys.keyOf(input.fields) && !saved.archivedAt && !saved.deletedAt && sameValues(saved,input.fields));
  checkSaved(saved.files.length === 0 && saved.bills.length === children.length && saved.data?.origin === input.origin);
  const byId = new Map(saved.bills.map(row=>[row.id,row]));
  const receipt = {operationId:input.operationId,journeyId,bills:children.map(({id,version,editor,bl,pl,pdf,excel},index)=>{
    const bill = byId.get(id);
    const {normalized:{fields,ops,registerAmount,billNumber},draft,blPackingDraft} = input.bills[index];
    checkSaved(bill?.journeyId === journeyId && bill.version === version && bill.contentVersion === 1 && bill.internalStatus === 'SEA_UNCHECKED' && bill.releaseStatus === 'SEA_RELEASE_PENDING' && bill.registerIdentity === (billNumber?.toUpperCase() || null));
    checkSaved(bill.job?.id === bill.jobId && bill.job.createdById === actorId && bill.shipment?.id === bill.shipmentId && bill.shipment.jobId === bill.jobId && bill.shipment.createdById === actorId && bill.shipment.status === 'PENDING');
    const doc = bill.document;
    checkSaved(doc?.id === bill.documentId && doc.jobId === bill.jobId && doc.shipmentId === bill.shipmentId && doc.type === 'BILL_OF_LADING' && !doc.customerVisible && bill.files.length === Number(Boolean(bl))+Number(Boolean(pdf?.parent))+Number(Boolean(pl)) && bill.allocations.length === 0);
    const fileOf = proof => bill.files.find(row=>row.id === proof.file.id);
    if (bl) {
      checkFile(fileOf(bl),bl.file,pdf,'DRAFT',id,actorId);
      if (pdf.parent) {
        const original = bl.splitOriginal;
        checkFile(bill.files.find(row=>row.id === original?.id),original,pdf.parent,pdfSource.SPLIT_ORIGINAL,id,actorId);
        checkSaved(original.id !== bl.file.id && original.filename !== pdf.filename && bl.data.blSourceData.splitSource.fileId === original.id);
      } else checkSaved(!bl.splitOriginal);
      checkSaved(doc.status === 'UPLOADED' && !doc.verifiedById && doc.filename === pdf.filename && doc.originalName === pdf.originalName && doc.mimeType === pdf.mimeType && doc.size === pdf.size && doc.uploadedById === actorId);
      const history = bill.history.filter(row=>row.action === 'SEA_FILE_UPLOADED');
      checkSaved(history.length === 1 && history[0].billId === id && history[0].version === version-Number(Boolean(editor)) && history[0].createdById === actorId && history[0].snapshot?.receiptStatus === 'SEA_DRAFT_RECEIVED' && history[0].snapshot?.files?.some(row=>row.id === bl.file.id && row.originalName === pdf.originalName && row.category === 'DRAFT'));
    } else checkSaved(doc.status === 'PENDING' && !doc.filename);
    if (pl) checkFile(fileOf(pl),pl.file,excel,'SUPPORTING',id,actorId);
    const source = pl ? {mode:'EXCEL',fileId:pl.file.id,name:excel.originalName,hash:excel.hash} : {mode:'MANUAL'};
    checkSaved(sameValues(bill,fields) && (bill.registerAmount?.toFixed(2) ?? null) === (registerAmount?.toFixed(2) ?? null));
    checkSaved(draft === null ? editor === null : isUuid(editor?.revision) && isDeepStrictEqual(editor,{revision:editor.revision,source,...draft}));
    checkSaved(isDeepStrictEqual(bill.registerData,json({...ops,workflowVersion:2,...bl?.data,
      ...billPackingEvidence(bl,blPackingDraft),
      ...(editor ? {packingEditor:editor} : {})})));
    if (editor) {
      const revisions = bill.history.filter(row=>row.action === packing.SAVED);
      checkSaved(revisions.length === 1 && revisions[0].billId === id && revisions[0].createdById === actorId && revisions[0].version === version && isDeepStrictEqual(revisions[0].snapshot,{packingEditor:editor,...(pl?{packingEditorFilename:excel.filename}:{})}));
    } else checkSaved(!bill.history.some(row=>row.action === packing.SAVED));
    return {id,version,packingRevision:editor?.revision ?? null};
  })};
  checkSaved(validReceipt(receipt));
  return receipt;
}

async function write(tx,user,input,pdfProofs) {
  const previous = await stored(tx,user.id,input.operationId);
  if (previous) return sameRequest(previous,input);
  let journey, children;
  const sources = [];
  try {
    for (const entry of input.bills) {
      const pdf = entry.blSessionId ? await pdfSource.sameSource(tx,user,pdfProofs.get(entry.blSessionId)) : null;
      const excel = entry.packingSessionId ? await excelSource(tx,user,entry.packingSessionId) : null;
      sources.push({pdf,excel});
    }
  } catch (error) {
    throw rejectable(error,true);
  }
  try {
    journey = await journeys.save(tx,user,null,input.journey,{origin:input.origin});
    children = [];
    for (const [i,{bill,draft,normalized,blPackingDraft}] of input.bills.entries()) {
      const {pdf,excel} = sources[i];
      let created = await register.create(tx,user,bill,{newJourney:journey});
      let bl = null;
      if (pdf) {
        bl = await pdfSource.attach(tx,user,created,pdf,normalized);
        created = bl.bill;
      }
      if (blPackingDraft) {
        // Retain the separate draft without assigning an attachment that was
        // removed, or promoting this draft to the primary PL revision.
        const registerData = {...created.registerData,...billPackingEvidence(bl,blPackingDraft)};
        await tx.seaBill.update({where:{id:created.id},data:{registerData}});
        created = {...created,registerData};
      }
      const pl = excel ? await packing.saveManualEntryExcel(tx,user,created,draft,excel) : null;
      const editor = pl?.editor ?? (draft === null ? null : await packing.saveManualDraft(tx,user,created,draft));
      children.push({id:created.id,version:created.version+(editor ? 1 : 0),editor,bl,pl,pdf,excel});
    }
  } catch (error) {
    // Throw out of the callback: never commit an application-level rejection.
    throw rejectable(error);
  }
  const receipt = await readCreated(tx,user.id,journey.id,input,children);
  await tx.activityLog.create({data:{id:receiptKey(user.id,input.operationId),userId:user.id,action:ACTION,entity:ENTITY,entityId:journey.id,metadata:{fingerprint:input.fingerprint,receipt}}});
  return receipt;
}
async function save(db,user,body) {
  fail(STAFF.includes(user?.role),'Hanya staf internal yang dapat menyimpan entri pengiriman.',403);
  let input;
  try { input = inputOf(body,user); }
  catch (error) { throw rejectable(error); }
  const pdfProofs = new Map();
  if (input.bills.some(entry=>entry.blSessionId)) {
    const previous = await stored(db,user.id,input.operationId);
    if (previous) return sameRequest(previous,input);
    try {
      for (const {blSessionId} of input.bills) if (blSessionId) pdfProofs.set(blSessionId,await pdfSource.inspect(db,user,blSessionId));
      pdfSource.checkUnique([...pdfProofs.values()]);
    } catch (error) {
      const winner = await stored(db,user.id,input.operationId);
      if (winner) return sameRequest(winner,input);
      throw rejectable(error,true);
    }
  }
  let attempted;
  try {
    attempted = await db.$transaction(tx=>write(tx,user,input,pdfProofs),{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:20000});
  } catch (error) {
    if (error.code !== 'P2002' && error.code !== 'P2034') throw error;
    // A concurrent request may have won either the receipt PK or active voyage
    // key. Only read to resolve it; never repeat an uncertain mutation.
    const winner = await stored(db,user.id,input.operationId);
    if (winner) return sameRequest(winner,input);
    const activeKey = journeys.keyOf(input.fields);
    const existing = activeKey && await db.shippingJourney.findUnique({where:{activeKey},select:{id:true}});
    if (existing) {
      // The winner may have committed between the two reads; its voyage is
      // not evidence of rejection if it also committed our operation receipt.
      const committed = await stored(db,user.id,input.operationId);
      if (committed) return sameRequest(committed,input);
      throw new Rejection({status:409,message:'Pengiriman kapal/voyage/periode/tujuan ini sudah ada. Buka pengiriman tersebut untuk menambahkan B/L.',existingJourneyId:existing.id});
    }
    if (error.code === 'P2002' && Array.isArray(error.meta?.target) && error.meta.target.includes('registerIdentity')) {
      throw new Rejection({status:409,message:'This BL number is already registered'});
    }
    throw error;
  }
  const persisted = await stored(db,user.id,input.operationId);
  checkSaved(persisted && isDeepStrictEqual(attempted,sameRequest(persisted,input)));
  return persisted.receipt;
}
function rejection(error) {
  if (!(error instanceof Rejection)) return null;
  const {status,message,existingJourneyId,invalidSources} = error;
  return {status,body:{manualEntryRejected:true,message,...(existingJourneyId ? {existingJourneyId} : {}),
    ...(invalidSources ? {invalidSources} : {})}};
}

// Internal composition for the saved whole-journey editor. Normal public
// create validation and actor/source proofs remain the sole write authority.
async function prepareAppend(db,user,journey,bills) {
  const fields=Object.fromEntries(JOURNEY.map(k=>[k,k==='origin'?(Object.hasOwn(journey,'origin')?journey.origin:journey.data?.origin):journey[k] instanceof Date?journey[k].toISOString():journey[k]]));
  fail(Array.isArray(bills)&&bills.every(object),'Daftar B/L baru tidak valid.');
  const entryKeys=bills.map(entry=>entry.clientKey);
  fail(entryKeys.every(isUuid),'ID rincian B/L baru tidak valid.');
  fail(new Set(entryKeys.map(k=>k.toLowerCase())).size===entryKeys.length,'ID rincian B/L baru harus unik.');
  const entries=bills.map(({clientKey,...entry})=>entry);
  const input=inputOf({operationId:require('node:crypto').randomUUID(),journey:fields,bills:entries},user);
  input.entryKeys=entryKeys;
  const proofs=new Map();
  for(const entry of input.bills)if(entry.blSessionId)proofs.set(entry.blSessionId,await pdfSource.inspect(db,user,entry.blSessionId));
  pdfSource.checkUnique([...proofs.values()]);
  return {input,proofs};
}
async function appendPrepared(tx,user,journeyId,{input,proofs}) {
  const journey=await journeys.get(tx,journeyId);journeys.mutable(journey);
  fail(!(input.entryKeys||[]).some(key=>journey.bills.some(b=>b.registerData?.templateEntryKey?.toLowerCase()===key.toLowerCase())),'ID rincian B/L ini sudah digunakan. Muat ulang pengiriman.',409);
  const sources=[];
  // Resolve every source again before the first new graph write.
  for(const entry of input.bills)sources.push({pdf:entry.blSessionId?await pdfSource.sameSource(tx,user,proofs.get(entry.blSessionId)):null,excel:entry.packingSessionId?await excelSource(tx,user,entry.packingSessionId):null});
  const ids=[];
  for(const [i,entry]of input.bills.entries()) {
    const {bill,draft,normalized,blPackingDraft}=entry,{pdf,excel}=sources[i];
    // Existing parents must take the normal assignment path. It acquires a
    // blank identity and checks activeKey; reread it for every sibling append.
    const parent=await journeys.get(tx,journeyId);journeys.mutable(parent);
    const inherited={...bill,journeyId,vesselId:parent.vesselId??null,voyageId:parent.voyageId??null};
    for(const [key,parentKey]of PARENT_FIELDS)if(!inherited[key])inherited[key]=parent[parentKey];
    let created=await register.create(tx,user,inherited),bl=null;
    if(pdf){bl=await pdfSource.attach(tx,user,created,pdf,normalized);created=bl.bill;}
    if(blPackingDraft) {
      const registerData={...created.registerData,...billPackingEvidence(bl,blPackingDraft)};
      await tx.seaBill.update({where:{id:created.id},data:{registerData}});created={...created,registerData};
    }
    const pl=excel?await packing.saveManualEntryExcel(tx,user,created,draft,excel):null;
    const editor=pl?.editor??(draft===null?null:await packing.saveManualDraft(tx,user,created,draft));
    const current=await register.get(tx,created.id);
    checkSaved(current.journeyId===journeyId&&current.jobId===created.jobId&&current.shipmentId===created.shipmentId&&current.documentId===created.documentId&&current.version===created.version+Number(Boolean(editor)));
    if(editor)checkSaved(isDeepStrictEqual(current.registerData.packingEditor,editor)&&current.history.some(r=>r.action===packing.SAVED&&isDeepStrictEqual(r.snapshot.packingEditor,editor)));
    const registerData={...current.registerData,templatePackingWorkingSet:excel?'INDEPENDENT':'BILL',...(input.entryKeys?.[i]?{templateEntryKey:input.entryKeys[i]}:{})};
    const patched=await tx.seaBill.updateMany({where:{id:current.id,version:current.version},data:{registerData,version:{increment:1}}});
    checkSaved(patched.count===1);
    const saved=await register.get(tx,current.id);
    checkSaved(isDeepStrictEqual(saved.registerData,registerData));
    await tx.seaBillRevision.create({data:{billId:current.id,version:saved.version,action:'TEMPLATE_BILL_DETAILS_UPDATED',createdById:user.id,snapshot:{registerData}}});
    await audit(tx,user,'TEMPLATE_BILL_DETAILS_UPDATED','JobOrder',current.jobId,{seaBillId:current.id});
    ids.push(current.id);
  }
  return ids;
}
module.exports = {read,save,rejection,qualifyPdf,inputDraft,prepareAppend,appendPrepared};
