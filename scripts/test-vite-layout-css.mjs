import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { createServer } = require('vite');
const previousDirectory = process.cwd();
// The local runner starts here, not in frontend. CSS must not depend on cwd.
process.chdir(root);
const server = await createServer({
  configFile: false,
  envFile: false,
  root: path.join(root, 'frontend'),
  server: { host: '127.0.0.1', port: 0, hmr: false },
});
try {
  await server.listen();
  const address = server.httpServer.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/src/index.css?direct`);
  assert.equal(response.status, 200, 'application stylesheet is served');
  const css = await response.text();
  for (const selector of ['flex', 'flex-col', 'w-60', 'h-dvh', 'items-center', 'overflow-hidden']) {
    assert(css.includes(`.${selector} {`), `missing .${selector}: Tailwind must scan frontend sources when Vite starts at repository root`);
  }
  console.log('PASS: Vite serves generated application layout CSS from repository-root startup');
} finally {
  await server.close();
  process.chdir(previousDirectory);
}
