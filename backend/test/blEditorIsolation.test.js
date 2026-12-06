const test = require('node:test');
const assert = require('node:assert/strict');
const sea = require('../src/services/seaBills');

// Exercise the real service with fixture persistence only. Unknown models/methods
// fail closed; the isolated runner additionally blocks shared Prisma and .env.
function fixture() {
  const packing = {id: 'packing', jobId: 'job', direction: 'INBOUND', recordNumber: 'PL-ORIGINAL', externalNumber: 'SOURCE-1', senderName: 'Original supplier', recipientName: 'Receiver', packages: 10, grossWeightKg: '100', volumeCbm: '2'};
  let allocations = [{id: 'allocation-original', billId: 'bill', packingListId: packing.id, packages: 10, grossWeightKg: '100', volumeCbm: '2', scope: null, declaredSnapshot: sea.declared(packing)}];
  const bill = {...sea.metadata({billNumber: 'BL-EDITOR', shipperName: 'Original shipper', containers: [{number: 'BOX', seal: 'SEAL', size: '20'}]}), id: 'bill', jobId: 'job', shipmentId: 'leg', documentId: 'document', journeyId: 'journey', version: 1, contentVersion: 1, files: [{id: 'original-file', category: 'FINAL', filename: 'synthetic-immutable.pdf', contentVersion: 1}], history: [], internalStatus: 'SEA_UNCHECKED', releaseStatus: 'SEA_RELEASE_PENDING', registerIdentity: 'BL-EDITOR', registerData: {containers: [{number: 'BOX', seal: 'SEAL', size: '20'}]}, shipment: {id: 'leg', mode: 'SEA', status: 'PENDING'}};
  const job = {id: 'job', status: 'IN_PROGRESS', jobType: 'RECEIVER'};
  const parent = {id: 'journey', version: 1, data: {driverOperations: {works: [], budgets: [], quotaRequests: [], recaps: [], archivedDispatches: [{filename: 'synthetic-archive.pdf', sha256: 'fixture-only'}]}}};
  const calls = [], writes = [], revisions = [], others = [];
  const read = () => ({...bill, allocations: allocations.map(row => ({...row, packingList: {...packing}}))});
  const apply = (row, data) => {
    for (const [key, value] of Object.entries(data)) {
      if (key === 'allocations') allocations.push(...value.create.map((entry, index) => ({...entry, id: `replacement-${index}`, billId: bill.id})));
      else row[key] = value?.increment ? row[key] + value.increment : value;
    }
    return row;
  };
  const closed = (name, methods) => new Proxy(methods, {get(target, key) {assert.ok(key in target, `Unexpected fixture method ${name}.${String(key)}`); return target[key];}});
  const models = {
    jobOrder: {findUnique: async ({where}) => where.id === job.id ? job : null},
    seaBill: {
      findFirst: async ({where}) => where.id === bill.id && where.jobId === job.id ? read() : null,
      findUnique: async ({where}) => {assert.equal(where.id, bill.id); return read();},
      update: async ({where, data}) => {assert.equal(where.id, bill.id); writes.push('bill'); calls.push({name: 'bill.update', data}); apply(bill, data); return read();},
    },
    packingList: {findMany: async ({where}) => {calls.push({name: 'packing.read', where}); return where.id.in.includes(packing.id) && where.jobId === packing.jobId && where.direction === packing.direction ? [{...packing}] : [];}},
    seaBillCargo: {
      findMany: async ({where}) => {calls.push({name: 'cargo.read', where}); return others;},
      deleteMany: async ({where}) => {assert.equal(where.billId, bill.id); writes.push('cargo.delete'); const count = allocations.length; allocations = []; return {count};},
    },
    seaBillRevision: {create: async ({data}) => {writes.push('revision'); revisions.push(data); return data;}},
    jobDocument: {update: async ({where, data}) => {assert.equal(where.id, bill.documentId); writes.push('document'); return data;}},
    activityLog: {create: async ({data}) => {writes.push('audit'); return data;}},
    shippingJourney: {findUnique: async ({where}) => {assert.equal(where.id, parent.id); return parent;}, update: async ({where, data}) => {assert.equal(where.id, parent.id); writes.push('journey'); return apply(parent, data);}},
  };
  const tx = closed('tx', Object.fromEntries(Object.entries(models).map(([name, methods]) => [name, closed(name, methods)])));
  return {tx, bill, packing, job, parent, calls, writes, revisions, others, read};
}
const edit = (f, body) => sea.updateBill(f.tx, {id: 'staff'}, f.job.id, f.bill.id, {version: f.bill.version, ...body});

