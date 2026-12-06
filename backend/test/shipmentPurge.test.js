const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const servicePath = path.resolve(__dirname, '../src/services/shipmentPurge.js');
const purge = fs.existsSync(servicePath) ? require(servicePath) : {};
const user = { id: 'admin', role: 'ADMIN' };
const body = { version: 4, confirmed: true };

function matches(row, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some(w => matches(row, w));
    if (key === 'AND') return value.every(w => matches(row, w));
    if (key === 'NOT') return !matches(row, value);
    const actual = row[key];
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      return Object.entries(value).every(([op, expected]) => {
        if (op === 'in') return expected.includes(actual);
        if (op === 'notIn') return !expected.includes(actual);
        if (op === 'not') return actual !== expected;
        if (op === 'equals') return actual === expected;
        throw Error('Unsupported fixture predicate: ' + op);
      });
    }
    if (value instanceof Date) return actual instanceof Date && actual.getTime() === value.getTime();
    return actual === value;
  });
}
function project(row, query = {}) {
  if (row == null) return row;
  if (Array.isArray(row)) return row.filter(r => matches(r, query.where)).map(r => project(r, query));
  const spec = query.select || query.include;
  if (!spec) return structuredClone(row);
  const out = query.include ? structuredClone(row) : {};
  for (const [key, value] of Object.entries(spec)) if (value) out[key] = project(row[key], value === true ? {} : value);
  return out;
}
function fixture() {
  const bill = { id: 'bill', journeyId: 'journey', jobId: 'job', shipmentId: 'shipment', documentId: 'document', version: 2,
    registerData: { trash: { deletedAt: '2026-11-01' } }, containers: [{ number: 'CONT1' }], releaseStatus: 'SEA_RELEASE_PENDING' };
  const row = { id: 'journey', number: 'PGR-1', version: 4, deletedAt: new Date('2026-11-01'), sharedJobId: 'shared',
    data: { trash: { billIds: ['bill'] }, driverOperations: { works: [], recaps: [] } } };
  let tables = {
    shippingJourney: [row], seaBill: [bill],
    jobOrder: ['job', 'shared'].map(id => ({ id, status: 'BOOKED', quotationId: null })),
    shipment: [{ id: 'shipment', jobId: 'job', quoteId: null, status: 'PENDING' }],
    jobDocument: [{ id: 'document', jobId: 'job', shipmentId: 'shipment', filename: 'bill.pdf' }, { id: 'packing-document', jobId: 'job', filename: 'packing.pdf' }],
    packingList: [{ id: 'packing', jobId: 'job', documentId: 'packing-document', headerId: 'header' }],
    packingHeader: [{ id: 'header', jobId: 'job' }],
    packingListSource: [], packingListItem: [{ id: 'item', packingListId: 'packing' }],
    seaBillCargo: [{ id: 'cargo', billId: 'bill', packingListId: 'packing' }],
    seaBillFile: [{ id: 'file', billId: 'bill', filename: 'shared.pdf' }],
    seaBillRevision: [{ id: 'revision', billId: 'bill' }],
    journeyFile: [{ id: 'journey-file', journeyId: 'journey', filename: 'shared.pdf' }],
    jobCharge: [{ id: 'charge', jobId: 'job', shipmentId: null, kind: 'COST', status: 'APPROVED', tariffSnapshot: {} }],
    invoice: [], invoiceItem: [], jobPayment: [], jobOperation: [{ id: 'operation', jobId: 'job' }],
    directorApproval: [], trackingEvent: [{ id: 'event', shipmentId: 'shipment' }], pOD: [],
    bLImportSession: [], masterDocument: [], documentFilePurge: [], activityLog: [],
  };
  const writes = [], queries = [];
  const related = (model, raw) => {
    const r = structuredClone(raw), owned = (name, key, id = r.id) => tables[name].filter(v => v[key] === id), one = (name, id) => tables[name].find(v => v.id === id) || null;
    if (model === 'shippingJourney') Object.assign(r, { bills: owned('seaBill', 'journeyId').map(b => related('seaBill', b)), files: owned('journeyFile', 'journeyId') });
    if (model === 'seaBill') Object.assign(r, { files: owned('seaBillFile', 'billId'), document: one('jobDocument', r.documentId), allocations: owned('seaBillCargo', 'billId').map(a => ({ ...a, packingList: related('packingList', one('packingList', a.packingListId)) })) });
    if (model === 'jobOrder') Object.assign(r, { _count: { seaBills: owned('seaBill', 'jobId').length }, seaBills: owned('seaBill', 'jobId'), journeyCosts: tables.shippingJourney.find(j => j.sharedJobId === r.id) || null,
      invoices: owned('invoice', 'jobId'), payments: owned('jobPayment', 'jobId'), charges: owned('jobCharge', 'jobId').map(c => related('jobCharge', c)),
      shipments: owned('shipment', 'jobId').map(s => related('shipment', s)), documents: owned('jobDocument', 'jobId').map(d => related('jobDocument', d)),
      packingLists: owned('packingList', 'jobId').map(p => related('packingList', p)), packingHeader: tables.packingHeader.find(h => h.jobId === r.id) || null, approvals: owned('directorApproval', 'jobId') });
    if (model === 'jobCharge') Object.assign(r, { invoiceItem: tables.invoiceItem.find(i => i.chargeId === r.id) || null, payments: owned('jobPayment', 'chargeId') });
    if (model === 'shipment') Object.assign(r, { seaBills: owned('seaBill', 'shipmentId'), jobDocuments: owned('jobDocument', 'shipmentId'), charges: owned('jobCharge', 'shipmentId').map(c => related('jobCharge', c)), invoice: tables.invoice.find(i => i.shipmentId === r.id) || null, trackingEvents: owned('trackingEvent', 'shipmentId'), pods: owned('pOD', 'shipmentId') });
    if (model === 'jobDocument') Object.assign(r, { seaBill: tables.seaBill.find(b => b.documentId === r.id) || null, packingList: tables.packingList.find(p => p.documentId === r.id) || null });
    if (model === 'packingHeader') Object.assign(r, { packingLists: owned('packingList', 'headerId') });
    if (model === 'jobOrder' && r.packingHeader) r.packingHeader = related('packingHeader', r.packingHeader);
    if (model === 'packingList') Object.assign(r, { document: one('jobDocument', r.documentId), sources: owned('packingListSource', 'packingListId'), usedBy: owned('packingListSource', 'sourceId'), seaCargo: owned('seaBillCargo', 'packingListId') });
    return r;
  };
  const tx = {};
  for (const model of Object.keys(tables)) tx[model] = {
    findUnique: async q => { queries.push({ model, q }); const r = tables[model].find(r => matches(r, q.where)); return r ? project(related(model, r), q) : null; },
    findMany: async (q = {}) => { queries.push({ model, q }); return tables[model].filter(r => matches(r, q.where)).map(r => project(related(model, r), q)); },
    count: async q => tables[model].filter(r => matches(r, q.where)).length,
    deleteMany: async q => {
      const selected = tables[model].filter(r => matches(r, q.where)); writes.push({ model, q });
      tables[model] = tables[model].filter(r => !selected.includes(r));
      return { count: selected.length };
    },
    updateMany: async q => { const selected = tables[model].filter(r => matches(r, q.where)); writes.push({ model, q }); for (const r of selected) for (const [key, val] of Object.entries(q.data)) r[key] = val?.increment ? r[key] + val.increment : val; return { count: selected.length }; },
    upsert: async q => { writes.push({ model, q }); const r = tables[model].find(r => matches(r, q.where)); if (!r) tables[model].push(structuredClone(q.create)); else Object.assign(r, structuredClone(q.update)); return r || q.create; },
    create: async q => { writes.push({ model, q }); tables[model].push(structuredClone(q.data)); return q.data; },
  };
  const atomic = async fn => { const before = structuredClone(tables); try { return await fn(tx); } catch (error) { tables = before; throw error; } };
  return { tx, writes, queries, atomic, get tables() { return tables; }, row, bill };
}

