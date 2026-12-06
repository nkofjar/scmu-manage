import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {checkPage} from './browser-check.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
await mkdir(scratch,{recursive:true});
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const chrome=process.env.SCMU_TEST_BROWSER||(existsSync('/snap/bin/chromium')?'/snap/bin/chromium':'C:/Program Files/Google/Chrome/Application/chrome.exe');
process.chdir(path.join(root,'frontend'));

// Hash authored frontend files around every run; concurrent changes invalidate evidence.
async function fingerprint(){
 const files=[];async function visit(dir){for(const item of await readdir(dir,{withFileTypes:true})){const target=path.join(dir,item.name);if(item.isDirectory())await visit(target);else files.push(target);}}
 await visit(path.join(root,'frontend','src'));
 const hashes={};for(const file of files.sort())hashes[path.relative(root,file).replaceAll('\\','/')]=createHash('sha256').update(await readFile(file)).digest('hex');return hashes;
}
const before=await fingerprint();

const entry=`import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import {AuthProvider} from '/src/context/AuthContext.jsx';
import JourneyDetail from '/src/pages/Shipments/JourneyDetail.jsx';
import BLWorkspace from '/src/pages/BL/BLWorkspace.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const params=new URLSearchParams(location.search),language=params.get('language')||'id',view=params.get('view')||'summary',readonly=params.get('readonly')==='1';
const bill={id:'fixture-bl',version:4,billNumber:'BL-HIERARCHY',journeyId:'fixture-journey',vesselId:'fixture-vessel',vesselName:'MV HIERARCHY',voyageNumber:'017',carrierName:'Fixture carrier',portOfLoading:'Surabaya',portOfDischarge:'Makassar',containers:[{number:'TEST1234567',seal:'FIXTURE-SEAL',size:'40'}],files:[],register:{},registerData:{},workflow:{sourceType:'BL'},archived:readonly};
const journey={id:'fixture-journey',version:4,label:'Legacy label is not the vessel title',number:'J-FIXTURE',vesselName:bill.vesselName,voyageNumber:bill.voyageNumber,vesselId:bill.vesselId,origins:['Surabaya'],destination:'Makassar',period:'November 2026',data:{periodConfirmed:true},bills:[bill],billCount:1,containerCount:1,documentCount:0,archived:readonly};
let state={version:4,deadlines:{etaDate:'2026-11-20',storageUntil:'2026-11-22',demurrageFrom:'2026-11-23',emptyReturnDue:'2026-11-30'},legacyDeadlines:[]};
const requests=[],unexpected=[];const deny=(method,url)=>{unexpected.push({method,url});throw Error('Unexpected isolated '+method+' '+url);};
globalThis.__hierarchyApi={get:async url=>{requests.push(['GET',url]);if(url==='/journeys/fixture-journey')return {data:structuredClone(journey)};if(url==='/journeys/fixture-journey/deadlines')return {data:structuredClone(state)};if(url.startsWith('/bl-register/fixture-bl/driver-operations'))return {data:{version:4,works:[]}};if(url==='/bl-register/fixture-bl')return {data:structuredClone(bill)};if(url.includes('/activity'))return {data:{data:[],total:0,page:1,pageSize:20}};if(['/vessels','/voyages','/vessels?limit=200','/vessels/fixture-vessel/voyages?limit=200'].includes(url))return {data:{data:[]}};return deny('GET',url);},put:async(url,body)=>{requests.push(['PUT',url]);if(readonly||url!=='/journeys/fixture-journey/deadlines'||body.version!==state.version)throw Error('Denied fixture PUT');state={...state,version:state.version+1,deadlines:structuredClone(body.deadlines)};return {data:structuredClone(state)};},post:async()=>{throw Error('No POST permitted');},delete:async()=>{throw Error('No DELETE permitted');}};
localStorage.setItem('scmu_user',JSON.stringify({id:'synthetic-user',name:'Synthetic UI fixture',role:'SUPER_ADMIN'}));document.body.dataset.appTheme='light';
createRoot(document.getElementById('root')).render(<LanguageProvider initialLanguage={language}><AuthProvider><MemoryRouter initialEntries={[view==='bl'?'/bl-register/fixture-bl':'/shipments/fixture-journey?tab='+view]}><main className="app-workspace" style={{padding:24,minWidth:0}}><Routes><Route path="/shipments/:id" element={<JourneyDetail/>}/><Route path="/bl-register/:id" element={<BLWorkspace bill={bill}/>}/></Routes></main></MemoryRouter></AuthProvider></LanguageProvider>);
const checks=[],check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);},pause=()=>new Promise(resolve=>setTimeout(resolve,40)),wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await pause();}throw Error('Hierarchy UI timeout');},text=element=>element?.textContent.trim(),button=label=>[...document.querySelectorAll('button')].find(element=>text(element)===label),choose=async label=>{await wait(()=>button(label));const b=button(label);check(!b.disabled,'enabled '+label);b.click();await pause();};
// Locale checks use only production dictionaries, never a fixture-only translation.
const labels=language==='en'?{summary:'Vessel overview',bills:'B/L list',documents:'Vessel documents',costs:'Cost recap',history:'History',add:'Add B/L',packing:'Create vessel Packing List',upload:'Upload document',manual:'Enter manually',save:'Save vessel schedule',bl:'B/L overview',edit:'Edit vessel shipment'}:{summary:'Ringkasan kapal',bills:'Daftar B/L',documents:'Dokumen kapal',costs:'Rekap biaya',history:'Riwayat',add:'Tambah B/L',packing:'Buat Packing List kapal',upload:'Unggah dokumen',manual:'Isi manual',save:'Simpan jadwal kapal',bl:'Ringkasan B/L',edit:'Ubah data kapal'};
(async()=>{try{
 await wait(()=>document.querySelector('h1'));
 if(view==='bl'){
  check(text(document.querySelector('h1'))==='BL-HIERARCHY','B/L number is primary title');
  check(document.querySelector('[data-bl-header] .bl-header-title p').textContent.includes('MV HIERARCHY'),'vessel is subordinate title context');
  check([...document.querySelectorAll('[role=tab]')].some(element=>text(element)===labels.bl),'B/L-specific summary tab translated');
  check(![...document.querySelectorAll('[data-bl-tabs] [role=tab]')].some(element=>/Packing List/i.test(text(element))),'Packing List is not a B/L tab');
  check(!!document.querySelector('[data-bl-summary] a[href="/shipments/fixture-journey?tab=bills"]'),'actual parent journey route, not vessel-filter lookup');
  await wait(()=>document.querySelector('[data-port-deadlines]')?.textContent.includes('2026-11-20'));
  check(!document.querySelector('[data-port-deadlines] input'),'B/L schedule follows vessel read-only');
 }else{
  check(text(document.querySelector('h1'))==='MV HIERARCHY / 017','vessel/voyage is primary title');
  if(language==='en')check(!document.body.textContent.includes('Kontainer tercatat'),'vessel container metric translated');
  check(JSON.stringify([...document.querySelectorAll('[role=tab]')].map(text))===JSON.stringify([labels.summary,labels.bills,labels.documents,labels.costs,labels.history]),'five task-specific vessel tabs translated');
  check(!!button(labels.edit)===(view==='summary'),'vessel edit button belongs only to summary');
  if(view==='summary'){
   await wait(()=>document.querySelector('[data-journey-deadlines]')?.textContent.includes('2026-11-20')||document.querySelectorAll('[data-journey-deadlines] input').length===4);
   check(!document.querySelector('[data-journey-deadlines]').closest('details'),'schedule cannot collapse');
   check(!button(labels.add),'B/L actions absent from vessel summary');
   if(readonly){check(!document.querySelector('[data-journey-deadlines] input'),'archived vessel schedule remains read-only');}
   else{
    check(document.querySelectorAll('[data-journey-deadlines] input[type=date]').length===4,'four always-open vessel date fields');
    const dates=[...document.querySelectorAll('[data-journey-deadlines] input[type=date]')],bounds=dates.map(input=>input.getBoundingClientRect());
    check(bounds.every(rect=>rect.left>=0&&rect.right<=innerWidth+1),'all schedule date controls contained');
    check(bounds.every(rect=>Math.abs(rect.width-bounds[0].width)<2),'schedule dates have equal widths');
    if(innerWidth>1000)check(bounds.every(rect=>Math.abs(rect.top-bounds[0].top)<2&&Math.abs(rect.bottom-bounds[0].bottom)<2),'desktop date controls share aligned baselines');
    else check(bounds.every((rect,index)=>index===0||rect.top>=bounds[index-1].bottom),'mobile schedule dates stack without overlap');
    check(!!button(labels.save),'explicit vessel-schedule save action');
    check(document.querySelector('[data-journey-deadlines]').textContent.includes(language==='en'?'This schedule applies to every B/L':'Jadwal ini berlaku untuk semua B/L'),'all-B/L schedule guidance');
   }
  }else if(view==='bills'){
   check(!document.querySelector('[data-journey-deadlines]'),'B/L list has no duplicate schedule form');
   check(!!document.querySelector('a[href="/bl-register/fixture-bl"]'),'B/L number links to actual child');
   const actions=[...document.querySelectorAll('[data-journey-bill-actions] button')];
   check(JSON.stringify(actions.map(text))===JSON.stringify([labels.add,labels.packing,language==='en'?'Cost recap':'Rekapan biaya']),'exact three ordered vessel toolbar actions');
   check(!document.querySelector('[data-column="billRecap"]')&&!button('Rekapan B/L'),'no obsolete per-row B/L recap');
   if(readonly){check(button(labels.add).disabled&&button(labels.packing).disabled,'archived vessel actions disabled');}
   else{
    check(!button(labels.upload)&&!button(labels.manual),'entry choices initially hidden');
    await choose(labels.add);check(!!button(labels.upload)&&!!button(labels.manual),'Add B/L reveals upload or manual choices');
    await choose(labels.manual);await wait(()=>document.querySelector('#journey-bill-form'));
    check(!!document.querySelector('#journey-bill-form'),'real manual B/L form remains reachable');
    const close=[...document.querySelectorAll('button')].find(element=>['Tutup','Close'].includes(text(element)));check(!!close,'manual dialog retains dismissal');close.click();await pause();
    await choose(labels.add);await choose(labels.upload);await wait(()=>document.querySelector('[data-document-batch]'));
    check(!!document.querySelector('[data-document-batch] input[type=file]'),'real document import remains reachable');
    const closeUpload=[...document.querySelectorAll('button')].find(element=>['Tutup','Close'].includes(text(element)));check(!!closeUpload,'upload retains dismissal');closeUpload.click();await pause();
   }
  }
 }
 await pause();check(unexpected.length===0,'Only explicit mocked reads: '+JSON.stringify(unexpected));
 check(!requests.some(([method])=>method!=='GET'),'navigation and chooser checks make zero mutations');
 check(document.documentElement.scrollWidth<=innerWidth+1,'no horizontal page overflow at '+innerWidth);
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));
}catch(error){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,checks,error:error.stack}));}})();`;
const fixtureId=path.join(root,'frontend','__hierarchy-fixture.jsx').replaceAll('\\','/');
const output=path.join(scratch,'vessel-bl-hierarchy-browser-'+Date.now());
await mkdir(output,{recursive:true});
const clientImports=[],blockedRequests=[];
const server=await createServer({root:path.join(root,'frontend'),configFile:false,envFile:false,esbuild:{jsx:'automatic'},cacheDir:path.join(output,'vite-cache'),plugins:[{name:'hierarchy-fixture',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.[cm]?[jt]sx?)?$/.test(id.replaceAll('\\','/').split('?')[0])){clientImports.push(id);return '\0hierarchy-api';}if(id==='/__hierarchy-fixture.jsx')return fixtureId;},load(id){if(id==='\0hierarchy-api')return 'export default new Proxy({}, {get:(_, key)=>(...args)=>globalThis.__hierarchyApi[key](...args)});';if(id.replaceAll('\\','/')===fixtureId)return entry;},configureServer(server){server.middlewares.use(async(req,res,next)=>{if(/^\/(?:api|uploads)(?:[/?]|$)/i.test(req.url)||/\/src\/api\/client\.[jt]s/.test(req.url)){blockedRequests.push(req.url);res.statusCode=403;res.end('Fixture forbids live requests');return;}if(!req.url.startsWith('/__hierarchy-fixture.html'))return next();res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'");res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__hierarchy-fixture.jsx"></script></body></html>'));});}}],server:{host:'127.0.0.1',port:0,hmr:false}});
await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
const results=[];
try{
 for(const language of (process.env.SCMU_TEST_LANGUAGES||'id,en').split(','))for(const width of [1440,390])for(const view of ['summary','bills','bl']){
  const result=await checkPage({chrome,output,width,height:1000,url:`http://127.0.0.1:${server.httpServer.address().port}/__hierarchy-fixture.html?language=${language}&view=${view}`,screenshot:path.join(output,`${language}-${width}-${view}.png`)});
  results.push({language,width,view,...result});console.log(`${result.ok?'PASS':'FAIL'} ${language} ${width} ${view}: ${result.ok?result.checks.join('; '):result.error}`);
 }
 await writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
 assert(results.every(result=>result.ok),'Hierarchy browser contracts failed; see '+path.join(output,'results.json'));
}finally{await server.close();const after=await fingerprint(),changed=Object.keys({...before,...after}).filter(f=>before[f]!==after[f]);await writeFile(path.join(output,'source-fingerprints.json'),JSON.stringify({before,after,changed,clientImports,blockedRequests},null,2));console.log('ARTIFACTS '+output);assert(clientImports.length>0,'API pre-resolution isolation exercised');assert(blockedRequests.length===0,'Live API/uploads/client requests denied');assert(changed.length===0,'Concurrent source changes: '+changed.join(', '));}