test('ordinary shipper correction preserves allocation identity and declared evidence after source PL changes', async () => {
  const f = fixture();
  const originalAllocations = JSON.parse(JSON.stringify(f.read().allocations));
  f.packing.senderName = 'Changed current supplier';
  const source = structuredClone(f.packing), files = structuredClone(f.bill.files), parent = structuredClone(f.parent);
  const saved = await edit(f, {shipperName: 'Corrected shipper'});
  assert.equal(saved.shipperName, 'Corrected shipper');
  assert.deepEqual(saved.allocations, originalAllocations.map(row => ({...row, packingList: source})), 'an unrelated edit must not replace allocation IDs or historical declaredSnapshot');
  assert.deepEqual(f.calls.filter(row => ['packing.read', 'cargo.read'].includes(row.name)), []);
  assert.equal(f.writes.includes('cargo.delete'), false);
  assert.equal(Object.hasOwn(f.calls.find(row => row.name === 'bill.update').data, 'allocations'), false);
  assert.ok(sea.issues(saved).includes('SEA_PACKING_CHANGED'));
  assert.deepEqual(f.packing, source);
  assert.deepEqual(f.bill.files, files);
  assert.deepEqual(f.parent, parent);
  assert.equal(saved.version, 2);
  assert.equal(f.revisions[0].snapshot.allocations[0].declaredSnapshot.senderName, 'Original supplier');
});

test('ordinary edit ignores current PL balances and role without hiding changed source evidence', async () => {
  for (const patch of [{packages: 1, grossWeightKg: '1', volumeCbm: null}, {jobId: 'foreign'}, {direction: 'OUTBOUND'}]) {
    const f = fixture(), before = sea.contentSnapshot(f.read()).allocations;
    Object.assign(f.packing, patch);
    const source = structuredClone(f.packing);
    const saved = await edit(f, {notes: 'Administrative correction'});
    assert.deepEqual(sea.contentSnapshot(saved).allocations, before);
    assert.equal(saved.allocations[0].id, 'allocation-original');
    assert.deepEqual(f.packing, source);
    assert.equal(f.calls.some(row => row.name === 'packing.read' || row.name === 'cargo.read'), false);
    assert.equal(f.writes.includes('cargo.delete'), false);
  }
});

test('legacy null allocation sentinel remains omission, not a clear or refresh', async () => {
  const f = fixture(), before = sea.contentSnapshot(f.read()).allocations;
  f.packing.senderName = 'Changed current supplier';
  const saved = await edit(f, {allocations: null, notes: 'Legacy caller'});
  assert.deepEqual(sea.contentSnapshot(saved).allocations, before);
  assert.equal(saved.allocations[0].id, 'allocation-original');
  assert.equal(f.calls.some(row => row.name === 'packing.read' || row.name === 'cargo.read'), false);
});

test('explicit allocation reselection still validates ownership and refreshes declared evidence', async () => {
  const f = fixture();
  f.packing.senderName = 'Explicitly reviewed current supplier';
  const source = structuredClone(f.packing);
  const saved = await edit(f, {allocations: [{packingListId: 'packing', packages: 10, grossWeightKg: '100', volumeCbm: '2'}]});
  assert.equal(saved.allocations[0].id, 'replacement-0');
  assert.deepEqual(saved.allocations[0].declaredSnapshot, sea.declared(f.packing));
  assert.deepEqual(f.calls.find(row => row.name === 'packing.read').where, {id: {in: ['packing']}, jobId: 'job', direction: 'INBOUND'});
  assert.deepEqual(f.calls.find(row => row.name === 'cargo.read').where, {packingListId: {in: ['packing']}, bill: {shipmentId: 'leg', id: {not: 'bill'}}});
  assert.equal(f.writes.filter(name => name === 'cargo.delete').length, 1);
  assert.equal(sea.issues(saved).includes('SEA_PACKING_CHANGED'), false);
  assert.deepEqual(f.packing, source);
});

test('explicit empty allocations still clears cargo links', async () => {
  const f = fixture();
  const saved = await edit(f, {allocations: []});
  assert.deepEqual(saved.allocations, []);
  assert.ok(f.writes.includes('cargo.delete'));
  assert.deepEqual(f.calls.find(row => row.name === 'bill.update').data.allocations, {create: []});
});

