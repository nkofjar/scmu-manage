import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const require=createRequire(new URL('../frontend/package.json',import.meta.url));process.env.NODE_ENV='production';
const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');const {MemoryRouter}=require('react-router-dom');const {createServer}=require('vite');
const store=new Map();globalThis.localStorage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};globalThis.window={localStorage};
const server=await createServer({configFile:false,envFile:false,cacheDir:path.join(scratch,'register-unified-render-vite'),esbuild:{jsx:'automatic'},root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom',plugins:[{name:'register-render-no-live-client',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.js)?$/.test(id.replaceAll('\\','/')))return '\0register-render-api';},load(id){if(id==='\0register-render-api')return 'export default new Proxy({}, {get:()=>()=>{throw Error("SSR render fixture forbids API requests");}});';}}]});
try {
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const render=(node,url='/bl-register/new',role='ADMIN')=>{store.set('scmu_user',JSON.stringify({id:'test',name:'Test',role}));return renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,{initialEntries:[url]},React.createElement(AuthProvider,null,node))));};
 const {readFile}=await import('node:fs/promises');
 const pickerSource=await readFile(new URL('../frontend/src/pages/BL/VesselPicker.jsx',import.meta.url),'utf8');
 assert(!pickerSource.includes("from '../Vessels'"),'Retained BL picker must not import the retired standalone vessel page');
 const {RegisterForm}=await server.ssrLoadModule('/src/pages/BL/BLDetail.jsx');
 const html=render(React.createElement(RegisterForm));
 for(const label of ['Vendor/JPT','Pihak penanggung jawab','Tanggal pengiriman','Kontainer dalam B/L','Simpan pengiriman'])assert.ok(html.includes(label),'Unified form missing '+label);
 for(const initial of [undefined,{id:'legacy',notes:'LEGACY-NOTES',grossWeightKg:'901.25',register:{quantity20:0,quantity21:7,quantity40:2,cargoDescription:'LEGACY-CARGO',documentPolicy:'BL_AND_PACKING',includeInPackingHeader:false}}]) {
  const editor=render(React.createElement(RegisterForm,{initial}));
  for(const label of ['Muatan dan catatan tambahan','Berat kotor (kg)','Jumlah 20','Jumlah 21','Jumlah 40','Cargo description','Aturan dokumen mitra','Dokumen dari mitra','Masukkan ke Kepala Packing List','LEGACY-NOTES','LEGACY-CARGO'])assert(!editor.includes(label),'Retired create/edit control remains: '+label);
 }
 for(const label of ['Tagihan register','Nomor internal','Nomor invoice','Tanggal invoice','Jumlah tagihan','Status tagihan'])assert(!html.includes(label),'Retired billing form still shows '+label);
 assert.equal((html.match(/<form/g)||[]).length,1,'All manual fields share a single form');
 assert.ok(!html.includes('data-bl-import'),'Manual creation must not offer a separate competing upload flow');
 const required=[...html.matchAll(/<input[^>]*required=""[^>]*>/g)].map(match=>match[0]);assert.equal(required.length,0,'Draft shipment must not require a B/L number');
 assert.ok(!html.includes('Nomor register'),'Internal register identity must not be visible');
 assert.ok(!html.includes('21 berasal dari daftar tarif'),'Retired manual quantity hint is absent');
 const {VesselEditor,VoyageEditor}=await server.ssrLoadModule('/src/pages/BL/VesselEditors.jsx');
 assert.equal(typeof VesselEditor,'function');assert.equal(typeof VoyageEditor,'function');
 assert(html.includes('Pilih master kapal')&&html.includes('Pilih voyage dan periode')&&html.includes('Tambah kapal')&&html.includes('Tambah voyage'),'Standalone retirement retains selectors and inline master creation');
 console.log('PASS unified form and extracted inline vessel/voyage editors preserve existing identity controls.');
 const {default:List,RegisterDates}=await server.ssrLoadModule('/src/pages/BL/BLRegister.jsx');
 assert.equal(typeof RegisterDates,'function','Actual list date cell must expose meaning-aware date rendering');
 for(const effectiveRegisterDates of [{departureDate:'2026-11-10',arrivalDate:'2026-11-17'},{departureDate:null,arrivalDate:null}]){
  const cell=render(React.createElement(RegisterDates,{row:{register:{departureDate:'2020-01-01',arrivalDate:'2020-01-02'},effectiveRegisterDates},locale:'id-ID'}));
  assert(!cell.includes('2020'),'Effective projection never falls back to historical child dates');
  if(effectiveRegisterDates.arrivalDate)assert(cell.includes('2026'));else assert.equal((cell.match(/—/g)||[]).length,2);
 }
 assert(render(React.createElement(RegisterDates,{row:{register:{departureDate:'2020-01-01',arrivalDate:'2020-01-02'}},locale:'id-ID'})).includes('2020'),'Legacy/document dates stay visible without effective projection');
 const list=render(React.createElement(List),'/bl-register');
 assert(list.includes('>Buat Packing List Pengiriman</button>'));assert(!list.includes('>Rekap dari B/L</button>'));
 for(const text of ['Pengiriman','Filter lainnya','Kelengkapan dokumen','Urutan','Ekspor','B/L &amp; Mitra','Kapal &amp; Voyage','Kontainer','Keluar / Masuk','Dokumen'])assert.ok(list.includes(text),'Summary list missing '+text);
 assert.ok(!list.includes('Nomor register'));assert.ok(!list.includes('Piutang'));assert.ok(list.includes('data-register-view="summary"'));assert.ok(!list.includes('data-column="registerAmount"'),'Financial detail should not crowd summary');
 assert.ok(!list.includes('data-table-toolbar'));assert.ok(!list.includes('data-column="__selection"'));assert.ok(!list.includes('>Rinci</button>'));assert.ok(!list.includes('>Kolom</button>'));
 assert.equal((list.match(/>Tambah pengiriman<\/button>/g)||[]).length,1,'Shipments has one create entry');assert.ok(!list.includes('Unggah dokumen sekaligus'));
 const trash=render(React.createElement(List,{trash:true}),'/bl-register/trash');for(const label of ['Sampah pengiriman','Tanggal dihapus','Dihapus oleh','Alasan penghapusan','Kembali ke Pengiriman'])assert(trash.includes(label),'Trash missing '+label);assert(!trash.includes('>Tambah pengiriman</button>'));assert(!trash.includes('>Rekap dari B/L</button>'));
 const {default:BLSummary}=await server.ssrLoadModule('/src/pages/BL/BLSummary.jsx');
 const summary=render(React.createElement(BLSummary,{bill:{id:'test',billNumber:'BL-DETAIL',grossWeightKg:0,notes:'NOTE-ORIGINAL',createdAt:'2026-04-01',updatedAt:'2026-04-02',register:{reference1:'REF-INTERNAL-TEST',reference2:'INV-TEST',additionalDate1:'2026-04-03',additionalDate2:'2026-04-04',quantity20:0,cargoDescription:'CARGO-TEST',additionalNotes:'NOTE-ADDITIONAL',documentPolicy:'BL_ONLY',includeInPackingHeader:false},registerAmount:'0.00'},onNavigate:()=>{}}));
 assert(summary.includes('BL-DETAIL')&&summary.includes('Kontainer dalam B/L'),'Summary keeps identity and containers');
 for(const text of ['Muatan dan catatan tambahan','Berat kotor (kg)','Informasi pencatatan','Terakhir diperbarui','NOTE-ORIGINAL','CARGO-TEST','NOTE-ADDITIONAL','Aturan dokumen mitra'])assert(!summary.includes(text),'Retired summary cargo panel still shows '+text);
 assert.equal((await server.ssrLoadModule('/src/pages/BL/BLSummary.jsx')).BillingSummary,undefined,'unused billing summary retired');
 assert(!/PPh|pph23/.test(html),'Register form must not offer retired PPh controls');
 const {default:Dashboard,RegisterOverview}=await server.ssrLoadModule('/src/pages/Dashboard.jsx');assert.equal(typeof RegisterOverview,'function');
 const activeDashboard=render(React.createElement(Dashboard),'/');
 assert(!activeDashboard.includes('/approvals')&&!activeDashboard.includes('Pengajuan menunggu direktur'),'Active dashboard must not link to retired approvals');
 assert(activeDashboard.includes('missing-documents')&&!activeDashboard.includes('pending-bons')&&activeDashboard.includes('pending-recaps'),'Dashboard retains operational task shortcuts');
 assert(!(await readFile(new URL('../frontend/src/pages/Dashboard.jsx',import.meta.url),'utf8')).includes('pendingApprovals'),'Retired approval count must not be referenced');
 const dash=render(React.createElement(RegisterOverview,{summary:{totalRegisters:12,periodRegisters:3,missingBL:2,missingPackingList:4,incompleteRegisters:5,byVessel:[{vesselName:'MV TEST',count:8}],byVoyage:[{voyageNumber:'V9',count:4}],recentRegisters:[{id:'r1',registerNumber:'REG-001',billNumber:'BL-001'}]}}),'/');
 for(const text of ['Total B/L','B/L terbaru','File B/L belum tersedia','PL perlu tindakan','MV TEST','V9','BL-001'])assert.ok(dash.includes(text),'Dashboard missing '+text);assert.ok(!dash.includes('Piutang'));
 const identityCases=[
  {vesselId:'vessel-a',voyageId:'voyage-a',vesselName:'MV SAME',voyageNumber:'V 1',expected:{vesselId:'vessel-a',voyageId:'voyage-a'}},
  {vesselId:'vessel-a',vesselName:'MV SAME',voyageNumber:'V/1 & A',expected:{vesselId:'vessel-a',voyageExact:'V/1 & A'}},
  {vesselName:'MV MANUAL & CO',voyageNumber:'V 2',expected:{vesselExact:'MV MANUAL & CO',voyageExact:'V 2'}},
  {vesselId:'vessel-a',vesselName:'MV SAME',expected:{vesselId:'vessel-a'}}
 ];
 for(const row of identityCases){
  const overview=render(React.createElement(RegisterOverview,{summary:{byVesselVoyage:[{...row,count:3}]}}),'/');
  const links=[...overview.matchAll(/href="([^"]+)"/g)].map(m=>m[1].replaceAll('&amp;','&')).filter(href=>href.includes('?'));
  assert.equal(links.length,3,'Vessel, voyage and count all drill into the same filtered shipment list');
  for(const href of links){const target=new URL(href,'http://fixture');assert.equal(target.pathname,'/bl-register');assert.deepEqual(Object.fromEntries(target.searchParams),row.expected);}
  const detail=render(React.createElement(BLSummary,{bill:{id:'identity-bl',...row}}));
  assert(!detail.includes('href="/vessels'),'B/L must not link to the retired vessel pages');
  const href=[...detail.matchAll(/href="([^"]+)"/g)].map(m=>m[1].replaceAll('&amp;','&')).find(href=>href.startsWith('/bl-register?'));
  assert(href,'Linked and manual B/L identity should open filtered shipments');
  assert.deepEqual(Object.fromEntries(new URL(href,'http://fixture').searchParams),row.expected);
  assert(detail.includes(row.vesselName.replaceAll('&','&amp;')),'Vessel snapshot remains visible');
 }
 console.log('PASS compact filter toolbar, grouped wide list and operational dashboard; linked/manual identity drilldowns.');
 const {default:RegisterDocuments}=await server.ssrLoadModule('/src/pages/BL/RegisterDocuments.jsx');
 const scopedBill={id:'scope',version:1,register:{},registerData:{},files:[],containers:[]};
 const supporting=render(React.createElement(RegisterDocuments,{bill:scopedBill}));
 assert(supporting.includes('Dokumen pendukung pengiriman'));
 for(const category of ['DRAFT','FINAL','PACKING_LIST','INTERNAL_PACKING_LIST','PACKING_HEADER','POD','DRIVER_BON'])assert(!supporting.includes(`value="${category}"`),'Reserved category offered in supporting upload '+category);
 assert(!supporting.includes('>Kelola Packing List</button>'));
 const blFiles=render(React.createElement(RegisterDocuments,{bill:scopedBill,owner:'BL'}));
 assert(blFiles.includes('value="FINAL"')&&!blFiles.includes('value="SUPPORTING"'));
 const packingFiles=render(React.createElement(RegisterDocuments,{bill:scopedBill,owner:'PACKING'}));
 assert(packingFiles.includes('value="PACKING_LIST"')&&!packingFiles.includes('value="FINAL"'));
 const {default:JourneyDocuments}=await server.ssrLoadModule('/src/pages/Shipments/JourneyDocuments.jsx');
 const journeyDocs=render(React.createElement(JourneyDocuments,{journey:{id:'j',bills:[]},onChanged:()=>{}}));
 assert(journeyDocs.includes('Arsip berkas asli'));
 assert(!journeyDocs.includes('type="file"')&&!journeyDocs.includes('Hapus lampiran'),'Legacy archive is retrieval-only, not a second document manager');
 for(const category of ['FINAL','PACKING_LIST','DELIVERY_RECEIPT','POD'])assert(!journeyDocs.includes(`value="${category}"`));
 assert.equal((await server.ssrLoadModule('/src/pages/Shipments/DriverOperations.jsx')).ReceiptEvidenceTable,undefined,'unused standalone receipt manager retired; evidence stays in children and original archive');
 const {JourneyBillTable}=await server.ssrLoadModule('/src/pages/Shipments/JourneyDetail.jsx');
 assert.equal(typeof JourneyBillTable,'function','Journey summary must expose its actual B/L table for ownership regression coverage');
 const billTable=render(React.createElement(JourneyBillTable,{onEditPacking(){},bills:[{id:'mixed-bl',billNumber:'BL-MIXED',containers:[],files:['DRAFT','FINAL','LEGACY','BILL_OF_LADING','PACKING_LIST','SUPPORTING','POD','DRIVER_BON'].map((category,i)=>({id:String(i),category}))},{id:'empty-bl',containers:[],files:[]}]}));
 assert(!billTable.includes('data-column="docs"')&&!billTable.includes('>File B/L</th>'),'Redundant File B/L column stays removed');
 assert(billTable.includes('href="/bl-register/mixed-bl"')&&billTable.includes('href="/bl-register/empty-bl"'),'B/L number remains the detail entry point');
 assert(!billTable.includes('data-column="packing"')&&!billTable.includes('Upload PL mitra')&&billTable.includes('Hapus file B/L'),'Journey omits PL column; attachment-only deletion stays independent');
 assert(billTable.includes('Ubah B/L')&&!billTable.includes('Buka Packing List')&&!billTable.includes('Buat Packing List'));
 assert(!billTable.includes('Kelola PL')&&!billTable.includes('Manage PL'),'Table never resurrects manual PL management');
 const archivedTable=render(React.createElement(JourneyBillTable,{bills:[{id:'archive-bl',archived:true,containers:[],files:[]}],readonly:true}));
 assert(!archivedTable.includes('Upload PL mitra')&&!archivedTable.includes('Kelola PL'),'Read-only table has no partner upload or manual management action');
 const completeSummary=render(React.createElement(BLSummary,{bill:{id:'complete',files:[{category:'FINAL'},{category:'INTERNAL_PACKING_LIST'}],documentAvailability:{billOfLading:true,internalPackingList:true}},onNavigate:()=>{}}));
 assert(!completeSummary.includes('Tindakan berikutnya')&&!completeSummary.includes('Tagihan register'),'Summary does not duplicate document actions or billing');
 console.log('PASS simplified B/L columns, detail navigation and attachment deletion preserved.');
 const {default:Workspace}=await server.ssrLoadModule('/src/pages/BL/BLWorkspace.jsx');const detailBill={id:'detail',billNumber:'BL-UI',register:{dateMeaning:'UNCONFIRMED'},containers:[{number:'SPNU2942265',seal:'001',size:'40'}],files:[],registerData:{},documentAvailability:{}};
 const detail=render(React.createElement(Workspace,{bill:detailBill}),'/bl-register/detail?tab=containers');
 const tabs=[...detail.matchAll(/<button\b[^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/g)].map(match=>match[1].replace(/<[^>]+>/g,'').trim());
 assert.deepEqual(tabs,['Ringkasan B/L','Bonrate Sopir','Biaya &amp; Riwayat'],'Only three primary tabs remain; Packing List is an explicit scoped action, never a tab');
 assert(!detail.includes('Kontainer &amp; Bongkar'));assert(!detail.includes('Packing List &amp; Rekap'));assert(!/>Dokumen<\/button>/.test(detail));
 for(const label of ['Bonrate Sopir','Kontainer dalam B/L','SPNU2942265'])assert(detail.includes(label),'Document-centred detail missing '+label);
 const bons=render(React.createElement(Workspace,{bill:detailBill}),'/bl-register/detail?tab=driver-bons');assert(!bons.includes('Tambah bonrate'));assert(bons.includes('Tautkan B/L ke Pengiriman, lalu catat bonrate setelah pengantaran.'));assert(bons.includes('Belum ada bonrate sopir.'));assert(!bons.includes('data-column="__selection"'));console.log('PASS document-centred tabs, legacy container URL, embedded B/L identity and driver vouchers');
} finally {await server.close();delete globalThis.window;delete globalThis.localStorage;}
// Keep retained vessel identity interaction coverage in the normal frontend test path.
const {execFileSync}=await import('node:child_process');
execFileSync(process.execPath,[fileURLToPath(new URL('../frontend/src/pages/BL/vesselIdentity.interaction.test.mjs',import.meta.url))],{stdio:'inherit'});