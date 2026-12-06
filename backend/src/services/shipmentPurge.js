const { fail, STAFF } = require('./jpt');
const { isTrashed } = require('./registerLifecycle');
const guards = require('./shipmentTrashGuards');

// Keep this projection independent of presentation helpers: effective documents
// and visible-only B/L projections must never decide permanent ownership.
const include = { files: true, bills: { include: { files: true, document: true, allocations: { include: { packingList: { include: { document: true } } } } } } };
const jobInclude = {
  seaBills: true, journeyCosts: true, invoices: true, payments: true,
  charges: { include: { invoiceItem: true, payments: true } },
  shipments: { include: { seaBills: true, jobDocuments: true, charges: true, invoice: true, trackingEvents: true, pods: true } },
  documents: { include: { seaBill: true, packingList: true } },
  packingLists: { include: { document: true, sources: true, usedBy: true, seaCargo: true } },
  packingHeader: { include: { packingLists: true } },
};
const validId = value => typeof value === 'string' && value.length > 0 && value.trim() === value && value.length <= 100;
function requireId(value) { fail(validId(value), 'Referensi penghapusan tidak valid.', 409); return value; }
function staff(user) { fail(STAFF.includes(user?.role), 'Hanya Admin dan Super Admin yang dapat menghapus permanen.', 403); }
const array = value => { fail(Array.isArray(value), 'Keterkaitan penghapusan tidak lengkap.', 409); return value; };
const object = value => { fail(value && typeof value === 'object' && !Array.isArray(value), 'Data penghapusan tidak valid.', 409); return value; };
function unique(rows) { const ids = rows.map(row => requireId(row.id)); fail(new Set(ids).size === ids.length, 'Referensi penghapusan berulang.', 409); return ids; }

