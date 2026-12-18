// Run: node --test scripts/test-browser-check-timeout.mjs
// Exercise the real helper against an isolated fake CDP peer and virtual clock.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';

const source = (await readFile(new URL('./browser-check.mjs', import.meta.url), 'utf8'))
  .replace(/^import .*;\n/gm, '').replace('export async function', 'async function');

async function runPeer({ delay = 15000, options = {}, env = {} } = {}) {
  let now = 0; let sequence = 0; let spawned = 0; let settled = false; let value; let failure;
  const timers = new Map(); const commands = []; const writes = []; const removed = [];
  const schedule = (callback, milliseconds) => { const id = ++sequence; timers.set(id, { at: now + milliseconds, callback }); return id; };
  const child = new EventEmitter(); child.stderr = new EventEmitter(); child.exitCode = null;
  child.kill = () => { child.exitCode = 0; child.emit('exit', 0); };
  class FakeWebSocket extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    constructor() { super(); queueMicrotask(() => this.emit('open')); }
    addEventListener(name, listener, options) { options?.once ? this.once(name, listener) : this.on(name, listener); }
    send(encoded) {
      const request = JSON.parse(encoded); commands.push({ ...request, at: now });
      const result = request.method === 'Target.createTarget' ? { targetId: 'fake-target' }
        : request.method === 'Target.attachToTarget' ? { sessionId: 'fake-session' }
        : request.method === 'Runtime.evaluate' ? { result: { value: request.params.expression.includes('outerHTML') ? '<html></html>' : Buffer.from(JSON.stringify({ ok: true, checks: ['unaltered result'] })).toString('base64') } }
        : request.method === 'Page.captureScreenshot' ? { data: Buffer.from('fake screenshot').toString('base64') } : {};
      const respond = () => { this.emit('message', { data: JSON.stringify({ id: request.id, result }) }); if (request.method === 'Browser.close') child.kill(); };
      if (request.method === 'Runtime.evaluate' && !request.params.expression.includes('outerHTML')) schedule(respond, delay);
      else queueMicrotask(respond);
    }
    close() { this.readyState = 3; }
  }
  const context = vm.createContext({ Buffer, path, process: { env }, WebSocket: FakeWebSocket,
    spawn: () => { spawned++; return child; }, tmpdir: () => '/isolated-scratch',
    mkdtemp: async prefix => prefix + 'fake', readFile: async () => '12345\n/devtools/browser/fake',
    writeFile: async (...args) => writes.push(args), rm: async (...args) => removed.push(args),
    setTimeout: schedule, clearTimeout: id => timers.delete(id),
  });
  const checkPage = vm.runInContext(source + '\ncheckPage;', context);
  checkPage({ chrome: 'fake-chrome', output: '/isolated-output', width: 1440, height: 1000,
    url: 'http://127.0.0.1/fake-fixture', screenshot: '/isolated-output/fake.png', ...options })
    .then(result => { value = result; settled = true; }, error => { failure = error; settled = true; });
  for (let iterations = 0; !settled && iterations < 100; iterations++) {
    await new Promise(resolve => setImmediate(resolve));
    if (settled) break;
    assert(timers.size, 'helper stalled without a bounded timer');
    const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    timers.delete(id); now = timer.at; timer.callback();
  }
  assert(settled, 'helper did not settle');
  return { value, failure, now, spawned, commands, writes, removed };
}

test('default deadline accepts a successful CDP result delayed beyond ten seconds', async () => {
  const result = await runPeer();
  assert.ifError(result.failure);
  assert.equal(result.value.ok, true);
  assert.deepEqual(Array.from(result.value.checks), ['unaltered result']);
  assert.equal(result.now, 15100);
  assert.equal(result.removed.length, 1);
});

test('explicit command timeout rejects a slow CDP response and cleans the browser', async () => {
  const result = await runPeer({ options: { commandTimeoutMs: 2000 } });
  assert.match(result.failure?.message ?? '', /Browser command timed out: Runtime.evaluate/);
  assert.equal(result.now, 2100);
  assert.equal(result.removed.length, 1);
});

test('default deadline remains bounded at sixty seconds', async () => {
  const result = await runPeer({ delay: 60001 });
  assert.match(result.failure?.message ?? '', /Browser command timed out: Runtime.evaluate/);
  assert.equal(result.now, 60100);
  assert.equal(result.removed.length, 1);
});

test('invalid or unbounded command timeouts fail before launching a browser', async () => {
  for (const commandTimeoutMs of [0, -1, 60001, Infinity, NaN, 1.5, '60000', null]) {
    const result = await runPeer({ options: { commandTimeoutMs } });
    assert.match(result.failure?.message ?? '', /commandTimeoutMs must be an integer between 1 and 60000/);
    assert.equal(result.spawned, 0);
    assert.equal(result.commands.length, 0);
  }
});
