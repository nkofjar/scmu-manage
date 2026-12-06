import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {checkPage} from './browser-check.mjs';

// Synthetic contract fixture only. Never import the real API client or Vite config.
const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
const output=path.join(scratch,'vessel-workflow-browser-'+Date.now());
await mkdir(output,{recursive:true});
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const chrome=process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert(existsSync(chrome),'Windows Chrome executable missing: '+chrome);
process.chdir(path.join(root,'frontend'));
// Fingerprint all frontend source, not merely the directly mounted components.
async function fingerprint(){
 const files=[];
 async function visit(dir){for(const item of await readdir(dir,{withFileTypes:true})){const target=path.join(dir,item.name);if(item.isDirectory())await visit(target);else files.push(target);}}
 await visit(path.join(root,'frontend','src'));
 const hashes={};for(const file of files.sort())hashes[path.relative(root,file).replaceAll('\\','/')]=createHash('sha256').update(await readFile(file)).digest('hex');
 return hashes;
}
const before=await fingerprint();
const entry=String.raw`import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {MemoryRouter,Routes,Route,useLocation} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import {AuthProvider} from '/src/context/AuthContext.jsx';
import JourneyDetail from '/src/pages/Shipments/JourneyDetail.jsx';
import BLWorkspace from '/src/pages/BL/BLWorkspace.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const language=new URLSearchParams(location.search).get('language')||'id',en=language==='en';
const labels=en?{manage:'Manage PL',close:'Close',summary:'Vessel overview',bills:'B/L list',documents:'Vessel documents',costs:'Cost recap',history:'History',edit:'Edit vessel shipment',save:'Save vessel schedule',blTabs:['B/L overview','Driver Trip Vouchers','Costs & History'],actions:['Add B/L','Create vessel Packing List','Cost recap']}:{manage:'Kelola PL',close:'Tutup',summary:'Ringkasan kapal',bills:'Daftar B/L',documents:'Dokumen kapal',costs:'Rekapan biaya',history:'Riwayat',edit:'Ubah data kapal',save:'Simpan jadwal kapal',blTabs:['Ringkasan B/L','Bonrate Sopir','Biaya & Riwayat'],actions:['Tambah B/L','Buat Packing List kapal','Rekapan biaya']};
const mkBill=(id,billNumber,extra={})=>({id,billNumber,journeyId:'wf-journey',version:7,vesselName:'MV WORKFLOW',voyageNumber:'027',carrierName:'Synthetic carrier',portOfLoading:'Surabaya',portOfDischarge:'Makassar',containers:[{number:'TEST'+id.toUpperCase(),size:'40',seal:'SYNTHETIC'}],files:[],register:{},registerData:{},...extra});
const a=mkBill('wf-a','BL-WORKFLOW-A'),b=mkBill('wf-b','BL-WORKFLOW-B'),deleted=mkBill('wf-deleted','BL-DELETED',{deleted:true,registerData:{trash:{deletedAt:'2026-11-01'}}}),rawDeleted=mkBill('wf-raw-trash','BL-RAW-TRASH',{registerData:{trash:{deletedAt:'2026-11-01'}}}),standalone=mkBill('wf-alone','BL-STANDALONE',{journeyId:null});
const bills=[a,b,deleted,rawDeleted],journey={id:'wf-journey',version:7,label:'Synthetic vessel workflow',number:'J-WORKFLOW',vesselName:'MV WORKFLOW',voyageNumber:'027',origins:['Surabaya'],destination:'Makassar',period:'November 2026',data:{periodConfirmed:true},bills,billCount:2,containerCount:2,documentCount:0};
const initialDates={etaDate:'2026-11-20',storageUntil:'2026-11-22',demurrageFrom:'2026-11-23',emptyReturnDue:'2026-11-30'};
let state,requests=[],unexpected=[],route='',mount=0;
const clone=structuredClone;
function reset(){state={version:7,deadlines:clone(initialDates),legacyDeadlines:[]};requests=[];unexpected=[];}
function denied(method,url){unexpected.push({method,url});throw Error('Unexpected isolated fixture '+method+' '+url);}
const empty={data:[],total:0,page:1,limit:20};
globalThis.__workflowApi={
 get:async(url,options)=>{requests.push({method:'GET',url});const parsed=new URL(url,'http://fixture.invalid'),p=parsed.pathname;
  let data;
  if(url==='/journeys/wf-journey')data=journey;
  else if(url==='/journeys/wf-journey/deadlines')data=state;
  else if(p==='/journeys/wf-journey/activity')data={...empty,data:[{id:'event-1',createdAt:'2026-11-18T08:00:00Z',action:'VOYAGE_PACKING_CREATED',user:{name:'Fixture operator'},metadata:{snapshot:{number:'PL-WORKFLOW-027',containerCount:2,records:[{billNumber:a.billNumber},{billNumber:b.billNumber}]},internalSecret:'DO_NOT_RENDER_RAW_METADATA'}}],total:1};
  else if(p==='/journeys/wf-journey/costs')data={data:[],byBill:[],byType:[],totalCost:'0',unpricedCount:0};
  else if(p==='/journeys/wf-journey/files')data={version:7,data:[]};
  else if(['/companies','/operating-cost-types','/vessels','/voyages'].includes(p))data=empty;
  else {const match=p.match(/^\/bl-register\/(wf-alone|wf-a|wf-b)(\/.*)?$/),bill=match&&[a,b,standalone].find(item=>item.id===match[1]);
   if(!bill)return denied('GET',url);
   if(!match[2])data=bill;
   else if(match[2]==='/files')data={version:7,data:[]};
   else if(match[2]==='/workspace')data={version:7,operational:{deadlines:initialDates},costs:[],revenues:[]};
   else if(match[2]==='/driver-operations')data={version:7,works:[],data:[],total:0,page:1};
   else return denied('GET',url);
  }
  return {data:clone(data)};
 },
 put:async(url,body)=>{requests.push({method:'PUT',url,body:clone(body)});if(url!=='/journeys/wf-journey/deadlines'||body.version!==state.version)return denied('PUT',url);state={version:state.version+1,deadlines:clone(body.deadlines),legacyDeadlines:[]};return {data:clone(state)};},
 post:async url=>denied('POST',url),delete:async url=>denied('DELETE',url),patch:async url=>denied('PATCH',url)
};
localStorage.setItem('scmu_user',JSON.stringify({id:'synthetic-workflow-user',name:'Synthetic fixture',role:'SUPER_ADMIN'}));document.body.dataset.appTheme='light';
const root=createRoot(document.getElementById('root'));
function Observer(){route=useLocation().pathname+useLocation().search;return null;}
function render(url){reset();flushSync(()=>root.render(<LanguageProvider key={++mount} initialLanguage={language}><AuthProvider><MemoryRouter initialEntries={[url]}><Observer/><main className="app-workspace" style={{padding:24,minWidth:0}}><Routes><Route path="/shipments/:id" element={<JourneyDetail/>}/><Route path="/bl-register/wf-b" element={<BLWorkspace bill={b}/>}/><Route path="/bl-register/wf-alone" element={<BLWorkspace bill={standalone}/>}/></Routes></main></MemoryRouter></AuthProvider></LanguageProvider>));}
const pause=(ms=40)=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async(fn,why)=>{for(let i=0;i<100;i++){if(fn())return;await pause();}throw Error('Timed out: '+why);};
const text=e=>e?.textContent.trim(),buttons=(owner=document)=>[...owner.querySelectorAll('button')],button=(label,owner=document)=>buttons(owner).find(e=>text(e)===label||e.getAttribute('aria-label')===label);
const check=(ok,message)=>{if(!ok)throw Error(message);};
const click=async(label,owner=document)=>{await wait(()=>button(label,owner),label);const target=button(label,owner);check(!target.disabled,'Action disabled: '+label);target.click();await pause();};
const stable=async()=>{await wait(()=>document.querySelector('h1'),'real page mounted');await pause(120);};
const results=[],measurements=[];
async function test(name,fn){try{await fn();check(unexpected.length===0,'Unexpected fixture requests: '+JSON.stringify(unexpected));results.push({name,ok:true,requests:clone(requests)});}catch(error){results.push({name,ok:false,error:error.stack,route,requests:clone(requests),unexpected:clone(unexpected)});}}
const contained=e=>{const r=e.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1;};
async function packing(id){await wait(()=>document.querySelector('[data-bl-packing-workspace]'),'actual BLPackingWorkspace');await wait(()=>requests.filter(r=>r.url==='/bl-register/'+id+'/files').length>=2,'both actual source/results file reads');check(document.querySelector('[data-journey-bill-packing] h2')?.textContent.includes(id==='wf-b'?b.billNumber:a.billNumber),'Selected B/L heading, not sibling');check(requests.some(r=>r.url==='/bl-register/'+id),'Selected exact B/L endpoint');check(!requests.some(r=>r.url.startsWith('/bl-register/'+(id==='wf-b'?'wf-a':'wf-b'))),'No sibling B/L reads');check(new URLSearchParams(route.split('?')[1]).get('packingBill')===id,'URL identifies exact selected B/L');check(contained(document.querySelector('[role=dialog]')),'Manager contained at '+innerWidth);}
const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number);
const luminance=channels=>channels.map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;}).reduce((n,c,i)=>n+c*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
(async()=>{
 await test('toolbar computed colors, contrast and translated order',async()=>{
  render('/shipments/wf-journey?tab=bills');await stable();const owner=document.querySelector('[data-journey-bill-actions]'),actions=buttons(owner);check(JSON.stringify(actions.map(text))===JSON.stringify(labels.actions),'Exact translated three toolbar actions: '+JSON.stringify(actions.map(text)));
  const colors=actions.map(e=>rgb(getComputedStyle(e).backgroundColor));
  check(colors[0][2]>colors[0][0]&&colors[0][2]>colors[0][1],'Add B/L computed blue');check(colors[1][0]>colors[1][1]&&colors[1][1]>colors[1][2],'Packing computed orange');check(colors[2][0]>colors[2][2]&&colors[2][1]>colors[2][2]&&colors[2][1]>colors[1][1],'Recap computed yellow');
  for(const [i,e] of actions.entries()){const style=getComputedStyle(e),ratio=contrast(rgb(style.color),colors[i]);measurements.push({label:text(e),background:style.backgroundColor,color:style.color,contrast:ratio});check(ratio>=4.5,text(e)+' text contrast >=4.5, actual '+ratio);check(contained(e),'Toolbar button contained');}
  check(document.documentElement.scrollWidth<=innerWidth+1,'No page horizontal overflow');
 });
 for(const selected of [a,b])await test('row automatic upload and legacy direct manager scope '+selected.id+' and closing clears query',async()=>{
  render('/shipments/wf-journey?tab=bills');await stable();const row=[...document.querySelectorAll('tr[data-row-number]')].find(e=>e.textContent.includes(selected.billNumber));check(row,'Real selected row');check(button(en?'Upload partner PL':'Upload PL mitra',row),'Automatic upload is the row primary action');check(!button(labels.manage,row),'No legacy Manage PL table trigger');check(!document.querySelector('[data-bl-packing-workspace]'),'No manual wizard before upload');render('/shipments/wf-journey?tab=bills&packingBill='+selected.id);await packing(selected.id);await click(labels.close,document.querySelector('[role=dialog]'));await wait(()=>!document.querySelector('[role=dialog]'),'close actual manager');check(!new URLSearchParams(route.split('?')[1]).has('packingBill'),'Close clears packingBill');check(new URLSearchParams(route.split('?')[1]).get('tab')==='bills','Close retains parent B/L list');check(!requests.some(r=>r.method!=='GET'),'Open and close are read-only');
 });
 for(const tab of ['packing','unloading'])await test('legacy linked B/L '+tab+' redirects to actual parent manager',async()=>{render('/bl-register/wf-b?tab='+tab);await packing(b.id);check(route==='/shipments/wf-journey?tab=bills&packingBill=wf-b','Exact legacy redirect parent route');});
 for(const id of ['not-a-bill','foreign-bill','wf-deleted','wf-raw-trash']){
  await test('invalid/foreign/trash packingBill has no manager or child reads: '+id,async()=>{render('/shipments/wf-journey?tab=bills&packingBill='+id);await stable();check(!document.querySelector('[role=dialog]')&&!document.querySelector('[data-bl-packing-workspace]'),'No packing modal for '+id);check(!requests.some(r=>r.url.startsWith('/bl-register/')),'Invalid selection performs no child reads');});
  await test('invalid/foreign/trash packingBill has translated unavailable notice outside modal: '+id,async()=>{render('/shipments/wf-journey?tab=bills&packingBill='+id);await stable();const message=en?'This B/L is not available in this shipment.':'B/L tidak tersedia pada pengiriman ini.';check([...document.querySelectorAll('[role=alert]')].some(e=>!e.closest('[role=dialog]')&&e.textContent.includes(message)),'Translated unavailable notice outside modal for '+id);});
 }
 await test('standalone B/L explicit Manage PL works without packing tab',async()=>{render('/bl-register/wf-alone');await stable();check(document.querySelectorAll('[data-bl-tabs] [role=tab]').length===3,'Exactly three primary B/L tabs');check(![...document.querySelectorAll('[data-bl-tabs] [role=tab]')].some(e=>/Packing/i.test(text(e))),'No Packing List primary tab');await click(labels.manage);await wait(()=>document.querySelector('[data-bl-packing-workspace]'),'standalone actual packing manager');check(document.querySelector('[role=dialog] [data-bl-packing-workspace]'),'Standalone manager is in explicit modal');await wait(()=>requests.some(r=>r.url==='/bl-register/wf-alone/files'),'Standalone scoped files read');check(!requests.some(r=>r.url.startsWith('/journeys/')),'Standalone does not invent parent journey');await click(labels.close,document.querySelector('[role=dialog]'));await wait(()=>!document.querySelector('[role=dialog]'),'standalone close');});
 await test('linked B/L has exactly three translated primary tabs',async()=>{render('/bl-register/wf-b');await stable();const tabs=[...document.querySelectorAll('[data-bl-tabs] [role=tab]')].map(text);check(JSON.stringify(tabs)===JSON.stringify(labels.blTabs),'Exact B/L tab labels: '+JSON.stringify(tabs));});
 await test('history readable labels and safe details, not raw JSON/enums',async()=>{render('/shipments/wf-journey?tab=history');await wait(()=>document.querySelector('[data-journey-activity] tbody')?.textContent.includes('Fixture operator'),'Actual history populated');const history=document.querySelector('[data-journey-activity]');check(history.textContent.includes(en?'Vessel Packing List created':'Packing List kapal dibuat'),'Readable localized activity');check(!/VOYAGE_PACKING_CREATED|DO_NOT_RENDER_RAW_METADATA|"snapshot"|\{"/.test(history.textContent),'No raw enum or JSON metadata');const summary=history.querySelector('details summary');check(summary,'Explicit details disclosure');summary.click();check(history.innerText.includes('PL-WORKFLOW-027')&&history.innerText.includes(a.billNumber),'Readable selected metadata after expand');check(!history.querySelector('code,pre'),'No JSON code dump');});
 await test('vessel schedule save is right-aligned',async()=>{render('/shipments/wf-journey');await stable();await wait(()=>document.querySelectorAll('[data-journey-deadlines] input[type=date]').length===4,'Schedule loaded');const section=document.querySelector('[data-journey-deadlines]'),save=button(labels.save,section),bounds=save.getBoundingClientRect(),form=section.querySelector('form').getBoundingClientRect();measurements.push({scheduleSave:{left:bounds.left,right:bounds.right,formRight:form.right}});check(Math.abs(bounds.right-form.right)<=3,'Schedule save aligned right, gap '+(form.right-bounds.right));});
 await test('vessel edit only on summary, schedule saves exact versioned dates and reads back',async()=>{
  render('/shipments/wf-journey');await stable();check(button(labels.edit),'Edit vessel on summary');await wait(()=>document.querySelectorAll('[data-journey-deadlines] input[type=date]').length===4,'Four real schedule fields');const section=document.querySelector('[data-journey-deadlines]'),save=button(labels.save,section);check(save&&!save.disabled,'Schedule submit enabled');check(!section.closest('details'),'Always-visible schedule');
  const input=section.querySelector('input[name=etaDate]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2026-11-25');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));await pause();await click(labels.save,section);await wait(()=>section.textContent.includes(en?'Schedule saved.':'Jadwal tersimpan.'),'Saved schedule readback');const writes=requests.filter(r=>r.method==='PUT');check(writes.length===1,'Exactly one schedule PUT');check(writes[0].url==='/journeys/wf-journey/deadlines'&&writes[0].body.version===7,'Exact scoped versioned endpoint');check(JSON.stringify(writes[0].body.deadlines)===JSON.stringify({...initialDates,etaDate:'2026-11-25'}),'Exact four saved date values');check(requests.filter(r=>r.url==='/journeys/wf-journey/deadlines'&&r.method==='GET').length===2,'Independent schedule GET readback');check(state.version===8&&state.deadlines.etaDate==='2026-11-25','Synthetic state readback matches UI');
 });
 for(const tab of ['bills','documents','costs','history'])await test('vessel edit absent outside summary: '+tab,async()=>{render('/shipments/wf-journey?tab='+tab);await stable();check(!button(labels.edit),'No vessel edit in '+tab);});
 // Leave useful screenshot evidence of the selected second B/L, even after failures.
 render('/shipments/wf-journey?tab=bills&packingBill=wf-b');await wait(()=>document.querySelector('[data-bl-packing-workspace]'),'evidence manager');await pause(120);
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:results.every(r=>r.ok),results,measurements,route,error:results.filter(r=>!r.ok).map(r=>r.name+': '+r.error).join('\n')}));
})().catch(error=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,results,measurements,error:error.stack}));});`;
const fixtureId=path.join(root,'frontend','__vessel-workflow-fixture.jsx').replaceAll('\\','/');
const deniedRequests=[],clientImports=[];
const server=await createServer({root:path.join(root,'frontend'),configFile:false,envFile:false,esbuild:{jsx:'automatic'},cacheDir:path.join(output,'vite-cache'),plugins:[{
 name:'safe-vessel-workflow',enforce:'pre',
 resolveId(id,importer){const normalized=id.replaceAll('\\','/').split('?')[0];if(/(?:^|\/)api\/client(?:\.[cm]?[jt]sx?)?$/.test(normalized)){clientImports.push({id,importer});return '\0workflow-api';}if(id==='/__vessel-workflow-fixture.jsx')return fixtureId;},
 load(id){if(id==='\0workflow-api')return 'export default new Proxy({}, {get:(_,key)=>(...args)=>globalThis.__workflowApi[key](...args)});';if(id.replaceAll('\\','/')===fixtureId)return entry;},
 configureServer(server){server.middlewares.use(async(req,res,next)=>{
  const pathname=new URL(req.url,'http://fixture.invalid').pathname;
  if(/^\/(?:api|uploads)(?:\/|$)/i.test(pathname)||/\/src\/api\/client\.[jt]s/.test(pathname)){deniedRequests.push(req.url);res.statusCode=403;res.end('Fixture forbids live API, uploads and real API client');return;}
  if(!pathname.startsWith('/__vessel-workflow-fixture.html'))return next();
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'");res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__vessel-workflow-fixture.jsx"></script></body></html>'));
 });}
}],server:{host:'127.0.0.1',port:0,hmr:false}});
const results=[];
try{
 await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
 for(const language of ['id','en'])for(const width of [1440,390]){
  try{const result=await checkPage({chrome,output,width,height:1000,url:`http://127.0.0.1:${server.httpServer.address().port}/__vessel-workflow-fixture.html?language=${language}`,screenshot:path.join(output,`${language}-${width}.png`)});results.push({language,width,...result});console.log(`${result.ok?'PASS':'FAIL'} ${language} ${width}: ${(result.results||[]).filter(r=>r.ok).length}/${result.results?.length||0}`);for(const failed of (result.results||[]).filter(r=>!r.ok))console.log('  '+failed.name+': '+failed.error?.split('\n')[0]);}
  catch(error){results.push({language,width,ok:false,error:error.stack});console.error(error.stack);}
 }
}finally{
 await server.close();
 const after=await fingerprint(),changed=Object.keys({...before,...after}).filter(file=>before[file]!==after[file]);
 const report={scope:'Synthetic isolated actual-component browser contracts; no live API/database verification',output,chrome,sourceStable:changed.length===0,changedSources:changed,clientImports,deniedRequests,results};
 await writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2));
 await writeFile(path.join(output,'source-fingerprints.json'),JSON.stringify({before,after},null,2));
 console.log('ARTIFACTS '+output);
 assert(clientImports.length>0,'API pre-resolution isolation not exercised');
 assert(deniedRequests.length===0,'Unexpected live/client requests were blocked');
 assert(changed.length===0,'Concurrent source edits invalidate result; rerun on stable sources: '+changed.join(', '));
 assert(results.length===4&&results.every(r=>r.ok),'Vessel workflow acceptance failed; see results.json');
}
