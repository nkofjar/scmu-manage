import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {checkPage} from './browser-check.mjs';

// Isolated current-source acceptance. Never imports startup, .env, or real API.
// Run: node scripts/test-bill-review-browser.mjs
// Optional narrow rerun: SCMU_BILL_REVIEW_SCENARIO='save and next' node ...
// Parent should run the unfiltered matrix after concurrent source owners finish.
const root=fileURLToPath(new URL('..',import.meta.url));
const frontend=path.join(root,'frontend');
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
// Do not inherit a shell TMPDIR that may point at the system temp directory.
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
const output=path.join(scratch,'bill-review-browser-'+Date.now());
await mkdir(output,{recursive:true});
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const chrome=process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const component='frontend/src/pages/BL/BillReviewWorkspace.jsx';
const scenarioFilter=process.env.SCMU_BILL_REVIEW_SCENARIO||'';
const scope='Actual React components + real Chrome + in-browser synthetic persistence; no live HTTP API/database/provider verification';
async function fingerprint(){const files=[];async function visit(dir){for(const item of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,item.name);if(item.isDirectory())await visit(file);else files.push(file);}}await visit(path.join(frontend,'src'));files.push(fileURLToPath(import.meta.url));const hashes={};for(const file of files.sort())hashes[path.relative(root,file)]=createHash('sha256').update(await readFile(file)).digest('hex');return hashes;}
const before=await fingerprint();
const ownedHash=createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
if(!existsSync(path.join(root,component))){
 const report={ok:false,blocked:true,scope,component,reason:'BillReviewWorkspace source is not present at the single prerequisite check; no waiting or polling performed.',unverified:['JourneyDetail row entry','ID/EN x 1440/390','A to B source isolation','dirty save/discard/stay','save and next exact ID/version','save to reload persistence','no-file manual edit','GET-only committed-write recovery','mobile tabs','desktop split','overflow','synthetic document screenshots'],screenshots:[],ownedHash};
 await writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2));
 console.error('BLOCKED '+report.reason+'\nARTIFACTS '+output);
 process.exitCode=1;
}else{
 assert(existsSync(chrome),'Chrome executable missing: '+chrome);
 process.chdir(frontend);
 const entry=String.raw`import React from 'react';
import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import {AuthProvider} from '/src/context/AuthContext.jsx';
import JourneyDetail from '/src/pages/Shipments/JourneyDetail.jsx';
import BillReviewWorkspace from '/src/pages/BL/BillReviewWorkspace.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const query=new URLSearchParams(location.search),language=query.get('language')||'id',en=language==='en';
// Exact approved-language assertions: never accept Indonesian fallbacks in EN.
const labels=en?{entry:'Review / Edit B/L',next:'Next B/L',saveNext:'Save & next',save:'Save B/L',close:'Close',stay:'Keep editing',discard:'Discard changes',source:'Source document',form:'B/L details',recover:'Reload saved result',bill:'B/L number',shipper:'Shipper'}:{entry:'Periksa / Ubah B/L',next:'B/L berikutnya',saveNext:'Simpan & lanjut',save:'Simpan B/L',close:'Tutup',stay:'Tetap mengedit',discard:'Buang perubahan',source:'Dokumen sumber',form:'Rincian B/L',recover:'Muat ulang hasil simpan',bill:'Nomor B/L',shipper:'Pengirim'};
const clone=structuredClone,requests=[],unexpected=[],results=[],errors=[];
addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
const originalError=console.error;console.error=(...args)=>{errors.push(args.map(String).join(' '));originalError(...args);};
const root=createRoot(document.getElementById('root'));let bills,journey,mount=0,closed=0,failRead=0,rejectPut=false,delaySource=false,releaseSource=null;
const pause=(ms=20)=>new Promise(resolve=>setTimeout(resolve,ms));
function check(ok,message){if(!ok)throw Error(message);}
async function wait(fn,message){for(let i=0;i<120;i++){if(fn())return;await pause();}throw Error('Timed out: '+message);}
const visible=e=>!!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility!=='hidden'&&!!e.getClientRects().length;
const text=e=>e?.textContent.trim();
const buttons=(owner=document)=>[...owner.querySelectorAll('button')].filter(visible);
const button=(label,owner=document)=>buttons(owner).find(e=>text(e)===label||e.getAttribute('aria-label')===label);
async function click(label,owner=document){await wait(()=>button(label,owner),'button '+label);const el=button(label,owner);check(!el.disabled,'Enabled '+label);el.focus();el.click();await pause();}
const form=()=>document.querySelector('[data-bl-form]');
const input=label=>form()?.querySelector('input[aria-label="'+label+'"]');
function value(el,v){check(el,'Real RegisterForm control exists');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}
const puts=()=>requests.filter(r=>r.method==='PUT');
const record=(method,url,body)=>requests.push({method,url,...(body?{body:clone(body)}:{})});
function deny(method,url){unexpected.push({method,url});throw Error('Fixture denies '+method+' '+url);}
function httpError(status,message){return Object.assign(Error(message),{response:{status,data:{message}}});}
function png(id){const c=document.createElement('canvas');c.width=720;c.height=920;const x=c.getContext('2d');x.fillStyle=id==='a'?'#2052b6':'#16824b';x.fillRect(0,0,720,920);x.fillStyle='white';x.fillRect(22,22,676,876);x.fillStyle='#152238';x.font='bold 30px sans-serif';x.fillText('SYNTHETIC BILL OF LADING',45,85);x.font='25px sans-serif';for(const [i,line]of ['QA ONLY - NOT A SHIPPING DOCUMENT','B/L: BL-REVIEW-'+id.toUpperCase(),'SOURCE OWNER: '+id.toUpperCase(),'SHIPPER: FULL-SHIPPER-'+id.toUpperCase(),'CONTAINER: CONT-'+id.toUpperCase(),'VESSEL: MV SYNTHETIC / 19','Port: Fixture origin -> Fixture destination'].entries())x.fillText(line,45,160+i*75);x.strokeStyle='#9da9b8';for(let y=700;y<860;y+=40){x.beginPath();x.moveTo(45,y);x.lineTo(675,y);x.stroke();}return new Promise(resolve=>c.toBlob(resolve,'image/png'));}
const documents={a:await png('a'),b:await png('b')};
function make(id,version,hasFile=true){return {id,version,journeyId:'review-j',billNumber:'BL-REVIEW-'+id.toUpperCase(),vesselName:'MV SYNTHETIC',voyageNumber:'19',carrierName:'Fixture carrier',portOfLoading:'Fixture origin',portOfDischarge:'Fixture destination',shipperName:'FULL-SHIPPER-'+id.toUpperCase(),consigneeName:'RECEIVER-'+id.toUpperCase(),containers:[{number:'CONT-'+id.toUpperCase(),size:'40',seal:'SEAL-'+id}],register:{dateMeaning:'UNCONFIRMED'},registerData:{},files:hasFile?[{id:'source-'+id,category:'FINAL',originalName:'SYNTHETIC-'+id.toUpperCase()+'.png',filename:'synthetic-'+id+'.png',mimeType:'image/png',scope:{type:'BL',billIds:[id]}}]:[]};}
function currentJourney(){return {...journey,bills:bills.map(b=>({...clone(b),shipperName:'SUMMARY-IS-NOT-FULL-'+b.id})),billCount:bills.length};}
function reset(){bills=[make('a',7),make('b',11),make('c',3,false)];journey={id:'review-j',version:4,label:'MV SYNTHETIC / 19',number:'SYNTHETIC-JOURNEY',vesselName:'MV SYNTHETIC',voyageNumber:'19',origins:['Fixture origin'],destination:'Fixture destination',data:{periodConfirmed:true},billCount:3,containerCount:3,documentCount:2};closed=0;failRead=0;rejectPut=false;delaySource=false;releaseSource=null;requests.length=0;unexpected.length=0;errors.length=0;}
globalThis.__billReviewApi={get:async(url,options)=>{
 record('GET',url);const p=new URL(url,'http://fixture.invalid').pathname;
 if(p==='/journeys/review-j')return {data:clone(currentJourney())};
 if(p==='/journeys/review-j/template-editor'){const selected=options?.params?.billId;return {data:clone({journey,scope:{billId:selected??null},bills:selected?bills.filter(b=>b.id===selected):bills,deadlines:{etaDate:null,storageUntil:null,demurrageFrom:null,emptyReturnDue:null},legacyDeadlines:[]})};}
 if(p==='/vessels')return {data:{data:[],total:0,page:1,limit:200}};
 const m=p.match(/^\/bl-register\/([abc])(?:\/(.*))?$/),b=m&&bills.find(b=>b.id===m[1]);
 if(b&&!m[2]){if(failRead){failRead--;throw httpError(503,'Synthetic authoritative read failure');}return {data:clone(b)};}
 if(b&&m[2]==='files')return {data:{version:b.version,data:clone(b.files)}};
 if(b&&m[2]?.startsWith('files/')){const file=b.files.find(f=>m[2]==='files/'+f.id);check(file,'Source endpoint belongs to exact B/L');check(options?.responseType==='blob','DocumentPreview loads actual blob');if(delaySource&&b.id==='a'){delaySource=false;await new Promise(resolve=>releaseSource=resolve);}return {data:documents[b.id]};}
 return deny('GET',url);
},put:async(url,body)=>{
 record('PUT',url,body);const m=url.match(/^\/bl-register\/([abc])$/),b=m&&bills.find(b=>b.id===m[1]);check(b,'PUT exact existing B/L');check(body.version===b.version,'PUT optimistic version '+b.id+': expected '+b.version+', got '+body.version);check(body.journeyId==='review-j','PUT preserves exact journey');check(!('files'in body)&&!('id'in body)&&!('registerData'in body),'Actual registerPayload excludes response/source fields');if(rejectPut){rejectPut=false;throw httpError(422,'Synthetic validation rejection');}const files=b.files;Object.assign(b,clone(body),{version:b.version+1,files});return {data:clone(b)};
},post:async url=>deny('POST',url),patch:async url=>deny('PATCH',url),delete:async url=>deny('DELETE',url)};
localStorage.setItem('scmu_user',JSON.stringify({id:'synthetic-review-user',role:'SUPER_ADMIN'}));document.body.dataset.appTheme='light';
function render(mode='workspace',id='a'){
 flushSync(()=>root.render(<LanguageProvider key={++mount} initialLanguage={language}><AuthProvider><MemoryRouter initialEntries={['/shipments/review-j?tab=bills']}><main className="app-workspace" style={{padding:innerWidth<600?8:24,minWidth:0}}>{mode==='journey'?<Routes><Route path="/shipments/:id" element={<JourneyDetail/>}/></Routes>:<BillReviewWorkspace journey={currentJourney()} initialBillId={id} onClose={()=>{closed++;root.render(<p>Fixture workspace closed</p>);}} onSaved={async()=>{await globalThis.__billReviewApi.get('/journeys/review-j');}}/>}</main></MemoryRouter></AuthProvider></LanguageProvider>));
}
async function mounted(id='a',shipper='FULL-SHIPPER-'+id.toUpperCase()){if(innerWidth<600)await click(labels.form);await wait(()=>input(labels.bill)?.value==='BL-REVIEW-'+id.toUpperCase(),'full form '+id);check(input(labels.shipper)?.value===shipper,'Form uses authoritative full B/L, not row summary or stale draft: expected '+shipper);}
async function sourceTab(){if(innerWidth<600)await click(labels.source);}
async function formTab(){if(innerWidth<600)await click(labels.form);}
async function image(id){await sourceTab();await wait(()=>{const img=document.querySelector('[data-document-preview] img');return img?.complete&&img.naturalWidth===720;},'actual synthetic source '+id);const img=document.querySelector('[data-document-preview] img'),c=document.createElement('canvas');c.width=c.height=1;c.getContext('2d').drawImage(img,0,0);const pixel=[...c.getContext('2d').getImageData(0,0,1,1).data].slice(0,3);check(JSON.stringify(pixel)===JSON.stringify(id==='a'?[32,82,182]:[22,130,75]),'Visible PNG belongs to '+id+', got '+pixel);check(img.alt.includes('SYNTHETIC-'+id.toUpperCase()+'.png'),'Preview names exact current original');return img;}
async function edit(v){await formTab();value(input(labels.shipper),v);await pause();}
function noOverflow(){check(document.documentElement.scrollWidth<=innerWidth+1,'No horizontal page overflow: '+document.documentElement.scrollWidth+' > '+innerWidth);for(const el of [form(),document.querySelector('[data-document-preview]')].filter(visible)){const r=el.getBoundingClientRect();check(r.left>=-1&&r.right<=innerWidth+1,'Visible source/form within viewport');}}
async function next(){await click(labels.next);}
async function test(name,fn){if(query.get('scenario')&&!name.includes(query.get('scenario')))return;try{flushSync(()=>root.render(null));reset();await fn();check(!unexpected.length,'No unmocked API calls');check(!errors.length,'No browser errors: '+errors.join('\n'));results.push({name,ok:true,requests:clone(requests)});}catch(e){releaseSource?.();results.push({name,ok:false,error:e.stack,requests:clone(requests),unexpected:clone(unexpected),consoleErrors:clone(errors),buttons:buttons().map(text)});}}
await test('real JourneyDetail row opens selected B scoped SavedShipmentEditor',async()=>{
 render('journey');await wait(()=>document.querySelector('[data-journey-detail]'),'JourneyDetail');await wait(()=>[...document.querySelectorAll('tr[data-row-number]')].some(e=>e.textContent.includes('BL-REVIEW-B')),'real B row');const row=[...document.querySelectorAll('tr[data-row-number]')].find(e=>e.textContent.includes('BL-REVIEW-B'));await click(en?'Edit B/L':'Ubah B/L',row);await wait(()=>document.querySelector('[data-saved-shipment-template]'),'actual SavedShipmentEditor');const scoped=document.querySelector('[data-saved-shipment-template]');check(scoped.querySelector('input[name=billNumber]')?.value==='BL-REVIEW-B','Row B opens authoritative exact B');check(scoped.querySelector('input[name=shipperName]')?.value==='FULL-SHIPPER-B','Scoped editor uses full B/L, not summary');check(!document.querySelector('[data-bl-form]'),'Retired review workspace not mounted by voyage row');check(!document.querySelector('[data-template-add]'),'Selected B/L cannot add siblings');check(requests.some(r=>r.url==='/journeys/review-j/template-editor'),'Actual scoped template endpoint is exercised');check(!requests.some(r=>r.url.startsWith('/bl-register/a')),'Row B never reads A');check(!puts().length,'Entry is read only');
});
await test('first A next B isolates source and form including late A blob',async()=>{
 delaySource=true;render();await mounted();await sourceTab();await wait(()=>releaseSource,'deferred A source read');await next();await mounted('b');await image('b');releaseSource();await pause(100);await image('b');check(!puts().length,'Clean next makes zero PUT');check(requests.some(r=>r.url==='/bl-register/b/files/source-b'),'B exact source endpoint');
});
await test('dirty next stay then discard retains A until explicit choice',async()=>{
 render();await mounted();await edit('UNSAVED-A');await next();check(input(labels.bill)?.value==='BL-REVIEW-A','Dirty next cannot silently navigate');await click(labels.stay);check(input(labels.shipper)?.value==='UNSAVED-A','Stay retains exact draft');check(!puts().length,'Stay makes zero PUT');await next();await click(labels.discard);await mounted('b');check(!puts().length&&bills[0].shipperName==='FULL-SHIPPER-A','Discard never saves A');render('workspace','a');await mounted();check(input(labels.shipper)?.value==='FULL-SHIPPER-A','Discarded draft absent on reopen');
});
await test('dirty close stay discard and save are explicit',async()=>{
 render();await mounted();await edit('CLOSE-DRAFT');await click(labels.close);check(closed===0,'Dirty close remains open');await click(labels.stay);check(input(labels.shipper)?.value==='CLOSE-DRAFT','Close stay keeps draft');await click(labels.close);await click(labels.discard);await wait(()=>closed===1,'discard closes');check(!puts().length,'Discard-close makes zero PUT');render();await mounted();await edit('CLOSE-SAVED');await click(labels.close);await click(labels.save);await wait(()=>closed===2,'save-close completes');check(puts().length===1&&bills[0].shipperName==='CLOSE-SAVED','Save-close persists once');
});
await test('save and next exact ID version and save reload persistence',async()=>{
 render();await mounted();const sibling=JSON.stringify(bills[1]);await edit('PERSISTED-A');await click(labels.saveNext);await mounted('b');check(puts().length===1&&puts()[0].url==='/bl-register/a'&&puts()[0].body.version===7,'Save & next writes A v7 exactly once');check(bills[0].version===8&&JSON.stringify(bills[1])===sibling,'A increment only; sibling untouched');const index=requests.findIndex(r=>r.method==='PUT');check(requests.slice(index+1).some(r=>r.url==='/bl-register/a'&&r.method==='GET'),'Authoritative A GET after PUT');render('workspace','a');await mounted('a','PERSISTED-A');check(input(labels.shipper)?.value==='PERSISTED-A','Remount reload reads persisted A');await edit('PERSISTED-A-SECOND');await click(labels.save);await wait(()=>bills[0].version===9,'second versioned save');check(puts()[1]?.body.version===8,'Reload uses new version v8');
});
await test('no-file manual B/L remains editable without upload',async()=>{
 render('workspace','c');await mounted('c');await sourceTab();check(!document.querySelector('[data-document-preview] img,[data-document-preview] iframe'),'No-file has no fabricated document');check(!requests.some(r=>r.url.includes('/files/')),'No-file never fetches sibling source');await edit('MANUAL-C-SAVED');await click(labels.save);await wait(()=>bills[2].version===4,'manual C save');render('workspace','c');await mounted('c','MANUAL-C-SAVED');check(input(labels.shipper)?.value==='MANUAL-C-SAVED','Manual persisted through reload');check(bills[2].files.length===0&&puts().length===1&&puts()[0].url==='/bl-register/c','Manual save does not require or create upload');
});
await test('committed save failed GET locks retry then GET-only recovery no duplicate PUT',async()=>{
 render();await mounted();await edit('COMMITTED-A');failRead=1;const save=button(labels.save);check(save&&!save.disabled,'Save available');save.click();save.click();await wait(()=>button(labels.recover),'read-only committed result recovery');check(puts().length===1&&bills[0].version===8,'One committed PUT despite double activation');check(!button(labels.save)||button(labels.save).disabled,'Save locked while committed result is unverified');check(!button(labels.saveNext)||button(labels.saveNext).disabled,'Save & next locked while unverified');const start=requests.length;await click(labels.recover);await wait(()=>!button(labels.recover),'recovery settled');check(requests.slice(start).some(r=>r.url==='/bl-register/a')&&requests.slice(start).every(r=>r.method==='GET'),'Recovery only reads exact saved A');check(puts().length===1&&input(labels.shipper)?.value==='COMMITTED-A','Recovery never repeats PUT and restores committed data');
});
await test('proven precommit rejection retains draft and permits explicit corrected retry',async()=>{
 render();await mounted();await edit('REJECTED-THEN-SAVED');rejectPut=true;await click(labels.save);await wait(()=>document.body.textContent.includes('Synthetic validation rejection'),'actual validation notice');check(bills[0].version===7&&input(labels.shipper)?.value==='REJECTED-THEN-SAVED','Rejected save leaves server and draft intact');check(!button(labels.recover),'Proven rejection is not committed uncertainty');await click(labels.save);await wait(()=>bills[0].version===8,'explicit corrected retry');check(puts().length===2&&puts().every(r=>r.url==='/bl-register/a'&&r.body.version===7),'Only deliberate second PUT uses same unchanged version');
});
await test('responsive localized mobile tabs desktop split and visible synthetic screenshot',async()=>{
 render();await mounted();await formTab();check(button(labels.save)&&button(labels.saveNext)&&button(labels.next),'Localized workspace actions');const field=input(labels.shipper);check(visible(field),'Real form visible');if(innerWidth<600){check(button(labels.source)&&button(labels.form),'Localized mobile source/form tabs');await sourceTab();await image('a');check(!visible(form()),'Mobile source tab hides full form');noOverflow();await formTab();check(visible(form())&&!visible(document.querySelector('[data-document-preview]')),'Mobile form tab hides source pane');noOverflow();await sourceTab();await image('a');}else{const img=await image('a'),a=img.getBoundingClientRect(),b=form().getBoundingClientRect();check(visible(form())&&visible(img),'Desktop source and real form simultaneously visible');check(a.right<=b.left+1||b.right<=a.left+1,'Desktop source/form are side by side, not stacked');check(Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+80,'Desktop split has meaningful vertical overlap');}await pause(150);noOverflow();
});
check(query.get('scenario')?results.length>0:results.length===9,'All nine acceptance scenarios executed; actual '+results.length);
const report={ok:results.every(r=>r.ok),results,error:results.filter(r=>!r.ok).map(r=>r.name+': '+r.error).join('\n')};
document.documentElement.dataset.scmuCheck=btoa(unescape(encodeURIComponent(JSON.stringify(report))));
`;
 const fixtureId=path.join(frontend,'__bill-review-fixture.jsx').replaceAll('\\','/');
 const clientImports=[],deniedRequests=[];
 const server=await createServer({root:frontend,configFile:false,envFile:false,esbuild:{jsx:'automatic'},cacheDir:path.join(output,'vite-cache'),plugins:[{
  name:'bill-review-isolation',enforce:'pre',
  resolveId(id,importer){const clean=id.replaceAll('\\','/').split('?')[0];if(/(?:^|\/)api\/client(?:\.[cm]?[jt]sx?)?$/.test(clean)){clientImports.push({id,importer});return '\0bill-review-api';}if(id==='/__bill-review-fixture.jsx')return fixtureId;},
  load(id){if(id==='\0bill-review-api')return 'export default new Proxy({}, {get:(_,key)=>(...args)=>globalThis.__billReviewApi[key](...args)});';if(id.replaceAll('\\','/')===fixtureId)return entry;},
  configureServer(server){server.middlewares.use(async(req,res,next)=>{const p=new URL(req.url,'http://fixture.invalid').pathname;if(/^\/(?:api|uploads)(?:\/|$)/i.test(p)||/(?:^|\/)src\/api\/client(?:\.[cm]?[jt]sx?)?(?:$|\?)/i.test(p)){deniedRequests.push(req.url);res.statusCode=403;res.end('Fixture denies real API/client/uploads');return;}if(p!=='/__bill-review-fixture.html')return next();res.setHeader('Content-Type','text/html');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; form-action 'none'; base-uri 'none'");res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__bill-review-fixture.jsx"></script></body></html>'));});}
 }],server:{host:'127.0.0.1',port:0,hmr:false}});
 const results=[];
 try{
  await new Promise((resolve,reject)=>{server.httpServer.once('error',reject);server.httpServer.listen(0,'127.0.0.1',resolve);});
  for(const language of ['id','en'])for(const width of [1440,390]){
   const screenshot=path.join(output,language+'-'+width+'.png');
   try{const result=await checkPage({chrome,output,width,height:1000,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__bill-review-fixture.html?language='+language+'&scenario='+encodeURIComponent(scenarioFilter),screenshot});results.push({language,width,screenshot,...result});console.log((result.ok?'PASS':'FAIL')+' '+language+' '+width+': '+(result.results||[]).filter(r=>r.ok).length+'/'+(result.results?.length||0));for(const fail of(result.results||[]).filter(r=>!r.ok))console.log('  '+fail.name+': '+fail.error?.split('\n')[0]);}
   catch(error){results.push({language,width,ok:false,error:error.stack,screenshot:existsSync(screenshot)?screenshot:null});console.error(error.stack);}
  }
 }finally{
  await server.close();
  const unchanged=ownedHash===createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');
  const after=await fingerprint(),changedSources=Object.keys({...before,...after}).filter(file=>before[file]!==after[file]);
  const report={ok:results.length===4&&results.every(r=>r.ok)&&!deniedRequests.length&&clientImports.length>0&&unchanged&&!changedSources.length,scope,scenarioFilter:scenarioFilter||null,sourceStable:!changedSources.length,changedSources,ownedHash,ownedHarnessUnchanged:unchanged,clientImports,deniedRequests,results};
  await writeFile(path.join(output,'source-fingerprints.json'),JSON.stringify({before,after},null,2));
  await writeFile(path.join(output,'results.json'),JSON.stringify(report,null,2));console.log('ARTIFACTS '+output);
  assert(unchanged,'Harness changed during run');assert(clientImports.length>0,'Pre-resolution API mock must be exercised');assert(!deniedRequests.length,'Real network requests were denied: '+deniedRequests.join(', '));assert(report.ok,'B/L review browser acceptance failed; see results.json');
 }
}
