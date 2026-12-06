const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { Prisma } = require('@prisma/client');
const sea = require('../src/services/seaBills');
const documents = require('../src/services/shipmentDocuments');
const workspace = require('../src/services/blWorkspace');
const jobFiles = require('../src/services/jobFiles');
const clone = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const operational = workspace.defaultOperational(); operational.packing.headerStatus = 'READY';
  const state = { bill: { ...sea.metadata({ billNumber: 'BL-TEST', containers: [{ number: 'TEST0000001', seal: '001' }] }), id: 'bill', jobId: 'job', documentId: 'doc', version: 1, contentVersion: 3, internalStatus: 'SEA_MATCHED', reviewedContentVersion: 3, releaseStatus: 'SEA_RELEASE_CONFIRMED', releaseProofId: 'proof', registerData: { operational }, shipment: { mode: 'SEA', status: 'PENDING' }, files: [{ id: 'current', category: 'FINAL', filename: 'current.pdf', originalName: 'Wrong BL.pdf', contentVersion: 3 }, { id: 'old', category: 'FINAL', filename: 'old.pdf', originalName: 'Old BL.pdf', contentVersion: 2 }], allocations: [] }, doc: { id: 'doc', filename: 'current.pdf', originalName: 'Wrong BL.pdf', status: 'VERIFIED' }, audit: [], history: [], queue: [], status: 'IN_PROGRESS' };
  const read = () => clone({ ...state.bill, document: state.doc });
  const tx = {
    seaBill: { findUnique: async () => read(), findFirst: async () => read(), update: async ({ data }) => { for (const [key, value] of Object.entries(data)) state.bill[key] = value === Prisma.DbNull ? null : value?.increment !== undefined ? state.bill[key] + value.increment : value; return read(); } },
    jobOrder: { findUnique: async () => ({ id: 'job', status: state.status }) },
    seaBillFile: { deleteMany: async ({ where }) => { state.bill.files = state.bill.files.filter(file => !where.id.in.includes(file.id)); } },
    seaBillCargo: { deleteMany: async ({ where }) => { state.bill.allocations = state.bill.allocations.filter(a => !where.packingListId.in.includes(a.packingListId)); } },
    jobDocument: { update: async ({ data }) => Object.assign(state.doc, data) },
    activityLog: { create: async ({ data }) => state.audit.push(data) }, seaBillRevision: { create: async ({ data }) => state.history.push(data) },
    documentFilePurge: { upsert: async ({ create }) => state.queue.push(create) },
  };
  return { state, tx };
}
const user = { id: 'admin', role: 'ADMIN' };
const body = { version: 1, reason: 'Salah memilih file' };
test('document removal preserves legacy deadline evidence and absence without persisting read projection',async()=>{
 for(const legacy of [undefined,null,{storageUntil:'old-evidence',custom:{keep:true}}]){
  const {state,tx}=fixture();state.bill.journeyId='parent';state.bill.journey={id:'parent',arrivalDate:'2026-11-20',data:{deadlines:{storageUntil:'2026-12-01'}}};tx.shippingJourney={findUnique:async()=>state.bill.journey};
  if(legacy===undefined)delete state.bill.registerData.operational.deadlines;else state.bill.registerData.operational.deadlines=legacy;
  await documents.remove(tx,user,'bill','old',body);const saved=state.bill.registerData.operational;
  assert.equal(Object.hasOwn(saved,'deadlines'),legacy!==undefined);if(legacy!==undefined)assert.deepEqual(saved.deadlines,legacy);assert.equal(Object.hasOwn(saved,'deadlineScope'),false);assert.equal(Object.hasOwn(saved,'legacyDeadlines'),false);
 }
});
test('document availability loads the parent schedule used to sign a fresh internal Packing List', async () => {
  const packing = require('../src/services/internalPacking');
  const { state, tx } = fixture();
  state.bill.journeyId = 'parent';
  state.bill.journey = {
    id: 'parent', version: 7, departureDate: '2026-11-01T00:00:00.000Z', arrivalDate: '2026-11-08T00:00:00.000Z',
    data: { deadlines: { storageUntil: '2026-11-10', demurrageFrom: '2026-11-11', emptyReturnDue: '2026-11-15' } },
  };
  state.bill.files.push({ id: 'partner', category: 'PACKING_LIST', filename: 'partner.xlsx' });
  const operational = workspace.persistedOperationalOf(state.bill);
  operational.packing = { ...operational.packing, status: 'CONFIRMED', sourceFileIds: ['partner'], groups: [
    { id: 'group', sourceFileId: 'partner', containerNumber: 'TEST0000001', sealNumber: '001', recipientName: 'Shop', items: [{ id: 'item', description: 'Cargo', packages: 2 }] },
  ] };
  state.bill.registerData.operational = operational;
  const signed = packing.scheduleSnapshot(state.bill);
  state.bill.registerData.internalPackingList = {
    filename: 'generated.xlsx', sourceType: 'PARTNER_PL',
    fingerprint: packing.fingerprint(state.bill, packing.sourceSnapshot(state.bill, 'PARTNER_PL')),
    scheduleSignature: signed.scheduleSignature,
  };
  state.bill.files.push({ id: 'generated', category: 'INTERNAL_PACKING_LIST', filename: 'generated.xlsx' });
  const read = tx.seaBill.findUnique;
  let requested;
  tx.seaBill.findUnique = async query => {
    const bill = await read(query);
    requested = query.include.journey.select;
    // Do not leak unselected parent fields, unlike an unrestricted fixture read.
    bill.journey = Object.fromEntries(Object.entries(bill.journey).filter(([key]) => requested[key] === true));
    return bill;
  };
  const loaded = await documents.get(tx, 'bill');
  assert.equal(documents.availability(loaded).internalPackingList, true, 'a fresh signed PL must remain available after the document service reload');
  assert.equal(documents.availability(loaded).packingList, true);
  for (const field of ['departureDate', 'arrivalDate', 'data', 'version']) assert.equal(requested[field], true, `load parent ${field}`);
  assert.deepEqual(workspace.effectiveSchedule(loaded), workspace.effectiveSchedule(state.bill));
  assert.equal(packing.scheduleSnapshot(loaded).scheduleSignature, signed.scheduleSignature);
  state.bill.journey.version++;
  assert.equal(documents.availability(await documents.get(tx, 'bill')).internalPackingList, true);
  for (const mutate of [
    journey => { journey.departureDate = '2026-11-02T00:00:00.000Z'; },
    journey => { journey.arrivalDate = '2026-11-09T00:00:00.000Z'; },
    journey => { journey.data.deadlines.storageUntil = '2026-11-12'; },
    journey => { journey.data.deadlines.demurrageFrom = '2026-11-13'; },
    journey => { journey.data.deadlines.emptyReturnDue = '2026-11-16'; },
  ]) {
    const before = clone(state.bill.journey);
    mutate(state.bill.journey);
    assert.equal(documents.availability(await documents.get(tx, 'bill')).internalPackingList, false, 'a changed signed parent schedule must invalidate the generated PL');
    state.bill.journey = before;
  }
});
test('batch deletion validates the complete selection and chains versions inside one transaction', async () => {
  const {state,tx}=fixture();
  await assert.rejects(documents.removeMany(tx,user,'bill',{...body,fileIds:['current','foreign']}));
  assert.equal(state.bill.version,1);assert.equal(state.bill.files.length,2);
  await assert.rejects(documents.removeMany(tx,user,'bill',{...body,fileIds:['current','current']}));
  const result=await documents.removeMany(tx,user,'bill',{...body,fileIds:['old','current']});
  assert.equal(result.removedCount,2);assert.equal(result.version,3);assert.equal(state.bill.files.length,0);
  assert.equal(state.audit.length,2);assert.equal(state.queue.length,2);
});
test('batch aliases are removed once and printing uses the selected file snapshot, never current source', async () => {
  const {state,tx}=fixture();state.bill.files.push({id:'alias',category:'SUPPORTING',filename:'old.pdf'});
  const result=await documents.removeMany(tx,user,'bill',{...body,fileIds:['old','alias']});
  assert.equal(result.results.length,1);assert.equal(state.bill.version,2);
  state.bill.files.push({id:'generated',category:'INTERNAL_PACKING_LIST',filename:'generated.xlsx'});
  const snapshot={billNumber:'HISTORICAL',documentNumber:'PL-OLD',groups:[]};
  tx.activityLog.findFirst=async({where})=>{assert.equal(where.entityId,'job');assert.equal(where.metadata.equals,'generated');return {metadata:{seaBillId:'bill',snapshot}};};
  assert.deepEqual(await documents.packingSnapshot(tx,'bill','generated'),snapshot);
  await assert.rejects(documents.packingSnapshot(tx,'bill','foreign'));
  await assert.rejects(documents.packingSnapshot(tx,'bill','current'));
  tx.activityLog.findFirst=async()=>({metadata:{seaBillId:'foreign',snapshot}});
  await assert.rejects(documents.packingSnapshot(tx,'bill','generated'));
});
test('a selected-bill packing recap can be detached without treating it as voyage output',async()=>{
  const {state,tx}=fixture();
  state.bill.files.push({id:'recap',category:'INTERNAL_PACKING_RECAP',filename:'selected-recap.xlsx'});
  state.bill.registerData.internalRecap={filename:'selected-recap.xlsx',valid:true};
  const result=await documents.remove(tx,user,'bill','recap',body);
  assert.equal(result.version,2);
  assert(!state.bill.files.some(file=>file.id==='recap'));
  assert.equal(state.bill.internalStatus,'SEA_MATCHED');
  assert.deepEqual(state.queue,[{filename:'selected-recap.xlsx'}]);
});

