// Mounted editor contract, isolated Vite + disposable Chrome. No real API or app config.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPage } from './browser-check.mjs';

const frontend = fileURLToPath(new URL('../frontend/', import.meta.url));
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { createServer } = require('vite');
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const scratch = path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'hermes', 'cache', 'scratch');
process.env.TMPDIR = process.env.TMP = process.env.TEMP = scratch;
const output = path.join(scratch, `packing-list-editor-${Date.now()}`);
await mkdir(output, { recursive: true });
const chrome = process.env.SCMU_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
await access(chrome);
process.chdir(frontend);
const component = '/src/pages/BL/PackingListEditor.jsx';
const owned = ['PackingListEditor.jsx', 'packingListEditorModel.mjs', 'packingListEditorText.mjs', 'packingListEditor.css', 'packingPhotoPrint.mjs'].map(name => `/src/pages/BL/${name}`);
const fingerprint = async () => Promise.all([...owned, '/src/components/jpt/DocumentPreview.jsx'].map(async name => {
  try { return createHash('sha256').update(await readFile(path.join(frontend, name))).digest('hex'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}));
const before = await fingerprint();
const fixtureApi = `
const state = globalThis.fixture = {calls:[], bills:{}, staged:{}, saved:[], printed:[], unexpected:[], options:{}};
const copy = value => structuredClone(value);
const reject = (status, message, editorValidation) => {const error=Error(message);if(status)error.response={status,data:{message,...(editorValidation?{editorValidation:true}:{})}};throw error;};
const PDF='application/pdf', XLSX='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const file = (id,name,category,mimeType) => ({id,billId:'a',originalName:name,filename:'storage-'+name,category,mimeType,scope:{type:'BL',billIds:['a']}});
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
const mutable={id:'mutable',originalName:'mutable-slot.pdf',filename:'storage-mutable-slot.pdf',mimeType:PDF};
const previousExcel=file('excel','saved.xlsx','SUPPORTING',XLSX);
const previousExcelReview={action:'PACKING_EDITOR_SAVED',version:6,snapshot:{packingEditor:{source:{mode:'EXCEL',fileId:previousExcel.id,hash:'a'.repeat(64)}},packingEditorFilename:previousExcel.filename}};
state.bills.a={id:'a',version:7,billNumber:'BL-A',vesselName:'Synthetic Vessel',voyageNumber:'037',shipperName:'Saved Ship',consigneeName:'Saved Recipient',jobId:'job-a',jobStatus:'DRAFT',journeyId:'journey',shipment:{mode:'SEA',status:'PENDING'},documentId:mutable.id,document:mutable,files:[previousExcel,file('pdf','saved.pdf','FINAL',PDF),{...file('voyage','voyage.xlsx','INTERNAL_PACKING_RECAP',XLSX),scope:{type:'VOYAGE',billIds:['a','b']}}],history:[previousExcelReview],containers:[{number:'SYN000001',seal:'LEGACY',containerType:'20GP',items:[{description:'Legacy one',quantity:0,unit:'BOX'},{description:'Legacy two',quantity:null,unit:''}]}],registerData:{}};
state.bills.b={...copy(state.bills.a),id:'b',jobId:'job-b',version:3,billNumber:'BL-B',shipperName:'Second shipper',document:null,documentId:null,files:[]};
const attachment = (bill,mode,id) => {
 const row=bill.files.find(row=>row.id===id&&row.filename);
 const proof=bill.history.find(row=>row.action==='PACKING_EDITOR_SAVED'&&row.snapshot.packingEditor.source.fileId===id)?.snapshot;
 if(!row||row.billId!==bill.id||row.scope.type!=='BL'||row.scope.billIds.length!==1||row.scope.billIds[0]!==bill.id||row.mimeType!==(mode==='PDF'?PDF:XLSX)||!(mode==='PDF'?['DRAFT','FINAL','LEGACY']:['PACKING_LIST']).includes(row.category)&&!(row.category==='SUPPORTING'&&proof?.packingEditor.source.mode===mode&&proof.packingEditorFilename===row.filename))return reject(404,'Pilih lampiran sumber PL yang cocok pada B/L ini.');
 return row;
};
const hold = name => new Promise(resolve=>state[name]=()=>{delete state[name];resolve();});
const stub=async (method,url,body)=>{
 let data=body, newFile;
 if(body instanceof FormData){newFile=body.get('file');data=Object.fromEntries(body);data.file=newFile.name;}
 state.calls.push({method,url,body:data&&copy(data)});
 const match=/^\\/bl-register\\/(a|b)(?:\\/(packing-editor)(?:\\/(source))?|\\/files\\/(excel|pdf))?$/.exec(url);
 if(!match){state.unexpected.push(method+' '+url);return reject(500,'Unexpected fixture route');}
 const [,id,editor,source,fileId]=match,bill=state.bills[id];
 if(method==='POST'&&source){
  if(Number(data.version)!==bill.version)return reject(409,'Wrong source version');
  if(newFile&&(!(newFile instanceof File)||!(await newFile.text()).includes('only synthetic bytes')))return reject(422,'Not a synthetic file');
  if(state.options.holdSource) await hold('releaseSource');
  if(state.options.failSource)return reject(422,'Synthetic malformed source');
  if(newFile&&!(data.mode==='PDF'?/[.]pdf$/i:/[.]xlsx$/i).test(newFile.name))return reject(415,'Ekstensi file tidak cocok dengan sumber PL.');
  const chosen=newFile||attachment(bill,data.mode,data.sourceFileId);
  const ref={mode:data.mode,...(newFile?{sessionId:crypto.randomUUID(),name:newFile.name.trim()}:{fileId:chosen.id,name:chosen.originalName,previewHash:await hash(new TextEncoder().encode(chosen.filename)),previewVersion:bill.version})};
  if(newFile)state.staged[ref.sessionId]={...ref,hash:await hash(await newFile.arrayBuffer())};
  const sender=state.options.badSender?[]:state.options.nullSender?null:'Suggested <svg onload=alert(1)>';
  if(state.options.fillBlanks)return {data:{id,version:bill.version,source:ref,draft:{sender:null,groups:[{recipient:null,containerNumber:'SYN000001',seal:null,containerType:null,items:[{description:'Legacy one',quantity:999,unit:'BOX'},{description:'Legacy two',quantity:12,unit:'SACK'}]}]},issues:[]}};
  return {data:{id:state.options.foreignSource?'b':id,version:bill.version,source:ref,draft:{sender,groups:[{recipient:'Suggested recipient',containerNumber:'NEW9999',seal:'<img src=https://invalid.invalid/pack>',containerType:'40HC',items:[{description:'A & B',quantity:0,unit:'KOLI'},{description:'Second suggested good',quantity:null,unit:null}]},{recipient:'Second recipient',containerNumber:'NEW9998',seal:'SECOND',containerType:'20GP',items:[{description:'Third suggested good',quantity:12.5,unit:'SAK'}]}]},issues:['Partial extraction; review blank quantities',...(sender===null?['Pengirim belum terisi.']:[])]}};
 }
 if(method==='GET'&&fileId)return {data:new Blob(['%PDF-1.4\\n% synthetic'],{type:fileId==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})};
 if(method==='PUT'&&editor&&!source){
  if(data.version!==bill.version)return reject(409,'Stale B/L version');
  if(state.options.validation)return reject(state.options.validation,'Synthetic validation rejected before write',true);
  if(data.draft.groups.flatMap(group=>group.items).some(item=>item.quantity!==null && typeof item.quantity!=='number'))return reject(422,'Fixture accepts only number/null quantities',true);
  if(state.options.unmarked422)return reject(422,'Unclassified 422');
  if(state.options.dropWithoutCommit){state.options.dropWithoutCommit=false;return reject(undefined,'Unknown delivery');}
  const staged=state.staged[data.source.sessionId];
  if(staged&&state.options.purged){state.options.purged=false;delete state.staged[data.source.sessionId];const error=Error('Synthetic removed upload');error.response={status:404,data:{message:error.message,editorSourceRetry:true}};throw error;}
  if(staged&&state.options.expire){state.options.expire=false;const error=Error('Synthetic expired upload');error.response={status:410,data:{message:error.message,editorSourceRetry:true}};throw error;}
  if(data.source.sessionId&&!staged)return reject(404,'Pratinjau sumber PL tidak ditemukan.');
  const attached=staged&&file('attached-'+id,staged.name,'SUPPORTING',data.source.mode==='PDF'?PDF:XLSX);
  const chosen=attached||(data.source.fileId&&attachment(bill,data.source.mode,data.source.fileId));
  const sourceHash=chosen&&(staged?.hash||await hash(new TextEncoder().encode(chosen.filename)));
  const packingEditor={revision:crypto.randomUUID(),source:{mode:data.source.mode,...(chosen?{fileId:chosen.id,name:chosen.originalName,hash:sourceHash}:{})},...copy(data.draft)};
  if(chosen&&!staged){const previous=bill.history.find(row=>row.snapshot.packingEditor.source.fileId===chosen.id);if(previous)packingEditor.source.hash=previous.snapshot.packingEditor.source.hash;}
  const current={...bill,version:bill.version+1,files:attached?[attached,...bill.files]:bill.files,registerData:{...bill.registerData,packingEditor},history:[{action:'PACKING_EDITOR_SAVED',version:bill.version+1,snapshot:{packingEditor,...(chosen?{packingEditorFilename:chosen.filename}:{}),...(data.source.mode==='PDF'?{packingEditorPdfNumbers:[]}:{})}},...bill.history]};
  state.bills[id]=current;
  if(state.options.holdPut) await hold('releasePut');
  if(state.options.losePut){state.options.losePut=false;return reject(undefined,'Connection lost after commit');}
  return {data:copy(current)};
 }
 if(method==='GET'&&!editor){
  if(state.options.holdGet) await hold('releaseGet');
  if(state.options.failGet)return reject(503,'Synthetic readback offline');
  if(state.options.wrongGet)return {data:copy(state.bills.b)};
  if(state.options.wrongHash){const data=copy(bill);data.registerData.packingEditor.source.hash='0'.repeat(64);return {data};}
  if(state.options.wrongStorage){const data=copy(bill);data.files.find(file=>file.id===data.registerData.packingEditor.source.fileId).filename='replacement.pdf';return {data};}
  if(state.options.unversionedGet){const data=copy(bill);delete data.version;return {data};}
  return {data:copy(state.bills[id])};
 }
 state.unexpected.push(method+' '+url);return reject(500,'Unexpected fixture method');
};
export default {get:url=>stub('GET',url), post:(url,body)=>stub('POST',url,body), put:(url,body)=>stub('PUT',url,body)};`;

const entry = `
import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import { LanguageProvider } from '/src/i18n/LanguageContext.jsx';
import '/src/index.css';import 'fixture-api';
const root=createRoot(document.getElementById('root')), f=globalThis.fixture;
const language=new URLSearchParams(location.search).get('language')||'id', tr=(id,en)=>language==='en'?en:id;
const check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);}, checks=[];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async (condition,message)=>{for(let i=0;i<100;i++){if(condition())return;await sleep(30);}throw Error(message);};
const visible=el=>!!el&&el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0;
const button=(id,en)=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===tr(id,en)&&visible(el));
const activate=async (id,en)=>{await wait(()=>{const el=button(id,en);return el&&!el.disabled;},'Missing enabled action: '+tr(id,en));button(id,en).click();await sleep(50);};
const field=(id,en,n=0)=>[...document.querySelectorAll('input')].filter(el=>el.labels?.[0]?.textContent.trim()===tr(id,en)||el.getAttribute('aria-label')===tr(id,en))[n];
const fill=(el,value)=>{if(!el)throw Error('Missing field for '+value);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));};
const sender=()=>field('Pengirim','Sender');
const save=()=>button('Simpan PL','Save packing list');
const reload=()=>activate('Muat ulang data','Reload data');
const count=method=>f.calls.filter(call=>call.method===method).length;
const paper=()=>document.querySelector('iframe[data-packing-editor-paper]');
const documentText=()=>new DOMParser().parseFromString(paper().srcdoc,'text/html').body.textContent;
const getButtonHandler=el=>el[Object.keys(el).find(key=>key.startsWith('__reactProps$'))]?.onClick;
const upload=(name,type)=>{const el=document.querySelector('input[type=file]');const data=new DataTransfer();data.items.add(new File(['only synthetic bytes'],name,{type}));el.files=data.files;el.dispatchEvent(new Event('change',{bubbles:true}));};
const result=payload=>document.documentElement.dataset.scmuCheck=btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
(async()=>{try{
 const {default:Editor}=await import('${component}');
 let readOnly=false, current=structuredClone(f.bills.a), mounts=0;
 const onChanged=async bill=>{f.saved.push(bill);if(f.options.failParent)throw Error('Synthetic parent refresh offline');};
 let closed=0;const closeRequestRef={current:null};
 const mount=(props={})=>flushSync(()=>root.render(<LanguageProvider initialLanguage={language}><Editor key={mounts} bill={current} readOnly={readOnly} onChanged={onChanged} onClose={()=>{closed++;}} closeRequestRef={closeRequestRef} onPrint={bill=>f.printed.push(bill)} {...props}/></LanguageProvider>));
 const regression=new URLSearchParams(location.search).get('regression');
 const run=name=>!regression||regression===name;
 const completedCalls=[];
 const reset=()=>{if(regression)return;current=structuredClone(f.bills.a);mounts++;mount();completedCalls.push(...f.calls.splice(0));};
 const optionsInData=()=>[...document.querySelectorAll('.pl-editor__data select option')].map(el=>el.value);
 for(const condition of ['expire','purged'])if(run(condition==='expire'?'expired':'purged')){
  const baseline=structuredClone(f.bills.a);
  current.journey={id:current.journeyId,deadlines:{storageUntil:'2026-04-18',demurrageFrom:'2026-04-21'}};
  mount();check(documentText().includes('18 April 2026')&&documentText().includes('21 April 2026'),'Live paper uses the canonical deadline fields');
  upload('  retry.pdf','application/pdf');await activate('Terapkan isian','Apply suggestions');
  fill(sender(),'Keep after expiry');await sleep(40);
  f.options[condition]=true;await activate('Simpan PL','Save packing list');
  await wait(()=>save()?.disabled&&document.querySelector('[role=alert]'),'Expiry requires a new source');
  check(sender().value==='Keep after expiry'&&count('GET')===0&&count('PUT')===1,'Marked pre-write expiry preserves the draft without uncertain readback');
  upload('  retry.pdf','application/pdf');await activate('Terapkan isian','Apply suggestions');
  check(sender().value==='Keep after expiry'&&!save().disabled,'Reapplying identical bytes does not discard corrections');
  await activate('Simpan PL','Save packing list');await wait(()=>f.saved.length>0,'Canonical filename passes readback');
  check(f.saved.at(-1).registerData.packingEditor.source.name==='retry.pdf'&&count('PUT')===2,'Exact canonical file receipt');
  f.bills.a=baseline;f.saved.length=0;reset();
 }
 if(run('null')){
  mount();fill(sender(),'Keep until explicitly applied');await sleep(40);
  f.options.badSender=true;await activate('Baca file tersimpan','Read saved file');
  await wait(()=>document.querySelector('[role=alert]'),'Malformed sender rejected');
  check(!button('Terapkan isian','Apply suggestions')&&sender().value==='Keep until explicitly applied','Reject an array sender without replacing the form');
  f.options.badSender=false;f.options.nullSender=true;await activate('Baca file tersimpan','Read saved file');
  await wait(()=>button('Terapkan isian','Apply suggestions'),'Backend null sender response must open review');
  check(sender().value==='Keep until explicitly applied'&&document.body.innerText.includes('Pengirim belum terisi.')&&count('POST')===2&&count('PUT')===0,'Null sender is staged with its issue without writing or replacing the draft');
  await activate('Terapkan isian','Apply suggestions');
  check(sender().value==='Keep until explicitly applied'&&field('Jumlah','Quantity').value==='0'&&count('PUT')===0,'Ordinary Apply preserves entered text and explicit zero without confirming');
  f.options.nullSender=false;reset();
 }
 if(run('fill-blanks')){
  mount();f.options.fillBlanks=true;await activate('Baca file tersimpan','Read saved file');
  await activate('Terapkan isian','Apply suggestions');
  check(sender().value==='Saved Ship'&&field('Segel','Seal').value==='LEGACY'&&field('Jumlah','Quantity').value==='0','First Apply preserves existing B/L-derived draft fields');
  check(field('Jumlah','Quantity',1).value==='12'&&field('Satuan','Unit',1).value==='SACK'&&count('PUT')===0,'First Apply fills the matching blank quantity and unit without saving');
  f.options.fillBlanks=false;reset();
 }
 if(run('pdf-selection')){
  mount();fill(sender(),'Current draft');await sleep(40);upload('image.jpg','application/pdf');
  await wait(()=>document.querySelector('[role=alert]'),'Show rejection of incompatible PDF selection');
  check(count('POST')===0&&count('PUT')===0&&sender().value==='Current draft'&&save().disabled&&!button('Terapkan isian','Apply suggestions'),'A non-PDF selection sends no requests or replaces the draft; a first use still needs a source read');
  reset();
 }
 if(run('pdf-choices')){
  const original=current.document;
  const row=(id,name,fields={})=>({id,originalName:name,mimeType:'application/pdf',category:'LEGACY',scope:{type:'BL',billIds:['a']},...fields});
  current.files=[{...original,category:'FINAL',source:'LEGACY_BL'},row('slot-projection','other-slot.pdf',{source:'LEGACY_BL'}),row('aliased-xlsx','linked.xlsx',{source:'LINKED_PACKING',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',category:'PACKING_LIST'}),row('no-ext-xlsx','Workbook without extension',{source:'ATTACHMENT',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',category:'PACKING_LIST'}),row('bad-mime','not-a-pdf.pdf',{filename:'storage-image.jpg',mimeType:'image/jpeg'}),row('no-file','missing.pdf'),row('genuine-legacy','stable-legacy.pdf',{filename:original.filename,billId:'a'}),...current.files];
  current.registerData.packingEditor={revision:crypto.randomUUID(),source:{mode:'MANUAL'},sender:'Saved packing sender',groups:[]};
  mounts++;mount();await activate('PDF B/L','B/L PDF');
  const choices=[...document.querySelectorAll('.pl-editor__data select option')].map(el=>el.value);
  check(JSON.stringify(choices)===JSON.stringify(['genuine-legacy','pdf']),'Only stable owned PDF attachments appear, including a real legacy row sharing the slot filename');
  await activate('Excel PL mitra','Partner PL Excel');
  check(JSON.stringify(optionsInData())===JSON.stringify(['no-ext-xlsx','excel']),'Stored Excel requires exact MIME/category, not a name suffix; linked packing aliases are excluded');
  current={...current,files:[]};mounts++;mount();
  await activate('PDF B/L','B/L PDF');
  check(!button('Baca file tersimpan','Read saved file')&&!document.body.innerText.includes('mutable-slot.pdf'),'No fallback to a standalone mutable JobDocument');
  reset();
 }
 if(run('receipt')){
  const original=structuredClone(f.bills.a), attached={id:'persisted',billId:'a',category:'SUPPORTING',mimeType:'application/pdf',filename:'immutable.pdf',originalName:'existing.pdf',scope:{type:'BL',billIds:['a']}};
  const editor={revision:crypto.randomUUID(),source:{mode:'PDF',fileId:attached.id,name:attached.originalName,hash:'a'.repeat(64)},sender:'Persisted sender',groups:[]};
  const saved={...original,files:[...original.files,attached],registerData:{packingEditor:editor},history:[{action:'PACKING_EDITOR_SAVED',version:7,snapshot:{packingEditor:editor,packingEditorFilename:attached.filename}}]};
  const open=bill=>{current=structuredClone(bill);mounts++;mount();};
  open({...saved,registerData:{packingEditor:{...editor,revision:7}}});
  check(!button('Cetak PL','Print packing list'),'A numeric editor revision is not a backend UUID receipt');
  open({...saved,files:original.files});
  check(sender().value==='Persisted sender'&&save().disabled&&!button('Cetak PL','Print packing list'),'Missing stable attachment does not erase saved data or allow save/print against a fallback');
  f.bills.a=saved;open(saved);
  const printButton=()=>button('Cetak PL','Print packing list');
  check(sender().value==='Persisted sender'&&printButton()&&!printButton().disabled&&optionsInData().includes(attached.id),'Existing file-backed editor opens with its exact saved source');
  fill(sender(),'Stored-source correction');await sleep(30);
  const write=getButtonHandler(save());current={...current,jobStatus:'CLOSED'};mount();write?.();await sleep(30);
  check(sender().matches(':disabled')&&save().disabled&&printButton().disabled&&count('PUT')===0,'Closed job blocks controls and retained save without losing edits');
  current={...current,jobStatus:'DRAFT'};mount();
  f.options.wrongStorage=true;await activate('Simpan PL','Save packing list');
  await wait(()=>button('Muat ulang data','Reload data')&&!button('Muat ulang data','Reload data').disabled,'A replaced immutable attachment cannot confirm readback');
  check(count('PUT')===1&&f.saved.length===0&&printButton().disabled,'Wrong stored original cannot notify the parent or enable print');
  f.options.wrongStorage=false;await reload();
  await wait(()=>printButton()&&!printButton().disabled,'Readback of the same attached source confirms the save');
  const put=f.calls.find(call=>call.method==='PUT');
  check(put.body.source.fileId===attached.id&&!put.body.source.sessionId&&f.saved[0]?.registerData.packingEditor.source.hash===editor.source.hash&&f.saved[0].registerData.packingEditor.revision!==editor.revision&&count('PUT')===1&&count('GET')===2,'Existing saved source is written by file ID and independently read back without reupload');
  f.saved.length=0;f.bills.a=original;reset();
 }
 if(run('validation')){
  mount();await activate('Isi manual','Manual entry');fill(sender(),'Preserved after rejected save');await sleep(30);
  for(const status of [400,422]){
   f.options.validation=status;await activate('Simpan PL','Save packing list');
   await wait(()=>document.body.innerText.includes('Synthetic validation rejected'),status+' validation marked by the editor route');
   check(!save().disabled&&count('GET')===0&&sender().value==='Preserved after rejected save','Marked '+status+' is editable and does not require readback');
  }
  f.options.validation=false;f.options.unmarked422=true;await activate('Simpan PL','Save packing list');
  await wait(()=>button('Muat ulang data','Reload data'),'An unmarked 422 goes through uncertain-write readback');
  check(save().disabled&&count('GET')===1&&sender().value==='Preserved after rejected save','Unmarked 422 does not allow resubmission');
  f.options.unmarked422=false;reset();
 }
 if(regression){result({ok:true,language,width:innerWidth,checks,calls:f.calls});return;}
 mount();
 await wait(()=>sender(),'Mounted editor did not render the sender field');
 check(sender().value==='Saved Ship','B/L fallback sender, no import or write on mount');
 check(field('Segel','Seal').value==='LEGACY'&&field('Jumlah','Quantity').value==='0'&&field('Jumlah','Quantity',1).value==='','Fallback retains mixed goods, zero and unknown separately');
 check(f.calls.length===0,'Mount does not extract or persist');
 const layout=()=>check(document.documentElement.scrollWidth<=innerWidth+1,'Editor fits viewport');layout();
 if(innerWidth<740){check(!visible(paper()),'Mobile defaults to editor');await activate('Pratinjau','Preview');check(visible(paper())&&!visible(sender()),'Mobile has separate preview tab');await activate('Data','Data');}
 else {const bounds=paper().getBoundingClientRect();check(sender().getBoundingClientRect().left<bounds.left&&Math.abs(bounds.height/bounds.width-297/210)<.03,'Desktop split with A4 portrait paper');}
 fill(sender(),'My edited <script>document.title=1</script>');await sleep(50);
 check(documentText().includes('My edited <script>document.title=1</script>')&&new DOMParser().parseFromString(paper().srcdoc,'text/html').querySelectorAll('script,img').length===0,'Escaped live output without executable HTML');
 check(paper().getAttribute('sandbox')===''&&paper().srcdoc.includes("default-src 'none'"),'Sandbox and no resources in output');
 closeRequestRef.current();await sleep(50);
 check(closed===0&&button('Tutup tanpa menyimpan','Discard and close')&&f.calls.length===0,'Parent modal close requests explicit discard without a write');
 const oldDiscard=getButtonHandler(button('Tutup tanpa menyimpan','Discard and close'));
 await activate('Batal','Cancel');closeRequestRef.current();await sleep(50);oldDiscard();
 check(closed===0&&button('Tutup tanpa menyimpan','Discard and close'),'Discard consent cannot be reused after reopening');
 await activate('Batal','Cancel');check(sender().value.startsWith('My edited'),'Cancel close keeps the draft');
 if(innerWidth<740)await activate('Pratinjau','Preview');
 await activate('File asli','Original file');
 await wait(()=>f.calls.some(c=>c.url==='/bl-register/a/files/pdf'),'Saved original uses authenticated B/L endpoint');
 if(innerWidth<740)await activate('Data','Data');
 const originalReads=count('GET');
 await activate('Excel PL mitra','Partner PL Excel');
 check(sender().value.startsWith('My edited')&&count('POST')===0&&count('PUT')===0&&count('GET')===originalReads,'Selecting Excel retains edits and makes no API request even with original preview open');
 check(!document.body.innerText.includes('voyage.xlsx'),'Voyage files are not source candidates');
 await activate('Baca file tersimpan','Read saved file');
 await wait(()=>button('Terapkan isian','Apply suggestions'),'Extraction staged');
 check(sender().value.startsWith('My edited')&&count('PUT')===0,'Extracted fields not applied implicitly');
 check(f.calls.find(c=>c.method==='POST').body.sourceFileId==='excel','Saved extraction contract uses sourceFileId');
 check(document.body.innerText.includes('Partial extraction; review blank quantities'),'Partial extraction issue remains visible');
 await activate('Ganti semua isian','Replace all fields');
 check(sender().value.startsWith('My edited'),'Explicit replacement prompts before replacing edits');
 const oldReplace=getButtonHandler(button('Ganti draf','Replace draft'));
 await activate('Batal','Cancel');await activate('Ganti semua isian','Replace all fields');oldReplace();
 check(sender().value.startsWith('My edited')&&button('Ganti draf','Replace draft'),'Replace consent cannot be reused after reopening');
 await activate('Ganti draf','Replace draft');
 check(sender().value.startsWith('Suggested')&&field('Jumlah','Quantity',1).value===''&&field('Satuan','Unit',2).value==='SAK','Explicit replacement retains multiple groups and mixed rows');
 await activate('+ Tambah barang','+ Add item');
 check(field('Nama barang','Item description',3),'Add item renders another editable row');
 await activate('+ Tambah kelompok','+ Add group');
 check(field('Penerima','Recipient',2),'Add group renders another editable group');
 [...document.querySelectorAll('button')].filter(el=>el.getAttribute('aria-label')===tr('Hapus kelompok','Remove group')).at(-1).click();
 [...document.querySelectorAll('button')].filter(el=>el.getAttribute('aria-label')===tr('Hapus baris barang','Remove item')).at(2).click();await sleep(50);
 await activate('PDF B/L','B/L PDF');
 f.options.holdSource=true;upload('local.pdf','application/pdf');
 await wait(()=>f.releaseSource,'Multipart extraction is in flight');
 if(innerWidth<740)await activate('Pratinjau','Preview');
 await activate('File asli','Original file');
 await wait(()=>document.querySelector('[data-document-preview] iframe[src^="blob:"]'),'Local PDF previews directly');
 check(!f.calls.some(c=>c.url.endsWith('/files/local.pdf')),'Local preview never fetches filename');
 if(innerWidth<740)await activate('Data','Data');
 f.options.holdSource=false;f.releaseSource();await wait(()=>button('Terapkan isian','Apply suggestions'),'PDF suggestion available');
 check(f.calls.filter(c=>c.method==='POST').at(-1).body.file==='local.pdf','Multipart extraction sends selected PDF');
 await activate('Ganti semua isian','Replace all fields');await activate('Ganti draf','Replace draft');
 fill(sender(),'Operator rewrite');await sleep(30);
 const amount=field('Jumlah','Quantity');fill(amount,'unreadable');await sleep(30);await activate('Simpan PL','Save packing list');
 check(count('PUT')===0&&amount.getAttribute('aria-invalid')==='true'&&amount.value==='unreadable','Invalid quantities do not write or clear input');
 fill(amount,'0');await sleep(30);
 const retained=getButtonHandler(save());
 readOnly=true;mount();retained?.();await sleep(50);
 check(sender().matches(':disabled')&&save().disabled&&count('PUT')===0,'Read-only prop transition blocks retained write callback');
 readOnly=false;mount();
 f.options.validation=422;await activate('Simpan PL','Save packing list');
 await wait(()=>document.body.innerText.includes('Synthetic validation rejected'),'422 explains invalid draft');
 check(!save().disabled&&sender().value==='Operator rewrite','422 remains editable and retryable');
 f.options.validation=false;f.options.losePut=true;f.options.failGet=true;
 const stableSave=getButtonHandler(save());save().click();stableSave?.();
 await wait(()=>button('Muat ulang data','Reload data')&&!button('Muat ulang data','Reload data').disabled,'Uncertain write offers GET-only recovery');
 check(count('PUT')===2&&save().disabled&&!sender().disabled&&sender().value==='Operator rewrite'&&f.printed.length===0,'Lost commit cannot be resubmitted; draft remains visible/editable and not printable');
 f.options.failGet=false;f.options.wrongGet=true;await reload();
 await wait(()=>button('Muat ulang data','Reload data')&&!button('Muat ulang data','Reload data').disabled,'Wrong-owner GET rejected');
 check(f.saved.length===0&&save().disabled,'Wrong-owner readback cannot unlock or notify parent');
 f.options.wrongGet=false;f.options.unversionedGet=true;await reload();
 await wait(()=>button('Muat ulang data','Reload data')&&!button('Muat ulang data','Reload data').disabled,'Versionless GET rejected');
 check(f.saved.length===0&&save().disabled,'Versionless readback cannot unlock');
 f.options.unversionedGet=false;f.options.wrongHash=true;await reload();
 check(f.saved.length===0&&save().disabled,'Readback with same name but different uploaded bytes cannot confirm uncertain save');
 f.options.wrongHash=false;await reload();
 await wait(()=>button('Cetak PL','Print packing list')&&!button('Cetak PL','Print packing list').disabled,'Readback receipt enables print');
 check(f.saved[0]?.id==='a'&&f.saved[0]?.version===8&&count('PUT')===2,'Recovery confirms saved revision/owner without repeating PUT');
 await activate('Cetak PL','Print packing list');check(f.printed[0]?.registerData.packingEditor.sender==='Operator rewrite','Print uses confirmed readback only');
 const request=f.calls.filter(c=>c.method==='PUT').at(-1).body;
 check(request.version===7&&request.source.mode==='PDF'&&f.staged[request.source.sessionId]?.name==='local.pdf'&&request.draft.groups.length===2&&request.draft.groups[0].items.length===2&&request.draft.groups[0].items[0].quantity===0&&request.draft.groups[0].items[1].quantity===null,'Exact versioned draft preserves all groups and unknown quantity');
 fill(sender(),'Unsubmitted after receipt');await sleep(50);check(!button('Cetak PL','Print packing list')||button('Cetak PL','Print packing list').disabled,'Editing invalidates print readiness');
 await activate('Isi manual','Manual entry');
 f.options.failParent=true;await activate('Simpan PL','Save packing list');
 await wait(()=>button('Muat ulang data','Reload data')&&!button('Muat ulang data','Reload data').disabled,'Parent refresh rejection exposes read recovery');
 check(f.bills.a.version===9&&f.calls.filter(c=>c.method==='PUT').at(-1).body.version===8,'Local confirmed version advanced without relying on stale parent props');
 f.options.failParent=false;await reload();
 await wait(()=>button('Cetak PL','Print packing list')&&!button('Cetak PL','Print packing list').disabled,'Parent-only refresh recovery');
 check(count('PUT')===3,'Parent-only refresh does not repeat the write');
 current=structuredClone(f.bills.a);mounts++;mount();
 check(sender().value==='Unsubmitted after receipt','Remount prioritizes saved editor over B/L defaults');
 f.options.holdSource=true;await activate('PDF B/L','B/L PDF');await activate('Baca file tersimpan','Read saved file');
 await wait(()=>f.releaseSource,'Old bill source in flight');
 current=structuredClone(f.bills.b);mount();f.options.holdSource=false;f.releaseSource();await sleep(100);
 check(sender().value==='Second shipper'&&!button('Terapkan isian','Apply suggestions'),'Late extraction from A cannot affect B');
 fill(sender(),'B edited');await sleep(50);f.options.holdPut=true;await activate('Simpan PL','Save packing list');await wait(()=>f.releasePut,'Old bill PUT in flight');
 current=structuredClone(f.bills.a);mount();const notifications=f.saved.length;f.options.holdPut=false;f.releasePut();await sleep(100);
 check(sender().value==='Unsubmitted after receipt'&&f.saved.length===notifications&&!f.calls.some(c=>c.method==='GET'&&c.url==='/bl-register/b'),'Late PUT from B cannot mutate or refresh A');
 fill(sender(),'Stale-version local draft');await sleep(40);
 const staleSave=getButtonHandler(save()), previousPuts=count('PUT');
 f.bills.a.version++;current=structuredClone(f.bills.a);mount();staleSave?.();await sleep(40);
 check(save().disabled&&sender().value==='Stale-version local draft'&&count('PUT')===previousPuts,'New prop version visibly locks stale retained Save without losing edits');
 await reload();await wait(()=>!save().disabled,'Same editor revision rebased after fresh versioned GET');
 check(sender().value==='Stale-version local draft'&&count('PUT')===previousPuts,'Optimistic rebase preserves local draft and sends no write');
 f.options.dropWithoutCommit=true;await activate('Simpan PL','Save packing list');
 await wait(()=>save().disabled&&button('Muat ulang data','Reload data'),'Unknown request outcome remains stale after a same-version GET');
 await reload();staleSave?.();await sleep(40);
 check(save().disabled&&count('PUT')===previousPuts+1&&sender().value==='Stale-version local draft','Same-version read cannot authorize repeated PUT after an uncertain outcome');
 current=structuredClone(f.bills.a);mounts++;mount();
 layout();check(f.unexpected.length===0,'No unexpected API operations');result({ok:true,language,width:innerWidth,checks,calls:[...completedCalls,...f.calls]});
 }catch(error){result({ok:false,language,width:innerWidth,checks,error:error.stack,body:document.body.innerText,calls:f.calls});}})();`;

const normalize = value => value.replaceAll('\\', '/');
const entryId = normalize(path.join(frontend, '__packing-list-fixture.jsx'));
const stubId = '\0packing-list-fixture-api';
let apiAliases = 0;
const server = await createServer({root:frontend, configFile:false, envFile:false, cacheDir:path.join(output,'vite'),
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime']},
  plugins:[{name:'isolated-packing-editor',enforce:'pre',resolveId(id){
    if(id==='fixture-api'||/(?:^|\/)api\/client(?:\.[a-z]+)?$/.test(normalize(id))){apiAliases++;return stubId;}
    if(normalize(id)==='/__packing-list-fixture.jsx'||normalize(id)===entryId)return entryId;
  },load(id){if(normalize(id)===entryId)return entry;if(id===stubId)return fixtureApi;},configureServer(vite){
    vite.middlewares.use((req,res,next)=>{
      if(/^\/(?:api|uploads)(?:\/|$)/.test(req.url)){res.statusCode=403;res.end('No live routes in fixture');return;}
      if(!req.url.startsWith('/__packing_fixture__'))return next();
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data:; frame-src 'self' blob:; object-src 'none'");
      res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/__packing-list-fixture.jsx"></script>');
    });
  }},react()],
});
try {
  await server.listen();
  const {port}=server.httpServer.address();
  const regression = process.argv.find(arg=>arg.startsWith('--regression='))?.split('=')[1];
  assert.ok(regression === undefined || ['null','fill-blanks','pdf-selection','pdf-choices','receipt','validation'].includes(regression),'Unknown mounted regression');
  const cases = regression || process.argv.includes('--single') ? [['id',1440]] : [['id',1440],['en',390],['en',1440],['id',390]];
  for(const [language,width] of cases){
    const url=new URL(`http://127.0.0.1:${port}/__packing_fixture__?language=${language}`);
    if(regression)url.searchParams.set('regression',regression);
    const options={chrome,output,width,height:1000,url:url.href,screenshot:path.join(output,`${language}-${width}.png`)};
    const result=await checkPage(options);
    // browser-check decodes base64 into UTF-8 on Node.
    await writeFile(path.join(output,`${language}-${width}.json`),JSON.stringify(result,null,2));
    assert.equal(result.ok,true,JSON.stringify(result,null,2));
    console.log(`${language} ${width}px: ${result.checks.length} mounted checks; ${result.calls.filter(c=>c.method==='PUT').length} PUT calls against fixture only`);
  }
  assert.ok(apiAliases>=3,'Editor and original document preview must both resolve only fixture api/client');
  assert.deepEqual(await fingerprint(),before,'Source files changed while testing; rerun on a stable source tree');
  console.log('Evidence:',output);
} finally { await server.close(); }
