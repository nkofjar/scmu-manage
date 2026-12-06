// Opt-in, real PostgreSQL + authenticated HTTP regression. No .env or live app.
// Run: SCMU_BONRATE_INTEGRATION=1 node scripts/test-bonrate-post-delivery.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, unlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (process.env.SCMU_BONRATE_INTEGRATION !== '1') {
  console.error('REFUSED: set SCMU_BONRATE_INTEGRATION=1 to create a disposable local test schema.');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'backend');
const require = createRequire(path.join(backend, 'package.json'));
const schema = 'bonrate_test_' + randomBytes(12).toString('hex');
assert.match(schema, /^bonrate_test_[a-f0-9]{24}$/);
const database = new URL('postgresql://scmu_demo@127.0.0.1:55432/scmu_demo');
database.searchParams.set('schema', schema);
database.searchParams.set('connection_limit', '4');
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.port, '55432');
assert.equal(database.pathname, '/scmu_demo');
assert.equal(database.username, 'scmu_demo');
assert.equal(database.password, '');
// Set isolation before loading any backend module or Prisma client.
process.env.DATABASE_URL = database.href;
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.NODE_ENV = 'test';
const originalCwd = process.cwd();
const scratchBase = path.join(process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE, 'AppData/Local'), 'hermes/cache/scratch');
assert(path.isAbsolute(scratchBase), 'Hermes scratch must be an absolute directory');
const uploads = new Set();
const checks = [];
let scratch, prisma, server, schemaCreated = false, cleanupVerified = false, failure;
let token, base, journeyId, billIds = [], workId;
const psql = 'C:/Program Files/PostgreSQL/14/bin/psql.exe';
const cleanEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^PG|^(DIRECT_URL|SHADOW_DATABASE_URL)$/.test(key)) delete env[key];
  return { ...env, PGPASSWORD: '', PGPASSFILE: path.join(scratch, 'no-pgpass'), PGSERVICEFILE: path.join(scratch, 'no-pgservice'), PGCONNECT_TIMEOUT: '8' };
};
function sql(statement) {
  // Only schema management/catalog assertions use this connection, never app tables.
  const result = spawnSync(psql, ['-X', '-w', '-h', '127.0.0.1', '-p', '55432', '-U', 'scmu_demo', '-d', 'scmu_demo', '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement], { cwd: scratch, env: cleanEnv(), encoding: 'utf8', timeout: 30000, windowsHide: true });
  if (result.error || result.status !== 0) {
    const message = String(result.stderr || result.error?.message || 'unknown error').replace(/postgresql:\/\/\S+/g, '[redacted database URL]').slice(0, 700);
    throw new Error(`Local PostgreSQL schema administration blocked (exit ${result.status}): ${message}`);
  }
  return result.stdout.trim();
}
async function request(url, { method = 'GET', body, auth = true, status = 200, binary = false } = {}) {
  const response = await fetch(base + url, {
    method,
    headers: { ...(auth ? { Authorization: 'Bearer ' + token } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { data = bytes.toString('utf8').slice(0, 500); }
  const allowed = Array.isArray(status) ? status : [status];
  assert(allowed.includes(response.status), `${method} ${url}: expected ${allowed.join('/')}, got ${response.status}: ${JSON.stringify(data).slice(0, 850)}`);
  if (binary) { assert.match(response.headers.get('content-type') || '', /application\/pdf/); return bytes; }
  return data;
}
const endpoint = suffix => `/journeys/${journeyId}/driver-operations${suffix}`;
const parent = () => prisma.shippingJourney.findUniqueOrThrow({ where: { id: journeyId } });
const version = async () => (await parent()).version;
async function durableState() {
  const row = await parent();
  return { row, audit: await prisma.activityLog.count(), bills: await prisma.seaBill.findMany({ where: { id: { in: billIds } }, orderBy: { id: 'asc' } }), charges: await prisma.jobCharge.count(), payments: await prisma.jobPayment.count(), files: await prisma.journeyFile.count() };
}
async function rejectedWithoutWrites(label, suffix, body, statuses = [409, 422], method = 'POST') {
  const before = await durableState();
  await request(endpoint(suffix), { method, body: { version: before.row.version, ...body }, status: statuses });
  assert.deepEqual(await durableState(), before, label + ': rejected request must not change persisted version, JSON, bills, audit, files, costs or payments');
  checks.push(label);
}
async function receiptPdf(label) {
  const PDFDocument = require('pdfkit');
  const pdf = new PDFDocument({ size: 'A4' });
  const chunks = [];
  pdf.on('data', chunk => chunks.push(chunk));
  const done = once(pdf, 'end');
  pdf.text('TEST ONLY - ' + label).text('Actual delivery evidence, isolated integration fixture.');
  pdf.end();
  await done;
  return Buffer.concat(chunks);
}
async function uploadReceipt(index) {
  const name = `test-only-receipt-${index}.pdf`;
  const form = new FormData();
  form.set('version', String(await version()));
  form.set('category', 'DELIVERY_RECEIPT');
  form.set('note', 'Disposable integration evidence ' + index);
  const bytes = await receiptPdf(name);
  form.set('file', new Blob([bytes], { type: 'application/pdf' }), name);
  const result = await request(endpoint('/evidence'), { method: 'POST', body: form, status: 201 });
  const saved = await prisma.journeyFile.findUniqueOrThrow({ where: { id: result.id } });
  assert.equal(saved.journeyId, journeyId);
  assert.equal(saved.category, 'DELIVERY_RECEIPT');
  assert.equal(saved.originalName, name);
  const filename = path.join(backend, 'uploads/job-documents', saved.filename);
  uploads.add(filename);
  assert.deepEqual(await readFile(filename), bytes);
  return saved.id;
}
async function parsePdf(bytes) {
  // pdfjs 6 requires the real canvas DOM primitives on Node 22.
  const canvas = require('@napi-rs/canvas');
  for (const key of ['DOMMatrix', 'ImageData', 'Path2D']) if (!globalThis[key] && canvas[key]) globalThis[key] = canvas[key];
  const pdfjs = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, disableFontFace: true, isEvalSupported: false });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map(item => item.str || '').join(' '));
    return pages.join(' ').replace(/\s+/g, ' ');
  } finally { await task.destroy(); }
}
try {
  await mkdir(scratchBase, { recursive: true });
  scratch = await mkdtemp(path.join(scratchBase, 'bonrate-integration-'));
  process.chdir(scratch); // CLI dotenv discovery never sees repository .env files.
  process.env.DOTENV_CONFIG_PATH = path.join(scratch, 'no-dotenv');
  const sourcePrisma = path.join(backend, 'prisma');
  const isolatedPrisma = path.join(scratch, 'prisma');
  await mkdir(isolatedPrisma);
  await cp(path.join(sourcePrisma, 'schema.prisma'), path.join(isolatedPrisma, 'schema.prisma'));
  await cp(path.join(sourcePrisma, 'migrations'), path.join(isolatedPrisma, 'migrations'), { recursive: true });
  // Fail closed if a migration could escape the isolated URL's search_path.
  for (const entry of await readdir(path.join(isolatedPrisma, 'migrations'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const migration = await readFile(path.join(isolatedPrisma, 'migrations', entry.name, 'migration.sql'), 'utf8');
    assert(!/(?:\bpublic\s*\.|"public"\s*\.|\b(?:CREATE|ALTER|DROP)\s+(?:SCHEMA|DATABASE|EXTENSION)|\bsearch_path\b|\bSET\s+ROLE\b|\bdblink\b)/i.test(migration), 'Unsafe cross-schema migration: ' + entry.name);
  }
  assert.equal(sql(`SELECT count(*) FROM pg_catalog.pg_namespace WHERE nspname = '${schema}'`), '0');
  sql(`CREATE SCHEMA "${schema}" AUTHORIZATION scmu_demo`);
  schemaCreated = true;
  const migrate = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy', '--schema', path.join(isolatedPrisma, 'schema.prisma')], { cwd: scratch, env: cleanEnv(), encoding: 'utf8', timeout: 180000, windowsHide: true });
  assert(!migrate.error && migrate.status === 0, `Isolated migrate deploy failed (exit ${migrate.status}); CLI output suppressed to avoid connection disclosure`);
  checks.push('unique isolated schema migrated without dotenv');
  prisma = require('../backend/src/prisma');
  assert.equal((await prisma.$queryRawUnsafe('SELECT current_schema() AS schema'))[0].schema, schema);
  const companyId = 'dd597ed2-fad1-5482-ab82-8f2bb84d8852';
  // Migrations seed the fixed internal company inside this fresh isolated schema.
  await prisma.company.upsert({ where: { id: companyId }, create: { id: companyId, name: 'SCMU Integration TEST ONLY', type: 'SHIPPER', isInternal: true, isActive: true }, update: { name: 'SCMU Integration TEST ONLY', type: 'SHIPPER', isInternal: true, isActive: true } });
  const user = await prisma.user.create({ data: { name: 'Isolated Test Staff', email: `bonrate-${schema}@example.invalid`, password: await require('bcryptjs').hash(randomBytes(32).toString('hex'), 4), role: 'ADMIN', isActive: true, companyId } });
  token = require('jsonwebtoken').sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const driver = await prisma.driver.create({ data: { name: 'Isolated Driver', phone: 'TEST-' + randomUUID(), licenseNo: 'TEST-' + randomUUID(), employmentType: 'INTERNAL', companyId, isActive: true } });
  const vehicle = await prisma.vehicle.create({ data: { registrationNo: 'TEST-BONRATE', type: 'TRUCK', capacity: 10, ownershipType: 'OWN', companyId, isActive: true } });
  const journey = await prisma.shippingJourney.create({ data: { number: 'TEST-JOURNEY', vesselName: 'TEST VESSEL', voyageNumber: 'TEST-01', period: '2026-01', destination: 'TEST DESTINATION', createdById: user.id, data: {} } });
  journeyId = journey.id;
  const containers = [{ number: 'TESTCONT001', size: '20', seal: 'TESTSEAL001' }, { number: 'TESTCONT002', size: '20', seal: 'TESTSEAL002' }];
  for (let i = 0; i < 2; i++) {
    const job = await prisma.jobOrder.create({ data: { jobNumber: 'TEST-JOB-' + i, title: 'Test-only delivery job', customerId: companyId, createdById: user.id, originCity: 'Test Port', destCity: 'Test Warehouse', cargoDescription: 'Test cargo' } });
    const shipment = await prisma.shipment.create({ data: { shipmentNumber: 'TEST-SHIPMENT-' + i, jobId: job.id, mode: 'SEA', shipperCompanyId: companyId, originCity: 'Test Port', originState: 'Test State', destCity: 'Test Warehouse', destState: 'Test State', loadingDate: new Date('2026-01-01T00:00:00Z'), createdById: user.id } });
    const document = await prisma.jobDocument.create({ data: { jobId: job.id, shipmentId: shipment.id, type: 'BILL_OF_LADING', title: 'Test B/L', required: true } });
    const bill = await prisma.seaBill.create({ data: { jobId: job.id, shipmentId: shipment.id, documentId: document.id, journeyId, billNumber: 'TEST-BL-' + i, containers, registerData: {} } });
    billIds.push(bill.id);
  }
  const scheme = await prisma.driverRateScheme.create({ data: { code: 'TEST-ONE-RB', name: 'Test one trip', size: '20', rb: 1, rk: 0, enabled: true } });
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  // Observe only files generated by our own HTTP requests, including error paths.
  app.use((req, res, next) => { res.on('finish', () => { if (req.file?.path) uploads.add(path.resolve(req.file.path)); }); next(); });
  app.use('/journeys', require('../backend/src/routes/journeys'));
  app.use('/journeys', require('../backend/src/routes/journeyBillRecap'));
  app.use('/bl-register', require('../backend/src/routes/blRegister'));

  app.use('/jpt-tariffs', require('../backend/src/routes/jptTariffs'));
  app.use('/operating-cost-types', require('../backend/src/routes/operatingCostTypes'));
  app.use('/routes', require('../backend/src/routes/routes'));
  app.use((req, res) => res.status(404).json({ message: 'Route not implemented' }));
  app.use((error, req, res, next) => res.status(error.status || 500).json({ message: error.message }));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  await request(endpoint(''), { auth: false, status: 401 });
  await request(endpoint(''));
  checks.push('real JWT authentication rejects anonymous requests and accepts isolated user');
  const evidenceIds = [];
  for (let i = 0; i < 10; i++) evidenceIds.push(await uploadReceipt(i));
  checks.push('10 distinct real multipart PDF receipts saved and read back byte-for-byte');
  // Direct bonrate recording/printing needs no container quota scheme.
  const deliveries = evidenceIds.map((id, i) => ({ id: randomUUID(), billId: billIds[i % 2], containerNumber: containers[0].number, recipient: `Recipient-${String(i + 1).padStart(2, '0')}`, destination: `Warehouse-${i + 1}`, receivedDate: `2026-01-${String(i + 2).padStart(2, '0')}`, receiptReference: `RECEIPT-${String(i + 1).padStart(2, '0')}`, evidenceFileIds: [id], items: [{ owner: `Owner-${String(i + 1).padStart(2, '0')}`, collyCount: i + 1, collyType: 'BOX', goodsType: 'Test Goods', packageWeightKg: 25 }] }));
  const work = { billId: billIds[0], containerNumber: containers[0].number, driverId: driver.id, vehicleId: vehicle.id, origin: 'Test Port', destination: 'Ten completed deliveries', rateType: 'RB', items: [], deliveries, recordingPolicy: 'LEGACY' };
  for (const [label, change] of [
    ['partial delivery rejected', w => { w.deliveries[0].recipient = ''; }],
    ['future receipt date rejected', w => { w.deliveries[0].receivedDate = '2999-01-01'; }],
    ['invalid calendar date rejected', w => { w.deliveries[0].receivedDate = '2026-02-30'; }],
    ['invalid optional evidence rejected', w => { w.deliveries[0].evidenceFileIds = ['missing-proof']; }],
    ['cross-container child rejected', w => { w.deliveries[0].containerNumber = containers[1].number; }],
    ['new parent-only work rejected', w => { delete w.deliveries; w.items = deliveries[0].items; w.receivedDate = '2026-01-11'; w.evidenceFileIds = [evidenceIds[0]]; }],
    ['new work requires driver name when entered manually', w => { w.driverId = null; w.driverName = ''; }],
    ['new work requires vehicle number when entered manually', w => { w.vehicleId = null; w.vehicleNumber = ''; }],
  ]) {
    const invalid = structuredClone(work); change(invalid);
    await rejectedWithoutWrites(label, '/works', { work: invalid });
  }
  const saved = await request(endpoint('/works'), { method: 'POST', body: { version: await version(), work }, status: 201 });
  workId = saved.id;
  assert.equal(saved.recordingPolicy, 'POST_DELIVERY');
  assert.equal(saved.receivedDate, '2026-01-11');
  assert.equal(saved.driverId, driver.id);
  assert.equal(saved.vehicleId, vehicle.id);
  assert.equal(saved.deliveries.length, 10);
  assert.deepEqual(saved.deliveries.map(d => d.receiptReference), deliveries.map(d => d.receiptReference));
  const loaded = (await request(endpoint(''))).works.find(w => w.id === workId);
  assert.equal(loaded.recordingPolicy, 'POST_DELIVERY');
  assert.deepEqual(loaded.deliveries, saved.deliveries);
  assert.deepEqual((await parent()).data.driverOperations.works.find(w => w.id === workId), saved);
  checks.push('save and reload persist server POST_DELIVERY, 10 deliveries, references and latest completion date');
  const dispatchBody = { documentType: 'BONRATE' };
  const approvalsBefore = await prisma.directorApproval.count();
  let ops = await request(endpoint(''));
  assert.equal(ops.works.find(w => w.id === workId).status, 'DRAFT');
  assert.deepEqual(ops.budgets, []);
  const issueVersion = await version();
  const snapshot = await request(endpoint(`/works/${workId}/dispatch`), { method: 'POST', body: { version: issueVersion, ...dispatchBody }, status: 201 });
  assert.equal(snapshot.documentType, 'BONRATE');
  assert.equal(snapshot.receivedDate, '2026-01-11');
  assert.equal(snapshot.taskDate, '2026-01-11', 'publication date follows latest actual receipt');
  assert.equal(snapshot.deliveries.length, 10);
  const persisted = (await parent()).data.driverOperations.works.find(w => w.id === workId);
  assert.equal(persisted.bonrateIssued, true);
  assert.equal(persisted.dispatches.length, 1);
  assert.deepEqual(persisted.dispatches[0], snapshot);
  const history = await request(endpoint(`/works/${workId}/dispatches`));
  assert.equal(history.data.length, 1);
  assert.deepEqual(history.data[0], snapshot);
  const pdfPath = endpoint(`/works/${workId}/dispatches/${snapshot.id}/pdf`);
  const bytes = await request(pdfPath, { binary: true });
  assert.deepEqual(bytes, Buffer.from(snapshot.pdfBase64, 'base64'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), snapshot.pdfSha256);
  const pdfText = await parsePdf(bytes);
  for (const child of deliveries) for (const value of [child.recipient, child.receiptReference, child.items[0].owner]) assert(pdfText.includes(value), 'Saved PDF missing ' + value);
  assert(pdfText.includes('2026-01-11'), 'PDF must contain latest completion date');
  assert.equal(persisted.status, 'DRAFT', 'direct printing must not silently verify for payroll');
  assert.equal(await prisma.directorApproval.count(), approvalsBefore);
  checks.push('DRAFT directly prints without confirmation, submission, verification, quota scheme or director approval; saved nota independently parsed');
  for (const retryVersion of [issueVersion, await version()]) {
    const before = await durableState();
    const retry = await request(endpoint(`/works/${workId}/dispatch`), { method: 'POST', body: { version: retryVersion, ...dispatchBody }, status: [200, 201] });
    assert.deepEqual(retry, snapshot);
    assert.deepEqual(await durableState(), before, 'idempotent publication cannot write');
    assert.deepEqual(await request(pdfPath, { binary: true }), bytes);
  }
  for (const documentType of ['TRANSPORT_ORDER', 'DELIVERY_NOTE']) await rejectedWithoutWrites(documentType + ' blocked', `/works/${workId}/dispatch`, { documentType, confirmed: true });
  await rejectedWithoutWrites('post-issue cancellation blocked', `/works/${workId}/status`, { status: 'CANCELLED', reason: 'Test lock enforcement' }, 409);
  await rejectedWithoutWrites('post-issue edit blocked', `/works/${workId}`, { work }, 409, 'PUT');
  const beforeLegacy = await durableState();
  await request(`/journeys/${journeyId}/driver-bons`, { method: 'POST', body: { version: beforeLegacy.row.version, bon: { rateType: 'RB' } }, status: 409 });
  assert.deepEqual(await durableState(), beforeLegacy);
  // Change only unrelated test-only master metadata, never locked work/container data.
  await prisma.company.update({ where: { id: companyId }, data: { name: 'TEST metadata changed after snapshot' } });
  await prisma.driver.update({ where: { id: driver.id }, data: { name: 'TEST master renamed after snapshot' } });
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { registrationNo: 'TEST-RENAMED' } });
  assert.deepEqual(await request(pdfPath, { binary: true }), bytes, 'Stored PDF must not rerender against changed master metadata');
  assert.deepEqual((await request(endpoint(`/works/${workId}/dispatches`))).data, [snapshot]);
  ops = await request(endpoint(''));
  assert.deepEqual(ops.budgets, []);
  assert.equal((await parent()).data.driverOperations.works.find(w => w.id === workId).dispatches.length, 1);
  for (const billId of billIds) {
    const projection = await request(`/bl-register/${billId}/driver-operations`);
    const projected = projection.works.find(w => w.id === workId);
    assert.equal(projected.recordingPolicy, 'POST_DELIVERY');
    assert.equal(projected.bonrateIssued, true);
    assert.equal(projected.readOnly, true);
    assert(projected.deliveries.every(d => d.billId === billId));
    assert.equal(projected.deliveries.length, 5);
    const foreign = deliveries.filter(d => d.billId !== billId);
    for (const child of foreign) assert(!JSON.stringify(projection).includes(child.recipient), 'bill projection leaks sibling recipient');
    assert(!JSON.stringify(projection).includes(snapshot.pdfBase64), 'bill projection must not embed aggregate PDF bytes');
  }
  const destinationMaster = await prisma.route.create({ data: { name: 'Test delivery destination', originCity: '', originState: '', destCity: 'Test Master Depot', destState: '', isActive: true } });
  for (const rateType of ['RB', 'RK', 'TONASE', 'RBS']) for (const scope of ['journey', 'bill']) {
    const extraEndpoint = suffix => scope === 'bill' ? `/bl-register/${billIds[0]}/driver-operations${suffix}` : endpoint(suffix);
    const manual = { ...structuredClone(work), rateType, driverId: null, vehicleId: null, driverName: 'Manual Test Driver', vehicleNumber: 'TEST MANUAL', receiptReference: null };
    if (scope === 'bill') manual.deliveries = manual.deliveries.filter(d => d.billId === billIds[0]);
    manual.deliveries.forEach(d => { d.evidenceFileIds = []; });
    manual.deliveries[0].routeId = destinationMaster.id;
    manual.deliveries[0].destination = 'Client forged destination';
    const extra = await request(extraEndpoint('/works'), { method: 'POST', body: { version: await version(), work: manual }, status: 201 });
    assert.equal(extra.driverId, null); assert.equal(extra.vehicleId, null);
    assert.equal(extra.driverName, manual.driverName); assert.equal(extra.vehicleNumber, manual.vehicleNumber);
    assert.equal(extra.deliveries[0].destination, 'Test Master Depot');
    const reloaded = (await request(endpoint(''))).works.find(w => w.id === extra.id);
    assert(reloaded.deliveries.every(d => d.evidenceFileIds.length === 0), 'optional attachments remain empty after reload');
    assert.equal(reloaded.rateType, rateType); assert.equal(reloaded.deliveries[0].routeId, destinationMaster.id);
    assert.deepEqual((await request(endpoint(''))).budgets, []);
    const printed = await request(extraEndpoint(`/works/${extra.id}/dispatch`), { method: 'POST', body: { version: await version(), ...dispatchBody }, status: 201 });
    const manualPdf = await request(extraEndpoint(`/works/${extra.id}/dispatches/${printed.id}/pdf`), { binary: true });
    assert((await parsePdf(manualPdf)).includes('Manual Test Driver'));
    assert.equal((await parent()).data.driverOperations.works.find(w => w.id === extra.id).status, 'DRAFT');
    assert.equal(await prisma.directorApproval.count(), approvalsBefore);
  }
  checks.push('all four types directly print in bill/journey scopes without attachments, approval or budget; identities and master destination retained');
  assert.equal(await prisma.jobCharge.count(), 0);
  assert.equal(await prisma.jobPayment.count(), 0);
  checks.push('one immutable snapshot; retries identical; cancellation/edit/pre-delivery documents blocked; no quotas or financial side effects; bill projection safe');
  // Operational cost amounts below are disposable test fixtures, never live rates.
  const beforeGenericCharges=await prisma.jobCharge.count(),beforeGenericPayments=await prisma.jobPayment.count();
  const unpricedMaster=await request('/jpt-tariffs/operating-entry',{method:'POST',status:201,body:{name:'TEST ONLY master without price',category:'OPERATING_COST',unit:'FIXED'}});
  assert.equal((await prisma.operatingCostType.findUniqueOrThrow({where:{id:unpricedMaster.id}})).defaultUnit,'FIXED');
  assert.equal(await prisma.jptTariff.count({where:{operatingCostTypeId:unpricedMaster.id}}),0);
  for(const unit of ['BL','CONTAINER','RIT','TON','DAY','DOCUMENT','FIXED']){
    const generic=await request('/jpt-tariffs/operating-entry',{method:'POST',status:201,body:{name:'TEST ONLY generic '+unit,category:'OPERATING_COST',unit,unitPrice:'12.34'}});
    const storedGeneric=await prisma.jptTariff.findUniqueOrThrow({where:{id:generic.id}});
    assert.equal(storedGeneric.unit,unit);assert.equal(storedGeneric.rateType,null);assert.equal(storedGeneric.size,null);
    assert.equal(storedGeneric.effectiveFrom,null);assert.equal(storedGeneric.effectiveTo,null);assert.equal(String(storedGeneric.unitPrice),'12.34');
  }
  assert.equal(await prisma.jobCharge.count(),beforeGenericCharges);assert.equal(await prisma.jobPayment.count(),beforeGenericPayments);
  checks.push('unpriced master creates no zero tariff; generic prices support seven bases without forced cargo dates or financial writes');
  const beforeDeletion=await durableState();
  const blankEntry=await request('/jpt-tariffs/cost-entry',{method:'POST',status:201,body:{name:'TEST ONLY four-field blank',category:'OPERATING_COST',rateType:'RBS',unitPrice:null}});
  assert.equal((await prisma.operatingCostType.findUniqueOrThrow({where:{id:blankEntry.id}})).rateType,'RBS');
  assert.equal(await prisma.jptTariff.count({where:{operatingCostTypeId:blankEntry.id}}),0);
  await request('/jpt-tariffs/cost-entry/type/'+blankEntry.id,{method:'DELETE',body:{version:blankEntry.version}});
  assert.equal(await prisma.operatingCostType.findUnique({where:{id:blankEntry.id}}),null);
  const pricedEntry=await request('/jpt-tariffs/cost-entry',{method:'POST',status:201,body:{name:'TEST ONLY four-field priced',category:'OPERATING_COST',rateType:null,unitPrice:'14.23'}});
  const masterForDeletion=pricedEntry.operatingCostTypeId;
  await request('/jpt-tariffs/cost-entry/rate/'+pricedEntry.id,{method:'DELETE',body:{version:pricedEntry.version}});
  assert.equal(await prisma.jptTariff.findUnique({where:{id:pricedEntry.id}}),null);
  assert.equal(await prisma.operatingCostType.findUnique({where:{id:masterForDeletion}}),null);
  assert.deepEqual((await durableState()).bills,beforeDeletion.bills);
  assert.deepEqual((await durableState()).row,beforeDeletion.row);
  assert.equal(await prisma.jobCharge.count(),beforeGenericCharges);assert.equal(await prisma.jobPayment.count(),beforeGenericPayments);
  checks.push('four-field entries retain unpriced cargo; permanent type and last-price deletion leave no archive and preserve B/L/bonrate state');
  const entryBody={name:'TEST ONLY one-form cost',category:'OPERATING_COST',rateType:'RB',unit:'RIT',unitPrice:'37.25',effectiveFrom:'2025-01-01',effectiveTo:null,enabled:true,size:null,routeId:null};
  const entry=await request('/jpt-tariffs/operating-entry',{method:'POST',status:201,body:entryBody});
  const entryStored=await prisma.jptTariff.findUniqueOrThrow({where:{id:entry.id}});
  const entryType=await prisma.operatingCostType.findUniqueOrThrow({where:{id:entryStored.operatingCostTypeId}});
  assert.equal(entryType.name,entryBody.name);assert.equal(entryType.defaultUnit,'RIT');
  assert.equal(entryStored.description,entryBody.name);assert.equal(String(entryStored.unitPrice),'37.25');
  assert.match(entryStored.code,/^COST-[A-F0-9]{32}$/);assert.match(entryType.code,/^TYPE-[A-F0-9]{32}$/);
  const reused=await request('/jpt-tariffs/operating-entry',{method:'POST',status:201,body:{...entryBody,name:'test only ONE-FORM cost',rateType:'RK'}});
  assert.equal(reused.operatingCostTypeId,entryType.id,'another scope reuses master rather than duplicating it');
  assert.equal(await prisma.operatingCostType.count({where:{id:entryType.id}}),1);
  const atomicBefore={types:await prisma.operatingCostType.count(),rates:await prisma.jptTariff.count(),logs:await prisma.activityLog.count()};
  await request('/jpt-tariffs/operating-entry',{method:'POST',status:422,body:{...entryBody,name:'TEST ONLY rollback new type',routeId:'missing-route'}});
  assert.deepEqual({types:await prisma.operatingCostType.count(),rates:await prisma.jptTariff.count(),logs:await prisma.activityLog.count()},atomicBefore,'invalid tariff rolls back new master and audit');
  const wageEntry=await request('/jpt-tariffs/operating-entry',{method:'POST',status:201,body:{name:'TEST ONLY one-form wage',category:'DRIVER_BON',rateType:'RK',unit:'RIT',unitPrice:'19.75',effectiveFrom:'2025-01-01',enabled:true,routeOrigin:'TEST single form port',routeDestination:'TEST single form depot',vehicleNumber:'TEST ONE FORM'}});
  const storedWage=await prisma.jptTariff.findUniqueOrThrow({where:{id:wageEntry.id}});
  assert.equal(storedWage.category,'DRIVER_BON');assert.equal(storedWage.operatingCostTypeId,null);assert.match(storedWage.code,/^WAGE-[A-F0-9]{32}$/);
  assert.equal(await prisma.operatingCostType.count(),atomicBefore.types,'wage entry creates no operational master');
  assert.equal(await prisma.jobPayment.count(),0,'catalog input does not create payments');
  const visibleEntries=(await request('/jpt-tariffs')).data;
  assert(visibleEntries.some(row=>row.id===entry.id&&row.description===entryBody.name));
  assert(visibleEntries.some(row=>row.id===wageEntry.id&&row.category==='DRIVER_BON'));
  await request(`/jpt-tariffs/${entry.id}`,{method:'DELETE',body:{version:entry.version}});
  await request(`/jpt-tariffs/${reused.id}`,{method:'DELETE',body:{version:reused.version}});
  await request(`/jpt-tariffs/${wageEntry.id}`,{method:'DELETE',body:{version:wageEntry.version}});
  checks.push('single-form operating master and exact price persist atomically; scope reuses master; invalid price scope rolls back master/audit; wage stays DRIVER_BON with no payment');
  const serviceTariff = await request('/jpt-tariffs', { method: 'POST', status: 201, body: {
    description: 'TEST ONLY customer delivery', category: 'OTHER',
    cargoType: 'Colly', routeOrigin: 'Test Warehouse', routeDestination: 'Boven',
    unit: 'RIT', unitPrice: '100.25', currency: 'IDR', enabled: true,
    confirmationRequired: false, vatIncluded: false,
  } });
  const storedService = await prisma.jptTariff.findUniqueOrThrow({ where: { id: serviceTariff.id } });
  assert.match(serviceTariff.code, /^LAY-[A-F0-9]{32}$/);
  assert.equal(storedService.code, serviceTariff.code, 'automatic code is persisted, not only returned');
  const listedService = (await request('/jpt-tariffs')).data.find(row => row.id === serviceTariff.id);
  assert.equal(listedService.code, serviceTariff.code);
  assert.equal(storedService.cargoType, 'Colly');
  assert.equal(storedService.routeDestination, 'Boven');
  const revisedService = await request(`/jpt-tariffs/${serviceTariff.id}`, { method: 'PUT', body: { version: serviceTariff.version, description: 'TEST ONLY corrected description' } });
  assert.equal(revisedService.cargoType, 'Colly', 'unrelated tariff edits preserve cargo type');
  assert.equal(revisedService.code, serviceTariff.code, 'renaming service preserves generated identifier');
  await request(`/jpt-tariffs/${serviceTariff.id}`, { method: 'DELETE', body: { version: serviceTariff.version }, status: 409 });
  await request(`/jpt-tariffs/${serviceTariff.id}`, { method: 'DELETE', body: { version: revisedService.version } });
  const retiredService = await prisma.jptTariff.findUniqueOrThrow({ where: { id: serviceTariff.id } });
  assert.equal(retiredService.enabled, false);
  assert.equal(retiredService.cargoType, 'Colly', 'safe removal retains historical identity and scope');
  checks.push('automatic service code, cargo type and destination persist across HTTP/DB save/reload; rename and versioned delete preserve historical identifier');
  const countApprovals = await prisma.directorApproval.count();
  const costType = await request('/operating-cost-types', { method: 'POST', status: 201, body: { code: 'TEST_OPERATING', name: 'TEST ONLY operational cost', defaultUnit: 'RIT', isActive: true } });
  const rateRows = [];
  for (const rateType of ['RB', 'RK', 'RBS']) {
    rateRows.push(await request('/jpt-tariffs', { method: 'POST', status: 201, body: {
      code: 'TEST_OPS_' + rateType, description: 'TEST ONLY ' + rateType,
      category: 'OPERATING_COST', operatingCostTypeId: costType.id, rateType,
      unit: 'RIT', unitPrice: '12345.67', currency: 'IDR', size: '20',
      enabled: true, confirmationRequired: false, vatIncluded: false,
      effectiveFrom: '2025-01-01', effectiveTo: null,
    } }));
  }
  await prisma.driver.update({ where: { id: driver.id }, data: { employmentType: null } });
  await prisma.vehicle.update({ where: { id: vehicle.id }, data: { ownershipType: null } });
  const pricedWorkIds = [];
  const scoped = suffix => `/bl-register/${billIds[0]}/driver-operations${suffix}`;
  const billVersion = async () => (await request(`/bl-register/${billIds[0]}`)).version;
  for (const rateType of ['RB', 'RK', 'RBS']) {
    const input = { ...structuredClone(work), rateType, containerNumber: containers[1].number };
    input.deliveries = input.deliveries.filter(d => d.billId === billIds[0]).map(d => ({ ...d, containerNumber: containers[1].number, evidenceFileIds: [] }));
    const savedCostWork = await request(scoped('/works'), { method: 'POST', status: 201, body: { version: await version(), work: input } });
    assert.equal(savedCostWork.driverId, driver.id);
    assert.equal(savedCostWork.vehicleId, vehicle.id);
    const storedIdentity = (await parent()).data.driverOperations.works.find(w => w.id === savedCostWork.id);
    assert.equal(storedIdentity.driverEmploymentType, null);
    assert.equal(storedIdentity.vehicleOwnershipType, null);
    pricedWorkIds.push(savedCostWork.id);
    const charges = await prisma.jobCharge.findMany();
    const sourceCharges = charges.filter(c => JSON.stringify(c.tariffSnapshot).includes(savedCostWork.id));
    assert.equal(sourceCharges.length, 1, 'one durable automatic cost per source work');
    assert.equal(String(sourceCharges[0].actualAmount), '12345.67');
    assert.equal(sourceCharges[0].tariffSnapshot.approvalPolicy, 'NONE');
    assert.equal(await prisma.directorApproval.count(), countApprovals);
    const published = await request(scoped(`/works/${savedCostWork.id}/dispatch`), { method: 'POST', status: 201, body: { version: await version(), documentType: 'BONRATE' } });
    const beforeRetry = await durableState();
    assert.deepEqual(await request(scoped(`/works/${savedCostWork.id}/dispatch`), { method: 'POST', status: [200, 201], body: { version: await version(), documentType: 'BONRATE' } }), published);
    assert.deepEqual(await durableState(), beforeRetry, 'reprinting does not duplicate automatic costs');
  }
  checks.push('unclassified active master identities save and print; automatic RB/RK/RBS costs persist once with no approvals');
  const chargesBeforeManual = await prisma.jobCharge.count();
  await request(`/bl-register/${billIds[1]}/operational-costs`, { method: 'POST', status: 201, body: {
    version: (await request(`/bl-register/${billIds[1]}`)).version,
    operatingCostTypeId: costType.id, description: 'TEST ONLY manual unloading',
    quantity: '2', unit: 'RIT', unitPrice: '100.25', costSource: 'INTERNAL', costCategory: 'LOADING_UNLOADING',
  } });
  assert.equal(await prisma.jobCharge.count(), chargesBeforeManual + 1);
  assert.equal(await prisma.directorApproval.count(), countApprovals);
  assert.equal(await prisma.jobPayment.count(), 0);
  const workspaceA = await request(`/bl-register/${billIds[0]}/workspace`);
  const workspaceB = await request(`/bl-register/${billIds[1]}/workspace`);
  for (const id of pricedWorkIds) assert(workspaceA.costs.some(c => c.workId === id && c.source === 'BONRATE'));
  assert(!workspaceB.costs.some(c => pricedWorkIds.includes(c.workId)), 'no sibling cost leakage');
  assert(workspaceB.costs.some(c => c.source === 'MANUAL' && c.description === 'TEST ONLY manual unloading'));
  const shipCosts = await request(`/journeys/${journeyId}/costs`);
  const Decimal = require('@prisma/client').Prisma.Decimal;
  const consolidated = shipCosts.byBill.reduce((n, row) => n.plus(row.totalCost), new Decimal(0));
  assert.equal(consolidated.toFixed(2), new Decimal(shipCosts.totalCost).toFixed(2));
  assert.equal(shipCosts.byBill.length, 2);
  const stateBeforeForbidden = await durableState();
  await request(`/journeys/${journeyId}/operational-costs`, { method: 'POST', status: [403, 409, 422], body: { version: await version(), billId: billIds[0], description: 'FORBIDDEN ship entry', quantity: '1', unitPrice: '1', costSource: 'INTERNAL', costCategory: 'OTHER' } });
  assert.deepEqual(await durableState(), stateBeforeForbidden);
  const firstSync = await request(`/bl-register/${billIds[0]}/operational-costs/sync`, { method: 'POST', body: { version: await billVersion() } });
  assert(firstSync);
  const chargesAfterSync = await prisma.jobCharge.findMany({ orderBy: { id: 'asc' } });
  const updatedRbMaster = await request(`/jpt-tariffs/${rateRows[0].id}`, { method: 'PUT', body: { version: rateRows[0].version, unitPrice: '54321.98' } });
  await request(`/bl-register/${billIds[0]}/operational-costs/sync`, { method: 'POST', body: { version: await billVersion() } });
  assert.deepEqual(await prisma.jobCharge.findMany({ orderBy: { id: 'asc' } }), chargesAfterSync, 'sync preserves original priced snapshots');
  const resolvedWorkspace = await request(`/bl-register/${billIds[0]}/workspace`);
  assert(resolvedWorkspace.costs.some(c => c.rateType === 'TONASE' && c.pricingStatus !== 'PRICED' && c.totalAmount == null), 'missing tonnage basis remains explicit, never zero');
  assert(resolvedWorkspace.costs.some(c => c.workId === workId && c.pricingStatus !== 'PRICED' && c.totalAmount == null), 'multi-B/L work cannot be charged fully to primary B/L');
  assert.equal(await prisma.directorApproval.count(), countApprovals);
  assert.equal(await prisma.jobPayment.count(), 0);
  checks.push('B/L manual costs immediate, no approval/payment; vessel equals exact B/L consolidation and rejects cost entry; sync idempotent');
  const editableInput = { ...structuredClone(work), rateType: 'RB', driverId: null, vehicleId: null, driverName: 'TEST edit cost driver', vehicleNumber: 'TEST EDIT' };
  editableInput.deliveries = editableInput.deliveries.filter(d => d.billId === billIds[0]).map(d => ({ ...d, evidenceFileIds: [] }));
  const editable = await request(scoped('/works'), { method: 'POST', status: 201, body: { version: await version(), work: editableInput } });
  const currentSourceCosts = async () => (await prisma.jobCharge.findMany()).filter(c => c.tariffSnapshot?.workId === editable.id && c.status !== 'REJECTED');
  assert.equal((await currentSourceCosts()).length, 1);
  assert.equal(String((await currentSourceCosts())[0].actualAmount), '54321.98');
  await request(`/jpt-tariffs/${rateRows[0].id}`, { method: 'PUT', body: { version: updatedRbMaster.version, unitPrice: '76543.21' } });
  const beforeCorrection = await currentSourceCosts();
  editableInput.deliveries[0].recipient = 'TEST corrected recipient spelling';
  await request(scoped(`/works/${editable.id}`), { method: 'PUT', body: { version: await version(), work: editableInput } });
  assert.deepEqual(await currentSourceCosts(), beforeCorrection, 'administrative correction preserves priced snapshot despite newer master rate');
  await request(scoped(`/works/${editable.id}`), { method: 'PUT', body: { version: await version(), work: { ...editableInput, rateType: 'RK' } } });
  assert.equal((await currentSourceCosts()).length, 1);
  assert.equal(String((await currentSourceCosts())[0].actualAmount), '12345.67');
  const costHistory = (await prisma.jobCharge.findMany()).filter(c => c.tariffSnapshot?.workId === editable.id);
  assert.equal(costHistory.length, 2, 'replaced source cost preserves old snapshot history');
  await request(scoped(`/works/${editable.id}/status`), { method: 'POST', body: { version: await version(), status: 'CANCELLED', reason: 'TEST ONLY cancellation reconciliation' } });
  assert.equal((await currentSourceCosts()).length, 0, 'cancelled work leaves no active automatic cost');
  assert(!(await request(`/bl-register/${billIds[0]}/workspace`)).costs.some(c => c.workId === editable.id));
  assert.equal(await prisma.directorApproval.count(), countApprovals);
  assert.equal(await prisma.jobPayment.count(), 0);
  checks.push('pre-print edits replace cost with retained historical snapshot; cancellation removes active cost without approval/payment');
  const scopedRecapPath = `/journeys/${journeyId}/bill-recap`;
  const scopedRecap = await request(scopedRecapPath + `?billId=${billIds[0]}`);
  assert.equal(scopedRecap.bills.length, 1);
  assert.equal(scopedRecap.bills[0].id, billIds[0]);
  assert(!JSON.stringify(scopedRecap).includes('TEST ONLY manual unloading'), 'scoped recap excludes sibling manual transaction');
  const scopedPdf = await request(scopedRecapPath + `.pdf?billId=${billIds[0]}`, { binary: true });
  const parsedRecapPdf = await parsePdf(scopedPdf);
  assert(parsedRecapPdf.includes('TEST-BL-0'));
  assert(!parsedRecapPdf.includes('TEST ONLY manual unloading'));
  const workbookResponse = await fetch(base + scopedRecapPath + `.xlsx?billId=${billIds[0]}`, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  assert.equal(workbookResponse.status, 200);
  assert.match(workbookResponse.headers.get('content-type'), /spreadsheetml/);
  const recapBook = new (require('exceljs').Workbook)();
  await recapBook.xlsx.load(Buffer.from(await workbookResponse.arrayBuffer()));
  const workbookText = JSON.stringify(recapBook.worksheets.flatMap(sheet => sheet.getSheetValues()));
  assert(workbookText.includes('TEST-BL-0'));
  assert(!workbookText.includes('TEST ONLY manual unloading'));
  checks.push('real scoped recap JSON, parsed PDF and workbook exclude sibling B/L costs');
  const historicEntry=await request('/jpt-tariffs/cost-entry',{method:'POST',status:201,body:{name:'TEST ONLY retained historical expense',category:'OPERATING_COST',rateType:null,unitPrice:'19.73'}});
  const historicMaster=await prisma.operatingCostType.findUniqueOrThrow({where:{id:historicEntry.operatingCostTypeId}});
  await request(`/bl-register/${billIds[0]}/operational-costs`,{method:'POST',status:201,body:{version:await billVersion(),operatingCostTypeId:historicMaster.id,description:'TEST ONLY historical master deleted',quantity:'1',unit:'FIXED',unitPrice:'19.73',costSource:'INTERNAL',costCategory:'OTHER'}});
  const historicalCharge=await prisma.jobCharge.findFirstOrThrow({where:{description:'TEST ONLY historical master deleted'}});
  await request('/jpt-tariffs/cost-entry/rate/'+historicEntry.id,{method:'DELETE',body:{version:historicEntry.version}});
  assert.equal(await prisma.jptTariff.findUnique({where:{id:historicEntry.id}}),null);
  assert.equal(await prisma.operatingCostType.findUnique({where:{id:historicMaster.id}}),null);
  assert.deepEqual(await prisma.jobCharge.findUniqueOrThrow({where:{id:historicalCharge.id}}),historicalCharge,'hard master deletion must leave historical charge bytes and price unchanged');
  assert.equal(historicalCharge.tariffSnapshot.operatingCostType.name,historicMaster.name);
  checks.push('permanent catalog deletion keeps saved B/L expense name price and immutable snapshot intact');
  if (process.env.SCMU_OPERATIONAL_BROWSER === '1') {
    const {operationalCostBrowserIntegration} = await import('./operational-cost-browser-integration.mjs');
    const browserApprovals = await prisma.directorApproval.count();
    const browserPayments = await prisma.jobPayment.count();
    const invoiceBytes=await receiptPdf('cost invoice upload');
    checks.push(...await operationalCostBrowserIntegration({base,token,user,billId:billIds[0],journeyId,invoiceBase64:invoiceBytes.toString('base64'),output:path.join(scratchBase,'operational-cost-live-browser')}));
    for(const width of [1440,390]) {
      const persisted=(await prisma.shippingJourney.findUniqueOrThrow({where:{id:journeyId}})).data.driverOperations.works.find(w=>w.driverName==='TEST destination driver '+width);
      assert(persisted,'destination browser saved bonrate persists independently');
      assert.deepEqual(persisted.deliveries.map(d=>d.destination),['TEST browser route '+width+' RB','TEST tujuan manual '+width]);
      assert(persisted.deliveries.every(d=>d.routeId===null&&d.routeSnapshot===null&&!Object.hasOwn(d,'unitPrice')));
      assert.equal(await prisma.jptTariff.count({where:{routeDestination:'TEST tujuan manual '+width}}),0);
      const name='TEST browser single-form '+width;
      assert.equal(await prisma.jptTariff.count({where:{description:name}}),0,'browser hard delete removes price rather than disabling');
      assert.equal(await prisma.operatingCostType.count({where:{name}}),0,'last tariff deletion removes orphan master');
      assert.equal(await prisma.operatingCostType.count({where:{name:'TEST browser unpriced '+width}}),0,'unpriced master hard delete leaves no archive row');
      for(const cargo of ['RB','RBS','RK','TONASE']){
        const destination='TEST browser route '+width+' '+cargo;
        const route=await prisma.jptTariff.findFirstOrThrow({where:{description:destination}});
        assert.equal(route.routeDestination,destination);assert.equal(route.cargoType,cargo);
        assert.equal(String(route.unitPrice),'57.23');assert.equal(route.notes,'TEST ONLY route note');
        assert.equal(route.unit,cargo==='TONASE'?'TON':'RIT');assert.equal(route.rateType,null);assert.equal(route.category,'OTHER');
        assert.match(route.code,/^LAY-[A-F0-9]{32}$/);
      }
    }
    for (const width of [1440,390]) {
      const written = await prisma.jobCharge.findMany({where:{description:'TEST browser manual '+width}});
      assert.equal(written.length,1,'real browser writes exactly one persisted B/L cost');
      assert.equal(written[0].tariffSnapshot.billId,billIds[0]);
      assert.equal(String(written[0].actualAmount),'34.5');
      assert.equal(written[0].tariffSnapshot.approvalPolicy,'NONE');
      const attached=await prisma.jobCharge.findMany({where:{description:'TEST browser invoice cost '+width}});
      assert.equal(attached.length,1,'upload flow records exactly one cost');
      assert.equal(attached[0].tariffSnapshot.billId,billIds[0]);
      assert.equal(String(attached[0].actualAmount),'13.27');
      const file=await prisma.seaBillFile.findUniqueOrThrow({where:{id:attached[0].tariffSnapshot.evidenceFileId}});
      assert.equal(file.billId,billIds[0]);assert.equal(file.category,'INVOICE');
      assert.equal(file.originalName,'test-only-cost-invoice-'+width+'.pdf');
      const filename=path.join(backend,'uploads/job-documents',file.filename);uploads.add(filename);
      assert.deepEqual(await readFile(filename),invoiceBytes,'database-linked invoice retains exact uploaded bytes');
    }
    assert.equal(await prisma.directorApproval.count(),browserApprovals);
    assert.equal(await prisma.jobPayment.count(),browserPayments);
    checks.push('desktop/mobile real HTTP browser writes independently verified in isolated PostgreSQL without approval/payment');
  }
  // Permanent work deletion is exercised only inside this disposable schema.
  const deleteInput={...structuredClone(editableInput),driverName:'TEST DELETE work',vehicleNumber:'TEST DELETE',rateType:'RB'};
  const doomed=await request(scoped('/works'),{method:'POST',status:201,body:{version:await version(),work:deleteInput}});
  const printed=await request(scoped(`/works/${doomed.id}/dispatch`),{method:'POST',status:201,body:{version:await version(),documentType:'BONRATE'}});
  const retainedPdfPath=scoped(`/works/${doomed.id}/dispatches/${printed.id}/pdf`);
  const pdfBeforeDelete=await request(retainedPdfPath,{binary:true});
  const sourceChargesBefore=(await prisma.jobCharge.findMany()).filter(c=>c.tariffSnapshot?.workId===doomed.id);
  assert(sourceChargesBefore.length>0,'delete fixture has a real automatic cost');
  const beforeDelete=await durableState(),filesBeforeDelete=await prisma.seaBillFile.findMany({orderBy:{id:'asc'}});
  const siblingBeforeDelete=(await request(`/bl-register/${billIds[1]}/workspace`)).costs;
  const remainingWorks=beforeDelete.row.data.driverOperations.works.filter(w=>w.id!==doomed.id);
  await request(scoped(`/works/${doomed.id}`),{method:'DELETE',status:409,body:{version:beforeDelete.row.version-1}});
  assert.deepEqual(await durableState(),beforeDelete,'stale delete changes nothing');
  await request(`/bl-register/${billIds[1]}/driver-operations/works/${doomed.id}`,{method:'DELETE',status:404,body:{version:await version()}});
  assert.deepEqual(await durableState(),beforeDelete,'foreign B/L delete changes nothing');
  await request(scoped(`/works/${doomed.id}`),{method:'DELETE',body:{version:await version()}});
  const afterDelete=await parent();
  assert.deepEqual(afterDelete.data.driverOperations.works,remainingWorks,'only selected work removed, not marked cancelled');
  assert.equal(afterDelete.version,beforeDelete.row.version+1);
  assert(!(await request(scoped(''))).works.some(w=>w.id===doomed.id),'independent API list confirms absence');
  assert(!(await request(`/bl-register/${billIds[0]}/workspace`)).costs.some(c=>c.workId===doomed.id),'deleted work leaves no active recap cost');
  assert.equal((await prisma.jobCharge.findMany()).filter(c=>c.tariffSnapshot?.workId===doomed.id).length,0,'unlocked source charges actually removed');
  assert.deepEqual((await request(`/bl-register/${billIds[1]}/workspace`)).costs,siblingBeforeDelete,'sibling costs unchanged');
  assert.deepEqual(await prisma.seaBillFile.findMany({orderBy:{id:'asc'}}),filesBeforeDelete,'original B/L files retained');
  assert.deepEqual(await request(retainedPdfPath,{binary:true}),pdfBeforeDelete,'issued PDF remains byte-identical after source deletion');
  assert.deepEqual((await request(scoped(`/works/${doomed.id}/dispatches`))).data,[printed],'saved dispatch readback remains available');
  await request(scoped(`/works/${doomed.id}/dispatch`),{method:'POST',status:404,body:{version:await version(),documentType:'BONRATE'}});
  assert.equal(await prisma.jobPayment.count(),beforeDelete.payments);
  assert.equal(await prisma.directorApproval.count(),countApprovals);
  checks.push('permanent B/L work DELETE independently persisted: versioned own-only absence, automatic costs removed, sibling/files/payment unchanged, immutable issued PDF retained and reissue rejected');
  // Reproduce historical shared-job ownership using only this disposable schema.
  const primaryBill = await prisma.seaBill.findUniqueOrThrow({ where: { id: billIds[0] } });
  const siblingBill = await prisma.seaBill.findUniqueOrThrow({ where: { id: billIds[1] } });
  await prisma.jobCharge.updateMany({ where: { jobId: siblingBill.jobId }, data: { jobId: primaryBill.jobId } });
  await prisma.seaBill.update({ where: { id: siblingBill.id }, data: { jobId: primaryBill.jobId } });
  const sameJobRecap = await request(scopedRecapPath + `?billId=${billIds[0]}`);
  assert(!JSON.stringify(sameJobRecap).includes('TEST ONLY manual unloading'), 'shared job cannot leak sibling-owned charge into scoped recap');
  checks.push('same-job B/L cost ownership remains isolated in real HTTP recap');
} catch (error) {
  failure = error;
} finally {
  const cleanupErrors = [];
  if (server) {
    try { server.closeAllConnections(); await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } catch (error) { cleanupErrors.push(error.message); }
  }
  if (prisma) {
    try {
      // Schema-isolated readback of exact owned upload rows also covers response errors.
      if (journeyId) for (const file of await prisma.journeyFile.findMany({ where: { journeyId }, select: { filename: true } })) uploads.add(path.join(backend, 'uploads/job-documents', file.filename));
      for (const file of await prisma.seaBillFile.findMany({ where: { billId: { in: billIds } }, select: { filename: true } })) uploads.add(path.join(backend, 'uploads/job-documents', file.filename));
    } catch (error) { cleanupErrors.push('Could not enumerate owned upload rows: ' + error.message); }
    try { await prisma.$disconnect(); } catch (error) { cleanupErrors.push(error.message); }
  }
  for (const filename of uploads) {
    try {
      assert.equal(path.dirname(filename), path.join(backend, 'uploads/job-documents'));
      assert.match(path.basename(filename), /^[a-f0-9-]{36}\.pdf$/i);
      await unlink(filename).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await assert.rejects(stat(filename), { code: 'ENOENT' });
    } catch (error) { cleanupErrors.push('Owned upload cleanup failed: ' + error.message); }
  }
  if (schemaCreated) {
    try {
      sql(`DROP SCHEMA "${schema}" CASCADE`);
      assert.equal(sql(`SELECT count(*) FROM pg_catalog.pg_namespace WHERE nspname = '${schema}'`), '0');
      cleanupVerified = true;
    } catch (error) { cleanupErrors.push(error.message); }
  }
  token = undefined;
  delete process.env.JWT_SECRET;
  delete process.env.DATABASE_URL;
  process.chdir(originalCwd);
  if (scratch) {
    try { await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }); await assert.rejects(stat(scratch), { code: 'ENOENT' }); } catch (error) { cleanupErrors.push('Scratch cleanup failed: ' + error.message); }
  }
  if (cleanupErrors.length) failure = new AggregateError([...(failure ? [failure] : []), ...cleanupErrors.map(message => new Error(message))], 'Integration failed and/or cleanup incomplete');
  const errors = failure instanceof AggregateError ? failure.errors.map(error => error.message) : failure ? [failure.message] : [];
  console.log(JSON.stringify({ result: failure ? 'RED' : 'GREEN', artifact: 'scripts/test-bonrate-post-delivery.mjs', checks, schema, schemaCreated, cleanupVerified, ownedUploadsRemoved: uploads.size, scratchRemoved: Boolean(scratch) && !cleanupErrors.some(message => message.includes('Scratch')), errors }, null, 2));
  if (failure) process.exitCode = 1;
}
