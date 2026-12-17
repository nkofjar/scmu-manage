// Safe synthetic UI contract: real Chrome + actual component/providers, no live API.
// Run: node scripts/test-document-batch-browser.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {mkdir, writeFile, access, readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {createServer as createHttpServer} from 'node:http';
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
const sourceFiles=['scripts/test-document-batch-browser.mjs','scripts/browser-check.mjs','frontend/src/App.jsx','frontend/src/pages/Shipments/Journeys.jsx','frontend/src/pages/Shipments/JourneyDetail.jsx','frontend/src/pages/BL/ManualShipmentEntry.jsx','frontend/src/pages/BL/manualShipmentModel.mjs','frontend/src/pages/BL/shipmentSourceLedger.mjs','frontend/src/pages/BL/manualShipmentText.mjs','frontend/src/pages/BL/DocumentBatch.jsx','frontend/src/pages/BL/ShipmentBatchWorkspace.jsx','frontend/src/pages/BL/shipmentBatchWorkspace.css','frontend/src/pages/BL/CargoMappingReview.jsx','frontend/src/pages/BL/cargoMappingModel.mjs','frontend/src/i18n/registerEnglish.mjs','frontend/src/i18n/bl.mjs','frontend/src/i18n/workspace.mjs','frontend/src/components/jpt/Workspace.jsx','frontend/src/components/jpt/DocumentPreview.jsx','frontend/src/pages/Shipments/JourneyImportGroups.jsx'];
const fingerprint=async()=>Object.fromEntries(await Promise.all(sourceFiles.map(async file=>[file,createHash('sha256').update(await readFile(path.join(root,file))).digest('hex')])));
const sourceAtStart=await fingerprint();

function originalText(name){
 const line='BT /F1 16 Tf 35 525 Td ('+name+') Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 594] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+line.length+' >>\nstream\n'+line+'\nendstream'];
 let pdf='%PDF-1.4\n% synthetic fixture only\n';const offsets=[];
 objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
 return pdf+'xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Root 1 0 R /Size '+(objects.length+1)+' >>\nstartxref\n'+pdf.length+'\n%%EOF';
}
const mockApi=`
const originalText=${originalText.toString()};
const state=globalThis.__batchFixture={sessions:new Map(),calls:[],refreshes:0,forbidden:[],manual:null};
const copy=value=>structuredClone(value);
const reject=(method,url)=>{state.forbidden.push(method+' '+url);throw Error('Forbidden fixture API '+method+' '+url);};
const api={
 async get(url){state.calls.push({method:'GET',url});if(url.startsWith('/journeys?')){state.refreshes++;return {data:{data:[],page:1,limit:25,total:0,summary:{}}};}if(url==='/journeys/legacy-target')return {data:{id:'legacy-target',bills:[],origins:[],files:[],data:{periodConfirmed:true},number:'LEGACY',vesselName:'Synthetic vessel',voyageNumber:'37/26'}};const id=url.split('/').at(-1);if(url==='/bl-imports/batch/'+id&&state.sessions.has(id)){if(state.restoreGate)await state.restoreGate;const {bytes,...session}=state.sessions.get(id);return {data:copy(session)};}const source=state.sessions.get(url.match(/^\\/bl-imports\\/([^/]+)\\/file$/)?.[1]);if(source)return {data:source.bytes};return reject('GET',url);},
 async post(url,body){
  if(url==='/bl-imports/batch/file'){
   if(!(body instanceof FormData))throw Error('Expected real FormData');const file=body.get('file');
   if(!(file instanceof File)||!file.name.startsWith('SYNTHETIC-')||(await file.text())!==originalText(file.name))throw Error('Only generated synthetic files allowed');
   const id='synthetic-'+(state.sessions.size+1),session={id,originalName:file.name,mimeType:'application/pdf',documentType:file.name==='SYNTHETIC-saved.pdf'?'UNKNOWN':'BILL_OF_LADING',fields:{billNumber:'TEST-BL-'+id,vesselName:'Synthetic vessel',voyageNumber:'37/26',portOfDischarge:'Synthetic port',containers:[]},warnings:['Hasil OCR perlu diperiksa, terutama nomor B/L, kontainer, segel, dan tanggal.','Nomor segel berbeda untuk TEST-C1. Periksa sumber.'],targets:[]};
   session.fields.carrierName='TEMAS';session.fields.containers=[{number:'TEST-C1',seal:'SEAL-C1',containerType:'20GP'}];session.fields.cargoGroups=[{id:'g1',containerType:'20GP',containerCount:1,description:'SYNTHETIC CARGO',sourceWeight:'22650',sourceWeightUnit:'KG',mappingStatus:'SUGGESTED',containerNumbers:['TEST-C1']}];
   state.calls.push({method:'POST',url,fileName:file.name,size:file.size});state.sessions.set(id,{...session,bytes:file});return {data:copy(session)};
  }
  state.calls.push({method:'POST',url,body:copy(body)});
  if(url==='/journeys/manual-entry'){state.manual=copy(body);return {data:{operationId:body.operationId,journeyId:'81123e40-1694-4ada-bc16-0a077b65e001',bills:[]}};}
  if(url==='/bl-imports/batch/targets')return {data:body.numbers.map(number=>({number,bills:[]}))};
  if(url==='/bl-imports/batch/journeys/preview')return {data:{groups:[{key:'synthetic-group',id:'synthetic-group',documents:body.documents.map(d=>({sessionId:d.sessionId,billNumber:d.fields.billNumber,originalName:state.sessions.get(d.sessionId).originalName,containerCount:0})),mode:'NEW',fields:{vesselName:body.documents[0].fields.vesselName,voyageNumber:'37/26',period:'2026-10',destination:'Synthetic port'},candidates:[]}]}};
  if(url==='/bl-imports/batch/commit'){
   if(body.confirmed!==true||body.action!=='CREATE'||(body.journeyId ? body.journeyId!=='legacy-target'||body.journeyPlan!==undefined : body.journeyPlan?.mode!=='NEW'))throw Error('Wrong synthetic commit contract');
   const saved={createdBillIds:['synthetic-bill'],billIds:['synthetic-bill'],journeyIds:['synthetic-journey'],journeyTarget:{id:'synthetic-journey',identity:'synthetic',fields:{vesselName:body.fields.vesselName,voyageNumber:'37/26',period:'2026-10',destination:'Synthetic port'}}};
   state.sessions.get(body.sessionId).saved=saved;return {data:copy(saved)};
  }
  return reject('POST',url);
 },
 delete:url=>reject('DELETE',url),put:url=>reject('PUT',url),patch:url=>reject('PATCH',url)
};export default api;`;