test('deleting the active BL removes only its attachment, invalidates checks and never promotes an old BL', async () => {
  const { state, tx } = fixture();
  const result = await documents.remove(tx, user, 'bill', 'current', body);
  assert.equal(result.version, 2); assert.equal(state.bill.version, 2); assert.equal(state.bill.contentVersion, 4);
  assert.equal(state.bill.files.length, 1); assert.equal(state.bill.files[0].id, 'old'); assert.equal(state.doc.filename, null);
  assert.equal(documents.availability({ ...state.bill, document: state.doc }).billOfLading, false);
  assert.equal(state.bill.internalStatus, 'SEA_UNCHECKED'); assert.equal(state.bill.releaseStatus, 'SEA_RELEASE_PENDING');
  assert.equal(state.bill.registerData.operational.packing.headerStatus, 'DRAFT'); assert.equal(state.bill.containers.length, 1);
  assert.deepEqual(state.queue, [{ filename: 'current.pdf' }]); assert.equal(state.audit.length, 1);
  assert.equal(state.audit[0].metadata.originalName, 'Wrong BL.pdf'); assert.equal(state.audit[0].metadata.reason, body.reason); assert.equal(state.audit[0].userId, 'admin');
  assert.equal(state.history[0].action, 'SHIPMENT_FILE_DELETED');
});
test('deleting an old BL version preserves current verification, release and current file', async () => {
  const { state, tx } = fixture(); await documents.remove(tx, user, 'bill', 'old', body);
  assert.equal(state.doc.filename, 'current.pdf'); assert.equal(state.bill.contentVersion, 3); assert.equal(state.bill.internalStatus, 'SEA_MATCHED');
  assert.equal(state.bill.releaseStatus, 'SEA_RELEASE_CONFIRMED'); assert.equal(state.bill.registerData.operational.packing.headerStatus, 'READY');
  assert.equal(documents.availability({ ...state.bill, document: state.doc }).billOfLading, true);
});
test('removing a Packing List source keeps transcribed item data but clears source links and requires another review', async () => {
  const { state, tx } = fixture(); state.bill.files.push({ id: 'source', category: 'PACKING_LIST', filename: 'source.xlsx', originalName: 'Source.xlsx' });
  const packing = state.bill.registerData.operational.packing; packing.sourceFileIds = ['source']; packing.status = 'CONFIRMED'; packing.groups = [{ id: 'group', sourceFileId: 'source', recipientName: 'Penerima', items: [{ description: 'Muatan', packages: 5 }] }];
  await documents.remove(tx, user, 'bill', 'source', body);
  const after = state.bill.registerData.operational.packing; assert.equal(after.status, 'DRAFT'); assert.equal(after.headerStatus, 'DRAFT'); assert.equal(after.groups[0].sourceFileId, null); assert.equal(after.groups[0].items[0].packages, 5); assert.deepEqual(after.sourceFileIds, []);
  assert.equal(state.doc.filename, 'current.pdf'); assert.equal(state.bill.contentVersion, 3); assert.equal(state.bill.internalStatus, 'SEA_UNCHECKED');
});
test('legacy BL deletion clears its file pointer while retaining its required document record', async () => {
  const { state, tx } = fixture(); state.bill.files = [];
  await documents.remove(tx, user, 'bill', 'doc', body);
  assert.equal(state.doc.id, 'doc'); assert.equal(state.doc.filename, null); assert.equal(documents.linkedFiles({ ...state.bill, document: state.doc }).length, 0);
});