test('permanent removal deletes the owned graph and queues physical files only after complete preflight', async () => {
  assert.equal(typeof purge.remove, 'function', 'permanent removal must exist');
  const f = fixture();
  f.tables.masterDocument.push({ id: 'master', filename: 'shared.pdf' });
  const result = await f.atomic(tx => purge.remove(tx, user, 'journey', body));
  assert.deepEqual(result, { id: 'journey', deleted: true });
  for (const model of ['shippingJourney', 'seaBill', 'jobOrder', 'shipment', 'jobDocument', 'packingList', 'packingHeader', 'packingListItem', 'seaBillCargo', 'seaBillFile', 'seaBillRevision', 'journeyFile', 'jobCharge', 'jobOperation', 'trackingEvent']) assert.deepEqual(f.tables[model], [], model + ' cannot be orphaned');
  assert.equal(f.tables.masterDocument.length, 1);
  assert.deepEqual(f.tables.documentFilePurge.map(r => r.filename).sort(), ['bill.pdf', 'packing.pdf', 'shared.pdf']);
  assert.equal(f.tables.activityLog[0].action, 'JOURNEY_PERMANENTLY_DELETED');
  assert(f.writes[0].model === 'shippingJourney' && f.writes[0].q.where.version === 4, 'version reservation precedes graph writes');
});

