const test = require('node:test'); const assert = require('node:assert/strict');
const { canonical, digest } = require('../src/services/canonicalDigest');
test('approval fingerprints preserve values while ignoring object key order', () => {
  assert.equal(digest({ amount:'100.00', nested:{ a:1, b:2 } }), digest({ nested:{ b:2, a:1 }, amount:'100.00' }));
  assert.notEqual(digest({ amount:'100.00' }), digest({ amount:'101.00' }));
  assert.equal(canonical({ date:new Date('2026-10-19T00:00:00Z') }), '{"date":"2026-10-19T00:00:00.000Z"}');
});
