const { Prisma } = require('@prisma/client');
const { randomUUID } = require('crypto');
const prisma = require('../prisma');

const { INTERNAL_ROLES, internalCompany } = require('./access');
const STAFF = INTERNAL_ROLES;
const OPERATORS = INTERNAL_ROLES;
const FINANCE = INTERNAL_ROLES;
const CURRENCIES = ['IDR', 'USD', 'EUR', 'SGD', 'INR'];
const FINAL_SHIPMENTS = ['DELIVERED', 'POD_UPLOADED', 'COMPLETED'];
const DOCUMENT_TYPES = ['SURAT_JALAN', 'PACKING_LIST', 'BILL_OF_LADING', 'AIR_WAYBILL', 'POD', 'CUSTOMS', 'CLAIM', 'OTHER'];
const fail = (condition, message, status = 422) => { if (!condition) throw Object.assign(new Error(message), { status }); };
const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const number = prefix => `${prefix}-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;

function text(value, name = 'Text', max = 500, optional = false) {
  if (optional && (value == null || value === '')) return null;
  fail(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max, `${name} is required or too long`);
  return value.trim();
}
function decimal(value, name = 'Amount', scale = 2, positive = false) {
  fail((typeof value === 'number' || typeof value === 'string') && String(value).trim() !== '', `${name} must be a valid number`);
  let result;
  try { result = new Prisma.Decimal(value); } catch { fail(false, `${name} must be a valid number`); }
  fail(result.isFinite() && result.gte(positive ? 0.0001 : 0) && result.lte('999999999999') && result.decimalPlaces() <= scale, `${name} is outside the allowed range`);
  return result;
}
function integer(value, name, min = 1, max = 1000000) {
  const result = Number(value);
  fail(Number.isInteger(result) && result >= min && result <= max, `${name} is outside the allowed range`);
  return result;
}
function date(value, optional = false) {
  if (optional && !value) return null;
  const result = new Date(value);
  fail(value && Number.isFinite(result.getTime()), 'A valid date is required');
  return result;
}
function choice(value, values, name = 'Status') {
  fail(values.includes(value), `${name} is invalid`);
  return value;
}
const money = value => new Prisma.Decimal(value || 0);
const sum = (rows, select) => rows.reduce((total, item) => total.plus(select(item) || 0), money(0));

async function transaction(work) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20000 }); }
    catch (error) { if (error.code !== 'P2034' || attempt === 2) throw error; }
  }
}
function audit(tx, user, action, entity, entityId, metadata = {}) {
  return tx.activityLog.create({ data: { userId: user.id, action, entity, entityId, metadata: JSON.parse(JSON.stringify(metadata)) } });
}
async function customer(tx, id) { return internalCompany(tx, id); }
async function vendor(tx, id) {
  if (!id) return null;
  const company = await tx.company.findUnique({ where: { id } });
  fail(company && company.isActive && !company.isInternal && ['TRANSPORTER', 'BROKER', 'BOTH'].includes(company.type), 'Select an active vendor');
  return company.id;
}
async function mutableJob(tx, id) {
  const job = await tx.jobOrder.findUnique({ where: { id }, include: { seaBills: { select: { registerData: true, journey: { select: { archivedAt: true, deletedAt: true } } } }, journeyCosts: { select: { archivedAt: true, deletedAt: true } } } });
  fail(job, 'Job order not found', 404);
  fail(!['CLOSED', 'CANCELLED'].includes(job.status), 'This job is already closed or cancelled', 409);
  fail(!job.seaBills?.some(require('./registerLifecycle').isTrashed), 'Pengiriman berada di Sampah. Pulihkan sebelum mengubah data.', 409);
  fail(!job.seaBills?.some(b=>b.journey?.archivedAt||b.journey?.deletedAt)&&!job.journeyCosts?.archivedAt&&!job.journeyCosts?.deletedAt,'Pengiriman induk di arsip/Sampah hanya dapat dibaca.',409);
  return job;
}

function cargo(body) {
  const plannedPickup = date(body.plannedPickup, true);
  const expectedDelivery = date(body.expectedDelivery, true);
  fail(!plannedPickup || !expectedDelivery || expectedDelivery >= plannedPickup, 'Delivery must be after pickup');
  return {
    title: text(body.title, 'Title', 200), originCity: text(body.originCity, 'Origin', 100),
    destCity: text(body.destCity, 'Destination', 100), cargoDescription: text(body.cargoDescription, 'Cargo description', 2000),
    serviceType: choice(body.serviceType || 'DOMESTIC', ['DOMESTIC', 'EXPORT', 'IMPORT']),
    currency: choice(body.currency || 'IDR', CURRENCIES, 'Currency'), packages: integer(body.packages ?? 1, 'Packages'),
    weightKg: decimal(body.weightKg ?? 0, 'Weight', 3), volumeCbm: decimal(body.volumeCbm ?? 0, 'Volume', 4),
    plannedPickup, expectedDelivery,
  };
}
function invoiceBalance(invoice) {
  if (invoice.status === 'PAID' && !invoice.jobId && !invoice.payments?.length) return money(0);
  return money(invoice.totalAmount).minus(sum(invoice.payments || [], payment => payment.amount));
}
function financials(job) {
  const charges = job.charges || [];
  const active = charges.filter(charge => charge.status !== 'REJECTED');
  const revenue = sum(active.filter(charge => charge.kind === 'REVENUE' && charge.status === 'APPROVED'), charge => charge.actualAmount ?? charge.estimatedAmount);
  const estimatedCost = sum(active.filter(charge => charge.kind === 'COST'), charge => charge.estimatedAmount);
  const approvedCost = sum(active.filter(charge => charge.kind === 'COST' && charge.status === 'APPROVED'), charge => charge.actualAmount);
  const invoices = (job.invoices || []).filter(invoice => !['CANCELLED','PENDING','SUBMITTED','UNDER_REVIEW'].includes(invoice.status));
  const draftInvoiceIds = new Set((job.invoices || []).filter(invoice => ['PENDING','SUBMITTED','UNDER_REVIEW'].includes(invoice.status)).map(invoice => invoice.id));
  const billed = sum(invoices, invoice => invoice.freightAmount);
  const receivable = sum(invoices, invoice => invoiceBalance(invoice));
  const approved = active.filter(charge => charge.kind === 'COST' && charge.status === 'APPROVED');
  const internalCost = sum(approved.filter(charge => charge.costSource === 'INTERNAL'), charge => charge.actualAmount);
  const vendorCost = approvedCost.minus(internalCost);
  const paidVendor = sum((job.payments || []).filter(payment => payment.direction === 'PAYABLE'), payment => payment.amount);
  const internalExpensePaid = sum((job.payments || []).filter(payment => payment.direction === 'INTERNAL_EXPENSE'), payment => payment.amount);
  return Object.fromEntries(Object.entries({ revenue, estimatedCost, approvedCost, estimatedProfit: revenue.minus(estimatedCost),
    grossProfit: billed.minus(approvedCost), billed, receivable, payable: vendorCost.minus(paidVendor),
    internalCost, vendorCost, internalExpensePaid, internalOutstanding: internalCost.minus(internalExpensePaid),
    unbilled: sum(active.filter(charge => charge.kind === 'REVENUE' && charge.status === 'APPROVED' && (!charge.invoiceItem || draftInvoiceIds.has(charge.invoiceItem.invoiceId))), charge => charge.actualAmount ?? charge.estimatedAmount),
  }).map(([key, value]) => [key, value.toFixed(2)]));
}

module.exports = { STAFF, OPERATORS, FINANCE, CURRENCIES, FINAL_SHIPMENTS, DOCUMENT_TYPES, fail, route, number, text, decimal, integer, date, choice, money, sum, transaction, audit, customer, vendor, mutableJob, cargo, invoiceBalance, financials };
