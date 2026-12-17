import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

// Source-relative paths are exported for audit/test-command integration counts.
export const retiredProductionModules = Object.freeze([
  'components/jpt/DirectorApproval.jsx', 'components/jpt/transport.mjs',
  'pages/Analytics/AnalyticsDashboard.jsx',
  'pages/BL/DriverRatePanel.jsx', 'pages/BL/TariffForm.jsx', 'pages/BL/PackingHeaderCreator.jsx', 'pages/BL/PackingRecapCreator.jsx', 'pages/BL/TariffEstimator.jsx',
  'pages/Drivers/DriverList.jsx', 'pages/Fleet/FleetList.jsx',
  'pages/Invoices/InvoiceList.jsx', 'pages/Invoices/InvoicePrint.jsx', 'pages/Invoices/invoiceTemplate.mjs',
  'pages/JPT/Finance.jsx', 'pages/JPT/financeView.mjs', 'pages/JPT/JobDetail.jsx', 'pages/JPT/Jobs.jsx',
  'pages/JPT/PackingHeader.jsx', 'pages/JPT/packingHeaderTemplate.mjs', 'pages/JPT/PackingLists.jsx',
  'pages/JPT/packingSummary.mjs', 'pages/JPT/packingTemplate.mjs',
  'pages/JPT/QuotationDetail.jsx', 'pages/JPT/QuotationEditor.jsx', 'pages/JPT/Quotations.jsx', 'pages/JPT/SeaBills.jsx',
  'pages/Masters/OperatingCostTypes.jsx', 'pages/Operations/PackingOverview.jsx', 'pages/Reports/ReportsPage.jsx',
  'pages/RFQ/CreateRFQ.jsx', 'pages/RFQ/RFQDetail.jsx', 'pages/RFQ/RFQList.jsx',
  'pages/Routes/RouteManagement.jsx', 'pages/Shipments/CreateShipment.jsx',
  'pages/Shipments/ShipmentDetail.jsx', 'pages/Shipments/ShipmentList.jsx', 'utils/commercialPrint.jsx',
]);
export const retiredGroupTests = Object.freeze(['pages/JPT/financeView.test.mjs', 'pages/JPT/packingTemplate.test.mjs']);

// Preserve the historical per-B/L renderer contract independently from the new
// shared-only toolbar report; it must not be reintroduced into that toolbar.
const compatibilityOnlyModules = ['pages/Shipments/JourneyBillPacking.jsx', 'pages/Shipments/JourneyBillRecap.jsx'];

const require = createRequire(import.meta.url);
const {parse} = require('@babel/parser');
const src = dirname(fileURLToPath(import.meta.url));
const sourceFiles = directory => readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
  const path = join(directory, entry.name);
  return entry.isDirectory() ? sourceFiles(path) : /\.(?:jsx?|mjs)$/.test(path) && !/\.test\./.test(path) ? [path] : [];
});
const label = path => relative(src, path).replaceAll('\\', '/');

function applicationGraph() {
  const edges = new Map();
  const unsupported = [];
  const missing = [];
  for (const path of sourceFiles(src)) {
    const dependencies = [];
    const ast = parse(readFileSync(path, 'utf8'), {sourceType: 'module', plugins: ['jsx']});
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && node.source) dependencies.push(node.source.value);
      if (node.type === 'ImportExpression') {
        if (node.source.type === 'StringLiteral') dependencies.push(node.source.value);
        else unsupported.push(`${label(path)}: nonliteral import`);
      }
      if (node.type === 'CallExpression') {
        const dynamic = node.callee.type === 'Import' || node.callee.name === 'require';
        if (dynamic) {
          if (node.arguments[0]?.type === 'StringLiteral') dependencies.push(node.arguments[0].value);
          else unsupported.push(`${label(path)}: nonliteral dependency`);
        }
        if (node.callee.type === 'MemberExpression' && node.callee.object.type === 'MetaProperty') unsupported.push(`${label(path)}: import.meta call requires explicit graph support`);
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') visit(value);
      }
    }
    visit(ast);
    edges.set(path, dependencies.filter(value => value.startsWith('.')).map(value => {
      const base = resolve(dirname(path), value);
      const target = [base, ...['.js', '.jsx', '.mjs', '/index.js', '/index.jsx'].map(extension => resolve(base + extension))]
        .find(candidate => existsSync(candidate) && statSync(candidate).isFile());
      if (!target) missing.push(`${label(path)} -> ${value}`);
      return target;
    }).filter(Boolean));
  }
  const reachable = new Set();
  function trace(path) {
    if (reachable.has(path)) return;
    reachable.add(path);
    for (const dependency of edges.get(path) || []) trace(dependency);
  }
  trace(join(src, 'main.jsx'));
  return {edges, reachable, unsupported, missing};
}

