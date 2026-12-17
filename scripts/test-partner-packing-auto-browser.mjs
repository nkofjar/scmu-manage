import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {checkPage} from './browser-check.mjs';

// Actual JourneyDetail + PartnerPackingUpload + VoyagePacking; synthetic API only.
const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
const output=path.join(scratch,'partner-packing-auto-browser-'+Date.now());
await mkdir(output,{recursive:true});
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const chrome=process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe';
assert(existsSync(chrome),'Chrome executable missing: '+chrome);
process.chdir(path.join(root,'frontend'));
async function fingerprint(){
 const files=[];async function visit(dir){for(const item of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,item.name);if(item.isDirectory())await visit(file);else files.push(file);}}
 await visit(path.join(root,'frontend/src'));
 const hashes={};for(const file of files.sort())hashes[path.relative(root,file).replaceAll('\\','/')]=createHash('sha256').update(await readFile(file)).digest('hex');
 hashes['scripts/test-partner-packing-auto-browser.mjs']=createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');return hashes;
}
// No waiting on writers: this run is evidence only for its exact source snapshot.
// The parent runs the final integrated acceptance after all owners finish.
const before=await fingerprint();
assert(existsSync(path.join(root,'frontend/src/pages/Shipments/PartnerPackingUpload.jsx')),'PartnerPackingUpload source is a prerequisite');
const onlyScenario=process.env.SCMU_PARTNER_BROWSER_SCENARIO||'';
const entry=String.raw`import React from 'react';
import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import {AuthProvider} from '/src/context/AuthContext.jsx';
import JourneyDetail from '/src/pages/Shipments/JourneyDetail.jsx';
import JourneyPackingOverview from '/src/pages/Shipments/JourneyPackingOverview.jsx';
import JourneyPackingEditor from '/src/pages/Shipments/JourneyPackingEditor.jsx';
import VoyagePacking from '/src/pages/BL/VoyagePacking.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const language=new URLSearchParams(location.search).get('language')||'id',en=language==='en';
const labels={upload:en?'Upload partner PL':'Upload PL mitra',close:en?'Close':'Tutup',create:'Download Packing List',recover:en?'Reload data':'Muat ulang data',reread:en?'Reread PL':'Baca ulang PL',view:en?'View Packing List':'Lihat Packing List',remove:en?'Delete':'Hapus',cancel:en?'Cancel':'Batal',confirmDelete:en?'Confirm attachment deletion':'Konfirmasi hapus lampiran',reason:en?'Deletion reason':'Alasan penghapusan',edit:en?'Edit details':'Ubah rincian',preview:en?'Preview recap':'Pratinjau rekap'};
const clone=structuredClone,requests=[],unexpected=[],results=[],printed=[],downloads=[];
const append=document.body.appendChild.bind(document.body),anchorClick=HTMLAnchorElement.prototype.click;
document.body.appendChild=node=>{if(node instanceof HTMLIFrameElement&&node.srcdoc){printed.push(node.srcdoc);return node;}return append(node);};
HTMLAnchorElement.prototype.click=function(){if(this.download&&this.href.startsWith('blob:')){downloads.push(this.download);return;}return anchorClick.call(this);};
const root=createRoot(document.getElementById('root'));let mount=0,bills,journey,failBillRead=false;
const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
const mkBill=(id,version)=>({id,billNumber:'BL-AUTO-'+id.toUpperCase(),journeyId:'auto-j',version,vesselName:'MV AUTO',voyageNumber:'BL-SUMMARY-99',containers:[{number:'BL-SUMMARY-'+id.toUpperCase(),seal:'SEAL-'+id,size:'40'}],files:[],register:{},registerData:{}});
function reset(){bills=[mkBill('a',7)];journey={id:'auto-j',version:3,label:'MV AUTO / 19',number:'AUTO-JOURNEY',vesselName:'MV AUTO',voyageNumber:'19',origins:['Origin'],destination:'Destination',data:{periodConfirmed:true},bills,billCount:1,containerCount:1,documentCount:0};failBillRead=false;requests.length=0;unexpected.length=0;}
function deny(method,url){unexpected.push({method,url});throw Error('Fixture denies '+method+' '+url);}
function record(method,url,body){requests.push({method,url,...(body?{body}:{} )});}
function attention(){return bills.some(b=>!b.archived&&b.registerData.partnerPackingDocument?.status==='PARTIAL');}
function packing(selection,documentScope,config={}){
 const records=selection.map(({id})=>{
  const b=bills.find(b=>b.id===id),document=b.registerData.partnerPackingDocument,edit=config.records?.find(r=>r.billId===id)||{};
  const sourceRows=document?document.groups.flatMap(g=>(g.items||[]).map(i=>({number:g.containerNumber,seal:g.sealNumber,quantity:i.packages,unit:i.packageUnit,description:i.description}))):b.containers.map(c=>({...c,quantity:2,unit:'BOX',description:'MANUAL-GOODS-'+id.toUpperCase()}));
  const rows=sourceRows.map(c=>{const key=id+':'+c.number,override=config.rows?.find(r=>r.key===key)||{};if(document)for(const field of ['description','quantity','unit'])check(override[field]==null||override[field]===c[field],'Partner source remains immutable: '+field);return {...c,...(document?{notes:override.notes}:override),key,sourceType:document?'PARTNER_PL':'MANUAL',sourceWarnings:[],recipients:[{name:(document?'SOURCE':'MANUAL')+'-RECEIVER-'+id.toUpperCase()}]};});
  return {billId:id,billNumber:b.billNumber,version:b.version,sourceDocument:!!document,...(document?{sourceFileId:document.sourceFileId,sourceHash:document.sourceHash}:{}),sender:(document?'SOURCE':'MANUAL')+'-SENDER',recipient:(document?'SOURCE':'MANUAL')+'-RECEIVER-'+id.toUpperCase(),...edit,rows};
 });
 const draft=!journey.voyageNumber||selection.some(({id})=>{const b=bills.find(b=>b.id===id);return !b.billNumber||!b.containers.length||b.registerData.partnerPackingDocument?.status==='PARTIAL';});
 return {sourceFirst:records.some(r=>r.sourceDocument),documentScope,draft,journeyId:'auto-j',number:config.number||'PL-AUTO-19',title:config.title||'PACKING LIST SCMU',vesselName:'MV AUTO',voyageNumber:'19',selection,records,containerCount:records.reduce((n,r)=>n+r.rows.length,0),groups:records.map(r=>({key:r.billId,sender:r.sender,recipient:r.recipient,billNumbers:[r.billNumber],rows:r.rows})),warnings:draft?['Unreadable source section']:[],fingerprint:'synthetic-auto'};
}
globalThis.__autoApi={
 get:async(url,options)=>{
  record('GET',url);const p=new URL(url,'http://fixture.invalid').pathname;
  if(p==='/journeys/auto-j')return {data:clone(journey)};
  if(p==='/journeys/auto-j/template-editor'){const selected=options?.params?.billId;return {data:clone({journey,scope:{billId:selected??null},bills:selected?bills.filter(b=>b.id===selected):bills.filter(b=>!b.archived),deadlines:{etaDate:null,storageUntil:null,demurrageFrom:null,emptyReturnDue:null},legacyDeadlines:[]})};}
  if(p==='/journeys')return {data:{data:[clone(journey)],total:1}};
  const m=p.match(/^\/bl-register\/([ab])(?:\/(.*))?$/),bill=m&&bills.find(b=>b.id===m[1]);
  if(bill&&!m[2]){if(failBillRead){failBillRead=false;throw Error('Committed fixture read failed');}return {data:clone(bill)};}
  if(bill&&m[2]==='files')return {data:{version:bill.version,data:clone([...bill.files,...(bill.linkedFixture||[])])}};
  if(bill&&m[2]?.startsWith('files/')){check(options?.responseType==='blob','Original is fetched as blob');return {data:new Blob([png],{type:'image/png'})};}
  return deny('GET',url);
 },
 post:async(url,body,options)=>{
  const automatic=url.match(/^\/bl-register\/([ab])\/packing-import\/(?:([^/]+)\/)?automatic$/);
  if(automatic){
   const bill=bills.find(b=>b.id===automatic[1]);check(bill&&!bill.archived&&!journey.archived,'Write targets mutable owned B/L');
   let file,version;
   if(automatic[2]){version=body.version;file=bill.files.find(f=>f.id===automatic[2]);check(file,'Reread targets exact original file');record('POST',url,clone(body));}
   else {check(body instanceof FormData,'Upload uses real multipart FormData');check(JSON.stringify([...body.keys()].sort())===JSON.stringify(['file','version']),'Exact multipart file/version keys');file=body.get('file');check(file instanceof File&&file.size>0,'Real File/DataTransfer upload');version=Number(body.get('version'));record('POST',url,{version,name:file.name,size:file.size,keys:[...body.keys()]});}
   check(version===bill.version,'Exact optimistic bill version '+bill.id+': '+version+' vs '+bill.version);
   const name=file.name||file.originalName,partial=name.includes('partial');
   const fileId=automatic[2]||'source-'+bill.id+'-'+(bill.version+1);
   if(!automatic[2])bill.files.push({id:fileId,category:'PACKING_LIST',originalName:name,filename:name,mimeType:'image/png',scope:{type:'BL',billIds:[bill.id]}});
   bill.version++;
   const rows=[{number:'SOURCE-CONT-'+bill.id.toUpperCase(),seal:'SOURCE-SEAL-'+bill.id,quantity:10,unit:'SAK',description:'SOURCE-GOODS-'+bill.id.toUpperCase()},{number:'SOURCE-EXTRA-'+bill.id.toUpperCase(),seal:'EXTRA-SEAL-'+bill.id,quantity:4,unit:'BOX',description:'SOURCE-EXTRA-GOODS-'+bill.id.toUpperCase()}];
   const result={fileId,version:bill.version,document:{status:partial?'PARTIAL':'READY',issues:partial?['Unreadable source section']:[],containers:rows.map(c=>c.number)}};
   // Persist the real flat document schema, never the HTTP response envelope.
   bill.registerData.partnerPackingDocument={sourceFileId:fileId,sourceHash:'synthetic-source-hash',status:result.document.status,issues:clone(result.document.issues),sourceHeader:{senderName:'SOURCE-SENDER',recipientName:'SOURCE-RECEIVER',vesselName:'SOURCE SHIP',voyageNumber:'SOURCE-VOYAGE-77'},containers:rows.map(c=>({number:c.number,seal:c.seal,size:'40'})),groups:rows.map(c=>({containerNumber:c.number,sealNumber:c.seal,recipientName:'SOURCE-RECEIVER',dataLevel:'DETAIL',items:[{description:c.description,packages:c.quantity,packageUnit:c.unit}]}))};
   if(name.startsWith('recover-'))failBillRead=true;
   return {data:clone(result)};
  }
  if(url==='/operations/voyage-packing/preview'){
   record('POST',url,clone(body));check(['BILL','VOYAGE'].includes(body.outputScope),'Explicit output scope');check(body.allowDraft===true,'Every preview opts into incomplete results');
   const active=bills.filter(b=>!b.archived&&!b.deleted),expected=(body.outputScope==='BILL'?active.filter(b=>b.id==='a'):active).map(b=>({id:b.id,version:b.version}));
   check(JSON.stringify(body.selection)===JSON.stringify(expected),'Preview exact scoped B/L identities and current versions');
   return {data:packing(clone(body.selection),body.outputScope,clone(body.config||{}))};
  }
  if(url==='/operations/voyage-packing/draft-export'){
   record('POST',url,clone(body));check(options?.responseType==='blob','Draft workbook requested as bytes');
   check(JSON.stringify(Object.keys(body).sort())===JSON.stringify(['config','fingerprint','outputScope','selection']),'Exact read-only draft export body');
   const expected=packing(body.selection,body.outputScope,body.config);check(body.fingerprint===expected.fingerprint,'Read-only export binds the latest preview');
   return {data:new Blob(['synthetic workbook']),headers:{'content-disposition':'attachment; filename="'+(expected.draft?'DRAF-':'')+'PL-AUTO-19.xlsx"'}};
  }
  if(url==='/operations/voyage-packing'){
   record('POST',url,clone(body));check(!attention(),'Partial document cannot publish');check(body.outputScope==='VOYAGE'||body.outputScope==='BILL','Publication retains document scope');check(body.confirmed===true,'Click submits final confirmation without a separate review checkbox');return {data:new Blob(['synthetic workbook'])};
  }
  return deny('POST',url);
 },
 put:async url=>deny('PUT',url),patch:async url=>deny('PATCH',url),
 delete:async(url,options)=>{
  const match=url.match(/^\/bl-register\/([ab])\/files\/([^/]+)$/);if(!match)return deny('DELETE',url);
  const bill=bills.find(b=>b.id===match[1]),file=bill?.files.find(f=>f.id===match[2]),body=options?.data;
  check(bill&&!bill.archived&&!journey.archived&&file?.category==='PACKING_LIST','Delete targets owned mutable partner PL');
  check(body&&JSON.stringify(Object.keys(body).sort())===JSON.stringify(['reason','version']),'Exact DELETE body keys');check(body.version===bill.version,'Delete optimistic current B/L version');check(typeof body.reason==='string'&&body.reason.trim().length>0,'Required deletion reason');record('DELETE',url,clone(body));
  bill.files=bill.files.filter(f=>f.id!==file.id);bill.version++;
  const removedPartnerPackingDocument=bill.registerData.partnerPackingDocument?.sourceFileId===file.id;
  if(removedPartnerPackingDocument){(bill.registerData.partnerPackingDocumentHistory??=[]).push(clone(bill.registerData.partnerPackingDocument));delete bill.registerData.partnerPackingDocument;}
  if(bill.registerData.partnerPackingAuto?.sourceFileId===file.id)delete bill.registerData.partnerPackingAuto;
  if(file.originalName.includes('delete-recover'))failBillRead=true;
  return {data:{version:bill.version,data:clone(bill.files),removedPartnerPackingDocument,requiresPackingReview:true,sharedFileRetained:false,cleanupPending:false,availability:{}}};
 }
};
localStorage.setItem('scmu_user',JSON.stringify({id:'synthetic-auto-user',role:'SUPER_ADMIN'}));document.body.dataset.appTheme='light';
function render(path='/shipments/auto-j?tab=bills',legacyId=null){flushSync(()=>root.render(<React.StrictMode><LanguageProvider key={++mount} initialLanguage={language}><AuthProvider><MemoryRouter initialEntries={[path]}><main className="app-workspace" style={{padding:24,minWidth:0}}><Routes><Route path="/shipments/:id" element={<JourneyDetail/>}/><Route path="/packing-lists" element={<JourneyPackingOverview/>}/></Routes>{legacyId&&<JourneyPackingEditor journeyId="auto-j" billId={legacyId} readOnly={!!journey.archived} onChanged={async()=>{await globalThis.__autoApi.get('/journeys/auto-j');}} onClose={()=>render()}/>}</main></MemoryRouter></AuthProvider></LanguageProvider></React.StrictMode>));}
const pause=(ms=40)=>new Promise(r=>setTimeout(r,ms)),wait=async(fn,why)=>{for(let i=0;i<160;i++){if(fn())return;await pause();}throw Error('Timed out: '+why);};
function standaloneVoyage(){flushSync(()=>root.render(<LanguageProvider key={++mount} initialLanguage={language}><AuthProvider><MemoryRouter><VoyagePacking initialIds={bills.filter(b=>!b.archived&&!b.deleted).map(b=>b.id)} lockSelection autoPreview outputScope="VOYAGE" expectedJourneyId="auto-j" onClose={()=>render()}/></MemoryRouter></AuthProvider></LanguageProvider>));}
const text=e=>e?.textContent.trim(),buttons=(owner=document)=>[...owner.querySelectorAll('button')],button=(label,owner=document)=>buttons(owner).find(e=>text(e)===label||e.getAttribute('aria-label')===label),row=id=>[...document.querySelectorAll('tr[data-row-number]')].find(e=>e.textContent.includes('BL-AUTO-'+id.toUpperCase()));
function check(ok,message){if(!ok)throw Error(message);}
function setValue(element,value){check(element,'Native form control exists');const prototype=element instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));}
async function click(label,owner=document){await wait(()=>{const e=button(label,owner);return e&&!e.disabled;},'Enabled '+label);button(label,owner).click();await pause();}
async function mounted(){await wait(()=>row('a'),'actual A table row');await pause(100);}
const posts=()=>requests.filter(r=>r.method==='POST'&&r.url.includes('/packing-import/'));
const createPL=en?'Create Packing List':'Buat Packing List',openPL=en?'Open Packing List':'Buka Packing List';
const editor=()=>document.querySelector('[role=dialog] .pl-editor'),legacy=()=>editor()?.querySelector('[data-partner-packing-upload]');
const packingCell=id=>[...row(id).querySelectorAll('td')].find(cell=>cell.querySelector('button')&&[createPL,openPL].some(name=>button(name,cell)));
const modal=()=>[...document.querySelectorAll('[role=dialog]')].at(-1);
// Retained standalone business consumer; never presented as a current voyage row entry.
async function openEditor(id){if(!editor()){render('/shipments/auto-j?tab=bills',id);await wait(editor,'retained standalone B/L editor');}return editor();}
async function openLegacy(id){await openEditor(id);await wait(legacy,'legacy controls inside editor');const panel=legacy().closest('details');if(!panel.open){panel.querySelector('summary').click();await pause();}return legacy();}
async function upload(id,name){
 const owner=await openLegacy(id);await click(labels.upload,owner);
 await wait(()=>owner.querySelector('input[type=file]'),'real owned file input');const input=owner.querySelector('input[type=file]'),dt=new DataTransfer();dt.items.add(new File([png],name,{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));await pause();
 // Support immediate upload or explicit file-dialog submit without invoking handlers.
 const dialog=input.closest('[role=dialog]'),submit=dialog&&[...dialog.querySelectorAll('button')].find(e=>e.type==='submit'&&!e.disabled);
 if(submit)submit.click();
 await wait(()=>posts().some(p=>p.body.name===name),'automatic multipart POST '+name);await pause(100);
}
async function close(){const target=modal();await click(labels.close,target.querySelector('.modal-header'));await wait(()=>!target.isConnected,'dialog closed');}
async function test(name,fn){if(onlyScenario&&!name.includes(onlyScenario))return;try{reset();render();await mounted();await fn();check(unexpected.length===0,'No unexpected requests');results.push({name,ok:true,requests:clone(requests)});}catch(e){results.push({name,ok:false,error:e.stack,requests:clone(requests),unexpected:clone(unexpected)});}}
const onlyScenario=new URLSearchParams(location.search).get('scenario')||'';
(async()=>{
 await test('no partner file per-BL and vessel preview use manual rows without upload',async()=>{
  check(!document.querySelector('[data-column=packingList]')&&!packingCell('a'),'Retired Packing List column and row create/open actions are absent');
  check(button(en?'Edit B/L':'Ubah B/L',row('a')),'Scoped edit is the row action');
  check(JSON.stringify([...new Set(requests.map(r=>r.method+' '+r.url))])===JSON.stringify(['GET /journeys/auto-j']),'No extra list mount APIs');
  await openEditor('a');check(editor().querySelector('iframe').srcdoc.includes('BL-SUMMARY-A'),'Editor uses current B/L data without upload');
  check(requests.every(r=>r.method==='GET')&&!requests.some(r=>r.url.startsWith('/bl-register/b')),'Standalone opening only reads owned B/L and voyage');
  const controls=await openLegacy('a');
  for(const [scope,trigger,container] of [['BILL',labels.view,controls],['VOYAGE',labels.create,document]]){
   await click(trigger,container);await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'No-file '+scope+' preview');
   const preview=document.querySelector('[data-voyage-packing]');check(preview.textContent.includes('BL-SUMMARY-A')&&preview.textContent.includes('MANUAL-GOODS-A'),'No-file preview contains B/L/manual rows');
   check(requests.filter(r=>r.url==='/operations/voyage-packing/preview').at(-1).body.outputScope===scope,'Exact no-file '+scope+' scope');check(posts().length===0&&bills[0].files.length===0,'Optional PL never fabricates upload');check(scope==='BILL'?button(en?'Edit details':'Ubah rincian'):!button(en?'Edit details':'Ubah rincian'),'Standalone bill edits remain; voyage output is download-only');
   check(!preview.querySelector('input[type=checkbox]'),'Complete manual source has no confirmation checkbox');
   const xls=en?'Download Excel':'Unduh Excel',pdf=en?'Print / Save PDF':'Cetak / Simpan PDF',start=downloads.length,printCount=printed.length;
   await click(xls);await wait(()=>downloads.length===start+1,'Complete workbook downloads');
   await click(pdf);await wait(()=>printed.length===printCount+1,'Complete PDF prints from the same publication');
   check(!printed.at(-1).includes('>DRAF<'),'Complete PDF has no draft marker');
   check(scope==='BILL'?requests.filter(r=>r.url==='/operations/voyage-packing'&&r.body.outputScope===scope).length===1:requests.filter(r=>r.url==='/operations/voyage-packing'&&r.body.outputScope===scope).length===0&&requests.some(r=>r.url==='/operations/voyage-packing/draft-export'),'Standalone complete bill publishes once; voyage only exports');
   await close();if(scope==='BILL')await close();
  }
 });
 await test('missing voyage B/L number and cargo still allow a scoped voyage draft',async()=>{
  journey.voyageNumber=null;bills.push({...mkBill('b',11),billNumber:null,containers:[]});journey.billCount=2;
  render();await mounted();await click(labels.create);
  await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'Incomplete identities preview');
  const request=requests.find(r=>r.url==='/operations/voyage-packing/preview');
  check(JSON.stringify(request.body.selection)===JSON.stringify([{id:'a',version:7},{id:'b',version:11}]),'No incomplete active bill silently omitted');
  check(document.querySelector('[data-voyage-packing]').textContent.includes('DRAF'),'Incomplete voyage is marked');
  check(!requests.some(r=>r.url==='/operations/voyage-packing'),'No automatic publication');
 });
 await test('automatic A upload, add B fixture, combined actual voyage preview without legacy wizard',async()=>{
  check(!button('Kelola PL')&&!button('Manage PL'),'No table manual management trigger');check(!document.querySelector('[data-bl-packing-workspace],[data-packing-header],[data-packing-field-checks]'),'No field/header wizard before upload');
  await upload('a','partner-A.png');await wait(()=>legacy()?.textContent.includes(en?'Ready to create PL':'Siap dibuat PL'),'A translated matching status');
  check(posts().length===1&&posts()[0].url==='/bl-register/a/packing-import/automatic'&&posts()[0].body.version===7,'Exactly one A upload, never sibling target');
  const index=requests.findIndex(r=>r.url==='/bl-register/a/packing-import/automatic');check(requests.slice(index+1).some(r=>r.method==='GET'&&r.url==='/bl-register/a'),'Authoritative bill GET after commit');check(requests.slice(index+1).some(r=>r.method==='GET'&&r.url==='/journeys/auto-j'),'Parent journey reloaded after child read');
  check(!document.querySelector('[data-bl-packing-workspace],[data-packing-field-checks],[data-packing-header]'),'No manual checks/head prerequisite');
  await click('partner-A.png',legacy());await wait(()=>document.querySelector('[data-document-preview] img'),'Original opens read-only');const beforeView=posts().length;await click(labels.view,modal());await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'Real single B/L template');
  check(posts().length===beforeView,'Opening template never rereads');check(requests.filter(r=>r.url==='/operations/voyage-packing/preview').at(-1).body.outputScope==='BILL','Per B/L template scope');check(document.querySelector('[data-voyage-packing]').textContent.includes('SOURCE-EXTRA-A'),'Scoped template includes extra source row');await close();
  bills.push(mkBill('b',11));journey.billCount=2;journey.containerCount=2;render();await mounted();await wait(()=>row('b'),'new persisted B/L B fixture visible');
  await upload('b','partner-B.png');await wait(()=>legacy()?.textContent.includes(en?'Ready to create PL':'Siap dibuat PL'),'B matching status');await close();
  check(posts().length===2&&posts()[1].url==='/bl-register/b/packing-import/automatic'&&posts()[1].body.version===11,'B owns its exact upload/version');
  await click(labels.create);await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'actual VoyagePacking preview');
  const preview=document.querySelector('[data-voyage-packing]');for(const value of ['BL-AUTO-A','BL-AUTO-B','SOURCE-CONT-A','SOURCE-CONT-B','SOURCE-EXTRA-A','SOURCE-EXTRA-B','SOURCE-GOODS-A','SOURCE-GOODS-B','SOURCE-SEAL-a'])check(preview.textContent.includes(value),'Combined preview '+value);
  check(!document.querySelector('[data-bl-packing-workspace],[data-packing-field-checks],[data-packing-header]'),'No old wizard before vessel preview');
  check(!document.querySelector('[data-voyage-packing] input[type=checkbox]'),'Source-first output needs no routine review checkbox');check(!button(en?'Download Excel':'Unduh Excel').disabled,'Ready output enabled');await click(en?'Download Excel':'Unduh Excel');await wait(()=>requests.some(r=>r.url==='/operations/voyage-packing/draft-export'),'Ready workbook exported read-only');check(!requests.some(r=>r.url==='/operations/voyage-packing'),'Voyage output never publishes');
  check(document.documentElement.scrollWidth<=innerWidth+1,'No horizontal page overflow');
 });
 await test('mixed partner and manual rows remain editable only for manual data and publish together',async()=>{
  await upload('a','mixed-A.png');await wait(()=>legacy()?.textContent.includes(en?'Ready to create PL':'Siap dibuat PL'),'Mixed partner source ready');
  bills.push(mkBill('b',11));journey.billCount=2;journey.containerCount=2;render();await mounted();await wait(()=>row('b'),'Mixed manual B visible');
  standaloneVoyage();await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'Retained standalone mixed preview');
  const preview=document.querySelector('[data-voyage-packing]');for(const value of ['SOURCE-CONT-A','SOURCE-EXTRA-A','BL-SUMMARY-B','MANUAL-GOODS-B'])check(preview.textContent.includes(value),'Mixed preview '+value);
  check(button(labels.edit),'Mixed preview exposes manual edit despite sourceFirst marker');await click(labels.edit);await wait(()=>document.querySelector('[data-voyage-packing][data-stage=EDIT]'),'Mixed edit stage');
  const edit=document.querySelector('[data-voyage-packing]'),manual=edit.querySelector('input[aria-label="'+(en?'Printed description':'Uraian cetak')+' BL-SUMMARY-B"]'),source=edit.querySelector('input[aria-label="'+(en?'Printed description':'Uraian cetak')+' SOURCE-CONT-A"]');
  check(manual&&!manual.disabled,'Manual description is editable');check(!source||source.disabled,'Partner source description cannot be edited');
  setValue(manual,'MANUAL-EDITED-B');await click(labels.preview);await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]')?.textContent.includes('MANUAL-EDITED-B'),'Edited manual row returns in authoritative preview');
  const review=document.querySelector('[data-voyage-packing] input[type=checkbox]');if(review&&!review.checked){review.click();await pause();}
  const download=en?'Download Excel':'Unduh Excel';await click(download);await wait(()=>requests.some(r=>r.url==='/operations/voyage-packing'),'Mixed publication');
  const published=requests.find(r=>r.url==='/operations/voyage-packing').body;check(published.outputScope==='VOYAGE'&&JSON.stringify(published.selection)===JSON.stringify([{id:'a',version:8},{id:'b',version:11}]),'Mixed publication exact owners and versions');
  check(published.config.rows.find(r=>r.key==='b:BL-SUMMARY-B')?.description==='MANUAL-EDITED-B','Manual edit retained in publication config');check(published.config.rows.find(r=>r.key==='a:SOURCE-CONT-A')?.description==='SOURCE-GOODS-A','Partner description retained');check(posts().length===1&&bills[1].files.length===0,'Manual sibling needs no partner upload');
 });
 await test('partial source retains parsed rows in draft and blocks publication without B/L comparison',async()=>{
  await upload('a','partial-A.png');await wait(()=>legacy()?.textContent.includes(en?'Some parts unreadable':'Ada bagian belum terbaca'),'Partial source shown inside editor');await close();
  check(bills[0].registerData.partnerPackingDocument.status==='PARTIAL','Committed partial source document');
  await click(labels.create);await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'Partial draft preview is available');
  const preview=document.querySelector('[data-voyage-packing]');check(preview.textContent.includes('SOURCE-EXTRA-A')&&preview.textContent.includes('SOURCE-GOODS-A'),'Never hide parsed source rows');
  check(preview.textContent.includes('DRAF'),'Explicit draft marker');
  const pdf=en?'Print / Save PDF':'Cetak / Simpan PDF',xls=en?'Download Excel':'Unduh Excel';
  const requestCount=requests.length,printCount=printed.length,fileCount=downloads.length;
  await click(pdf);check(requests.length===requestCount,'Draft PDF is local only');
  button(pdf).click();await pause();
  check(printed.length===printCount+1&&printed.at(-1).includes('DRAF')&&printed.at(-1).includes('SOURCE-EXTRA-A'),'Only one print frame opens while the first is pending; draft marker and actual rows are retained');
  const exportButton=button(xls),handler=Object.entries(exportButton).find(([key])=>key.startsWith('__reactProps$'))?.[1].onClick;
  check(handler,'Live output callback available');await Promise.all([handler(),handler()]);
  await wait(()=>downloads.length===fileCount+1,'One draft workbook download');
  check(downloads.at(-1).startsWith('DRAF-'),'Draft workbook filename cannot look final');
  check(requests.slice(requestCount).length===1&&requests.at(-1).url==='/operations/voyage-packing/draft-export','Draft output neither publishes nor refreshes as a saved result');
  check(preview.dataset.stage==='PREVIEW'&&!preview.querySelector('input[type=checkbox]'),'Draft remains a preview with no confirmation checkbox');
 });
 for(const recovery of [false,true])await test('confirmed partner deletion '+(recovery?'failed GET recovery':'cancel and commit')+' preserves sibling and restores manual preview',async()=>{
  const name=recovery?'delete-recover-A.png':'delete-A.png';await upload('a',name);await wait(()=>legacy()?.textContent.includes(en?'Ready to create PL':'Siap dibuat PL'),'Delete fixture upload ready');
  const bill=bills[0];bill.files.push({id:'unrelated-evidence',category:'SUPPORTING',originalName:'KEEP-EVIDENCE.pdf',filename:'keep-evidence.pdf'});bill.registerData.partnerPackingAuto={sourceFileId:'source-a-8',status:'MATCHED'};
  bills.push(mkBill('b',11));journey.billCount=2;journey.containerCount=2;const sibling=JSON.stringify(bills[1]),evidence=clone(bill.files.find(f=>f.id==='unrelated-evidence'));
  render();await mounted();await wait(()=>row('b'),'Delete sibling fixture visible');await openLegacy('a');const start=requests.length;
  await click(labels.remove,legacy());await wait(()=>document.querySelector('[data-partner-packing-delete]'),'Real confirmation form');
  let form=document.querySelector('[data-partner-packing-delete]');check(form.textContent.includes(name)&&form.textContent.includes('BL-AUTO-A'),'Confirmation identifies exact B/L and filename');
  const bounds=form.closest('[role=dialog]').getBoundingClientRect();check(bounds.left>=-1&&bounds.right<=innerWidth+1,'Deletion confirmation contained');check(button(labels.confirmDelete,form)?.disabled,'Reason required before confirmation');check(requests.slice(start).every(r=>r.method==='GET'),'Opening confirmation never writes');
  await click(labels.cancel,form);await wait(()=>!document.querySelector('[data-partner-packing-delete]'),'Cancelled confirmation closed');check(!requests.some(r=>r.method==='DELETE'),'Cancel never deletes');check(bill.version===8&&bill.files.some(f=>f.id==='source-a-8'),'Cancel retains source and version');
  await click(labels.remove,legacy());await wait(()=>document.querySelector('[data-partner-packing-delete]'),'Reopened confirmation');form=document.querySelector('[data-partner-packing-delete]');setValue(form.querySelector('textarea[aria-label="'+labels.reason+'"]'),'Fixture: replace incorrect partner PL');await pause();
  const submit=button(labels.confirmDelete,form);check(submit&&!submit.disabled,'Explicit confirmation enabled');submit.click();submit.click();
  await wait(()=>requests.some(r=>r.method==='DELETE'),'Versioned DELETE committed');await wait(()=>!document.querySelector('[data-partner-packing-delete]'),'Committed confirmation closes before recovery');
  const deletes=()=>requests.filter(r=>r.method==='DELETE');check(deletes().length===1&&deletes()[0].url==='/bl-register/a/files/source-a-8'&&deletes()[0].body.version===8,'One exact versioned DELETE despite duplicate activation');
  check(bill.version===9&&!bill.files.some(f=>f.id==='source-a-8')&&!bill.registerData.partnerPackingDocument&&!bill.registerData.partnerPackingAuto,'Deletion clears active file and both source markers');check(bill.registerData.partnerPackingDocumentHistory.length===1,'Source retained only as historical fixture record');check(JSON.stringify(bills[1])===sibling&&JSON.stringify(bill.files.find(f=>f.id==='unrelated-evidence'))===JSON.stringify(evidence),'Sibling B/L and unrelated evidence unchanged');
  if(recovery){
   await wait(()=>button(labels.recover,legacy()),'Delete GET-only recovery');const owner=legacy();check(button(labels.upload,owner)?.disabled,'Upload locked after committed deletion refresh failure');check(!button(labels.view,owner)||button(labels.view,owner).disabled,'Packing locked while deletion stale');check(!button(labels.remove,owner)||button(labels.remove,owner).disabled,'No repeated deletion while stale');check(!owner.textContent.includes(name),'Committed deleted filename disappears even while stale');
   const index=requests.length;await click(labels.recover,owner);await wait(()=>!button(labels.recover,legacy()),'Delete recovery clears');check(requests.slice(index).length>0&&requests.slice(index).every(r=>r.method==='GET'),'Deletion recovery is reads only');check(requests.slice(index).some(r=>r.url==='/bl-register/a')&&requests.slice(index).some(r=>r.url==='/journeys/auto-j'),'Recovery independently reloads B/L and parent');
  }
  await wait(()=>button(labels.view,legacy())&&!button(labels.view,legacy()).disabled,'Manual preview unlocked after authoritative deletion readback');check(!legacy().textContent.includes(name),'Removed original absent from editor');check(deletes().length===1&&posts().length===1,'No DELETE or upload replay');
  await click(labels.view,legacy());await wait(()=>document.querySelector('[data-voyage-packing][data-stage=PREVIEW]'),'Manual preview after source removal');const manual=document.querySelector('[data-voyage-packing]');check(manual.textContent.includes('BL-SUMMARY-A')&&manual.textContent.includes('MANUAL-GOODS-A')&&!manual.textContent.includes('SOURCE-EXTRA-A'),'Removed partner rows do not survive manual fallback');
 });
 await test('committed upload failed bill GET recovers with reads only, no duplicate POST',async()=>{
  await upload('a','recover-A.png');await wait(()=>button(labels.recover),'GET-only recovery action');check(posts().length===1,'One committed upload');
  const locked=legacy();check(!button(labels.upload,locked)||button(labels.upload,locked).disabled,'Upload locked while bill stale');
  const count=requests.length;await click(labels.recover);await wait(()=>requests.slice(count).some(r=>r.url==='/journeys/auto-j'),'Parent reload after recovery');await wait(()=>!button(labels.recover),'Recovery cleared');
  check(requests.slice(count).every(r=>r.method==='GET'),'Recovery does not replay upload or automatic reread');check(posts().length===1,'No duplicate POST');check(bills[0].version===8&&bills[0].files.length===1,'Single stored original and version increment');
 });
 await test('original filename preview and explicit automatic reread only within preview',async()=>{
  await upload('a','original-A.png');await wait(()=>legacy()?.textContent.includes('original-A.png'),'Original filename in editor');
  check(!button(labels.reread,row('a')),'Optional reread not a row primary');check(!row('a').textContent.includes('original-A.png'),'Filename never moves back to the row');await click('original-A.png',legacy());
  await wait(()=>document.querySelector('[data-document-preview] img'),'Original image preview');await click(labels.reread,modal());await wait(()=>posts().length===2,'Explicit reread committed');
  check(posts()[1].url==='/bl-register/a/packing-import/source-a-8/automatic'&&posts()[1].body.version===8,'Exact existing source and current version');
  check(posts().filter(p=>p.body.name).length===1,'Reread never reuploads original');
 });
 await test('legacy matching errors disappear and existing original converts only on explicit reread',async()=>{
  const b=bills[0];b.files=[{id:'legacy-source',category:'PACKING_LIST',originalName:'LEGACY.png',mimeType:'image/png'}];b.registerData.partnerPackingAuto={sourceFileId:'legacy-source',status:'NEEDS_ATTENTION',issues:['OLD_MATCH_ERROR']};render();await mounted();check(!row('a').textContent.includes('OLD_MATCH_ERROR'),'Do not retain obsolete matching error');check(posts().length===0,'No automatic conversion');await click('LEGACY.png',await openLegacy('a'));await wait(()=>document.querySelector('[data-document-preview] img'),'Legacy original accessible');check(posts().length===0,'Opening remains read-only');await click(labels.reread,modal());await wait(()=>posts().length===1,'Explicit legacy reread');check(posts()[0].url==='/bl-register/a/packing-import/legacy-source/automatic','Reread original exact ID');check(b.registerData.partnerPackingDocument.status==='READY','Explicit conversion stored');
 });
 await test('new editor opens the exact row, guards dirty close and returns to the voyage preview',async()=>{
  bills.push(mkBill('b',11));journey.billCount=2;journey.containerCount=2;
  bills[1].registerData.partnerPackingDocument={status:'PARTIAL',issues:['Unreadable source section'],groups:[{rows:[]}]};
  render();await mounted();await wait(()=>row('b'),'B row');
  await click(en?'Edit B/L':'Ubah B/L',row('a'));const scoped=()=>document.querySelector('[data-saved-shipment-template]');await wait(scoped,'exact scoped SavedShipmentEditor');check(scoped().querySelector('input[name=billNumber]')?.value==='BL-AUTO-A'&&!document.querySelector('[data-template-bill]'),'Selected B/L alone in editor');
  check(requests.some(r=>r.url==='/journeys/auto-j/template-editor')&&!requests.some(r=>r.url==='/bl-register/b'),'Scoped envelope read and no sibling B/L');
  const sender=scoped().querySelector('input[name=shipperName]');
  setValue(sender,'UNSAVED EXAMPLE');await pause();check(sender.value==='UNSAVED EXAMPLE','Actual saved editor retains unsaved field');
  await click(labels.close,document.querySelector('[data-modal-panel] .modal-header'));await wait(()=>button(en?'Discard changes':'Buang perubahan'),'Dirty-close confirmation');
  await click(en?'Discard changes':'Buang perubahan');await wait(()=>!scoped(),'Explicit discard closes');
  await click(labels.create);await wait(()=>document.querySelector('[data-voyage-packing-bills]'),'Voyage includes all B/L');
  const roster=document.querySelector('[data-voyage-packing-bills]');check(roster.textContent.includes('BL-AUTO-A')&&roster.textContent.includes('BL-AUTO-B'),'Both active B/Ls are listed');
  await click(en?'Complete PL':'Lengkapi PL',roster.querySelector('[data-bill-id="b"]'));await wait(scoped,'Correction opens scoped saved editor');check(scoped().querySelector('input[name=billNumber]')?.value==='BL-AUTO-B','Correction opens exact B/L');
  await click(labels.close,document.querySelector('[data-modal-panel] .modal-header'));await wait(()=>document.querySelector('[data-voyage-packing-bills]'),'Closing correction returns to voyage');
  check(!requests.some(r=>r.url.includes('/packing-editor')||r.url==='/operations/voyage-packing'),'Open, edit and discard do not save or publish');
 });
 await test('Packing List overview opens the affected B/L editor and returns to its voyage',async()=>{
  bills.push(mkBill('b',11));journey.billCount=2;journey.containerCount=2;
  bills[1].registerData.partnerPackingDocument={status:'PARTIAL',issues:['Unreadable source section'],groups:[{rows:[]}]};
  render('/packing-lists');await click(en?'Open Packing List':'Buka Packing List');
  const roster=()=>document.querySelector('[data-voyage-packing-bills]');await wait(roster,'overview voyage roster');
  await click(en?'Complete PL':'Lengkapi PL',roster().querySelector('[data-bill-id="b"]'));
  const editor=()=>document.querySelector('[role=dialog] .pl-editor');await wait(editor,'retained standalone overview correction editor');
  check(editor().textContent.includes('BL-AUTO-B')&&!editor().textContent.includes('BL-AUTO-A'),'Retained overview correction opens only the exact owner');
  check(!roster(),'Only one workspace is open');
  await click(labels.close,document.querySelector('[data-modal-panel] .modal-header'));
  await wait(roster,'overview returns to same voyage');check(!editor()&&roster().querySelector('[data-bill-id="b"]'),'Correct owner stays in roster');
  check(!requests.some(r=>r.method==='PUT'||r.url==='/operations/voyage-packing'),'Correction navigation is read-only');
 });
 for(const archived of ['bill','journey'])await test(archived+' archive is retrieval-only with original preview',async()=>{
  const b=bills[0];b.files=[{id:'archived-original',category:'PACKING_LIST',originalName:'ARCHIVED-ORIGINAL.png',filename:'ARCHIVED-ORIGINAL.png',mimeType:'image/png'}];b.registerData.partnerPackingAuto={sourceFileId:'archived-original',status:'MATCHED',issues:[],matchedContainers:[],comparisonBasis:'DOCUMENT_ONLY'};
  if(archived==='bill')b.archived=true;else journey.archived=true;render();await mounted();
  check(!button(labels.upload,row('a')),'Archive has no upload action');check(!button(labels.remove,row('a')),'Archive has no delete action');check(!button('Kelola PL',row('a'))&&!button('Manage PL',row('a')),'Archive has no manager trigger');
  const owner=await openLegacy('a');check(!button(labels.upload,owner)&&!button(labels.remove,owner),'Archive editor suppresses legacy writes');await click('ARCHIVED-ORIGINAL.png',owner);await wait(()=>document.querySelector('[data-document-preview] img'),'Archived original preview');
  check(!button(labels.reread,modal()),'Archived preview has no reread mutation');check(posts().length===0,'Archive views make zero mutations');
  const dialog=modal().getBoundingClientRect();check(dialog.left>=-1&&dialog.right<=innerWidth+1,'Preview contained');await close();
 });
 await test('existing exact B/L drafts and complete saved details open without extraction',async()=>{
  const saved={revision:'55ce1f0a-80e8-4ba1-b321-cb2bf4d077ea',source:{mode:'MANUAL'},sender:'SAVED-SENDER',groups:[{recipient:'SAVED-CONSIGNEE',containerNumber:'SAVED-CONT',seal:'SAVED-SEAL',containerType:'40',items:[{description:'SAVED-GOODS',quantity:0,unit:'BOX'}]}]};
  bills[0].registerData.packingEditor=saved;const other=mkBill('b',11);other.registerData.packingEditor=clone(saved);other.registerData.packingEditor.groups[0].items[0].unit=null;bills.push(other);
  render();await mounted();await wait(()=>row('b'),'second row');
  for(const id of ['a','b'])check(!packingCell(id)&&button(en?'Edit B/L':'Ubah B/L',row(id)),'No obsolete PL state column; scoped edit retained '+id);
  await openEditor('a');check(editor().querySelector('iframe').srcdoc.includes('SAVED-GOODS')&&!editor().querySelector('iframe').srcdoc.includes('BL-SUMMARY-A'),'Saved revision, including explicit zero, overrides B/L cargo');check(requests.every(r=>r.method==='GET')&&!requests.some(r=>r.url.includes('/packing-editor')),'No extraction or write on opening');
 });
 await test('already read legacy data never substitutes B/L cargo',async()=>{
  const b=bills[0];b.files=[{id:'legacy-doc',category:'PACKING_LIST',originalName:'READ-PARTNER.png',filename:'partner.png',mimeType:'image/png'}];
  b.registerData.partnerPackingDocument={sourceFileId:'legacy-doc',status:'READY',sourceHeader:{senderName:'PARTNER-ONLY'},containers:[{number:'PARTNER-CONT',seal:'REAL-SEAL',size:'40'}],groups:[{containerNumber:'PARTNER-CONT',recipientName:'REAL-RECIPIENT',dataLevel:'DETAIL',items:[{description:'ALREADY-READ-CARGO',packages:3,packageUnit:'SAK'},{description:'SECOND-ITEM',packages:0,packageUnit:'BOX'}]}]};
  render();await mounted();check(!packingCell('a')&&button(en?'Edit B/L':'Ubah B/L',row('a')),'Legacy record does not restore retired Packing List column');
  await openEditor('a');const html=editor().querySelector('iframe').srcdoc;
  for(const fact of ['PARTNER-ONLY','PARTNER-CONT','ALREADY-READ-CARGO','3 SAK','SECOND-ITEM','0 BOX','REAL-RECIPIENT'])check(html.includes(fact),'Legacy detail is populated: '+fact);
  check(!html.includes('BL-SUMMARY-A')&&!button(en?'Save packing list':'Simpan PL',editor()),'No silent B/L substitution or lossy promotion');
  const owner=await openLegacy('a');await click('READ-PARTNER.png',owner);await wait(()=>modal().querySelector('[data-document-preview] img'),'Read original without reupload');check(posts().length===0,'Reading legacy details and originals does not mutate');
 });
 await test('linked-only archived original reads only when opening legacy controls',async()=>{
  const b=bills[0];b.archived=true;b.allocations=[{packingList:{document:{filename:'LINKED-PRIVATE.png'}}}];
  b.linkedFixture=[{id:'legacy-linked',source:'LINKED_PACKING',category:'PACKING_LIST',originalName:'LINKED-NAME.png',mimeType:'image/png',scope:{type:'BL',billIds:['a']}}];
  render();await mounted();await openEditor('a');check(!requests.some(r=>r.url==='/bl-register/a/files'),'No extra files API on mount even for a linked record');check(!editor().querySelector('iframe').srcdoc.includes('BL-SUMMARY-A'),'Linked source blocks B/L substitution');
  const owner=await openLegacy('a');await click('LINKED-NAME.png',owner);await wait(()=>modal().querySelector('[data-document-preview] img'),'Linked original opens as a privately scoped blob');check(!button(labels.reread,modal())&&!button(labels.remove,owner)&&posts().length===0,'Archive has no legacy mutations');
 });
 check(onlyScenario?results.length>0:results.length===17,'All requested scenarios executed; actual '+results.length);
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:results.every(r=>r.ok),results,error:results.filter(r=>!r.ok).map(r=>r.name+': '+r.error).join('\n')}));
})().catch(e=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,results,error:e.stack}));});`;
const fixtureId=path.join(root,'frontend/__partner-packing-auto-fixture.jsx').replaceAll('\\','/');
const deniedRequests=[],clientImports=[];
const server=await createServer({root:path.join(root,'frontend'),configFile:false,envFile:false,esbuild:{jsx:'automatic'},cacheDir:path.join(output,'vite-cache'),plugins:[{
 name:'partner-packing-auto-isolation',enforce:'pre',
 resolveId(id,importer){const normalized=id.replaceAll('\\','/').split('?')[0];if(/(?:^|\/)api\/client(?:\.[cm]?[jt]sx?)?$/.test(normalized)){clientImports.push({id,importer});return '\0partner-auto-api';}if(id==='/__partner-packing-auto-fixture.jsx')return fixtureId;},
 load(id){if(id==='\0partner-auto-api')return 'export default new Proxy({}, {get:(_,key)=>(...args)=>globalThis.__autoApi[key](...args)});';if(id.replaceAll('\\','/')===fixtureId)return entry;},
 configureServer(server){server.middlewares.use(async(req,res,next)=>{
  const pathname=new URL(req.url,'http://fixture.invalid').pathname;
  if(/^\/(?:api|uploads)(?:\/|$)/i.test(pathname)||/\/src\/api\/client\.[jt]s/.test(pathname)){deniedRequests.push(req.url);res.statusCode=403;res.end('Fixture denies real client/API/uploads');return;}
  if(pathname!=='/__partner-packing-auto-fixture.html')return next();
  res.setHeader('Content-Type','text/html');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; form-action 'none'; base-uri 'none'");
  res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__partner-packing-auto-fixture.jsx"></script></body></html>'));
 });}
}],server:{host:'127.0.0.1',port:0,hmr:false}});
const results=[];
try{
 await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
 for(const language of ['id','en'])for(const width of [1440,390]){
  try{const result=await checkPage({chrome,output,width,height:1000,url:`http://127.0.0.1:${server.httpServer.address().port}/__partner-packing-auto-fixture.html?language=${language}&scenario=${encodeURIComponent(onlyScenario)}`,screenshot:path.join(output,`${language}-${width}.png`)});results.push({language,width,...result});console.log(`${result.ok?'PASS':'FAIL'} ${language} ${width}: ${(result.results||[]).filter(r=>r.ok).length}/${result.results?.length||0}`);for(const failed of (result.results||[]).filter(r=>!r.ok))console.log('  '+failed.name+': '+failed.error?.split('\n')[0]);}
  catch(error){results.push({language,width,ok:false,error:error.stack});console.error(error.stack);}
 }
}finally{
 await server.close();const after=await fingerprint(),changed=Object.keys({...before,...after}).filter(file=>before[file]!==after[file]);
 await writeFile(path.join(output,'results.json'),JSON.stringify({scope:'Isolated actual-component fixture, not live backend/database verification',scenarioFilter:onlyScenario||null,sourceStable:changed.length===0,rerunPending:changed.length>0,changedSources:changed,clientImports,deniedRequests,results},null,2));
 await writeFile(path.join(output,'source-fingerprints.json'),JSON.stringify({before,after},null,2));console.log('ARTIFACTS '+output);
 assert(clientImports.length>0,'API pre-resolution mock must be exercised');assert(deniedRequests.length===0,'Unexpected real network requests were blocked');assert(changed.length===0,'Concurrent writer detected; final rerun pending: '+changed.join(', '));assert(results.length===4&&results.every(r=>r.ok),'Automatic partner packing browser acceptance failed; see results.json');
}
