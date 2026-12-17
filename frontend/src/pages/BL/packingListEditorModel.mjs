import { packingDate, packingEscape, packingMasthead, packingPhotoDocument } from './packingPhotoPrint.mjs';
import { isRegisterArchived } from './registerModel.mjs';

export const packingModes = ['EXCEL', 'PDF', 'MANUAL'];
const billCategories = new Set(['DRAFT', 'FINAL', 'LEGACY']);
const sourceMime = {PDF:'application/pdf', EXCEL:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
const sourceExtension = {PDF:/\.pdf$/i, EXCEL:/\.xlsx$/i};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha256 = /^[0-9a-f]{64}$/;
const isText = value => typeof value === 'string' && Boolean(value.trim());
const nullableText = value => value === null || typeof value === 'string';
const isUuid = value => typeof value === 'string' && uuid.test(value);
const isHash = value => typeof value === 'string' && sha256.test(value);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeString = value => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const list = value => Array.isArray(value) ? value : [];
const present = object => Object.values(object).some(Boolean);
export const emptyItem = () => ({ description:'', quantity:'', unit:'' });
export const emptyGroup = () => ({ recipient:'', containerNumber:'', seal:'', containerType:'', items:[emptyItem()] });
const textKeys = (row, keys, transform = safeString) => Object.fromEntries(keys.map(key => [key, transform(row?.[key])]));
const groupKeys = ['recipient','containerNumber','seal','containerType'];
const itemKeys = ['description','quantity','unit'];
const toEditor = rows => rows.length ? rows : [emptyGroup()];
const toEditorItems = rows => rows.length ? rows : [emptyItem()];
const decimal = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
const optionalText = value => safeString(value).trim() || null;

export function editableDraft(input) {
  return { sender:safeString(input?.sender), groups:toEditor(list(input?.groups).map(group => ({
    ...textKeys(group, groupKeys), items:toEditorItems(list(group?.items).map(item => textKeys(item, itemKeys))),
  }))) };
}

// A shared recipient is not a container key; duplicate names are not item keys.
export function fillPackingDraftBlanks(current, incoming) {
  const key = value => optionalText(value)?.toUpperCase();
  const blank = (row, keys) => keys.every(field => !optionalText(row[field]));
  const compatible = (a,b,keys) => keys.every(field => !key(a[field]) || !key(b[field]) || key(a[field]) === key(b[field]));
  const fill = (a,b,keys) => ({...a,...Object.fromEntries(keys.filter(field => !optionalText(a[field])).map(field => [field,b[field]]))});
  const rows = (base, source, identity, matches, isEmpty, merge) => {
    const result = [...base], used = new Set();
    for (const item of source) {
      const id = key(item[identity]);
      const candidates = id ? base.flatMap((row,index) => key(row[identity])===id ? [index] : []) : [];
      const exact = candidates.length===1 && source.filter(row => key(row[identity])===id).length===1 ? candidates[0] : -1;
      const index = exact>=0 && !used.has(exact) && matches(base[exact],item) ? exact : base.findIndex((row,i)=>!used.has(i)&&isEmpty(row));
      if (index<0) result.push(item);
      else { used.add(index); result[index]=merge(base[index],item); }
    }
    return result;
  };
  const empty = group => blank(group,groupKeys) && group.items.every(item => blank(item,itemKeys));
  return {...fill(current,incoming,['sender']),groups:rows(current.groups,incoming.groups.filter(group=>!empty(group)),
    'containerNumber',(a,b)=>compatible(a,b,groupKeys),empty,(a,b)=>({...fill(a,b,groupKeys),
      items:rows(a.items,b.items.filter(item=>!blank(item,itemKeys)),'description',
        (x,y)=>compatible(x,y,['unit']),item=>blank(item,itemKeys),(x,y)=>fill(x,y,itemKeys)),
    }))};
}

export const invalidQuantity = value => {
  const text = optionalText(value);
  return text !== null && (!decimal.test(text) || !Number.isFinite(Number(text.replace(',','.'))) || Number(text.replace(',','.')) > Number.MAX_SAFE_INTEGER);
};
export function cleanDraft(input) {
  return {sender:optionalText(input.sender), groups:list(input.groups).flatMap(group => {
    const fields = textKeys(group, groupKeys, optionalText);
    const items = list(group.items).map(item => textKeys(item, itemKeys, optionalText)).filter(present).map(item => ({...item,
      quantity:item.quantity === null ? null : Number(item.quantity.replace(',','.')),
    }));
    return present(fields) || items.length ? [{...fields, items}] : [];
  })};
}

export const filename = file => file?.originalName || file?.name || file?.filename || '';
const pdf = file => file?.mimeType === 'application/pdf' || /\.pdf$/i.test(filename(file));
export const isPreviewableLocal = file => Boolean(file && (pdf({name:file.name,mimeType:file.type}) || ['image/png','image/jpeg','image/webp','image/gif','image/bmp'].includes(file.type)));
export const localMime = file => pdf({name:file.name,mimeType:file.type}) ? 'application/pdf' : file.type;
export async function localFingerprint(file) {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const hash = await globalThis.crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  } catch { return null; }
}
// Journey lists also project document/packing aliases as files. Only attachment
// rows are valid editor sources, even if a real attachment shares the slot's bytes.
const ownFile = (bill,file) => isText(file?.id) && isText(file.originalName) &&
  file.id !== bill.documentId && file.id !== bill.document?.id &&
  (file.source === 'ATTACHMENT' || file.source === undefined && isText(file.filename)) &&
  (!file.billId || file.billId === bill.id) &&
  (!file.scope || (file.scope.type === 'BL' && file.scope.billIds?.length === 1 && file.scope.billIds[0] === bill.id));