test('removing the active independent PL archives exact source details and provenance without changing manual, BL, finance or immutable output', async () => {
  const { state, tx } = fixture();
  const source = { id: 'partner', category: 'PACKING_LIST', filename: 'partner.xlsx', originalName: 'Partner.xlsx', contentVersion: 3 };
  state.bill.files.push(source, { id: 'output', category: 'INTERNAL_PACKING_RECAP', filename: 'immutable.xlsx' });
  const document = { sourceFileId: 'partner', sourceHash: 'exact-source-hash', status: 'READY', groups: [{ items: [{ description: 'Independent cargo', packages: 7 }] }] };
  const previous = { sourceFileId: 'previous', status: 'PARTIAL', groups: [] };
  state.bill.registerData.partnerPackingDocument = clone(document);
  state.bill.registerData.partnerPackingDocumentHistory = [clone(previous)];
  state.bill.registerData.manualPacking = { status: 'CONFIRMED', groups: [{ items: [{ description: 'Manual', packages: 4 }] }] };
  state.bill.registerData.cargoGroups = [{ id: 'BL-CARGO', grossWeightKg: '501' }];
  state.bill.registerData.financial = { invoiceId: 'keep', paid: true };
  state.bill.registerData.internalRecap = { filename: 'immutable.xlsx', valid: true, fingerprint: 'old' };
  state.bill.registerData.billPacking = { filename: 'immutable.xlsx', number: 'PL-SAVED' };
  tx.seaBillFile.findMany = async () => [];
  const before = clone(state.bill);
  const result = await documents.remove(tx, user, 'bill', 'partner', body);
  const saved = (await documents.get(tx, 'bill')).registerData;
  assert.equal(Object.hasOwn(saved, 'partnerPackingDocument'), false, 'removed independent source must not remain active');
  assert.deepEqual(saved.partnerPackingDocumentHistory, [previous, document]);
  const removal = saved.partnerPackingRemovalHistory[0];
  assert.equal(removal.sourceFileId, 'partner'); assert.equal(removal.reason, body.reason); assert.equal(removal.removedById, user.id);
  assert.equal(Number.isFinite(Date.parse(removal.removedAt)), true);
  assert.deepEqual(removal.files, [source]);
  assert.equal(saved.internalRecap.valid, false);
  assert.equal(saved.billPacking.valid, false);
  for (const key of ['manualPacking', 'cargoGroups', 'financial']) assert.deepEqual(saved[key], before.registerData[key]);
  assert.equal(state.doc.filename, 'current.pdf'); assert.equal(state.bill.contentVersion, 3);
  assert(state.bill.files.some(file => file.id === 'output'));
  assert.deepEqual(state.queue, [{ filename: source.filename }]);
  assert.equal(result.removedPartnerPackingDocument, true);
  assert.equal(state.audit.at(-1).metadata.removedPartnerPackingDocument, true);
});

