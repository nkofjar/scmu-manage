import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
process.env.NODE_ENV='production';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({name:'Admin',role:'SUPER_ADMIN'}):null,setItem(){}};
globalThis.window={localStorage};
const server=await createServer({root:fileURLToPath(new URL('../frontend',import.meta.url)),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom'});
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx'),{default:Sidebar}=await server.ssrLoadModule('/src/components/Layout/Sidebar.jsx');
 const render=node=>renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,node))));
 const sidebar=render(React.createElement(Sidebar));
 assert(!sidebar.includes('href="/delivery-routes"'),'retire standalone delivery menu');
 assert(sidebar.includes('href="/operating-costs"'),'cost catalog has its own menu');
 assert(sidebar.includes('href="/shipping-routes"'),'shipping route catalog has its own master menu');
 assert(!sidebar.includes('href="/tariffs"')&&!sidebar.includes('<details')&&!sidebar.includes('Tarif &amp; Biaya'),'retired tariff group and submenus are absent');
 assert(sidebar.indexOf('Master Data')<sidebar.indexOf('href="/shipping-routes"'),'routes belong under Master Data');
 assert(sidebar.indexOf('Master Data')<sidebar.indexOf('href="/operating-costs"'),'costs belong under Master Data');
 assert(sidebar.includes('Rute pengiriman')&&sidebar.includes('Jenis biaya operasional'));
 for(const language of ['id','en'])for(const url of ['/shipping-routes','/operating-costs']){
  const menu=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{initialEntries:[url]},React.createElement(AuthProvider,null,React.createElement(Sidebar)))));
  assert(!menu.includes('<details'),'master catalog links have no parent submenu');
  assert(menu.includes('aria-current="page"'),'standalone catalog link marks the current page');
  assert(menu.includes(language==='id'?'Jenis biaya operasional':'Operating cost type'));
 }
 const {default:Tariffs}=await server.ssrLoadModule('/src/pages/BL/JPTTariffs.jsx');
 for(const language of ['id','en'])for(const url of ['/tariffs','/tariffs?tab=costs','/tariffs?tab=schemes']){
  const catalog=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{initialEntries:[url]},React.createElement(AuthProvider,null,React.createElement(Tariffs)))));
  assert(!catalog.includes('Skema RB/RK')&&!catalog.includes('RB/RK schemes'),'scheme navigation removed in '+language+' '+url);
  assert(!catalog.includes('data-driver-schemes'),'legacy scheme URL cannot reopen retired manager');
  assert(catalog.includes(language==='id'?'Rute pengiriman':'Shipping routes'));
  assert(catalog.includes(language==='id'?'Tarif pendapatan layanan perusahaan':'Company service revenue tariffs'),'legacy catalog URLs retain the company-revenue purpose in '+language);
  assert(!/Driver wages paid by|company to driver|Upah sopir yang dibayar|perusahaan kepada sopir/.test(catalog),'legacy URLs cannot restore misleading company-to-driver wage instructions');
  assert(!catalog.includes('aria-label="'+(language==='id'?'Bagian tarif':'Rate sections')+'"'),'standalone page has no tabs');
 }
 const {default:Form}=await server.ssrLoadModule('/src/pages/BL/RegisterForm.jsx');
 const bill={id:'old',version:3,registerAmount:'125.50',register:{reference1:'INTERNAL',reference2:'INVOICE',billingStatus:'PAID',pph23Applicable:true,additionalDate1:'2026-01-01',additionalDate2:'2026-01-20',additionalNotes:'Keep historical note'}};
 const html=render(React.createElement(Form,{initial:bill}));
 assert(!html.includes('data-register-billing'),'retired register billing editor stays absent');
 assert(!html.includes('Tagihan register'));
 const {registerPayload}=await import('../frontend/src/pages/BL/registerModel.mjs');
 const payload=registerPayload({...bill,notes:'Unrelated correction'});
 for(const key of Object.keys(bill.register))assert.deepEqual(payload.register[key],bill.register[key],'retired historical '+key+' survives unrelated save');
 assert.equal(payload.registerAmount,'125.50');
 console.log('PASS unified tariff navigation, removed register billing controls, historical financial payload retained');
}finally{await server.close();delete globalThis.window;delete globalThis.localStorage;}
