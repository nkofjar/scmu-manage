const test = require('node:test');
const assert = require('node:assert/strict');
const {money} = require('../src/services/jpt');
const {requireUnambiguousInvoiceTax: guard} = require('../src/services/invoiceTax');
const charge = (id, amount, vatIncluded) => ({id, actualAmount:money(amount), ...(vatIncluded === undefined ? {} : {tariffSnapshot:{line:{amount, vatIncluded, vatRate:'1.1'}}})});

test('historical inclusive snapshots reject double tax without mutating saved invoice amounts', () => {
  const charges = [charge('door','7500000',true), charge('ship','3000000',true)];
  const invoice = {freightAmount:money('10500000'), gstAmount:money(0), totalAmount:money('10500000'), items:charges.map(charge=>({charge}))};
  const before = JSON.stringify({charges,invoice});
  assert.throws(() => guard(invoice.items.map(item=>item.charge),'115500'), error=>error.status===422 && /VAT-inclusive/.test(error.message));
  assert.doesNotThrow(() => guard(charges, invoice.gstAmount));
  assert.equal(JSON.stringify({charges,invoice}), before);
});
test('mixed historical inclusive exclusive and absent snapshots reject unallocated positive tax', () => {
  const charges = [charge('inclusive','1000',true), charge('exclusive','2000',false), charge('legacy','3000')];
  const before = JSON.stringify(charges);
  assert.throws(() => guard(charges,'22'), error=>error.status===422);
  assert.doesNotThrow(() => guard(charges,0));
  assert.equal(JSON.stringify(charges),before);
});
test('exclusively non-inclusive and absent historical policies retain explicit tax compatibility', () => {
  for (const charges of [[charge('legacy','1000')], [charge('exclusive','1000',false)]]) {
    const before=JSON.stringify(charges);
    assert.doesNotThrow(() => guard(charges,'11'));
    assert.doesNotThrow(() => guard(charges,money('22')));
    assert.equal(JSON.stringify(charges),before);
  }
});
