const test = require('node:test');
const assert = require('node:assert/strict');
const operations = require('../src/services/driverOperations');
const register = require('../src/services/blRegister');
const sea = require('../src/services/seaBills');

// Real service boundaries with fixture-only persistence; shared DB stays blocked by the runner.
function fixture(works = []) {
  const bill = {
    id: 'bill', jobId: 'job', journeyId: 'journey', shipmentId: 'shipment', documentId: 'document',
    billNumber: 'BL-SOURCE', version: 1, contentVersion: 1, files: [], allocations: [], history: [],
    containers: [{number: 'A', seal: 'original'}],
    registerData: {containers: [{number: 'A', size: '20', seal: 'original'}]},
    shipment: {id: 'shipment', mode: 'SEA', status: 'PENDING'}, job: {status: 'IN_PROGRESS'},
  };
  const parent = {id: 'journey', version: 7, data: {
    driverOperations: {
      budgets: [{containerKey: 'A', number: 'A', size: '20', rb: 0, rk: 0, lockedAt: '2020-01-01'}],
      works: structuredClone(works), recaps: [{id: 'historical-payroll', chargeId: 'payroll-charge', voidedAt: '2020-01-02'}],
      quotaRequests: [{id: 'historical-request', evidenceFileIds: ['old-proof']}],
      archivedDispatches: [{id: 'archive', filename: 'immutable.pdf', sha256: 'historical-digest'}],
    }, preserved: {financialSnapshot: {amount: '1200.00'}},
  }};
  const writes = [];
  const apply = (row, data) => {
    for (const [key, value] of Object.entries(data)) row[key] = value?.increment ? row[key] + value.increment : key === 'allocations' ? value.create : value;
    return row;
  };
  const tx = {
    shippingJourney: {findUnique: async () => parent, update: async ({data}) => {writes.push('journey'); return apply(parent, data);}},
    seaBill: {findUnique: async () => bill, findFirst: async ({where}) => where.id === bill.id ? bill : null,
      update: async ({data}) => {writes.push('bill'); return apply(bill, data);}},
    jobOrder: {findUnique: async () => ({id: 'job', status: 'IN_PROGRESS', jobType: 'RECEIVER'})},
    seaBillCargo: {findMany: async () => [], deleteMany: async () => {writes.push('cargo'); return {count: 0};}},
    packingList: {findMany: async () => []},
    seaBillRevision: {create: async () => {writes.push('revision'); return {}; }},
    jobDocument: {update: async () => {writes.push('document'); return {}; }},
    activityLog: {create: async () => {writes.push('audit'); return {}; }},
  };
  for (const name of ['jobCharge', 'payment', 'directorApproval']) tx[name] = new Proxy({}, {get() {assert.fail('Container edit must not mutate financial or approval records');}});
  return {bill, parent, tx, writes};
}
const editors = {
  register: (f, containers) => register.update(f.tx, {id: 'staff'}, f.bill.id, {version: 1, containers}),
  legacy: (f, containers) => sea.updateBill(f.tx, {id: 'staff'}, f.bill.jobId, f.bill.id, {version: 1, containers}),
};

test('container ownership validation no longer tells operators to select a quota container', () => {
  const f = fixture();
  const row = {...f.parent, bills: [f.bill], files: []};
  assert.throws(() => operations.normalizeWork({containerNumber: 'A', deliveries: [{billId: 'bill', containerNumber: 'A', items: [], evidenceFileIds: []}]}, row, {status: 'DRAFT'}), error => error.status === 422 && error.message === 'Pilih B/L utama untuk kontainer pekerjaan.');
});

test('uncalled director-era sea verification writers are deleted, not retained as dormant exports', () => {
  assert.equal(Object.hasOwn(sea, 'verify'), false);
  assert.equal(Object.hasOwn(sea, 'markMatched'), false);
  for(const name of ['verification','correction','confirmRelease','checkSeaClosure']) assert.equal(Object.hasOwn(sea,name),false);
  const jpt = require('../src/services/jpt');
  assert.equal(Object.hasOwn(jpt,'closeJob'),false);
  assert.equal(typeof require('../src/services/financialSettlement').requireSettledFinancials,'function');
  assert.equal(typeof jpt.financials, 'function');
  assert.equal(typeof jpt.mutableJob, 'function');
});

for (const [name, edit] of Object.entries(editors)) {
  test(`${name} container edit ignores quota-only lockedAt and retains historical finance and PDF metadata`, async () => {
    for (const containers of [[{number: 'A', size: '40', seal: 'corrected'}], [{number: 'B', size: '20', seal: 'new'}], []]) {
      const f = fixture(), historical = structuredClone(f.parent.data);
      await edit(f, containers);
      const read = await register.get(f.tx, f.bill.id);
      assert.deepEqual(register.normalize({}, read).containers.map(({number, size, seal}) => ({number, size, seal})), containers);
      assert.deepEqual(f.parent.data, historical);
      assert.ok(f.writes.includes('bill'));
      assert.ok(f.parent.version > 7, 'preserve source version invalidation');
    }
  });
}

const protectedWorks = [
  {id: 'submitted', status: 'SUBMITTED', containerKey: 'A', containerNumber: 'A'},
  {id: 'verified', status: 'VERIFIED', containerKey: 'A', containerNumber: 'A', payrollId: 'historical-payroll'},
  {id: 'printed', status: 'CANCELLED', recordingPolicy: 'POST_DELIVERY', containerNumber: 'A', dispatches: [{documentType: 'BONRATE', filename: 'original.pdf'}]},
  {id: 'actual-delivery', status: 'DRAFT', recordingPolicy: 'POST_DELIVERY', containerNumbers: ['A'], receivedDate: '2020-01-01', deliveries: [{billId: 'bill', containerNumber: 'A', recipient: 'Recipient', destination: 'Delivered destination', receivedDate: '2020-01-01', items: [{owner: 'Owner', collyCount: 1, collyType: 'BOX', goodsType: 'Goods'}], evidenceFileIds: []}]},
  {id: 'child-reference', status: 'VERIFIED', containerNumber: 'OTHER', deliveries: [{billId: 'bill', containerNumber: 'A'}]},
  {id: 'second-container', status: 'SUBMITTED', containerNumbers: ['OTHER', 'A']},
];
for (const [name, edit] of Object.entries(editors)) {
  test(`${name} actual or historical work still rejects source identity changes before any write`, async () => {
    for (const work of protectedWorks) for (const containers of [[], [{number: 'A', size: '40', seal: 'original'}], [{number: 'A', size: '20', seal: 'changed'}], [{number: 'B', size: '20'}]]) {
      const f = fixture([work]);
      f.parent.data.driverOperations.budgets = [];
      const before = structuredClone(f.parent);
      await assert.rejects(edit(f, containers), error => error.status === 409 && /Kontainer sudah dipakai/.test(error.message), work.id);
      assert.deepEqual(f.writes, []);
      assert.deepEqual(f.parent, before);
      assert.equal(f.bill.version, 1);
    }
  });
  test(`${name} existing work permits operational-only edits without changing its historical source`, async () => {
    const f = fixture([protectedWorks[1]]), before = structuredClone(f.parent.data);
    await edit(f, [{number: 'A', size: '20', seal: 'original', driverName: 'Corrected operator'}]);
    assert.equal(register.normalize({}, await register.get(f.tx, f.bill.id)).containers[0].driverName, 'Corrected operator');
    assert.deepEqual(f.parent.data, before);
  });
}
