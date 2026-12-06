const test = require('node:test');
const assert = require('node:assert/strict');


const wages = require('../src/services/bonratePricing');
const costs = require('../src/services/blOperationalCosts');
const { money } = require('../src/services/jpt');
const { INTERNAL_COMPANY_ID } = require('../src/services/access');
const { requireUnambiguousInvoiceTax } = require('../src/services/invoiceTax');
const user = { id: 'staff', role: 'ADMIN' };
const json = value => JSON.parse(JSON.stringify(value));

function fixture() {
  const bill = { id: 'bill', jobId: 'job', journeyId: 'journey', version: 1, billNumber: 'BL-TAX', files: [], registerData: {}, containers: [{ number: 'C1', size: '20' }] };
  const work = { id: 'work', number: 'BON-TAX', recordingPolicy: 'POST_DELIVERY', economicPurpose: 'COMPANY_REVENUE', status: 'DRAFT', billId: 'bill', containerNumber: 'C1', size: '20', rateType: 'RB', receivedDate: '2026-01-02', tariffRegion: 'Dalam kota', tariffArea: 'CITY', wageUnit: 'RIT', tripCount: 1,
    deliveries: [{ id: 'delivery', billId: 'bill', containerNumber: 'C1', recipient: 'Owner', destination: 'Place', receivedDate: '2026-01-02', items: [{ owner: 'Owner', goodsType: 'Rice', collyType: 'BOX', collyCount: 1 }] }] };
  const journey = { id: 'journey', version: 1, bills: [bill], files: [], data: { driverOperations: { works: [work], recaps: [] } } };
  const charges = [], logs = [];
  const tx = {
    jobOrder: { findUnique: async () => ({ id: 'job', status: 'BOOKED', customerId: INTERNAL_COMPANY_ID, currency: 'IDR' }) },
    company: { findUnique: async () => ({ id: INTERNAL_COMPANY_ID, isInternal: true, isActive: true, paymentTermsDays: 30 }) },
    jptTariff: { findMany: async () => assert.fail('financial sync must not read current tariff masters') },
    shippingJourney: { findUnique: async () => journey, update: async ({ data }) => { if (data.data) journey.data = json(data.data); return journey; } },
    seaBill: { update: async () => bill },
    jobCharge: {
      findUnique: async ({ where }) => charges.find(c => where.id ? c.id === where.id : c.tariffKey === where.tariffKey) || null,
      findMany: async ({ where }) => { assert.deepEqual(where, { jobId: 'job', kind: 'REVENUE', status: 'APPROVED', invoiceItem: null }); return charges.filter(c => !c.invoiceItem); },
      create: async ({ data }) => { const charge = { ...data, tariffSnapshot: json(data.tariffSnapshot), id: 'charge', payments: [] }; charges.push(charge); return charge; },
      update: async () => assert.fail('unchanged saved revenue must not be replaced'),
    },

    activityLog: { create: async ({ data }) => { logs.push(data); return data; } },
  };
  return { tx, work, journey, charges, logs };
}

async function saveRevenue(f, policy) {
  const rate = { id: 'rate', version: 3, category: 'OTHER', cargoType: 'RB', unit: 'RIT', unitPrice: money('150000'), routeDestination: 'Dalam kota', enabled: true, confirmationRequired: false, effectiveFrom: new Date('2026-01-01'), ...policy };
  const priced = await wages.snapshot({ jptTariff: { findMany: async () => [rate] } }, f.work);
  // Exercise the saved JSON contract, not a live master object or client alias.
  f.work.revenueSnapshot = json(priced);
  f.work.wageSnapshot = { ...f.work.revenueSnapshot, amount: '999.00', vatIncluded: false, vatRate: null };
  await costs.syncWork(f.tx, user, 'journey', 'work');
  return priced;
}

