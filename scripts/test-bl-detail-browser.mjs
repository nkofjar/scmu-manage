import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {checkPage} from './browser-check.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
await mkdir(scratch,{recursive:true});
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
process.chdir(path.join(root,'frontend'));

// Hash authored frontend files around every run; concurrent changes invalidate evidence.
async function fingerprint(){
 const files=[];async function visit(dir){for(const item of await readdir(dir,{withFileTypes:true})){const target=path.join(dir,item.name);if(item.isDirectory())await visit(target);else files.push(target);}}
 await visit(path.join(root,'frontend','src'));
 const hashes={};for(const file of files.sort())hashes[path.relative(root,file).replaceAll('\\','/')]=createHash('sha256').update(await readFile(file)).digest('hex');return hashes;
}
const before=await fingerprint();

// Browser fixtures exercise the real components without credentials or live database writes.
const entry=`import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route,useLocation} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import BLWorkspace from '/src/pages/BL/BLWorkspace.jsx';
import JourneyDetail from '/src/pages/Shipments/JourneyDetail.jsx';
import {JourneyDeadlines} from '/src/pages/Shipments/JourneyDeadlines.jsx';
// Keep the legacy schedule business regression independent of retired voyage navigation.
import {AuthProvider} from '/src/context/AuthContext.jsx';
import RegisterForm from '/src/pages/BL/RegisterForm.jsx';
import api from '/src/api/client.js';
import '/src/index.css';
import '/src/styles/workspace.css';
const own={id:'own',filename:'partner.xlsx',originalName:'PARTNER.xlsx',category:'PACKING_LIST',scope:{type:'BL',billIds:['browser']}};
const out={id:'out',filename:'head.xlsx',originalName:'HEAD-LATEST.xlsx',category:'INTERNAL_PACKING_LIST',scope:{type:'BL',billIds:['browser']},createdAt:'2026-02-01'};
const bill={id:'browser',billNumber:'BL-BROWSER',version:1,journeyId:'j',vesselName:'MV FIXTURE',voyageNumber:'01',portOfLoading:'Origin',portOfDischarge:'Destination',containers:[{id:'c',number:'CONT-A',seal:'SEAL-A',size:'40'}],register:{dateMeaning:'UNCONFIRMED'},files:[own,out,{...out,id:'old',originalName:'HEAD-OLD.xlsx',createdAt:'2026-01-01'},{id:'support',originalName:'SUPPORTING.pdf',category:'SUPPORTING'}],registerData:{operational:{packing:{status:'CONFIRMED',sourceFileIds:['own'],groups:[]}}},workflow:{documents:'COMPLETE',sourcePrepared:true,field:'NOT_STARTED'},documentAvailability:{billOfLading:true}};
bill.files.push({id:'invoice',filename:'invoice.pdf',originalName:'INVOICE-ONLY.pdf',category:'INVOICE'},{id:'pod',filename:'pod.pdf',originalName:'POD-ONLY.pdf',category:'POD'},{id:'bl',filename:'bl.pdf',originalName:'BL-ORIGINAL.pdf',category:'FINAL'});
const journey={id:'j',version:1,label:'MV FIXTURE / 01',number:'JOURNEY-FIXTURE',vesselName:bill.vesselName,voyageNumber:bill.voyageNumber,data:{periodConfirmed:true},origins:['Origin'],destination:'Destination',bills:[bill],billCount:1,containerCount:1,documentCount:2};
let deadlineState={version:1,deadlines:{etaDate:'2026-10-28',storageUntil:'2026-11-04',demurrageFrom:'2026-11-11',emptyReturnDue:null},legacyDeadlines:[]},puts=0,deadlineReads=0;
const unexpectedRequests=[];
const deny=async(method,url)=>{unexpectedRequests.push(method+' '+url);throw Error('Unexpected fixture request: '+method+' '+url);};
api.get=async url=>{
 if(url==='/journeys/j/deadlines'){deadlineReads++;return {data:structuredClone(deadlineState)};}
 if(url==='/journeys/j')return {data:structuredClone(journey)};
 if(url==='/bl-register/browser')return {data:structuredClone(bill)};
 if(['/bl-register/browser/driver-operations','/bl-register/browser/driver-operations?summaryVersion=1'].includes(url))return {data:{version:1,containers:bill.containers,files:[{id:'pod',evidenceId:'pod-evidence',originalName:'POD-ONLY.pdf',category:'POD',endpoint:'/bl-register/browser/files/pod'}],works:[{id:'fixture-work',number:'BR-FIXTURE',status:'DRAFT',containerNumber:'CONT-A',rateType:'RB',deliveries:[{id:'fixture-delivery',recipientName:'Synthetic receiver',containerNumber:'CONT-A',evidenceFileIds:['pod-evidence'],items:[]}]}]}};
 if(['/vessels?limit=200','/journeys/driver-options'].includes(url))return {data:{data:[],drivers:[],vehicles:[]}};
 if(url==='/bl-register/browser/files')return {data:{files:structuredClone(bill.files)}};
 if(url==='/bl-register/browser/workspace')return {data:{operational:{deadlines:{}},costs:[]}};
 if(['/companies?limit=200','/operating-cost-types?limit=200'].includes(url))return {data:{data:[],pagination:{page:1,pageSize:200,total:0,totalPages:1}}};
 return deny('GET',url);
};
api.request=async config=>deny(config?.method||'request',config?.url);
api.delete=api.patch=async url=>deny('mutation',url);
api.post=async url=>deny('POST',url);
api.put=async(url,body)=>{if(url!='/journeys/j/deadlines'||body.version!==deadlineState.version)throw Error('Unexpected synthetic deadline mutation');puts++;deadlineState={...deadlineState,version:deadlineState.version+1,deadlines:structuredClone(body.deadlines)};return {data:structuredClone(deadlineState)};};
const params=new URLSearchParams(location.search),route=params.get('route')||'summary';
if(route==='packing-archived'){bill.archived=true;bill.files.push({id:'report',filename:'report.pdf',originalName:'ARCHIVED-REPORT.pdf',category:'RECEIVING_REPORT'});}
if(route==='standalone'||route==='standalone-packing'){bill.journeyId=null;bill.archived=route==='standalone';}
const editor=route==='create'||route==='edit',linkedPacking=['packing','unloading','packing-archived'].includes(route);
const initialTab=route==='packing-archived'?'packing':route==='standalone-packing'?'summary':route;
function RouteProbe(){const current=useLocation();return <output hidden data-fixture-location={current.pathname+current.search}/>;}
// The destination is a sentinel: full routed packing-dialog coverage belongs to the hierarchy harness.
createRoot(document.getElementById('root')).render(<LanguageProvider initialLanguage={params.get('language')||'id'}><AuthProvider><MemoryRouter initialEntries={[route==='journey'?'/shipments/j':'/bl-register/browser?tab='+initialTab]}><RouteProbe/><main style={{padding:24,minWidth:0}}>{editor?<RegisterForm initial={route==='edit'?{...bill,notes:'LEGACY-NOTES',grossWeightKg:0,register:{...bill.register,quantity20:0,quantity21:7,quantity40:2,cargoDescription:'LEGACY-CARGO',documentPolicy:'BL_AND_PACKING',includeInPackingHeader:false}}:undefined}/>:<Routes><Route path="/bl-register/:id" element={<BLWorkspace bill={bill}/>}/><Route path="/shipments/:id" element={route==='journey'?<JourneyDeadlines journeyId="j"/>:<div data-legacy-packing-destination/>}/></Routes>}</main></MemoryRouter></AuthProvider></LanguageProvider>);
const wait=async fn=>{for(let i=0;i<160;i++){if(fn())return;await new Promise(r=>setTimeout(r,50));}throw Error('Timed out waiting for browser UI');};
const click=label=>{const element=[...document.querySelectorAll('button,summary')].find(e=>label instanceof RegExp?label.test(e.textContent.trim()):e.textContent.trim()===label);if(!element)throw Error('Missing action '+label);element.click();};
const checks=[];
const check=(condition,message)=>{if(!condition)throw Error(message);checks.push(message);};
(async()=>{try{
 if(route==='journey'){
  await wait(()=>document.querySelector('[data-journey-deadlines] input[type=date]'));
  const section=document.querySelector('[data-journey-deadlines]');
  check(!section.closest('details'),'vessel deadlines always expanded');
  check(section.querySelectorAll('input[type=date]').length===4,'vessel has four editable dates');
  const date=section.querySelector('input[type=date]');
  check(date.value==='2026-10-28','vessel date loaded from saved state');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2026-10-29');
  date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));
  await new Promise(resolve=>setTimeout(resolve,50));
  const save=[...section.querySelectorAll('button')].find(e=>/^(Simpan jadwal kapal|Save vessel schedule)$/.test(e.textContent.trim()));
  check(!!save&&!save.disabled,'vessel save available');save.click();
  await wait(()=>puts===1&&deadlineReads>=2&&!section.querySelector('button[type=submit]')?.disabled);
  check(deadlineState.deadlines.etaDate==='2026-10-29','date edit persisted to the selected vessel fixture');
  check(puts===1&&deadlineReads>=2,'save verified by independent GET without duplicate writes');
  check(document.documentElement.scrollWidth<=innerWidth+1,'vessel deadlines fit viewport');
  check(unexpectedRequests.length===0,'only explicit synthetic requests used');
  document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));return;
 }
 if(editor){
  await wait(()=>document.querySelector('[data-bl-form]'));
  const form=document.querySelector('[data-bl-form]');
  check(!form.querySelector('[data-register-additional]'),'cargo controls absent from create/edit');
  for(const label of ['Muatan dan catatan tambahan','Cargo and additional notes','Aturan dokumen mitra','Partner document rules','LEGACY-NOTES','LEGACY-CARGO'])check(!form.textContent.includes(label),'editor omits '+label);
  check(form.querySelectorAll('input[type=date]').length===4,'four shipment dates retained');
  check(!!form.querySelector('[data-register-containers]'),'container editor retained');
  check(document.documentElement.scrollWidth<=innerWidth+1,'editor has no page overflow');
  check(unexpectedRequests.length===0,'only explicit synthetic requests used');
  document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));return;
 }
 if(linkedPacking){
  await wait(()=>document.querySelector('[data-legacy-packing-destination]'));
  const destination=new URL(document.querySelector('[data-fixture-location]').dataset.fixtureLocation,location.origin);
  check(destination.pathname==='/shipments/j','legacy PL route resolves owning shipment');
  check(destination.searchParams.get('tab')==='bills'&&destination.searchParams.get('packingBill')==='browser','legacy PL route selects only the original B/L');
  check(!document.querySelector('[data-bl-packing-workspace]'),'linked legacy route never mounts the old inline PL workspace');
  check(![...document.querySelectorAll('button')].some(e=>/^(Kelola PL|Manage PL)$/.test(e.textContent.trim())),'Redirect sentinel never exposes a table manage action');
  if(route==='packing-archived')check(bill.files.some(file=>file.originalName==='ARCHIVED-REPORT.pdf'),'stored receiving report remains untouched');
  check(puts===0,'legacy PL redirect performs no mutation');
  check(unexpectedRequests.length===0,'redirect uses only explicit mocked requests');
  document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));return;
 }
 await wait(()=>document.querySelector('[data-bl-tabs]'));
 const tabs=[...document.querySelectorAll('[data-bl-tabs] [role=tab]')];
 check(tabs.length===3,'three primary B/L tabs');
 check(tabs.map(e=>e.textContent.trim()).join('|')===(params.get('language')==='en'?'B/L overview|Driver Trip Vouchers|Costs & History':'Ringkasan B/L|Bonrate Sopir|Biaya & Riwayat'),'ordered summary, Bonrate and costs tabs without PL or Documents');
 check(!tabs.some(e=>/Packing|Dokumen|Documents/.test(e.textContent)),'no PL or Documents tab');
 check(!document.querySelector('[data-bl-packing-workspace]'),'PL workspace closed before explicit management action');
 if(route==='standalone'){
  click(/^(Berkas lama B.L tanpa pengiriman|Legacy files for a B.L without a shipment)$/);
  await wait(()=>document.querySelector('[data-bill-file-references]')?.textContent.includes('BL-ORIGINAL.pdf'));
  check(!document.querySelector('input[type=file]'),'standalone archived original-file access is retrieval-only');
 }else if(route==='standalone-packing'){
  check(document.querySelector('[data-fixture-location]').dataset.fixtureLocation.startsWith('/bl-register/browser'),'standalone explicit PL management stays on its B/L');
  check(!!document.querySelector('[data-bl-summary]'),'standalone summary remains available before explicit PL management');
  click(/^(Kelola PL|Manage PL)$/);
  await wait(()=>document.querySelector('[role=dialog] [data-bl-packing-workspace]'));
  await wait(()=>document.body.textContent.includes('HEAD-LATEST.xlsx'));
  check(document.querySelectorAll('[data-packing-primary]').length===2,'two main packing groups');
  check(!document.querySelector('input[type=file]'),'upload form closed initially');
  check(!document.body.textContent.includes('HEAD-OLD.xlsx'),'old revisions hidden initially');
  click(/^(Riwayat revisi|Revision history)$/);await wait(()=>document.body.textContent.includes('HEAD-OLD.xlsx'));
  check(true,'revision history opens on demand');
  click(/^(Unggah PL mitra|Upload partner PL)$/);await wait(()=>document.querySelector('input[type=file]'));
  check(true,'partner upload opens on demand');
 }else if(route==='driver-bons'){
   await wait(()=>[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='BR-FIXTURE'));click('BR-FIXTURE');
   await wait(()=>document.body.textContent.includes('POD-ONLY.pdf'));
  check(!document.body.textContent.includes('INVOICE-ONLY.pdf'),'Bonrate does not duplicate financial documents');
  check(!document.body.textContent.includes('BL-ORIGINAL.pdf'),'Bonrate does not duplicate original B/L');
 }else if(route==='documents'||route==='costs'){
  await wait(()=>document.querySelector('[data-operational-costs]'));
  check(!document.querySelector('[data-document-area=FINANCE]'),'legacy documents route cannot restore retired finance file manager');
  check(!document.body.textContent.includes('Dokumen transaksi & pajak'),'retired transaction and tax section stays absent');
  for(const filename of ['INVOICE-ONLY.pdf','POD-ONLY.pdf','BL-ORIGINAL.pdf'])check(!document.body.textContent.includes(filename),'Costs does not duplicate '+filename);
  check(tabs[2].getAttribute('aria-selected')==='true','costs and legacy documents select Costs & History');
 }else{
  await wait(()=>document.querySelector('[data-bl-summary]'));
  check(!document.body.textContent.includes('Tagihan register'),'no duplicated billing on summary');
  check(!document.querySelector('[data-register-documents]'),'no file managers on summary');
  check(!document.body.textContent.includes('Dokumen pendukung pengiriman'),'no supporting documents section on summary');
  check(!document.body.textContent.includes('Unggah B/L'),'no B/L upload on detail summary');
  await wait(()=>document.querySelector('[data-port-deadlines]')?.textContent.includes('2026-11-04'));
  const deadlines=document.querySelector('[data-port-deadlines]');
  check(!deadlines.closest('details')&&!deadlines.querySelector('summary'),'port deadlines have no collapse control');
  check(deadlines.querySelectorAll('input[type=date]').length===0,'linked BL dates are read-only');
  check(deadlines.querySelectorAll('h2').length===1,'single port deadline heading');
  check(!!deadlines.querySelector('a[href="/shipments/j"]'),'linked BL points to vessel schedule editor');
  check(puts===0,'viewing linked BL never writes deadline state');
 }
 check(unexpectedRequests.length===0,'only explicit synthetic requests used');
 check(puts===0,'document and PL views perform no mutation');
 check(document.documentElement.scrollWidth<=innerWidth+1,'no page-level horizontal overflow');
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));
}catch(error){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,checks,error:error.message,unexpectedRequests}));}})();`;
const output=path.join(scratch,'bl-detail-simple-browser-'+Date.now());
const fixtureId=path.join(root,'frontend','__bl-check.jsx').split(path.sep).join('/');
const mockApiId='\0bl-detail-mock-api';
const blockedRequests=[],clientImports=[];
const server=await createServer({configFile:false,envFile:false,envDir:false,esbuild:{jsx:'automatic'},cacheDir:path.join(output,'vite-cache'),root:path.join(root,'frontend'),plugins:[{
 name:'bl-detail-browser-fixture',enforce:'pre',
 resolveId(id){
  if(id==='/__bl-check.jsx')return fixtureId;
  const normalized=id.replaceAll('\\','/').split('?')[0];
  if(/(?:^|\/)api\/client(?:\.[cm]?[jt]sx?)?$/.test(normalized)){clientImports.push(id);return mockApiId;}
 },
 load(id){if(id===mockApiId)return 'export default {};';if(id.split(path.sep).join('/')===fixtureId)return entry;},
 configureServer(server){server.middlewares.use(async(req,res,next)=>{
  if(/^\/(?:api|uploads)(?:\/|\?|$)/i.test(req.url)||/\/src\/api\/client\.[jt]s/.test(req.url)){blockedRequests.push(req.url);res.statusCode=403;res.end('Fixture denies API and upload traffic');return;}
  if(!req.url.startsWith('/__bl-check.html'))return next();
  res.setHeader('Content-Type','text/html');
  res.setHeader('Content-Security-Policy',"connect-src 'self'; object-src 'none'; frame-src 'none'");
  res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__bl-check.jsx"></script></body></html>'));
 });}
}],server:{host:'127.0.0.1',port:0,hmr:false}});
const chrome=process.env.SCMU_TEST_BROWSER||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'/snap/bin/chromium');
await mkdir(output,{recursive:true});await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
const results=[];
try{
 for(const width of (process.env.SCMU_TEST_WIDTHS?.split(',').map(Number)||[1440,390]))for(const language of (process.env.SCMU_TEST_LANGUAGES?.split(',')||['id','en']))for(const route of (process.env.SCMU_TEST_ROUTES?.split(',')||['summary','packing','unloading','costs','documents','driver-bons','standalone','standalone-packing','packing-archived','create','edit','journey'])){
  const result=await checkPage({chrome,output,width,height:1000,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__bl-check.html?route='+route+'&language='+language,screenshot:path.join(output,route+'-'+width+'-'+language+'.png')});
  results.push({width,language,route,...result});
  console.log((result.ok?'PASS':'FAIL')+' '+route+' '+width+' '+language+': '+(result.error||result.checks.join('; ')));
  assert.deepEqual(blockedRequests,[],'No real API/uploads traffic may escape the fixture');

 }
 await writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
 assert(results.every(r=>r.ok),'B/L browser checks failed; see '+output);
}finally{await server.close();const after=await fingerprint(),changed=Object.keys({...before,...after}).filter(f=>before[f]!==after[f]);await writeFile(path.join(output,'source-fingerprints.json'),JSON.stringify({before,after,changed,clientImports,blockedRequests},null,2));console.log('ARTIFACTS '+output);assert(clientImports.length>0,'API pre-resolution isolation exercised');assert(changed.length===0,'Concurrent source changes: '+changed.join(', '));}