const fileProof = (bill,id) => list(bill.history).find(row => row.action === 'PACKING_EDITOR_SAVED' && row.snapshot?.packingEditor?.source?.fileId === id)?.snapshot;
export function editorFiles(bill) {
  return list(bill.files).filter(file => ownFile(bill,file)).flatMap(file => {
    const proof = fileProof(bill,file.id), attachedSource = proof?.packingEditor.source;
    const mode = attachedSource?.mode ?? (billCategories.has(file.category) ? 'PDF' : file.category === 'PACKING_LIST' ? 'EXCEL' : null);
    if (!sourceMime[mode] || file.mimeType !== sourceMime[mode]) return [];
    if (proof && proof.packingEditorFilename !== file.filename) return [];
    const eligible = file.category === 'SUPPORTING' ? Boolean(proof) : mode === 'PDF' ? billCategories.has(file.category) : file.category === 'PACKING_LIST';
    return eligible ? [{...file,editorSourceMode:mode}] : [];
  });
}
export const sourceFiles = (files,mode) => files.filter(file => file.editorSourceMode === mode);
export const compatibleLocalSource = (file,mode) => sourceExtension[mode]?.test(file.name) === true;

export const versioned = value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
export const editorLocked = bill => isRegisterArchived(bill) || isRegisterArchived(bill.journey || {}) || Boolean(bill.deletedAt || bill.journey?.deletedAt) ||
  ['CLOSED','CANCELLED'].includes(bill.jobStatus ?? bill.job?.status) ||
  Boolean(bill.shipment && (bill.shipment.mode !== 'SEA' || bill.shipment.status === 'CANCELLED'));
const ownerOf = row => row.journeyId || row.journey?.id || null;
export const validBill = (row, base) => row?.id === base.id && ownerOf(row) === ownerOf(base) && row.jobId === base.jobId &&
  (!row.journeyId || !row.journey?.id || row.journeyId === row.journey.id) && versioned(row.version);
const validQuantity = value => value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const validDraft = draft => isRecord(draft) && nullableText(draft.sender) && Array.isArray(draft.groups) && draft.groups.every(group =>
  isRecord(group) && groupKeys.every(key => nullableText(group[key])) && Array.isArray(group.items) && group.items.every(item =>
    isRecord(item) && nullableText(item.description) && validQuantity(item.quantity) && nullableText(item.unit)));
const savedEditor = bill => {
  const saved = bill?.registerData?.packingEditor, source = saved?.source;
  if (!isUuid(saved?.revision) || !validDraft(saved) || !isRecord(source) || source.sessionId !== undefined) return null;
  const validSource = source.mode === 'MANUAL' ? source.fileId === undefined && source.hash === undefined && source.name === undefined :
    ['PDF','EXCEL'].includes(source.mode) && isText(source.fileId) && isText(source.name) && isHash(source.hash);
  return validSource ? saved : null;
};
const savedFileMatches = (bill, source) => {
  const file = sourceFiles(editorFiles(bill),source.mode).find(row => row.id === source.fileId);
  const proof = file && fileProof(bill,file.id);
  return Boolean(file && file.originalName === source.name && proof?.packingEditor.source.hash === source.hash);
};
export const editorRevision = bill => savedEditor(bill)?.revision ?? null;
export const savedReceipt = bill => {
  const saved = savedEditor(bill);
  return Boolean(versioned(bill.version) && saved && (saved.source.mode === 'MANUAL' || savedFileMatches(bill,saved.source)));
};
export const writeSource = source => ({mode:source.mode, ...(source.sessionId ? {sessionId:source.sessionId} : {}), ...(source.fileId ? {fileId:source.fileId} : {}), ...(source.previewHash ? {previewHash:source.previewHash,previewVersion:source.previewVersion} : {})});
export const editorSignature = bill => {
  const saved = savedEditor(bill);
  return saved ? JSON.stringify([saved.revision, saved.source.mode, saved.source.fileId, saved.source.name, saved.source.hash, cleanDraft(saved)]) : '';
};