test('PL aliases clear only their selected active source while a non-active PL preserves it and other owners', async () => {
  for (const target of ['old-partner', 'active-alias']) {
    const { state, tx } = fixture();
    state.bill.files.push({ id: 'old-partner', category: 'PACKING_LIST', filename: 'old-partner.xlsx' }, { id: 'partner', category: 'PACKING_LIST', filename: 'shared-source.xlsx' }, { id: 'active-alias', category: 'PACKING_LIST', filename: 'shared-source.xlsx' });
    const document = { sourceFileId: 'partner', status: 'READY', groups: [{ items: [{ description: 'Keep exact detail' }] }] };
    state.bill.registerData.partnerPackingDocument = clone(document);
    state.bill.registerData.partnerPackingAuto = { sourceFileId: 'partner', status: 'MATCHED' };
    const other = { id: 'sibling', files: [{ id: 'foreign-source', category: 'PACKING_LIST', filename: 'shared-source.xlsx' }], registerData: { partnerPackingDocument: { ...document, sourceFileId: 'foreign-source' } } };
    const beforeOther = clone(other);
    tx.seaBillFile.findMany = async () => [{ filename: 'shared-source.xlsx', bill: { id: other.id } }];
    const result = await documents.remove(tx, user, 'bill', target, body);
    if (target === 'old-partner') {
      assert.deepEqual(state.bill.registerData.partnerPackingDocument, document);
      assert.equal(state.bill.registerData.partnerPackingDocumentHistory, undefined);
      assert.equal(result.removedPartnerPackingDocument, false);
    } else {
      assert.equal(Object.hasOwn(state.bill.registerData, 'partnerPackingDocument'), false);
      assert.equal(Object.hasOwn(state.bill.registerData, 'partnerPackingAuto'), false, 'removed legacy gate must not block manual/BL fallback');
      assert.deepEqual(state.bill.registerData.partnerPackingAutoHistory, [{ sourceFileId: 'partner', status: 'MATCHED' }]);
      assert.deepEqual(state.bill.registerData.partnerPackingDocumentHistory, [document]);
      assert.deepEqual(state.bill.registerData.partnerPackingRemovalHistory[0].removedFileIds.sort(), ['active-alias', 'partner']);
    }
    assert.deepEqual(other, beforeOther);
    assert.equal(state.doc.filename, 'current.pdf');
  }
});

test('PL removal rejects trashed/deleted bill and missing, archived or deleted parent before writes', async () => {
  for (const scenario of ['trash', 'deleted', 'parent-missing', 'parent-archived', 'parent-deleted']) {
    const { state, tx } = fixture(); state.bill.files.push({ id: 'partner', category: 'PACKING_LIST', filename: 'partner.xlsx' });
    if (scenario === 'trash') state.bill.registerData.trash = { deletedAt: '2026-11-01' };
    if (scenario === 'deleted') state.bill.deletedAt = '2026-11-01';
    if (scenario.startsWith('parent')) { state.bill.journeyId = 'parent'; tx.shippingJourney = { findUnique: async () => scenario === 'parent-missing' ? null : { id: 'parent', ...(scenario === 'parent-archived' ? { archivedAt: '2026-11-01' } : { deletedAt: '2026-11-01' }) } }; }
    const before = clone(state);
    await assert.rejects(documents.remove(tx, user, 'bill', 'partner', body), { status: 409 }, scenario);
    assert.deepEqual(clone(state), before, scenario + ' must perform zero writes');
  }
});

