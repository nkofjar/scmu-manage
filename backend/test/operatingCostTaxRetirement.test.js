const test = require('node:test');
const assert = require('node:assert/strict');
const { money } = require('../src/services/jpt');
const { withCatalogApp } = require('./helpers/transportCatalogFixture');

function seed(rows, policy) {
  rows.operatingCostType.push({ id: 'cost-type', code: 'COST-TYPE', name: 'Historical handling', defaultUnit: 'FIXED', isActive: true, version: 1 });
  const row = { id: 'historical-cost', code: 'OLD-COST', description: 'Historical handling', category: 'OPERATING_COST', unit: 'FIXED', unitPrice: money('10000'), currency: 'IDR', enabled: true, confirmationRequired: false, operatingCostTypeId: 'cost-type', version: 1, ...policy };
  rows.jptTariff.push(row);
  return row;
}

const load = async request => {
  const response = await request('/jpt-tariffs');
  assert.equal(response.status, 200);
  return response.data.data.find(row => row.id === 'historical-cost');
};

test('generic operating cost edits save and reload unchanged historical VAT as read-only metadata', async () => {
  await withCatalogApp(async ({ rows, request }) => {
    const current = seed(rows, { vatIncluded: true, vatRate: money('1.1') });
    const taxRate = current.vatRate;
    const saved = await request('/jpt-tariffs/historical-cost', { version: 1, description: 'Updated handling', unitPrice: '12000' }, 'PUT');
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const reloaded = await load(request);
    assert.equal(reloaded.description, 'Updated handling');
    assert.equal(reloaded.unitPrice, '12000');
    assert.equal(reloaded.version, 2);
    assert.equal(reloaded.vatIncluded, true);
    assert.equal(reloaded.vatRate, '1.1');
    assert.equal(current.vatRate, taxRate);
    const echoed = await request('/jpt-tariffs/historical-cost', { version: 2, notes: 'Administrative edit', vatIncluded: true, vatRate: '1.1' }, 'PUT');
    assert.equal(echoed.status, 200, JSON.stringify(echoed.data));
    assert.equal((await load(request)).vatRate, '1.1');
    assert.equal(current.vatRate, taxRate);
  });
});

test('historical operating tax cannot be cleared or changed through generic saves', async () => {
  await withCatalogApp(async ({ rows, request }) => {
    seed(rows, { vatIncluded: true, vatRate: money('11') });
    const before = JSON.stringify(rows.jptTariff);
    for (const policy of [{ vatIncluded: false }, { vatRate: null }, { vatRate: '' }, { vatRate: '1.1' }]) {
      const denied = await request('/jpt-tariffs/historical-cost', { version: 1, description: 'Must not save', ...policy }, 'PUT');
      assert.equal(denied.status, 422);
      assert.match(denied.data.message, /Tax fields are retired/);
      assert.equal(JSON.stringify(rows.jptTariff), before);
      assert.equal(rows.activityLog.length, 0);
    }
    const saved = await request('/jpt-tariffs/historical-cost', { version: 1, description: 'Unrelated edit', vatIncluded: true, vatRate: '11' }, 'PUT');
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal((await load(request)).vatRate, '11');
  });
});

test('new operating rates default to tax-free and cannot introduce VAT', async () => {
  await withCatalogApp(async ({ rows, request }) => {
    seed(rows, { vatIncluded: true, vatRate: money('1.1') });
    const body = { code: 'NEW-COST', description: 'New handling', category: 'OPERATING_COST', unit: 'FIXED', unitPrice: '10000', currency: 'IDR', enabled: true, confirmationRequired: false, operatingCostTypeId: 'cost-type' };
    for (const policy of [{ vatIncluded: true }, { vatRate: '1.1' }, { vatRate: '11' }]) {
      const denied = await request('/jpt-tariffs', { ...body, ...policy });
      assert.equal(denied.status, 422);
      assert.match(denied.data.message, /Tax fields are retired/);
    }
    const saved = await request('/jpt-tariffs', body);
    assert.equal(saved.status, 201, JSON.stringify(saved.data));
    const response = await request('/jpt-tariffs');
    const reloaded = response.data.data.find(row => row.id === saved.data.id);
    assert.equal(reloaded.vatIncluded, false);
    assert.equal(reloaded.vatRate, null);
    assert.equal(rows.jptTariff.length, 2);
  });
});

test('simplified cost-entry edits retain frozen tax while new cost entries stay tax-free', async () => {
  await withCatalogApp(async ({ rows, request }) => {
    seed(rows, { vatIncluded: true, vatRate: money('1.1') });
    const saved = await request('/jpt-tariffs/cost-entry/rate/historical-cost', { version: 1, name: 'Renamed handling', category: 'OPERATING_COST', rateType: null, unitPrice: '14000' }, 'PUT');
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const reloaded = await load(request);
    assert.equal(reloaded.description, 'Renamed handling');
    assert.equal(reloaded.vatIncluded, true);
    assert.equal(reloaded.vatRate, '1.1');
    const created = await request('/jpt-tariffs/cost-entry', { name: 'New handling', category: 'OPERATING_COST', rateType: null, unitPrice: '15000' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const response = await request('/jpt-tariffs');
    const newRate = response.data.data.find(row => row.id === created.data.id);
    assert.equal(newRate.vatIncluded, false);
    assert.equal(newRate.vatRate, null);
  });
});
