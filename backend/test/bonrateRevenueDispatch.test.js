const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./billDriverOperations.test');
const dispatch = require('../src/services/driverDispatch');
const renderer = require('../src/services/bonratePdf');
const user = { id: 'staff', role: 'ADMIN' };
test('current print retains exact legacy and revenue v2 signatures when expense snapshot is absent',async()=>{
 const {createHash}=require('node:crypto'),f=setup();
 const fields=['id','billId','containerNumber','size','driverId','driverName','vehicleId','vehicleNumber','origin','destination','routeId','routeSnapshot','rateType','instructions','items','deliveries','compliance','receivedDate','receiptReference','evidenceFileIds'];
 const extensions=['containerNumbers','containers','truckingType','tariffArea','tripCount','economicPurpose','revenueSnapshot','cargoCategory','tariffRegion','actualWeightKg','wageUnit','wageSnapshot'];
 const print=()=>dispatch.printBill(f.tx,user,'a','work-a',{version:1,paperColor:'WHITE'});
 for(const extended of [false,true]){
  if(extended)Object.assign(f.work,{economicPurpose:'COMPANY_REVENUE',revenueSnapshot:{pricingStatus:'UNPRICED',amount:null}});
  const source={documentType:'BONRATE',taskDate:f.work.receivedDate,seal:null,work:Object.fromEntries(fields.map(k=>[k,f.work[k]??null]))};
  if(extended){source.signatureVersion=2;Object.assign(source.work,Object.fromEntries(extensions.map(k=>[k,f.work[k]??null])));}
  const expected=(extended?'v2:':'')+createHash('sha256').update(JSON.stringify(source)).digest('hex'),result=await print();
  assert.equal(result.snapshot.sourceSignature,expected);assert(!Object.hasOwn(result.snapshot,'expenseSnapshot'));
  f.work.expenseSnapshot=null;assert.notEqual((await print()).snapshot.sourceSignature,expected,'an explicitly present null expense snapshot is signed separately from historical absence');delete f.work.expenseSnapshot;
 }
});

for (const scope of ['bill', 'journey']) {
  test(`${scope} current print copies expense snapshot, signs its presence, and makes no financial writes`, async () => {
    const f = setup();
    const expenseSnapshot = { pricingStatus: 'PRICED', amount: '246000', unit: 'RIT', quantity: '2', unitPrice: '123000', pricingBasis: { containers: [{ number: 'C1', size: '20' }] } };
    Object.assign(f.work, { economicPurpose: 'OPERATIONAL_EXPENSE', expenseSnapshot });
    const print = () => scope === 'bill'
      ? dispatch.printBill(f.tx, user, 'a', 'work-a', { version: 1, paperColor: 'WHITE' })
      : dispatch.printJourney(f.tx, user, 'j', 'work-a', { version: 1, paperColor: 'WHITE' });
    const before = structuredClone(f.parent);
    const first = await print();
    assert.deepEqual(first.snapshot.expenseSnapshot, expenseSnapshot);
    assert.equal(Object.hasOwn(first.snapshot, 'wageSnapshot'), false, 'new expense print has no wage alias');
    assert.equal(Object.hasOwn(first.snapshot, 'revenueSnapshot'), false);
    assert.equal(first.bytes.subarray(0, 5).toString(), '%PDF-');
    assert.deepEqual(f.parent, before);
    f.work.expenseSnapshot.amount = '246001';
    const second = await print();
    assert.notEqual(second.snapshot.sourceSignature, first.snapshot.sourceSignature, 'expense amount is signed');
    assert.equal(first.snapshot.expenseSnapshot.amount, '246000', 'snapshot is deeply isolated');
    assert.equal(f.writes.length, 0);
    const saved = require('./helpers/driverDispatchHistory').archive(f.work, f.parent, { ...first.snapshot, bytes: first.bytes });
    const bytes = dispatch.pdf(saved);
    f.parent.archivedAt = new Date();
    f.tx.company.findUnique = async () => { throw Error('Immutable archive must not read current masters'); };
    const archived = scope === 'bill' ? await dispatch.getBill(f.tx, 'a', 'work-a', saved.id) : await dispatch.getJourney(f.tx, 'j', 'work-a', saved.id);
    assert.deepEqual(dispatch.pdf(archived), bytes);
  });
}

function setup() {
  const f = fixture();
  Object.assign(f.work, { recordingPolicy: 'POST_DELIVERY' });
  f.tx.company = {
    findUnique: async ({ where }) => ({ id: where.id, name: 'SCMU', isInternal: true, isActive: true }),
  };
  f.tx.jptTariff.findMany = async () => { throw Error('Dispatch must not reprice saved work'); };
  for (const model of ['jobCharge', 'driverPayroll', 'payment']) {
    f.tx[model] = new Proxy(f.tx[model] || {}, {
      get(target, key) {
        if (['create', 'update', 'upsert', 'delete', 'createMany', 'updateMany', 'deleteMany'].includes(key)) {
          return () => { throw Error('Dispatch must not mutate financial records'); };
        }
        return target[key];
      },
    });
  }
  return f;
}

async function issue(f, scope, body = { version: 1, documentType: 'BONRATE' }) {
  return scope === 'bill'
    ? require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a','work-a',body)
    : require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a','work-a',body);
}