test('all production modules belong to the retained application, including literal dynamic imports', () => {
  const {edges, reachable, unsupported, missing} = applicationGraph();
  assert.deepEqual(unsupported, [], 'An untraced dynamic dependency cannot establish safe retirement');
  assert.deepEqual(missing, [], 'Retained imports must resolve after module retirement');
  assert.deepEqual([...edges.keys()].filter(path => !reachable.has(path)).map(label).sort(), compatibilityOnlyModules, 'Only explicitly tested historical report compatibility may remain outside the active UI');
  const historicalReportTests=readFileSync(join(src,'pages/Shipments/revenueRead.interaction.test.mjs'),'utf8');
  const legacyPackingTests=readFileSync(join(src,'../../scripts/test-journey-bill-packing.mjs'),'utf8');
  for(const path of compatibilityOnlyModules){
    assert(!reachable.has(join(src,path)), 'Historical B/L recap must not replace the shared-only toolbar report');
    assert((path.endsWith('JourneyBillPacking.jsx')?legacyPackingTests:historicalReportTests).includes('/src/'+path), 'Compatibility renderer retains its mounted regression');
  }
  for (const path of [...retiredProductionModules, ...retiredGroupTests]) assert.equal(existsSync(join(src, path)), false, `${path} must remain retired`);
  const operations=readFileSync(join(src,'pages/Shipments/DriverOperations.jsx'),'utf8');
  assert(!operations.includes('deleteEvidence'),'unreachable standalone receipt deletion handler is retired with its table');
  const workspace=readFileSync(join(src,'components/jpt/Workspace.jsx'),'utf8');
  for(const key of ['JobLink','cargoFields','emptyCargo','jobTypeField']) assert(!workspace.includes('export const '+key),'retired cargo-job helper '+key);
});

