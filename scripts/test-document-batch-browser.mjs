// Safe synthetic UI contract: real Chrome + actual component/providers, no live API.
// Run: node scripts/test-document-batch-browser.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {mkdir, writeFile, access, readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {checkPage} from './browser-check.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
const react=(await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const scratch=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'AppData','Local'),'hermes','cache','scratch');
process.env.TMPDIR=scratch;process.env.TEMP=scratch;process.env.TMP=scratch;
const output=path.join(scratch,'document-batch-browser-'+Date.now());
await mkdir(output,{recursive:true});
const chrome=process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe';
await access(chrome);
process.chdir(path.join(root,'frontend')); // Tailwind must discover the real frontend config.
const sourceFiles=['frontend/src/pages/BL/DocumentBatch.jsx','frontend/src/pages/BL/CargoMappingReview.jsx','frontend/src/pages/BL/cargoMappingModel.mjs','frontend/src/i18n/registerEnglish.mjs','frontend/src/i18n/bl.mjs','frontend/src/i18n/workspace.mjs','frontend/src/components/jpt/Workspace.jsx','frontend/src/pages/Shipments/JourneyImportGroups.jsx'];
const fingerprint=async()=>Object.fromEntries(await Promise.all(sourceFiles.map(async file=>[file,createHash('sha256').update(await readFile(path.join(root,file))).digest('hex')])));
const sourceAtStart=await fingerprint();

const mockApi=`
const state=globalThis.__batchFixture={sessions:new Map(),calls:[],refreshes:0,forbidden:[]};
const copy=value=>structuredClone(value);
const reject=(method,url)=>{state.forbidden.push(method+' '+url);throw Error('Forbidden fixture API '+method+' '+url);};
const api={
 async get(url){state.calls.push({method:'GET',url});const id=url.split('/').at(-1);if(url==='/bl-imports/batch/'+id&&state.sessions.has(id))return {data:copy(state.sessions.get(id))};return reject('GET',url);},
 async post(url,body){
  if(url==='/bl-imports/batch/file'){
   if(!(body instanceof FormData))throw Error('Expected real FormData');const file=body.get('file');
   if(!(file instanceof File)||!file.name.startsWith('SYNTHETIC-')||!(await file.text()).startsWith('%PDF-1.4\\n% synthetic fixture only'))throw Error('Only generated synthetic files allowed');
   const id='synthetic-'+(state.sessions.size+1),session={id,originalName:file.name,mimeType:'application/pdf',documentType:file.name==='SYNTHETIC-saved.pdf'?'UNKNOWN':'BILL_OF_LADING',fields:{billNumber:'TEST-BL-'+id,vesselName:'Synthetic vessel',voyageNumber:'37/26',portOfDischarge:'Synthetic port',containers:[]},warnings:[],targets:[]};
   session.fields.carrierName='TEMAS';session.fields.containers=[{number:'TEST-C1',seal:'SEAL-C1',containerType:'20GP'}];session.fields.cargoGroups=[{id:'g1',containerType:'20GP',containerCount:1,description:'SYNTHETIC CARGO',sourceWeight:'22650',sourceWeightUnit:'KG',mappingStatus:'SUGGESTED',containerNumbers:['TEST-C1']}];
   state.calls.push({method:'POST',url,fileName:file.name,size:file.size});state.sessions.set(id,session);return {data:copy(session)};
  }
  state.calls.push({method:'POST',url,body:copy(body)});
  if(url==='/bl-imports/batch/targets')return {data:body.numbers.map(number=>({number,bills:[]}))};
  if(url==='/bl-imports/batch/journeys/preview')return {data:{groups:[{key:'synthetic-group',id:'synthetic-group',documents:body.documents.map(d=>({sessionId:d.sessionId,billNumber:d.fields.billNumber,originalName:state.sessions.get(d.sessionId).originalName,containerCount:0})),mode:'NEW',fields:{vesselName:body.documents[0].fields.vesselName,voyageNumber:'37/26',period:'2026-10',destination:'Synthetic port'},candidates:[]}]}};
  if(url==='/bl-imports/batch/commit'){
   if(body.confirmed!==true||body.action!=='CREATE'||body.journeyPlan?.mode!=='NEW')throw Error('Wrong synthetic commit contract');
   const saved={createdBillIds:['synthetic-bill'],billIds:['synthetic-bill'],journeyIds:['synthetic-journey'],journeyTarget:{id:'synthetic-journey',identity:'synthetic',fields:{vesselName:body.fields.vesselName,voyageNumber:'37/26',period:'2026-10',destination:'Synthetic port'}}};
   state.sessions.get(body.sessionId).saved=saved;return {data:copy(saved)};
  }
  return reject('POST',url);
 },
 delete:url=>reject('DELETE',url),put:url=>reject('PUT',url),patch:url=>reject('PATCH',url)
};export default api;`;

