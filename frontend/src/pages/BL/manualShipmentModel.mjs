import { cleanDraft, editableDraft, emptyGroup, emptyItem, invalidQuantity } from './packingListEditorModel.mjs';
import { registerPayload } from './registerModel.mjs';

export const manualEntryEndpoint = '/journeys/manual-entry';
export const manualJourneyFields = {
  vesselName: ['Nama kapal', 200], voyageNumber: ['Voyage', 200],
  period: ['Periode (tahun atau tahun-bulan)', 7], origin: ['Pelabuhan asal', 200], destination: ['Pelabuhan tujuan', 200],
  departureDate: ['Tanggal berangkat', 10, 'date'], arrivalDate: ['Tanggal tiba', 10, 'date'],
};
export const manualBillFields = {
  billNumber: ['Nomor B/L', 100], shipperName: ['Pengirim pada dokumen', 200],
  consigneeName: ['Penerima pada dokumen', 200], cargoDescription: ['Uraian muatan', 2000, 'textarea'],
};
export const manualGroupFields = ['recipient', 'containerNumber', 'seal', 'containerType'];
export const manualItemFields = ['description', 'quantity', 'unit'];
export const maxManualBills = 20;
export const maxManualShipmentBytes = 1024 * 1024;
export const manualShipmentTooLarge = 'Data pengiriman melebihi batas 1 MiB. Kurangi teks atau jumlah barang di Packing List, lalu coba simpan lagi.';
const nullable = value => value?.trim() || null;
const emptyFields = fields => Object.fromEntries(fields.map(key => [key, '']));
export const emptyManualShipment = () => ({ journey: emptyFields(Object.keys(manualJourneyFields)), bills: [] });
export const emptyManualBill = key => ({ key, fields: emptyFields(Object.keys(manualBillFields)), packing: null });
export const emptyManualPacking = () => editableDraft();
export const hasManualShipment = draft => Boolean(draft.bills.length || Object.values(draft.journey).some(Boolean));
export const packingSourceEndpoint = `${manualEntryEndpoint}/packing-source`;
export const splitPdfSourceEndpoint = id => `${manualEntryEndpoint}/pdf-source/${encodeURIComponent(id)}`;
export const isShipmentUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const list = value => Array.isArray(value) ? value : [];
const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const fileText = value => typeof value === 'string' && Boolean(value.trim());
const stringValue = value => typeof value === 'string' ? value : '';
const textValue = value => typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export function stagedBillSource(value) {
  if (!isShipmentUuid(value?.id) || value.saved || !fileText(value.originalName) ||
      value.mimeType !== 'application/pdf' || !record(value.fields)) return null;
  // Only procure per-B/L values. Route and voyage data are deliberately not read here.
  const raw = value.fields;
  const descriptions = rows => [...new Set(list(rows).map(row => stringValue(row?.goodsDescription || row?.description).trim()).filter(Boolean))].join('\n');
  const fields = Object.fromEntries(Object.entries(manualBillFields).map(([key, [,limit]]) => [key,
    stringValue(key === 'cargoDescription' ? raw.register?.cargoDescription || raw.cargoDescription || raw.goodsDescription || descriptions(raw.cargoGroups) || descriptions(raw.containers) : raw[key]).trim().slice(0, limit),
  ]));
  const itemFields = item => {
    const quantity = textValue(item.quantity ?? item.packages).trim();
    return {description:stringValue(item.goodsDescription || item.description), quantity:invalidQuantity(quantity) ? '' : quantity, unit:stringValue(item.unit || item.packageUnit)};
  };
  const extractedContainers = list(raw.containers).filter(record);
  const seen = new Set();
  const containers = extractedContainers.flatMap(row => {
    const number = stringValue(row.number).trim();
    const key = number.toUpperCase();
    if (!number || number.length > 50 || seen.has(key)) return [];
    seen.add(key);
    const size = textValue(row.size).trim();
    return [{number, seal:stringValue(row.seal).trim().slice(0,100), containerType:stringValue(row.containerType).trim().slice(0,100),
      size:['20','21','40'].includes(size) ? size : '', goodsDescription:stringValue(row.goodsDescription).trim().slice(0,2000)}];
  });
  const packing = editableDraft({ sender: fields.shipperName, groups: extractedContainers.map(container => ({
    recipient: fields.consigneeName, containerNumber: container.number, seal: container.seal, containerType: container.containerType,
    items: (list(container.items).some(record) ? container.items.filter(record) : [container]).map(itemFields),
  })) });

  containers.forEach((container,index) => {
    container._containerKey=`${value.id}:${index}`;
    container._sourceIdentity=identityOf(container);
  });
  // Bind against the PDF's own unique source identity before any corrections.
  packing.groups=packing.groups.map(group => {
    const candidates=containers.filter(container => compareKey(container.number) === compareKey(group.containerNumber));
    const unique=packing.groups.filter(item => compareKey(item.containerNumber) === compareKey(group.containerNumber)).length === 1;
    const container=unique && candidates.length === 1 ? candidates[0] : null;
    return container ? {...group,size:container.size,_containerKey:container._containerKey,_sourceIdentity:container._sourceIdentity} : group;
  });
  const parent = value.splitSource;
  return { id: value.id, originalName: value.originalName, mimeType: value.mimeType, documentType: value.documentType, fields, packing, containers,
    pageCount: value.pageCount, split: value.split ? true : undefined, requiresBillSplit: value.requiresBillSplit === true,
    splitSource: isShipmentUuid(parent?.sessionId) && parent.sessionId !== value.id ? { sessionId: parent.sessionId, originalName: parent.originalName } : undefined,
    warnings: list(value.warnings).filter(fileText) };
}

