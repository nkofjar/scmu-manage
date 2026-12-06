const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const backend = path.resolve(__dirname, '..');

// These were unmounted exclusive feature groups, not retained operational data.
const retired = {
  routes: ['analytics', 'invoices', 'jobs', 'packingHeader', 'packingLists', 'reports', 'rfq', 'salesQuotations', 'seaBills', 'shipments'],
  services: ['approvalPresentation', 'billingOverview', 'director', 'directorActions', 'jobTransport', 'packing', 'packingHeader', 'payments'],
};

test('retired unmounted write surfaces and their exclusive services cannot be imported again', () => {
  for (const [group, names] of Object.entries(retired)) {
    for (const name of names) assert.equal(fs.existsSync(path.join(backend, 'src', group, `${name}.js`)), false, `${group}/${name} remains importable`);
  }
});

test('retired quota dispatch and unused capacity/payment helpers expose no callable entry points', () => {
  const operations = require('../src/services/driverOperations');
  for (const name of ['quotaContext', 'approveQuota', 'checkCapacity', 'paymentRequests']) assert.equal(Object.hasOwn(operations, name), false, name);
  const history = { works: [], quotaRequests: [{ evidenceFileIds: ['quota-proof'] }], paymentRequests: [{ evidenceFileIds: ['payment-proof'] }] };
  const before = structuredClone(history);
  for (const id of ['quota-proof', 'payment-proof']) assert.ok(operations.references(history, id));
  assert.deepEqual(history, before);
});

test('mounted router closure resolves local dependencies including the forked B/L reader worker', () => {
  const visited = new Set();
  function visit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/require\(['"](\.[^'"]+)['"]\)/g)) {
      const base = path.resolve(path.dirname(file), match[1]);
      const target = [base, `${base}.js`, `${base}.cjs`, path.join(base, 'index.js')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      assert.ok(target, `${file}: unresolved ${match[1]}`);
      visit(target);
    }
    for (const match of source.matchAll(/fork\(path\.join\(__dirname,\s*['"]([^'"]+)['"]\)/g)) visit(path.join(path.dirname(file), match[1]));
  }
  visit(path.join(backend, 'server.js'));
  for (const name of ['seaBills.js', 'blReader.js', 'blReaderWorker.cjs', 'driverOperations.js', 'shipmentDocuments.js', 'shipmentTrash.js', 'documentFilePurge.js']) {
    assert.ok(visited.has(path.join(backend, 'src', 'services', name)), `retained dependency ${name} must stay reachable`);
  }
});
