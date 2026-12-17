import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const file = relative => path.join(root, relative);
export const retiredTooling = [
  'backend/prisma/seed-director.js',
  'scripts/test-driver-operations.mjs',
  'scripts/test-bl-register-live.cjs',
  'scripts/pagination-fixture.cjs',
  'scripts/smoke-demo.cjs',
  'scripts/test-driver-tariffs.mjs',
  'scripts/test-pagination-browser.mjs',
  'scripts/test-internal-access.cjs',
];

// Inspect seed structure only: never import provisioning or expose credential data.
test('normal provisioning no longer imports or invokes the retired director seed', () => {
  const source = readFileSync(file('backend/prisma/seed.js'), 'utf8');
  assert.equal(/require\s*\(\s*['"][^'"]*seed-director['"]\s*\)|\bseedDirector\s*\(/.test(source), false,
    'retired director provisioning call remains');
  for (const module of ['seed-jpt', 'seed-own-fleet', 'seed-packing', 'seed-sea', 'seed-register-book']) {
    assert.equal(source.includes(`require('./${module}')(prisma, admin)`), true, `retain ${module} provisioning`);
  }
});

for (const relative of retiredTooling) {
  test(`unsafe retired tooling is absent: ${relative}`, () => {
    assert.equal(existsSync(file(relative)), false, relative);
  });
}

test('pagination tooling uses retained helper contracts instead of live legacy workflow fixtures', () => {
  const source = readFileSync(file('scripts/test-pagination.cjs'), 'utf8');
  assert.equal(/pagination-fixture|PrismaClient|fetch\s*\(|https?:\/\/|\.demo|process\.env/.test(source), false,
    'pagination tooling must not access live services or demo credentials');
  assert.equal(source.includes('Unexpected dependency:'), true, 'dependency map must fail closed');
  assert.equal(source.includes('services/pagination.js'), true, 'exercise the retained real pagination helper');
});

const fail = (condition, message, status = 422) => {
  if (!condition) throw Object.assign(new Error(message), { status });
};
function isolated(relative, dependencies) {
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(file(relative), 'utf8'), {
    require(id) {
      if (Object.hasOwn(dependencies, id)) return dependencies[id];
      throw new Error('Unexpected dependency: ' + id);
    },
    module, exports: module.exports, structuredClone, Error, Date, Intl,
  }, { filename: file(relative), timeout: 1000 });
  return module.exports;
}
const forbidden = new Proxy({}, { get() { throw new Error('Retired operation accessed storage or an unapproved service'); } });
function loadRouter(relative) {
  const routes = [];
  const middleware = [];
  const router = { use(...handlers) { middleware.push(...handlers); } };
  for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
    router[method] = (url, ...handlers) => routes.push({ method, url, handlers });
  }
  const authenticate = () => {};
  const authorize = (...roles) => { assert.ok(roles.includes('ADMIN')); return () => {}; };
  const dependencies = {
    express: { Router: () => router },
    '../prisma': forbidden,
    '../middleware/auth': { authenticate, authorize },
    '../middleware/rateLimiter': { uploadLimiter: () => {} },
    '../services/jpt': { STAFF: ['ADMIN', 'SUPER_ADMIN'], route: handler => handler, transaction: forbidden, fail },
    '../services/driverOperations': forbidden,
    '../services/journeys': forbidden,
    '../services/journeyManualEntry': forbidden,
    '../services/savedShipmentEditor': forbidden,
    '../services/journeyLifecycle': forbidden,
    '../services/jobFiles': forbidden,
    '../services/driverDispatch': forbidden,
    '../services/blRegister': forbidden,
    '../services/registerExport': { exportHandler: () => {} },
    './registerDocuments': () => {}, './packingImport': () => {}, './packingEditor': () => {},
    './partnerPackingSummary': () => {}, './internalPacking': () => {}, './driverDispatch': () => {},
  };
  isolated(relative, dependencies);
  assert.equal(middleware[0], authenticate, 'retained routers must keep authentication first');
  return routes;
}

