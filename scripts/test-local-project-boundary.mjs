import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { assertWorkflowActionPolicy } from './action-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('application entry uses local assets and current product description', () => {
  const html = read('frontend/index.html');
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /RFQs|invoices/i);
  assert.match(html, /Bonrate/);
  assert.match(html, /src="\/src\/main\.jsx"/);
  assert.match(html, /href="\/scmu-favicon\.svg/);
});

test('font configuration uses installed system fonts without remote font families', () => {
  const config = read('frontend/tailwind.config.js');
  assert.doesNotMatch(config, /Syne|DM Sans|JetBrains Mono/);
  assert.match(config, /system-ui/);
});

test('container runtimes satisfy the backend Node engine contract', () => {
  for (const file of ['Dockerfile', 'frontend/Dockerfile', 'backend/Dockerfile']) {
    assert.match(read(file), /^FROM node:24-alpine/m, file);
    assert.doesNotMatch(read(file), /node:18/);
  }
});

test('validation imports only local actions or exact approved release action pins', () => {
  const folder = path.join(root, '.github/workflows');
  for (const file of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    if (/\.ya?ml$/.test(file)) assertWorkflowActionPolicy(file, read(`.github/workflows/${file}`));
  }
  const script = read('scripts/verify-local.cjs');
  assert.match(script, /test-backend-isolated\.cjs/);
  assert.match(script, /frontend/);
  assert.doesNotMatch(script, /migrate|seed|docker|git clone|npm ci/);
});

const checkout = 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683';
const setupNode = 'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020';
const uploadArtifact = 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02';
const stepWorkflow = value => `jobs:\n  checks:\n    steps:\n      - uses: ${value}\n`;

for (const value of [checkout, setupNode, uploadArtifact, './.github/actions/check']) {
  test(`action policy permits approved release step ${value}`, () => {
    assert.doesNotThrow(() => assertWorkflowActionPolicy('scmu-release.yml', stepWorkflow(value)));
  });
}

test('action policy permits local steps in other workflows', () => {
  assert.doesNotThrow(() => assertWorkflowActionPolicy('other.yaml', stepWorkflow('./scripts/check')));
});

for (const value of [checkout, setupNode, uploadArtifact]) {
  for (const file of ['other.yml', 'scmu-release.yaml', 'nested/scmu-release.yml']) {
    test(`action policy rejects official pin outside exact release file: ${file} ${value}`, () => {
      assert.throws(() => assertWorkflowActionPolicy(file, stepWorkflow(value)), /unapproved action/);
    });
  }
}

for (const value of [
  'actions/checkout@v4',
  'actions/checkout@main',
  'actions/setup-node@v4',
  'actions/upload-artifact@v4',
  'actions/checkout@0000000000000000000000000000000000000000',
  'actions/unknown@11bd71901bbe5b1630ceea73d27597364c9af683',
  'attacker/checkout@11bd71901bbe5b1630ceea73d27597364c9af683',
  `${checkout}/extra`,
  `${checkout} extra`,
  '${{ matrix.action }}',
  './${{ matrix.action }}',
  'docker://alpine:latest',
  'docker://ghcr.io/owner/image@sha256:abc',
  'https://example.com/action',
  '.evil/action',
  '../action',
  './actions/../../external',
  '',
  '|\n          ./actions/check',
]) {
  test(`action policy rejects unapproved step ${JSON.stringify(value)}`, () => {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml', stepWorkflow(value)), /unapproved action/);
  });
}

test('action policy examines full lines and rejects alternate-key or flow-map bypasses', () => {
  for (const line of [
    '      - "uses": attacker/action@main',
    "      - 'uses': attacker/action@main",
    '      - { uses: attacker/action@main }',
    '      - name: unsafe, uses: attacker/action@main',
  ]) {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml', `jobs:\n  check:\n    steps:\n${line}\n`), /unapproved action/);
  }
});

test('action policy fails closed on quoted or indirect YAML keys', () => {
  for (const entry of [
    String.raw`"\x75ses": attacker/action@main`,
    String.raw`"\u0075ses": attacker/action@main`,
    String.raw`"\U00000075ses": attacker/action@main`,
    String.raw`{ "\x75ses": attacker/action@main }`,
    String.raw`name: unsafe, "\x75ses": attacker/action@main`,
    String.raw`? "\x75ses"` + '\n        : attacker/action@main',
    '<<: { uses: attacker/action@main }',
    '<<: *unsafe',
    '*actionKey: attacker/action@main',
    '&actionKey "uses": attacker/action@main',
    '!<tag:yaml.org,2002:str> "uses": attacker/action@main',
  ]) {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml',
      `jobs:\n  check:\n    steps:\n      - ${entry}\n`), /unapproved action/, entry);
  }
  for (const steps of ['*unsafe', '[*unsafe]']) {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml',
      `jobs:\n  check:\n    steps: ${steps}\n`), /unapproved action/, steps);
  }
});