export const hasLinkedPacking = bill => list(bill.allocations).some(row => isText(row?.packingList?.document?.filename)) ||
  list(bill.files).some(file => file?.source === 'LINKED_PACKING' && file.category === 'PACKING_LIST');
const hasLegacyPacking = bill => ['partnerPackingDocument','partnerPackingAuto'].some(key => Object.hasOwn(bill.registerData || {},key)) ||
  bill.documentAvailability?.externalPackingList === true || hasLinkedPacking(bill) || list(bill.files).some(file => file?.category === 'PACKING_LIST');
export const legacyPackingOnly = bill => !Object.hasOwn(bill.registerData || {},'packingEditor') && hasLegacyPacking(bill);

// The journey list has no revision history or original-byte verification. An
// attached source can still be blocked in the authoritative print preview.
export function packingListStatus(bill) {
  const saved = savedEditor(bill);
  if (saved?.source.mode === 'MANUAL' && !editorLocked(bill) && isText(bill.billNumber) && isText(saved.sender) && saved.groups.length && saved.groups.every(group =>
    groupKeys.every(key => isText(group[key])) && group.items.length && group.items.every(item =>
      isText(item.description) && item.quantity !== null && isText(item.unit)))) return 'rowReady';
  return Object.hasOwn(bill.registerData || {},'packingEditor') || hasLegacyPacking(bill) ? 'rowDraft' : 'rowEmpty';
}

function legacyDraft(document) {
  const header = document?.sourceHeader || {}, groups = list(document?.groups).filter(isRecord), containers = list(document?.containers).filter(isRecord);
  const identity = value => safeString(value).trim().toUpperCase();
  const containerKey = row => identity(row?.number || row?.containerNumber);
  const rows = [...groups,...containers.filter(row => !groups.some(group => containerKey(row) === identity(group.containerNumber)))];
  return editableDraft({sender:header.senderName || header.shipperName || header.partnerName,groups:rows.map(group => {
    const number = group.containerNumber || group.number;
    const container = containers.find(row => number && containerKey(row) === identity(number));
    return {recipient:group.recipientName || header.recipientName || header.consigneeName, containerNumber:number,
      seal:group.sealNumber || group.seal || container?.seal, containerType:group.containerType || container?.containerType || group.size || container?.size,
      items:group.dataLevel === 'SUMMARY' ? [{description:group.goodsSummary,quantity:group.summaryPackages,unit:group.packageUnit}] : list(group.items).map(item =>
        ({description:item?.description,quantity:item?.packages,unit:item?.packageUnit}))};
  })});
}

export function initialEditor(bill) {
  const saved = savedEditor(bill);
  if (saved) return {draft:editableDraft(saved),source:saved.source,saved};
  if (legacyPackingOnly(bill)) return {draft:legacyDraft(bill.registerData?.partnerPackingDocument),source:{mode:'MANUAL'},saved:null};
  // Corrupt stored editor data must not silently become a new B/L-derived draft.
  if (Object.hasOwn(bill.registerData || {},'packingEditor')) return {draft:editableDraft(),source:{mode:'MANUAL'},saved:null};
  const original = sourceFiles(editorFiles(bill),'PDF')[0];
  const draft = editableDraft({sender:bill.shipperName,groups:list(bill.containers).map(container => ({
    recipient:container.recipient || container.consigneeName || bill.consigneeName,
    containerNumber:container.number, seal:container.seal, containerType:container.containerType || container.sourceType || container.size,
    items:list(container.items).length ? container.items : (list(container.goods).length ? container.goods : [{
      description:container.goodsDescription ?? container.description, quantity:container.quantity ?? container.packages, unit:container.unit ?? container.packageUnit,
    }]),
  }))});
  if (!list(bill.containers).length) draft.groups[0].recipient = safeString(bill.consigneeName);
  return {draft,source:original ? {mode:'PDF',fileId:original.id,name:filename(original)} : {mode:'MANUAL'},saved:null};
}

export function validExtraction(result, bill, mode, file, sourceFileId) {
  const source = result?.source;
  return result?.id === bill.id && result.version === bill.version && source?.mode === mode && isText(source.name) &&
    (file ? source.fileId === undefined && isUuid(source.sessionId) : isText(sourceFileId) && source.fileId === sourceFileId && source.sessionId === undefined && isHash(source.previewHash) && source.previewVersion===bill.version) &&
    validDraft(result.draft) && Array.isArray(result.issues) && result.issues.every(issue => typeof issue === 'string');
}