test('quota and payroll routes are absent while B/L and bonrate save/read/print remain authenticated', () => {
  for (const relative of ['backend/src/routes/journeys.js', 'backend/src/routes/blRegister.js']) {
    const routes = loadRouter(relative);
    const has = (method, url) => routes.some(route => route.method === method && route.url === url);
    for (const url of ['/:id/driver-operations/budgets', '/:id/driver-operations/quota-requests', '/:id/driver-operations/legacy-review', '/:id/driver-operations/wages/estimate', '/:id/driver-operations/wages', '/:id/driver-operations/wages/:recapId/void', '/:id/driver-operations/wages/:recapId/payment-request', '/:id/driver-operations/wages/:recapId/payments', '/:id/driver-bons/:bonId/cost']) {
      assert.equal(has('post', url), false, relative + ' ' + url);
    }
    for (const [method, url] of [['get', '/'], ['post', '/'], ['put', '/:id'], ['get', '/:id/driver-operations'], ['post', '/:id/driver-operations/works'], ['put', '/:id/driver-operations/works/:workId'], ['post', '/:id/driver-operations/works/:workId/print']]) {
      assert.equal(has(method, url), true, relative + ' retains ' + method + ' ' + url);
    }
  }
});

test('legacy bon mutation handlers deny even super admins without touching storage', async () => {
  for (const relative of ['backend/src/routes/journeys.js', 'backend/src/routes/blRegister.js']) {
    const routes = loadRouter(relative);
    for (const [method, url] of [['post', '/:id/driver-bons/estimate'], ['post', '/:id/driver-bons'], ['put', '/:id/driver-bons/:bonId']]) {
      const route = routes.find(route => route.method === method && route.url === url);
      assert.ok(route, 'explicit historical mutation denial must remain');
      for (const role of ['ADMIN', 'SUPER_ADMIN']) {
        await assert.rejects(route.handlers.at(-1)({ user: { id: 'fixture', role }, body: {}, params: { id: 'fixture' } }, forbidden), error => error.status === 410);
      }
    }
  }
});

test('journey legacy issuance denies before opening a database transaction', async () => {
  const route = loadRouter('backend/src/routes/journeys.js').find(row => row.method === 'post' && row.url === '/:id/driver-operations/works/:workId/dispatch');
  assert.ok(route);
  await assert.rejects(route.handlers.at(-1)({user:{role:'SUPER_ADMIN'},params:{id:'journey',workId:'work'},body:{}}, forbidden), error => error.status === 410);
});

test('retired submit/verify and removed quota/payroll exports cannot mutate historical snapshots', async () => {
  const operations = isolated('backend/src/services/driverOperations.js', {
    'node:crypto': { randomUUID }, './jpt': { fail }, './journeys': forbidden,
    './driverTariffs': { key: value => value }, './registerLifecycle': { isTrashed: () => { throw new Error('Unexpected lifecycle access'); } }, './driverDeliveries': forbidden,
  });
  const history = { budgets: [{ rb: 0, lockedAt: 'historical' }], quotaRequests: [{ id: 'old-approval' }], recaps: [{ id: 'old-wage', amount: '123.45' }], archivedDispatches: [{ id: 'old-pdf', pdfBase64: 'immutable-original-bytes' }], works: [{ id: 'work', status: 'DRAFT' }] };
  const before = structuredClone(history);
  for (const status of ['SUBMITTED', 'VERIFIED', 'REJECTED']) {
    await assert.rejects(operations.transition(forbidden, { id: 'super', role: 'SUPER_ADMIN' }, 'journey', 'work', { status, version: 1 }), error => error.status === 410);
    assert.deepEqual(history, before);
  }
  for (const name of ['setBudget', 'quotaRequest', 'reviewLegacy', 'wageEstimate', 'createWage', 'voidWage', 'paymentRequest', 'recordWagePayment', 'quotaContext', 'approveQuota']) {
    assert.equal(operations[name], undefined, name + ' must not be executable');
  }
  const snapshot = operations.state({ data: { driverOperations: history } });
  assert.deepEqual(snapshot, history);
  snapshot.budgets[0].rb = 99;
  assert.deepEqual(history, before, 'reading historical state must return an independent snapshot');
});

test('server does not mount retired director, jobs, finance, quotation or report APIs', () => {
  const source = readFileSync(file('backend/server.js'), 'utf8');
  const mounted = [...source.matchAll(/app\.use\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
  for (const prefix of ['/api/approvals', '/api/director', '/api/jobs', '/api/finance', '/api/invoices', '/api/sales-quotations', '/api/rfq', '/api/shipments', '/api/analytics', '/api/reports']) {
    assert.equal(mounted.some(path => path === prefix || path.startsWith(prefix + '/')), false, prefix + ' must not be mounted');
  }
  for (const prefix of ['/api/bl-register', '/api/journeys', '/api/fleet', '/api/drivers', '/api/companies', '/api/goods']) {
    assert.equal(mounted.includes(prefix), true, prefix + ' must remain mounted');
  }
});
