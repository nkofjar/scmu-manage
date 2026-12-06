const test = require('node:test');
const assert = require('node:assert/strict');
const { money } = require('../src/services/jpt');
const { withCatalogApp } = require('./helpers/transportCatalogFixture');

function seed(rows, patch = {}) {
  rows.operatingCostType.push({id:'cost-type', name:'Handling', isActive:true, version:1});
  rows.route.push({id:'route', isActive:true, version:1});
  const row = {id:'cost', code:'OLD-COST', description:'Handling', category:'OPERATING_COST', rateType:null, unit:'FIXED', unitPrice:money('100'), currency:'IDR', operatingCostTypeId:'cost-type', routeId:'route', enabled:true, confirmationRequired:false, effectiveFrom:null, effectiveTo:null, version:1, vatIncluded:true, vatRate:money('1.1'), ...patch};
  rows.jptTariff.push(row);
  return row;
}
async function deniedWithoutWrites(rows, request, row, patch = {}, message) {
  const before = JSON.stringify(rows);
  const denied = await edit(request, row, patch);
  assert.equal(denied.status, 422, JSON.stringify(denied));
  if (message) assert.match(denied.data.message, message);
  assert.equal(JSON.stringify(rows), before);
}
const edit = (request, row, patch = {}) => request('/jpt-tariffs/cost-entry/rate/cost', {version:row.version, name:'Renamed handling', category:'OPERATING_COST', rateType:row.rateType, unitPrice:String(row.unitPrice), ...patch}, 'PUT');

test('enabled confirmed updates require existing active cost and route masters before writing', () => withCatalogApp(async ({rows, request}) => {
  const row = seed(rows, {rateType:'RB', unit:'RIT', effectiveFrom:'2026-01-01'});
  for (const key of ['operatingCostTypeId', 'routeId']) {
    const original = row[key];
    row[key] = 'missing';
    await deniedWithoutWrites(rows, request, row, {}, new RegExp('Unknown ' + key));
    row[key] = original;
    const master = rows[key === 'routeId' ? 'route' : 'operatingCostType'][0];
    master.isActive = false;
    await deniedWithoutWrites(rows, request, row, {}, new RegExp('active ' + key));
    master.isActive = true;
  }
  row.operatingCostTypeId = null;
  await deniedWithoutWrites(rows, request, row, {}, /jenis biaya/);
}));

test('actionable calculation rates validate inherited unit and real ordered dates on simplified save', () => withCatalogApp(async ({rows, request}) => {
  const row = seed(rows, {rateType:'RB', unit:'RIT', effectiveFrom:'2026-01-01'});
  for (const patch of [
    {unit:'TON'}, {effectiveFrom:null}, {effectiveFrom:'2026-02-30'},
    {effectiveFrom:'not-a-date'}, {effectiveTo:'2025-12-31'}, {effectiveTo:'2026-02-30'}
  ]) {
    const before = {...row};
    Object.assign(row, patch);
    await deniedWithoutWrites(rows, request, row);
    Object.assign(row, before);
  }
  row.enabled = false;
  row.effectiveFrom = '2026-02-30';
  await deniedWithoutWrites(rows, request, row, {rateType:'TONASE'});
}));

test('actionable updates reject forbidden inherited scope and unconfirmed enabled rows', () => withCatalogApp(async ({rows, request}) => {
  const row = seed(rows, {rateType:'RB', unit:'RIT', effectiveFrom:'2026-01-01'});
  for (const patch of [
    {ownershipType:'OWN'}, {vehicleNumber:'B 1 AA'}, {routeOrigin:'Port'},
    {routeDestination:'Depot'}, {carrierName:'Carrier'}, {confirmationRequired:true},
    {rateType:null, unit:'SAK'}
  ]) {
    const before = {...row};
    Object.assign(row, patch);
    await deniedWithoutWrites(rows, request, row);
    for (const key of Object.keys(patch)) delete row[key];
    Object.assign(row, before);
  }
}));

test('valid type changes derive RIT or TON without rewriting saved dates scopes masters or historical taxes', () => withCatalogApp(async ({rows, request}) => {
  const row = seed(rows, {effectiveFrom:new Date('2026-01-01T00:00:00Z'), effectiveTo:new Date('2026-12-31T00:00:00Z'), size:'21', notes:'Keep history'});
  const immutableKeys = ['code','operatingCostTypeId','routeId','size','notes','effectiveFrom','effectiveTo','vatIncluded','vatRate','enabled','confirmationRequired'];
  const original = Object.fromEntries(immutableKeys.map(key => [key, row[key]]));
  const masters = JSON.stringify([rows.operatingCostType, rows.route]);
  for (const rateType of ['RB','RK','RBS','TONASE',null]) {
    const version = row.version;
    const saved = await edit(request, row, {rateType, unitPrice:'125'});
    assert.equal(saved.status, 200, JSON.stringify(saved));
    assert.equal(saved.data.rateType, rateType);
    assert.equal(saved.data.unit, rateType === 'TONASE' ? 'TON' : rateType ? 'RIT' : 'FIXED');
    assert.equal(saved.data.version, version + 1);
    const loaded = await request('/jpt-tariffs');
    const reloaded = loaded.data.data.find(item => item.id === row.id);
    assert.equal(reloaded.description, 'Renamed handling');
    assert.equal(reloaded.unitPrice, '125');
    assert.equal(reloaded.unit, saved.data.unit);
    for (const key of immutableKeys) assert.equal(row[key], original[key], key);
  }
  assert.equal(JSON.stringify([rows.operatingCostType, rows.route]), masters);
  assert.equal(rows.activityLog.length, 5);
}));

test('unchanged disabled historical invalid scope remains editable without clearing metadata or inventing dates', () => withCatalogApp(async ({rows, request}) => {
  const row = seed(rows, {enabled:false, confirmationRequired:true, rateType:'RB', unit:'DOCUMENT', effectiveFrom:null, effectiveTo:'2026-12-31', ownershipType:'OWN', routeOrigin:'Port', routeDestination:'Depot', vehicleNumber:'B 1 AA', carrierName:'Legacy', routeId:'missing'});
  rows.operatingCostType[0].isActive = false;
  const original = {...row};
  const saved = await edit(request, row);
  assert.equal(saved.status, 200, JSON.stringify(saved));
  for (const key of Object.keys(original).filter(key => !['description','version','unitPrice'].includes(key))) assert.equal(row[key], original[key], key);
  assert.equal(row.effectiveFrom, null);
  assert.equal(row.version, 2);
  assert.equal(rows.activityLog.length, 1);
}));

// No rollback fixture: denial must happen before writes, not merely undo them.
test('simplified update cannot turn an undated fixed historical rate into a calculation rate', () => withCatalogApp(async ({rows, request}) => {
  const row = seed(rows);
  for (const enabled of [true, false]) {
    row.enabled = enabled;
    const before = JSON.stringify(rows);
    for (const rateType of ['RB','RK','RBS','TONASE']) {
      const denied = await edit(request, row, {rateType});
      assert.equal(denied.status, 422, JSON.stringify({enabled, rateType, denied}));
      assert.match(denied.data.message, /tanggal mulai/);
      assert.equal(JSON.stringify(rows), before);
    }
  }
}));