test('retired director and quota guidance is removed without erasing historical audit labels', () => {
  const workspace=readFileSync(join(src,'i18n/workspace.mjs'),'utf8');
  for (const key of ['Ajukan perubahan jatah','Ajukan perubahan batas ini kepada direktur.','Ada bon lama. Direktur perlu merekonsiliasi pekerjaan sebelumnya sebelum jatah baru dapat dipakai.']) assert(!workspace.includes(key),key);
  for (const key of ['DRIVER_QUOTA_APPROVED','DRIVER_WORK_SUBMITTED','Riwayat bon lama (hanya baca)','Skema tarif']) assert(workspace.includes(key),'historical display survives: '+key);
  const retiredGuidance = {
    'workspace.mjs': ['Bukti perubahan jatah', 'Jatah kontainer', 'Pengajuan perubahan jatah', 'Pilih skema kontainer', 'Buka Persetujuan Direktur', 'Skema RB/RK', 'Skema tarif angkutan', 'Biaya akan diajukan ke direktur dan belum menjadi pembayaran sampai disetujui.', 'Biaya diajukan kepada direktur. Belum ada pembayaran yang dibuat.'],
    'blScope.mjs': ['Tonase dan RBS dicatat terpisah tanpa memakai jatah RB/RK.', 'Buka jatah dan rekap upah gabungan', 'Hanya pekerjaan dan bukti milik B/L ini ditampilkan. Jatah dan rekap upah gabungan dikelola terpisah.'],
    'transport.mjs': ['Tonase dan RBS dicatat terpisah tanpa memakai jatah RB/RK.', 'Buka jatah dan rekap upah gabungan'],
    'driverWages.mjs': ['Tarif diambil dari Rute pengiriman. Per sak memakai rincian dengan jenis colli SAK; per ton memakai berat aktual kg ÷ 1.000; per rit dihitung satu perjalanan. Tonase dan RBS tidak mengurangi jatah RB/RK.', 'Tonase memakai berat aktual total, bukan banyak colli. Tonase dan RBS tidak mengurangi jatah RB/RK.'],
    'registerEnglish.mjs': ['Komponen tagihan diajukan dan belum berlaku sebelum disetujui direktur.', 'Buka Persetujuan Direktur'],
    'jpt.mjs': ['Director approvals', 'View director approvals', 'Submit for director approval', 'Submit transport changes for director approval', 'The director reviews the submitted data before this action takes effect.', 'Complete outstanding director approvals before closing'],
  };
  const catalogues = new Map();
  for (const [file, keys] of Object.entries(retiredGuidance)) {
    const entries = new Map();
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'ObjectProperty' && node.key.type === 'StringLiteral') entries.set(node.key.value, node.value.value);
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === 'object') visit(value);
      }
    }
    visit(parse(readFileSync(join(src, 'i18n', file), 'utf8'), {sourceType: 'module'}));
    catalogues.set(file, entries);
    for (const key of keys) assert(!entries.has(key), `${file}: retired guidance ${key}`);
  }
  for (const [key, value] of [
    ['DRIVER_QUOTA_APPROVED', 'Container allowance change approved'],
    ['DRIVER_WORK_SUBMITTED', 'Driver work submitted'],
    ['DRIVER_WAGE_PAID', 'Wage payment recorded'],
    ['Pengiriman terkait invoice dan tidak dapat dipindahkan ke Sampah.', 'Shipment is linked to an invoice and cannot be moved to trash.'],
    ['Pengiriman terkait rekap upah dan tidak dapat dipindahkan ke Sampah.', 'Shipment is linked to a payroll recap and cannot be moved to trash.'],
    ['Bonrate terkait invoice, pembayaran atau rekap upah dan tidak dapat dipindahkan ke Sampah.', 'Bonrate is linked to an invoice, payment or payroll recap and cannot be moved to trash.'],
  ]) assert.equal(catalogues.get('workspace.mjs').get(key), value, `Historical audit/financial denial survives: ${key}`);
  for (const [key, value] of [['APPROVED', 'Approved'], ['PAID', 'Paid'], ['VERIFIED', 'Verified']]) assert.equal(catalogues.get('registerEnglish.mjs').get(key), value);
});

test('production styles use system font stacks, not removed remote families', () => {
  for (const file of ['index.css', 'styles/workspace.css']) {
    const css=readFileSync(join(src,file),'utf8');
    assert.doesNotMatch(css,/DM Sans|Syne|JetBrains/);
    assert.match(css,/system-ui/);
  }
});

test('shipment, B/L, packing, handovers, Bonrate history, documents, fleet and revenue remain reachable', () => {
  const {reachable} = applicationGraph();
  for (const path of [
    'context/AuthContext.jsx', 'pages/Users/UserManagement.jsx', 'pages/Shipments/Journeys.jsx',
    'pages/Shipments/JourneyDetail.jsx', 'pages/BL/BLWorkspace.jsx', 'pages/BL/BLPackingWorkspace.jsx',
    'pages/BL/DriverBons.jsx', 'pages/BL/DriverDispatch.jsx', 'pages/BL/DriverDeliveriesEditor.jsx',
    'pages/BL/RegisterDocuments.jsx', 'pages/Shipments/ShipmentFileAccess.jsx',
    'pages/BL/PackingSavedResults.jsx', 'pages/BL/InternalPackingCreator.jsx',
    'pages/BL/PartnerPackingSummary.jsx', 'pages/BL/internalPackingPrint.mjs',
    'pages/BL/partnerSummaryPrint.mjs', 'pages/BL/voyagePackingPrint.mjs',
    'pages/BL/OperationalCostTable.jsx', 'pages/Fleet/FleetDrivers.jsx', 'pages/BL/JPTTariffs.jsx',
    'pages/Shipments/JourneySharedCostRecap.jsx', 'pages/Shipments/SavedShipmentEditor.jsx', 'pages/Shipments/JourneyActivity.jsx', 'pages/BL/ShipmentTrashDialog.jsx',
  ]) assert.ok(reachable.has(join(src, path)), `${path} must not be removed with dormant modules`);
});