export function stagedPackingSource(value) {
  const nullableText = v => v === null || typeof v === 'string';
  const validQ = v => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER);
  const { draft, issues } = value || {};
  if (!isShipmentUuid(value?.sessionId) || !fileText(value.name) || !/^[a-f0-9]{64}$/.test(value.sourceHash || '') ||
      !Array.isArray(issues) || !issues.every(v => typeof v === 'string') || !record(draft) || !nullableText(draft.sender) ||
      !Array.isArray(draft.groups) || draft.groups.length > 500 || !draft.groups.every(group => record(group) && manualGroupFields.every(k => nullableText(group[k])) &&
        Array.isArray(group.items) && group.items.length <= 500 && group.items.every(item => record(item) && nullableText(item.description) && nullableText(item.unit) && validQ(item.quantity))) ||
      draft.groups.reduce((count, group) => count + group.items.length, 0) > 5000) return null;
  return { sessionId:value.sessionId, name:value.name, sourceHash:value.sourceHash, draft:editableDraft(draft), issues };
}

export const hasPackingDraft = ({packing}) => Boolean(packing && (nullable(packing.sender) || packing.groups.some(group =>
  manualGroupFields.some(key => nullable(group[key])) || group.items.some(item => manualItemFields.some(key => nullable(item[key]))))));
export const activeBillSource = row => row?.blSource || null;
export const usableBillSource = source => Boolean(source && !source.split && !source.requiresBillSplit &&
  (source.documentType === 'BILL_OF_LADING' && !source.splitSource || source.qualifiedSplit === true && source.splitSource && source.documentType === 'UNKNOWN'));
const fillBlank = (current, incoming, keys) => ({...current, ...Object.fromEntries(keys.filter(key => !nullable(current[key]) && nullable(incoming[key])).map(key => [key,incoming[key]]))});
const compareKey = value => nullable(value)?.toUpperCase();
const billNumberKey = value => compareKey(value)?.replace(/\s+/g, '');
export const billSourceConflicts = (row, source = row.blSource) => {
  const entered = billNumberKey(row.fields.billNumber), extracted = billNumberKey(source?.fields?.billNumber);
  return Boolean(entered && extracted && entered !== extracted);
};
export const canAttachBillSource = row => usableBillSource(row.blSource) && !billSourceConflicts(row);
export const operationalBillContainers = row => row.blContainers ?? (canAttachBillSource(row) ? row.blSource.containers : []);
export function detachBillSource(row) {
  return {...row,blContainers:operationalBillContainers(row),blSource:null,blError:null,blImportNotice:null};
}
export const manualSourceUnavailable = 'File perlu diunggah ulang. Isian Anda tetap ada.';
// A status code alone says nothing about whether a save committed. Only accept
// explicit pre-write source invalidation scoped to the exact command and draft.
export function recoverUnavailableSources(draft, request, rejection) {
  const invalid = rejection?.invalidSources;
  if (rejection?.manualEntryRejected !== true || !Array.isArray(invalid) || !invalid.length ||
      invalid.length > maxManualBills * 2 || !Array.isArray(request?.bills) || draft.bills.length !== request.bills.length) return draft;
  const changes = new Map(), seen = new Set();
  for (const source of invalid) {
    if (!record(source) || Object.keys(source).length !== 2 || !['BL','PACKING'].includes(source.kind) || !isShipmentUuid(source.sessionId)) return draft;
    const key = `${source.kind}:${source.sessionId}`;
    if (seen.has(key)) return draft;
    seen.add(key);
    const field = source.kind === 'BL' ? 'blSourceSessionId' : 'packingSourceSessionId';
    const index = request.bills.findIndex(row => row[field] === source.sessionId);
    const row = draft.bills[index];
    if (!row || (source.kind === 'BL' ? row.blSource?.id : row.packingSource?.sessionId) !== source.sessionId) return draft;
    changes.set(index,[...(changes.get(index) || []),source.kind]);
  }
  return {...draft,bills:draft.bills.map((original,index) => (changes.get(index) || []).reduce((row,kind) =>
    kind === 'BL' ? {...detachBillSource(row),blError:manualSourceUnavailable} : {...row,packingSource:null,packingError:manualSourceUnavailable},original))};
}
export const packingFromBill = row => row.billPacking && (!row.blSource ||
  canAttachBillSource(row) && row.blSource.id === row.billPacking.sourceId) ? row.billPacking.draft : null;
