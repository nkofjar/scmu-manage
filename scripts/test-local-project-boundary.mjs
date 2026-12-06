import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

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

test('validation does not import external action repositories', () => {
  const folder = path.join(root, '.github/workflows');
  for (const file of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    if (/\.ya?ml$/.test(file)) assert.doesNotMatch(read(`.github/workflows/${file}`), /^\s*-?\s*uses:\s*[^.]/m);
  }
  const script = read('scripts/verify-local.cjs');
  assert.match(script, /test-backend-isolated\.cjs/);
  assert.match(script, /frontend/);
  assert.doesNotMatch(script, /migrate|seed|docker|git clone|npm ci/);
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