async function saveHistoricalRevenue(f, policy) {
  const before = json(f.work);
  before.revenueSnapshot = { pricingStatus: 'PRICED', pricingSource: 'SHIPPING_ROUTE', unit: 'RIT', quantity: '1', unitPrice: '150000.00', amount: '150000.00', currency: 'IDR', tariffId: 'historical-rate', tariffVersion: 1, pricingBasis: wages.basis(before), pricedAt: '2026-01-02T00:00:00.000Z', ...policy };
  const frozen = json(before.revenueSnapshot);
  f.work.revenueSnapshot = await wages.snapshot(f.tx, { ...f.work, notes: 'Unrelated historical edit' }, before);
  assert.deepEqual(f.work.revenueSnapshot, frozen);
  await costs.syncWork(f.tx, user, 'journey', 'work');
  return f.work.revenueSnapshot;
}



test('new company revenue neutralizes historical master tax before JSON save and financial sync', async () => {
  for (const policy of [{ vatIncluded: true, vatRate: money('1.1') }, { vatIncluded: false, vatRate: money('11') }, {}]) {
    const f = fixture();
    const priced = await saveRevenue(f, policy);
    assert.equal(priced.pricingStatus, 'PRICED');
    assert.equal(priced.vatIncluded, false);
    assert.equal(priced.vatRate, null);
    assert.equal(priced.amount, '150000.00');
    assert.equal(f.charges[0].tariffSnapshot.line.vatIncluded, false);
    assert.equal(f.charges[0].tariffSnapshot.line.vatRate, null);
    assert.deepEqual(f.charges[0].tariffSnapshot.revenueSnapshot, json(priced));
  }
});

test('historical inclusive revenue survives save and sync so the retained invoice snapshot guard rejects extra tax', async () => {
  const f = fixture();
  const priced = await saveHistoricalRevenue(f, { vatIncluded: true, vatRate: '1.1' });
  const charge = f.charges[0];
  const frozen = json(charge.tariffSnapshot);
  assert.throws(() => requireUnambiguousInvoiceTax(f.charges, '1650'), e => e.status === 422);
  assert.doesNotThrow(() => requireUnambiguousInvoiceTax(f.charges, money(0)));
  assert.equal(priced.vatIncluded, true);
  assert.equal(priced.vatRate, '1.1');
  assert.equal(charge.kind, 'REVENUE');
  assert.equal(charge.tariffSnapshot.economicPurpose, 'COMPANY_REVENUE');
  assert.deepEqual(charge.tariffSnapshot.revenueSnapshot, f.work.revenueSnapshot);
  assert.equal(charge.tariffSnapshot.line.vatIncluded, true);
  assert.equal(charge.tariffSnapshot.line.vatRate, '1.1');
  assert.throws(() => requireUnambiguousInvoiceTax([charge], '1650'), e => e.status === 422);
  assert.doesNotThrow(() => requireUnambiguousInvoiceTax([charge], 0));
  await costs.syncWork(f.tx, user, 'journey', 'work');
  assert.equal(f.charges.length, 1);
  assert.deepEqual(json(charge.tariffSnapshot), frozen);
});

test('historical exclusive company revenue retains its explicit policy and historical invoice tax compatibility', async () => {
  const f = fixture();
  const priced = await saveHistoricalRevenue(f, { vatIncluded: false, vatRate: '11' });
  assert.equal(priced.vatIncluded, false);
  assert.equal(priced.vatRate, '11');
  assert.equal(f.charges[0].tariffSnapshot.line.vatIncluded, false);
  assert.equal(f.charges[0].tariffSnapshot.line.vatRate, '11');
  assert.doesNotThrow(() => requireUnambiguousInvoiceTax(f.charges, '16500'));
  assert.doesNotThrow(() => requireUnambiguousInvoiceTax(f.charges, '16500'));
  assert.doesNotThrow(() => requireUnambiguousInvoiceTax(f.charges, '3000'));
});

test('historical mixed inclusive Bonrate revenue rejects unallocated invoice tax even alongside exclusive revenue', async () => {
  const f = fixture();
  await saveHistoricalRevenue(f, { vatIncluded: true, vatRate: null });
  f.charges.push({ id: 'exclusive', kind: 'REVENUE', status: 'APPROVED', actualAmount: money('50000'), tariffSnapshot: { line: { vatIncluded: false, vatRate: '11' } } });
  assert.equal(f.charges[0].tariffSnapshot.line.vatRate, null);
  const frozen = json(f.charges);
  assert.throws(() => requireUnambiguousInvoiceTax(f.charges, '5500'), e => e.status === 422);
  assert.doesNotThrow(() => requireUnambiguousInvoiceTax(f.charges, 0));
  assert.deepEqual(json(f.charges), frozen);
});