const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import App from '/src/App.jsx';
import DocumentBatch from '/src/pages/BL/DocumentBatch.jsx';
import {BrowserRouter} from 'react-router-dom';
import {AuthProvider} from '/src/context/AuthContext.jsx';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import {usePagedResource} from '/src/components/jpt/Workspace.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const originalText=${originalText.toString()};
const query=new URLSearchParams(location.search),language=query.get('language')||'id',capture=query.get('capture')||'resume',tr=(id,en)=>language==='en'?en:id;
const checks=[],layouts=[],state=globalThis.__batchFixture,key='scmu_document_batch_synthetic-browser-user_new_shipments';
localStorage.clear();sessionStorage.clear();localStorage.setItem('scmu_language',language);localStorage.setItem('scmu_user',JSON.stringify({id:'synthetic-browser-user',role:'ADMIN'}));
history.replaceState(null,'',capture==='journey'?'/shipments/legacy-target?tab=bills':capture==='slow-auto'?'/bl-register/new':'/bl-register');
const container=createRoot(document.getElementById('root'));
const mount=()=>flushSync(()=>container.render(<App/>));
// Explicit independent legacy consumer: never exposed by the shipment page.
const legacyHost=document.createElement('section');legacyHost.dataset.syntheticLegacyConsumer='';document.body.append(legacyHost);
const legacyRoot=createRoot(legacyHost);
function LegacyConsumer(){
 const resource=usePagedResource('/journeys',{});
 return <DocumentBatch createJourneys blOnly resumeOnly onSaved={resource.reload}/>;
}
const mountLegacy=()=>flushSync(()=>legacyRoot.render(<LanguageProvider><BrowserRouter><AuthProvider><LegacyConsumer/></AuthProvider></BrowserRouter></LanguageProvider>));
const unmountLegacy=()=>flushSync(()=>legacyRoot.render(null));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);};
const wait=async(fn,message)=>{for(let i=0;i<250;i++){if(fn())return;await pause(30);}throw Error('Timed out: '+message+'; visible buttons: '+[...document.querySelectorAll('button')].filter(visible).map(n=>n.textContent.trim()).join(' | '));};
const visible=n=>!!n&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&getComputedStyle(n).visibility!=='hidden';
const button=(label,scope=document)=>[...scope.querySelectorAll('button')].find(n=>visible(n)&&(n.textContent.trim()===label||[...n.children].some(c=>c.textContent.trim()===label)));
const click=async(label,scope=document)=>{await wait(()=>{const n=button(label,scope);return n&&!n.disabled;},label);button(label,scope).click();await pause(80);};
const dialog=()=>[...document.querySelectorAll('[role="dialog"]')].at(-1);
const count=url=>state.calls.filter(call=>call.url===url).length;
const legacyMethods=Object.fromEntries(['getItem','setItem','removeItem','clear'].map(method=>[method,Storage.prototype[method]]));
const legacyValue=()=>legacyMethods.getItem.call(sessionStorage,key);
const legacyReads=()=>state.calls.filter(call=>call.method==='GET'&&call.url.startsWith('/bl-imports/')).length;
const watchLegacy=()=>{
 state.legacyStorage={reads:0,writes:0};state.legacyReadsAtWatch=legacyReads();
 for(const method of ['getItem','setItem','removeItem','clear']){
  const original=legacyMethods[method];
  Storage.prototype[method]=function(...args){if(this===sessionStorage&&(method==='clear'||args[0]===key))state.legacyStorage[method==='getItem'?'reads':'writes']++;return original.apply(this,args);};
 }
};
const untouchedLegacy=(seed,stage)=>{
 check(!document.querySelector('[data-legacy-upload-recovery]'),stage+': legacy recovery is absent from editor and list');
 check(legacyReads()===state.legacyReadsAtWatch,stage+': no legacy source GET');
 check(state.legacyStorage.reads===0&&state.legacyStorage.writes===0,stage+': no legacy storage reads or mutations');
 check(legacyValue()===seed,stage+': exact legacy storage preserved');
};
const geometry=stage=>{
 const d=dialog(),r=d?.getBoundingClientRect();
 check(document.documentElement.scrollWidth<=innerWidth+1,stage+': no page horizontal overflow');
 if(d){check(r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1,stage+': dialog inside viewport');check(d.scrollWidth<=d.clientWidth+1,stage+': no dialog horizontal overflow');}
 layouts.push({stage,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,dialog:r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom}:null});
};
const finish=stage=>{check(state.forbidden.length===0,'no unmocked API calls');document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,synthetic:true,language,width:innerWidth,stage,checks,layouts,calls:state.calls,refreshes:state.refreshes}));};
const upload=async name=>{
 const picker=document.querySelector('[data-document-batch] input[type=file]');check(!!picker,'real file picker mounted');
 const transfer=new DataTransfer();transfer.items.add(new File([originalText(name)],name,{type:'application/pdf'}));picker.files=transfer.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
 await wait(()=>button(tr('Periksa','Review'))&&!button(tr('Periksa','Review')).disabled,'synthetic upload ready');
 check(document.querySelector('[data-document-batch]').textContent.includes(name),'synthetic source upload appears in queue');
};
const immediate=()=>{
 check(!!document.querySelector('[data-journey-list]'),'real /bl-register Journeys route mounted');
 check(!!dialog().querySelector('[data-manual-shipment]')&&!!dialog().querySelector('[data-packing-editor-paper]'),'first opens unified data and KANTOR C');
 check(!dialog().querySelector('[data-document-batch]')&&!dialog().querySelector('[data-batch-summary]')&&!dialog().querySelector('[data-batch-drafts]'),'no legacy queue or draft summary in the new create form');
 check(!document.querySelector('[data-legacy-upload-recovery]')&&!button(tr('Lanjutkan draf unggahan lama','Continue older upload draft'),dialog()),'legacy recovery is absent while the unified editor is open');
 geometry('direct editor');
};
const openNew=async()=>{const before=state.calls.filter(call=>call.method!=='GET').length;await click(tr('Tambah pengiriman','Add shipment'));immediate();check(state.calls.filter(call=>call.method!=='GET').length===before,'opening editor is not a write');};
const setInput=(scope,label,value)=>{const field=[...scope.querySelectorAll('input[aria-label="'+label+'"], input[name="'+label+'"]')].find(visible);check(!!field,'field available: '+label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));};
const mobileOriginal=async()=>{if(innerWidth<768)await click(tr('Dokumen asli','Original document'),dialog());};
const mobileForm=async()=>{if(innerWidth<768)await click(tr('Form','Form'),dialog());};
const review=async (corrected,file='SYNTHETIC-saved.pdf')=>{
 await click(tr('Periksa','Review'),dialog());await wait(()=>document.querySelector('[data-batch-review]'),'actual review dialog');geometry('review');
 check(!dialog().querySelector('select[aria-label="'+tr('Jenis dokumen','Document type')+'"]'),'B/L review has no document-type selector');
 const ack=dialog().querySelector('[data-bl-type-ack]');check(!!ack,'unknown source has explicit B/L acknowledgment');check(button(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog()).disabled,'unrecognized source cannot be reviewed silently');
 await click(tr('Terima pencocokan','Accept matching'),dialog());
 check(count('/bl-imports/batch/commit')===0,'accept matching stages without saving');
 await wait(()=>button(tr('Batalkan penerimaan pencocokan','Revoke matching acceptance'),dialog()),'accepted mapping staged');
 const acceptance=button(tr('Batalkan penerimaan pencocokan','Revoke matching acceptance'),dialog());acceptance.scrollIntoView({block:'center'});await pause(50);
 const ar=acceptance.getBoundingClientRect();check(ar.left>=0&&ar.right<=innerWidth&&ar.bottom<=button(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog()).getBoundingClientRect().top,'matching action scrolls above footer');geometry('matching acceptance');
 await click(tr('Batalkan penerimaan pencocokan','Revoke matching acceptance'),dialog());await click(tr('Terima pencocokan','Accept matching'),dialog());
 check(!!dialog().querySelector('[data-bl-reading-warning]'),'incomplete extraction warning visible');ack.click();await pause(30);
 setInput(dialog(),tr('Nama kapal','Vessel name'),corrected);await pause(80);
 await mobileOriginal();
 await wait(()=>dialog().querySelector('[data-review-original] a[download]'),'exact original rendered');
 const original=dialog().querySelector('[data-review-original] a[download]');check(visible(original)&&original.download===file,'original belongs to the selected B/L');
 check(await (await fetch(original.href)).text()===originalText(file),'original PDF bytes are unchanged by field corrections');
 await mobileForm();
 check(![...dialog().querySelectorAll('summary')].some(n=>n.textContent.includes('Catatan pembacaan sumber')),'source diagnostics disclosure removed');
 const problem=dialog().querySelector('[data-source-problem]');
 check(visible(problem)&&problem.textContent===tr('Ada data PDF yang belum terbaca atau bertentangan. Periksa dokumen asli dan koreksi isian.','Some PDF data is unreadable or conflicting. Check the original document and correct the entries.'),'actual source conflict stays actionable outside disclosure');
 check(!dialog().textContent.includes('Hasil OCR perlu diperiksa'),'routine parser diagnostic stays internal');
 const confirm=dialog().querySelector('[data-batch-review] input[type=checkbox]:not([data-bl-type-ack])');await wait(()=>confirm&&!confirm.disabled,'review lookup complete');confirm.click();await pause(30);
 if(capture==='review'){confirm.scrollIntoView({block:'center'});await pause(30);const cr=confirm.getBoundingClientRect(),fr=button(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog()).getBoundingClientRect();check(cr.top>=0&&cr.bottom<=fr.top,'last review acknowledgment scrolls above footer');geometry('review confirmation');finish('review');return false;}
 await click(tr('Tandai sudah diperiksa','Mark as reviewed'),dialog());await wait(()=>!document.querySelector('[data-batch-review]'),'review closes');
 check(count('/bl-imports/batch/commit')===0,'review does not save');return true;
};
const seedDraft=(id, name, unknown=false)=>{
 const row={id,originalName:name,mimeType:'application/pdf',documentType:unknown?'UNKNOWN':'BILL_OF_LADING',fields:{billNumber:'TEST-BL-'+id,vesselName:'Synthetic vessel',voyageNumber:'37/26',portOfDischarge:'Synthetic port',containers:[{number:'TEST-C1',seal:'SEAL-C1',containerType:'20GP'}],carrierName:'TEMAS',cargoGroups:[{id:'g1',containerType:'20GP',containerCount:1,description:'SYNTHETIC CARGO',sourceWeight:'22650',sourceWeightUnit:'KG',mappingStatus:'SUGGESTED',containerNumbers:['TEST-C1']}]},warnings:['Hasil OCR perlu diperiksa, terutama nomor B/L, kontainer, segel, dan tanggal.','Nomor segel berbeda untuk TEST-C1. Periksa sumber.'],targets:[]};
 state.sessions.set(id,{...row,bytes:new Blob([originalText(name)],{type:row.mimeType})});return row;
};
const closeUnified=async()=>{
 await click(tr('Tutup','Close'),dialog());
 await wait(()=>!dialog()||button(tr('Simpan draf dan tutup','Keep draft and close'),dialog()),'unified close or draft prompt');
 if(dialog())await click(tr('Simpan draf dan tutup','Keep draft and close'),dialog());
 await wait(()=>!dialog(),'unified editor closes to list');
 check(!!document.querySelector('[data-journey-list]'),'closing unified editor returns to list');
};
const handoff=async(seed)=>{
 if(dialog()?.querySelector('[data-manual-shipment]'))await closeUnified();
 check(!dialog(),'independent legacy consumer starts outside the unified editor');
 check(!document.querySelector('[data-legacy-upload-recovery]'),'shipment list has no legacy recovery disclosure');
 if(seed!==undefined)untouchedLegacy(seed,'before explicit independent legacy mount');
 if(!legacyHost.hasChildNodes())mountLegacy();
 await wait(()=>legacyHost.querySelector('[data-batch-drafts]'),'independent legacy consumer restores parked drafts');
 await click(tr('Lanjutkan draf unggahan lama','Continue older upload draft'),legacyHost);
};
(async()=>{try{
 if(capture==='journey'){
  mount();await wait(()=>document.querySelector('[data-journey-detail]'),'actual existing journey route');
  const actions=document.querySelector('[data-journey-bill-actions]');
  await click(tr('Tambah B/L','Add B/L'),actions);await click(tr('Unggah dokumen','Upload document'),actions);
  check(!!dialog().querySelector('[data-document-batch]')&&!dialog().querySelector('[data-manual-shipment]'),'existing-journey consumer keeps legacy B/L queue');
  check(!!button(tr('Isi manual','Enter manually'),actions),'existing-journey manual action remains');
  await upload('SYNTHETIC-saved.pdf');if(!await review('Corrected synthetic vessel'))return;
  check(!button(tr('Lanjutkan ke pengelompokan','Continue to grouping'),dialog()),'existing-journey attachment is not grouped');
  const save=button(tr('Simpan','Save'),dialog());check(save&&!save.disabled,'review enables exact scoped save');
  await click(tr('Simpan','Save'),dialog());await wait(()=>!dialog()&&document.querySelector('[data-batch-receipt]'),'existing save closes and shows receipt');
  const committed=state.calls.filter(c=>c.url==='/bl-imports/batch/commit');
  check(committed.length===1&&committed[0].body.journeyId==='legacy-target'&&!committed[0].body.journeyPlan,'one existing-journey scoped commit');
  check(count('/journeys/manual-entry')===0,'non-direct consumer does not use manual create');finish('journey');return;
 }
 if(capture.startsWith('slow-')){
  const saved=seedDraft('slow-draft','SYNTHETIC-parked.pdf');let release;state.restoreGate=new Promise(resolve=>{release=resolve;});
  const seed=JSON.stringify({version:2,drafts:[{id:'parked',rows:[saved]}]});sessionStorage.setItem(key,seed);
  watchLegacy();mount();
  if(capture==='slow-click'){await wait(()=>document.querySelector('[data-journey-list]'),'list mounted without editor');untouchedLegacy(seed,'initial shipment list');await openNew();}else {await wait(()=>dialog(),'auto-open does not wait for parked draft');immediate();}
  await pause(150);untouchedLegacy(seed,'slow source before manual edit');
  const form=dialog().querySelector('[data-manual-shipment]');setInput(form,'vesselName','Manual during restore');await pause(70);
  untouchedLegacy(seed,'manual edit while source would be pending');
  release();await pause(200);
  check(!document.querySelector('[data-batch-drafts]')&&!document.querySelector('[data-document-batch]'),'source readiness never hydrates legacy drafts in unified editor');
  check(form.querySelector('[name=vesselName]').value==='Manual during restore','source readiness does not replace unified form');
  untouchedLegacy(seed,'after slow source release');
  await closeUnified();
  check(!document.querySelector('[data-legacy-upload-recovery]'),'closing editor leaves no legacy recovery on the list');
  untouchedLegacy(seed,'closed editor before recovery opt-in');
  await openNew();check(dialog().querySelector('[name=vesselName]').value==='Manual during restore','reopening preserves manual values without legacy recovery');
  untouchedLegacy(seed,'reopened unified editor');
  await closeUnified();flushSync(()=>container.render(null));mount();
  await wait(()=>document.querySelector('[data-journey-list]'),'remounted shipment list');await pause(150);
  untouchedLegacy(seed,'remounted shipment list');await openNew();
  check(dialog().querySelector('[name=vesselName]').value==='Manual during restore','manual values survive list and editor remount');
  untouchedLegacy(seed,'remounted unified editor');await closeUnified();untouchedLegacy(seed,'remounted editor closes to list');
  check(count('/journeys/manual-entry')===0,'No implicit manual submission');finish(capture);return;
 }
 const first=seedDraft('synthetic-1','SYNTHETIC-saved.pdf',true);
 const second=seedDraft('synthetic-2','SYNTHETIC-unsaved.pdf');
 const other=seedDraft('synthetic-3','SYNTHETIC-other.pdf');
 const seed=JSON.stringify({version:2,drafts:[{id:'saved-job',rows:[first]},{id:'unfinished-job',rows:[second,other]}]});sessionStorage.setItem(key,seed);
 watchLegacy();mount();await openNew();untouchedLegacy(seed,'new editor before explicit legacy recovery');
 setInput(dialog().querySelector('[data-manual-shipment]'),'vesselName','Keep this unified draft');await pause(50);
 untouchedLegacy(seed,'manual draft remains independent');
 await handoff(seed);await wait(()=>dialog()?.querySelector('[data-document-batch]')?.textContent.includes('SYNTHETIC-saved.pdf'),'explicit handoff opens only the selected old draft');
 check(state.legacyStorage.reads>0&&count('/bl-imports/batch/synthetic-1')===1,'legacy storage and source read only after independent legacy mount');
 check(!dialog().querySelector('[data-manual-shipment]')&&!dialog().querySelector('input[type=file]'),'old handoff cannot start a new upload');
 check(button(tr('Lanjutkan ke pengelompokan','Continue to grouping'),dialog()).disabled,'grouping blocked before review');
 if(!await review('Corrected synthetic vessel'))return;
 await click(tr('Lanjutkan ke pengelompokan','Continue to grouping'),dialog());await wait(()=>dialog().querySelector('[data-journey-import-groups]'),'legacy grouping');geometry('grouping');
 check(count('/bl-imports/batch/commit')===0,'grouping is preview only');const save=button(tr('Simpan','Save'),dialog());check(save&&save.disabled,'Save requires grouping confirmation');
 dialog().querySelector('input[type=checkbox]').click();await wait(()=>!save.disabled,'group confirmation enables Save');
 check([...save.parentElement.querySelectorAll('button')].filter(visible).at(-1)===save&&save.className.includes('btn-primary'),'primary Save is last footer action');
 const sr=save.getBoundingClientRect();check(sr.left>=0&&sr.right<=innerWidth&&sr.top>=0&&sr.bottom<=innerHeight,'primary Save remains inside viewport');
 if(capture==='grouping'){finish('grouping');return;}
 const listReads=state.refreshes;await click(tr('Simpan','Save'),dialog());
 await wait(()=>!dialog()&&document.querySelector('[data-batch-receipt]')&&state.refreshes>listReads,'legacy save returns to list, shows receipt and reloads list');
 check(!!document.querySelector('[data-journey-list]')&&!document.querySelector('[data-manual-shipment]'),'legacy save does not automatically reopen unified editor');
 check(count('/bl-imports/batch/commit')===1&&count('/journeys/manual-entry')===0,'one legacy commit and no unified submission');
 check(state.refreshes===listReads+1,'saved list refreshed once');
 const receipt=document.querySelector('[data-batch-receipt]');check(receipt.textContent.includes(tr('Pengiriman dan dokumen berhasil disimpan.','Shipment and documents saved.')),'translated success receipt visible');check(receipt.querySelector('a').getAttribute('href')==='/shipments/synthetic-journey?tab=summary','receipt links to saved shipment');
 const committed=state.calls.find(c=>c.url==='/bl-imports/batch/commit');check(committed.body.fields.cargoMappingAccepted===true&&!committed.body.fields.cargoMappingAcceptance,'save sends explicit acceptance without audit forgery');check(committed.body.fields.vesselName==='Corrected synthetic vessel','review correction reaches save payload');check(state.sessions.get('synthetic-1').saved.billIds[0]==='synthetic-bill','synthetic save state independently read back');
 if(capture==='receipt'){finish('receipt');return;}
 unmountLegacy();
 await openNew();check(dialog().querySelector('[name=vesselName]').value==='Keep this unified draft','reopened unified editor preserves values after legacy save');
 await handoff();await wait(()=>dialog()?.querySelector('[data-document-batch]')?.textContent.includes('SYNTHETIC-unsaved.pdf'),'other parked job opens');
 check(!dialog().textContent.includes('SYNTHETIC-saved.pdf')&&!dialog().querySelector('[data-pagination]'),'no completed row or short pagination in second job');
 const sourceButton=name=>[...dialog().querySelectorAll('[data-document-batch] button')].find(n=>visible(n)&&n.textContent.trim()===tr('Periksa','Review')&&[n.closest('tr'),n.closest('article')].some(row=>row?.textContent.includes(name)));
 const firstButton=sourceButton('SYNTHETIC-unsaved.pdf')||button(tr('Periksa','Review'),dialog());firstButton.click();await wait(()=>dialog()?.querySelector('[data-batch-review]'),'first of two staged sources');
 const vesselLabel=tr('Nama kapal','Vessel name');setInput(dialog(),vesselLabel,'Only first draft');await pause(70);
 await click(tr('Berikutnya','Next'),dialog());await click(tr('Simpan draf lokal','Save local draft'),dialog());
 const vessel=()=>dialog().querySelector('[data-batch-review] input[aria-label="'+vesselLabel+'"]');
 check(vessel().value==='Synthetic vessel','second B/L never inherits first correction');
 await mobileOriginal();await wait(()=>dialog().querySelector('[data-review-original] a[download]')?.download==='SYNTHETIC-other.pdf','private original follows second B/L');
 await mobileForm();setInput(dialog(),vesselLabel,'Discard on second');await pause(70);await click(tr('Sebelumnya','Previous'),dialog());await click(tr('Buang perubahan','Discard changes'),dialog());
 check(vessel().value==='Only first draft','saved local correction remains isolated');
 await mobileOriginal();await wait(()=>dialog().querySelector('[data-review-original] a[download]')?.download==='SYNTHETIC-unsaved.pdf','original rebinds to first B/L');
 await mobileForm();await click(tr('Berikutnya','Next'),dialog());check(vessel().value==='Synthetic vessel','discard leaves second untouched');
 await click(tr('Tutup','Close'),dialog());await click(tr('Tutup','Close'),dialog());
 await wait(()=>!dialog(),'park closes legacy workspace to list');
 check(!!document.querySelector('[data-journey-list]')&&!document.querySelector('[data-manual-shipment]'),'legacy close does not automatically reopen unified editor');
 check(count('/bl-imports/batch/commit')===1,'parking unsaved work does not save');
 await pause(80);const parkedSeed=legacyValue(),parked=JSON.parse(parkedSeed);check(parked.version===2&&parked.drafts.length===1&&parked.drafts[0].rows.length===2,'unfinished work is parked separately in v2 storage');
 unmountLegacy();flushSync(()=>container.render(null));watchLegacy();mount();await openNew();await pause(150);
 check(!dialog().querySelector('[data-document-batch]')&&!dialog().querySelector('[data-batch-drafts]'),'new form does not hydrate or automatically resume parked queue');
 check(dialog().querySelector('[name=vesselName]').value==='Keep this unified draft','manual values survive legacy close and remount');untouchedLegacy(parkedSeed,'remounted unified editor');
 await handoff(parkedSeed);await wait(()=>dialog()?.querySelector('[data-document-batch]')?.textContent.includes('SYNTHETIC-unsaved.pdf'),'explicit Resume');
 geometry('resumed draft');check(button(tr('Lanjutkan ke pengelompokan','Continue to grouping'),dialog()).disabled,'resumed sources require review');check(count('/bl-imports/batch/commit')===1,'resume never repeats commit');finish('resume');
}catch(error){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,synthetic:true,language,width:innerWidth,checks,layouts,error:error.stack,calls:state.calls}));}})();`;

const entryId=path.join(root,'frontend','__document-batch-browser.jsx').replaceAll('\\','/');
const mockId='\0synthetic-document-batch-api',otherPageId='\0synthetic-document-batch-outside-scope';
const blockedRequests=[];
const server=await createServer({
 root:path.join(root,'frontend'),configFile:false,envFile:false,cacheDir:path.join(output,'vite-cache'),
 plugins:[{name:'safe-document-batch-fixture',enforce:'pre',
  resolveId(value,importer){if(value==='/__document-batch-browser.jsx')return entryId;if(/(?:^|\/)api\/client(?:\.js)?$/.test(value.replaceAll('\\','/'))&&importer)return mockId;if(importer?.replaceAll('\\','/').endsWith('/src/App.jsx')&&value.startsWith('./pages/')&&!['./pages/Shipments/Journeys','./pages/Shipments/JourneyDetail'].includes(value))return otherPageId;},
  load(value){if(value===mockId)return mockApi;if(value===otherPageId)return 'export default function OutsideScope(){return null;}';if(value.replaceAll('\\','/')===entryId)return entry;},
  configureServer(s){s.middlewares.use(async(req,res,next)=>{
   if(/^\/(?:api|uploads)(?:\/|$)/.test(req.url)){blockedRequests.push(req.url);res.statusCode=403;res.end('No live API/upload access permitted');return;}
   if(!req.url.startsWith('/__document-batch-browser.html'))return next();
   res.setHeader('Content-Type','text/html; charset=utf-8');
   res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'");
   res.end(await s.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__document-batch-browser.jsx"></script></body></html>'));
  });}
 },react()],
 optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react-dom','react-router-dom','react/jsx-runtime']},
 appType:'custom',server:{middlewareMode:true,hmr:false,ws:false,proxy:{}}
});
const results=[],http=createHttpServer(server.middlewares);
try{
 await new Promise((resolve,reject)=>{http.once('error',reject);http.listen(0,'127.0.0.1',resolve);});
 const captures=['slow-click','slow-auto','review','grouping','receipt','resume','journey'];
 const selected=process.env.SCMU_BATCH_BROWSER_SCENARIO?captures.filter(c=>c===process.env.SCMU_BATCH_BROWSER_SCENARIO):captures;
 assert(selected.length>0,'Unknown DocumentBatch scenario');
 for(const width of [1440,390])for(const language of ['id','en'])for(const capture of selected){
  const screenshot=path.join(output,language+'-'+width+'-'+capture+'.png');
  const result=await checkPage({chrome,output,width,height:1000,url:'http://127.0.0.1:'+http.address().port+'/__document-batch-browser.html?language='+language+'&capture='+capture,screenshot});
  results.push({language,width,capture,screenshot,...result});
  await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,liveDatabase:false,envFile:false,configFile:false,sourceAtStart,blockedRequests,results},null,2));
  assert(result.ok,language+' '+width+' '+capture+': '+result.error);
  console.log('PASS '+language+' '+width+' '+capture+' ('+result.checks.length+' assertions); screenshot '+screenshot);
 }
 assert.equal(results.length,4*selected.length);assert.equal(blockedRequests.length,0);
 const sourceAtEnd=await fingerprint();
 await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,liveDatabase:false,envFile:false,configFile:false,sourceAtStart,sourceAtEnd,sourceStable:JSON.stringify(sourceAtStart)===JSON.stringify(sourceAtEnd),blockedRequests,results},null,2));
 assert.deepEqual(sourceAtEnd,sourceAtStart,'Fixture source changed during browser verification; rerun against the completed parent edits');
 console.log('PASS synthetic DocumentBatch lifecycle in real Chrome; results '+path.join(output,'results.json'));
}finally{await Promise.all([server.close(),new Promise(resolve=>http.close(resolve))]);}