for (const key of ['uses', String.raw`"\x75ses"`]) {
  test(`action policy rejects flow-sequence step key ${key}`, () => {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml',
      `jobs:\n  check:\n    steps: [${key}: attacker/action@main]\n`), /unapproved action/);
  });
}

for (const [name, source] of [
  ['duplicate uses', `jobs:\n  check:\n    steps:\n      - uses: attacker/action@main\n        uses: ./.github/actions/check\n`],
  ['escaped duplicate uses', String.raw`jobs: {check: {steps: [{uses: attacker/action@main, "\x75ses": ./.github/actions/check}]}}`],
  ['anchor away from uses', 'env: {SAFE: &value hello}\njobs: {}\n'],
  ['alias away from uses', 'env: {SAFE: &value hello, OTHER: *value}\njobs: {}\n'],
  ['explicit standard tag', 'env: {SAFE: !!str hello}\njobs: {}\n'],
  ['custom tag', 'env: {SAFE: !custom hello}\njobs: {}\n'],
  ['merge key', 'env: {<<: {SAFE: hello}}\njobs: {}\n'],
  ['complex mapping key', '? [uses, name]\n: attacker/action@main\n'],
  ['uses hidden in nested metadata', 'jobs: {check: {steps: [{run: echo ok, env: {uses: attacker/action@main}}]}}'],
  ['pin hidden in nested metadata', `jobs: {check: {steps: [{run: echo ok, env: {uses: ${checkout}}}]}}`],
  ['fake nested steps', `metadata: {steps: [{uses: ${checkout}}]}`],
  ['multiple YAML documents', 'jobs: {}\n---\njobs: {}\n'],
]) {
  test(`action policy rejects ambiguous or indirect YAML: ${name}`, () => {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml', source), /unapproved action/);
  });
}

test('action policy parses embedded JavaScript as scalar text, not YAML action keys', () => {
  assert.doesNotThrow(() => assertWorkflowActionPolicy('scmu-release.yml', `jobs:
  check:
    steps:
      - run: |
          const payload = { uses: 'attacker/action@main', "uses": '*anchor' };
          const yamlText = '!tag &anchor <<: {uses: attacker/action@main}';
          console.log(payload, yamlText);
`));
});

test('action policy permits parsed quoted and flow style safe step refs', () => {
  for (const key of ['uses', '"uses"', "'uses'", String.raw`"\x75ses"`]) {
    for (const value of [checkout, './.github/actions/check']) {
      assert.doesNotThrow(() => assertWorkflowActionPolicy('scmu-release.yml',
        `jobs: {check: {steps: [{${key}: "${value}"}]}}`));
    }
  }
});

test('action policy rejects reusable jobs after a valid steps job', () => {
  assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml',
    `${stepWorkflow(checkout)}  reuse:\n    uses: ./.github/workflows/local.yml\n`), /unapproved action/);
});

test('action policy permits uses on a named step continuation', () => {
  assert.doesNotThrow(() => assertWorkflowActionPolicy('other.yml',
    'jobs:\n  check:\n    steps:\n      - name: Local check\n        uses: ./.github/actions/check\n'));
});

test('action policy rejects reusable job uses, including approved pins and local paths', () => {
  for (const value of [checkout, './.github/workflows/local.yml', 'owner/repo/.github/workflows/check.yml@main']) {
    assert.throws(() => assertWorkflowActionPolicy('scmu-release.yml', `jobs:\n  reuse:\n    uses: ${value}\n`), /unapproved action/);
  }
});

test('package sources are npm registry packages, not remote repositories', () => {
  for (const folder of ['backend', 'frontend']) {
    const pkg = JSON.parse(read(`${folder}/package.json`));
    for (const spec of Object.values({ ...pkg.dependencies, ...pkg.devDependencies })) {
      assert.doesNotMatch(spec, /git\+|github:|gitlab:|https?:|git@|file:|link:/i);
    }
    const lock = JSON.parse(read(`${folder}/package-lock.json`));
    for (const item of Object.values(lock.packages || {})) {
      if (item.resolved) assert.equal(new URL(item.resolved).hostname, 'registry.npmjs.org');
    }
  }
});
