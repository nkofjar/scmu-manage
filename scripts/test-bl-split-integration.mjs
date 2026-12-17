// Mounted real DocumentBatch -> BLPageSplit, synthetic API only. No env/live DB/build.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=node=>node;
const root=fileURLToPath(new URL('../frontend',import.meta.url));
const scratchRoot=path.join(os.homedir(),'AppData/Local/hermes/cache/scratch');await mkdir(scratchRoot,{recursive:true});
const scratch=await mkdtemp(path.join(scratchRoot,'bl-split-integration-'));
const files=['src/pages/BL/DocumentBatch.jsx','src/pages/BL/BLPageSplit.jsx','src/pages/BL/documentBatchModel.mjs'];
const fingerprint=async()=>{const h=createHash('sha256');for(const p of files)h.update(await readFile(path.join(root,p)));return h.digest('hex');};
const before=await fingerprint(),store=new Map(),posts=[],sessions=new Map();
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({id:'split-integration-user',role:'ADMIN'}):null,setItem(){},removeItem(){}};
globalThis.sessionStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
globalThis.window={localStorage,location:{href:'http://127.0.0.1'},addEventListener(){},removeEventListener(){}};
let splitResponse,props={journey:{id:'parent',bills:[]},blOnly:true},mounted;
const source=id=>({id,originalName:id+'.pdf',mimeType:'application/pdf',pageCount:6,documentType:'BILL_OF_LADING',fields:{billNumber:'BL-'+id,containers:[]},warnings:[],targets:[]});
const children=(id,ranges)=>ranges.map((r,i)=>({id:id+'-child-'+i,originalName:id+'-'+r.start+'-'+r.end+'.pdf',mimeType:'application/pdf',pageCount:r.end-r.start+1,documentType:'UNKNOWN',parser:'MANUAL_ONLY',fields:{containers:[]},warnings:[],targets:[],splitSource:{sessionId:id,originalName:id+'.pdf',fileHash:'synthetic-source-hash',startPage:r.start,endPage:r.end,pageCount:6}}));
globalThis.__blSplitIntegrationApi={
 get:async url=>{if(url.endsWith('/file'))return {data:new Blob(['synthetic-pdf'],{type:'application/pdf'})};const id=decodeURIComponent(url.split('/').at(-1));assert(sessions.has(id),'Unexpected GET '+url);return {data:structuredClone(sessions.get(id))};},
 post:async(url,body)=>{posts.push({url,body:structuredClone(body)});if(url==='/bl-imports/batch/targets')return {data:body.numbers.map(number=>({number,bills:[]}))};
 if(url.endsWith('/split')){const id=decodeURIComponent(url.split('/').at(-2));if(splitResponse)return splitResponse(id,body);const documents=children(id,body.ranges);documents.forEach(d=>sessions.set(d.id,d));return {data:{sourceSessionId:id,sourcePageCount:6,documents}};}
 if(url==='/bl-imports/batch/commit')return {data:{createdBillIds:['saved-'+body.sessionId],billIds:['saved-'+body.sessionId],activeBillIds:['saved-'+body.sessionId],journeyIds:['parent']}};
 throw Error('Unexpected POST '+url);},delete:async()=>{throw Error('No delete expected');}
};
const mock='\0bl-split-integration-api';
const server=await createServer({configFile:false,envFile:false,root,cacheDir:path.join(scratch,'vite'),esbuild:{jsx:'automatic'},plugins:[{name:'fail-closed-api',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.js)?$/.test(id))return mock;},load(id){if(id===mock)return 'export default globalThis.__blSplitIntegrationApi';}}],optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const text=n=>Array.isArray(n)?n.map(text).join(''):typeof n==='string'?n:n?.children?.map(text).join('')||'';
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx'),{default:Batch}=await server.ssrLoadModule('/src/pages/BL/DocumentBatch.jsx');
 const {DataTable,DetailModal}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 const tree=()=>React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(AuthProvider,null,React.createElement(MemoryRouter,null,React.createElement(Batch,props))));
 const buttons=label=>mounted.root.findAllByType('button').filter(n=>text(n)===label);
 const button=label=>buttons(label).at(-1);
 const click=async label=>{const b=button(label);assert(b,'Missing '+label);assert(!b.props.disabled,'Disabled '+label);await act(async()=>{b.props.onClick();await pause(15);});};
 const field=label=>mounted.root.findByProps({'aria-label':label});
 const edit=async(label,value)=>act(async()=>field(label).props.onChange({target:{value}}));
 const table=()=>mounted.root.findAllByType(DataTable).find(n=>n.props.empty==='Belum ada dokumen dipilih.');
 const rows=()=>table().props.rows;
 const action=(key,row)=>table().props.columns.find(c=>c.key==='actions').items.find(a=>a.key===key);
 const rowClick=async(key,id)=>{const row=rows().find(r=>r.id===id),a=action(key,row);assert(a,'Missing row action '+key);assert(!a.disabled?.(row),'Disabled row action '+key);await act(async()=>a.onClick(row));};
 const key=()=> 'scmu_document_batch_split-integration-user_journey_'+props.journey.id+'_bl';
 const mount=async ids=>{if(mounted)await act(async()=>mounted.unmount());sessions.clear();ids.forEach(id=>sessions.set(id,source(id)));store.clear();posts.length=0;splitResponse=null;store.set(key(),JSON.stringify(ids));await act(async()=>{mounted=create(tree());await pause(25);});await click('Unggah B/L dan dokumen');await click('Lanjutkan draf');};
 const review=async(id,number)=>{await rowClick('review',id);if(number){await edit('Nomor B/L',number);await act(async()=>mounted.root.findByProps({'data-bl-type-ack':true}).props.onChange({target:{checked:true}}));}await act(async()=>pause(320));const consent=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox'&&!n.props['data-bl-type-ack']);assert(!consent.props.disabled);await act(async()=>consent.props.onChange({target:{checked:true}}));await click('Tandai sudah diperiksa');};
 const openSplit=async id=>{await rowClick('split',id);await click('Pisahkan PDF per B/L');};
 const ranges=async()=>{for(const [label,value] of [['Halaman awal 1','2'],['Halaman akhir 1','3'],['Halaman awal 2','5'],['Halaman akhir 2','6']])await edit(label,value);const consent=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox'&&n.props['aria-label']?.startsWith('Saya memilih rentang'));assert(consent&&!consent.props.disabled);await act(async()=>consent.props.onChange({target:{checked:true}}));};
 await mount(['before','original','after']);await review('original');assert(rows()[1].reviewed);
 await openSplit('original');assert(!rows()[1].reviewed,'Opening split clears original review before mutation');
 assert(button('Simpan').props.disabled,'Quarantined original cannot commit');
 await ranges();assert.equal(posts.filter(p=>p.url.endsWith('/split')).length,0,'Explicit consent is not POST');await click('Konfirmasi pemisahan');
 assert.deepEqual(posts.find(p=>p.url.endsWith('/split')).body,{ranges:[{start:2,end:3},{start:5,end:6}]});
 assert.deepEqual(rows().map(r=>r.id),['before','original-child-0','original-child-1','after'],'Replace exact source in place, preserve siblings and range order');
 for(const row of rows().slice(1,3)){assert.equal(row.key,row.id);assert.equal(row.reviewed,false);assert.equal(row.documentType,'UNKNOWN');assert.equal(row.parser,'MANUAL_ONLY');assert.equal(row.fields.billNumber,undefined);assert.deepEqual(row.splitSource,sessions.get(row.id).splitSource);}
 assert(!mounted.root.findAll(n=>n.props['data-batch-review']===true).length,'Old source review closes');
 await review('original-child-0','MANUAL-CHILD-A');await click('Simpan');
 const commits=posts.filter(p=>p.url==='/bl-imports/batch/commit');assert.deepEqual(commits.map(p=>p.body.sessionId),['original-child-0']);assert.equal(commits[0].body.fields.billNumber,'MANUAL-CHILD-A');assert.equal(commits[0].body.journeyId,'parent');assert(!rows().some(r=>r.id==='original'));
 console.log('PASS mounted parent -> explicit ranges POST -> exact independent children -> manual review -> child-only commit');
 // Each replacement frees exactly the original slot; 19 + 2 = 20, 20 cannot split.
 await mount(Array.from({length:20},(_,i)=>'full-'+i));
 assert(action('split',rows()[0]).disabled(rows()[0]),'Full queue cannot create a minimum two children');
 await mount(Array.from({length:19},(_,i)=>'edge-'+i));await openSplit('edge-0');await ranges();assert(button('Tambah rentang').props.disabled,'Only two slots available at 19 rows');await click('Konfirmasi pemisahan');assert.equal(rows().length,20);assert.deepEqual(rows().slice(0,2).map(r=>r.id),['edge-0-child-0','edge-0-child-1']);
 console.log('PASS queue slot accounting: original replacement slot, exact 20 maximum, full queue disabled');
 await mount(['cancel-source']);await openSplit('cancel-source');await act(async()=>mounted.root.findAllByType(DetailModal).filter(n=>n.props.title==='Pisahkan PDF per B/L')[0].props.onClose());
 assert(!action('review',rows()[0]).disabled(rows()[0]),'Cancelling without a split attempt must allow original manual review again');assert(!action('remove',rows()[0]).disabled(rows()[0]));assert(!rows()[0].reviewed);
 console.log('PASS pre-attempt cancellation restores source review/removal without restoring prior consent');
 await mount(['corrected-source']);await rowClick('review','corrected-source');await edit('Nomor B/L','CORRECTED PARENT');
 await act(async()=>pause(320));const correctedCheck=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox');await act(async()=>correctedCheck.props.onChange({target:{checked:true}}));await click('Tandai sudah diperiksa');
 await openSplit('corrected-source');await ranges();assert(button('Konfirmasi pemisahan').props.disabled,'Parked-batch corrections require separate discard consent');
 assert.equal(rows()[0].fields.billNumber,'CORRECTED PARENT');
 const discardCheck=mounted.root.findAllByType('input').find(n=>n.props['aria-label']?.startsWith('Saya setuju membuang isian draf'));
 await act(async()=>discardCheck.props.onChange({target:{checked:true}}));
 splitResponse=()=>{throw Object.assign(Error('protected PDF'),{response:{status:422,data:{splitRejected:true,message:'Protected PDF'}}});};
 await click('Konfirmasi pemisahan');assert(!rows()[0].splitLocked,'Marked rejection releases the non-direct parent lock');
 await act(async()=>mounted.root.findAllByType(DetailModal).filter(n=>n.props.title==='Pisahkan PDF per B/L')[0].props.onClose());
 assert(!action('review',rows()[0]).disabled(rows()[0]));assert.equal(rows()[0].fields.billNumber,'CORRECTED PARENT','Rejection preserves the user correction');
 const {default:Split}=await server.ssrLoadModule('/src/pages/BL/BLPageSplit.jsx');
 await mount(['scope-source']);await openSplit('scope-source');
 const staleDelivery=mounted.root.findByType(Split).props.onSplit;
 // Parent wrapper close and reopen the very same source: old delivery must not own new editor.
 await act(async()=>mounted.root.findAllByType(DetailModal).filter(n=>n.props.title==='Pisahkan PDF per B/L')[0].props.onClose());
 await openSplit('scope-source');
 let rejected=false;try{await act(async()=>staleDelivery(children('scope-source',[{start:2,end:3},{start:5,end:6}])));}catch{rejected=true;}
 assert(rejected,'Closed split delivery must reject after same source reopens');assert.deepEqual(rows().map(r=>r.id),['scope-source']);
 console.log('PASS stale same-source split callback cannot replace reopened queue scope');
 await mount(['uncertain-source']);await review('uncertain-source');
 const oldCommit=button('Simpan').props.onClick;
 await openSplit('uncertain-source');await ranges();
 let release;splitResponse=()=>new Promise((_,reject)=>{release=()=>reject(Error('Synthetic transport uncertainty'));});
 await click('Konfirmasi pemisahan');assert(release);assert(rows()[0].splitLocked,'Child must notify durable parent lock for the actual POST');assert(button('Simpan').props.disabled);assert(action('remove',rows()[0]).disabled(rows()[0]));
 await act(async()=>release());assert(button('Konfirmasi pemisahan').props.disabled);
 // Close all split overlays; the old source remains quarantined, even against a captured commit handler.
 await act(async()=>mounted.root.findAllByType(DetailModal).filter(n=>n.props.title==='Pisahkan PDF per B/L')[0].props.onClose());
 assert(action('review',rows()[0]).disabled(rows()[0]));assert(button('Simpan').props.disabled);
 await act(async()=>oldCommit());
 assert.equal(posts.filter(p=>p.url==='/bl-imports/batch/commit').length,0,'Captured pre-split commit must not submit quarantined original');
 assert.equal(posts.filter(p=>p.url.endsWith('/split')).length,1);
 console.log('PASS pending/uncertain source locked against review, queue mutations and stale commit; one split POST');
 const heldStorage=store.get(key());await act(async()=>mounted.unmount());mounted=null;store.set(key(),heldStorage);await act(async()=>{mounted=create(tree());await pause(25);});await click('Unggah B/L dan dokumen');await click('Lanjutkan draf');
 assert(rows()[0].splitLocked,'Durable source lock survives exact parent remount');assert(action('review',rows()[0]).disabled(rows()[0]));assert(action('remove',rows()[0]).disabled(rows()[0]));assert(button('Simpan').props.disabled);
 const selectedRanges=[{start:2,end:3},{start:5,end:6}],recovered=children('uncertain-source',selectedRanges);recovered.forEach(d=>sessions.set(d.id,d));sessions.get('uncertain-source').split={pageCount:6,key:JSON.stringify(selectedRanges),children:recovered.map(d=>({id:d.id}))};
 await openSplit('uncertain-source');assert(button('Konfirmasi pemisahan').props.disabled);await click('Periksa hasil pemisahan');assert.deepEqual(rows().map(r=>r.id),recovered.map(d=>d.id));assert.equal(posts.filter(p=>p.url.endsWith('/split')).length,1,'Remount recovery must only GET');
 console.log('PASS uncertain parent remount retains source lock and recovers exact children GET-only');
 await mount(['late-source']);await openSplit('late-source');await ranges();let settle;splitResponse=(id,body)=>new Promise(resolve=>{settle=()=>resolve({data:{sourceSessionId:id,sourcePageCount:6,documents:children(id,body.ranges)}});});await click('Konfirmasi pemisahan');
 props={journey:{id:'successor',bills:[]},blOnly:true};await act(async()=>{mounted.update(tree());await pause(25);});await act(async()=>settle());
 assert(!mounted.root.findAll(n=>n.props['data-document-batch']===true).length,'Old async result cannot reopen successor scope');assert(!posts.some(p=>p.url==='/bl-imports/batch/commit'));
 console.log('PASS deferred split response after journey scope switch never reaches successor queue');
}finally{if(mounted)await act(async()=>mounted.unmount());ReactDOM.createPortal=portal;await server.close();assert.equal(await fingerprint(),before,'Concurrent source edit invalidates verification');}

if(process.argv.includes('--browser')){
 process.env.TMPDIR=scratch;process.env.TEMP=scratch;process.env.TMP=scratch;
 const {checkPage}=await import('./browser-check.mjs');
 const pdfObjects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R 8 0 R] /Count 6 >>'];
 for(let i=0;i<6;i++)pdfObjects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 594] /Resources << /Font << /F1 9 0 R >> >> /Contents '+(10+i)+' 0 R >>');
 pdfObjects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
 for(let i=0;i<6;i++){const content='BT /F1 18 Tf 30 540 Td (SYNTHETIC B/L PAGE '+(i+1)+') Tj ET';pdfObjects.push('<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');}
 let pdf='%PDF-1.4\n',offsets=[0];pdfObjects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+object+'\nendobj\n';});const xref=Buffer.byteLength(pdf);pdf+='xref\n0 '+(pdfObjects.length+1)+'\n0000000000 65535 f \n'+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(pdfObjects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';
 const browserApi=`const source=${JSON.stringify(source('browser-source'))};window.__splitPosts=[];export default {get:async url=>{if(url.endsWith('/file'))return {data:new Blob([${JSON.stringify(pdf)}],{type:'application/pdf'})};if(url.endsWith('/browser-source'))return {data:source};throw Error('Unexpected GET '+url);},post:async(url,body)=>{window.__splitPosts.push({url,body});if(url.endsWith('/split')){const documents=body.ranges.map((r,i)=>({id:'browser-child-'+i,originalName:'browser-source-'+r.start+'-'+r.end+'.pdf',mimeType:'application/pdf',pageCount:r.end-r.start+1,documentType:'UNKNOWN',parser:'MANUAL_ONLY',fields:{containers:[]},splitSource:{sessionId:source.id,startPage:r.start,endPage:r.end,pageCount:6}}));return {data:{sourceSessionId:source.id,sourcePageCount:6,documents}};}if(url.endsWith('/targets'))return {data:body.numbers.map(number=>({number,bills:[]}))};throw Error('Forbidden POST '+url);},delete:async()=>{throw Error('Forbidden delete');}};`;
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';import {AuthProvider} from '/src/context/AuthContext.jsx';import Batch from '/src/pages/BL/DocumentBatch.jsx';import '/src/index.css';import '/src/styles/workspace.css';
 localStorage.setItem('scmu_user',JSON.stringify({id:'split-browser',role:'ADMIN'}));sessionStorage.setItem('scmu_document_batch_split-browser_journey_parent_bl',JSON.stringify(['browser-source']));
 createRoot(document.getElementById('root')).render(<LanguageProvider initialLanguage="id"><AuthProvider><MemoryRouter><main className="app-workspace p-4"><Batch journey={{id:'parent',bills:[]}} blOnly/></main></MemoryRouter></AuthProvider></LanguageProvider>);
 const pause=ms=>new Promise(r=>setTimeout(r,ms)),checks=[],check=(v,m)=>{if(!v)throw Error(m);checks.push(m);},visible=n=>n&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0;
 const button=label=>[...document.querySelectorAll('button')].filter(visible).filter(n=>n.textContent.trim()===label).at(-1);
 const wait=async fn=>{for(let i=0;i<240;i++){if(fn())return;await pause(30);}throw Error('Timed out waiting for split UI');};
 const click=async label=>{await wait(()=>button(label)&&!button(label).disabled);button(label).click();await pause(100);};
 const input=(label,value)=>{const n=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,value);n.dispatchEvent(new Event('input',{bubbles:true}));};
 (async()=>{try{await click('Unggah B/L dan dokumen');await click('Lanjutkan draf');await click('Pisahkan PDF per B/L');await click('Pisahkan PDF per B/L');await wait(()=>document.querySelector('[aria-label="Halaman awal 1"]'));
 check(window.__splitPosts.length===0,'opening split sends no POST');check(button('Konfirmasi pemisahan').disabled,'empty ranges cannot submit');
 for(const [label,value] of [['Halaman awal 1','2'],['Halaman akhir 1','3'],['Halaman awal 2','5'],['Halaman akhir 2','6']]){input(label,value);await pause(50);}
 const consent=[...document.querySelectorAll('input[type=checkbox]')].find(n=>n.getAttribute('aria-label')?.startsWith('Saya memilih rentang'));check(consent&&!consent.disabled,'explicit range consent available');consent.click();await pause(100);check(!button('Konfirmasi pemisahan').disabled,'consent enables explicit split');
 const dialog=[...document.querySelectorAll('[role=dialog]')].at(-1);check(dialog.scrollWidth<=dialog.clientWidth+1,'split dialog has no horizontal overflow');check(document.documentElement.scrollWidth<=innerWidth+1,'page has no horizontal overflow');
 for(const label of ['Halaman awal 1','Halaman akhir 1','Halaman awal 2','Halaman akhir 2']){const b=document.querySelector('[aria-label="'+label+'"]').getBoundingClientRect();check(b.width>=100&&b.left>=0&&b.right<=innerWidth,'range field readable '+label);}
 check(!!dialog.querySelector('[data-document-preview]'),'real original preview mounted');
 if(new URLSearchParams(location.search).has('capture')){if(innerWidth<768){consent.scrollIntoView({block:'center'});await pause(400);check(consent.getBoundingClientRect().bottom<button('Konfirmasi pemisahan').getBoundingClientRect().top,'mobile consent can scroll completely above footer');}await pause(900);document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,width:innerWidth,checks}));return;}
 await click('Konfirmasi pemisahan');await wait(()=>[...document.querySelectorAll('tr[data-row-number]')].length===2);check(window.__splitPosts.filter(p=>p.url.endsWith('/split')).length===1,'one explicit split POST');check(!window.__splitPosts.some(p=>p.url.endsWith('/commit')),'split never commits original');
 check([...document.querySelectorAll('tr[data-row-number]')].every(n=>n.textContent.includes('Perlu diperiksa')),'both children require independent review');await click('Periksa');await wait(()=>document.querySelector('[aria-label="Nomor B/L"]'));check(document.querySelector('[aria-label="Nomor B/L"]').value==='','child bill identity stays blank');check(!!document.querySelector('[data-bl-type-warning]'),'child requires explicit B/L classification');
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,width:innerWidth,checks}));
 }catch(e){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:e.stack,checks}));}})();`;
 const blocked=[],entryId=path.join(root,'__bl-split-integration.jsx').replaceAll('\\','/');
 const browser=await createServer({configFile:false,envFile:false,root,cacheDir:path.join(scratch,'browser-vite'),esbuild:{jsx:'automatic'},plugins:[{name:'isolated-split-browser',enforce:'pre',resolveId(id){if(id==='/__bl-split-integration.jsx')return entryId;if(/(?:^|\/)api\/client(?:\.js)?$/.test(id))return mock;},load(id){if(id===mock)return browserApi;if(id===entryId)return entry;},configureServer(s){s.middlewares.use(async(req,res,next)=>{if(/^\/(?:api|uploads)(?:\/|$)/.test(req.url)||req.url.includes('/src/api/client')){blocked.push(req.url);res.statusCode=403;res.end('Blocked');return;}if(!req.url.startsWith('/__bl-split-integration.html'))return next();res.setHeader('Content-Type','text/html');res.end(await s.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__bl-split-integration.jsx"></script></body></html>'));});}}],optimizeDeps:{noDiscovery:true,include:['react','react-dom/client','react-dom','react-router-dom','react/jsx-runtime','react/jsx-dev-runtime']},server:{host:'127.0.0.1',hmr:false,proxy:{}}});
 const results=[];
 try{await new Promise((resolve,reject)=>{browser.httpServer.once('error',reject);browser.httpServer.listen(0,'127.0.0.1',resolve);});
 for(const width of [1440,390])for(const capture of [true,false]){const screenshot=path.join(scratch,'split-'+width+(capture?'-editor':'-review')+'.png');const result=await checkPage({chrome:'C:/Program Files/Google/Chrome/Application/chrome.exe',output:scratch,width,height:1000,url:'http://127.0.0.1:'+browser.httpServer.address().port+'/__bl-split-integration.html'+(capture?'?capture=1':''),screenshot,setupScript:"window.addEventListener('error',e=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:e.message+' '+e.filename+':'+e.lineno}));});window.addEventListener('unhandledrejection',e=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:String(e.reason?.stack||e.reason)}));});"});results.push({...result,screenshot});assert(result.ok,result.error);console.log('PASS Chrome split '+width+' '+(capture?'editor':'child review')+'; screenshot '+screenshot);}
 assert.equal(blocked.length,0);assert.equal(await fingerprint(),before,'Concurrent sources invalidate browser results');await writeFile(path.join(scratch,'results.json'),JSON.stringify({results,blocked},null,2));
 }finally{await browser.close();}
}