// A receipt must verify the exact owned editor revision AND the submitted content/source,
// not just a 2xx acknowledgment or an incremented version on an unrelated operation.
export function matchesWrite(row, job) {
  const saved = savedEditor(row), {request, base, sourceName, sourceHash, response} = job;
  if (!validBill(row,base) || !savedReceipt(row) || row.version <= request.version || saved.revision === editorRevision(base) ||
      saved.source.mode !== request.source.mode || JSON.stringify(cleanDraft(saved)) !== JSON.stringify(request.draft)) return false;
  if (!response && row.version !== request.version + 1) return false;
  if (response && (row.version < response.version || editorSignature(row) !== editorSignature(response))) return false;
  if (request.source.sessionId) return Boolean(saved.source.fileId && saved.source.fileId !== savedEditor(base)?.source?.fileId && sourceName && saved.source.name === sourceName &&
    (sourceHash && saved.source.hash ? sourceHash === saved.source.hash : response));
  if (saved.source.fileId !== request.source.fileId) return false;
  if (request.source.previewHash && saved.source.hash !== request.source.previewHash) return false;
  const previousSource = fileProof(base,request.source.fileId)?.packingEditor.source;
  return !previousSource || previousSource.mode === saved.source.mode && previousSource.hash === saved.source.hash;
}

const previewStyle = `
  html{overflow-x:hidden}body{padding:clamp(9px,4.8vw,20px)}
  .photo-packing h1{font-size:clamp(19px,5.7vw,25px)}
  .photo-packing dl{grid-template-columns:1fr;gap:2px}
  .photo-packing dt{min-width:100px}
  .editor-paper-group{margin:0 0 10px;overflow-wrap:anywhere}
  .editor-paper-group .refs{display:block}
  .editor-paper-cargo{display:grid;grid-template-columns:minmax(0,36%) minmax(0,1fr);gap:10px;border-block:1px solid #000;padding:5px 4px}
  .editor-paper-cargo .seal{margin-top:4px}
  .photo-packing .foot{text-align:right;color:#475569}
`;

function paperGroup(group, draft, bill, index) {
  const h = packingEscape, show = value => h(safeString(value).trim() || '—');
  const lines = group.items.map(item => [item.description.trim(),[item.quantity.trim(),item.unit.trim()].filter(Boolean).join(' ')].filter(Boolean).join(' · ')).filter(Boolean);
  return `<section class="editor-paper-group"><div class="sender">PENGIRIM: ${show(draft.sender)}</div><div class="recipient">PENERIMA: ${show(group.recipient)}</div>
    <b class="refs">NO. BL: ${show(bill.billNumber || bill.registerNumber)}</b><div class="editor-paper-cargo"><div><b>${index+1}. ${show(group.containerNumber)}</b>
    ${group.containerType.trim() ? `<p>${h(group.containerType.trim())}</p>` : ''}<strong class="seal">${show(group.seal)}</strong></div>
    <div>${lines.length ? lines.map(line=>`<p>${h(line)}</p>`).join('') : '<p>—</p>'}</div></div></section>`;
}

export function editorPaper(bill, draft, mark) {
  const show = value => safeString(value).trim() || '—';
  const fields = bill.effectiveRegisterDates || {}, deadlines = bill.journey?.deadlines || {};
  const count = new Set(draft.groups.map(group => group.containerNumber.trim().toUpperCase()).filter(Boolean)).size;
  const masthead = packingMasthead({vesselName:show(bill.vesselName || bill.journey?.vesselName),voyageNumber:show(bill.voyageNumber || bill.journey?.voyageNumber),
    departureDate:show(packingDate(fields.departureDate || bill.journey?.departureDate || bill.departureDate)),arrivalDate:show(packingDate(fields.arrivalDate || bill.journey?.arrivalDate || bill.arrivalDate)),
    storageDate:show(packingDate(deadlines.storageUntil)),demurrageDate:show(packingDate(deadlines.demurrageFrom)),containerCount:count || null});
  const groups = draft.groups.map((group,index) => paperGroup(group,draft,bill,index)).join('');
  const summary = bill.billSummary?.trim();
  const billDescription = summary ? `<p style="white-space:pre-wrap;overflow-wrap:anywhere">${packingEscape(summary)}</p>` : '';
  const html = packingPhotoDocument({title:'PACKING LIST KANTOR C',body:masthead+billDescription+groups+`<p class="foot">${packingEscape(mark)}</p>`,extraStyle:previewStyle});
  return html.replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">`);
}
