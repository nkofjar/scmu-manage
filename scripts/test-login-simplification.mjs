import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Isolated mounted component contract: no real auth, API client, environment or database.
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const root = fileURLToPath(new URL('../frontend', import.meta.url));
const React = require('react');
const { create, act } = require('react-test-renderer');
const { MemoryRouter, useLocation } = require('react-router-dom');
const { createServer } = require('vite');
const scratch = await mkdtemp(path.join(tmpdir(), 'scmu-login-test-'));
const previousDirectory = process.cwd();
process.chdir(root);
const files = ['src/pages/Login.jsx', 'src/components/common/Brand.jsx', 'src/i18n/LanguageContext.jsx', 'src/i18n/translations.mjs'];
const fingerprint = async () => Object.fromEntries(await Promise.all(files.map(async file => [file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex')])));
const before = await fingerprint();
const store = new Map();
const listeners = new Map();
const storageWrites = [];
const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
globalThis.window = {
  localStorage: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => { storageWrites.push(key); store.set(key, value); },
  },
  addEventListener: (name, fn) => listeners.set(name, fn),
  removeEventListener: name => listeners.delete(name),
};
globalThis.document = { documentElement: { lang: '' }, title: '' };
// Only Login receives this timer dependency; Vite/React keep native process timers.
const loginClock = {
  setTimeout: (...args) => globalThis.setTimeout(...args),
  clearTimeout: (...args) => globalThis.clearTimeout(...args),
};
const auth = { loading: false, login: async () => {}, clock: loginClock };
globalThis.__scmuLoginFixture = auth;
const server = await createServer({
  root, configFile: false, envFile: false, cacheDir: path.join(scratch, 'vite'),
  appType: 'custom', esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true, entries: [] },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'isolated-login-auth-boundary', enforce: 'pre',
    resolveId(source) {
      if (source.includes('AuthContext')) return '\0login-auth-fixture';
      if (/api\/client(?:\.|$)/.test(source)) throw new Error('Live API client forbidden in login fixture');
    },
    load(id) { if (id === '\0login-auth-fixture') return 'export const useAuth = () => globalThis.__scmuLoginFixture;'; },
    transform(code, id) {
      if (id.split('?')[0].replaceAll('\\', '/') !== path.join(root, 'src/pages/Login.jsx').replaceAll('\\', '/')) return;
      // Lexical dependency injection at the module boundary, not callback/source matching.
      // The mounted component still runs its real effect, state updates and cleanup.
      return { code: `const setTimeout = (...args) => globalThis.__scmuLoginFixture.clock.setTimeout(...args);
const clearTimeout = (...args) => globalThis.__scmuLoginFixture.clock.clearTimeout(...args);
${code}`, map: null };
    },
  }],
});
let mounted;
let language;
let location;
let checks = 0;
const text = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node ? text(node.children) : '';
const expect = (condition, message) => { assert.ok(condition, message); checks++; };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
try {
  const { default: Login } = await server.ssrLoadModule('/src/pages/Login.jsx');
  const { LanguageProvider, useLanguage } = await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
  function Probe() { language = useLanguage(); location = useLocation(); return null; }
  async function mount(savedLanguage = 'en') {
    if (mounted) await act(async () => mounted.unmount());
    store.set('scmu_language', savedLanguage);
    await act(async () => {
      mounted = create(React.createElement(LanguageProvider, null,
        React.createElement(MemoryRouter, { initialEntries: ['/login'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
          React.createElement(Probe), React.createElement(Login))));
    });
  }
  const button = () => mounted.root.findByProps({ type: 'submit' });
  const submit = () => mounted.root.findByType('form').props.onSubmit({ preventDefault() {} });
  let fixtureRender = 0;
  const refresh = async () => act(async () => {
    // Auth fixture changes need a provider-like rerender before exercising its consumers.
    mounted.update(React.createElement(LanguageProvider, { fixtureRender: ++fixtureRender },
      React.createElement(MemoryRouter, { initialEntries: ['/login'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
        React.createElement(Probe), React.createElement(Login))));
  });
  const fill = async () => act(async () => {
    mounted.root.findByProps({ id: 'email' }).props.onChange({ target: { value: 'fixture@example.invalid' } });
    mounted.root.findByProps({ id: 'password' }).props.onChange({ target: { value: 'fixture-only-not-an-account' } });
  });
  for (const saved of ['en', 'id']) {
    await mount(saved);
    expect(text(mounted.root.findByType('h1')).includes('Masuk'), `Login stays Indonesian with saved ${saved}`);
    expect(mounted.root.findAllByType('select').length === 0, 'Login has no language selector');
    expect(!/Your freight|Fully synced|RFQ|Live Tracking|Fleet Management|Invoice Reconciliation|Akun demo|Demo credentials/.test(text(mounted.toJSON())), 'Retired marketing and demo-account display are absent');
    const branding = mounted.root.findAll(node => typeof node.type === 'string' && node.props['aria-label'] === 'SCMU Sistem Manajemen');
    expect(branding.length === 2, 'Desktop and mobile keep the same scoped login branding');
    for (const brand of branding) {
      expect(text(brand) === 'SCMU Sistem Manajemen', 'Brand contains only exact product name');
      expect(brand.findByType('img').props.src === '/scmu-logo.svg?v=20261020', 'Existing logo asset is retained');
    }
    expect(mounted.root.findAll(node => node.type === 'div' && node.props.lang === 'id').length === 1, 'Login has Indonesian language semantics');
    expect(language.language === saved && store.get('scmu_language') === saved, 'App language preference remains unchanged');
    for (const [id, type, autocomplete] of [['email', 'email', 'username'], ['password', 'password', 'current-password']]) {
      const input = mounted.root.findByProps({ id });
      expect(input.props.required && input.props.type === type && input.props.autoComplete === autocomplete, `${id} validation and autocomplete retained`);
      expect(mounted.root.findAll(node => node.type === 'label' && node.props.htmlFor === id).length === 1, `${id} accessible label retained`);
    }
  }
  expect(storageWrites.length === 0, 'Login does not overwrite any saved app preferences');
  await act(async () => language.setLanguage('en'));
  expect(language.language === 'en' && language.t('Sign in') === 'Sign in', 'English support still works outside login');
  expect(text(mounted.root.findByType('h1')) === 'Masuk', 'Changing outer app language cannot translate login');

  await fill();
  let calls = 0;
  let request = deferred();
  auth.login = () => { calls++; return request.promise; };
  await refresh();
  let first, duplicate;
  await act(async () => { first = submit(); duplicate = submit(); });
  assert.equal(calls, 1, 'Immediate double submit sends only one login request'); checks++;
  expect(button().props.disabled === true, 'Pending login disables submit');
  expect(button().props['aria-label'] === 'Sedang masuk', 'Loading action has an Indonesian accessible name');
  await act(async () => { request.reject({ response: { status: 401, data: { message: 'Invalid credentials' } } }); await Promise.all([first, duplicate]); });
  expect(text(mounted.toJSON()).includes(language.t('Invalid credentials')) || text(mounted.toJSON()).includes('Email atau kata sandi salah'), 'Server credential error is preserved');
  expect(button().props.disabled === false, 'Failure allows intentional retry');
  expect(location.pathname === '/login', 'Failure does not navigate');

  auth.login = async () => { throw new Error('fixture network failure'); };
  await refresh();
  await act(async () => { await submit(); });
  expect(text(mounted.toJSON()).includes('Gagal masuk. Periksa email dan kata sandi Anda.'), 'Fallback error stays Indonesian under saved English');
  expect(mounted.root.findAllByProps({ role: 'alert' }).length === 1, 'Login errors are announced');

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const originalClock = { ...loginClock };
  const timers = new Map();
  const noise = [];
  let timerId = 0;
  loginClock.setTimeout = (fn, delay, ...args) => {
    expect(delay === 1000, 'Countdown ticks once per second');
    const id = { loginTimer: ++timerId };
    timers.set(id, () => fn(...args));
    return id;
  };
  loginClock.clearTimeout = id => timers.delete(id);
  const addUnrelatedTimer = () => {
    // Same delay as Vite's FSWatcher._throttle: it must not enter Login's queue.
    const id = globalThis.setTimeout(() => {}, 1000);
    noise.push(id);
    expect(!timers.has(id), 'Unrelated one-second timers stay outside the countdown scheduler');
  };
  try {
    addUnrelatedTimer();
    expect(timers.size === 0, 'No Login countdown is scheduled before a rate limit');
    auth.login = async () => { calls++; throw { response: { status: 429, headers: { 'retry-after': '2' }, data: { message: 'Terlalu banyak percobaan. Coba lagi nanti.' } } }; };
    await refresh();
    await act(async () => { await submit(); });
    expect(text(button()).includes('Coba lagi dalam 2 detik') && button().props.disabled, 'Rate limit locks submit and shows Indonesian countdown');
    const limitedCalls = calls;
    await act(async () => { await submit(); });
    expect(calls === limitedCalls, 'Rate limit blocks retained submit handlers');
    for (const remaining of [1, 0]) {
      addUnrelatedTimer();
      expect(timers.size === 1, 'Exactly one Login-owned countdown tick is pending');
      const [id, tick] = timers.entries().next().value;
      timers.delete(id);
      await act(async () => tick());
      expect(remaining ? button().props.disabled && text(button()).includes(`Coba lagi dalam ${remaining} detik`) : !button().props.disabled && text(button()).includes('Masuk'), 'Countdown updates and unlocks only when finished');
    }
    expect(timers.size === 0 && timerId === 2, 'Countdown schedules exactly two ticks and stops at zero');
    expect(calls === limitedCalls, 'Countdown never automatically retries login');
    expect(globalThis.setTimeout === originalSetTimeout && globalThis.clearTimeout === originalClearTimeout, 'Process timers remain untouched');
  } finally {
    for (const id of noise) originalClearTimeout(id);
    Object.assign(loginClock, originalClock);
  }
  auth.loading = true;
  await act(async () => mounted.update(React.createElement(LanguageProvider, null,
    React.createElement(MemoryRouter, { initialEntries: ['/login'], future: { v7_startTransition: true, v7_relativeSplatPath: true } }, React.createElement(Probe), React.createElement(Login)))));
  const beforeLoadingCalls = calls;
  await act(async () => { await submit(); });
  expect(button().props.disabled && calls === beforeLoadingCalls, 'Auth-provider loading still blocks submit');
  auth.loading = false;
  await mount('en');
  await fill();
  let received;
  auth.login = async (...args) => { received = args; };
  await refresh();
  await act(async () => { await submit(); });
  expect(received?.[0] === 'fixture@example.invalid' && received?.[1] === 'fixture-only-not-an-account', 'Entered values reach only the isolated auth boundary');
  expect(location.pathname === '/', 'Successful fixture login preserves dashboard navigation');
  if (process.argv.includes('--browser')) {
    await server.close();
    const { checkPage } = await import('./browser-check.mjs');
    const output = path.join(tmpdir(), 'scmu-login-simplification-evidence');
    await mkdir(output, { recursive: true });
    const fixtureId = path.join(root, '__login-fixture.jsx').replaceAll('\\', '/');
    const entry = `import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {MemoryRouter} from 'react-router-dom';
      import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
      import Login from '/src/pages/Login.jsx';
      import '/src/index.css';
      localStorage.setItem('scmu_language', new URLSearchParams(location.search).get('saved'));
      let calls=0;
      globalThis.__scmuLoginFixture={loading:false,login:async()=>{calls++;throw {response:{status:401,data:{message:'Invalid credentials'}}};}};
      createRoot(document.getElementById('root')).render(<LanguageProvider><MemoryRouter future={{v7_startTransition:true,v7_relativeSplatPath:true}}><Login/></MemoryRouter></LanguageProvider>);
      const checks=[],check=(ok,msg)=>{if(!ok)throw Error(msg);checks.push(msg);},pause=()=>new Promise(r=>setTimeout(r,30));
      (async()=>{try{
        for(let i=0;i<200&&!document.querySelector('form');i++)await pause();
        check(document.querySelector('h1')?.textContent==='Masuk','Indonesian login under saved browser language');
        check(!document.querySelector('select'),'No language selector');
        check(!/RFQ|Akun demo|Demo credentials|Your freight/.test(document.body.textContent),'No retired marketing or demo display');
        const brands=[...document.querySelectorAll('[aria-label="SCMU Sistem Manajemen"]')].filter(e=>e.getBoundingClientRect().width>0);
        check(brands.length===1&&brands[0].textContent==='SCMU Sistem Manajemen','Exactly one visible logo and exact product name');
        const image=brands[0].querySelector('img');await image.decode();check(image.naturalWidth>0,'Existing logo loads');
        check(document.documentElement.scrollWidth<=innerWidth,'No horizontal overflow');
        for(const e of [brands[0],document.querySelector('form'),document.querySelector('button[type=submit]')]){const r=e.getBoundingClientRect();check(r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,'Primary content contained');}
        const form=document.querySelector('form');check(!form.checkValidity(),'Empty required fields reject submission');
        form.requestSubmit();await pause();check(calls===0,'Native validation prevents auth callback');
        const set=(id,value)=>{const el=document.getElementById(id);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));};
        set('email','fixture@example.invalid');set('password','fixture-only-not-an-account');await pause();
        form.requestSubmit();form.requestSubmit();
        for(let i=0;i<200&&!document.querySelector('[role=alert]');i++)await pause();
        check(calls===1,'Rapid browser submits are single flight');
        check(document.querySelector('[role=alert]')?.textContent.includes('Email atau kata sandi salah'),'Server error remains Indonesian');
        check(localStorage.getItem('scmu_language')===new URLSearchParams(location.search).get('saved'),'Saved app preference preserved');
        const name=document.querySelector('h1'),label=document.querySelector('label'),button=document.querySelector('button[type=submit]');
        check(parseFloat(getComputedStyle(name).fontSize)>parseFloat(getComputedStyle(label).fontSize),'Heading and labels have distinct type scale');
        check(parseFloat(getComputedStyle(document.querySelector('form')).marginTop)>=0&&button.getBoundingClientRect().height>=40,'Usable form spacing and action height');
        document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));
      }catch(e){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,checks,error:e.stack}));}})();`;
    const browserServer = await createServer({
      root, configFile: false, envFile: false, cacheDir: path.join(scratch, 'browser-vite'),
      esbuild: { jsx: 'automatic' }, optimizeDeps: { noDiscovery: true, entries: [], include: ['react', 'react-dom/client', 'react-router-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'] },
      server: { middlewareMode: true, hmr: false }, appType: 'custom',
      plugins: [{
        name: 'isolated-login-browser', enforce: 'pre',
        resolveId(id) {
          if (id === '/__login-fixture.jsx') return fixtureId;
          if (id.includes('AuthContext')) return '\0login-browser-auth';
          if (/api\/client(?:\.|$)/.test(id)) return '\0login-browser-denied-api';
        },
        load(id) {
          if (id.replaceAll('\\', '/') === fixtureId) return entry;
          if (id === '\0login-browser-auth') return 'export const useAuth = () => globalThis.__scmuLoginFixture;';
          if (id === '\0login-browser-denied-api') return 'throw new Error("Live API client forbidden in isolated fixture"); export default {};';
        },
      }],
    });
    const { createServer: createHTTPServer } = await import('node:http');
    const http = createHTTPServer(async (req, res) => {
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'");
      if (/^\/(?:api|uploads)(?:\/|$)/.test(req.url)) { res.statusCode = 403; res.end('Isolated fixture'); return; }
      if (req.url.startsWith('/__login-fixture.html')) {
        res.setHeader('Content-Type', 'text/html');
        res.end(await browserServer.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__login-fixture.jsx"></script></body></html>'));
      } else browserServer.middlewares(req, res);
    });
    await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
    try {
      for (const width of [1440, 390]) for (const saved of ['en', 'id']) {
        const screenshot = path.join(output, `${saved}-${width}.png`);
        const result = await checkPage({ chrome: process.env.SCMU_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', output, width, height: 1000, url: `http://127.0.0.1:${http.address().port}/__login-fixture.html?saved=${saved}`, screenshot, setupScript: `addEventListener('error',e=>document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:e.message+' '+e.filename+':'+e.lineno})));addEventListener('unhandledrejection',e=>document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:String(e.reason)})));` });
        assert.ok(result.ok, `${saved}/${width}: ${result.error}`);
        console.log(JSON.stringify({ browser: 'PASS', saved, width, checks: result.checks.length, screenshot }));
      }
    } finally { await new Promise(resolve => http.close(resolve)); await browserServer.close(); }
  }
  assert.deepEqual(await fingerprint(), before, 'Source changed during verification; rerun on stable files');
  console.log(JSON.stringify({ result: 'PASS', checks, fixture: 'mounted React renderer; saved EN/ID; mocked auth only', sha256: before }));
} finally {
  if (mounted) await act(async () => mounted.unmount());
  await server.close();
  process.chdir(previousDirectory);
  await rm(scratch, { recursive: true, force: true });
  globalThis.window = originalWindow;
  globalThis.document = originalDocument;
  delete globalThis.__scmuLoginFixture;
}
