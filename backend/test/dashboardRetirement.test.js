const test = require('node:test');
const assert = require('node:assert/strict');
const overview = require('../src/services/journeyOverview');

test('journey service has no orphaned legacy bon or wage mutation exports', () => {
  const journeys = require('../src/services/journeys');
  assert.equal(journeys.saveBon, undefined);
  assert.equal(journeys.bonCost, undefined);
});

test('dashboard no longer offers the retired verification task', () => {
  assert.ok(!overview.TASKS.includes('pending-bons'));
  assert.throws(() => overview.matches({ bills: [] }, 'pending-bons'), /Pekerjaan/);
  const facts = overview.facts({ bills: [], data: { driverOperations: { works: [{ status: 'SUBMITTED' }] } } });
  assert.equal(Object.hasOwn(facts, 'pendingBons'), false);
  assert.equal(facts.billCount, 0);
});