test('PL removal refuses aliases that would also remove a BL, finance evidence or immutable generated output', async () => {
  for (const category of ['FINAL', 'DRAFT', 'INVOICE', 'TAX_INVOICE', 'PAYMENT_PROOF', 'INTERNAL_PACKING_LIST', 'INTERNAL_PACKING_RECAP', 'PACKING_HEADER', 'LEGACY_DOCUMENT']) {
    const { state, tx } = fixture();
    const filename = category === 'LEGACY_DOCUMENT' ? state.doc.filename : 'same-source.xlsx';
    state.bill.files.push({ id: 'partner', category: 'PACKING_LIST', filename });
    if (category !== 'LEGACY_DOCUMENT') state.bill.files.push({ id: 'protected', category, filename });
    const before = clone(state);
    await assert.rejects(documents.remove(tx, user, 'bill', 'partner', body), { status: 409 }, category);
    assert.deepEqual(clone(state), before);
  }
});

test('legacy automatic-only PL removal archives its gate and non-active originals retain source provenance', async () => {
  for (const active of [false, true]) {
    const { state, tx } = fixture();
    const original = { id: 'partner', category: 'PACKING_LIST', filename: 'partner.xlsx', originalName: 'Partner.xlsx' };
    state.bill.files.push(original);
    state.bill.registerData.partnerPackingAuto = { sourceFileId: active ? 'partner' : 'other', status: 'MATCHED' };
    state.bill.registerData.partnerPackingSummaries = { partner: { summary: { rows: [{ packages: 9 }] } } };
    const automatic = clone(state.bill.registerData.partnerPackingAuto);
    await documents.remove(tx, user, 'bill', 'partner', body);
    const removal = state.bill.registerData.partnerPackingRemovalHistory?.[0];
    assert(removal, 'every removed PL must retain source provenance');
    assert.deepEqual(removal.files, [original]);
    assert.deepEqual(removal.summaries, { partner: { summary: { rows: [{ packages: 9 }] } } });
    if (active) {
      assert.equal(Object.hasOwn(state.bill.registerData, 'partnerPackingAuto'), false);
      assert.deepEqual(state.bill.registerData.partnerPackingAutoHistory, [automatic]);
    } else assert.deepEqual(state.bill.registerData.partnerPackingAuto, automatic);
  }
});

test('PL removal final write remains bound to the version checked at entry', async () => {
  const { state, tx } = fixture(); state.bill.files.push({ id: 'partner', category: 'PACKING_LIST', filename: 'partner.xlsx' });
  const update = tx.seaBill.update;
  tx.seaBill.update = async query => { assert.deepEqual(query.where, { id: 'bill', version: 1 }); return update(query); };
  await documents.remove(tx, user, 'bill', 'partner', body);
});

test('deleting a partner original removes only its quick summary and keeps other summaries',async()=>{
 const {state,tx}=fixture();state.bill.files.push({id:'summary-source',category:'PACKING_LIST',filename:'source-summary.xlsx'});state.bill.registerData.partnerPackingSummaries={'summary-source':{summary:{rows:[]}},other:{summary:{rows:[{containerNumber:'KEEP'}]}}};
 await documents.remove(tx,user,'bill','summary-source',body);assert.equal(state.bill.registerData.partnerPackingSummaries['summary-source'],undefined);assert.equal(state.bill.registerData.partnerPackingSummaries.other.summary.rows[0].containerNumber,'KEEP');
});

test('removing a voucher attachment preserves assignment and payment records with an audit notice', async()=>{
 const {state,tx}=fixture();state.bill.files.push({id:'bon-file',category:'DRIVER_BON',filename:'bon.txt'});state.bill.registerData.driverBons=[{id:'bon',number:'BON-1',status:'COMPLETED',paymentStatus:'PAID',amount:'100.00',evidenceFileIds:['bon-file']}];
 await documents.remove(tx,user,'bill','bon-file',body);const bon=state.bill.registerData.driverBons[0];assert.deepEqual(bon.evidenceFileIds,[]);assert.equal(bon.status,'COMPLETED');assert.equal(bon.paymentStatus,'PAID');assert.equal(bon.amount,'100.00');assert.match(bon.evidenceNotice,/dihapus/);assert.deepEqual(state.audit[0].metadata.affectedBonIds,['bon']);
});

