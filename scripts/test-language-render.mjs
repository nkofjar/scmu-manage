import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
process.env.NODE_ENV = 'production';
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { MemoryRouter } = require('react-router-dom');
const { createServer } = require('vite');
const frontendRoot = fileURLToPath(new URL('../frontend', import.meta.url));
const store = new Map();
globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
globalThis.window = { localStorage: globalThis.localStorage };

const server = await createServer({ root: frontendRoot, envFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const { LanguageProvider } = await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
  const { AuthProvider } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
  const { StatusBadge } = await server.ssrLoadModule('/src/components/common/index.jsx');
  const checks = [
    ['/src/pages/Shipments/Journeys.jsx', ['Pengiriman', 'Cari kapal, voyage, atau B/L', 'Tambah pengiriman', 'Periode', 'Arsip'], ['Shipments', 'Search vessel, voyage or B/L', 'Add shipment', 'Period', 'Archived']],
    ['/src/pages/Fleet/FleetDrivers.jsx', ['Kendaraan &amp; Sopir', 'Tambah kendaraan', 'Nomor plat', 'Tampilkan nonaktif'], ['Vehicles &amp; Drivers', 'Add vehicle', 'Registration number', 'Show inactive']],
    ['/src/pages/Masters/DeliveryRoutes.jsx', ['Rute pengantaran', 'Tambah rute', 'Semua', 'Nonaktif'], ['Delivery route', 'Tambah rute', 'All', 'Inactive', 'Actions']],
    ['/src/pages/Masters/OperatingCosts.jsx', ['Jenis biaya operasional', 'Tambah jenis biaya operasional'], ['Operating cost type', 'Add operating cost type']],
    ['/src/pages/BL/JPTTariffs.jsx', ['Rute pengiriman', 'Tambah rute pengiriman', 'Jenis muatan', 'Satuan tarif'], ['Shipping routes', 'Add shipping route', 'Cargo type', 'Tariff unit']],
    ['/src/pages/Login.jsx', ['Masuk', 'Alamat email', 'SCMU Sistem Manajemen'], ['Masuk', 'Alamat email', 'SCMU Sistem Manajemen']],
    ['/src/components/Layout/Sidebar.jsx', ['Dasbor', 'Pengiriman', 'Kendaraan &amp; Sopir', 'Keluar'], ['Dashboard', 'Shipments', 'Vehicles &amp; Drivers', 'Logout']],
    ['/src/pages/Settings/SettingsPage.jsx', ['Bahasa tampilan', 'Kata Sandi Baru', 'Pengaturan'], ['Display language', 'New Password', 'Settings']],
    ['/src/pages/Users/UserManagement.jsx', ['Manajemen Pengguna', 'Tambah Pengguna'], ['User Management', 'Add User']],
  ];
  store.set('scmu_user', JSON.stringify({ name: 'SCMU Demo', role: 'SUPER_ADMIN', email: 'admin@scmu.local' }));
  const render = (node, language) => renderToStaticMarkup(React.createElement(LanguageProvider, { initialLanguage: language },
    React.createElement(MemoryRouter, null, React.createElement(AuthProvider, null, node))));
  for (const [module, idTexts, enTexts] of checks) {
    const { default: Component } = await server.ssrLoadModule(module);
    for (const [language, texts] of [['id', idTexts], ['en', enTexts]]) {
      const html = render(React.createElement(Component), language);
      for (const text of texts) assert.ok(html.includes(text), `${module} [${language}] is missing ${text}`);
      if (module.includes('Login')) {
        assert.ok(!html.includes('<select') && !html.includes('data-language-toggle'), 'Login has no language selector');
        assert.ok(!html.includes('Akun demo') && !html.includes('Demo credentials'), 'Login has no demo-account box');
      }
      if (module.includes('Settings')) {
        const options = html.match(/<option\b[^>]*>/g) || [];
        assert.ok(options.some(option => option.includes(`value="${language}"`) && option.includes('selected=""')), `Selector should show ${language}`);
      }
      if (module.includes('Sidebar')) {
        assert.ok(html.includes('data-language-toggle="true"'), 'Sidebar language control is a compact globe button');
        assert.ok(!html.includes('<select'), 'Language is no longer a sidebar menu-like select');
      }
    }
  }
  const { default: Sidebar } = await server.ssrLoadModule('/src/components/Layout/Sidebar.jsx');
  const { default: UserManagement } = await server.ssrLoadModule('/src/pages/Users/UserManagement.jsx');
  store.set('scmu_user', JSON.stringify({ name: 'Admin', role: 'ADMIN' }));
  const adminNavigation = render(React.createElement(Sidebar), 'id');
  assert.ok(!adminNavigation.includes('href="/users"'));
  assert.ok(!adminNavigation.includes('href="/customers"') && !adminNavigation.includes('href="/portal"'));
  assert.ok(render(React.createElement(UserManagement), 'id').includes('hanya tersedia bagi Super Admin'));
  store.set('scmu_user', JSON.stringify({ name: 'Legacy', role: 'CUSTOMER' })); store.set('scmu_token', 'old-session');
  render(React.createElement(Sidebar), 'id');
  assert.equal(store.get('scmu_user'), undefined); assert.equal(store.get('scmu_token'), undefined);
  store.set('scmu_user', JSON.stringify({ name: 'SCMU', role: 'SUPER_ADMIN' }));
  const { default: Login } = await server.ssrLoadModule('/src/pages/Login.jsx');
  store.set('scmu_language', 'en');
  assert.ok(render(React.createElement(Login)).includes('Alamat email'), 'Login stays Indonesian despite stored English preference');
  assert.equal(store.get('scmu_language'), 'en', 'Login does not erase the language preference for the rest of the app');
  store.set('scmu_language', 'id');
  assert.ok(render(React.createElement(Login)).includes('Alamat email'), 'Login stays Indonesian with stored Indonesian preference');
  assert.ok(render(React.createElement(StatusBadge, { status: 'IN_TRANSIT' }), 'id').includes('Dalam perjalanan'));
  assert.ok(render(React.createElement(StatusBadge, { status: 'IN_TRANSIT' }), 'en').includes('In transit'));
  console.log('PASS: Indonesian/English mounted shipments, fleet/drivers, delivery routes, operating costs, shipping routes, login, navigation, settings, users, selectors, status labels, and stored language preference.');
} finally {
  await server.close();
  delete globalThis.localStorage;
  delete globalThis.window;
}
