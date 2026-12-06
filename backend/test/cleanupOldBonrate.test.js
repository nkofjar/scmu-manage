'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const script = path.resolve(__dirname, '../scripts/cleanup-old-bonrate.cjs');
let cleanup = {};
try { cleanup = require(script); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
const BILL = 'MKS2604416500019';
function fixture() {
  const bill = {id: 'a', billNumber: BILL, jobId: 'job', journeyId: 'j', version: 3, containers: [{number: 'C1'}], files: [{id: 'evidence'}], document: {id: 'document'}, registerData: {}};
  const work = {id: 'old-one', billId: 'a', status: 'DRAFT', dispatches: [{id: 'pdf-one', billId: 'a', journeyId: 'j', workId: 'old-one', documentType: 'BONRATE', pdfBase64: 'immutable'}]};
  work.dispatches[0].pdfSha256 = require('node:crypto').createHash('sha256').update(Buffer.from('immutable', 'base64')).digest('hex');
  const parent = {id: 'j', version: 7, bills: [bill, {id: 'b'}], data: {unrelated: {keep: true}, driverOperations: {works: [work, {id: 'sibling', billId: 'b'}], budgets: [{rb: 2}], archivedDispatches: []}}};
  const assessment = {version: 7, billVersion: 3, readOnly: false, works: [{id: work.id, deleteBlockedReason: null}]};
  return {bill, parent, assessment};
}

test('offline plan is deterministic, does not mutate source, and exposes no PDF bytes', () => {
  assert.equal(typeof cleanup.createPlan, 'function', 'offline safe planner is implemented');
  const f = fixture(), before = structuredClone(f);
  const plan = cleanup.createPlan({...f, charges: []}, ['old-one']);
  assert.deepEqual(f, before);
  assert.equal(plan.billNumber, BILL);
  assert.deepEqual(plan.workIds, ['old-one']);
  assert.deepEqual(plan.preserveDispatchIds, ['pdf-one']);
  assert.equal(plan.executable, false);
  assert(plan.blockers.includes('OFFLINE_SERVICE_GUARDS_UNVERIFIED'));
  assert(!JSON.stringify(plan).includes('immutable'));
  assert.equal(plan.planHash, cleanup.createPlan({...f, charges: []}, ['old-one']).planHash);
  f.parent.version++;
  assert.notEqual(plan.planHash, cleanup.createPlan({...f, charges: []}, ['old-one']).planHash);
});

test('planner fails closed on shared, new-economics, financially linked, missing, readonly and incomplete scope', () => {
  for (const mode of ['shared', 'new', 'blocked', 'missing', 'readonly', 'no-assessment', 'foreign-pdf', 'ambiguous-owner', 'payment', 'foreign-charge']) {
    const f = fixture(); let charges = [];
    const work = f.parent.data.driverOperations.works[0];
    if (mode === 'shared') work.deliveries = [{billId: 'b'}];
    if (mode === 'new') work.economicRole = 'COMPANY_REVENUE';
    if (mode === 'blocked') f.assessment.works[0].deleteBlockedReason = 'payroll locked';
    if (mode === 'missing') work.id = 'other';
    if (mode === 'readonly') f.assessment.readOnly = true;
    if (mode === 'no-assessment') delete f.assessment;
    if (mode === 'foreign-pdf') work.dispatches[0].billId = 'b';
    if (mode === 'ambiguous-owner') delete work.billId;
    if (mode === 'payment' || mode === 'foreign-charge') charges = [{id: 'charge', kind: 'COST', jobId: 'job', tariffKey: 'OPS_WORK:old-one', tariffSnapshot: {type: 'OPERATIONAL_COST', source: 'BONRATE', billId: mode === 'foreign-charge' ? 'b' : 'a', journeyId: 'j', workId: 'old-one'}, payments: mode === 'payment' ? [{id: 'paid'}] : []}];
    const plan = cleanup.createPlan({...f, charges}, ['old-one'], {database: true});
    assert.equal(plan.executable, false, mode);
    assert(plan.blockers.length, mode);
  }
  const f = fixture();
  assert.throws(() => cleanup.createPlan({...f, bill: {...f.bill, billNumber: 'OTHER'}}, ['old-one']));
  assert.equal(cleanup.createPlan({...f, charges: []}, ['old-one'], {database: true}).executable, true);
});

function runtimeFixture() {
  let state = {...fixture(), charges: []}; const calls = [];
  const tx = {
    $queryRaw: async (sql, ...values) => { calls.push(['lock', sql.join('?'), values]); return [{id: values[0]}]; },
    $executeRaw: async sql => { calls.push(['readonly', sql.join('')]); return 0; },
    seaBill: {findMany: async query => { calls.push(['lookup', query]); return [state.bill]; }, findUnique: async () => state.bill},
    shippingJourney: {findUnique: async () => state.parent, update: async ({where, data}) => { assert.equal(where.id, 'j'); state.parent.data = data.data; state.parent.version++; }},
    jobCharge: {findMany: async () => state.charges, delete: async ({where}) => { state.charges = state.charges.filter(c => c.id !== where.id); }},
    user: {findUnique: async () => ({id: 'operator', role: 'ADMIN', isActive: true})},
    activityLog: {create: async () => {}}
  };
  const runtime = {STAFF: ['ADMIN'], scoped: {
    // blRegister.get includes this journey projection, not just B/L-owned fields.
    context: async () => ({bill: {...state.bill, journey: structuredClone(Object.fromEntries([
      'id', 'number', 'vesselName', 'voyageNumber', 'archivedAt', 'deletedAt',
      'departureDate', 'arrivalDate', 'version', 'data'
    ].map(key => [key, state.parent[key]])))}, parent: state.parent}),
    list: async () => ({...state.assessment, version: state.parent.version, billVersion: state.bill.version, works: state.parent.data.driverOperations.works.filter(w => w.billId === 'a').map(w => ({id: w.id, deleteBlockedReason: null}))}),
    deleteWork: async (guarded, actor, billId, workId, body) => {
      calls.push(['delete', actor.id, billId, workId, body.version]);
      const ops = structuredClone(state.parent.data.driverOperations), w = ops.works.find(w => w.id === workId);
      ops.works = ops.works.filter(w => w.id !== workId); ops.archivedDispatches.push(...w.dispatches);
      await guarded.shippingJourney.update({where: {id: 'j'}, data: {data: {...state.parent.data, driverOperations: ops}, version: {increment: 1}}});
      return {id: workId, deleted: true, version: body.version + 1};
    }
  }, prisma: {$transaction: async (fn, options) => { calls.push(['transaction', options]); const before = structuredClone(state); try { return await fn(tx); } catch (error) { state = before; throw error; }}}};
  return {runtime, calls, getState: () => state};
}
function databaseArgs(extra = []) { return cleanup.parseArgs(['--bill', BILL, '--database', '--allow-database-access', '--work-id', 'old-one', ...extra]); }

test('production-shaped nested journey allows valid cleanup while database dry run stays read-only', async () => {
  assert.equal(typeof cleanup.runDatabase, 'function', 'transactional service runner is implemented');
  const f = runtimeFixture(), before = structuredClone(f.getState());
  const dry = await cleanup.runDatabase(databaseArgs(), f.runtime);
  assert.equal(dry.mode, 'dry-run'); assert.deepEqual(f.getState(), before);
  assert(f.calls.some(c => c[0] === 'readonly')); assert(!f.calls.some(c => c[0] === 'delete'));
  f.calls.length = 0;
  const args = databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', dry.plan.planHash]);
  const result = await cleanup.runDatabase(args, f.runtime);
  assert.equal(result.mode, 'executed');
  assert.equal(f.getState().parent.data.driverOperations.works[0].id, 'sibling');
  assert.deepEqual(f.getState().parent.data.driverOperations.archivedDispatches, before.parent.data.driverOperations.works[0].dispatches);
  assert.deepEqual(f.getState().bill, before.bill);
  assert(f.calls.findIndex(c => c[0] === 'lock') < f.calls.findIndex(c => c[0] === 'delete'));
  assert(f.calls.filter(c => c[0] === 'lock').every(c => c[1].includes('FOR UPDATE')));
  assert.equal(f.calls[0][1].isolationLevel, 'Serializable');
  const projected = await f.runtime.scoped.context(null, 'a');
  assert.equal(projected.bill.journey.version, before.parent.version + 1);
  assert.deepEqual(projected.bill.journey.data, f.getState().parent.data);
});

test('nested journey projection does not mask unrelated B/L mutation and rolls back cleanup', async () => {
  for (const field of ['registerData', 'containers', 'files', 'document', 'journeyId']) {
    const f = runtimeFixture();
    const dry = await cleanup.runDatabase(databaseArgs(), f.runtime), before = structuredClone(f.getState());
    const original = f.runtime.scoped.deleteWork;
    f.runtime.scoped.deleteWork = async (...args) => {
      const result = await original(...args);
      f.getState().bill[field] = field === 'journeyId' ? 'other-journey' : { unexpected: true };
      return result;
    };
    await assert.rejects(cleanup.runDatabase(databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', dry.plan.planHash]), f.runtime), /B\/L, containers or documents changed/, field);
    assert.deepEqual(f.getState(), before, field);
  }
});

test('dedicated parent verification still rolls back unrelated journey data or version mutation', async () => {
  for (const field of ['data', 'version']) {
    const f = runtimeFixture();
    const dry = await cleanup.runDatabase(databaseArgs(), f.runtime), before = structuredClone(f.getState());
    const original = f.runtime.scoped.deleteWork;
    f.runtime.scoped.deleteWork = async (...args) => {
      const result = await original(...args);
      if (field === 'data') f.getState().parent.data.unrelated.keep = false;
      else f.getState().parent.version++;
      return result;
    };
    await assert.rejects(cleanup.runDatabase(databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', dry.plan.planHash]), f.runtime), field === 'data' ? /Unrelated journey data changed/ : /Unexpected journey version/);
    assert.deepEqual(f.getState(), before, field);
  }
});

test('stale plan and forbidden service writes roll back without cross-scope or document deletion', async () => {
  const f = runtimeFixture(), dry = await cleanup.runDatabase(databaseArgs(), f.runtime);
  const args = databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', dry.plan.planHash]);
  f.getState().parent.version++;
  await assert.rejects(cleanup.runDatabase(args, f.runtime), /plan changed/i);
  assert(!f.calls.some(c => c[0] === 'delete'));
  for (const mode of ['master', 'foreign-work', 'bill-delete', 'pdf-loss']) {
    const g = runtimeFixture(), p = await cleanup.runDatabase(databaseArgs(), g.runtime), before = structuredClone(g.getState());
    g.runtime.scoped.deleteWork = async tx => {
      if (mode === 'master') return tx.driver.delete({where: {id: 'master'}});
      if (mode === 'bill-delete') return tx.seaBill.delete({where: {id: 'a'}});
      if (mode === 'foreign-work') return tx.shippingJourney.update({where: {id: 'other'}, data: {}});
      return tx.shippingJourney.update({where: {id: 'j'}, data: {data: {driverOperations: {works: [], archivedDispatches: []}}, version: {increment: 1}}});
    };
    await assert.rejects(cleanup.runDatabase({...args, planHash: p.plan.planHash}, g.runtime), undefined, mode);
    assert.deepEqual(g.getState(), before, mode);
  }
});

test('CLI offline mode and invalid execute never load application runtime or environment', async () => {
  assert.equal(typeof cleanup.main, 'function', 'CLI entry point is implemented');
  const outputs = [], f = fixture(); let reads = 0;
  const io = {readFile: async () => { reads++; return JSON.stringify({...f, charges: []}); }, write: value => outputs.push(value), loadRuntime: () => assert.fail('application runtime forbidden')};
  assert.equal(await cleanup.main(['--bill', BILL, '--snapshot', 'fixture.json', '--work-id', 'old-one'], io), 2);
  assert.equal(reads, 1); assert.equal(outputs[0].mode, 'offline-dry-run');
  await assert.rejects(cleanup.main(['--bill', BILL, '--execute'], io));
  assert.equal(reads, 1);
});

test('normal HTTP deletion service runs through guarded transaction with all dependencies mocked fail closed', async () => {
  const f = runtimeFixture();
  const fail = (ok, message, status = 422) => { if (!ok) throw Object.assign(new Error(message), {status}); };
  const modules = {
    './jpt': {fail, STAFF: ['ADMIN'], integer: Number, mutableJob: async () => {}, audit: async (tx, user, action, entity, entityId, metadata) => tx.activityLog.create({data: {userId: user.id, action, entity, entityId, metadata}})},
    './blRegister': {get: async () => f.getState().bill, normalize: () => ({containers: [{number: 'C1'}]})},
    './journeys': {get: async () => f.getState().parent, mutable: (parent, version) => fail(parent.version === version, 'stale', 409)},
    './driverOperations': {state: row => structuredClone({budgets: [], recaps: [], quotaRequests: [], ...row.data.driverOperations}), payrollDeleteBlockedReason: () => null},
    './driverTariffs': {key: String}, './registerLifecycle': {isTrashed: () => false},
    './driverDeliveries': {billIds: work => [...new Set([work.billId, ...(work.deliveries || []).map(d => d.billId)].filter(Boolean))]},
    './driverDispatch': {pdf: d => { assert.equal(d.pdfBase64, 'immutable'); return Buffer.from(d.pdfBase64); }}
  };
  const filename = path.resolve(__dirname, '../src/services/billDriverOperations.js');
  const source = require('node:fs').readFileSync(filename, 'utf8');
  const loaded = new Module(filename); loaded.filename = filename;
  loaded.require = name => { assert(Object.hasOwn(modules, name), 'Unmocked production dependency: ' + name); return modules[name]; };
  loaded._compile(source, filename);
  f.runtime.scoped.deleteWork = loaded.exports.deleteWork;
  const plan = await cleanup.runDatabase(databaseArgs(), f.runtime);
  const result = await cleanup.runDatabase(databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', plan.plan.planHash]), f.runtime);
  assert.equal(result.results[0].deleted, true);
  assert.equal(f.getState().parent.data.driverOperations.archivedDispatches[0].pdfBase64, 'immutable');
  assert.equal(f.getState().parent.data.driverOperations.works[0].id, 'sibling');
});

test('dry-run rejects missing and corrupt published PDF bytes before any execution', () => {
  for (const mode of ['missing', 'corrupt']) {
    const f = fixture();
    if (mode === 'missing') delete f.parent.data.driverOperations.works[0].dispatches[0].pdfBase64;
    else f.parent.data.driverOperations.works[0].dispatches[0].pdfSha256 = '0'.repeat(64);
    assert.equal(cleanup.createPlan({...f, charges: []}, ['old-one'], {database: true}).executable, false, mode);
  }
});

test('snapshot comparison preserves Prisma-like decimal and Date serialization', async () => {
  class DecimalLike { constructor(value) { this.value = value; } toJSON() { return this.value; } }
  const f = runtimeFixture(); f.getState().bill.registerAmount = new DecimalLike('100.00'); f.getState().bill.createdAt = new Date('2026-01-01');
  const dry = await cleanup.runDatabase(databaseArgs(), f.runtime);
  const result = await cleanup.runDatabase(databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', dry.plan.planHash]), f.runtime);
  assert.equal(result.mode, 'executed');
});

test('multiple explicit IDs advance service version serially and delete only owned legacy charges', async () => {
  const f = runtimeFixture();
  const first = f.getState().parent.data.driverOperations.works[0];
  f.getState().parent.data.driverOperations.works.push({...structuredClone(first), id: 'old-two', dispatches: []});
  const charge = {id: 'cost-one', kind: 'COST', jobId: 'job', tariffKey: 'OPS_WORK:old-one', tariffSnapshot: {type: 'OPERATIONAL_COST', source: 'BONRATE', billId: 'a', journeyId: 'j', workId: 'old-one'}, payments: []};
  f.getState().charges.push(charge);
  const original = f.runtime.scoped.deleteWork;
  f.runtime.scoped.deleteWork = async (tx, actor, billId, workId, body) => {
    if (workId === 'old-one') await tx.jobCharge.delete({where: {id: 'cost-one'}});
    return original(tx, actor, billId, workId, body);
  };
  const args = databaseArgs(); args.workIds.push('old-two');
  const dry = await cleanup.runDatabase(args, f.runtime);
  const result = await cleanup.runDatabase({...args, execute: true, confirm: cleanup.CONFIRM, actorId: 'operator', planHash: dry.plan.planHash}, f.runtime);
  assert.deepEqual(result.results.map(r => r.version), [8, 9]);
  assert.deepEqual(f.getState().charges, []);
  assert.deepEqual(f.getState().parent.data.driverOperations.works.map(w => w.id), ['sibling']);
});

test('post-delete verification still queries the removed work charge identities', async () => {
  const f = runtimeFixture();
  f.getState().charges.push({id: 'not-deleted', kind: 'COST', jobId: 'job', tariffKey: 'OPS_WORK:old-one', payments: [], tariffSnapshot: {type: 'OPERATIONAL_COST', source: 'BONRATE', billId: 'a', journeyId: 'j', workId: 'old-one'}});
  // Emulate predicates instead of returning all rows regardless of the query.
  const baseTransaction = f.runtime.prisma.$transaction;
  f.runtime.prisma.$transaction = (fn, options) => baseTransaction(tx => {
    tx.jobCharge.findMany = async ({where}) => f.getState().charges.filter(c => where.OR.some(p => p.tariffKey === c.tariffKey || p.id === c.id || p.tariffSnapshot?.path?.join() === 'workId' && p.tariffSnapshot.equals === c.tariffSnapshot.workId));
    return fn(tx);
  }, options);
  const dry = await cleanup.runDatabase(databaseArgs(), f.runtime);
  const before = structuredClone(f.getState());
  await assert.rejects(cleanup.runDatabase(databaseArgs(['--execute', '--confirm', cleanup.CONFIRM, '--actor-id', 'operator', '--plan-hash', dry.plan.planHash]), f.runtime), /Charge deletion not verified/);
  assert.deepEqual(f.getState(), before);
});

test('argument boundary is exact, dry-run first, and rejects unsafe execution before runtime loading', () => {
  assert.equal(typeof cleanup.parseArgs, 'function', 'safe scoped cleanup CLI is implemented');
  const args = cleanup.parseArgs(['--bill', BILL, '--snapshot', 'fixture.json', '--work-id', 'old-one']);
  assert.equal(args.execute, false);
  assert.deepEqual(args.workIds, ['old-one']);
  for (const argv of [[], ['--bill', BILL.toLowerCase()], ['--bill', BILL + ' '],
    ['--bill', BILL, '--all'], ['--bill', BILL, '--snapshot', 'f', '--work-id', 'w', '--execute'],
    ['--bill', BILL, '--database', '--work-id', 'w'],
    ['--bill', BILL, '--snapshot', 'f', '--work-id', 'w', '--work-id', 'w']]) {
    assert.throws(() => cleanup.parseArgs(argv));
  }
});
