import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Offline contract only: does not load dotenv, invoke Compose, or contact a DB.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => readFileSync(path.join(root, name), 'utf8');
const compose = read('docker-compose.yml');
const service = (name) => (compose.match(new RegExp(`^  ${name}:\\r?\\n([\\s\\S]*?)(?=^  \\w|^volumes:|$(?![\\s\\S]))`, 'm'))?.[1] ?? '')
  .split(/\r?\n/).filter((line) => /^\s+(?:context:|dockerfile:|- uploads_data:)/.test(line)).join('\n');

function recipe(name) {
  let workdir = '/';
  const copies = [];
  for (const line of read(name).split(/\r?\n/)) {
    const work = line.match(/^WORKDIR\s+(\S+)/);
    if (work) workdir = path.posix.resolve(workdir, work[1]);
    const copy = line.match(/^COPY\s+(?!\-\-)(\S+)\s+(\S+)\s*$/);
    if (copy) copies.push({ source: copy[1].replace(/\/$/, ''), target: path.posix.resolve(workdir, copy[2]) });
  }
  return { copies, workdir };
}

function containerPath(copies, source) {
  const copy = copies.find(({ source: from }) => source === from || source.startsWith(`${from}/`));
  assert.ok(copy, `No explicit root-context COPY includes ${source}`);
  return path.posix.join(copy.target, source.slice(copy.source.length));
}

function sourceFiles(dir) {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const name = `${dir}/${entry.name}`;
    return entry.isDirectory() ? sourceFiles(name) : /\.(?:[cm]?js|jsx|json)$/.test(entry.name) ? [name] : [];
  });
}

// This matcher covers the allowlist/glob syntax used by our root .dockerignore.
// It checks synthetic paths, never opens any secret or local upload files.
function ignored(name) {
  let excluded = false;
  for (const line of read('.dockerignore').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const include = line.startsWith('!');
    const rule = (include ? line.slice(1) : line).replace(/\/$/, '');
    const expression = rule.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000\//g, '(?:.*/)?').replace(/\u0000/g, '.*');
    if (new RegExp(`^${expression}(?:/.*)?$`).test(name)) excluded = !include;
  }
  return excluded;
}

test('Compose builds both services from repository root', () => {
  for (const app of ['backend', 'frontend']) {
    assert.match(service(app), /^\s+context: \.(?:\/)?\s*$/m, `${app} must include root/shared in its build context`);
    assert.match(service(app), new RegExp(`^\\s+dockerfile: ${app}/Dockerfile\\s*$`, 'm'));
  }
});

for (const dockerfile of ['Dockerfile', 'frontend/Dockerfile', 'backend/Dockerfile']) {
  test(`${dockerfile} preserves shared imports with explicit app/shared copies`, () => {
    const app = dockerfile.startsWith('backend/') ? 'backend' : 'frontend';
    const { copies } = recipe(dockerfile);
    assert.ok(copies.some(({ source, target }) => source === `${app}/package*.json` && target === `/app/${app}`), 'Install dependencies inside the app directory');
    assert.ok(copies.some(({ source, target }) => source === app && target === `/app/${app}`), 'Copy app sources explicitly from root context');
    assert.ok(copies.some(({ source, target }) => source === 'shared' && target === '/app/shared'), 'Copy root/shared as an app sibling');
    let count = 0;
    for (const source of sourceFiles(`${app}/src`)) {
      for (const match of read(source).matchAll(/['"]((?:\.\.\/)+shared\/[^'"]+)['"]/g)) {
        const shared = path.posix.normalize(path.posix.join(path.posix.dirname(source), match[1]));
        assert.ok(existsSync(path.join(root, shared)), `Missing shared source ${shared}`);
        assert.equal(ignored(shared), false, `Context excludes ${shared}`);
        assert.equal(ignored(source), false, `Context excludes ${source}`);
        assert.equal(path.posix.resolve(path.posix.dirname(containerPath(copies, source)), match[1]), containerPath(copies, shared), `${source} shared import must resolve in the image`);
        count++;
      }
    }
    assert.ok(count > 0, 'Exercise actual app shared imports, not a synthetic-only fixture');
  });
}

test('Frontend output and nginx config use root-context paths in both entrypoints', () => {
  for (const dockerfile of ['Dockerfile', 'frontend/Dockerfile']) {
    const text = read(dockerfile);
    assert.match(text, /COPY --from=build \/app\/frontend\/dist \/usr\/share\/nginx\/html/);
    assert.match(text, /COPY frontend\/nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf/);
    assert.ok(existsSync(path.join(root, 'frontend/nginx.conf')));
  }
});

test('Backend keeps named upload data at its runtime working directory', () => {
  const text = read('backend/Dockerfile');
  assert.equal(recipe('backend/Dockerfile').workdir, '/app/backend');
  assert.match(text, /RUN mkdir -p uploads\/pods/);
  assert.match(text, /CMD \["node", "server\.js"\]/);
  assert.match(service('backend'), /uploads_data:\/app\/backend\/uploads/);
  assert.match(compose, /^  uploads_data:\s*$/m);
  // Prisma is a devDependency; retain it for image generation and migrate exec.
  assert.match(text, /^RUN npm ci\s*$/m);
  assert.match(text, /^RUN npx prisma generate\s*$/m);
});

test('Root context excludes secrets, uploads, dependencies and unrelated work', () => {
  assert.ok(existsSync(path.join(root, '.dockerignore')), 'Root contexts require a root .dockerignore');
  for (const name of ['.env', '.env.production', 'backend/.env', 'frontend/.env.local', 'backend/secrets/key.json', 'frontend/credentials.json', 'backend/local.db', 'frontend/reports/private.pdf', 'shared/private.txt', 'backend/node_modules/x/index.js', 'frontend/node_modules/x/index.js', 'backend/uploads/pods/proof.jpg', 'frontend/dist/index.html', '.git/config', 'docs/note.md', 'backup.sql', 'scripts/local.mjs']) {
    assert.equal(ignored(name), true, `Unsafe/unneeded context path: ${name}`);
  }
  for (const name of ['backend/package.json', 'backend/package-lock.json', 'backend/server.js', 'backend/prisma/schema.prisma', 'frontend/package.json', 'frontend/package-lock.json', 'frontend/index.html', 'frontend/nginx.conf', 'shared/voyagePackingLimits.json', 'shared/partnerRecipientName.mjs']) {
    assert.ok(existsSync(path.join(root, name)), `Missing required context source ${name}`);
    assert.equal(ignored(name), false, `Required context source excluded: ${name}`);
  }
});