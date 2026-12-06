// Pure historical finance boundary; no operational closure workflow or writes.
const {fail, money, financials} = require('./jpt');
function requireSettledFinancials(job) {
  const totals = financials(job);
  fail(money(totals.unbilled).eq(0) && money(totals.receivable).eq(0) && money(totals.payable).eq(0), 'Settle invoices and vendor costs before closing', 409);
  fail(money(totals.internalOutstanding).eq(0), 'Settle internal operating costs before closing', 409);
  fail(!(job.invoices || []).some(invoice => ['PENDING','SUBMITTED','UNDER_REVIEW'].includes(invoice.status)), 'Approve draft invoices before closing', 409);
}
module.exports = {requireSettledFinancials};
