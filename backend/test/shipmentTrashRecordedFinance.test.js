const test = require('node:test');
const assert = require('node:assert/strict');
const billTrash = require('../src/services/shipmentTrash');
const journeyTrash = require('../src/services/journeyLifecycle');

function fixture(scope = 'bill') {
  const bill = { id: 'bill', jobId: 'job', journeyId: 'journey', billNumber: 'BL1', registerIdentity: 'BL1', version: 1,
    registerData: { register: {}, driverBons: [] }, files: [{ id: 'pdf', filename: 'immutable.pdf', category: 'FINAL' }],
    containers: [{ number: 'CONT1', size: '20' }], allocations: [], history: [{ id: 'old-history', details: 'original' }], releaseStatus: 'SEA_RELEASE_PENDING' };
  const row = { id: 'journey', number: 'PGR-1', version: 1, vesselName: 'TANTO SIAP', voyageNumber: '165', period: '2026', destination: 'Merauke',
    sharedJobId: 'shared', data: { driverOperations: { works: [], recaps: [], quotaRequests: [{ id: 'old-quota' }] }, driverBons: [] }, files: [{ id: 'common', filename: 'common.pdf' }], bills: [bill] };
  const job = id => ({ id, status: 'BOOKED', _count: { seaBills: 1 }, invoices: [], charges: [], payments: [], approvals: [{ id: 'historical', status: 'APPROVED' }] });
  const jobs = { job: job('job'), shared: job('shared') }, writes = [], queries = [];
  // Honor relation projections: a fixture must not return invoice/payment children that production forgot to load.
  function project(value, selection) {
    if (value == null || !selection || selection === true) return structuredClone(value);
    if (Array.isArray(value)) return value.map(item => project(item, selection));
    const spec = selection.select || selection.include;
    if (!spec) return structuredClone(value);
    const result = selection.include ? structuredClone(value) : {};
    for (const [key, select] of Object.entries(spec)) if (select) result[key] = project(value[key], select);
    return result;
  }
  function update(model, target, query) {
    assert.equal(query.where.version, target.version, model + ' must compare-and-swap the version');
    writes.push({ model, query });
    for (const [key, value] of Object.entries(query.data)) target[key] = value?.increment ? target[key] + value.increment : value;
    return target;
  }
  const tx = {
    seaBill: { findUnique: async ({ where }) => where.id === bill.id ? bill : null, findFirst: async ({ where }) => where.id === bill.id ? bill : null, update: async q => update('bill', bill, q) },
    shippingJourney: { findUnique: async q => q.where.id === row.id ? (q.include?.bills ? row : { ...row, bills: undefined }) : null, findFirst: async () => null, update: async q => update('journey', row, q) },
    jobOrder: { findUnique: async q => { queries.push(q); return project(jobs[q.where.id], q); } },
    jobCharge: { findUnique: async q => Object.values(jobs).flatMap(j => j?.charges || []).find(c => c.id === q.where.id) || null },
    seaBillRevision: { create: async q => { writes.push({ model: 'revision', query: q }); return q.data; } },
    activityLog: { create: async q => { writes.push({ model: 'audit', query: q }); return q.data; } },
    directorApproval: new Proxy({}, { get: () => () => { throw Error('Retired approval query'); } }),
  };
  const user = { id: 'admin', role: 'ADMIN' }, body = { version: 1, confirmed: true, reason: 'Salah input' };
  const service = scope === 'bill' ? billTrash : journeyTrash, id = scope === 'bill' ? bill.id : row.id;
  return { bill, row, jobs, tx, writes, queries, user, body, service, id };
}
const recorded = (jobId, extra = {}) => ({ id: 'charge-' + jobId, jobId, kind: 'COST', status: 'APPROVED', estimatedAmount: '120000.00', actualAmount: '120000.00', payments: [], invoiceItem: null, tariffSnapshot: { type: 'OPERATIONAL_COST', approvalPolicy: 'NONE' }, ...extra });

for (const scope of ['bill', 'journey']) {
  test(scope + ': child charge invoice/payment links block even rejected charges with no job-level links', async () => {
    for (const jobId of scope === 'bill' ? ['job'] : ['job', 'shared']) for (const link of ['invoiceItem', 'payments']) {
      const f = fixture(scope);
      f.jobs[jobId].charges = [recorded(jobId, { status: 'REJECTED', [link]: link === 'invoiceItem' ? { id: 'line', invoiceId: 'elsewhere' } : [{ id: 'paid', amount: '1.00', jobId: 'elsewhere' }] })];
      await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body), e => e.status === 409 && /invoice|pembayaran/i.test(e.message));
      assert.deepEqual(f.writes, []);
    }
  });
}
test('journey: shared recorded COST/REVENUE and historical approval-only work retain original data when trashed', async () => {
  for (const status of ['SUBMITTED', 'APPROVED']) {
    const f = fixture('journey');
    for (const jobId of ['job', 'shared']) f.jobs[jobId].charges = ['COST', 'REVENUE'].map(kind => recorded(jobId, { id: jobId + kind, kind, status }));
    f.row.data.driverOperations.works = [{ id: 'work', billId: 'bill', containerKey: 'CONT1', status: 'VERIFIED', dispatches: [{ id: 'original-print', pdfBase64: Buffer.from('%PDF-immutable-original\u0000\u00ff').toString('base64') }] }];
    f.row.data.driverBons = [{ id: 'old-bon', status: 'COMPLETED' }];
    const original = structuredClone({ jobs: f.jobs, files: f.bill.files, history: f.bill.history, data: f.row.data });
    const ctx = await f.service.context(f.tx, f.user, f.id); assert.equal(ctx.canDelete, true);
    await f.service.remove(f.tx, f.user, f.id, f.body);
    assert(f.row.deletedAt); assert(f.bill.registerData.trash);
    const { trash, ...data } = f.row.data;
    assert.deepEqual({ jobs: f.jobs, files: f.bill.files, history: f.bill.history, data }, original);
    for (const query of f.queries) assert.equal(JSON.stringify(query).includes('approvals'), false);
  }
});