const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {MemoryRouter} from 'react-router-dom';import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';import {AuthProvider} from '/src/context/AuthContext.jsx';import DocumentBatch from '/src/pages/BL/DocumentBatch.jsx';
import {TableToolbar} from '/src/components/jpt/Workspace.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const query=new URLSearchParams(location.search),language=query.get('language')||'id',capture=query.get('capture')||'resume',tr=(id,en)=>language==='en'?en:id;
const checks=[],layouts=[],state=globalThis.__batchFixture,key='scmu_document_batch_synthetic-browser-user_new_shipments';
localStorage.clear();sessionStorage.clear();localStorage.setItem('scmu_user',JSON.stringify({id:'synthetic-browser-user',role:'ADMIN'}));
const container=createRoot(document.getElementById('root'));
const mount=()=>flushSync(()=>container.render(<LanguageProvider initialLanguage={language}><AuthProvider><MemoryRouter><main className="app-workspace p-4 min-w-0 space-y-4" data-synthetic-mount={language}><h1 className="text-lg font-semibold">Synthetic DocumentBatch verification</h1><TableToolbar action={<DocumentBatch createJourneys onSaved={async()=>{state.refreshes++;}}/>}><input className="input-field flex-1 min-w-0" aria-label="Synthetic search" placeholder="Synthetic search"/></TableToolbar></main></MemoryRouter></AuthProvider></LanguageProvider>));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);};
const wait=async(fn,message)=>{for(let i=0;i<250;i++){if(fn())return;await pause(30);}throw Error('Timed out: '+message+'; visible buttons: '+[...document.querySelectorAll('button')].filter(visible).map(n=>n.textContent.trim()).join(' | '));};
const visible=n=>!!n&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&getComputedStyle(n).visibility!=='hidden';
const button=(label,scope=document)=>[...scope.querySelectorAll('button')].find(n=>visible(n)&&(n.textContent.trim()===label||[...n.children].some(c=>c.textContent.trim()===label)));
const click=async(label,scope=document)=>{await wait(()=>{const n=button(label,scope);return n&&!n.disabled;},label);button(label,scope).click();await pause(80);};
const dialog=()=>[...document.querySelectorAll('[role="dialog"]')].at(-1);
const count=url=>state.calls.filter(call=>call.url===url).length;
const geometry=stage=>{
 const d=dialog(),r=d?.getBoundingClientRect();
 check(document.documentElement.scrollWidth<=innerWidth+1,stage+': no page horizontal overflow');
 if(d){check(r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1,stage+': dialog inside viewport');check(d.scrollWidth<=d.clientWidth+1,stage+': no dialog horizontal overflow');}
 layouts.push({stage,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,dialog:r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom}:null});
};
const finish=stage=>{check(state.forbidden.length===0,'no unmocked API calls');document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,synthetic:true,language,width:innerWidth,stage,checks,layouts,calls:state.calls,refreshes:state.refreshes}));};
const upload=async name=>{
 const picker=document.querySelector('[data-document-batch] input[type=file]');check(!!picker,'real file picker mounted');
 const transfer=new DataTransfer();transfer.items.add(new File(['%PDF-1.4\\n% synthetic fixture only\\n%%EOF'],name,{type:'application/pdf'}));picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
 await wait(()=>button(tr('Periksa','Review'))&&!button(tr('Periksa','Review')).disabled,'synthetic upload ready');
 check(document.querySelector('[data-document-batch]').textContent.includes(name),'synthetic source upload appears in queue');
};
const openNew=async()=>{await click(tr('Tambah pengiriman','Add shipment'));await wait(()=>document.querySelector('[data-shipment-entry]'),'source chooser');geometry('source chooser');};
const chooseUpload=async()=>{await click(tr('Unggah B/L','Upload B/Ls'));await wait(()=>document.querySelector('[data-document-batch]'),'upload queue');};
const review=async corrected=>{
 await click(tr('Periksa','Review'));await wait(()=>document.querySelector('[data-batch-review]'),'actual review dialog');geometry('review');
 check(!dialog().querySelector('select[aria-label="'+tr('Jenis dokumen','Document type')+'"]'),'B/L review has no document-type selector');
 const ack=dialog().querySelector('[data-bl-type-ack]');check(!!ack,'unknown source has explicit B/L acknowledgment');check(button(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog()).disabled,'unrecognized source cannot be reviewed silently');
 await click(tr('Terima pencocokan','Accept matching'),dialog());
 check(count('/bl-imports/batch/commit')===0,'accept matching stages without saving');
 await wait(()=>button(tr('Batalkan penerimaan pencocokan','Revoke matching acceptance'),dialog()),'accepted mapping staged');
 const acceptance=button(tr('Batalkan penerimaan pencocokan','Revoke matching acceptance'),dialog());acceptance.scrollIntoView({block:'center'});await pause(50);
 const ar=acceptance.getBoundingClientRect();check(ar.left>=0&&ar.right<=innerWidth&&ar.bottom<=button(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog()).getBoundingClientRect().top,'matching action scrolls above footer');geometry('matching acceptance');
 await click(tr('Batalkan penerimaan pencocokan','Revoke matching acceptance'),dialog());await click(tr('Terima pencocokan','Accept matching'),dialog());
 check(!!dialog().querySelector('[data-bl-reading-warning]'),'incomplete extraction warning visible');ack.click();await pause(30);
 const vessel=dialog().querySelector('input[aria-label="'+tr('Nama kapal','Vessel name')+'"]');check(!!vessel,'translated vessel input available');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(vessel,corrected);vessel.dispatchEvent(new Event('input',{bubbles:true}));await pause(80);
 const confirm=dialog().querySelector('input[type=checkbox]:not([data-bl-type-ack])');await wait(()=>confirm&&!confirm.disabled,'review lookup complete');confirm.click();await pause(30);
 if(capture==='review'){confirm.scrollIntoView({block:'center'});await pause(30);const cr=confirm.getBoundingClientRect(),fr=button(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog()).getBoundingClientRect();check(cr.top>=0&&cr.bottom<=fr.top,'last review acknowledgment scrolls above footer');geometry('review confirmation');finish('review');return false;}
 await click(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog());await wait(()=>!document.querySelector('[data-batch-review]'),'review closes');
 check(count('/bl-imports/batch/commit')===0,'review does not save');return true;
};
(async()=>{try{
 mount();await wait(()=>button(tr('Tambah pengiriman','Add shipment'))&&!button(tr('Tambah pengiriman','Add shipment')).disabled,'restoration finished');
 await openNew();check(!document.querySelector('[data-batch-drafts]'),'fresh profile has no drafts');await chooseUpload();
 check(!button(tr('Simpan','Save')),'upload step does not offer premature Save');check(button(tr('Lanjutkan ke pengelompokan','Continue to grouping')).disabled,'grouping blocked before review');
 await upload('SYNTHETIC-saved.pdf');geometry('uploaded queue');if(!await review('Corrected synthetic vessel'))return;
 await click(tr('Lanjutkan ke pengelompokan','Continue to grouping'));await wait(()=>document.querySelector('[data-journey-import-groups]'),'grouping');geometry('grouping');
 check(count('/bl-imports/batch/commit')===0,'grouping is preview only');const save=button(tr('Simpan','Save'),dialog());check(!!save&&save.disabled,'Save requires grouping confirmation');
 const groupConfirm=dialog().querySelector('input[type=checkbox]');groupConfirm.click();await wait(()=>!save.disabled,'group confirmation enables Save');
 const footerButtons=[...save.parentElement.querySelectorAll('button')].filter(visible);check(footerButtons.at(-1)===save,'primary Save is last footer action');check(save.className.includes('btn-primary'),'final Save uses primary style');
 const sr=save.getBoundingClientRect();check(sr.left>=0&&sr.right<=innerWidth&&sr.top>=0&&sr.bottom<=innerHeight,'primary Save remains visible inside viewport');
 if(capture==='grouping'){finish('grouping');return;}
 await click(tr('Simpan','Save'),dialog());await wait(()=>!document.querySelector('[role=dialog]')&&document.querySelector('[data-batch-receipt]'),'save closes and receipt appears');
 geometry('receipt');check(count('/bl-imports/batch/commit')===1,'exactly one final save');check(state.refreshes===1,'saved list refreshed once');
 const receipt=document.querySelector('[data-batch-receipt]');check(receipt.textContent.includes(tr('Pengiriman dan dokumen berhasil disimpan.','Shipment and documents saved.')),'translated success receipt visible');check(receipt.querySelector('a').getAttribute('href')==='/shipments/synthetic-journey?tab=summary','receipt links to saved shipment');
 const committed=state.calls.find(c=>c.url==='/bl-imports/batch/commit');check(committed.body.fields.cargoMappingAccepted===true&&!committed.body.fields.cargoMappingAcceptance,'save sends explicit acceptance command without audit forgery');check(committed.body.fields.vesselName==='Corrected synthetic vessel','review correction reaches save payload');check(state.sessions.get('synthetic-1').saved.billIds[0]==='synthetic-bill','synthetic save state independently read back');
 if(capture==='receipt'){finish('receipt');return;}
 await openNew();await chooseUpload();check(!document.querySelector('[data-document-batch]').textContent.includes('SYNTHETIC-saved.pdf'),'next job queue is empty');check(!document.querySelector('[data-pagination]'),'short/empty queue has no pagination');
 await upload('SYNTHETIC-unsaved.pdf');await click(tr('Tutup','Close'),dialog());await wait(()=>!dialog(),'unsaved job closes');
 check(count('/bl-imports/batch/commit')===1,'closing unsaved job never saves');await pause(100);const parked=JSON.parse(sessionStorage.getItem(key));check(parked.version===2&&parked.drafts.length===1&&parked.drafts[0].rows[0].id==='synthetic-2','unfinished job parked separately in v2 storage');
 // Remount the actual provider tree: restoration must park, not auto-populate, the queue.
 flushSync(()=>container.render(null));mount();await wait(()=>button(tr('Tambah pengiriman','Add shipment'))&&!button(tr('Tambah pengiriman','Add shipment')).disabled,'remount restores parked draft');
 await openNew();check(!!document.querySelector('[data-batch-drafts]'),'unfinished draft offered separately');await chooseUpload();
 check(!document.querySelector('[data-document-batch]').textContent.includes('SYNTHETIC-unsaved.pdf'),'new job does not automatically restore parked queue');await click(tr('Tutup','Close'),dialog());await wait(()=>!dialog(),'empty job closes');
 await openNew();await click(tr('Lanjutkan draf','Continue draft'));await wait(()=>document.querySelector('[data-document-batch]')?.textContent.includes('SYNTHETIC-unsaved.pdf'),'explicit Resume draft');
 geometry('resumed draft');check(!document.querySelector('[data-document-batch]').textContent.includes('SYNTHETIC-saved.pdf'),'completed upload excluded from resumed draft');check(button(tr('Lanjutkan ke pengelompokan','Continue to grouping')).disabled,'resumed source requires review');check(count('/bl-imports/batch/commit')===1,'resume never repeats final save');finish('resumed draft');
}catch(error){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,synthetic:true,language,width:innerWidth,checks,layouts,error:error.stack,calls:state.calls}));}})();`;

const entryId=path.join(root,'frontend','__document-batch-browser.jsx').replaceAll('\\','/');
const mockId='\0synthetic-document-batch-api';
const blockedRequests=[];
const server=await createServer({
 root:path.join(root,'frontend'),configFile:false,envFile:false,cacheDir:path.join(output,'vite-cache'),
 plugins:[{name:'safe-document-batch-fixture',enforce:'pre',
  resolveId(value,importer){if(value==='/__document-batch-browser.jsx')return entryId;if(/(?:^|\/)api\/client(?:\.js)?$/.test(value.replaceAll('\\','/'))&&importer)return mockId;},
  load(value){if(value===mockId)return mockApi;if(value.replaceAll('\\','/')===entryId)return entry;},
  configureServer(s){s.middlewares.use(async(req,res,next)=>{
   if(/^\/(?:api|uploads)(?:\/|$)/.test(req.url)){blockedRequests.push(req.url);res.statusCode=403;res.end('No live API/upload access permitted');return;}
   if(!req.url.startsWith('/__document-batch-browser.html'))return next();
   res.setHeader('Content-Type','text/html; charset=utf-8');
   res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'");
   res.end(await s.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__document-batch-browser.jsx"></script></body></html>'));
  });}
 },react()],
 optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react-dom','react-router-dom','react/jsx-runtime']},
 server:{host:'127.0.0.1',port:0,strictPort:false,hmr:false,proxy:{}}
});
const results=[];
try{
 await server.listen();
 for(const width of [1440,390])for(const language of ['id','en'])for(const capture of ['review','grouping','receipt','resume']){
  const screenshot=path.join(output,language+'-'+width+'-'+capture+'.png');
  const result=await checkPage({chrome,output,width,height:1000,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__document-batch-browser.html?language='+language+'&capture='+capture,screenshot});
  results.push({language,width,capture,screenshot,...result});
  await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,liveDatabase:false,envFile:false,configFile:false,sourceAtStart,blockedRequests,results},null,2));
  assert(result.ok,language+' '+width+' '+capture+': '+result.error);
  console.log('PASS '+language+' '+width+' '+capture+' ('+result.checks.length+' assertions); screenshot '+screenshot);
 }
 assert.equal(results.length,16);assert.equal(blockedRequests.length,0);
 const sourceAtEnd=await fingerprint();
 await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,liveDatabase:false,envFile:false,configFile:false,sourceAtStart,sourceAtEnd,sourceStable:JSON.stringify(sourceAtStart)===JSON.stringify(sourceAtEnd),blockedRequests,results},null,2));
 assert.deepEqual(sourceAtEnd,sourceAtStart,'Fixture source changed during browser verification; rerun against the completed parent edits');
 console.log('PASS synthetic DocumentBatch lifecycle in real Chrome; results '+path.join(output,'results.json'));
}finally{await server.close();}