test('explicit invalid allocations retain validation and reject before any write', async () => {
  const cases = [
    {rows: {}, status: 422, message: /valid packing lists/},
    {rows: [null], status: 422, message: /valid packing lists/},
    {rows: [{packingListId: 'packing', packages: 10}, {packingListId: 'packing', packages: 10}], status: 422, message: /distinct/},
    {rows: [{packingListId: 'foreign', packages: 10}], status: 422, message: /belong/},
    {rows: [{packingListId: 'packing', packages: 10}], source: {direction: 'OUTBOUND'}, status: 422, message: /belong/},
    {rows: [{packingListId: 'packing', packages: 11}], status: 409, message: /exceeds/},
    {rows: [{packingListId: 'packing', packages: 9}], status: 422, message: /marks/},
    {rows: [{packingListId: 'packing', packages: 10, grossWeightKg: '101'}], status: 409, message: /exceeds/},
    {rows: [{packingListId: 'packing', packages: 10, volumeCbm: '3'}], status: 409, message: /exceeds/},
    {rows: [{packingListId: 'packing', packages: 10}], other: {packingListId: 'packing', packages: 1}, status: 409, message: /exceeds/},
  ];
  for (const row of cases) {
    const f = fixture();
    if (row.source) Object.assign(f.packing, row.source);
    if (row.other) f.others.push(row.other);
    const before = JSON.stringify(f.read());
    await assert.rejects(edit(f, {allocations: row.rows}), error => error.status === row.status && row.message.test(error.message));
    assert.deepEqual(f.writes, []);
    assert.equal(JSON.stringify(f.read()), before);
  }
});

test('omitting allocations retains job ownership, lifecycle and optimistic version guards', async () => {
  const cases = [
    {prepare: f => {f.job.status = 'CLOSED';}, status: 409},
    {prepare: f => {f.job.status = 'CANCELLED';}, status: 409},
    {prepare: f => {f.bill.archivedAt = '2026-01-01';}, status: 409},
    {prepare: f => {f.bill.registerData.archivedAt = '2026-01-01';}, status: 409},
    {prepare: f => {f.bill.shipment.status = 'CANCELLED';}, status: 409},
    {prepare: f => {f.bill.shipment.mode = 'AIR';}, status: 409},
    {body: {version: 2}, status: 409},
    {wrongJob: true, status: 404},
  ];
  for (const row of cases) {
    const f = fixture();
    row.prepare?.(f);
    const before = JSON.stringify(f.read());
    await assert.rejects(sea.updateBill(f.tx, {id: 'staff'}, row.wrongJob ? 'foreign' : f.job.id, f.bill.id, {version: 1, shipperName: 'Correction', ...row.body}), error => error.status === row.status);
    assert.deepEqual(f.writes, []);
    assert.equal(JSON.stringify(f.read()), before);
  }
});

test('approved material edit still requires a revision note without rewriting allocations', async () => {
  const f = fixture();
  f.bill.approvedSnapshot = sea.contentSnapshot(f.read());
  f.bill.internalStatus = 'SEA_MATCHED';
  const allocations = sea.contentSnapshot(f.read()).allocations;
  await assert.rejects(edit(f, {shipperName: 'Correction'}), /Revision note/);
  assert.deepEqual(f.writes, []);
  const saved = await edit(f, {shipperName: 'Correction', revisionNote: 'Corrected against original B/L'});
  assert.equal(saved.internalStatus, 'SEA_UNCHECKED');
  assert.deepEqual(sea.contentSnapshot(saved).allocations, allocations);
  assert.equal(saved.allocations[0].id, 'allocation-original');
});

test('container edits retain historical work ownership locks before any write', async () => {
  for (const containers of [[], [{number: 'OTHER', size: '20'}], [{number: 'BOX', seal: 'CHANGED', size: '20'}], [{number: 'BOX', seal: 'SEAL', size: '40'}]]) {
    const f = fixture();
    f.parent.data.driverOperations.works = [{id: 'reserved-work', status: 'SUBMITTED', containerNumber: 'BOX', containerKey: 'BOX'}];
    const before = JSON.stringify({bill: f.read(), parent: f.parent});
    await assert.rejects(edit(f, {containers}), error => error.status === 409 && /Kontainer sudah dipakai/.test(error.message));
    assert.deepEqual(f.writes, []);
    assert.equal(JSON.stringify({bill: f.read(), parent: f.parent}), before);
  }
});

test('permitted container corrections preserve independent cargo, operational extras and immutable file metadata', async () => {
  const f = fixture();
  f.bill.containers[0].driverName = 'Historical operator';
  f.packing.senderName = 'Current supplier';
  const allocations = sea.contentSnapshot(f.read()).allocations, files = structuredClone(f.bill.files), parentData = structuredClone(f.parent.data);
  const saved = await edit(f, {containers: [{number: 'BOX', seal: 'CORRECTED'}]});
  assert.equal(saved.containers[0].seal, 'CORRECTED');
  assert.equal(saved.containers[0].driverName, 'Historical operator');
  assert.deepEqual(sea.contentSnapshot(saved).allocations, allocations);
  assert.equal(saved.allocations[0].id, 'allocation-original');
  assert.deepEqual(f.bill.files, files);
  assert.deepEqual(f.parent.data, parentData);
  assert.equal(f.parent.version, 2);
  assert.equal(f.calls.some(row => row.name === 'packing.read' || row.name === 'cargo.read'), false);
});