for (const scope of ['bill', 'journey']) {
  test(scope + ': voided recap historical lines block trash even with empty or unrelated workIds', async () => {
    for (const workIds of [[], ['other-work']]) {
      const f = fixture(scope);
      f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', status: 'DRAFT' });
      f.row.data.driverOperations.recaps.push({ id: 'recap', voidedAt: '2026-10-01', workIds, lines: [{ workId: 'work' }] });
      const before = structuredClone({ bill: f.bill, row: f.row });
      const ctx = await f.service.context(f.tx, f.user, f.id);
      assert.equal(ctx.canDelete, false);
      await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body), e => e.status === 409 && /rekap upah|pembayaran/i.test(e.message));
      assert.deepEqual(f.writes, []);
      assert.deepEqual({ bill: f.bill, row: f.row }, before);
    }
  });
  test(scope + ': payment/payroll and source lifecycle guards reject with zero writes', async () => {
    for (const mutate of [
      f => f.jobs.job.payments.push({ id: 'payment' }),
      f => f.jobs.job.invoices.push({ id: 'invoice', status: 'DRAFT' }),
      f => f.bill.registerData.register.billingStatus = 'PAID',
      f => f.bill.releaseStatus = 'SEA_RELEASE_CONFIRMED',
      f => f.jobs.job.status = 'CLOSED',
      f => f.jobs.job.charges.push(recorded('job', { tariffSnapshot: { driverPayrollSnapshot: { workIds: ['work'], paidAmount: '120000.00' } } })),
      f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', status: 'DRAFT', payrollId: 'payroll' }),
      f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', status: 'DRAFT', paymentDate: '2026-10-01' }),
      f => f.row.data.driverOperations.recaps.push({ id: 'recap', workIds: ['work'], chargeId: 'paid' }),
      f => { f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill' }); f.row.data.driverOperations.recaps.push({ id: 'recap', voidedAt: '2026-10-01', workIds: ['work'] }); },
      f => f.bill.registerData.driverBons.push({ status: 'CANCELLED', paymentStatus: 'PAID' }),
    ]) {
      const f = fixture(scope); mutate(f);
      await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body), e => e.status === 409);
      assert.deepEqual(f.writes, []);
    }
  });
  test(scope + ': stale input and malformed or missing transaction references fail closed', async () => {
    for (const mutate of [
      f => f.body.version = 9,
      f => f.body.version = 'not-a-version',
      f => f.body.confirmed = false,
      f => f.body.reason = '',
      f => f.jobs.job = null,
      f => f.jobs.job.charges = null,
      f => f.tx.shippingJourney.findUnique = async () => null,
      f => f.jobs.job.charges.push(recorded('job', { payments: undefined })),
      f => f.jobs.job.charges.push(recorded('job', { invoiceItem: undefined })),
      f => f.jobs.job.status = undefined,
      f => f.jobs.job.charges.push(recorded('job', { jobId: 'wrong-owner' })),
      f => f.jobs.job._count = { seaBills: 0 },
      f => f.bill.registerData.driverBons = 'corrupt',
      f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', revenue: { chargeId: 'missing' } }),
      f => f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', operationalCost: { chargeId: 123 } }),
    ]) {
      const f = fixture(scope); mutate(f);
      await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body));
      assert.deepEqual(f.writes, []);
    }
  });
  test(scope + ': historical submitted/verified work and approval-only jobs are retained without blocking', async () => {
    for (const status of ['SUBMITTED', 'VERIFIED']) {
      const f = fixture(scope);
      f.row.data.driverOperations.works.push({ id: 'work', billId: 'bill', status });
      const before = structuredClone(f.row.data.driverOperations);
      assert.equal((await f.service.context(f.tx, f.user, f.id)).canDelete, true);
      await f.service.remove(f.tx, f.user, f.id, f.body);
      assert.deepEqual(f.row.data.driverOperations, before);
    }
  });
  test(scope + ': service authorization protects remove/restore/context even without child bills', async () => {
    for (const method of ['context', 'remove', 'restore']) {
      const f = fixture(scope); f.row.bills = [];
      await assert.rejects(f.service[method](f.tx, { id: 'customer', role: 'CUSTOMER' }, f.id, f.body), e => e.status === 403);
      assert.deepEqual(f.writes, []);
    }
  });
}
test('journey: missing shared job and restore child references cannot be skipped', async () => {
  const f = fixture('journey'); f.jobs.shared = null;
  await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body)); assert.deepEqual(f.writes, []);
  const restore = fixture('journey'); restore.row.deletedAt = new Date(); restore.row.data.trash = { billIds: ['missing'], previousArchivedAt: null };
  await assert.rejects(restore.service.restore(restore.tx, restore.user, restore.id, restore.body)); assert.deepEqual(restore.writes, []);
});
for (const scope of ['bill', 'journey']) {
  test(scope + ': metadata charge roots preserve unpaid source and reject broken ownership', async () => {
    for (const broken of [null, 'missing', 'job', 'bill', 'journey', 'work', 'kind']) {
      const f = fixture(scope);
      const charge = recorded('job', { kind: 'REVENUE', tariffSnapshot: { billId: 'bill', journeyId: 'journey', workId: 'work' } });
      f.jobs.job.charges = [charge];
      f.row.data.driverOperations.works = [{ id: 'work', billId: 'bill', revenue: { chargeId: charge.id } }];
      if (broken === 'missing') f.row.data.driverOperations.works[0].revenue.chargeId = 'missing';
      else if (broken === 'job') charge.jobId = 'other';
      else if (broken === 'kind') charge.kind = 'COST';
      else if (broken) charge.tariffSnapshot[broken + 'Id'] = 'other';
      if (broken) { await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body)); assert.deepEqual(f.writes, []); }
      else { const before = structuredClone(charge); await f.service.remove(f.tx, f.user, f.id, f.body); assert.deepEqual(charge, before); }
    }
  });
  test(scope + ': version race between guard reads and update makes zero writes', async () => {
    const f = fixture(scope), target = scope === 'bill' ? f.bill : f.row;
    const initial = structuredClone(target), find = f.tx.jobOrder.findUnique;
    f.tx.jobOrder.findUnique = async q => { const result = await find(q); target.version = 2; return result; };
    const model = scope === 'bill' ? f.tx.seaBill : f.tx.shippingJourney;
    const originalRead = model.findUnique;
    let first = true;
    model.findUnique = async q => { if (first) { first = false; return initial; } return originalRead(q); };
    const update = model.update;
    model.update = async q => { if (q.where.version !== target.version) throw Object.assign(new Error('Version race'), { status: 409 }); return update(q); };
    await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body), e => e.status === 409);
    assert.deepEqual(f.writes, []);
  });
}
test('journey restore rejects occupied journey and child identities before writes', async () => {
  for (const occupied of ['journey', 'bill']) {
    const f = fixture('journey');
    await f.service.remove(f.tx, f.user, f.id, f.body); f.writes.length = 0;
    if (occupied === 'journey') f.tx.shippingJourney.findFirst = async () => ({ id: 'replacement' });
    else { const find = f.tx.seaBill.findFirst; f.tx.seaBill.findFirst = async q => q.where.billNumber ? { id: 'replacement', billNumber: 'BL1' } : find(q); }
    await assert.rejects(f.service.restore(f.tx, f.user, f.id, { version: 2, confirmed: true }), e => e.status === 409);
    assert.deepEqual(f.writes, []);
  }
});
test('journey: trash/restore roundtrip preserves exact financial, printed and historical source data', async () => {
  const f = fixture('journey');
  f.jobs.job.charges = [recorded('job')]; f.jobs.shared.charges = [recorded('shared')];
  f.row.data.driverOperations.archivedDispatches = [{ pdfBase64: Buffer.from('%PDF-original-byte-content').toString('base64') }];
  const before = structuredClone({ jobs: f.jobs, data: f.row.data, files: f.bill.files, history: f.bill.history });
  await f.service.remove(f.tx, f.user, f.id, f.body);
  assert.equal((await f.service.context(f.tx, f.user, f.id)).canRestore, true);
  await f.service.restore(f.tx, f.user, f.id, { version: 2, confirmed: true });
  assert.equal(f.row.deletedAt, null); assert.equal(f.row.version, 3); assert.equal(f.bill.version, 3); assert.equal(f.bill.registerIdentity, 'BL1');
  assert.equal(f.bill.registerData.trash, undefined);
  assert.deepEqual({ jobs: f.jobs, data: f.row.data, files: f.bill.files, history: f.bill.history }, before);
});
test('journey: shared paid payroll and job lifecycle are preflighted before any child write', async () => {
  for (const mutate of [
    f => f.jobs.shared.charges.push(recorded('shared', { tariffSnapshot: { driverPayrollSnapshot: { workIds: ['work'], paidAmount: '120000.00' } } })),
    f => f.jobs.shared.status = 'CLOSED',
    f => f.row.data.driverBons.push({ status: 'COMPLETED', paymentDate: '2026-10-01' }),
  ]) {
    const f = fixture('journey'); mutate(f);
    await assert.rejects(f.service.remove(f.tx, f.user, f.id, f.body), e => e.status === 409);
    assert.deepEqual(f.writes, []);
  }
});
