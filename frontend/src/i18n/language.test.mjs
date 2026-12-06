import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, indonesia, isLanguage, readLanguage, translate } from './translations.mjs';
import { printableInternalPacking } from '../pages/BL/internalPackingPrint.mjs';
import { retryAfterSeconds } from '../api/retryAfter.mjs';
import { downloadCsv } from '../utils/format.mjs';
import { isInternalRole } from '../auth-policy.mjs';

test('SCMU admits only Super Admin and Admin login roles', () => {
  for (const role of ['SUPER_ADMIN', 'ADMIN']) assert.equal(isInternalRole(role), true);
  for (const role of ['CUSTOMER','TRANSPORTER','MANAGER','OPERATOR','VIEWER',null,'', 'SUPER ADMIN']) assert.equal(isInternalRole(role), false);
});

test('login cooldown follows Retry-After headers in seconds or HTTP date format', () => {
  const now = Date.parse('2026-10-18T00:00:00Z');
  assert.equal(retryAfterSeconds('45', now), 45);
  assert.equal(retryAfterSeconds('Sun, 18 Oct 2026 00:02:00 GMT', now), 120);
  assert.equal(retryAfterSeconds('0', now), 1);
  assert.equal(retryAfterSeconds(undefined, now), 60);
  assert.equal(retryAfterSeconds('invalid', now), 60);
  assert.equal(translate('id', 'Too many requests, please try again later.'), 'Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.');
  assert.equal(translate('id', 'Try again in {seconds}s', { seconds: 45 }), 'Coba lagi dalam 45 detik');
});

test('language preferences recover from missing, invalid, or unavailable storage', () => {
  assert.equal(DEFAULT_LANGUAGE, 'id');
  assert.equal(readLanguage(), 'id');
  assert.equal(readLanguage({ getItem: key => key === LANGUAGE_STORAGE_KEY ? 'en' : null }), 'en');
  for (const value of ['fr', '', null, '__proto__', 'constructor']) {
    assert.equal(readLanguage({ getItem: () => value }), 'id');
  }
  assert.equal(readLanguage({ getItem() { throw new Error('Storage is disabled'); } }), 'id');
  assert.equal(isLanguage('en'), true);
  assert.equal(isLanguage('id'), true);
  assert.equal(isLanguage('constructor'), false);
});

test('both languages translate UI, enum labels, and dynamic counts', () => {
  assert.equal(translate('id', 'Sign in'), 'Masuk');
  assert.equal(translate('en', 'Sign in'), 'Sign in');
  assert.equal(translate('id', 'IN_TRANSIT'), 'Dalam perjalanan');
  assert.equal(translate('en', 'IN_TRANSIT'), 'In transit');
  assert.equal(translate('id', 'SUPER ADMIN'), 'Direktur (Super Admin)');
  assert.equal(translate('id', 'Page {page} of {total}', { page: 2, total: 5 }), 'Halaman 2 dari 5');
  assert.equal(translate('en', 'Page {page} of {total}', { page: 2, total: 5 }), 'Page 2 of 5');
  assert.equal(translate('id', 'SCMU Logistics - SHP-123'), 'SCMU Logistics - SHP-123');
  assert.equal(translate('en', null), '');
});

test('translation catalogue preserves interpolation placeholders', () => {
  const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const [key, value] of Object.entries(indonesia)) {
    assert.deepEqual(placeholders(value), placeholders(key), key);
  }
});

test('retained packing print escapes historical identities and goods without mutating source data', () => {
  const data = {
    documentNumber: 'PL-ARCHIVE-001', billNumber: 'BL-001', vesselName: 'SCMU', voyageNumber: '01',
    sourceType: 'RECEIVING_REPORT', sources: [{number: '<script>alert(1)</script>', date: '2026-10-18'}],
    groups: [{containerNumber: 'SCMU1234567', recipientName: '<img src=x onerror=alert(1)>',
      items: [{description: 'Goods & <unsafe>', expectedPackages: 2, packages: 0, damagedPackages: 0}]}],
    totals: {packages: 0, volumeCbm: null}, warnings: [],
  };
  const original = structuredClone(data);
  const html = printableInternalPacking(data);
  assert.ok(html.includes('PL-ARCHIVE-001'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('Goods &amp; &lt;unsafe&gt;'));
  assert.ok(!html.includes('<script>') && !html.includes('<img'));
  assert.ok(html.includes('TOTAL KOLI: 0'));
  assert.deepEqual(data, original);
});

test('job ledger export includes headers and values and neutralizes spreadsheet formulas', async () => {
  const previousDocument = globalThis.document; const createObjectURL = URL.createObjectURL; const revokeObjectURL = URL.revokeObjectURL;
  let blob; let clicked = false;
  URL.createObjectURL = value => { blob = value; return 'blob:test'; };
  URL.revokeObjectURL = () => {};
  globalThis.document = { createElement: () => ({ click: () => { clicked = true; } }) };
  try {
    downloadCsv('ledger.csv', ['Job', 'Customer', 'Amount'], [['JOB-1', '=SUM(A1)', '100.05'], ['JOB-2', 'Name, quoted', 25]]);
    assert.equal(clicked, true); const csv = await blob.text();
    assert.ok(csv.includes('"Job","Customer","Amount"'));
    assert.ok(csv.includes('"JOB-1","\'=SUM(A1)","100.05"'));
    assert.ok(csv.includes('"Name, quoted"'));
  } finally { globalThis.document = previousDocument; URL.createObjectURL = createObjectURL; URL.revokeObjectURL = revokeObjectURL; }
});
