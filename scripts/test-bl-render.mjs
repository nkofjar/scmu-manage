import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
process.env.NODE_ENV = 'production';
const React = require('react'); const { renderToStaticMarkup } = require('react-dom/server'); const { MemoryRouter } = require('react-router-dom'); const { createServer } = require('vite');
const store = new Map(); globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key,value) => store.set(key,value), removeItem: key => store.delete(key) }; globalThis.window = { localStorage };
const server = await createServer({ root:fileURLToPath(new URL('../frontend',import.meta.url)),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom' });
try {
 const { LanguageProvider } = await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'); const { AuthProvider } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const render = (node,language='en',role='ADMIN',entry='/bl-register') => { store.set('scmu_user',JSON.stringify({id:'test-user',name:'Test',role})); return renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{initialEntries:[entry]},React.createElement(AuthProvider,null,node)))); };
 const loaded = await server.ssrLoadModule('/src/pages/Shipments/Journeys.jsx');
 assert.equal(typeof loaded.default,'function','Mounted shipment register must exist');
 for(const [language,texts] of [['en',['Shipments','Add shipment','Search vessel, voyage or B/L','Period','Active and archived','Export']],['id',['Pengiriman','Tambah pengiriman','Cari kapal, voyage, atau B/L','Periode','Aktif dan arsip','Ekspor']]]) {
  const html=render(React.createElement(loaded.default),language); for(const text of texts) assert.ok(html.includes(text),`Register ${language}: missing ${text}`);
  assert.ok(!html.includes('Recent Shipments')); assert.ok(html.includes('href="/bl-register/trash"'));

 }
 const detail = await server.ssrLoadModule('/src/pages/BL/BLDetail.jsx');
 assert.equal(typeof detail.RegisterForm,'function','Register form must exist');
 for(const [language,copy] of [['en',['B/L number','Shipper','Consignee','Date out','Unconfirmed','Add container','Save shipment']],['id',['Nomor B/L','Pengirim','Penerima','Tanggal keluar','Belum dikonfirmasi','Tambah kontainer','Simpan pengiriman']]]) {
  const html=render(React.createElement(detail.RegisterForm),language); for(const text of copy) assert.ok(html.includes(text),`Form ${language}: missing ${text}`);
  assert.ok(!html.includes('customerId')); assert.ok(!html.includes('quotationId'));
  assert.match(html,/<option value="UNCONFIRMED" selected="">/,'Unconfirmed date meaning remains the explicit default');
 }
 const revisionForm=render(React.createElement(detail.RegisterForm,{initial:{id:'reviewed-bill',billNumber:'BL-REVIEWED',version:2,approvedSnapshot:{},register:{},containers:[]}}));assert.ok(revisionForm.includes('Revision note'),'Reviewed BL identity edits must allow the required revision note');
 const view = await server.ssrLoadModule('/src/pages/BL/BLWorkspace.jsx');
 assert.equal(typeof view.default,'function','BL detail workspace must exist');
 const bill={id:'bl-test',journeyId:'journey-test',billNumber:'BL-TEST',version:3,register:{},containers:[],financials:{receivable:'0'}};
 for(const language of ['id','en']){
  const html=render(React.createElement(view.default,{bill}),language);
  for(const text of language==='en'?['Summary &amp; B/Ls','Packing List','Costs &amp; History','BL-TEST']:['Ringkasan &amp; B/L','Packing List','Biaya &amp; Riwayat','BL-TEST'])assert.ok(html.includes(text),`Workspace ${language}: missing ${text}`);
  assert.ok(html.includes('href="/shipments/journey-test"'),'B/L scope links to its owning mounted shipment');
  assert.ok(html.includes('data-bl-scope="true"'));
  assert.ok(html.includes('role="tablist"')&&html.includes('aria-selected="true"'),'Current workspace section remains selected');
  const history=render(React.createElement(view.default,{bill}),language,'ADMIN','/bl-register/bl-test?tab=history');
  assert.ok(history.includes('Riwayat perubahan'),'History state remains reachable');
  for(const text of language==='en'?['Date','Action','User','Details']:['Tanggal','Tindakan','Pengguna','Rincian'])assert.ok(history.includes(text),`History ${language}: missing ${text}`);
 }
 const {default:Bonrates}=await server.ssrLoadModule('/src/pages/BL/BillDriverOperations.jsx');
 const {BonrateValueSummary}=await server.ssrLoadModule('/src/pages/BL/BonratePricingFields.jsx');
 for(const language of ['id','en']){
  assert.ok(render(React.createElement(Bonrates,{bill}),language).includes('Bonrate untuk B/L ini'));
  const work={economicPurpose:'COMPANY_REVENUE',cargoCategory:'MIXED',rateType:'RB',tariffRegion:'Dalam kota',revenueSnapshot:{pricingStatus:'PRICED',amount:'125000',unitPrice:'125000',quantity:1,unit:'RIT',currency:'IDR'}};
  const summary=render(React.createElement(BonrateValueSummary,{work}),language);
  for(const text of language==='en'?['Company service revenue','Service calculation type']:['Pendapatan layanan perusahaan','Jenis perhitungan layanan'])assert.ok(summary.includes(text),`Bonrate ${language}: missing ${text}`);
  assert.ok(!summary.includes(language==='en'?'Driver wage':'Upah sopir'),'New company-service value is not presented as a wage');
  const missingRevenue=render(React.createElement(BonrateValueSummary,{work:{...work,revenueSnapshot:null,wageSnapshot:{pricingStatus:'PRICED',amount:'999999',currency:'IDR'}}}),language);
  assert.ok(missingRevenue.includes(language==='en'?'Not determined':'Belum ditentukan'),'Missing authoritative revenue remains unresolved, without wage fallback');
  const legacy=render(React.createElement(BonrateValueSummary,{work:{...work,economicPurpose:undefined,wageSnapshot:work.revenueSnapshot}}),language);
  assert.ok(legacy.includes(language==='en'?'Driver wage':'Upah sopir'),'Historical unmarked work retains wage semantics');
  assert.ok(!legacy.includes(language==='en'?'Company service revenue':'Pendapatan layanan perusahaan'));
 }
 const {default:Tariffs}=await server.ssrLoadModule('/src/pages/BL/JPTTariffs.jsx');
 for(const language of ['id','en']){
  const add=language==='en'?'Add shipping route':'Tambah rute pengiriman';
  for(const role of ['ADMIN','SUPER_ADMIN'])assert.ok(render(React.createElement(Tariffs),language,role).includes(add),`${role} can manage shipping rates`);
  const readonly=render(React.createElement(Tariffs),language,'STAFF');
  assert.ok(!readonly.includes(add),'Non-admin shipping routes remain read-only');
  assert.ok(readonly.includes('Hanya baca. Administrator dapat mengubah tarif.'));
  assert.equal(store.get('scmu_user'),undefined,'Unsupported role is not retained as an authenticated user');
 }
 const {default:ShippingRouteForm}=await server.ssrLoadModule('/src/pages/Masters/ShippingRouteForm.jsx');
 for(const language of ['id','en']){
  const form=render(React.createElement(ShippingRouteForm,{onSaved:()=>{},onCancel:()=>{}}),language);
  for(const text of language==='en'?['Destination','Price','Cargo type','Tariff unit','Save']:['Tujuan','Harga','Jenis muatan','Satuan tarif','Simpan'])assert.ok(form.includes(text),`Shipping route form ${language}: missing ${text}`);
  for(const value of ['RB','RBS','RK','TONASE','RIT','SAK','TON'])assert.ok(form.includes(`value="${value}"`),`Active tariff choice ${value}`);
  assert.ok(!form.includes('VAT rate')&&!form.includes('Confirmation required'),'Active service pricing uses the simplified tax-free form');
 }
 console.log('PASS: bilingual mounted shipment register, B/L identity/revision/sections/history, Bonrate company-service pricing, role-gated shipping routes and active cargo/unit form.');
} finally { await server.close(); delete globalThis.window; delete globalThis.localStorage; }