test('removing optional manual evidence retains the entered cargo and requires review again', async () => {
  const {state,tx}=fixture();state.bill.files.push({id:'evidence',category:'SUPPORTING',filename:'evidence.txt',originalName:'Catatan.txt'});
  state.bill.registerData.manualPacking={status:'CONFIRMED',basis:'Catatan admin',sourceFileIds:['evidence'],groups:[{id:'g',sourceFileId:'evidence',recipientName:'Toko',items:[{description:'Muatan',packages:98}]}]};
  await documents.remove(tx,user,'bill','evidence',body);
  const manual=state.bill.registerData.manualPacking;
  assert.equal(manual.status,'DRAFT');assert.deepEqual(manual.sourceFileIds,[]);assert.equal(manual.groups[0].sourceFileId,null);assert.equal(manual.groups[0].items[0].packages,98);assert.equal(manual.basis,'Catatan admin');
  assert.equal(state.bill.registerData.operational.packing.headerStatus,'DRAFT');assert.equal(state.bill.internalStatus,'SEA_UNCHECKED');assert.equal(state.bill.releaseStatus,'SEA_RELEASE_PENDING');assert.equal(state.doc.filename,'current.pdf');
});
test('deleting a source also marks a currently shared Packing Header on another shipment for review', async () => {
  const { state, tx } = fixture(); state.bill.files.unshift({ id: 'header-a', category: 'PACKING_HEADER', filename: 'shared.xlsx' });
  const related = { id: 'other', jobId: 'other-job', version: 5, registerData: { operational: workspace.defaultOperational() }, files: [{ filename: 'shared.xlsx' }] }; related.registerData.operational.packing.headerStatus = 'READY';
  const find = tx.seaBill.findUnique; const update = tx.seaBill.update;
  tx.seaBillFile.findMany = async () => [{ billId: 'other' }];
  tx.seaBill.findUnique = async query => query.where.id === 'other' ? clone(related) : find(query);
  tx.seaBill.update = async query => query.where.id === 'other' ? Object.assign(related, { registerData: query.data.registerData, version: related.version + 1 }) : update(query);
  await documents.remove(tx, user, 'bill', 'current', body);
  assert.equal(related.registerData.operational.packing.headerStatus,'DRAFT'); assert.equal(related.version,6);
  assert(state.audit.some(row=>row.action==='PACKING_HEADER_SOURCE_REMOVED'&&row.entityId==='other-job'));
});
test('a legacy linked packing original is detached only from this BL, including hidden attachment aliases', async () => {
  const { state, tx } = fixture(); const original = { id: 'packing-doc', filename: 'source.pdf', originalName: 'Original PL.pdf' };
  state.bill.files.push({ id: 'alias', filename: 'source.pdf', originalName: 'Original PL.pdf', category: 'PACKING_LIST' });
  state.bill.allocations = [{ packingListId: 'packing', packingList: { document: original } }];
  await documents.remove(tx, user, 'bill', 'alias', body);
  assert.equal(state.bill.allocations.length, 0); assert.equal(original.filename, 'source.pdf');
  assert(!documents.linkedFiles({ ...state.bill, document: state.doc }).some(f => f.filename === 'source.pdf'));
});
test('release evidence deletion resets release only; deleting a generated header preserves BL verification', async () => {
  for (const [id, category] of [['proof', 'SUPPORTING'], ['head', 'PACKING_HEADER']]) {
    const { state, tx } = fixture(); state.bill.files.push({ id, category, filename: id + '.pdf', originalName: id + '.pdf' });
    await documents.remove(tx, user, 'bill', id, body); assert.equal(state.bill.internalStatus, 'SEA_MATCHED');
    assert.equal(state.bill.releaseStatus, id === 'proof' ? 'SEA_RELEASE_PENDING' : 'SEA_RELEASE_CONFIRMED');
    assert.equal(state.bill.registerData.operational.packing.headerStatus, id === 'head' ? 'DRAFT' : 'READY');
  }
});
test('foreign roles, stale versions, closed/archived records, missing files and empty reasons do not mutate data', async () => {
  for (const scenario of ['role', 'version', 'closed', 'archived', 'file', 'reason']) {
    const { state, tx } = fixture(); if (scenario === 'closed') state.status = 'CLOSED'; if (scenario === 'archived') state.bill.archivedAt = '2026-10-27';
    await assert.rejects(documents.remove(tx, scenario === 'role' ? { ...user, role: 'CUSTOMER' } : user, 'bill', scenario === 'file' ? 'foreign' : 'current', { ...body, ...(scenario === 'version' ? { version: 99 } : {}), ...(scenario === 'reason' ? { reason: '' } : {}) }));
    assert.equal(state.bill.files.length, 2); assert.equal(state.bill.version, 1); assert.equal(state.audit.length, 0); assert.equal(state.queue.length, 0);
  }
});
test('ordinary document removal requeue preserves an existing permanent-purge marker', async () => {
  const { tx } = fixture(), task = { filename: 'old.pdf', lastError: 'REFERENCE_CREATION_NOT_COORDINATED', requestedAt: new Date('2000-01-01') };
  tx.documentFilePurge.upsert = async ({ where, update }) => { assert.equal(where.filename, task.filename); Object.assign(task, update); };
  await documents.remove(tx, user, 'bill', 'old', body);
  assert.equal(task.lastError, 'REFERENCE_CREATION_NOT_COORDINATED');
  assert(task.requestedAt > new Date('2000-01-01'));
});