async function preflight(tx, user, id) {
  staff(user); requireId(id);
  const row = await tx.shippingJourney.findUnique({ where: { id }, include });
  fail(row, 'Pengiriman tidak ditemukan.', 404);
  fail(row.id === id && Number.isInteger(row.version) && row.version > 0, 'Referensi pengiriman tidak valid.', 409);
  const blockers = [], add = (code, message, count = 1) => blockers.push({ code, count, message });
  if (!row.deletedAt) add('NOT_TRASHED', 'Pengiriman harus berada di Sampah sebelum dihapus permanen.');
  object(row.data);
  const bills = array(row.bills), billIds = unique(bills), files = [...array(row.files)];
  for (const file of files) fail(file.journeyId === id && typeof file.filename === 'string' && file.filename.length > 0, 'Lampiran pengiriman berbeda pemilik atau tidak valid.', 409);
  const manifest = row.data.trash?.billIds;
  if (row.deletedAt) fail(Array.isArray(manifest) && manifest.every(validId) && new Set(manifest).size === manifest.length && manifest.every(bid => billIds.includes(bid)), 'Referensi B/L Sampah tidak tersedia atau tidak valid.', 409);
  for (const bill of bills) {
    fail(bill.journeyId === id, 'B/L berbeda pengiriman.', 409);
    requireId(bill.jobId); requireId(bill.shipmentId); requireId(bill.documentId);
    fail(Number.isInteger(bill.version) && bill.version > 0, 'Versi B/L tidak valid.', 409);
    object(bill.registerData); array(bill.containers);
    if (!isTrashed(bill)) add('BILL_NOT_TRASHED', 'Seluruh B/L harus berada di Sampah.');
    if (bill.registerData.register?.billingStatus === 'PAID' || bill.releaseStatus === 'SEA_RELEASE_CONFIRMED') add('PROCESSED_BILL', 'B/L sudah dibayar atau release barang dikonfirmasi.');
    if (guards.bons(bill.registerData.driverBons).some(guards.paid)) add('PAYROLL', 'Bonrate B/L terkait upah atau pembayaran.');
    for (const file of array(bill.files)) fail(file.billId === bill.id && typeof file.filename === 'string' && file.filename.length > 0, 'Lampiran B/L berbeda pemilik atau tidak valid.', 409);
    files.push(...bill.files);
  }
  if (row.sharedJobId != null) requireId(row.sharedJobId);
  const jobIds = [...new Set([...bills.map(b => b.jobId), ...(row.sharedJobId ? [row.sharedJobId] : [])])];
  const jobs = [];
  for (const jobId of jobIds) {
    const related = await guards.jobDependencies(tx, jobId);
    blockers.push(...related.blockers);
    const job = await tx.jobOrder.findUnique({ where: { id: jobId }, include: jobInclude });
    fail(job && job.id === jobId, 'Job pengiriman tidak tersedia.', 409);
    for (const key of ['seaBills', 'invoices', 'payments', 'charges', 'shipments', 'documents', 'packingLists']) array(job[key]);
    fail(job.seaBills.length === related.job._count.seaBills, 'Referensi B/L job berubah.', 409);
    if (job.seaBills.some(b => !billIds.includes(b.id) || b.journeyId !== id) || (job.journeyCosts && job.journeyCosts.id !== id)) add('SHARED_JOB', 'Job masih digunakan pengiriman lain.');
    if (job.invoices.length) add('INVOICE', 'Seluruh invoice, termasuk invoice dibatalkan, harus dipertahankan.');
    if (job.quotationId || ['CLOSED', 'CANCELLED'].includes(job.status)) add('PROCESSED_JOB', 'Job terkait quotation atau sudah ditutup/dibatalkan.');
    jobs.push(job);
  }
  const shipments = jobs.flatMap(j => j.shipments), shipmentIds = unique(shipments);
  const documents = jobs.flatMap(j => j.documents), documentIds = unique(documents);
  const packings = jobs.flatMap(j => j.packingLists), packingIds = unique(packings);
  const charges = jobs.flatMap(j => j.charges), chargeIds = unique(charges);
  for (const job of jobs) {
    if (job.packingHeader) {
      fail(job.packingHeader.jobId === job.id, 'Header Packing List berbeda pemilik.', 409);
      if (array(job.packingHeader.packingLists).some(p => !packingIds.includes(p.id))) add('SHARED_PACKING_HEADER', 'Header Packing List masih digunakan di luar pengiriman.');
    }
    for (const record of [...job.shipments, ...job.documents, ...job.packingLists, ...job.charges]) fail(record.jobId === job.id, 'Referensi job berbeda pemilik.', 409);
    for (const bill of bills.filter(b => b.jobId === job.id)) {
      fail(job.seaBills.some(b => b.id === bill.id) && job.shipments.some(s => s.id === bill.shipmentId) && job.documents.some(d => d.id === bill.documentId), 'Akar B/L/job/shipment/dokumen tidak tersedia.', 409);
      fail(bill.document?.id === bill.documentId && bill.document.jobId === job.id && (!bill.document.shipmentId || bill.document.shipmentId === bill.shipmentId), 'Dokumen B/L berbeda pemilik.', 409);
      for (const allocation of array(bill.allocations)) fail(packingIds.includes(allocation.packingListId), 'Packing List B/L berada di luar cakupan penghapusan.', 409);
    }
  }
  for (const shipment of shipments) {
    for (const key of ['seaBills', 'jobDocuments', 'charges', 'trackingEvents', 'pods']) array(shipment[key]);
    if (shipment.seaBills.some(b => !billIds.includes(b.id)) || shipment.jobDocuments.some(d => !documentIds.includes(d.id)) || shipment.charges.some(c => !chargeIds.includes(c.id))) add('SHARED_SHIPMENT', 'Shipment masih digunakan data di luar pengiriman.');
    if (shipment.invoice || shipment.quoteId || shipment.pods.length || shipment.status !== 'PENDING') add('PROCESSED_SHIPMENT', 'Shipment terkait invoice/quotation/POD atau sudah diproses.');
  }
  for (const doc of documents) {
    if ((doc.shipmentId && !shipmentIds.includes(doc.shipmentId)) || (doc.seaBill && !billIds.includes(doc.seaBill.id)) || (doc.packingList && !packingIds.includes(doc.packingList.id))) add('SHARED_DOCUMENT', 'Dokumen masih digunakan data di luar pengiriman.');
    if (doc.filename) files.push(doc);
  }
  for (const packing of packings) {
    fail(documentIds.includes(packing.documentId) && packing.document?.id === packing.documentId && packing.document.jobId === packing.jobId, 'Dokumen Packing List tidak tersedia atau berbeda pemilik.', 409);
    if (array(packing.seaCargo).some(c => !billIds.includes(c.billId)) || array(packing.usedBy).some(s => !packingIds.includes(s.packingListId))) add('SHARED_PACKING', 'Packing List masih digunakan B/L/rekap di luar pengiriman.');
    for (const source of array(packing.sources)) fail(packingIds.includes(source.sourceId), 'Sumber Packing List berada di luar cakupan penghapusan.', 409);
  }
  const ops = row.data.driverOperations == null ? { works: [], recaps: [] } : object(row.data.driverOperations);
  array(ops.works); array(ops.recaps);
  unique(ops.works);
  // Permanent deletion is stricter than soft trash: every payroll recap is
  // evidence, including voided recaps and lines omitted by legacy workIds.
  if (ops.recaps.length || ops.works.some(guards.paid) || guards.bons(row.data.driverBons).some(guards.paid)) add('PAYROLL', 'Rekap upah atau pembayaran harus dipertahankan.');
  for (const work of ops.works) {
    if (work.billId) fail(billIds.includes(work.billId), 'B/L pekerjaan tidak tersedia.', 409);
    if (work.billIds != null) fail(Array.isArray(work.billIds) && work.billIds.every(bid => billIds.includes(bid)), 'Referensi B/L pekerjaan tidak valid.', 409);
  }
  blockers.push(...await guards.workDependencies(tx, { ...row, bills }, ops.works));
  for (const charge of charges) {
    fail(Array.isArray(charge.payments) && (charge.invoiceItem === null || typeof charge.invoiceItem === 'object' && charge.invoiceItem), 'Keterkaitan transaksi tidak lengkap.', 409);
    if (typeof charge.tariffKey === 'string' && charge.tariffKey.startsWith('OPS_WORK:')) {
      const source = ops.works.find(w => w.id === charge.tariffKey.slice('OPS_WORK:'.length));
      fail(source && (source.billId ? bills.find(b => b.id === source.billId)?.jobId : row.sharedJobId) === charge.jobId, 'Akar source-key transaksi tidak tersedia atau berbeda pemilik.', 409);
    }
    const snap = charge.tariffSnapshot;
    if (snap != null) object(snap);
    fail(!snap?.journeyId || snap.journeyId === id, 'Transaksi berbeda pengiriman.', 409);
    fail(!snap?.billId || bills.some(b => b.id === snap.billId && b.jobId === charge.jobId), 'Transaksi berbeda B/L.', 409);
    fail(!snap?.workId || ops.works.some(w => w.id === snap.workId && (w.billId ? bills.find(b => b.id === w.billId)?.jobId : row.sharedJobId) === charge.jobId), 'Transaksi berbeda pekerjaan.', 409);
    if (charge.shipmentId && !shipmentIds.includes(charge.shipmentId)) add('SHARED_CHARGE', 'Transaksi terkait shipment lain.');
    if (charge.invoiceItem || charge.payments.length || snap?.driverPayrollSnapshot) add('FINANCIAL_CHARGE', 'Transaksi terkait invoice, pembayaran atau rekap upah.');
  }
  // Approval payloads/snapshots and import results are JSON roots without FKs.
  // Do not cascade historical approval evidence or leave saved import IDs dangling.
  const roots = new Set([id, ...billIds, ...jobIds, ...shipmentIds, ...documentIds, ...packingIds, ...chargeIds, ...ops.works.map(w => w.id), ...files.map(f => f.id)]);
  const collectIds = value => {
    if (Array.isArray(value)) return value.forEach(collectIds);
    if (!value || typeof value !== 'object') return;
    if (validId(value.id)) roots.add(value.id);
    Object.values(value).forEach(collectIds);
  };
  collectIds(row.data); bills.forEach(b => collectIds(b.registerData));
  jobs.forEach(j => collectIds(j.packingHeader)); shipments.forEach(s => collectIds(s.trackingEvents));
  for (const [model, where] of [
    ['packingListItem', { packingListId: { in: packingIds } }],
    ['jobOperation', { jobId: { in: jobIds } }],
    ['seaBillCargo', { billId: { in: billIds } }],
    ['seaBillRevision', { billId: { in: billIds } }],
  ]) for (const descendant of await tx[model].findMany({ where })) collectIds(descendant);
  const references = value => typeof value === 'string' ? roots.has(value) || (value.startsWith('OPS_WORK:') && roots.has(value.slice('OPS_WORK:'.length))) : Array.isArray(value) ? value.some(references) : value && typeof value === 'object' ? Object.values(value).some(references) : false;
  for (const approval of await tx.directorApproval.findMany({ select: { jobId: true, entityId: true, payload: true, snapshot: true, resultId: true, scopeKey: true } })) {
    if (references(approval)) add('APPROVAL_REFERENCE', 'Riwayat persetujuan masih merujuk pengiriman/transaksi ini.');
  }
  for (const session of await tx.bLImportSession.findMany({ select: { extracted: true } })) {
    if (references(session.extracted)) add('IMPORT_REFERENCE', 'Sesi impor masih merujuk pengiriman/dokumen ini.');
  }
  for (const [model, query] of [
    ['shippingJourney', { where: { id: { not: id } }, select: { data: true } }],
    ['seaBill', { where: { id: { notIn: billIds } }, select: { registerData: true, approvedSnapshot: true } }],
    ['jobCharge', { where: { id: { notIn: chargeIds } }, select: { tariffKey: true, tariffSnapshot: true } }],
    ['seaBillRevision', { where: { billId: { notIn: billIds } }, select: { snapshot: true } }],
  ]) for (const external of await tx[model].findMany(query)) if (references(external)) add('EXTERNAL_REFERENCE', 'Data di luar pengiriman masih merujuk akar pekerjaan/dokumen/transaksi ini.');
  const filenames = new Set(files.map(f => f.filename));
  const archivedNames = value => {
    if (Array.isArray(value)) return value.forEach(archivedNames);
    if (!value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
      if (/filename$/i.test(key) && typeof item === 'string' && item) filenames.add(item);
      else archivedNames(item);
    }
  };
  archivedNames(row.data); bills.forEach(b => archivedNames(b.registerData));
  charges.forEach(c => archivedNames(c.tariffSnapshot));
  for (const revision of await tx.seaBillRevision.findMany({ where: { billId: { in: billIds } }, select: { snapshot: true } })) archivedNames(revision.snapshot);
  for (const filename of filenames) require('./jobFiles').filePath(filename);
  // Do not queue bytes referenced by retained JSON/history; cancel prior tasks
  // for those names during removal. The worker also rechecks these references.
  // These reads share the serializable transaction.
  const retained = new Set();
  const retain = value => {
    if (typeof value === 'string') { if (filenames.has(value)) retained.add(value); }
    else if (Array.isArray(value)) value.forEach(retain);
    else if (value && typeof value === 'object') Object.values(value).forEach(retain);
  };
  for (const [model, query] of [
    ['shippingJourney', { where: { id: { not: id } }, select: { data: true } }],
    ['seaBill', { where: { id: { notIn: billIds } }, select: { registerData: true, approvedSnapshot: true, reviewChecks: true } }],
    ['seaBillRevision', { where: { billId: { notIn: billIds } }, select: { snapshot: true } }],
    ['jobCharge', { where: { id: { notIn: chargeIds } }, select: { tariffSnapshot: true } }],
    ['directorApproval', { select: { payload: true, snapshot: true } }],
    ['bLImportSession', { select: { extracted: true } }],
    ['activityLog', { select: { metadata: true } }],
  ]) for (const record of await tx[model].findMany(query)) retain(record);
  return { row, bills, billIds, jobs, jobIds, shipments, shipmentIds, documents, documentIds, packings, packingIds, charges, chargeIds, filenames: [...filenames], cleanupFilenames: [...filenames].filter(name => !retained.has(name)), blockers };
}
function envelope(plan) {
  return { id: plan.row.id, version: plan.row.version, canPurge: !plan.blockers.length,
    summary: { bills: plan.bills.length, containers: plan.bills.reduce((n, b) => n + b.containers.length, 0), documents: plan.filenames.length }, blockers: plan.blockers };
}
async function context(tx, user, id) { return envelope(await preflight(tx, user, id)); }
// The caller MUST supply the route's serializable transaction. No filesystem
// operation occurs here; the existing DocumentFilePurge worker rechecks all
// filename references (including imports/masters) after commit.
async function remove(tx, user, id, body = {}) {
  staff(user);
  fail(body.confirmed === true, 'Konfirmasikan penghapusan permanen.');
  fail(Number.isSafeInteger(body.version) && body.version > 0, 'Versi wajib berupa bilangan bulat.');
  const plan = await preflight(tx, user, id);
  const { row, bills, billIds, jobIds, shipmentIds, packingIds, filenames } = plan;
  fail(body.version === row.version, 'Data pengiriman berubah. Muat ulang.', 409);
  fail(!plan.blockers.length, plan.blockers.map(b => b.message).join(' '), 409);
  const reserved = await tx.shippingJourney.updateMany({ where: { id, version: row.version, deletedAt: row.deletedAt }, data: { version: { increment: 1 } } });
  fail(reserved.count === 1, 'Data pengiriman berubah. Muat ulang.', 409);
  // Recheck financial children after reserving the parent. PostgreSQL's
  // serializable transaction/FKs remain the authority for concurrent inserts;
  // a changed child is never detached or paid/invoiced data cascaded away.
  for (const jobId of jobIds) {
    const current = await guards.jobDependencies(tx, jobId);
    fail(!current.blockers.length && !current.job.invoices.length, 'Keterkaitan keuangan berubah. Muat ulang.', 409);
  }
  for (const bill of bills) {
    const result = await tx.seaBill.deleteMany({ where: { id: bill.id, journeyId: id, version: bill.version } });
    fail(result.count === 1, 'Data B/L berubah. Muat ulang.', 409);
  }
  // Explicit dependent-first order also avoids relying on cascade side effects
  // for financial rows. Preflight forbids every retained external reference.
  await tx.seaBillCargo.deleteMany({ where: { billId: { in: billIds } } });
  await tx.seaBillFile.deleteMany({ where: { billId: { in: billIds } } });
  await tx.seaBillRevision.deleteMany({ where: { billId: { in: billIds } } });
  await tx.packingListSource.deleteMany({ where: { packingListId: { in: packingIds } } });
  await tx.packingListItem.deleteMany({ where: { packingListId: { in: packingIds } } });
  await tx.packingList.deleteMany({ where: { id: { in: packingIds } } });
  await tx.packingHeader.deleteMany({ where: { jobId: { in: jobIds } } });
  await tx.jobCharge.deleteMany({ where: { jobId: { in: jobIds } } });
  await tx.jobOperation.deleteMany({ where: { jobId: { in: jobIds } } });
  await tx.jobDocument.deleteMany({ where: { jobId: { in: jobIds } } });
  await tx.trackingEvent.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
  // PODs are retained evidence and block preflight; never delete their imageUrl.
  await tx.shipment.deleteMany({ where: { id: { in: shipmentIds } } });
  await tx.journeyFile.deleteMany({ where: { journeyId: id } });
  const deleted = await tx.shippingJourney.deleteMany({ where: { id, version: row.version + 1, deletedAt: row.deletedAt } });
  fail(deleted.count === 1, 'Data pengiriman berubah. Muat ulang.', 409);
  await tx.jobOrder.deleteMany({ where: { id: { in: jobIds } } });
  const protectedFilenames = filenames.filter(name => !plan.cleanupFilenames.includes(name));
  await tx.documentFilePurge.deleteMany({ where: { filename: { in: protectedFilenames } } });
  for (const filename of plan.cleanupFilenames) await tx.documentFilePurge.upsert({ where: { filename }, create: { filename, lastError: 'REFERENCE_CREATION_NOT_COORDINATED' }, update: { requestedAt: new Date(), lastError: 'REFERENCE_CREATION_NOT_COORDINATED' } });
  await require('./jpt').audit(tx, user, 'JOURNEY_PERMANENTLY_DELETED', 'ShippingJourney', id, { version: row.version, billIds, jobIds, summary: envelope(plan).summary });
  return { id, deleted: true };
}
module.exports = { context, remove };
