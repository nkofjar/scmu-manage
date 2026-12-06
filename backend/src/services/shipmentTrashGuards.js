const { fail } = require('./jpt');

// Recording a charge is not payment. Inspect financial children, including
// links whose invoice/payment belongs to a different job and retired charges.
async function jobDependencies(tx, id) {
  fail(typeof id === 'string' && id.trim(), 'Referensi job pengiriman tidak valid.', 409);
  const job = await tx.jobOrder.findUnique({ where: { id }, select: {
    id: true, status: true, _count: { select: { seaBills: true } },
    invoices: { select: { id: true, status: true } },
    payments: { select: { id: true } },
    charges: { select: { id: true, jobId: true, tariffSnapshot: true, invoiceItem: true, payments: true } },
  } });
  fail(job && job.id === id && Array.isArray(job.invoices) && Array.isArray(job.payments) && Array.isArray(job.charges), 'Referensi transaksi pengiriman tidak tersedia atau tidak valid.', 409);
  fail(typeof job.status === 'string' && job.status.trim(), 'Status job pengiriman tidak valid.', 409);
  fail(Number.isInteger(job._count?.seaBills) && job._count.seaBills >= 0, 'Referensi B/L job tidak valid.', 409);
  const blockers = [];
  const invoiced = job.invoices.filter(invoice => invoice.status !== 'CANCELLED').length;
  const chargeInvoices = job.charges.filter(charge => charge.invoiceItem).length;
  for (const charge of job.charges) fail(charge.jobId === id && Array.isArray(charge.payments) && (charge.invoiceItem === null || charge.invoiceItem && typeof charge.invoiceItem === 'object'), 'Keterkaitan transaksi pengiriman tidak lengkap.', 409);
  const payments = job.payments.length + job.charges.reduce((count, charge) => count + charge.payments.length, 0);
  if (invoiced || chargeInvoices) blockers.push({ code: 'INVOICE', count: invoiced + chargeInvoices, message: 'Pengiriman terkait invoice dan tidak dapat dipindahkan ke Sampah.' });
  if (payments) blockers.push({ code: 'PAYMENT', count: payments, message: 'Pengiriman terkait pembayaran dan tidak dapat dipindahkan ke Sampah.' });
  if (job.charges.some(charge => charge.tariffSnapshot?.driverPayrollSnapshot)) blockers.push({ code: 'PAYROLL', message: 'Pengiriman terkait rekap upah dan tidak dapat dipindahkan ke Sampah.' });
  return { job, blockers };
}
const paid = record => Boolean(record.payrollId || record.paymentStatus === 'PAID' || record.paymentDate);
function bons(value) {
  fail(value === undefined || Array.isArray(value), 'Data bonrate pengiriman tidak valid.', 409);
  fail((value || []).every(record => record && typeof record === 'object' && !Array.isArray(record)), 'Data bonrate pengiriman tidak valid.', 409);
  return value || [];
}
function payrollBlocked(ops, works = ops.works) {
  fail(Array.isArray(ops.works) && Array.isArray(ops.recaps), 'Referensi pekerjaan/rekap upah tidak valid.', 409);
  const ids = new Set(works.map(work => work.id));
  return works.some(paid) || ops.recaps.some(recap => !recap.voidedAt ||
    (recap.workIds || []).some(id => ids.has(id)) ||
    (recap.lines || []).some(line => ids.has(line.workId)));
}
async function workDependencies(tx, row, works) {
  const blockers = [];
  for (const work of works) for (const name of ['revenue', 'operationalCost']) {
    const metadata = work[name];
    if (metadata == null) continue;
    fail(typeof metadata === 'object' && !Array.isArray(metadata), 'Referensi transaksi bonrate tidak valid.', 409);
    if (metadata.chargeId == null) continue;
    fail(typeof metadata.chargeId === 'string' && metadata.chargeId.trim(), 'Referensi transaksi bonrate tidak valid.', 409);
    const charge = await tx.jobCharge.findUnique({ where: { id: metadata.chargeId }, include: { payments: true, invoiceItem: true } });
    const owner = work.billId ? row.bills.find(bill => bill.id === work.billId) : null;
    fail(!work.billId || owner, 'Referensi B/L bonrate tidak tersedia.', 409);
    fail(charge && charge.id === metadata.chargeId && charge.jobId === (owner?.jobId || row.sharedJobId), 'Referensi transaksi bonrate tidak tersedia atau berbeda pemilik.', 409);
    fail(charge.kind === (name === 'revenue' ? 'REVENUE' : 'COST'), 'Jenis referensi transaksi bonrate berbeda.', 409);
    const snapshot = charge.tariffSnapshot;
    fail(!snapshot?.billId || snapshot.billId === owner?.id, 'Referensi B/L transaksi bonrate berbeda.', 409);
    fail(!snapshot?.journeyId || snapshot.journeyId === row.id, 'Referensi pengiriman transaksi bonrate berbeda.', 409);
    fail(!snapshot?.workId || snapshot.workId === work.id, 'Referensi pekerjaan transaksi bonrate berbeda.', 409);
    fail(Array.isArray(charge.payments) && (charge.invoiceItem === null || charge.invoiceItem && typeof charge.invoiceItem === 'object'), 'Keterkaitan transaksi bonrate tidak lengkap.', 409);
    if (charge.invoiceItem || charge.payments.length || snapshot?.driverPayrollSnapshot) blockers.push({ code: 'FINANCIAL_WORK', message: 'Bonrate terkait invoice, pembayaran atau rekap upah dan tidak dapat dipindahkan ke Sampah.' });
  }
  return blockers;
}
module.exports = { jobDependencies, paid, bons, payrollBlocked, workDependencies };
