const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const jpt = require('../src/services/jpt');
const bons = require('../src/services/driverBons');

const noDatabase = new Proxy({}, {get() { assert.fail('Retired operation accessed the database'); }});
test('legacy bon creation and edits reject all payloads before database access', async () => {
  for (const role of ['ADMIN', 'SUPER_ADMIN', 'CUSTOMER']) for (const id of [null, 'historical']) {
    await assert.rejects(bons.save(noDatabase, {role}, 'bill', id, {}), error => error.status === 410);
  }
});

test('driver tariffs retain shared matching only, not the old scheme or bon pricing engine', () => {
  const tariffs = require('../src/services/driverTariffs');
  for (const name of ['rates', 'estimate', 'apply', 'inputOf', 'saveScheme']) assert.equal(Object.hasOwn(tariffs, name), false, name);
  assert.equal(tariffs.key(' ab-12 '), 'AB12');
  assert.equal(tariffs.onDate({enabled:true, effectiveFrom:'2026-01-01', effectiveTo:'2026-01-31'}, '2026-01-31'), true);
  assert.equal(tariffs.score({size:'20', routeDestination:'City'}, {size:'20', destination:'CITY'}), 3);
  assert.equal(tariffs.score({size:'40'}, {size:'20'}), -1);
});

function routerHandlers(file) {
  const handlers = [];
  const router = {use() {}};
  for (const method of ['get','post','put','delete']) router[method] = (url, ...stack) => handlers.push({method, url, handler: stack.at(-1)});
  const filename = path.resolve(__dirname, '../src/routes', file + '.js');
  const dependencies = {
    express: {Router: () => router}, '../prisma': noDatabase,
    '../middleware/auth': {authenticate() {}, authorize: () => () => {}},
    '../services/jpt': {...jpt, transaction: () => assert.fail('Retired route opened a transaction')},
    '../middleware/rateLimiter': {uploadLimiter() {}},
  };
  vm.runInThisContext('(function(require,module,exports){' + fs.readFileSync(filename, 'utf8') + '\n})', {filename})(name => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name.startsWith('../services/') || name.startsWith('./')) return {};
    throw new Error('Unexpected dependency: ' + name);
  }, {exports:{}}, {});
  return handlers.filter(row => row.url.includes('/driver-bons') && row.method !== 'get');
}
for (const file of ['blRegister', 'journeys']) test(`${file} legacy estimate/create/update return 410 before a transaction or source lookup`, async () => {
  const handlers = routerHandlers(file);
  assert.equal(handlers.length, 3);
  for (const {handler} of handlers) {
    let error;
    await handler({params:{id:'missing', bonId:'old'}, body:{}, user:{role:'ADMIN'}}, {}, value => { error = value; });
    assert.equal(error?.status, 410);
  }
});

test('unmounted sea review and release engines have no callable exports', () => {
  const sea = require('../src/services/seaBills');
  for (const name of ['verification','correction','confirmRelease','checkSeaClosure','checkKeys']) assert.equal(Object.hasOwn(sea, name), false, name);
});
test('unmounted quotation, presentation and job-closure engines have no callable exports', () => {
  for (const name of ['quotationItems','quotationTotals','alerts','presentJob','closeJob','checkJobClosure','jobInclude','syncJob']) assert.equal(Object.hasOwn(jpt, name), false, name);
});
test('dormant invoice draft and finance page implementations are removed', () => {
  for (const file of ['invoiceDrafts.js','financePage.js']) assert.equal(fs.existsSync(path.resolve(__dirname, '../src/services', file)), false, file);
});

test('legacy bon mutation normalizer and status machine are absent', () => {
  for (const name of ['normalize','STATUSES','transitions']) assert.equal(Object.hasOwn(bons,name),false,name);
});
test('retired DRIVER_BON tariff branches are deleted behind the retained 410 boundary', () => {
  const source = fs.readFileSync(path.resolve(__dirname,'../src/services/jptTariffs.js'),'utf8');
  assert.doesNotMatch(source, /if\s*\(\s*(?:fields|current|body)\.category\s*===\s*'DRIVER_BON'/);
});