test('permanent purge marks new and preexisting cleanup tasks for durable physical deferral', async () => {
  const f = fixture(), oldRequest = new Date('2000-01-01');
  f.tables.documentFilePurge.push({ filename: 'bill.pdf', requestedAt: oldRequest, lastError: 'EACCES', attempts: 3 });
  await f.atomic(tx => purge.remove(tx, user, 'journey', body));
  for (const task of f.tables.documentFilePurge) assert.equal(task.lastError, 'REFERENCE_CREATION_NOT_COORDINATED');
  const requeued = f.tables.documentFilePurge.find(t => t.filename === 'bill.pdf');
  assert(requeued.requestedAt > oldRequest); assert.equal(requeued.attempts, 3);
  for (const { q } of f.writes.filter(w => w.model === 'documentFilePurge' && w.q.create)) {
    assert.equal(q.create.lastError, 'REFERENCE_CREATION_NOT_COORDINATED');
    assert.equal(q.update.lastError, 'REFERENCE_CREATION_NOT_COORDINATED');
  }
});

test('permanent finance/approval preflight rejects every retained reference before any write', async () => {
  const cases = [
    f => f.tables.invoice.push({ id: 'cancelled', jobId: 'job', status: 'CANCELLED' }),
    f => f.tables.invoiceItem.push({ id: 'item', chargeId: 'charge', invoiceId: 'outside' }),
    f => f.tables.jobPayment.push({ id: 'pay', jobId: 'outside', chargeId: 'charge' }),
    f => f.tables.jobPayment.push({ id: 'pay', jobId: 'shared' }),
    f => f.tables.directorApproval.push({ id: 'approval', jobId: 'job', entityId: 'unrelated', status: 'REJECTED' }),
    f => f.tables.directorApproval.push({ id: 'approval', jobId: 'other', entityId: 'charge', status: 'WITHDRAWN' }),
    f => f.tables.directorApproval.push({ id: 'approval', jobId: 'other', entityId: 'unrelated', payload: { chargeId: 'charge' }, status: 'APPROVED' }),
    f => f.tables.directorApproval.push({ id: 'approval', jobId: null, entityId: 'unrelated', payload: { billId: 'bill' } }),
    f => f.tables.jobCharge[0].tariffSnapshot = { driverPayrollSnapshot: {} },
    f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', paymentStatus: 'PAID' }),
    f => f.row.data.driverOperations.recaps.push({ id: 'void', voidedAt: 'old', workIds: [], lines: [{ workId: 'work' }] }),
    f => f.bill.registerData.driverBons = [{ id: 'bon', payrollId: 'payroll' }],
    f => f.row.data.driverBons = [{ id: 'bon', paymentDate: 'old' }],
  ];
  for (const setup of cases) {
    const f = fixture(); setup(f);
    const ctx = await purge.context(f.tx, user, 'journey');
    assert.equal(ctx.canPurge, false, setup.toString());
    await assert.rejects(purge.remove(f.tx, user, 'journey', body), e => e.status === 409);
    assert.deepEqual(f.writes, []);
  }
});