test('ordinary document/import cleanup still unlinks unreferenced bytes and completes absent files', async () => {
  const prisma = require('../src/prisma'), { purge } = require('../src/services/documentFilePurge');
  const prior = { transaction: prisma.$transaction, updateMany: prisma.documentFilePurge.updateMany, unlink: fs.unlink };
  const filename = randomUUID() + '.pdf';
  let task, removed = 0, unlinks = 0, failures = 0;
  const tx = { documentFilePurge: {
    findUnique: async () => task,
    delete: async () => { removed++; task = null; },
    deleteMany: async () => { removed++; task = null; },
  } };
  for (const model of ['seaBillFile','jobDocument','bLImportSession','journeyFile','masterDocument','shippingJourney','seaBill','seaBillRevision','jobCharge','directorApproval','activityLog']) tx[model] = { count: async () => 0, findMany: async () => [] };
  prisma.$transaction = fn => fn(tx);
  prisma.documentFilePurge.updateMany = async ({ data }) => { if (data.attempts) failures++; if (data.lastError) task.lastError = data.lastError; };
  try {
    for (const lastError of [null, 'EACCES', undefined]) {
      task = { filename, lastError };
      fs.unlink = async target => { assert.equal(target, jobFiles.filePath(filename)); unlinks++; };
      assert.deepEqual(await purge(filename), { cleanupPending: false, sharedFileRetained: false });
      assert.equal(task, null);
    }
    assert.equal(unlinks, 3); assert.equal(removed, 3);
    task = { filename };
    fs.unlink = async () => { throw Object.assign(Error('already absent'), { code: 'ENOENT' }); };
    assert.equal((await purge(filename)).cleanupPending, false); assert.equal(task, null);
    fs.unlink = async () => { throw Error('no task must never unlink'); };
    assert.equal((await purge(filename)).cleanupPending, false);
    assert.equal(failures, 0);
    task = { filename, lastError: null };
    fs.unlink = async () => { throw Object.assign(Error('permission denied'), { code: 'EACCES' }); };
    assert.equal((await purge(filename)).cleanupPending, true);
    assert.equal(task.lastError, 'EACCES'); assert.equal(failures, 1);
    fs.unlink = async () => {};
    assert.equal((await purge(filename)).cleanupPending, false); assert.equal(task, null);
  } finally { prisma.$transaction = prior.transaction; prisma.documentFilePurge.updateMany = prior.updateMany; fs.unlink = prior.unlink; }
});

test('removed PL provenance protects original bytes at final purge and cancels an already queued cleanup', async () => {
  const { state, tx } = fixture();
  const filename = randomUUID() + '.xlsx';
  state.bill.files.push({ id: 'partner', category: 'PACKING_LIST', filename });
  state.bill.registerData.partnerPackingDocument = { sourceFileId: 'partner', status: 'READY', groups: [] };
  await documents.remove(tx, user, 'bill', 'partner', body);
  const prisma = require('../src/prisma'), { purge } = require('../src/services/documentFilePurge');
  const prior = { transaction: prisma.$transaction, unlink: fs.unlink };
  let queued = true, unlinks = 0;
  const cleanup = { documentFilePurge: { findUnique: async () => queued ? { filename } : null, deleteMany: async () => { queued = false; } } };
  for (const model of ['seaBillFile', 'jobDocument', 'bLImportSession', 'journeyFile', 'masterDocument', 'shippingJourney', 'seaBill', 'seaBillRevision', 'jobCharge', 'directorApproval', 'activityLog']) cleanup[model] = { count: async () => 0, findMany: async () => [] };
  cleanup.seaBill.findMany = async () => [{ registerData: clone(state.bill.registerData) }];
  prisma.$transaction = fn => fn(cleanup); fs.unlink = async () => { unlinks++; };
  try {
    assert.deepEqual(await purge(filename), { cleanupPending: false, sharedFileRetained: true });
    assert.equal(queued, false); assert.equal(unlinks, 0);
    // Countercase: IDs/hashes alone are not references recognized by this
    // filename-based worker. Keep the separate removal archive mandatory.
    cleanup.seaBill.findMany = async () => [{ registerData: { partnerPackingDocumentHistory: clone(state.bill.registerData.partnerPackingDocumentHistory) } }];
    cleanup.documentFilePurge.delete = async () => { queued = false; };
    queued = true;
    assert.deepEqual(await purge(filename), { cleanupPending: false, sharedFileRetained: false });
    assert.equal(unlinks, 1, 'sourceFileId-only history cannot protect bytes; this unlink is a stub');
  } finally { prisma.$transaction = prior.transaction; fs.unlink = prior.unlink; }
});

