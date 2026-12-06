const test = require('node:test');
const assert = require('node:assert/strict');
const { money } = require('../src/services/jpt');

const staff = { id: 'staff', role: 'ADMIN' };

function directFixture() {
  const job = { id: 'job', jobNumber: 'JOB', status: 'BOOKED', currency: 'IDR', seaBills: [] };
  const bill = { id: 'bill', jobId: 'job', shipmentId: 'sea', billNumber: 'SPIL-BL', registerNumber: 'REG',
    carrierName: 'SPIL', version: 1, job, allocations: [], files: [],
    shipment: { mode: 'SEA', status: 'PENDING' }, containers: [{ number: 'A', size: '20' }],
    registerData: { containers: [{ number: 'A', size: '20' }] } };
  job.seaBills.push({ registerData: bill.registerData });
  const tariffs = [
    { id: 'DO', code: 'DO', description: 'Delivery order', category: 'DOCUMENT', unit: 'BL', unitPrice: '200000' },
    { id: 'DOOR', code: 'DOOR', description: 'Dooring', category: 'DOORING', unit: 'CONTAINER', size: '20', unitPrice: '3750000' },
  ].map(row => ({ ...row, currency: 'IDR', enabled: true, confirmationRequired: false }));
  const charges = [], logs = [];
  const forbidden = new Proxy({}, { get() { assert.fail('Direct tariff recording cannot touch approvals, payments or payroll'); } });
  const tx = {
    jobOrder: { findUnique: async () => job },
    seaBill: { findUnique: async () => ({ ...bill }), findFirst: async () => ({ ...bill }),
      update: async ({ data }) => { bill.version += data.version.increment; return { ...bill }; } },
    jptTariff: { findMany: async () => tariffs },
    jobCharge: {
      findFirst: async ({ where }) => charges.find(row => row.tariffKey === where.tariffKey),
      create: async ({ data }) => { const row = { id: `charge${charges.length}`, ...data }; charges.push(row); return row; },
    },
    activityLog: { create: async ({ data }) => { logs.push(data); return data; } },
    directorApproval: forbidden, payment: forbidden, driverPayroll: forbidden,
  };
  return { tx, job, bill, tariffs, charges, logs };
}

test('staff directly record exact approved tariff revenue and audit immutable snapshots without approvals', async () => {
  const register = require('../src/services/blRegister');
  for (const role of ['ADMIN', 'SUPER_ADMIN']) {
    const { tx, bill, tariffs, charges, logs } = directFixture();
    const saved = await register.charges(tx, { id: 'staff', role }, bill.id,
      { version: 1, tariffIds: ['DO', 'DOOR'], actualAmount: '1', status: 'PROPOSED' });
    assert.deepEqual(saved.approvals, []);
    assert.equal(saved.version, 2);
    assert.equal(bill.version, 2);
    assert.deepEqual(charges.map(row => [row.kind, row.status, row.estimatedAmount.toFixed(2), row.actualAmount.toFixed(2)]),
      [['REVENUE', 'APPROVED', '200000.00', '200000.00'], ['REVENUE', 'APPROVED', '3750000.00', '3750000.00']]);
    assert.deepEqual(charges.map(row => row.tariffSnapshot.approvalPolicy), ['NONE', 'NONE']);
    assert.deepEqual(logs.map(row => row.action), ['CHARGE_RECORDED', 'CHARGE_RECORDED']);
    assert.deepEqual(logs.map(row => [row.metadata.chargeId, row.metadata.seaBillId]), [['charge0', 'bill'], ['charge1', 'bill']]);
    const frozen = JSON.stringify(charges);
    tariffs[1].unitPrice = '1'; bill.carrierName = 'Tanto'; bill.registerData.containers[0].size = '40';
    assert.equal(JSON.stringify(charges), frozen);
    assert.equal(charges[1].tariffSnapshot.line.unitPrice, '3750000.00');
    assert.deepEqual(charges[1].tariffSnapshot.containerNumbers, [{ number: 'A', size: '20' }]);
    assert.equal(logs[1].metadata.tariffSnapshot.line.amount, '3750000.00');
  }
});

test('direct tariff recording retains version, lifecycle, distinct selection and existing charge locks before writes', async () => {
  const register = require('../src/services/blRegister');
  for (const change of [
    f => { f.bill.version = 2; },
    f => { f.bill.archivedAt = new Date(); },
    f => { f.bill.registerData.archivedAt = '2026-01-01'; },
    f => { f.bill.registerData.trash = { deletedAt: '2026-01-01' }; },
    f => { f.job.status = 'CLOSED'; },
    f => { f.job.status = 'CANCELLED'; },
    f => { f.bill.shipment.status = 'CANCELLED'; },
    f => { f.job.currency = 'USD'; },
    f => { f.charges.push({ id: 'legacy', tariffKey: 'bill:DOOR', status: 'PROPOSED', tariffSnapshot: { historical: true } }); },
    f => { f.charges.push({ id: 'legacy', tariffKey: 'bill:DOOR', status: 'APPROVED', tariffSnapshot: { historical: true } }); },
  ]) {
    const f = directFixture(); change(f);
    const before = JSON.stringify({ charges: f.charges, logs: f.logs, version: f.bill.version });
    await assert.rejects(register.charges(f.tx, staff, 'bill', { version: 1, tariffIds: ['DO', 'DOOR'] }), error => error.status === 409);
    assert.equal(JSON.stringify({ charges: f.charges, logs: f.logs, version: f.bill.version }), before);
  }
  const f = directFixture();
  await assert.rejects(register.charges(f.tx, staff, 'bill', { version: 1, tariffIds: ['DO', 'DO'] }), /distinct/);
  assert.equal(f.charges.length, 0); assert.equal(f.logs.length, 0); assert.equal(f.bill.version, 1);
});

test('direct tariff retry cannot duplicate or reprice a recorded charge after master changes', async () => {
  const register = require('../src/services/blRegister');
  const f = directFixture();
  await register.charges(f.tx, staff, 'bill', { version: 1, tariffIds: ['DO'] });
  const before = JSON.stringify({ charges: f.charges, logs: f.logs });
  f.tariffs[0].unitPrice = '1';
  await assert.rejects(register.charges(f.tx, staff, 'bill', { version: 1, tariffIds: ['DO'] }), /changed/);
  await assert.rejects(register.charges(f.tx, staff, 'bill', { version: 2, tariffIds: ['DO'] }), /already/);
  assert.equal(JSON.stringify({ charges: f.charges, logs: f.logs }), before); assert.equal(f.bill.version, 2);
});
