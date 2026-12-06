// Actual batch UI, synthetic API/storage only; no env, live server, upload or DB.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile, writeFile, mkdir, mkdtemp} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
async function testDraftSanitizer(){
 const {sanitizeBatchReviewDraft}=await import('../frontend/src/pages/BL/batchReviewDraft.mjs');
 const current={id:'first',documentType:'BILL_OF_LADING',category:'FINAL',references:'SOURCE',fields:{billNumber:'SOURCE-BL',vesselName:'',shipperName:'Source shipper',containers:[],blSourceData:{parser:'TEMAS_V1',exactEvidence:'retain'}}};
 const saved={id:'forged',status:'SAVED',reviewed:true,documentType:'UNKNOWN-BAD',category:37,references:[],documentNumber:{bad:true},documentDate:37,fields:{billNumber:'LOCAL-BL',vesselName:37,shipperName:'Exact local\ncorrection',containers:{invalid:true},blSourceData:{parser:'FORGED'}}};
 const before=structuredClone({current,saved}),result=sanitizeBatchReviewDraft(saved,current);
 assert.equal(result.fields.vesselName,'','Numeric vesselName is not document evidence');
 assert.equal(result.fields.billNumber,'LOCAL-BL');assert.equal(result.fields.shipperName,'Exact local\ncorrection');assert.deepEqual(result.fields.containers,[]);
 assert.equal(result.documentType,'BILL_OF_LADING');assert.equal(result.category,'FINAL');assert.equal(result.references,'SOURCE');assert.equal(result.documentNumber,'');assert.equal(result.documentDate,'');
 assert.deepEqual(result.fields.blSourceData,current.fields.blSourceData,'Source-only metadata cannot be replaced by local storage');
 for(const key of ['id','status','reviewed','targets','split','splitPending'])assert(!Object.hasOwn(result,key),'Restore patch cannot replace server lifecycle '+key);
 assert.deepEqual({current,saved},before,'Sanitization must not mutate source or stored draft');
 result.fields.blSourceData.exactEvidence='mutated-result';assert.equal(current.fields.blSourceData.exactEvidence,'retain','Sanitized result must be detached from source');
 const clean=sanitizeBatchReviewDraft({fields:{containers:[null,37,'bad',{number:'ABC',seal:'EXACT',size:40,goodsDescription:'cargo',sourceWeight:123}]},documentType:'DELIVERY_ORDER',category:'DRAFT',references:' B/L-1\nB/L-2 ',documentNumber:'DO-1',documentDate:'2026-01-02'},current);
 assert.equal(clean.fields.containers.length,1);assert.equal(clean.fields.containers[0].number,'ABC');assert.equal(clean.fields.containers[0].size,40);assert.equal(clean.fields.containers[0].sourceWeight,123);
 assert.equal(clean.documentType,'DELIVERY_ORDER');assert.equal(clean.category,'DRAFT');assert.equal(clean.references,' B/L-1\nB/L-2 ');assert.equal(clean.documentNumber,'DO-1');assert.equal(clean.documentDate,'2026-01-02');
 for(const fields of [null,37,[],{containers:[null,{},[]],cargoGroups:37}]){
  const safe=sanitizeBatchReviewDraft({fields},current);assert.equal(typeof safe.fields.vesselName,'string');assert(Array.isArray(safe.fields.containers));
 }
 console.log('PASS pure draft sanitizer: malformed field/array guards, valid exact corrections, immutable source evidence and lifecycle isolation');
}
await testDraftSanitizer();
if(process.argv.includes('--draft-helper'))process.exit(0);
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=node=>node;
const root=fileURLToPath(new URL('../frontend',import.meta.url));
const scratchRoot=path.join(os.homedir(),'AppData/Local/hermes/cache/scratch');await mkdir(scratchRoot,{recursive:true});
const scratch=await mkdtemp(path.join(scratchRoot,'bl-review-queue-'));
const source=fileURLToPath(new URL('../frontend/src/pages/BL/DocumentBatch.jsx',import.meta.url));
const sourceFiles=[source,path.join(root,'src/pages/BL/batchReviewDraft.mjs'),path.join(root,'src/pages/BL/documentBatchReview.css'),path.join(root,'src/components/jpt/DocumentPreview.jsx')];
const fingerprint=async()=>{const hash=createHash('sha256');for(const file of sourceFiles){try{hash.update(await readFile(file));}catch(e){if(e.code!=='ENOENT')throw e;hash.update('absent:'+file);}}return hash.digest('hex');};const before=await fingerprint();
const store=new Map(),posts=[];
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({id:'queue-user',role:'ADMIN'}):null,setItem(){},removeItem(){}};
globalThis.sessionStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
globalThis.window={localStorage,location:{href:'http://127.0.0.1'},addEventListener(){},removeEventListener(){}};
const sessions=new Map(['first','second','unknown'].map(id=>[id,{id,originalName:id+'-not-a-voyage.pdf',mimeType:'image/png',documentType:id==='unknown'?'UNKNOWN':'BILL_OF_LADING',fields:{billNumber:id==='unknown'?'':'TEST-'+id,vesselName:'',containers:[]},warnings:['Retained original warning']} ]));
let targetResult=number=>({number,bills:[]}),deferred;
globalThis.__blReviewApi={
 get:async url=>{if(url.endsWith('/file'))return {data:new Blob(['synthetic-original'],{type:'image/png'})};const id=url.split('/').at(-1);assert(sessions.has(id),'Unexpected GET '+url);return {data:structuredClone(sessions.get(id))};},
 post:async(url,body)=>{posts.push({url,body:structuredClone(body)});assert.equal(url,'/bl-imports/batch/targets','Navigation must never commit business data');if(deferred)return deferred(body);return {data:body.numbers.map(targetResult)};},
 delete:async()=>{throw Error('No delete authorized in review tests');}
};
const mock='\0bl-review-api';
const server=await createServer({configFile:false,envFile:false,root,cacheDir:path.join(scratch,'vite'),esbuild:{jsx:'automatic'},plugins:[{name:'fail-closed-api',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.js)?$/.test(id))return mock;},load(id){if(id===mock)return 'export default globalThis.__blReviewApi';}}],optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const text=node=>Array.isArray(node)?node.map(text).join(''):typeof node==='string'?node:node?.children?.map(text).join('')||'';
let mounted,props={journey:{id:'journey',bills:[]},blOnly:true};
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx'),{default:Batch}=await server.ssrLoadModule('/src/pages/BL/DocumentBatch.jsx');
 const tree=()=>React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(AuthProvider,null,React.createElement(MemoryRouter,null,React.createElement(Batch,props))));
 const button=label=>mounted.root.findAllByType('button').find(n=>text(n)===label);
 const click=async label=>{const b=button(label);assert(b,'Missing '+label);assert(!b.props.disabled,'Disabled '+label);await act(async()=>{b.props.onClick();await pause(15);});};
 const field=label=>mounted.root.findByProps({'aria-label':label});
 const edit=async(label,value)=>act(async()=>field(label).props.onChange({target:{value}}));
 const key='scmu_document_batch_queue-user_journey_journey_bl';
 const mount=async(ids=['first','second'],saved)=>{if(mounted)await act(async()=>mounted.unmount());mounted=null;store.set(key,JSON.stringify(saved??ids));await act(async()=>{mounted=create(tree());await pause(25);});await click('Unggah B/L dan dokumen');await click('Lanjutkan draf');const b=mounted.root.findAllByType('button').find(n=>text(n)==='Periksa'&&!n.props.disabled);assert(b);await act(async()=>b.props.onClick());await act(async()=>pause(320));};
 await mount();
 assert.equal(field('Nama kapal').props.value,'','Unknown vessel stays blank; filename is not evidence');
 assert.equal(field('Nomor B/L').props.value,'TEST-first');
 assert(button('Tandai sudah diperiksa').props.disabled,'Explicit confirmation required');
 console.log('PASS baseline: manual fields, no filename inference, explicit confirmation');
 if(!process.argv.includes('--baseline')){
  const original=mounted.root.findAll(n=>n.type==='section'&&n.props['data-review-original']===true)[0];assert(original,'Original must remain visible beside the form, not behind a separate modal');
  assert(original.findAll(n=>n.props['data-document-preview']!==undefined).length,'Persistent original mounts real DocumentPreview');
  assert.equal(field('Antrean dokumen').findAllByType('option').length,2,'Queue selector includes every reviewable document');
  assert(text(field('Antrean dokumen')).includes('TEST-first')&&text(field('Antrean dokumen')).includes('first-not-a-voyage.pdf')&&text(field('Antrean dokumen')).includes('Perlu diperiksa'));
  assert(button('Sebelumnya').props.disabled);assert(!button('Berikutnya').props.disabled);
  console.log('PASS persistent original + queue selector + previous/next');
  await edit('Pengirim pada dokumen','Exact local correction\nsecond line');
  await click('Berikutnya');
  assert.equal(field('Nomor B/L').props.value,'TEST-first','Dirty next must pause instead of losing local edits');
  assert(button('Simpan draf lokal'),'Offer local-only save');assert(button('Buang perubahan'),'Offer discard');assert(button('Tetap di sini'),'Offer stay');
  await click('Tetap di sini');assert.equal(field('Pengirim pada dokumen').props.value,'Exact local correction\nsecond line');
  await click('Berikutnya');await click('Simpan draf lokal');await act(async()=>pause(320));
  assert.equal(field('Nomor B/L').props.value,'TEST-second');assert(button('Berikutnya').props.disabled);
  assert(JSON.stringify(store.get(key)).includes('Exact local correction'),'Local draft survives in session storage');
  await click('Sebelumnya');await act(async()=>pause(320));assert.equal(field('Pengirim pada dokumen').props.value,'Exact local correction\nsecond line');
  await edit('Pengirim pada dokumen','Discard this');await click('Berikutnya');await click('Buang perubahan');await act(async()=>pause(320));
  await click('Sebelumnya');await act(async()=>pause(320));assert.equal(field('Pengirim pada dokumen').props.value,'Exact local correction\nsecond line','Discard returns to latest locally saved draft');
  assert(!posts.some(p=>p.url==='/bl-imports/batch/commit'));
  console.log('PASS dirty navigation: stay/save local/discard; exact edits survive queue round trip; no commit');
  const confirm=()=>mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox'&&!n.props['data-bl-type-ack']);
  await act(async()=>confirm().props.onChange({target:{checked:true}}));
  assert(!button('Tandai & Berikutnya')?.props.disabled&&button('Tandai & Berikutnya'),'Sequential mark action is available after explicit consent');
  await edit('Penerima pada dokumen','Corrected recipient');assert(!confirm().props.checked,'Corrections invalidate prior confirmation');assert(button('Tandai & Berikutnya').props.disabled);
  await act(async()=>confirm().props.onChange({target:{checked:true}}));await click('Tandai & Berikutnya');await act(async()=>pause(320));
  assert.equal(field('Nomor B/L').props.value,'TEST-second');assert(text(field('Antrean dokumen')).includes('Siap disimpan'),'Mark only updates local queue review status');
  assert(!posts.some(p=>p.url==='/bl-imports/batch/commit'));await click('Sebelumnya');await act(async()=>pause(320));assert.equal(field('Penerima pada dokumen').props.value,'Corrected recipient');
  assert(!confirm().props.checked,'Reopened review requires fresh confirmation');
  console.log('PASS mark & next retains edits, marks reviewed only, invalidates consent on corrections and revisit');
  // Resume the exact locally saved session data; parsed source remains untouched.
  const savedQueue=store.get(key);await act(async()=>mounted.unmount());mounted=null;store.set(key,savedQueue);await act(async()=>{mounted=create(tree());await pause(25);});await click('Unggah B/L dan dokumen');await click('Lanjutkan draf');await click('Periksa');await act(async()=>pause(320));assert.equal(field('Penerima pada dokumen').props.value,'Corrected recipient');assert(!confirm().props.checked);assert.equal(sessions.get('first').fields.consigneeName,undefined);
  await mount(['unknown']);assert.equal(field('Nama kapal').props.value,'');assert.equal(field('Nomor B/L').props.value,'');await edit('Nomor B/L','MANUAL-UNKNOWN');await act(async()=>pause(320));assert(confirm().props.disabled,'Unknown source classification requires explicit acknowledgment');const ack=mounted.root.findByProps({'data-bl-type-ack':true});await act(async()=>ack.props.onChange({target:{checked:true}}));assert(!confirm().props.disabled);await act(async()=>confirm().props.onChange({target:{checked:true}}));assert(!button('Tandai sudah diperiksa').props.disabled);
  targetResult=number=>({number,bills:[{id:'existing',billNumber:number,journeyId:'journey',version:3}]});await mount();assert(field('Nama kapal').props.readOnly,'Duplicate attach must not overwrite saved fields');assert(!button('Tambah kontainer'),'Duplicate attach cannot append containers');targetResult=number=>({number,bills:[{id:'elsewhere',billNumber:number,journeyId:'another',version:3}]});await mount();assert(confirm().props.disabled,'Cross-journey duplicate remains blocked');targetResult=number=>({number,bills:[]});
  console.log('PASS characterization: local draft remount, source evidence immutable, manual unknown classification, duplicate attach/cross-journey guards');
  props={journey:{id:'journey',vesselName:'Authoritative parent vessel',voyageNumber:'PARENT-37',portOfLoading:'Parent loading',portOfDischarge:'Parent discharge',destination:'Parent destination',period:'2026-10',bills:[]},blOnly:true};await mount();
  const context=mounted.root.findAll(n=>n.type==='section'&&n.props['data-review-journey']===true)[0];assert(context,'Fixed journey context must be visible separately from source evidence');assert(text(context).includes('Authoritative parent vessel')&&text(context).includes('PARENT-37'));assert.equal(field('Nama kapal').props.value,'','Do not copy authoritative parent into parsed source evidence');
  console.log('PASS inherited journey context displayed separately; unknown source fields remain blank');
  // A late A lookup cannot resolve B, including when the mock ignores AbortSignal.
  let release;deferred=body=>new Promise(resolve=>{release=()=>resolve({data:body.numbers.map(number=>({number,bills:[{id:'stale',journeyId:'other'}]}))});});
  await edit('Nomor B/L','LATE-LOOKUP');await act(async()=>pause(320));assert(release);await click('Berikutnya');await click('Buang perubahan');deferred=null;await act(async()=>pause(320));await act(async()=>release());assert.equal(field('Nomor B/L').props.value,'TEST-second');assert(!confirm().props.disabled,'Late lookup cannot corrupt successor review');
  const capturedNext=button('Sebelumnya').props.onClick;props={journey:{id:'other',bills:[]},blOnly:true};await act(async()=>{mounted.update(tree());await pause(25);});await act(async()=>capturedNext());assert(!mounted.root.findAll(n=>n.props['data-batch-review']===true).length,'Disposed queue cannot reopen after scope switch');assert(!posts.some(p=>p.url==='/bl-imports/batch/commit'));
  console.log('PASS stale target response and disposed-scope navigation do not leak to successor');
  props={journey:{id:'journey',bills:[]},blOnly:true};
  const reviewOpen=()=>mounted.root.findAll(n=>n.props['data-batch-review']===true).length>0;
  const storedRows=()=>JSON.parse(store.get(key)).drafts.flatMap(draft=>draft.rows);
  const consent=async()=>act(async()=>confirm().props.onChange({target:{checked:true}}));
  const settle=async()=>act(async()=>pause(320));
  const regressions=[];
  // Run every independent regression, even while production fixes are pending.
  // Never assert circular React fiber values: summarize UI/storage primitives only.
  const regression=async(name,run)=>{try{await run();regressions.push({name,ok:true});console.log('PASS regression: '+name);}catch(error){regressions.push({name,ok:false,error:error.stack});console.error('FAIL regression: '+name+'\n'+error.message);}};
  for(const discard of [false,true])await regression('retained enabled mark is inert after '+(discard?'explicit discard':'clean navigation'),async()=>{
   await mount();
   if(discard)await edit('Pengirim pada dokumen','EXPLICITLY-DISCARDED-FIRST');
   await consent();const retained=button('Tandai sudah diperiksa').props.onClick;
   assert(!button('Tandai sudah diperiksa').props.disabled);
   await click('Berikutnya');if(discard)await click('Buang perubahan');await settle();
   await edit('Pengirim pada dokumen','KEEP-DIRTY-SECOND');
   const before=store.get(key);await act(async()=>retained());
   assert.equal(store.get(key),before,'Retained mark must not mark first or persist explicitly discarded fields');
   assert(reviewOpen(),'Retained mark must not close the dirty successor Review');
   assert.equal(field('Nomor B/L').props.value,'TEST-second');
   assert.equal(field('Pengirim pada dokumen').props.value,'KEEP-DIRTY-SECOND');
   assert.equal(storedRows().find(row=>row.id==='first').reviewed,false);
  });
  await regression('duplicate consumed mark cannot close or overwrite successor',async()=>{
   await mount();await edit('Pengirim pada dokumen','APPROVED-FIRST');await consent();
   const retained=button('Tandai sudah diperiksa').props.onClick;
   await act(async()=>retained());assert(!reviewOpen());
   assert.equal(storedRows().find(row=>row.id==='first').reviewed,true,'First invocation must still mark reviewed');
   const second=mounted.root.findAllByType('button').filter(node=>text(node)==='Periksa'&&!node.props.disabled)[1];assert(second);
   await act(async()=>second.props.onClick());await settle();await edit('Pengirim pada dokumen','KEEP-AFTER-DUPLICATE');
   const before=store.get(key);await act(async()=>retained());
   assert(reviewOpen(),'Duplicate mark must not close a newly opened successor');
   assert.equal(field('Pengirim pada dokumen').props.value,'KEEP-AFTER-DUPLICATE');assert.equal(store.get(key),before);
  });
  await regression('retained local-save cannot resurrect explicit discard',async()=>{
   await mount();await edit('Pengirim pada dokumen','NEVER-RESURRECT-DISCARDED');await click('Berikutnya');
   const retained=button('Simpan draf lokal').props.onClick;
   await click('Buang perubahan');await settle();await edit('Pengirim pada dokumen','KEEP-AFTER-DISCARD');
   const before=store.get(key);await act(async()=>retained());
   assert.equal(store.get(key),before,'Discarded fields must never be restored by a retained local-save callback');
   assert(reviewOpen());assert.equal(field('Nomor B/L').props.value,'TEST-second');assert.equal(field('Pengirim pada dokumen').props.value,'KEEP-AFTER-DISCARD');
   await click('Sebelumnya');await click('Buang perubahan');await settle();assert.equal(field('Pengirim pada dokumen').props.value,'');
  });
  for(const reconfirm of [false,true])await regression('same-opening old confirmed mark rejects changed fields'+(reconfirm?' even after new consent':''),async()=>{
   await mount();await edit('Pengirim pada dokumen','OLD-CONSENT-VALUES');await consent();
   const retained=button('Tandai sudah diperiksa').props.onClick;
   await edit('Pengirim pada dokumen','LATEST-UNSAVED-VALUES');assert(!confirm().props.checked);
   if(reconfirm)await consent();
   const before=store.get(key);await act(async()=>retained());
   assert.equal(store.get(key),before,'Old consent must not authorize old field values after a revision');
   assert(reviewOpen(),'Stale same-opening mark must not close current edits');assert.equal(field('Pengirim pada dokumen').props.value,'LATEST-UNSAVED-VALUES');
   if(!reconfirm)await consent();await click('Tandai sudah diperiksa');
   assert(!reviewOpen());assert.equal(storedRows().find(row=>row.id==='first').fields.shipperName,'LATEST-UNSAVED-VALUES','Fresh consent/action still accepts current values');
  });
  const restored=fields=>({version:2,drafts:[{id:'malformed-fixture',rows:[{id:'first',documentType:'BILL_OF_LADING',category:'FINAL',references:'',fields:{billNumber:'TEST-first',...fields}}]}]});
  await regression('malformed restored vesselName 37 does not crash or replace safe source',async()=>{
   await mount(['first'],restored({vesselName:37,shipperName:'Valid retained correction',containers:[]}));
   assert(reviewOpen(),'Malformed stored fields must still allow manual review');assert.equal(field('Nama kapal').props.value,'','Reject numeric vesselName, never stringify guessed evidence');
   assert.equal(field('Pengirim pada dokumen').props.value,'Valid retained correction','Preserve valid independent draft corrections');assert(!confirm().props.checked);
  });
  for(const containers of [{invalid:true},[null,37,'not-a-container']])await regression('malformed restored containers '+(Array.isArray(containers)?'entries':'collection')+' do not crash Review',async()=>{
   await mount(['first'],restored({vesselName:'Valid correction',containers}));
   assert(reviewOpen());assert.equal(field('Nama kapal').props.value,'Valid correction');
   assert.equal(mounted.root.findAll(node=>typeof node.props['aria-label']==='string'&&/^Kontainer \d+$/.test(node.props['aria-label'])).length,0,'Reject malformed container records instead of treating them as evidence');
   await click('Tambah kontainer');assert.equal(field('Kontainer 1').props.value,'','Manual correction still works after sanitized restore');assert(!confirm().props.checked);
  });
  assert(!posts.some(post=>post.url==='/bl-imports/batch/commit'),'All lifecycle regressions must remain local-only');
  await writeFile(path.join(scratch,'regressions.json'),JSON.stringify({regressions,sourceFingerprint:before},null,2));
  console.log('Regression report: '+path.join(scratch,'regressions.json'));
  const failures=regressions.filter(result=>!result.ok);assert.equal(failures.length,0,failures.length+' / '+regressions.length+' behavioral regressions failed: '+failures.map(result=>result.name).join('; '));
 }
}finally{if(mounted)await act(async()=>mounted.unmount());ReactDOM.createPortal=portal;await server.close();assert.equal(await fingerprint(),before,'Concurrent source edit invalidates verification');}