test('ownership, source roots, lifecycle and body guards reject without any writes', async () => {
  const cases = [
    f => f.row.deletedAt = null,
    f => delete f.bill.registerData.trash,
    f => f.row.data.trash.billIds.push('missing'),
    f => f.row.data.trash.billIds.push('bill'),
    f => f.tables.jobOrder.splice(0, 1),
    f => f.tables.shipment[0].jobId = 'other',
    f => f.bill.documentId = 'missing',
    f => f.bill.journeyId = 'other',
    f => f.tables.seaBill.push({ ...structuredClone(f.bill), id: 'outside', journeyId: 'other' }),
    f => f.tables.shippingJourney.push({ id: 'other', sharedJobId: 'job' }),
    f => f.tables.jobDocument.push({ id: 'outside', jobId: 'other', shipmentId: 'shipment' }),
    f => f.tables.jobCharge.push({ id: 'outside', jobId: 'other', shipmentId: 'shipment' }),
    f => f.tables.packingListSource.push({ packingListId: 'outside', sourceId: 'packing' }),
    f => f.tables.seaBillCargo.push({ billId: 'outside', packingListId: 'packing' }),
    f => f.tables.packingList.push({ id: 'outside', jobId: 'other', headerId: 'header', documentId: 'other' }),
    f => f.tables.jobOrder[0].quotationId = 'quote',
    f => f.tables.shipment[0].quoteId = 'quote',
    f => f.tables.pOD.push({ id: 'pod', shipmentId: 'shipment', imageUrl: 'protected.png' }),
    f => f.tables.jobCharge[0].tariffSnapshot = { billId: 'wrong' },
    f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', operationalCost: { chargeId: 'missing' } }),
    f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', operationalCost: { chargeId: 123 } }),
    f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'missing' }),
    f => f.tables.jobCharge[0].tariffSnapshot = { workId: 'missing' },
    f => f.tables.jobDocument[0].shipmentId = 'other',
    f => f.tables.jobDocument[0].filename = '../unsafe.pdf',
    f => f.row.data.driverOperations.works = 'invalid',
    f => f.tables.bLImportSession.push({ id: 'session', filename: 'shared.pdf', extracted: { saved: { billIds: ['bill'] } } }),
    f => f.tables.bLImportSession.push({ id: 'session', filename: 'different.pdf', extracted: { sourceBillId: 'bill', sourceFileId: 'file' } }),
  ];
  for (const setup of cases) {
    const f = fixture(); setup(f);
    await assert.rejects(purge.remove(f.tx, user, 'journey', body), e => [404, 409, 422].includes(e.status), setup.toString());
    assert.deepEqual(f.writes, [], setup.toString());
  }
  for (const invalid of [{}, { version: 4 }, { ...body, confirmed: 'true' }, { ...body, version: '4' }, { ...body, version: 3 }, { ...body, version: true }]) {
    const f = fixture(); await assert.rejects(purge.remove(f.tx, user, 'journey', invalid)); assert.deepEqual(f.writes, []);
  }
  for (const method of ['context', 'remove']) {
    const f = fixture(); await assert.rejects(purge[method](f.tx, { id: 'customer', role: 'CUSTOMER' }, 'journey', body), e => e.status === 403); assert.deepEqual(f.queries, []);
  }
  const f = fixture(); await assert.rejects(purge.context(f.tx, user, 'missing'), e => e.status === 404); assert.deepEqual(f.writes, []);
});

