const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { fixture } = require('./billDriverOperations.test');
const dispatch = require('../src/services/driverDispatch');
const user = { id: 'staff', role: 'ADMIN' };
const taskDate = '2027-01-02';

function setup() {
  const f = fixture();
  f.tx.company = { findUnique: async ({ where }) => ({ id: where.id, name: 'SCMU', isInternal: true, isActive: true }) };
  f.a.containers.push({ number: 'C3', size: '40' });
  return f;
}
function work(f) { return f.parent.data.driverOperations.works.find(w => w.id === 'work-a'); }
function issue(f, scope, version = f.parent.version, documentType = 'TRANSPORT_ORDER') {
  const body = { version, documentType, taskDate, confirmed: true };
  return scope === 'bill'
    ? dispatch.issueBill(f.tx, user, 'a', 'work-a', body)
    : dispatch.issueJourney(f.tx, user, 'j', 'work-a', body);
}
// Frozen pre-extension contract: field order and null normalization are intentional.
function legacySignature(w) {
  const fields = ['id','billId','containerNumber','size','driverId','driverName','vehicleId','vehicleNumber','origin','destination','routeId','routeSnapshot','rateType','instructions','items','deliveries','compliance','receivedDate','receiptReference','evidenceFileIds'];
  return createHash('sha256').update(JSON.stringify({ documentType: 'TRANSPORT_ORDER', taskDate, seal: null, work: Object.fromEntries(fields.map(k => [k, w[k] ?? null])) })).digest('hex');
}

const extensions = [
  ['truckingType', 'EXTERNAL', 'INTERNAL'],
  ['economicPurpose', 'COMPANY_REVENUE', 'DRIVER_WAGE'],
  ['revenueSnapshot', { pricingStatus: 'PRICED', amount: '100', unit: 'RIT' }, { pricingStatus: 'PRICED', amount: '200', unit: 'RIT' }],
  ['tariffArea', 'CITY', 'OUTSIDE_CITY'],
  ['tripCount', 1, 2],
  ['cargoCategory', 'GENERAL', 'BULK'],
  ['tariffRegion', 'JAYAPURA', 'SENTANI'],
  ['actualWeightKg', 1000, 2000],
  ['wageUnit', 'RIT', 'TON'],
  ['wageSnapshot', { pricingStatus: 'PRICED', amount: '50' }, { pricingStatus: 'PRICED', amount: '75' }],
];

for (const scope of ['bill', 'journey'])for(const [field,initial,changed]of extensions){
 test(`${scope} retired legacy issuance rejects added or changed ${field} without modifying stored history`,async()=>{
  const f=setup(),saved=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'TRANSPORT_ORDER',sourceSignature:legacySignature(f.work)}),bytes=dispatch.pdf(saved);
  for(const value of [initial,changed]){work(f)[field]=structuredClone(value);await assert.rejects(issue(f,scope),e=>e.status===410);const stored=scope==='bill'?await dispatch.getBill(f.tx,'a','work-a',saved.id):await dispatch.getJourney(f.tx,'j','work-a',saved.id);assert.deepEqual(dispatch.pdf(stored),bytes);assert.equal(stored.sourceSignature,saved.sourceSignature);assert.equal(f.writes.length,0);}
 });
}