test('real DELETE route returns selected-PL removal effects and a fresh file list without private filename', async () => {
  const path = require('node:path'), vm = require('node:vm'), syncFs = require('node:fs');
  const { state, tx } = fixture();
  state.bill.files.push({ id: 'partner', category: 'PACKING_LIST', filename: 'partner.xlsx' });
  state.bill.registerData.partnerPackingDocument = { sourceFileId: 'partner', status: 'READY', groups: [] };
  const middleware = (req, res, next) => next();
  const dependencies = {
    express: require('express'), '../prisma': tx,
    '../middleware/auth': { authenticate: middleware, authorize: () => middleware },
    '../services/jpt': { ...require('../src/services/jpt'), transaction: work => work(tx) },
    '../services/seaBills': sea, '../services/shipmentDocuments': documents, '../services/jobFiles': jobFiles,
    '../middleware/rateLimiter': { uploadLimiter: middleware },
    '../services/documentFilePurge': { purge: async filename => { assert.equal(filename, 'partner.xlsx'); return { cleanupPending: false, sharedFileRetained: true }; } },
  };
  const module = { exports: {} }, filename = path.resolve(__dirname, '../src/routes/registerDocuments.js');
  vm.runInNewContext('(function(require,module,exports){' + syncFs.readFileSync(filename, 'utf8') + '\n})', {})(name => {
    assert(Object.hasOwn(dependencies, name), 'Unexpected dependency ' + name); return dependencies[name];
  }, module, module.exports);
  const layer = module.exports.stack.find(layer => layer.route?.path === '/:id/files/:fileId' && layer.route.methods.delete);
  const response = await new Promise((resolve, reject) => layer.route.stack.at(-1).handle({ user, params: { id: 'bill', fileId: 'partner' }, body }, { json: resolve }, reject));
  assert.equal(response.version, 2); assert.equal(response.removedPartnerPackingDocument, true);
  assert.equal(response.sharedFileRetained, true); assert.equal(Object.hasOwn(response, 'filename'), false);
  assert(!response.data.some(file => file.id === 'partner'));
  assert(response.data.some(file => file.id === 'current'));
  assert.equal(Object.hasOwn((await documents.get(tx, 'bill')).registerData, 'partnerPackingDocument'), false);
});

test('cleanup worker excludes deferred tasks before its bounded queue selection', async () => {
  const prisma = require('../src/prisma'), worker = require('../src/services/documentFilePurge');
  const prior = { transaction: prisma.$transaction, findMany: prisma.documentFilePurge.findMany, interval: global.setInterval };
  let query, complete;
  const selected = new Promise(resolve => { complete = resolve; });
  prisma.$transaction = async fn => fn({ bLImportSession: { findMany: async () => [] } });
  prisma.documentFilePurge.findMany = async args => { query = args; complete(); return []; };
  global.setInterval = () => ({ unref() {} });
  try {
    worker.startWorker(); await selected;
    assert.deepEqual(query.where, { OR: [{ lastError: null }, { lastError: { not: 'REFERENCE_CREATION_NOT_COORDINATED' } }] }, 'Deferred tasks must not consume all 25 ordinary cleanup slots');
    assert.equal(query.take, 25);
  } finally { prisma.$transaction = prior.transaction; prisma.documentFilePurge.findMany = prior.findMany; global.setInterval = prior.interval; }
});

test('physical purge retains shared files and defers uncoordinated disk cleanup durably', async () => {
  const prisma = require('../src/prisma'); const purge = require('../src/services/documentFilePurge').purge;
  const filename = randomUUID() + '.pdf';
  const prior = { transaction: prisma.$transaction, updateMany: prisma.documentFilePurge.updateMany, unlink: fs.unlink };
  let references = 1, queued = true, attempts = 0, unlinks = 0;
  const tx = { documentFilePurge: { findUnique: async () => queued ? { filename, lastError: 'REFERENCE_CREATION_NOT_COORDINATED' } : null, deleteMany: async () => { queued = false; return {count:1}; } }, seaBillFile: { count: async () => references }, jobDocument: { count: async () => 0 } };
  for (const model of ['bLImportSession','journeyFile','masterDocument','shippingJourney','seaBill','seaBillRevision','jobCharge','directorApproval','activityLog']) tx[model] = {count:async()=>0,findMany:async()=>[]};
  prisma.$transaction = async fn => fn(tx); prisma.documentFilePurge.updateMany = async ({ data }) => { if (data.attempts) attempts++; };
  try {
    fs.unlink=async()=>{unlinks++;};
    assert.equal((await purge(filename)).sharedFileRetained, true); assert.equal(unlinks,0); assert.equal(queued,false);
    references = 0; queued = true;
    assert.equal((await purge(filename)).cleanupPending, true); assert.equal(queued, true); assert.equal(unlinks, 0);
    tx.shippingJourney.findMany=async()=>{throw new Error('JSON read unavailable');};
    assert.equal((await purge(filename)).cleanupPending, true); assert.equal(queued,true); assert.equal(unlinks,0); assert.equal(attempts,1);
  } finally { prisma.$transaction = prior.transaction; prisma.documentFilePurge.updateMany = prior.updateMany; fs.unlink = prior.unlink; }
});