test('frozen revenue keeps saved tax policy or historical absence without current tariff reads', async () => {
  for (const policy of [{ vatIncluded: true, vatRate: '1.1' }, { vatIncluded: false, vatRate: null }, {}]) {
    const f = fixture();
    const before = { ...json(f.work), revenueSnapshot: { pricingStatus: 'PRICED', pricingSource: 'SHIPPING_ROUTE', unit: 'RIT', quantity: '1', unitPrice: '150000.00', amount: '150000.00', currency: 'IDR', tariffId: 'old', tariffVersion: 1, pricingBasis: wages.basis(f.work), pricedAt: 'historical', ...policy } };
    const frozen = json(before.revenueSnapshot);
    f.work.revenueSnapshot = await wages.snapshot(f.tx, { ...f.work, notes: 'Administrative edit' }, before);
    assert.deepEqual(f.work.revenueSnapshot, frozen);
    assert.notEqual(f.work.revenueSnapshot, before.revenueSnapshot);
    await costs.syncWork(f.tx, user, 'journey', 'work');
    const stored = json(f.charges[0].tariffSnapshot);
    assert.deepEqual(stored.revenueSnapshot, frozen);
    for (const field of ['vatIncluded', 'vatRate']) {
      assert.equal(Object.hasOwn(stored.line, field), Object.hasOwn(policy, field));
      assert.equal(stored.line[field], policy[field]);
    }
    if (policy.vatIncluded) assert.throws(() => requireUnambiguousInvoiceTax(f.charges, '1'), e => e.status === 422);
    else assert.doesNotThrow(() => requireUnambiguousInvoiceTax(f.charges, '1'));
    await costs.syncWork(f.tx, user, 'journey', 'work');
    assert.equal(f.charges.length, 1);
    assert.deepEqual(json(f.charges[0].tariffSnapshot), stored);
    assert.deepEqual(before.revenueSnapshot, frozen);
  }
});

test('changed pricing basis replaces historical tax with neutral metadata while leaving the frozen source exact', async () => {
  const f = fixture();
  await saveHistoricalRevenue(f, { vatIncluded: true, vatRate: '11' });
  const before = json(f.work);
  const frozen = json(before.revenueSnapshot);
  const rate = { id: 'rate', version: 4, category: 'OTHER', cargoType: 'RB', unit: 'RIT', unitPrice: money('150000'), routeDestination: 'Dalam kota', enabled: true, confirmationRequired: false, effectiveFrom: new Date('2026-01-01'), vatIncluded: true, vatRate: money('11') };
  const repriced = await wages.snapshot({ jptTariff: { findMany: async () => [rate] } }, { ...f.work, tripCount: 2 }, before);
  assert.equal(repriced.pricingStatus, 'PRICED');
  assert.equal(repriced.amount, '300000.00');
  assert.equal(repriced.vatIncluded, false);
  assert.equal(repriced.vatRate, null);
  assert.deepEqual(before.revenueSnapshot, frozen);
});

test('unmarked historical wage snapshots do not acquire company revenue tax policy', async () => {
  const f = fixture();
  delete f.work.economicPurpose;
  f.work.wageSnapshot = { pricingStatus: 'PRICED', pricingSource: 'SHIPPING_ROUTE', unit: 'RIT', quantity: '1', unitPrice: '150000.00', amount: '150000.00', currency: 'IDR', vatIncluded: true, vatRate: '1.1' };
  const frozen = json(f.work.wageSnapshot);
  await costs.syncWork(f.tx, user, 'journey', 'work');
  assert.equal(f.charges[0].kind, 'COST');
  assert.deepEqual(f.charges[0].tariffSnapshot.wageSnapshot, frozen);
  assert.equal(f.charges[0].tariffSnapshot.revenueSnapshot, undefined);
  assert.equal(Object.hasOwn(f.charges[0].tariffSnapshot.line, 'vatIncluded'), false);
  assert.equal(Object.hasOwn(f.charges[0].tariffSnapshot.line, 'vatRate'), false);
});
