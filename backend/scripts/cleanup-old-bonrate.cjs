'use strict';
// Import-safe: no application, Prisma, dotenv, network or filesystem access here.
const BILL = 'MKS2604416500019';
const CONFIRM = `DELETE_OLD_BONRATE:${BILL}`;
function check(condition, message) { if (!condition) throw new Error(message); }
function parseArgs(argv) {
  const result = {execute: false, database: false, workIds: []};
  const values = {'--bill': 'bill', '--snapshot': 'snapshot', '--work-id': 'workIds', '--confirm': 'confirm', '--plan-hash': 'planHash', '--actor-id': 'actorId'};
  const flags = {'--execute': 'execute', '--database': 'database', '--allow-database-access': 'allowDatabaseAccess'};
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    check(values[arg] || flags[arg], `Unknown argument: ${arg}`);
    check(arg === '--work-id' || !seen.has(arg), `Duplicate argument: ${arg}`); seen.add(arg);
    if (flags[arg]) result[flags[arg]] = true;
    else {
      const value = argv[++i];
      check(typeof value === 'string' && value.length > 0 && value === value.trim() && !value.startsWith('--'), `Missing or invalid value: ${arg}`);
      if (arg === '--work-id') result.workIds.push(value); else result[values[arg]] = value;
    }
  }
  check(result.bill === BILL, `Only exact B/L ${BILL} is permitted`);
  check(result.workIds.length > 0 && new Set(result.workIds).size === result.workIds.length, 'Supply unique explicit --work-id values; no all-work mode');
  check(Boolean(result.snapshot) !== result.database, 'Choose --snapshot FILE or --database');
  check(!result.database || result.allowDatabaseAccess, 'Database access requires --allow-database-access and separate operator authorization');
  check(!result.allowDatabaseAccess || result.database, '--allow-database-access requires --database');
  if (result.execute) {
    check(result.database && result.confirm === CONFIRM && /^[a-f0-9]{64}$/.test(result.planHash || '') && result.actorId, 'Execute requires database mode, exact confirmation, reviewed --plan-hash and --actor-id');
  } else check(!result.confirm && !result.actorId && !result.planHash, 'Execute-only arguments supplied for a dry run');
  return result;
}
function canonical(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (typeof value.toJSON === 'function') return canonical(value.toJSON());
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
function digest(value) { return require('node:crypto').createHash('sha256').update(canonical(value)).digest('hex'); }
function linkedCharge(c, w) {
  const s = c.tariffSnapshot || {};
  return c.tariffKey === 'OPS_WORK:' + w.id || c.id === w.operationalCost?.chargeId || c.id === w.revenue?.chargeId || s.workId === w.id || s.driverPayrollSnapshot?.workIds?.includes(w.id);
}
function createPlan(snapshot, workIds, {database = false} = {}) {
  const {bill, parent, assessment, charges} = snapshot;
  check(bill?.billNumber === BILL && bill.id && bill.jobId && bill.journeyId === parent?.id, 'Snapshot is not the exact scoped B/L');
  check(Array.isArray(workIds) && workIds.length && workIds.every(id => typeof id === 'string' && id && id === id.trim()) && new Set(workIds).size === workIds.length, 'Explicit unique work IDs required');
  const ids = [...workIds].sort(), blockers = [], preserved = [], chargeIds = [];
  const ops = parent.data?.driverOperations, works = ops?.works;
  const block = message => blockers.push(message);
  if (!database) block('OFFLINE_SERVICE_GUARDS_UNVERIFIED');
  if (!Number.isSafeInteger(parent.version) || parent.version < 1 || !Number.isSafeInteger(bill.version) || bill.version < 1) block('INVALID_VERSION');
  if (!Array.isArray(works) || !Array.isArray(charges) || !Array.isArray(parent.bills) || parent.bills.filter(b => b.id === bill.id).length !== 1) block('INCOMPLETE_SOURCE');
  if (!assessment || assessment.version !== parent.version || assessment.billVersion !== bill.version || !Array.isArray(assessment.works)) block('INCOMPLETE_SERVICE_ASSESSMENT');
  if (parent.archivedAt || parent.deletedAt || bill.archivedAt || bill.registerData?.archivedAt || bill.registerData?.trash?.deletedAt || assessment?.readOnly !== false) block('READ_ONLY_SOURCE');
  for (const id of ids) {
    const matching = (works || []).filter(w => w.id === id), w = matching[0];
    if (matching.length !== 1) { block(`WORK_MISSING_OR_DUPLICATE:${id}`); continue; }
    const projected = assessment?.works?.filter(row => row.id === id) || [];
    if (projected.length !== 1 || projected[0].deleteBlockedReason !== null) block(`SERVICE_GUARD:${id}`);
    if (w.billId !== bill.id || (w.billIds || []).some(b => b !== bill.id) || (w.deliveries || []).some(d => d.billId !== bill.id)) block(`CROSS_BILL_OR_AMBIGUOUS:${id}`);
    if (w.economicRole || w.economicPurpose || w.revenue || w.revenueSnapshot) block(`NOT_LEGACY_WORK:${id}`);
    if (w.payrollId) block(`PAYROLL_LINK:${id}`);
    const dispatches = w.dispatches || [];
    if (w.bonrateIssued && !dispatches.some(d => d.documentType === 'BONRATE')) block(`MISSING_PUBLISHED_PDF:${id}`);
    for (const d of dispatches) {
      if (!d.id || d.workId !== id || d.journeyId !== parent.id || d.billId !== bill.id || (d.billIds || []).some(b => b !== bill.id) || (d.deliveries || []).some(child => child.billId !== bill.id)) block(`UNSAFE_DISPATCH:${id}`);
      if (typeof d.pdfBase64 !== 'string' || !d.pdfBase64 || require('node:crypto').createHash('sha256').update(Buffer.from(d.pdfBase64 || '', 'base64')).digest('hex') !== d.pdfSha256) block(`INVALID_PUBLISHED_PDF:${id}`);
      preserved.push(d.id);
    }
    const linked = (charges || []).filter(c => linkedCharge(c, w));
    if (w.operationalCost?.chargeId && !linked.some(c => c.id === w.operationalCost.chargeId)) block(`MISSING_CHARGE:${id}`);
    for (const c of linked) {
      const s = c.tariffSnapshot;
      if (!c.id || c.kind !== 'COST' || c.jobId !== bill.jobId || s?.type !== 'OPERATIONAL_COST' || s.source !== 'BONRATE' || s.billId !== bill.id || s.journeyId !== parent.id || s.workId !== id || s.driverPayrollSnapshot || s.driverBonId || !Array.isArray(c.payments) || c.payments.length || c.invoiceItem) block(`UNSAFE_CHARGE:${c.id || id}`);
      chargeIds.push(c.id);
    }
  }
  const scope = {billNumber: BILL, billId: bill.id, journeyId: parent.id, billVersion: bill.version, journeyVersion: parent.version, workIds: ids, deleteChargeIds: [...new Set(chargeIds)].sort(), preserveDispatchIds: [...new Set(preserved)].sort()};
  return {...scope, executable: blockers.length === 0, blockers, planHash: digest({scope, bill, parent, charges, assessment})};
}
async function loadSnapshot(tx, scoped, billId, previous = null) {
  const {bill, parent} = await scoped.context(tx, billId);
  const works = [...(parent.data?.driverOperations?.works || []), ...(previous?.parent.data?.driverOperations?.works || [])];
  const OR = [...(previous?.charges || []).map(c => ({id: c.id})), ...works.flatMap(w => [{tariffKey: 'OPS_WORK:' + w.id}, ...(w.operationalCost?.chargeId ? [{id: w.operationalCost.chargeId}] : []), ...(w.revenue?.chargeId ? [{id: w.revenue.chargeId}] : []), {tariffSnapshot: {path: ['workId'], equals: w.id}}, {tariffSnapshot: {path: ['driverPayrollSnapshot', 'workIds'], array_contains: [w.id]}}])];
  const charges = OR.length ? await tx.jobCharge.findMany({where: {OR}, include: {payments: true, invoiceItem: true}, orderBy: {id: 'asc'}}) : [];
  return {bill, parent, charges, assessment: await scoped.list(tx, billId)};
}
function validateJourneyData(before, after, workId) {
  const oldOps = before.driverOperations, newOps = after?.driverOperations;
  check(oldOps && newOps, 'Missing driver operations');
  const work = oldOps.works.find(w => w.id === workId);
  check(canonical(newOps.works) === canonical(oldOps.works.filter(w => w.id !== workId)), 'Unexpected work changes');
  check(canonical(newOps.archivedDispatches || []) === canonical([...(oldOps.archivedDispatches || []), ...(work.dispatches || [])]), 'Published PDFs must be preserved exactly');
  const omit = obj => Object.fromEntries(Object.entries(obj).filter(([k]) => !['works', 'archivedDispatches'].includes(k)));
  const oldRest = {budgets: [], recaps: [], quotaRequests: [], ...omit(oldOps)};
  const newRest = {budgets: [], recaps: [], quotaRequests: [], ...omit(newOps)};
  check(canonical(oldRest) === canonical(newRest), 'Unrelated operational metadata changed');
  check(canonical({...before, driverOperations: null}) === canonical({...after, driverOperations: null}), 'Unrelated journey data changed');
}
function guardedTransaction(tx, snapshot, workId, chargeIds) {
  const {bill, parent} = snapshot;
  const reads = new Set(['findUnique', 'findFirst', 'findMany', 'count']);
  const models = new Set(['seaBill', 'shippingJourney', 'jobOrder', 'jobCharge', 'directorApproval', 'seaBillFile', 'seaBillCargo', 'activityLog']);
  return new Proxy({}, {get(_target, model) {
    check(models.has(model), `Forbidden cleanup model: ${String(model)}`);
    return new Proxy({}, {get(_m, method) {
      check(reads.has(method) || method === 'update' || method === 'delete' || method === 'create', `Forbidden cleanup method: ${String(method)}`);
      return async args => {
        if (!reads.has(method)) {
          if (model === 'jobCharge' && method === 'delete') check(Object.keys(args).join() === 'where' && Object.keys(args.where).join() === 'id' && chargeIds.includes(args.where.id), 'Forbidden charge deletion');
          else if (model === 'seaBill' && method === 'update') check(canonical(args) === canonical({where: {id: bill.id}, data: {version: {increment: 1}}}), 'Only selected B/L version increment is allowed');
          else if (model === 'shippingJourney' && method === 'update') {
            check(canonical(args.where) === canonical({id: parent.id}) && Object.keys(args).sort().join() === 'data,where' && Object.keys(args.data).sort().join() === 'data,version' && canonical(args.data.version) === canonical({increment: 1}), 'Forbidden journey update');
            validateJourneyData(parent.data, args.data.data, workId);
          } else if (model === 'activityLog' && method === 'create') check(args.data.action === 'DRIVER_WORK_DELETED' && args.data.entity === 'ShippingJourney' && args.data.entityId === parent.id && args.data.metadata?.seaBillId === bill.id && args.data.metadata?.workId === workId, 'Forbidden audit write');
          else check(false, `Forbidden cleanup write: ${model}.${method}`);
        }
        return tx[model][method](args);
      };
    }});
  }});
}
async function runDatabase(args, runtime) {
  check(args.bill === BILL && args.database && args.allowDatabaseAccess, 'Database mode not explicitly authorized');
  check(!args.execute || args.confirm === CONFIRM && args.actorId && /^[a-f0-9]{64}$/.test(args.planHash || ''), 'Invalid execute confirmation');
  const {prisma, scoped, STAFF} = runtime;
  return prisma.$transaction(async tx => {
    if (!args.execute) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const found = await tx.seaBill.findMany({where: {billNumber: BILL}, select: {id: true, journeyId: true, jobId: true}});
    check(found.length === 1 && found[0].journeyId && found[0].jobId, 'Exact B/L missing, duplicated or unlinked');
    const target = found[0];
    if (args.execute) {
      check((await tx.$queryRaw`SELECT id FROM shipping_journeys WHERE id = ${target.journeyId} FOR UPDATE`).length === 1, 'Journey lock failed');
      check((await tx.$queryRaw`SELECT id FROM sea_bills WHERE id = ${target.id} FOR UPDATE`).length === 1, 'B/L lock failed');
      check((await tx.$queryRaw`SELECT id FROM job_orders WHERE id = ${target.jobId} FOR UPDATE`).length === 1, 'Job lock failed');
    }
    let snapshot = await loadSnapshot(tx, scoped, target.id);
    const plan = createPlan(snapshot, args.workIds, {database: true});
    if (!args.execute) return {mode: 'dry-run', plan};
    check(plan.planHash === args.planHash, 'Reviewed plan changed; rerun dry-run and review');
    check(plan.executable, 'Cleanup blocked: ' + plan.blockers.join(', '));
    const actor = await tx.user.findUnique({where: {id: args.actorId}, select: {id: true, role: true, isActive: true}});
    check(actor?.isActive && STAFF.includes(actor.role), 'Active internal staff actor required');
    for (const id of plan.deleteChargeIds) check((await tx.$queryRaw`SELECT id FROM job_charges WHERE id = ${id} FOR UPDATE`).length === 1, 'Charge lock failed');
    const results = [];
    for (const workId of plan.workIds) {
      const before = JSON.parse(JSON.stringify(snapshot)), current = createPlan(snapshot, [workId], {database: true});
      check(current.executable, 'Service guard changed before deletion');
      const result = await scoped.deleteWork(guardedTransaction(tx, before, workId, current.deleteChargeIds), actor, target.id, workId, {version: before.parent.version});
      check(result?.deleted === true && result.id === workId && result.version === before.parent.version + 1, 'Unexpected deletion service result');
      snapshot = await loadSnapshot(tx, scoped, target.id, before);
      validateJourneyData(before.parent.data, snapshot.parent.data, workId);
      // blRegister.get embeds mutable parent state; validate it separately above/below.
      const immutableBill = ({journey, ...bill}) => ({...bill, version: null, updatedAt: null});
      check(canonical(immutableBill(before.bill)) === canonical(immutableBill(snapshot.bill)), 'B/L, containers or documents changed');
      check(snapshot.parent.version === before.parent.version + 1, 'Unexpected journey version');
      check(!snapshot.charges.some(c => current.deleteChargeIds.includes(c.id)), 'Charge deletion not verified');
      check(canonical(snapshot.charges) === canonical(before.charges.filter(c => !current.deleteChargeIds.includes(c.id))), 'Unrelated financial rows changed');
      results.push(result);
    }
    return {mode: 'executed', plan, results, verifiedInTransaction: true};
  }, {isolationLevel: 'Serializable', timeout: 20000});
}
async function main(argv, io = {}) {
  const args = parseArgs(argv); // Validate all consent/scope flags before any I/O or runtime imports.
  const write = io.write || (result => process.stdout.write(JSON.stringify(result, null, 2) + '\n'));
  if (args.snapshot) {
    const readFile = io.readFile || (file => require('node:fs/promises').readFile(file, 'utf8'));
    const plan = createPlan(JSON.parse(await readFile(args.snapshot)), args.workIds);
    write({mode: 'offline-dry-run', plan});
    return 2; // Offline snapshots cannot attest service/financial/PDF guards.
  }
  const loadRuntime = io.loadRuntime || (() => {
    // Deliberately no dotenv. A separately authorized operator must supply the normal runtime environment.
    const prisma = require('../src/prisma');
    return {prisma, scoped: require('../src/services/billDriverOperations'), STAFF: require('../src/services/jpt').STAFF};
  });
  const runtime = loadRuntime();
  try {
    const result = await runDatabase(args, runtime);
    write(result);
    return result.plan.executable ? 0 : 2;
  } finally { if (runtime.prisma.$disconnect) await runtime.prisma.$disconnect(); }
}
module.exports = {BILL, CONFIRM, parseArgs, createPlan, runDatabase, main};
if (require.main === module) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  // Avoid printing provider errors/connection strings or credentials.
  process.stderr.write('Cleanup refused or failed; nothing is confirmed. Review scope, plan and service guards.\n');
  process.exitCode = 1;
});
