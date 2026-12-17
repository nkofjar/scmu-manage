import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {mkdtemp,rm,readFile,access} from 'node:fs/promises';
import path from 'node:path';
import {homedir} from 'node:os';
import {createHash} from 'node:crypto';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer');
const {createServer}=await import(pathToFileURL(path.join(path.dirname(require.resolve('vite/package.json')),'dist/node/index.js')).href);
const source=new URL('../frontend/src/pages/Shipments/PartnerPackingUpload.jsx',import.meta.url);
await access(source).catch(()=>assert.fail('PartnerPackingUpload must implement immediate mounted upload'));
const scratch=await mkdtemp(path.join(homedir(),'AppData/Local/hermes/cache/scratch/partner-upload-'));
const fingerprint=async url=>createHash('sha256').update(await readFile(url)).digest('hex');
const sourceHashes=async()=>({component:await fingerprint(source),test:await fingerprint(new URL(import.meta.url))}),before=await sourceHashes();
process.chdir(fileURLToPath(new URL('../frontend',import.meta.url)));
globalThis.document={documentElement:{}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,addEventListener(){},removeEventListener(){}};
let calls=[],get,post,remove,props,mounted,Component,LanguageProvider,passed=0;
globalThis.__partnerUploadAPI={get:(...a)=>{calls.push(['GET',...a]);return get(...a);},post:(...a)=>{calls.push(['POST',...a]);return post(...a);},delete:(...a)=>{calls.push(['DELETE',...a]);return remove(...a);}};
const server=await createServer({configFile:false,envFile:false,root:process.cwd(),cacheDir:path.join(scratch,'vite'),esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false},appType:'custom',plugins:[{name:'synthetic-partner-upload',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.js)?$/.test(id))return '\0partner-api';if(id.endsWith('/BL/VoyagePacking'))return '\0partner-voyage';if(id.endsWith('/DocumentPreview'))return '\0partner-preview';if(id.endsWith('/components/jpt/Workspace'))return '\0partner-workspace';},load(id){if(id==='\0partner-api')return 'export default globalThis.__partnerUploadAPI';if(id==='\0partner-voyage')return 'import React from "react";export default function Voyage(props){return React.createElement("synthetic-voyage",props)}';if(id==='\0partner-preview')return 'export default function Preview(){return null}';if(id==='\0partner-workspace')return 'import React from "react";export function DetailModal({children,onClose,actions}){return React.createElement("div",{role:"dialog"},children,actions,React.createElement("button",{onClick:onClose},"Tutup"))}';}}]});
const bill=(id='a',journeyId='j')=>({id,journeyId,version:7,files:[],registerData:{}});
const result={fileId:'f',version:8,document:{status:'READY',issues:[],containers:['C']}};
const saved=()=>({...bill(),version:8,files:[{id:'f',billId:'a',category:'PACKING_LIST',originalName:'partner.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}],registerData:{partnerPackingDocument:{...result.document,sourceFileId:result.fileId,sourceHash:'synthetic-sha256'}}});
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
const button=label=>mounted.root.findAllByType('button').find(n=>text(n).trim()===label);
const run=fn=>act(async()=>{await fn();});
let language='id';
const tree=()=>React.createElement(LanguageProvider,{key:language,initialLanguage:language},React.createElement(React.StrictMode,null,React.createElement(Component,props)));
const mount=async(p={})=>{if(mounted)await run(()=>mounted.unmount());props={bill:bill(),onChanged:async()=>{},...p};calls=[];post=async()=>({data:result});get=async()=>({data:saved()});await run(()=>{mounted=create(tree());});};
const update=async p=>{props={...props,...p};await run(()=>mounted.update(tree()));};
const event=()=>({target:{files:[new File(['synthetic'],'partner.xlsx')],value:'selected'}});
const change=()=>mounted.root.findByProps({type:'file'}).props.onChange;
const pass=label=>{passed++;console.log('PASS '+label);};
try{
 ({LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'));
 ({default:Component}=await server.ssrLoadModule('/src/pages/Shipments/PartnerPackingUpload.jsx'));
 let changed=0;await mount({onChanged:async()=>{changed++;}});
 assert(button('Upload PL mitra'),'single primary upload action');assert(text(mounted.toJSON()).includes('Belum diunggah'));
 await run(()=>change()(event()));
 assert.deepEqual(calls.map(c=>c.slice(0,2)),[['POST','/bl-register/a/packing-import/automatic'],['GET','/bl-register/a']]);
 assert(calls[0][2] instanceof FormData);assert.deepEqual([...calls[0][2].keys()],['file','version']);assert.equal(calls[0][2].get('version'),'7');assert.equal(calls[0][2].get('file').name,'partner.xlsx');assert.equal(changed,1);assert(text(mounted.toJSON()).includes('Siap dibuat PL'));
 pass('mounted immediate multipart upload, scoped authoritative GET, awaited parent and persisted status');
 await mount();get=async()=>{throw Error('Synthetic GET failed');};
 const retained=change();await run(()=>retained(event()));
 assert(button('Muat ulang data'),'Committed read failure exposes GET-only recovery');assert(button('Upload PL mitra').props.disabled);assert(text(mounted.toJSON()).includes('Siap dibuat PL'),'Retain committed result');
 await run(()=>retained(event()));assert.equal(calls.filter(c=>c[0]==='POST').length,1);
 get=async()=>({data:saved()});const start=calls.length;await run(()=>button('Muat ulang data').props.onClick());assert.deepEqual(calls.slice(start).map(c=>c[0]),['GET']);assert(!button('Muat ulang data'));assert(!button('Upload PL mitra').props.disabled);
 await mount({onChanged:async()=>{throw Error('Synthetic parent failed');}});await run(()=>change()(event()));assert(button('Muat ulang data'));await update({onChanged:async()=>{}});await run(()=>button('Muat ulang data').props.onClick());assert.equal(calls.filter(c=>c[0]==='POST').length,1);
 pass('committed own GET and parent refresh failures retain result, lock writes and recover GET-only');
 const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
 for(const flags of [{readonly:true},{bill:{...bill(),archived:true}},{bill:{...bill(),registerData:{trash:{deletedAt:'synthetic'}}}},{bill:{...bill(),jobStatus:'CLOSED'}}]){
  await mount();const old=change();await update(flags);const count=calls.length;await run(()=>old(event()));assert.equal(calls.length,count,'Retained mutation must obey latest readonly/lifecycle');
 }
 await mount();const oldScope=change();await update({bill:bill('b')});await run(()=>oldScope(event()));assert.equal(calls.length,0,'Old scope callback cannot upload new or old B/L');
 await mount();let notified=0;await update({onChanged:async()=>notified++});const pending=deferred();post=()=>pending.promise;const handler=change();let first;
 await act(async()=>{first=handler(event());await handler(event());});assert.equal(calls.length,1,'Immediate duplicate lock');await update({bill:bill('b')});await run(async()=>{pending.resolve({data:result});await first;});assert.equal(calls.length,1,'Late result cannot GET old scope');assert.equal(notified,0);
 await mount();const dead=change();await run(()=>mounted.unmount());mounted=null;await run(()=>dead(event()));assert.equal(calls.length,0);
 for(const bad of [{...saved(),id:'foreign'},{...saved(),journeyId:'other'},{...saved(),files:[]},{...saved(),files:[{id:'f',category:'PACKING_LIST',scope:{billIds:['foreign']}}]}]){await mount();get=async()=>({data:bad});await run(()=>change()(event()));assert(button('Muat ulang data'),'Wrong scoped authoritative read must stay locked');}
 pass('latest readonly/lifecycle, retained scope/unmount, duplicates, late responses and read ownership');
 await mount({bill:{...bill(),files:saved().files,registerData:{partnerPackingAuto:{status:'NEEDS_ATTENTION',issues:['OLD_MATCH_ERROR']}}}});assert(text(mounted.toJSON()).includes('Baca ulang PL'),'Legacy original needs explicit reread');assert(!text(mounted.toJSON()).includes('OLD_MATCH_ERROR'),'Old matching errors never leak');
 assert(!button('Baca ulang PL'),'No row reread action');await run(()=>button('partner.xlsx').props.onClick());assert.equal(calls.length,0,'Filename opening does not parse');assert(mounted.root.findByProps({role:'dialog'}));await run(()=>button('Baca ulang PL').props.onClick());assert.deepEqual(calls[0].slice(0,3),['POST','/bl-register/a/packing-import/f/automatic',{version:7}]);
 await mount({readonly:true,bill:saved()});assert(!button('Upload PL mitra'));await run(()=>button('partner.xlsx').props.onClick());assert(!button('Baca ulang PL'));assert.equal(calls.length,0);
 await mount();await run(()=>change()({target:{files:[new File([new Uint8Array(5*1024*1024+1)],'large.pdf')],value:'x'}}));assert.equal(calls.length,0,'5 MB limit before POST');assert(text(mounted.toJSON()).includes('5 MB'));
 await mount({bill:{...saved(),registerData:{partnerPackingDocument:{sourceFileId:'f',sourceHash:'synthetic-sha256',status:'PARTIAL',issues:['Container asing'],containers:[]}}}});assert(text(mounted.toJSON()).includes('Ada bagian belum terbaca'));assert(text(mounted.toJSON()).includes('Container asing'));
 pass('legacy status, explicit preview-only reread, readable archives, maximum size and attention');
 // Tracer: readable archives must remain locked after local readback/recovery.
 await mount();get=async()=>({data:{...saved(),archivedAt:'synthetic'}});await run(()=>change()(event()));
 assert(!button('Upload PL mitra'),'Authoritative archive suppresses upload, not only stale parent props');
 await run(()=>button('partner.xlsx').props.onClick());assert(!button('Baca ulang PL'),'Authoritative archive suppresses preview reread');
 pass('authoritative readback lifecycle remains read-only');
 // Readback must use the real flat persisted source identity and a coherent version.
 for(const bad of [
  {...saved(),version:7}, {...saved(),version:undefined},
  {...saved(),registerData:{partnerPackingDocument:{...saved().registerData.partnerPackingDocument,sourceFileId:'other'}}},
  {...saved(),registerData:{partnerPackingDocument:result}},
  {...saved(),files:[{...saved().files[0],billId:'foreign'}]},
  {...saved(),files:[{...saved().files[0],seaBillId:'foreign'}]},
 ]){let notified=0;await mount({onChanged:async()=>notified++});get=async()=>({data:bad});await run(()=>change()(event()));assert(button('Muat ulang data'));assert.equal(notified,0);}
 await mount({bill:{...saved(),files:[]}});assert(text(mounted.toJSON()).includes('Ada bagian belum terbaca'));assert(!text(mounted.toJSON()).includes('Siap dibuat PL'),'Missing source cannot look ready');
 await mount();await run(()=>change()(event()));await update({bill:{...saved(),version:12}});await run(()=>change()(event()));assert.equal(calls.filter(c=>c[0]==='POST')[1][2].get('version'),'12','Newest parent version wins over earlier local readback');
 pass('flat persisted source identity, missing originals, version validation and latest-version upload');
 // Parent refresh is awaited; a permission transition cannot reopen a stale lock.
 const waiting=deferred();let entered=0;await mount({onChanged:async()=>{entered++;await waiting.promise;}});let writing;
 await act(async()=>{writing=change()(event());await Promise.resolve();await Promise.resolve();});
 assert.equal(entered,1);assert(button('Upload PL mitra').props.disabled);const retainedWhilePending=change();await update({readonly:true});
 await run(async()=>{waiting.resolve();await writing;});await update({readonly:false});assert(button('Muat ulang data'),'Refresh invalidated by live readonly remains stale');
 await run(()=>retainedWhilePending(event()));assert.equal(calls.filter(c=>c[0]==='POST').length,1);
 await update({onChanged:async()=>{}});await run(()=>button('Muat ulang data').props.onClick());assert(!button('Muat ulang data'));
 pass('awaited parent callback and live readonly transition cannot unlock stale committed writes');
 // Old failures and retained preview callbacks are scoped just like successes.
 await mount();const rejection=deferred();post=()=>rejection.promise;let pendingFailure;await act(async()=>{pendingFailure=change()(event());});await update({bill:bill('b')});
 await run(async()=>{rejection.resolve(Promise.reject(Error('Old scope error')));await pendingFailure;});assert(!text(mounted.toJSON()).includes('Old scope error'));assert(!button('Upload PL mitra').props.disabled);
 await mount({bill:{...bill(),files:saved().files}});await run(()=>button('partner.xlsx').props.onClick());const retainedReread=button('Baca ulang PL').props.onClick;await run(()=>button('Tutup').props.onClick());await run(()=>retainedReread());assert.equal(calls.length,0,'Dismissed preview cannot reread');
 await run(()=>button('partner.xlsx').props.onClick());const beforeReadonly=button('Baca ulang PL').props.onClick;await update({readonly:true});await run(()=>beforeReadonly());assert.equal(calls.length,0,'Retained preview obeys readonly');
 pass('late returned errors and dismissed/read-only retained preview handlers are harmless');
 for(const lang of ['id','en']){
  language=lang;const uploadLabel=lang==='en'?'Upload partner PL':'Upload PL mitra',matchLabel=lang==='en'?'Reread PL':'Baca ulang PL';
  await mount({bill:{...bill(),files:saved().files}});assert(button(uploadLabel));assert(!button(matchLabel));await run(()=>button('partner.xlsx').props.onClick());
  assert(text(mounted.toJSON()).includes(lang==='en'?'Uploaded PL':'PL yang diunggah'));assert(text(mounted.toJSON()).includes('PDF'));
  assert(button(matchLabel));await run(()=>button(matchLabel).props.onClick());assert.equal(calls[0][2].version,7);
  for(const filename of ['scan.pdf','scan.png']){
   await mount();const attention={fileId:'f',version:8,document:{status:'PARTIAL',issues:['Unsupported source'],containers:[]}};
   post=async()=>({data:attention});get=async()=>({data:{...saved(),files:[{...saved().files[0],originalName:filename}],registerData:{partnerPackingDocument:{...attention.document,sourceFileId:'f',sourceHash:'synthetic'}}}});
   await run(()=>change()({target:{files:[new File(['synthetic'],filename)],value:'selected'}}));assert(button(filename));assert(text(mounted.toJSON()).includes(lang==='en'?'Some parts unreadable':'Ada bagian belum terbaca'));assert(text(mounted.toJSON()).includes('Unsupported source'));
  }
  await mount();await run(()=>change()({target:{files:[new File([new Uint8Array(5*1024*1024)],'exact.pdf')],value:'x'}}));assert.equal(calls.filter(c=>c[0]==='POST').length,1,'Exactly 5 MB is accepted');
  await mount({readonly:true,bill:saved()});assert(!button(uploadLabel));await run(()=>button('partner.xlsx').props.onClick());assert(!button(matchLabel));assert.equal(calls.length,0);
 }
 language='id';pass('both languages, preview-only reread, retained PDF/image attention and exact size boundary');
 await mount();assert(button('Lihat Packing List'),'No-file B/L has Packing List action');
 const noFileOpen=button('Lihat Packing List').props.onClick;await run(()=>noFileOpen());
 const packing=mounted.root.findByType('synthetic-voyage');const retainedPackingSaved=packing.props.onSaved;let packingNotified=0;await update({onChanged:async()=>packingNotified++});assert.deepEqual(packing.props.initialIds,['a']);assert.equal(packing.props.outputScope,'BILL');assert.equal(packing.props.expectedJourneyId,'j');assert.equal(packing.props.lockSelection,true);assert.equal(calls.length,0,'Opening manual Packing List is read-only');
 await run(()=>retainedPackingSaved());assert.equal(packingNotified,1,'Packing callback uses latest parent');await update({bill:bill('b','other')});await run(()=>retainedPackingSaved());assert.equal(packingNotified,1,'Old packing callback cannot refresh another scope');await run(()=>noFileOpen());assert.equal(mounted.root.findAllByType('synthetic-voyage').length,0,'Old row cannot open previous Packing List');
 await mount({bill:{...bill(),files:saved().files}});assert(!button('Lihat Packing List'),'Unparsed uploaded PL must not fall back to B/L/manual');
 await mount({bill:{...saved(),registerData:{partnerPackingDocument:{...saved().registerData.partnerPackingDocument,status:'PARTIAL'}}}});assert(!button('Lihat Packing List'),'Partial upload has no manual shortcut');
 await mount({bill:{...saved(),files:[]}});assert(!button('Lihat Packing List'),'Dangling partner evidence cannot silently use manual fallback');
 for(const registerData of [{partnerPackingDocument:null},{partnerPackingAuto:null}]){await mount({bill:{...bill(),registerData}});assert(!button('Lihat Packing List'),'Malformed persisted source marker cannot silently fall back');}
 await mount({readonly:true});assert(!button('Lihat Packing List'));await mount({bill:{...bill(),archivedAt:'synthetic'}});assert(!button('Lihat Packing List'));
 const linked={id:'linked',category:'PACKING_LIST',source:'LINKED_PACKING',readOnly:true,originalName:'linked.pdf',scope:{billIds:['a']}};
 await mount({bill:{...bill(),allocations:[{packingList:{document:{filename:'linked.pdf'}}}]}});
 get=async()=>({data:{version:7,data:[linked]}});await update({visible:false});await update({visible:true});
 await run(()=>button('linked.pdf').props.onClick());
 assert(!button('Baca ulang PL')&&!button('Hapus'),'Linked original is read-only');
 const linkedOutput=button('Lihat Packing List');assert(linkedOutput,'Linked original still opens the scoped legacy PL view');
 await run(()=>linkedOutput.props.onClick());const linkedPacking=mounted.root.findByType('synthetic-voyage');
 assert.deepEqual(linkedPacking.props.initialIds,['a']);assert.equal(linkedPacking.props.outputScope,'BILL');assert.equal(linkedPacking.props.expectedJourneyId,'j');assert.equal(linkedPacking.props.lockSelection,true);
 assert(calls.every(c=>c[0]==='GET'),'Opening linked original and view never uploads, rereads or deletes');
 pass('attachment-free B/L opens exact locked BILL scope while uploaded or dangling sources never fall back');
 const sibling={id:'sibling',billId:'a',category:'PACKING_LIST',originalName:'other.xlsx'},invoice={id:'invoice',category:'INVOICE',originalName:'invoice.pdf'};
 const withFiles=()=>({...saved(),billNumber:'BL-A',files:[...saved().files,sibling,invoice]});
 const removed=()=>({...bill(),version:9,files:[sibling,invoice],registerData:{}});
 await mount({bill:withFiles()});
 let deletes=mounted.root.findAllByType('button').filter(n=>text(n)==='Hapus');assert.equal(deletes.length,2,'One Hapus beside each PL only');
 await run(()=>deletes[0].props.onClick());assert.equal(calls.length,0,'Confirmation opens without writing');assert(text(mounted.toJSON()).includes('BL-A'));assert(text(mounted.toJSON()).includes('partner.xlsx'));assert(button('Konfirmasi hapus lampiran').props.disabled,'Reason required');
 const cancelled=mounted.root.findByType('form').props.onSubmit;await run(()=>button('Batal').props.onClick());await run(()=>cancelled({preventDefault(){}}));assert.equal(calls.length,0,'Cancel invalidates retained submit');
 await run(()=>mounted.root.findAllByType('button').find(n=>text(n)==='Hapus').props.onClick());
 await run(()=>mounted.root.findByType('textarea').props.onChange({target:{value:'  Salah lampiran  '}}));
 remove=async()=>({data:{data:removed().files,version:9,sharedFileRetained:true}});get=async()=>({data:removed()});
 await run(()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 assert.deepEqual(calls.map(c=>c.slice(0,2)),[['DELETE','/bl-register/a/files/f'],['GET','/bl-register/a']]);assert.deepEqual(calls[0][2],{data:{version:8,reason:'Salah lampiran'}});
 assert(!mounted.root.findAllByType('form').length,'Committed confirmation closes');assert(!button('partner.xlsx'));assert(button('other.xlsx'));assert(!button('invoice.pdf'));assert(!button('Upload PL mitra').props.disabled);
 pass('selected PL delete confirmation reason, cancel no-write, exact optimistic DELETE and sibling preservation');
 const openDelete=async()=>{await run(()=>mounted.root.findAllByType('button').find(n=>text(n)==='Hapus').props.onClick());await run(()=>mounted.root.findByType('textarea').props.onChange({target:{value:'reason'}}));return mounted.root.findByType('form').props.onSubmit;};
 await mount({bill:withFiles()});const staleFilename=button('partner.xlsx').props.onClick;const submitDelete=await openDelete();const pendingDelete=deferred();remove=()=>pendingDelete.promise;get=async()=>{throw Error('Refresh unavailable');};let deletingPromise;
 await act(async()=>{deletingPromise=submitDelete({preventDefault(){}});await submitDelete({preventDefault(){}});});assert.equal(calls.length,1,'Immediate DELETE double lock');
 await run(async()=>{pendingDelete.resolve({data:{version:9,data:removed().files}});await deletingPromise;});assert(!mounted.root.findAllByType('form').length);assert(button('Muat ulang data'));assert(button('Upload PL mitra').props.disabled);assert(!button('partner.xlsx'),'Committed deletion cannot present old filename');assert(!text(mounted.toJSON()).includes('Siap dibuat PL'),'Removed active source cannot retain ready status while refresh failed');
 await run(()=>staleFilename());assert.equal(mounted.root.findAllByProps({role:'dialog'}).length,0,'Retained removed filename cannot reopen deleted original during stale recovery');
 const afterCommit=calls.length;await run(()=>submitDelete({preventDefault(){}}));await run(()=>change()(event()));assert.equal(calls.length,afterCommit,'Committed delete cannot be repeated by stale handlers or upload');
 get=async()=>({data:removed()});await run(()=>button('Muat ulang data').props.onClick());assert.deepEqual(calls.slice(afterCommit).map(c=>c[0]),['GET']);assert(!button('Muat ulang data'));
 await mount({bill:withFiles(),onChanged:async()=>{throw Error('Parent unavailable');}});const parentFail=await openDelete();remove=async()=>({data:{version:9,data:removed().files}});get=async()=>({data:removed()});await run(()=>parentFail({preventDefault(){}}));assert(button('Muat ulang data'));await update({onChanged:async()=>{}});await run(()=>button('Muat ulang data').props.onClick());assert.equal(calls.filter(c=>c[0]==='DELETE').length,1);
 await mount({bill:saved()});const lastDelete=await openDelete();remove=async()=>({data:{version:9,data:[]}});get=async()=>({data:{...bill(),version:9}});await run(()=>lastDelete({preventDefault(){}}));assert(button('Lihat Packing List'),'Removing the last PL enables explicit B/L/manual Packing List');await run(()=>button('Lihat Packing List').props.onClick());assert.equal(mounted.root.findByType('synthetic-voyage').props.outputScope,'BILL');await run(()=>mounted.root.findByType('synthetic-voyage').props.onClose());
 post=async()=>({data:{...result,version:10}});get=async()=>({data:{...saved(),version:10}});await run(()=>change()(event()));assert.equal(calls.filter(c=>c[0]==='POST')[0][2].get('version'),'9','Upload after deletion uses authoritative fresh version');assert(button('partner.xlsx'));assert(!button('Muat ulang data'),'New upload must switch recovery back to source-presence validation');
 pass('DELETE immediate double lock, committed GET/parent failures close confirmation and recover GET-only');
 for(const bad of [{...removed(),id:'foreign'},{...removed(),journeyId:'foreign'},{...removed(),version:8},{...removed(),files:withFiles().files},{...removed(),registerData:saved().registerData},{...removed(),registerData:{partnerPackingAuto:{sourceFileId:'f'}}}]){
  await mount({bill:withFiles()});const submit=await openDelete();remove=async()=>({data:{version:9,data:removed().files}});get=async()=>({data:bad});await run(()=>submit({preventDefault(){}}));assert(button('Muat ulang data'),'Delete readback must verify scope/version/absence of removed source');
 }
 for(const updateProps of [{readonly:true},{bill:{...withFiles(),archivedAt:'synthetic'}},{bill:{...withFiles(),jobStatus:'CLOSED'}},{bill:{...withFiles(),registerData:{trash:{deletedAt:'synthetic'}}}},{bill:bill('b')},{bill:{...withFiles(),version:10}}]){
  await mount({bill:withFiles()});const submit=await openDelete();await update(updateProps);await run(()=>submit({preventDefault(){}}));assert.equal(calls.length,0,'Retained delete observes live scope, lifecycle and consent version');
 }
 await mount({bill:withFiles()});const deadDelete=await openDelete();await run(()=>mounted.unmount());mounted=null;await run(()=>deadDelete({preventDefault(){}}));assert.equal(calls.length,0);
 await mount({bill:withFiles()});const lateSubmit=await openDelete();const late=deferred();remove=()=>late.promise;let lateWrite;await act(async()=>{lateWrite=lateSubmit({preventDefault(){}});});await update({bill:bill('b')});await run(async()=>{late.resolve({data:{version:9,data:removed().files}});await lateWrite;});assert.deepEqual(calls.map(c=>c[0]),['DELETE']);assert(!button('Muat ulang data'));
 pass('DELETE authoritative absence/scope/version, lifecycle, retained handlers, unmount and late response isolation');
 await mount({bill:withFiles()});const rejected=await openDelete();remove=async()=>{throw Object.assign(Error('Referenced output'),{response:{status:409,data:{message:'Referenced output'}}});};await run(()=>rejected({preventDefault(){}}));assert(text(mounted.toJSON()).includes('Referenced output'));assert(mounted.root.findAllByType('form').length);assert(!button('Konfirmasi hapus lampiran').props.disabled);assert(!button('Muat ulang data'));
 for(const lang of ['id','en']){language=lang;await mount({bill:saved()});const label=lang==='en'?'Delete':'Hapus';assert(button(label));await run(()=>button(label).props.onClick());assert(mounted.root.findByType('textarea').props['aria-label']=== (lang==='en'?'Deletion reason':'Alasan penghapusan'));assert(button(lang==='en'?'Cancel':'Batal'));assert(button(lang==='en'?'Confirm attachment deletion':'Konfirmasi hapus lampiran'));assert.equal(calls.length,0);await mount({readonly:true,bill:saved()});assert(!button(label));}
 language='id';pass('rejected deletion stays retryable and both languages preserve confirmation/read-only semantics');
 // A route may commit remove() and then reject while producing its response.
 await mount({bill:withFiles()});const uncertainSubmit=await openDelete();
 remove=async()=>{throw Object.assign(Error('Post-commit read failed'),{response:{status:500,data:{message:'Post-commit read failed'}}});};
 await run(()=>uncertainSubmit({preventDefault(){}}));
 await run(()=>uncertainSubmit({preventDefault(){}}));
 assert.equal(calls.filter(c=>c[0]==='DELETE').length,1,'Rejected committed DELETE must never be repeated by its retained handler');
 assert(button('Muat ulang data'),'Uncertain DELETE exposes scoped GET-only recovery');
 assert(button('Upload PL mitra').props.disabled,'Uncertain DELETE locks other mutations');
 assert(!text(mounted.toJSON()).includes('Hasil tersimpan.'),'Rejected response is not evidence of a saved result');
 assert(!text(mounted.toJSON()).includes('Siap dibuat PL'),'Uncertain active source must not advertise readiness');
 get=async()=>({data:removed()});const uncertainRecoveryStart=calls.length;
 await run(()=>button('Muat ulang data').props.onClick());
 assert.deepEqual(calls.slice(uncertainRecoveryStart).map(c=>c[0]),['GET']);
 assert(!mounted.root.findAllByType('form').length,'Authoritative absence closes removal');
 assert(!button('partner.xlsx'));assert(button('other.xlsx'));assert(!button('Muat ulang data'));assert(!button('Upload PL mitra').props.disabled);
 await run(()=>uncertainSubmit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1);
 pass('rejected post-commit DELETE locks replay and reconciles exact absence through GET only');
 await mount({bill:withFiles()});const networkSubmit=await openDelete();remove=async()=>{throw Error('Network disconnected');};
 await run(()=>networkSubmit({preventDefault(){}}));assert(button('Muat ulang data'));assert(button('Konfirmasi hapus lampiran').props.disabled);
 get=async()=>{throw Error('Still offline');};await run(()=>button('Muat ulang data').props.onClick());
 await run(()=>networkSubmit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1,'Read failure retains terminal mutation lock');
 get=async()=>({data:{...withFiles(),version:10}});const networkRecoveryStart=calls.length;
 await run(()=>button('Muat ulang data').props.onClick());
 assert.deepEqual(calls.slice(networkRecoveryStart).map(c=>c[0]),['GET'],'Present reconciliation never automatically repeats DELETE');
 assert(!button('Muat ulang data'),'Authoritative present file resolves network uncertainty');
 assert(button('partner.xlsx'));assert(!button('Konfirmasi hapus lampiran').props.disabled,'Fresh owned presence permits deliberate retry');
 await run(()=>networkSubmit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1,'Pre-recovery handler cannot reuse previous consent/version');
 remove=async()=>({data:{version:11,data:removed().files}});get=async()=>({data:{...removed(),version:11}});
 await run(()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 assert.equal(calls.filter(c=>c[0]==='DELETE').length,2);assert.deepEqual(calls.filter(c=>c[0]==='DELETE')[1][2],{data:{version:10,reason:'reason'}});
 pass('network uncertainty retains locks on GET failure and owned presence permits only deliberate fresh-version retry');
 await mount({bill:withFiles()});const conflictSubmit=await openDelete();
 remove=async()=>{throw Object.assign(Error('Sea document changed; reload before saving'),{response:{status:409,data:{message:'Sea document changed; reload before saving'}}});};
 await run(()=>conflictSubmit({preventDefault(){}}));assert(button('Muat ulang data'),'Stale-version 409 needs read-only version recovery');
 await run(()=>conflictSubmit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1);
 get=async()=>({data:{...withFiles(),version:12}});await run(()=>button('Muat ulang data').props.onClick());
 assert(!button('Muat ulang data'));assert(!button('Konfirmasi hapus lampiran').props.disabled);
 await run(()=>conflictSubmit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1);
 pass('stale-version conflict refreshes authoritative ownership and consent version without replay');
 await mount({bill:withFiles(),onChanged:async()=>{throw Error('Parent recovery unavailable');}});const rejectedParent=await openDelete();
 remove=async()=>{throw Error('Network disconnected');};await run(()=>rejectedParent({preventDefault(){}}));get=async()=>({data:removed()});
 await run(()=>button('Muat ulang data').props.onClick());
 assert(!mounted.root.findAllByType('form').length,'Confirmed absence closes confirmation even if parent refresh fails');
 assert(!button('partner.xlsx'),'Confirmed absence hides removed filename despite parent failure');assert(button('Muat ulang data'));assert(button('Upload PL mitra').props.disabled);
 await update({onChanged:async()=>{}});await run(()=>button('Muat ulang data').props.onClick());assert.equal(calls.filter(c=>c[0]==='DELETE').length,1);
 pass('reconciled absence closes removal before parent refresh while preserving GET-only stale recovery');
 for(const bad of [
  {...removed(),id:'foreign'},{...removed(),journeyId:'foreign'},{...removed(),version:8},{...removed(),version:undefined},
  {...removed(),files:undefined},{...removed(),registerData:saved().registerData},{...removed(),registerData:{partnerPackingAuto:{sourceFileId:'f'}}},
  {...withFiles(),files:[{...saved().files[0],billId:'foreign'}]}, {...withFiles(),files:[{...saved().files[0],seaBillId:'foreign'}]},
  {...withFiles(),files:[{...saved().files[0],scope:{billIds:['foreign']}}]}, {...withFiles(),files:[{...saved().files[0],category:'INVOICE'}]},
  {...removed(),registerData:{partnerPackingDocument:null}},{...removed(),registerData:{partnerPackingAuto:null}},
 ]){
  let notified=0;await mount({bill:withFiles(),onChanged:async()=>notified++});const submit=await openDelete();remove=async()=>{throw Error('Uncertain transport');};
  await run(()=>submit({preventDefault(){}}));get=async()=>({data:bad});await run(()=>button('Muat ulang data').props.onClick());
  assert(button('Muat ulang data'),'Uncertain reconciliation rejects wrong ownership, stale version, dangling or malformed source metadata');
  assert.equal(notified,0);await run(()=>submit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1);
 }
 pass('uncertain recovery fails closed on exact owner, journey, file, version and active-source evidence');
 for(const status of [400,403,404,422]){
  await mount({bill:withFiles()});const submit=await openDelete();remove=async()=>{throw Object.assign(Error('Precommit rejection'),{response:{status,data:{message:'Precommit rejection'}}});};
  await run(()=>submit({preventDefault(){}}));assert(!button('Muat ulang data'));assert(!button('Konfirmasi hapus lampiran').props.disabled);
  await run(()=>submit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,2,'Known precommit rejection remains explicitly retryable');
 }
 for(const lang of ['id','en']){
  language=lang;await mount({bill:withFiles()});await run(()=>button(lang==='en'?'Delete':'Hapus').props.onClick());await run(()=>mounted.root.findByType('textarea').props.onChange({target:{value:'reason'}}));
  const submit=mounted.root.findByType('form').props.onSubmit;remove=async()=>{throw Error('Network disconnected');};await run(()=>submit({preventDefault(){}}));
  assert(text(mounted.toJSON()).includes(lang==='en'?'Deletion outcome is unconfirmed.':'Hasil penghapusan belum dapat dipastikan.'));assert(!text(mounted.toJSON()).includes(lang==='en'?'Result saved.':'Hasil tersimpan.'));
  await run(()=>button(lang==='en'?'Cancel':'Batal').props.onClick());await run(()=>submit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1,'Dismissal cannot release uncertainty');
  get=async()=>({data:withFiles()});await run(()=>button(lang==='en'?'Reload data':'Muat ulang data').props.onClick());assert(!button(lang==='en'?'Reload data':'Muat ulang data'));assert(button('partner.xlsx'));
  await run(()=>submit({preventDefault(){}}));assert.equal(calls.filter(c=>c[0]==='DELETE').length,1,'Recovered dismissed consent cannot retry');
 }
 language='id';
 await mount({bill:withFiles()});const scopedFailure=await openDelete(),failureWait=deferred();remove=()=>failureWait.promise;let failing;
 await act(async()=>{failing=scopedFailure({preventDefault(){}});});await update({readonly:true});await run(async()=>{failureWait.resolve(Promise.reject(Error('Network disconnected')));await failing;});await update({readonly:false});assert(button('Muat ulang data'),'Permission transition cannot discard an uncertain outcome');
 const recoveryWait=deferred();get=()=>recoveryWait.promise;let reading;await act(async()=>{reading=button('Muat ulang data').props.onClick();});await update({bill:bill('b')});await run(async()=>{recoveryWait.resolve({data:removed()});await reading;});assert(!button('Muat ulang data'));assert(!button('partner.xlsx'),'Old recovery cannot modify the new B/L');
 pass('known precommit 4xx retry, bilingual uncertainty, dismissal locks and late scoped recovery characterization');
 console.log(`RESULT ${passed} passed; synthetic API only, no live database/environment`);
}finally{if(mounted)await run(()=>mounted.unmount());await server.close();const after=await sourceHashes();await rm(scratch,{recursive:true,force:true});assert.deepEqual(after,before,'Source changed during test; rerun stable sources');console.log('STABLE_SHA256 '+JSON.stringify(after));}
