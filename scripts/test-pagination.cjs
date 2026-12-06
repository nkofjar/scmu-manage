// Isolated retained-list contracts. No provisioning or application startup.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const filename = path.join(__dirname, '../backend/src/services/pagination.js');
const moduleFixture = { exports: {} };
const dependencies = {
  './jpt': { fail(condition, message) { if (!condition) throw Object.assign(new Error(message), { status: 422 }); } },
};
const strictRequire = id => {
  if (Object.hasOwn(dependencies, id)) return dependencies[id];
  throw new Error('Unexpected dependency: ' + id);
};
vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
  require: strictRequire, module: moduleFixture, exports: moduleFixture.exports,
  Error, Number, Math,
}, { filename, timeout: 1000 });
const { listPage, arrayPage, pageMeta } = moduleFixture.exports;
const plain = value => JSON.parse(JSON.stringify(value));

// Models honor the real filter/order/skip/take contract rather than returning canned pages.
const rows = Array.from({ length: 211 }, (_, i) => ({
  id: String(i).padStart(4, '0'), createdAt: '2026-01-01T00:00:00.000Z', scope: 'bill-A',
}));
rows.push({ id: 'outside', createdAt: '2026-01-01T00:00:00.000Z', scope: 'bill-B' });
let calls = 0;
const model = {
  async count({ where }) { calls++; return rows.filter(row => row.scope === where.scope).length; },
  async findMany({ where, orderBy, skip, take }) {
    calls++;
    assert.deepEqual(plain(orderBy), [{ createdAt: 'desc' }, { id: 'asc' }]);
    assert.ok(Number.isInteger(skip) && Number.isInteger(take));
    return rows.filter(row => row.scope === where.scope).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)).slice(skip, skip + take);
  },
};
const options = { where: { scope: 'bill-A' }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] };

test('retained list pagination includes all 211 scoped rows without tie duplicates', async () => {
  const seen = new Set();
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    const result = await listPage(model, options, { page, limit: 50 });
    assert.equal(result.total, 211);
    assert.equal(result.page, page);
    assert.ok(result.data.length <= 50);
    pages = result.pages;
    for (const row of result.data) {
      assert.equal(row.scope, 'bill-A');
      assert.equal(seen.has(row.id), false, 'duplicate row ' + row.id);
      seen.add(row.id);
    }
  }
  assert.deepEqual([...seen], rows.filter(row => row.scope === 'bill-A').map(row => row.id));
  const beyond = await listPage(model, options, { page: 999, limit: 50 });
  assert.equal(beyond.page, 5);
  assert.equal(beyond.data.length, 11);
});

test('malformed pagination fails before any fixture storage access', async () => {
  for (const query of [{ page: 0 }, { page: -1 }, { page: '1.5' }, { page: '1e3' }, { page: ['1'] }, { page: '9007199254740992' }, { limit: 0 }, { limit: 201 }]) {
    const before = calls;
    await assert.rejects(listPage(model, options, query), error => error.status === 422);
    assert.equal(calls, before);
  }
});

test('empty and in-memory retained lists clamp pages without mutating source rows', () => {
  assert.deepEqual(plain(pageMeta(0, { page: 999, limit: 25 })), { total: 0, page: 1, limit: 25, pages: 1 });
  const source = Object.freeze(rows.filter(row => row.scope === 'bill-A'));
  const result = arrayPage(source, { page: 999, limit: 50 });
  assert.equal(result.total, 211);
  assert.equal(result.page, 5);
  assert.deepEqual(plain(result.data), source.slice(200));
  assert.equal(source.length, 211);
});
