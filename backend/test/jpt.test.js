const test = require('node:test');
const assert = require('node:assert/strict');
const { financials, decimal } = require('../src/services/jpt');
test('decimal validation retains historical precision and rejects invalid amounts', () => {
  assert.equal(decimal('100.05').toFixed(2), '100.05');
  for (const value of ['NaN', Infinity, '-1', '1.001', '', null]) assert.throws(() => decimal(value));
});
test('job margin excludes tax, rejected charges and unpaid estimates from actual cost', () => {
  const job = { charges: [
    { kind: 'REVENUE', status: 'APPROVED', estimatedAmount: '100.05', actualAmount: '100.05', invoiceItem: { id: 'item' } },
    { kind: 'COST', status: 'APPROVED', estimatedAmount: '55.00', actualAmount: '60.00' },
    { kind: 'COST', status: 'PROPOSED', estimatedAmount: '10.00' },
    { kind: 'COST', status: 'REJECTED', estimatedAmount: '999.00' },
  ], invoices: [{ status: 'APPROVED', freightAmount: '100.05', totalAmount: '101.00', payments: [{ amount: '40.00' }] }], payments: [{ direction: 'PAYABLE', amount: '20.00' }] };
  assert.deepEqual(financials(job), { revenue: '100.05', estimatedCost: '65.00', approvedCost: '60.00', estimatedProfit: '35.05', grossProfit: '40.05', billed: '100.05', receivable: '61.00', payable: '40.00', internalCost: '0.00', vendorCost: '60.00', internalExpensePaid: '0.00', internalOutstanding: '0.00', unbilled: '0.00' });
});


test('historical settlement guard preserves invoice/payment and internal expense invariants without job closure writes', () => {
  const guard = require('../src/services/financialSettlement').requireSettledFinancials;
  const job = {charges:[], invoices:[], payments:[]};
  assert.doesNotThrow(() => guard(job));
  for (const changes of [
    {invoices:[{status:'APPROVED', freightAmount:'100', totalAmount:'111', payments:[]}]},
    {charges:[{kind:'REVENUE',status:'APPROVED',actualAmount:'100'}]},
    {charges:[{kind:'COST',status:'APPROVED',estimatedAmount:'60',actualAmount:'60'}]},
    {charges:[{kind:'COST',status:'APPROVED',costSource:'INTERNAL',estimatedAmount:'60',actualAmount:'60'}]},
    {invoices:[{id:'draft',status:'PENDING',freightAmount:'100',totalAmount:'100',payments:[]}]},
  ]) assert.throws(() => guard({...job,...changes}), error => error.status === 409);
  assert.doesNotThrow(() => guard({...job, charges:[{kind:'COST',status:'APPROVED',actualAmount:'60',estimatedAmount:'60'}],payments:[{direction:'PAYABLE',amount:'60'}]}));
  assert.doesNotThrow(() => guard({...job, charges:[{kind:'COST',status:'APPROVED',costSource:'INTERNAL',actualAmount:'60',estimatedAmount:'60'}],payments:[{direction:'INTERNAL_EXPENSE',amount:'60'}]}));
  assert.doesNotThrow(() => guard({...job,invoices:[{status:'APPROVED',freightAmount:'100',totalAmount:'111',payments:[{amount:'111'}]}]}));
});