if(process.argv.includes('--browser')){
 process.env.TMPDIR=scratch;process.env.TEMP=scratch;process.env.TMP=scratch;
 const {checkPage}=await import('./browser-check.mjs');
 const browserApi=`const sessions=['first','second'].map(id=>({id,originalName:id+'.png',mimeType:'image/png',documentType:'BILL_OF_LADING',fields:{billNumber:'TEST-'+id,containers:[]}}));export default {get:async url=>{if(url.endsWith('/file')){const canvas=document.createElement('canvas');canvas.width=600;canvas.height=800;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,600,800);ctx.fillStyle='black';ctx.font='22px sans-serif';ctx.fillText('SYNTHETIC ORIGINAL B/L',40,70);return {data:await new Promise(r=>canvas.toBlob(r,'image/png'))};}return {data:structuredClone(sessions.find(s=>url.endsWith('/'+s.id)))};},post:async(url,body)=>{if(url!=='/bl-imports/batch/targets')throw Error('Forbidden business POST '+url);return {data:body.numbers.map(number=>({number,bills:[]}))};}};`;
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';import {AuthProvider} from '/src/context/AuthContext.jsx';import Batch from '/src/pages/BL/DocumentBatch.jsx';import '/src/index.css';import '/src/styles/workspace.css';
 localStorage.setItem('scmu_user',JSON.stringify({id:'queue-browser',role:'ADMIN'}));sessionStorage.setItem('scmu_document_batch_queue-browser_journey_parent_bl',JSON.stringify(['first','second']));
 createRoot(document.getElementById('root')).render(<LanguageProvider initialLanguage="id"><AuthProvider><MemoryRouter><main className="app-workspace p-4"><Batch journey={{id:'parent',vesselName:'Synthetic parent vessel',voyageNumber:'37',bills:[]}} blOnly/></main></MemoryRouter></AuthProvider></LanguageProvider>);
 const checks=[],pause=ms=>new Promise(r=>setTimeout(r,ms)),check=(v,m)=>{if(!v)throw Error(m);checks.push(m);},visible=n=>n&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0;
 const button=label=>[...document.querySelectorAll('button')].filter(visible).find(n=>n.textContent.trim()===label);
 const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await pause(30);}throw Error('Timed out waiting for UI');};
 const click=async label=>{await wait(()=>button(label)&&!button(label).disabled);button(label).click();await pause(90);};
 (async()=>{try{await click('Unggah B/L dan dokumen');await click('Lanjutkan draf');await click('Periksa');await wait(()=>document.querySelector('[data-batch-review]'));await pause(400);
 const original=document.querySelector('[data-review-original]'),form=document.querySelector('[data-batch-review]');
 if(innerWidth>=768){check(visible(original)&&visible(form),'desktop both panels visible');check(original.getBoundingClientRect().right<form.getBoundingClientRect().left,'original left, form right');}
 else{check(document.querySelector('[aria-label="Antrean dokumen"]').getBoundingClientRect().width>=250,'mobile queue selector gets readable full row');check(!visible(original)&&visible(form),'mobile defaults to form');await click('Dokumen asli');check(visible(original)&&!visible(form),'mobile original tab');await click('Form');check(!visible(original)&&visible(form),'mobile form tab');}
 check(document.documentElement.scrollWidth<=innerWidth+1,'no horizontal page overflow');
 const dialog=[...document.querySelectorAll('[role=dialog]')].at(-1);check(dialog.scrollWidth<=dialog.clientWidth+1,'no dialog horizontal overflow');
 await click('Berikutnya');await wait(()=>document.querySelector('[aria-label="Nomor B/L"]').value==='TEST-second');check(button('Berikutnya').disabled,'last row disables next');await click('Sebelumnya');await wait(()=>document.querySelector('[aria-label="Nomor B/L"]').value==='TEST-first');
 await pause(350);const final=document.querySelector('[data-batch-review] input[type="checkbox"]');final.scrollIntoView({block:'center'});await pause(100);const footerButton=button('Tandai sudah diperiksa');check(final.getBoundingClientRect().bottom<=footerButton.getBoundingClientRect().top,'final confirmation can scroll fully above fixed footer');if(innerWidth>=768){const currentOriginal=document.querySelector('[data-review-original]');check(currentOriginal.getBoundingClientRect().top>=0&&currentOriginal.getBoundingClientRect().top<innerHeight,'original remains visible while reviewing lower fields');}check(!!document.querySelector('[data-document-preview]'),'original preview stays mounted');document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,width:innerWidth,checks}));
 }catch(e){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:e.stack,checks}));}})();`;
 const blocked=[],entryId=path.join(root,'__bl-review-queue.jsx').replaceAll('\\','/');
 const browser=await createServer({configFile:false,envFile:false,root,cacheDir:path.join(scratch,'browser-vite'),esbuild:{jsx:'automatic'},plugins:[{name:'isolated-queue-browser',enforce:'pre',resolveId(id){if(id==='/__bl-review-queue.jsx')return entryId;if(/(?:^|\/)api\/client(?:\.js)?$/.test(id))return mock;},load(id){if(id===mock)return browserApi;if(id===entryId)return entry;},configureServer(s){s.middlewares.use(async(req,res,next)=>{if(/^\/(?:api|uploads)(?:\/|$)/.test(req.url)||req.url.includes('/src/api/client')){blocked.push(req.url);res.statusCode=403;res.end('Blocked');return;}if(!req.url.startsWith('/__bl-review-queue.html'))return next();res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__bl-review-queue.jsx"></script></body></html>'));});}}],optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react-dom','react-router-dom','react/jsx-runtime','react/jsx-dev-runtime']},server:{host:'127.0.0.1',hmr:false,proxy:{}}});
 const results=[];
 try{await new Promise((resolve,reject)=>{browser.httpServer.once('error',reject);browser.httpServer.listen(0,'127.0.0.1',resolve);});
 for(const width of [1440,390]){const screenshot=path.join(scratch,'queue-'+width+'.png');const result=await checkPage({chrome:'C:/Program Files/Google/Chrome/Application/chrome.exe',output:scratch,width,height:1000,setupScript:"window.addEventListener('error',e=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:e.message+' '+e.filename+':'+e.lineno}));});window.addEventListener('unhandledrejection',e=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:String(e.reason?.stack||e.reason)}));});",url:'http://127.0.0.1:'+browser.httpServer.address().port+'/__bl-review-queue.html',screenshot});results.push({...result,screenshot});assert(result.ok,result.error);console.log('PASS Chrome responsive queue '+width+'; screenshot '+screenshot);}
 assert.equal(blocked.length,0);assert.equal(await fingerprint(),before,'Concurrent UI source edits invalidate browser result');await writeFile(path.join(scratch,'results.json'),JSON.stringify({results,blocked},null,2));
 }finally{await browser.close();}
}
