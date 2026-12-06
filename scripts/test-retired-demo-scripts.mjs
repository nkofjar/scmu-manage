import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

// Source-only checks: never import or execute a live/demo script or service.
const retired = [
  'test-director.cjs',
  'director-test-request.cjs',
  'test-finance-browser.mjs',
  'jpt-workflow.cjs',
  'workflow-demo.cjs',
  'test-own-fleet.cjs',
  'preview-packing-pdf.mjs',
  'test-packing.cjs',
  'test-packing-summaries.cjs',
  'test-packing-summary-browser.mjs',
  'packing-summary-fixture.cjs',
  'test-sea-bills.cjs',
  'test-sea-browser.mjs',
  'sea-test-support.cjs',
];
const rootFile = relative => new URL('../' + relative, import.meta.url);

for (const filename of retired) {
  test(`retired exclusive demo script is absent: ${filename}`, () => {
    assert.equal(existsSync(rootFile('scripts/' + filename)), false, filename);
  });
}

test('current package commands do not invoke retired demo scripts', () => {
  for (const manifest of ['package.json', 'backend/package.json', 'frontend/package.json']) {
    if (!existsSync(rootFile(manifest))) {
      assert.equal(manifest, 'package.json', `${manifest} must remain present`);
      continue;
    }
    const { scripts = {} } = JSON.parse(readFileSync(rootFile(manifest), 'utf8'));
    for (const [name, command] of Object.entries(scripts)) {
      for (const filename of retired) {
        const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const reference = new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}(?=$|[^A-Za-z0-9_.-])`);
        // Do not print command contents: manifests can contain credentials.
        assert.equal(reference.test(command), false, `${manifest} scripts.${name} references ${filename}`);
      }
    }
  }
});

test('mixed-purpose scripts remain pending a separately scoped replacement', () => {
  for (const filename of ['test-demo-indonesia.cjs', 'test-modal-browser.mjs']) {
    assert.ok(existsSync(rootFile('scripts/' + filename)), filename);
  }
});

test('retained packing and sea-bill data handlers remain separate from retired demos', () => {
  for (const filename of [
    'internalPacking.js', 'manualPacking.js', 'packingImport.js',
    'packingSources.js', 'packingRecap.js', 'partnerPackingSummary.js',
    'registerPackingHeader.js', 'seaBills.js', 'voyagePacking.js',
  ]) {
    assert.ok(existsSync(rootFile('backend/src/services/' + filename)), filename);
  }
  const register = readFileSync(rootFile('backend/src/services/blRegister.js'), 'utf8');
  const workspace = readFileSync(rootFile('backend/src/services/blWorkspace.js'), 'utf8');
  const documents = readFileSync(rootFile('backend/src/services/journeyDocuments.js'), 'utf8');
  for (const [name, source] of [['blRegister', register], ['blWorkspace', workspace], ['journeyDocuments', documents]]) {
    assert.match(source, /require\(['"]\.\/seaBills['"]\)/, `${name} retains sea-bill integration`);
  }
});