test('bill dispatch copies authoritative saved company revenue into the renderer and persisted snapshot', async (t) => {
  const f = setup();
  const revenueSnapshot = {
    pricingStatus: 'PRICED', amount: '246000', unit: 'RIT', quantity: '2', rate: '123000',
    tariffId: 'saved-revenue-tariff', pricingBasis: { tariffRegion: 'JAYAPURA', containers: [{ number: 'C1', size: '20' }] },
  };
  Object.assign(f.work, { economicPurpose: 'COMPANY_REVENUE', revenueSnapshot });
  const render = t.mock.method(renderer, 'renderBonratePdf');
  const saved = await issue(f, 'bill', {
    version: 1, documentType: 'BONRATE', economicPurpose: 'DRIVER_WAGE',
    revenueSnapshot: { pricingStatus: 'PRICED', amount: '1' },
  });
  assert.equal(saved.economicPurpose, 'COMPANY_REVENUE');
  assert.deepEqual(saved.revenueSnapshot, revenueSnapshot);
  assert.equal(saved.wageSnapshot, null);
  assert.equal(render.mock.callCount(), 1);
  assert.equal(render.mock.calls[0].arguments[0].economicPurpose, 'COMPANY_REVENUE');
  assert.deepEqual(render.mock.calls[0].arguments[0].revenueSnapshot, revenueSnapshot);
  const persisted = f.parent.data.driverOperations.works.find(w => w.id === 'work-a').dispatches[0];
  assert.deepEqual(persisted.revenueSnapshot, revenueSnapshot);
  assert.equal(persisted.economicPurpose, 'COMPANY_REVENUE');
  assert.equal(dispatch.pdf(saved).subarray(0, 5).toString(), '%PDF-');
  assert.equal(f.writes.length, 0);
  assert.equal(f.parent.data.driverOperations.works[0].status, 'DRAFT');
  revenueSnapshot.pricingBasis.containers[0].size = '40';
  assert.equal(saved.revenueSnapshot.pricingBasis.containers[0].size, '20');
});

for (const scope of ['bill', 'journey']) {
  test(`${scope} company-revenue dispatch preserves UNPRICED saved state without repricing or wage fallback`, async (t) => {
    const f = setup();
    const revenueSnapshot = { pricingStatus: 'UNPRICED', amount: null, unit: 'TON', quantity: null, reason: 'ACTUAL_WEIGHT_REQUIRED' };
    Object.assign(f.work, {
      economicPurpose: 'COMPANY_REVENUE', revenueSnapshot,
      wageSnapshot: { pricingStatus: 'PRICED', amount: '999999', unit: 'RIT' },
    });
    const render = t.mock.method(renderer, 'renderBonratePdf');
    const saved = await issue(f, scope);
    assert.equal(saved.economicPurpose, 'COMPANY_REVENUE');
    assert.deepEqual(saved.revenueSnapshot, revenueSnapshot);
    assert.deepEqual(render.mock.calls[0].arguments[0].revenueSnapshot, revenueSnapshot);
    assert.equal(saved.revenueSnapshot.amount, null);
    assert.equal(f.writes.length, 0);
  });

  test(`${scope} historical work without classification preserves its saved wage snapshot`, async (t) => {
    const f = setup();
    const wageSnapshot = {
      pricingStatus: 'PRICED', amount: '321000', unit: 'SAK', quantity: '3', rate: '107000',
      pricingBasis: { tariffRegion: 'LEGACY', containers: [{ number: 'C1', size: '20' }] },
    };
    f.work.wageSnapshot = wageSnapshot;
    const render = t.mock.method(renderer, 'renderBonratePdf');
    const saved = await issue(f, scope);
    assert.equal(Object.hasOwn(saved, 'economicPurpose'), false);
    assert.equal(Object.hasOwn(saved, 'revenueSnapshot'), false);
    assert.deepEqual(saved.wageSnapshot, wageSnapshot);
    assert.deepEqual(render.mock.calls[0].arguments[0].wageSnapshot, wageSnapshot);
    assert.equal(saved.wageUnit, 'SAK');
    assert.equal(f.writes.length, 0);
  });

  test(`${scope} company-revenue reprint returns original snapshot and bytes after source changes and archive`, async (t) => {
    const f = setup();
    Object.assign(f.work, {
      economicPurpose: 'COMPANY_REVENUE',
      revenueSnapshot: { pricingStatus: 'PRICED', amount: '987654', unit: 'RIT', quantity: '1', rate: '987654' },
    });
    const saved = await issue(f, scope);
    const originalBytes = dispatch.pdf(saved);
    const originalHash = saved.pdfSha256;
    const work = f.parent.data.driverOperations.works.find(w => w.id === 'work-a');
    Object.assign(work, { economicPurpose: 'DRIVER_WAGE', driverName: null, status: 'CANCELLED', payrollId: 'locked' });
    work.revenueSnapshot.amount = '1';
    f.parent.archivedAt = new Date();
    f.a.archivedAt = new Date();
    f.tx.company.findUnique = async () => { throw Error('Reprint must not query current company'); };
    const render = t.mock.method(renderer, 'renderBonratePdf', () => { throw Error('Reprint must never render again'); });
    const repeated = scope==='bill'?await dispatch.getBill(f.tx,'a','work-a',saved.id):await dispatch.getJourney(f.tx,'j','work-a',saved.id);
    const history = scope === 'bill'
      ? await dispatch.getBill(f.tx, 'a', 'work-a', saved.id)
      : await dispatch.getJourney(f.tx, 'j', 'work-a', saved.id);
    assert.deepEqual(repeated, saved);
    assert.deepEqual(history, saved);
    assert.equal(history.revenueSnapshot.amount, '987654');
    assert.equal(history.pdfSha256, originalHash);
    assert.deepEqual(dispatch.pdf(history), originalBytes);
    assert.equal(render.mock.callCount(), 0);
    assert.equal(f.writes.length, 0);
  });
}