test('route exposes staff-only context and permanent DELETE in serializable transactions', async () => {
  const express = require('express'), prisma = require('../src/prisma');
  const f = fixture(), saved = [], transactions = [];
  for (const [model, methods] of Object.entries(f.tx)) for (const [method, fn] of Object.entries(methods)) { saved.push([prisma[model], method, prisma[model][method]]); prisma[model][method] = fn; }
  const transaction = prisma.$transaction;
  prisma.$transaction = async (fn, options) => { transactions.push(options); return f.atomic(() => fn(prisma)); };
  let server;
  try {
    const app = express(); app.use(express.json()); app.use((req, res, next) => { req.user = { ...user, role: req.headers['x-role'] || user.role }; next(); });
    app.use('/journeys', require('../src/routes/journeys')); app.use((e, req, res, next) => res.status(e.status || 500).json({ message: e.message }));
    server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/journeys/journey`;
    let response = await fetch(url + '/purge-context'); assert.equal(response.status, 200); assert.equal((await response.json()).canPurge, true); assert.deepEqual(f.writes, []);
    response = await fetch(url + '/permanent', { method: 'DELETE', headers: { 'content-type': 'application/json', 'x-role': 'CUSTOMER' }, body: JSON.stringify(body) }); assert.equal(response.status, 403); assert.deepEqual(f.writes, []);
    response = await fetch(url + '/permanent', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, version: 3 }) }); assert.equal(response.status, 409); assert.deepEqual(f.writes, []);
    response = await fetch(url + '/permanent', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { id: 'journey', deleted: true });
    response = await fetch(url + '/purge-context'); assert.equal(response.status, 404);
    assert(transactions.length >= 4 && transactions.every(o => o.isolationLevel === 'Serializable'));
  } finally { if (server) await new Promise(resolve => server.close(resolve)); prisma.$transaction = transaction; for (const [target, method, fn] of saved) target[method] = fn; }
});

test('JSON archived files are discovered, shared JSON filename references retained and base64 never treated as a path', async () => {
  const f = fixture();
  f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', dispatches: [{ filename: 'archived.pdf', pdfBase64: 'JVBERi1pbmxpbmU=' }] });
  f.tables.shippingJourney.push({ id: 'other', data: { historical: { filename: 'archived.pdf' } } });
  f.tables.activityLog.push({ id: 'history', metadata: { file: { filename: 'bill.pdf' } } });
  assert.equal((await purge.context(f.tx, user, 'journey')).summary.documents, 4);
  await f.atomic(tx => purge.remove(tx, user, 'journey', body));
  assert.deepEqual(f.tables.documentFilePurge.map(t => t.filename).sort(), ['packing.pdf', 'shared.pdf']);
  assert(f.tables.shippingJourney.some(j => j.id === 'other'));
  const exclusive = fixture(); exclusive.row.data.driverOperations.archivedDispatches = [{ filename: 'exclusive-archive.pdf', pdfBase64: 'JVBERi0=' }];
  await exclusive.atomic(tx => purge.remove(tx, user, 'journey', body));
  assert(exclusive.tables.documentFilePurge.some(t => t.filename === 'exclusive-archive.pdf'));
});

test('transaction rollback preserves every row and cleanup intent after version races and late write failures', async () => {
  for (const boundary of ['parent', 'bill', 'charge', 'queue']) {
    const f = fixture(), before = structuredClone(f.tables);
    if (boundary === 'parent') f.tx.shippingJourney.updateMany = async () => ({ count: 0 });
    if (boundary === 'bill') f.tx.seaBill.deleteMany = async () => ({ count: 0 });
    if (boundary === 'charge') f.tx.jobCharge.deleteMany = async () => { throw Object.assign(new Error('Serializable financial-link race'), { code: 'P2034' }); };
    if (boundary === 'queue') f.tx.documentFilePurge.upsert = async () => { throw new Error('queue unavailable'); };
    await assert.rejects(f.atomic(tx => purge.remove(tx, user, 'journey', body)));
    assert.deepEqual(f.tables, before, boundary + ' must roll back the entire graph');
  }
});

test('external financial JSON roots and malformed attachment ownership cannot be removed', async () => {
  for (const setup of [
    f => f.tables.jobCharge.push({ id: 'external', jobId: 'other', tariffSnapshot: { billId: 'bill' } }),
    f => f.tables.shippingJourney.push({ id: 'other', data: { driverOperations: { works: [{ id: 'other-work', billId: 'bill' }] } } }),
    f => { const read = f.tx.shippingJourney.findUnique; f.tx.shippingJourney.findUnique = async q => { const row = await read(q); row.files[0].journeyId = 'other'; return row; }; },
    f => { f.tables.seaBillFile[0].filename = null; },
  ]) {
    const f = fixture(); setup(f);
    await assert.rejects(purge.remove(f.tx, user, 'journey', body));
    assert.deepEqual(f.writes, []);
  }
});

test('charge links appearing between preflight and delete cause atomic rejection rather than being cleared', async () => {
  const f = fixture(), before = structuredClone(f.tables), reserve = f.tx.shippingJourney.updateMany;
  f.tx.shippingJourney.updateMany = async q => { const r = await reserve(q); f.tables.jobPayment.push({ id: 'raced-payment', jobId: 'outside', chargeId: 'charge' }); return r; };
  await assert.rejects(f.atomic(tx => purge.remove(tx, user, 'journey', body)));
  assert.deepEqual(f.tables, before);
});

test('empty trash and internal multi-B/L shared jobs purge only their exact owned roots', async () => {
  const empty = fixture();
  for (const [name, rows] of Object.entries(empty.tables)) if (!['shippingJourney', 'activityLog'].includes(name)) rows.splice(0);
  empty.row.sharedJobId = null; empty.row.data.trash.billIds = [];
  assert.deepEqual((await purge.context(empty.tx, { ...user, role: 'SUPER_ADMIN' }, 'journey')).summary, { bills: 0, containers: 0, documents: 0 });
  await empty.atomic(tx => purge.remove(tx, user, 'journey', body)); assert.equal(empty.tables.shippingJourney.length, 0);
  const f = fixture(); f.tables.seaBill.push({ ...structuredClone(f.bill), id: 'second', documentId: 'second-document' });
  f.tables.jobDocument.push({ id: 'second-document', jobId: 'job', shipmentId: 'shipment', filename: 'second.pdf' }); f.row.data.trash.billIds.push('second');
  f.tables.jobOrder.push({ id: 'untouched', status: 'BOOKED' }); f.tables.jobDocument.push({ id: 'untouched-document', jobId: 'untouched', filename: 'shared.pdf' });
  assert.equal((await purge.context(f.tx, user, 'journey')).summary.bills, 2);
  await f.atomic(tx => purge.remove(tx, user, 'journey', body));
  assert.deepEqual(f.tables.jobOrder, [{ id: 'untouched', status: 'BOOKED' }]); assert.equal(f.tables.jobDocument[0].id, 'untouched-document');
});

test('foreign charge source keys and retained operational history reject the full descendant ID manifest', async () => {
  for (const setup of [
    f => f.tables.jobCharge.push({ id: 'foreign', jobId: 'outside', status: 'REJECTED', tariffKey: 'OPS_WORK:work', tariffSnapshot: null }),
    f => f.tables.jobCharge.push({ id: 'foreign', jobId: 'outside', status: 'REJECTED', tariffSnapshot: { driverPayrollSnapshot: { workIds: ['work'] } } }),
    f => f.tables.seaBillRevision.push({ id: 'foreign-revision', billId: 'outside', snapshot: { sourceFileIds: ['file'] } }),
    f => f.tables.seaBillRevision.push({ id: 'foreign-revision', billId: 'outside', snapshot: { sourceItemId: 'item', operationId: 'operation', headerId: 'header' } }),
    f => f.tables.shippingJourney.push({ id: 'other', data: { sourceTrackingId: 'event' } }),
    f => f.tables.shippingJourney.push({ id: 'other', data: { originalRevisionId: 'revision' } }),
    f => f.tables.shippingJourney.push({ id: 'other', data: { handover: { deliveryId: 'delivery' } } }),
    f => f.tables.seaBill.push({ id: 'other', journeyId: 'other', registerData: { sourceDeliveryId: 'delivery' } }),
  ]) {
    const f = fixture(); f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', deliveries: [{ id: 'delivery' }] }); setup(f);
    await assert.rejects(purge.remove(f.tx, user, 'journey', body), e => e.status === 409, setup.toString());
    assert.deepEqual(f.writes, []);
  }
});

test('existing cleanup intents for JSON-retained files are removed in the same graph transaction', async () => {
  const f = fixture(); f.tables.documentFilePurge.push({ filename: 'bill.pdf' });
  f.tables.activityLog.push({ metadata: { filename: 'bill.pdf' } });
  await f.atomic(tx => purge.remove(tx, user, 'journey', body));
  assert.equal(f.tables.documentFilePurge.some(t => t.filename === 'bill.pdf'), false);
});

test('a failed purge reference read cannot erase durable deferral before the next worker retry', async () => {
  const worker = require('../src/services/documentFilePurge'), prisma = require('../src/prisma'), fsPromises = require('node:fs/promises');
  const f = fixture(), priorTransaction = prisma.$transaction, priorUpdate = prisma.documentFilePurge.updateMany, unlink = fsPromises.unlink;
  await f.atomic(tx => purge.remove(tx, user, 'journey', body));
  const task = f.tables.documentFilePurge.find(t => t.filename === 'bill.pdf'); task.attempts = 0;
  let unlinks = 0;
  prisma.$transaction = fn => fn(f.tx); prisma.documentFilePurge.updateMany = f.tx.documentFilePurge.updateMany;
  fsPromises.unlink = async () => { unlinks++; };
  const read = f.tx.shippingJourney.findMany;
  try {
    f.tx.shippingJourney.findMany = async () => { throw Error('JSON reference scan unavailable'); };
    assert.equal((await worker.purge(task.filename)).cleanupPending, true);
    assert.equal(task.lastError, 'REFERENCE_CREATION_NOT_COORDINATED'); assert.equal(task.attempts, 1);
    f.tx.shippingJourney.findMany = read;
    for (let i = 0; i < 2; i++) assert.equal((await worker.purge(task.filename)).cleanupDeferred, 'REFERENCE_CREATION_NOT_COORDINATED');
    assert.equal(unlinks, 0); assert(f.tables.documentFilePurge.includes(task));
  } finally { prisma.$transaction = priorTransaction; prisma.documentFilePurge.updateMany = priorUpdate; fsPromises.unlink = unlink; }
});

test('disk worker rechecks JSON references and never unlinks marked permanent-purge tasks', async () => {
  const worker = require('../src/services/documentFilePurge'), prisma = require('../src/prisma'), fsPromises = require('node:fs/promises');
  const f = fixture(), priorTransaction = prisma.$transaction, priorUpdate = prisma.documentFilePurge.updateMany, unlink = fsPromises.unlink;
  let unlinks = 0;
  f.tables.documentFilePurge.push({ filename: 'json-only.pdf' });
  f.row.data.driverOperations.archivedDispatches = [{ filename: 'json-only.pdf' }];
  prisma.$transaction = fn => fn(f.tx); prisma.documentFilePurge.updateMany = f.tx.documentFilePurge.updateMany;
  fsPromises.unlink = async () => { unlinks++; };
  try {
    const retained = await worker.purge('json-only.pdf');
    assert.equal(retained.sharedFileRetained, true); assert.equal(unlinks, 0);
    assert.equal(f.tables.documentFilePurge.some(t => t.filename === 'json-only.pdf'), false);
    f.tables.documentFilePurge.push({ filename: 'exclusive.pdf', lastError: 'REFERENCE_CREATION_NOT_COORDINATED' });
    const uncertain = await worker.purge('exclusive.pdf');
    assert.equal(uncertain.cleanupPending, true); assert.equal(unlinks, 0);
    assert(f.tables.documentFilePurge.some(t => t.filename === 'exclusive.pdf'));
  } finally { prisma.$transaction = priorTransaction; prisma.documentFilePurge.updateMany = priorUpdate; fsPromises.unlink = unlink; }
});

test('owned financial source keys cannot claim a missing or differently owned work', async () => {
  for (const key of ['OPS_WORK:missing', 'OPS_WORK:']) {
    const f = fixture(); f.tables.jobCharge[0].tariffKey = key;
    await assert.rejects(purge.remove(f.tx, user, 'journey', body), e => e.status === 409); assert.deepEqual(f.writes, []);
  }
});

test('purge context counts the complete trash graph read-only and keeps filename aliases unique', async () => {
  assert.equal(typeof purge.context, 'function', 'permanent purge context must exist');
  const f = fixture();
  assert.deepEqual(await purge.context(f.tx, user, 'journey'), { id: 'journey', version: 4, canPurge: true, summary: { bills: 1, containers: 1, documents: 3 }, blockers: [] });
  assert.deepEqual(f.writes, []);
});