// Binding is created only from the PDF's own rows (or explicit manual edits),
// never from an independent Excel number. It survives reordering and renames.
const identityOf = container => Object.fromEntries(['number','seal','size','containerType'].map(key => [key,container[key] || '']));
const sameIdentity = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const boundGroup = container => ({...emptyGroup(),containerNumber:container.number,seal:container.seal,
  containerType:container.containerType,size:container.size,_containerKey:container._containerKey,_sourceIdentity:container._sourceIdentity});
export function unifiedBillPacking(row) {
  const draft = packingFromBill(row) ?? row.packing ?? emptyManualPacking();
  const missing = operationalBillContainers(row).filter(container => !draft.groups.some(group => group._containerKey === container._containerKey && container._containerKey));
  if (!missing.length) return draft;
  const groups = draft.groups.filter(group => hasText(group,manualGroupFields) || group.items.some(item => hasText(item,manualItemFields)));
  return {...draft,groups:[...groups,...missing.map(boundGroup)]};
}
export const activePacking = row => row.excelPacking ?? unifiedBillPacking(row);
export function changeBillPacking(row, draft) {
  const previous = unifiedBillPacking(row);
  let containers = operationalBillContainers(row).map(container => ({...container}));
  const groups = draft.groups.map(group => {
    const old = previous.groups.find(item => item._containerKey && item._containerKey === group._containerKey);
    if (group._containerKey) {
      const container = containers.find(item => item._containerKey === group._containerKey);
      const ownsSource = row.blSource && row.blSource.id === row.billPacking?.sourceId && group._containerKey.startsWith(`${row.blSource.id}:`);
      const source = ownsSource ? row.blSource.containers.find(item => item._containerKey === group._containerKey) : null;
      if (!old || !container || !sameIdentity(group._sourceIdentity,container._sourceIdentity) ||
          !sameIdentity(old._sourceIdentity,container._sourceIdentity) || ownsSource && (!source || !sameIdentity(identityOf(source),container._sourceIdentity))) {
        throw Error('Ikatan identitas kontainer sumber tidak dapat diverifikasi.');
      }
      Object.assign(container,{number:group.containerNumber,seal:group.seal,containerType:group.containerType,size:group.size ?? container.size});
      return group;
    }
    // Typing a new manual identity is explicit operational entry. Merely
    // displaying/importing existing PL rows never calls this promotion path.
    if (nullable(group.containerNumber) && !previous.groups.includes(group) && !previous.groups.some(item => item === group ||
        !item._containerKey && item.containerNumber === group.containerNumber)) {
      const container = {number:group.containerNumber,seal:group.seal,containerType:group.containerType,size:group.size || '',goodsDescription:'',_containerKey:crypto.randomUUID()};
      container._sourceIdentity=identityOf(container); containers.push(container);
      return {...group,_containerKey:container._containerKey,_sourceIdentity:container._sourceIdentity};
    }
    return group;
  });
  const removed = new Set(previous.groups.filter(group => group._containerKey && !groups.some(item => item._containerKey === group._containerKey)).map(group => group._containerKey));
  containers=containers.filter(container => !removed.has(container._containerKey));
  const next={...draft,groups};
  return {...row,blContainers:containers,...(packingFromBill(row) ? {billPacking:{...row.billPacking,draft:next}} : {
    packing:next,packingIdentityOnly:row.packingIdentityOnly || !row.packing && operationalBillContainers(row).length > 0,
  })};
}
export function changeActivePacking(row, draft) {
  if (row.excelPacking) return {...row, excelPacking:draft};
  return changeBillPacking(row,draft);
}
const hasText = (row, keys) => keys.some(key => nullable(row[key]));
const compatible = (a, b, key) => !compareKey(a[key]) || !compareKey(b[key]) || compareKey(a[key]) === compareKey(b[key]);

