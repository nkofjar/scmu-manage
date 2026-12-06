import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import path from 'node:path';
process.env.NODE_ENV='production';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
globalThis.localStorage={getItem:()=>null,setItem:()=>{}};
globalThis.window={localStorage};
const server=await createServer({configFile:false,envFile:false,esbuild:{jsx:'automatic'},cacheDir:path.join(homedir(),'AppData/Local/hermes/cache/scratch/bl-detail-simplification-vite'),root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom',plugins:[{name:'deny-live-api',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source.replaceAll('\\','/')))return '\0no-live-api';},load(id){if(id==='\0no-live-api')return 'export default new Proxy({}, {get:()=>()=>{throw Error("Live API forbidden in SSR fixture")}});';}}]});
try {
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Workspace}=await server.ssrLoadModule('/src/pages/BL/BLWorkspace.jsx');
 const bill={id:'a',version:1,billNumber:'BL-A',journeyId:'j',containers:[{number:'CONT-A',size:'20',seal:'SEAL-A'}],register:{},files:[]};
 const render=(tab='summary',currentBill=bill,language='id')=>renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{initialEntries:[`/bl-register/a?tab=${tab}`]},React.createElement(Workspace,{bill:currentBill}))));
 const html=render();
 assert(html.includes('Ringkasan B/L'),'B/L summary has its own explicit heading');
 assert(!html.includes('Ringkasan &amp; B/L'),'No mixed vessel/B/L summary terminology');
 assert(html.includes('<h1>BL-A</h1>'),'B/L number owns the page title');
 const linkedSummary=render('summary',{...bill,vesselId:'v',vesselName:'SHIP',voyageNumber:'V1'});
 assert(linkedSummary.includes('href="/shipments/j?tab=bills"'),'Summary breadcrumb resolves the actual owning journey B/L list rather than a filtered register');
 assert(!linkedSummary.includes('href="/bl-register?vesselId='),'An associated bill never substitutes a vessel filter for its parent route');
 assert.equal((html.match(/role="tab"/g)||[]).length,3,'B/L has three primary tabs; PL management belongs to the vessel B/L table');
 for(const tab of ['summary','checks','matching']) {
  const page=render(tab);
  assert(page.includes('data-bl-summary'),'legacy '+tab+' links keep summary accessible');
  assert(!page.includes('data-register-documents'),'Summary has no file managers');
  assert(!page.includes('Dokumen pendukung pengiriman'),'Summary has no generic supporting section');
  assert(page.includes('data-port-deadlines'),'port deadlines mount immediately on '+tab);
  assert(!page.includes('<details'),'port deadlines cannot be collapsed on '+tab);
  assert(!page.includes('Memuat ruang kerja'),'linked BL does not mount the old editable deadline workspace on '+tab);
  assert(!page.includes('type="date"'),'linked BL has no editable date fields on '+tab);
  assert(page.includes('/shipments/j'),'linked BL points to the owning voyage on '+tab);
 }
 for(const tab of ['documents','summary&supporting=1']) {
  const page=render(tab);
  assert(!page.includes('data-bl-summary'),'Legacy document destinations open Costs instead of rebuilding a summary document section');
  assert(!page.includes('data-document-area="FINANCE"'),'Legacy links cannot restore the retired tax document panel');
  assert(!page.includes('Unggah B/L'),'No B/L upload duplicated in legacy destinations');
 }
 console.log('PASS three B/L tabs, no summary document managers, legacy finance destinations and retained deadlines');
 const {default:Summary}=await server.ssrLoadModule('/src/pages/BL/BLSummary.jsx');
 const summaryBill={...bill,shipperName:'SENDER-A',consigneeName:'RECIPIENT-A',notifyPartyName:'NOTIFY-A',portOfLoading:'ORIGIN-A',portOfDischarge:'DESTINATION-A',grossWeightKg:0,register:{partyName:'VENDOR-A',cargoDescription:'CARGO-A',reference2:'INVOICE-A'},notes:'NOTE-A'};
 const summary=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(Summary,{bill:summaryBill}))));
 for(const heading of ['Tagihan register','Dokumen pengiriman','Tindakan berikutnya','Kelengkapan berkas','Transkripsi Packing List'])assert(!summary.includes(heading),'Summary no longer duplicates '+heading);
 for(const value of ['BL-A','SENDER-A','RECIPIENT-A','NOTIFY-A','VENDOR-A','ORIGIN-A','DESTINATION-A','CONT-A','SEAL-A'])assert(summary.includes(value),'Summary retains '+value);
 assert(!summary.includes('data-bill-driver-operations'),'Summary does not duplicate the Bonrate manager');
 assert(summary.includes('Total Bonrate Sopir')&&summary.includes('Total Serah Terima'),'Summary exposes counts only');
 for(const language of ['id','en']) {
  const before=structuredClone(summaryBill);
  const page=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Summary,{bill:summaryBill}))));
  assert(!page.includes('bl-extra'),'Summary removes the entire additional cargo panel in '+language);
  assert(!page.includes('<details'),'Summary has no folded cargo panel in '+language);
  for(const value of ['CARGO-A','NOTE-A','Muatan dan catatan tambahan','Cargo and additional notes'])assert(!page.includes(value),'Summary hides '+value+' in '+language);
  assert.deepEqual(summaryBill,before,'Presentation removal never mutates stored B/L metadata');
 }
 const {registerPayload}=await server.ssrLoadModule('/src/pages/BL/registerModel.mjs');
 const payload=registerPayload(summaryBill);
 assert.equal(payload.register.cargoDescription,'CARGO-A');assert.equal(payload.notes,'NOTE-A');assert.equal(payload.grossWeightKg,0,'Editing retains hidden summary metadata including known zero');
 const {default:RegisterForm}=await server.ssrLoadModule('/src/pages/BL/RegisterForm.jsx');
 const form=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(RegisterForm,{initial:summaryBill}))));
 for(const value of ['Uraian barang','Berat kotor (kg)','Muatan dan catatan tambahan','CARGO-A','NOTE-A','Aturan dokumen mitra'])assert(!form.includes(value),'Edit B/L omits retired control '+value);
 for(const value of ['Identitas pengiriman','Tanggal pengiriman','Kontainer dalam B/L','CONT-A','SEAL-A'])assert(form.includes(value),'Edit B/L retains '+value);
 assert(!summary.includes('INVOICE-A'),'Billing metadata belongs only in Costs');
 const costs=render('costs');assert(!costs.includes('Tagihan register'),'Retired billing section is removed from Costs');
 assert(!costs.includes('Dokumen transaksi &amp; pajak'),'Retired tax section is removed from Costs');
 assert(costs.includes('data-operational-costs'),'Costs remain available without retired sections');
 for(const language of ['id','en'])for(const tab of ['costs','history','documents','summary&supporting=1']) {
  const page=render(tab,bill,language);
  assert(!page.includes('data-tariff-estimator'),'Revenue estimator is absent from costs/history and legacy entry points in '+language);
  assert(!page.includes('Tarif pendapatan'),'Revenue panel heading is removed');
  assert(page.includes('class="bl-subtabs"'),'Cost/history navigation remains reachable in '+language);
  if(tab!=='history')assert(page.includes('data-operational-costs'),'Operational expense panel remains reachable');
 }
 console.log('PASS concise identity/route/parties and containers; cargo panel removed bilingually; edit form and persisted metadata retained');
 const {default:Progress}=await server.ssrLoadModule('/src/pages/BL/ShipmentProgress.jsx');
 const progress=renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(Progress,{bill:{workflow:{documents:'COMPLETE',sourcePrepared:true,field:'IN_PROGRESS'}}})));
 assert(progress.startsWith('<p '),'Global shipment progress is one compact status line, not three cards');
 assert(progress.includes('role="status"'),'Progress remains accessible as a status');
 for(const value of ['Dokumen utama','Lengkap sesuai kebutuhan','Rincian Packing List','Sudah diperiksa admin','Pekerjaan lapangan','Berjalan'])assert(progress.includes(value),'Compact progress retains '+value);
 assert(!progress.includes('class="card'),'No duplicate progress cards');
 assert.equal(renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(Progress,{bill:{}}))),'','Missing workflow remains absent');
 console.log('PASS one-line accessible shipment progress retaining all workflow states');
 assert(!/<input[^>]*type="file"/.test(html),'No upload form on summary');
 assert(!html.includes('Unggah B/L'),'No B/L upload in detail summary');
 for(const state of [{archived:true},{deleted:true,trash:{reason:'Read only'}}]) {
  const page=render('summary&supporting=1&edit=1',{...bill,...state,workflow:{documents:'COMPLETE',field:'COMPLETED'}});
  assert(!page.includes('Unggah B/L'),'Archived/deleted details do not restore B/L upload');
  assert(!page.includes('data-document-area="FINANCE"'),'Archived/deleted links do not restore the retired panel');
  assert(!page.includes('role="dialog"'),'Archived/deleted edit links cannot open editor');
  if(state.deleted)assert(!page.includes('data-shipment-progress'),'Deleted B/L hides operational progress');
 }
 console.log('PASS removed B/L upload and archived/deleted read-only restrictions');
 const standalone=render('summary',{...bill,journeyId:null,archived:true});
 assert(standalone.includes('Berkas lama B/L tanpa pengiriman'),'Standalone archived bills retain secondary read-only file access');
 assert(!standalone.includes('data-register-documents'),'Standalone fallback is not a restored generic summary manager');
} finally {await server.close();delete globalThis.window;delete globalThis.localStorage;}
