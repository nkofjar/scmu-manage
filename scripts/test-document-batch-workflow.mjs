// Synthetic sessions; all network and browser storage boundaries are injected.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=node=>node;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({id:'workflow-user',role:'ADMIN'}):null,setItem(){},removeItem(){}};
const store=new Map();globalThis.sessionStorage={getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const apiId='\0synthetic-document-batch-workflow-api',api={};globalThis.__documentBatchWorkflowApi=api;
const scratch=await mkdtemp(join(tmpdir(),'document-batch-workflow-'));
const server=await createServer({configFile:false,envFile:false,cacheDir:join(scratch,'vite'),esbuild:{jsx:'automatic'},root:fileURLToPath(new URL('../frontend',import.meta.url)),optimizeDeps:{noDiscovery:true,include:[]},plugins:[{name:'synthetic-batch-workflow-api',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.js)?$/.test(id))return apiId;},load(id){if(id===apiId)return 'export default globalThis.__documentBatchWorkflowApi';}}],server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
const text=node=>Array.isArray(node)?node.map(text).join(''):typeof node==='string'?node:node?.children?.map(text).join('')||'',pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx'),{default:Batch}=await server.ssrLoadModule('/src/pages/BL/DocumentBatch.jsx');
 for(const language of ['id','en']){
  const tr=(id,en)=>language==='en'?en:id,key='scmu_document_batch_workflow-user_new_shipments',sessions=new Map(),posts=[];
  const session=id=>({id,originalName:id+'.pdf',documentType:'BILL_OF_LADING',fields:{billNumber:'TEST-'+id,vesselName:'Synthetic vessel',voyageNumber:'37/26',containers:[]},warnings:[]});
  let failSecond=false,failRefresh=false,refreshes=0,props={createJourneys:true};
  for(const id of ['first','second','legacy-saved'])sessions.set(id,session(id));sessions.get('legacy-saved').saved={billIds:['historical'],attachmentsPresent:true};
  api.get=async url=>{const id=url.split('/').at(-1);assert(sessions.has(id),'Unexpected GET '+url);return {data:structuredClone(sessions.get(id))};};
  api.delete=async()=>{throw Error('Workflow must not delete stored uploads');};
  api.post=async(url,body)=>{
   posts.push({url,body:body instanceof FormData?null:structuredClone(body)});
   if(url==='/bl-imports/batch/targets')return {data:body.numbers.map(number=>({number,bills:[]}))};
   if(url==='/bl-imports/batch/journeys/preview')return {data:{groups:[{key:'g',documents:body.documents.map(d=>({sessionId:d.sessionId,billNumber:d.fields.billNumber})),mode:'NEW',fields:{vesselName:'Synthetic vessel',voyageNumber:'37/26',period:'2026-10',destination:'TEST'},candidates:[]}]}};
   if(url==='/bl-imports/batch/commit'){
    if(failSecond&&body.sessionId==='second')throw Error('Synthetic second failure');
    const saved={createdBillIds:['bill-'+body.sessionId],billIds:['bill-'+body.sessionId],journeyIds:['journey'],journeyTarget:{id:'journey',identity:'synthetic',fields:{vesselName:'Synthetic vessel',voyageNumber:'37/26',period:'2026-10',destination:'TEST'}}};sessions.get(body.sessionId).saved=saved;return {data:saved};
   }
   throw Error('Unexpected POST '+url);
  };
  const tree=()=>React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(AuthProvider,null,React.createElement(MemoryRouter,null,React.createElement(Batch,{...props,onSaved:async()=>{refreshes++;if(failRefresh)throw Error('Synthetic list refresh failure');}}))));
  const mount=async()=>{if(mounted)await act(async()=>mounted.unmount());await act(async()=>{mounted=create(tree());await pause(30);});};
  const button=label=>mounted.root.findAllByType('button').find(node=>text(node)===label||node.children?.some(child=>typeof child!=='string'&&text(child)===label));
  const click=async label=>{const node=button(label);assert(node,'Missing '+label);assert(!node.props.disabled,'Disabled '+label);await act(async()=>{await node.props.onClick();await pause(15);});};
  const review=async id=>{
   const row=mounted.root.findAllByType('tr').find(n=>text(n).includes(id+'.pdf'));const action=row?.findAllByType('button').find(n=>text(n)===tr('Periksa','Review')&&!n.props.disabled);assert(action,'Missing enabled review '+id);await act(async()=>action.props.onClick());await act(async()=>pause(320));
   const vessel=mounted.root.findByProps({'aria-label':tr('Nama kapal','Vessel name')});await act(async()=>vessel.props.onChange({target:{value:'Corrected '+id}}));
   const check=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox');await act(async()=>check.props.onChange({target:{checked:true}}));await click(tr('Tandai sudah diperiksa','Mark as reviewed'));
  };
  const save=async()=>{await click(tr('Lanjutkan ke pengelompokan','Continue to grouping'));const check=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox');await act(async()=>check.props.onChange({target:{checked:true}}));const saveButton=button(tr('Simpan','Save'));assert(saveButton&&!saveButton.props.disabled);await act(async()=>{await Promise.all([saveButton.props.onClick(),saveButton.props.onClick()]);await pause(15);});};
  store.clear();store.set(key,JSON.stringify(['legacy-saved','first']));await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));
  assert(!text(mounted.toJSON()).includes('legacy-saved.pdf'),'Completed legacy receipts must not occupy new queue');
  await review('first');await save();assert(!mounted.root.findAllByProps({'data-document-batch':true}).length,'Complete save must close upload modal');
  assert(text(mounted.toJSON()).includes(tr('Pengiriman dan dokumen berhasil disimpan.','Shipment and documents saved.')),'Missing visible success');
  await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Unggah B/L','Upload B/Ls'));
  assert(!text(mounted.toJSON()).includes('first.pdf'),'Next job must be empty');assert(!mounted.root.findAllByProps({'data-pagination':true}).length,'Short queue has no pagination');
  console.log('PASS '+language+' complete save closes; new job empty; legacy saved receipts excluded');
  store.set(key,JSON.stringify(['first','second']));delete sessions.get('first').saved;await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));await review('first');await review('second');failSecond=true;await save();
  assert(text(mounted.toJSON()).includes('Synthetic second failure'));assert(text(mounted.toJSON()).includes('second.pdf'));assert(!text(mounted.toJSON()).includes('first.pdf'),'Successful rows leave active partial queue');
  assert.equal(posts.filter(p=>p.url==='/bl-imports/batch/commit'&&p.body.sessionId==='first').length,2);
  const grouping=posts.filter(p=>p.url==='/bl-imports/batch/journeys/preview').at(-1).body.documents;
  assert.deepEqual(grouping.map(row=>[row.sessionId,row.fields.vesselName]),[['first','Corrected first'],['second','Corrected second']]);
  assert.deepEqual(posts.filter(p=>p.url==='/bl-imports/batch/commit').slice(-2).map(p=>[p.body.sessionId,p.body.journeyPlan.mode,p.body.journeyPlan.targetId]),[['first','NEW',undefined],['second','EXISTING','journey']],'Confirmed siblings share the same journey without combining their B/L drafts');
  await click(tr('Tutup','Close'));await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Unggah B/L','Upload B/Ls'));assert(!text(mounted.toJSON()).includes('second.pdf'),'New job separated from parked draft');
  await click(tr('Tutup','Close'));await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));
  const action=mounted.root.findAllByType('button').find(n=>text(n)===tr('Periksa','Review')&&!n.props.disabled);await act(async()=>action.props.onClick());await act(async()=>pause(320));assert.equal(mounted.root.findByProps({'aria-label':tr('Nama kapal','Vessel name')}).props.value,'Corrected second','Reviewed corrections survive remount');
  const check=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox');await act(async()=>check.props.onChange({target:{checked:true}}));await click(tr('Tandai sudah diperiksa','Mark as reviewed'));
  failSecond=false;failRefresh=true;await save();assert(!mounted.root.findAllByProps({'data-document-batch':true}).length,'List refresh failure must not reopen committed editor');
  assert(text(mounted.toJSON()).includes(tr('Data sudah tersimpan, tetapi daftar belum diperbarui.','Data was saved, but the list could not be refreshed.')));
  const count=posts.filter(p=>p.url==='/bl-imports/batch/commit').length;await click(tr('Muat ulang daftar','Reload list'));assert.equal(posts.filter(p=>p.url==='/bl-imports/batch/commit').length,count,'Refresh recovery never repeats save');assert(refreshes>=3);
  console.log('PASS '+language+' partial saves retain failures; draft corrections restored; parked draft separated; refresh recovery read-only');
  delete sessions.get('first').saved;delete sessions.get('second').saved;store.set(key,JSON.stringify({version:2,drafts:[{id:'one',rows:[session('first')]},{id:'two',rows:[session('second')]}]}));await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));await click(tr('Kembali','Back'));await click(tr('Unggah B/L','Upload B/Ls'));assert(!text(mounted.toJSON()).includes('first.pdf'),'Back then Upload must create a clean job');await click(tr('Kembali','Back'));await click(tr('Lanjutkan draf','Continue draft'));await click(tr('Kembali','Back'));await click(tr('Lanjutkan draf','Continue draft'));await click(tr('Tutup','Close'));assert(JSON.stringify(store.get(key)).includes('first')&&JSON.stringify(store.get(key)).includes('second'),'Switching drafts must preserve both jobs');
  failRefresh=false;delete sessions.get('second').saved;store.set(key,JSON.stringify(['second']));await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));await review('second');
  const otherKey='scmu_document_batch_workflow-user_journey_other';store.set(otherKey,JSON.stringify(['first']));delete sessions.get('first').saved;props={journey:{id:'other',bills:[]}};await act(async()=>{mounted.update(tree());await pause(30);});
  const otherStored=JSON.parse(store.get(otherKey));assert(!JSON.stringify(otherStored).includes('second'),'Changing scope must not copy old draft into new journey storage');
  assert(JSON.stringify(otherStored).includes('first'),'Changing scope must preserve the destination draft');
  assert(!text(mounted.toJSON()).includes('second.pdf'),'Changing journey closes old context');
  console.log('PASS '+language+' journey switch never copies another task draft');
  props={createJourneys:true};store.set(key,JSON.stringify(['second']));const get=api.get;let unavailable=true;api.get=async url=>{if(unavailable)throw Error('Synthetic offline');return get(url);};await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));unavailable=false;await click(tr('Muat ulang draf','Reload draft'));assert(text(mounted.toJSON()).includes('second.pdf'));assert(mounted.root.findAllByType('button').some(n=>text(n)===tr('Periksa','Review')&&!n.props.disabled),'Transient restore failure recovers without remount');api.get=get;
  await review('second');await click(tr('Lanjutkan ke pengelompokan','Continue to grouping'));const confirm=mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox');await act(async()=>confirm.props.onChange({target:{checked:true}}));
  const post=api.post;let release;api.post=(url,body)=>url==='/bl-imports/batch/targets'?new Promise(resolve=>{release=()=>resolve({data:[{number:'TEST-second',bills:[]}]});}):post(url,body);const before=posts.filter(p=>p.url==='/bl-imports/batch/commit').length;let pending;await act(async()=>{pending=button(tr('Simpan','Save')).props.onClick();await pause(5);});props={journey:{id:'other',bills:[]}};await act(async()=>{mounted.update(tree());await pause(10);});await act(async()=>{release();await pending;});assert.equal(posts.filter(p=>p.url==='/bl-imports/batch/commit').length,before,'Late lookup must not commit after scope change');api.post=post;
  console.log('PASS '+language+' failed draft GET recovers; deferred save stops after scope change');
  props={createJourneys:true};store.set(key,JSON.stringify(['first']));delete sessions.get('first').saved;
  api.get=async()=>({data:structuredClone(sessions.get('second'))});await mount();await click(tr('Tambah pengiriman','Add shipment'));await click(tr('Lanjutkan draf','Continue draft'));
  assert(!mounted.root.findAllByType('button').some(n=>text(n)===tr('Periksa','Review')&&!n.props.disabled),'Wrong session readback cannot mount a review or preview for another B/L');
  api.get=get;await click(tr('Muat ulang draf','Reload draft'));
  api.post=async(url,body)=>url==='/bl-imports/batch/targets'?{data:body.numbers.map(number=>({number,bills:[{id:'archived',billNumber:number,version:3,archivedAt:'2026-10-01'}]}))}:post(url,body);
  const row=mounted.root.findAllByType('tr').find(n=>text(n).includes('first.pdf'));await act(async()=>row.findAllByType('button').find(n=>text(n)===tr('Periksa','Review')).props.onClick());await act(async()=>pause(320));
  assert(button(tr('Tandai sudah diperiksa','Mark as reviewed')).props.disabled,'Archived matching B/L stays read-only');
  assert.equal(posts.filter(p=>p.url==='/bl-imports/batch/commit').length,before,'Archived and wrong-owner drafts do not commit');
  console.log('PASS '+language+' exact draft restoration and archived target protection');
 }
}finally{if(mounted)await act(async()=>mounted.unmount());ReactDOM.createPortal=portal;await server.close();}