// Reuse an exact identity or a completely blank slot. A partial anonymous
// operator row is not evidence of which incoming container or item it belongs to.
function fillRows(current, incoming, match, canUseSlot, merge, makeEmpty) {
  const rows = [...current], used = new Set();
  incoming.forEach((source, index) => {
    let at = current.findIndex((row, i) => !used.has(i) && match(row,source));
    if (at < 0 && current[index] && !used.has(index) && canUseSlot(current[index],source)) at = index;
    if (at < 0) rows.push(merge(makeEmpty(),source));
    else { used.add(at); rows[at] = merge(current[at],source); }
  });
  return rows;
}
function fillPacking(current, source) {
  if (!current || !hasPackingDraft({packing:current})) return source;
  const sameGroup = (a,b) => manualGroupFields.every(key => compatible(a,b,key));
  const sameItem = (a,b) => compatible(a,b,'description') && compatible(a,b,'unit');
  return {...fillBlank(current,source,['sender']), groups:fillRows(current.groups,
    source.groups.filter(group => hasText(group,manualGroupFields) || group.items.some(item => hasText(item,manualItemFields))),
    (a,b) => (!b._containerKey || a._containerKey === b._containerKey) && sameGroup(a,b) && compareKey(a.containerNumber) && compareKey(a.containerNumber) === compareKey(b.containerNumber),
    a => !hasText(a,manualGroupFields) && !a.items.some(item => hasText(item,manualItemFields)),
    (a,b) => ({...fillBlank(a,b,manualGroupFields), ...(b._containerKey && {_containerKey:b._containerKey,_sourceIdentity:b._sourceIdentity,size:b.size}), items:fillRows(a.items,b.items.filter(item => hasText(item,manualItemFields)),
      (x,y) => sameItem(x,y) && compareKey(x.description) && compareKey(x.description) === compareKey(y.description),
      x => !hasText(x,manualItemFields), (x,y) => fillBlank(x,y,manualItemFields), emptyItem)}), emptyGroup)};
}

export function applyBillSource(row, source) {
  if (!usableBillSource(source) || billSourceConflicts(row,source)) return {...row, blSource:source};
  if (row.blSource?.id === source.id && row.billPacking?.sourceId === source.id) return row;
  const fields = fillBlank(row.fields, source.fields, Object.keys(manualBillFields));
  // Route, voyage, aggregates and gross weights are never Packing List items.
  const cargo = source.packing.groups.some(group => group.items.some(item => hasText(item, manualItemFields)));
  const current = packingFromBill(row) ?? row.packing;
  const existing = operationalBillContainers(row);
  // A staging ID, filename, extracted number or even equal extracted facts do
  // not prove identical original bytes. Never match or append a new PDF's rows
  // onto operator work. Retain the entire working set (including renames and
  // intentional deletions) and attach the new original independently instead.
  const retain = Boolean(existing.length || row.billPacking || current?.groups.some(group =>
    hasText(group,manualGroupFields) || group.items.some(item => hasText(item,manualItemFields))));
  return {...row, fields, blSource:source, blContainers:retain ? existing : source.containers,
    blImportNotice:retain ? 'Isian kontainer dan barang Anda dipertahankan. Rincian PDF baru tidak digabungkan atau ditambahkan. Periksa dokumen asli dan koreksi isian secara manual bila perlu.' : null,
    billPacking:{sourceId:source.id,
      identityOnly:retain ? (row.billPacking?.identityOnly ?? row.packingIdentityOnly ?? false) : !cargo && !hasPackingDraft({packing:current}),
      draft:retain ? (current ?? unifiedBillPacking(row)) : fillPacking(current,source.packing),
    }};
}

export function applyPackingSource(row, source) {
  if (!hasPackingDraft({packing:source.draft})) return row;
  // Start Excel with operator-only entries, never the visible PDF fallback.
  return {...row, excelPacking:fillPacking(row.excelPacking ?? row.packing,source.draft), packingSource:source};
}

export function billPaperDraft(row) {
  const packing = row ? unifiedBillPacking(row) : emptyManualPacking();
  return {...packing, sender:row?.fields.shipperName || '', groups:packing.groups.map(group => ({...group, recipient:row?.fields.consigneeName || ''}))};
}
export const splitPending = row => Boolean(row?.splitLocked || activeBillSource(row)?.split);
export const hasUnresolvedSource = row => Boolean(row.blReading || row.packingReading || splitPending(row));
const hasBillPackingToSave = row => (packingFromBill(row) ? row.billPacking.identityOnly : row.packingIdentityOnly)
  ? Boolean((packingFromBill(row) ?? row.packing)?.groups.some(group => group.items.some(item => hasText(item,manualItemFields))))
  : hasPackingDraft({packing:packingFromBill(row) ?? row.packing});
export const hasPackingToSave = row => Boolean(row.excelPacking ? hasPackingDraft({packing:row.excelPacking}) : hasBillPackingToSave(row)) || Boolean(row.packingSource);
const packingIsInvalid = packing => packing.groups.some(group => group.items.some(item => invalidQuantity(item.quantity)));

export function manualShipmentPayload(draft, operationId) {
  const journey = Object.fromEntries(Object.keys(manualJourneyFields).map(key => [key, nullable(draft.journey[key])]));
  if (journey.period && !/^[12]\d{3}(?:-(?:0[1-9]|1[0-2]))?$/.test(journey.period)) throw Error('Periode harus berupa tahun atau tahun-bulan.');
  if (journey.departureDate && journey.arrivalDate && journey.departureDate > journey.arrivalDate) throw Error('Tanggal tiba harus sesudah tanggal berangkat.');
  return { operationId, journey, bills: draft.bills.map(row => {
    if (hasUnresolvedSource(row)) throw Error('Tunggu pembacaan file atau selesaikan pemeriksaan hasil pemisahan.');
    const {cargoDescription, ...fields} = Object.fromEntries(Object.keys(manualBillFields).map(key => [key, nullable(row.fields[key])]));
    const packing = activePacking(row);
    const containers = operationalBillContainers(row).map(container => Object.fromEntries(
      ['number','seal','size','containerType','goodsDescription'].map(key => [key,nullable(container[key])]),
    ));
    if (containers.some(container => !container.number) || new Set(containers.map(container => compareKey(container.number))).size !== containers.length) {
      throw Error('Nomor kontainer B/L harus diisi dan tidak boleh sama.');
    }
    // The independent PL drafts survive detaching either original. Attachment
    // IDs determine provenance, not which editable draft is submitted.
    const pdfPacking = row.excelPacking && hasBillPackingToSave(row) ? (packingFromBill(row) ?? row.packing) : null;
    if ([packing,pdfPacking].some(draft => draft && packingIsInvalid(draft))) throw Error('Jumlah barang harus berupa angka nonnegatif.');
    return { bill: registerPayload({ ...fields, ...(containers.length && {containers}), register: {cargoDescription} }), packingList: hasPackingToSave(row) ? cleanDraft(packing || emptyManualPacking()) : null,
      ...(hasPackingDraft({packing:pdfPacking}) ? {blPackingDraft:cleanDraft(pdfPacking)} : {}),
      ...(canAttachBillSource(row) ? {blSourceSessionId: row.blSource.id} : {}),
      ...(row.packingSource ? {packingSourceSessionId: row.packingSource.sessionId} : {}),
    };
  }) };
}

const resourceId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
export function manualShipmentUrl(id) {
  return resourceId(id) ? `/shipments/${encodeURIComponent(id)}?tab=summary` : null;
}

export function verifiedManualReceipt(value, request) {
  if (!record(value) || Object.keys(value).length !== 3 || value.operationId !== request.operationId || !isShipmentUuid(value.journeyId) || !Array.isArray(value.bills) || value.bills.length !== request.bills.length) return false;
  const ids = new Set();
  return value.bills.every((row, index) => {
    if (!record(row) || Object.keys(row).length !== 3 || !isShipmentUuid(row.id) || ids.has(row.id) || !Number.isSafeInteger(row.version) || row.version <= 0) return false;
    ids.add(row.id);
    return request.bills[index].packingList === null ? row.packingRevision === null :
      isShipmentUuid(row.packingRevision);
  });
}