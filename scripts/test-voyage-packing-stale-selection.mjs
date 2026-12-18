import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm,readFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=children=>children;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const scratch=process.env.SCMU_TEST_SCRATCH || tmpdir();
await mkdir(scratch,{recursive:true});
const cacheDir=await mkdtemp(path.join(scratch,'voyage-stale-selection-'));
const sourceURL=new URL('../frontend/src/pages/BL/VoyagePacking.jsx',import.meta.url),before=await readFile(sourceURL);
const api=globalThis.__staleSelectionAPI={};
const server=await createServer({configFile:false,envFile:false,cacheDir,root:fileURLToPath(new URL('../frontend',import.meta.url)),esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',plugins:[{name:'stale-selection-api-boundary',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source.replaceAll('\\','/')))return '\0stale-selection-api';},load(id){if(id==='\0stale-selection-api')return 'export default globalThis.__staleSelectionAPI;';}}]});
let mounted,failures=0;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Manager}=await server.ssrLoadModule('/src/pages/BL/VoyagePacking.jsx');
 const bill=id=>({id,journeyId:'j',version:1,billNumber:'BL-'+id,containers:null});
 const result=selection=>({documentScope:'BILL',journeyId:'j',title:'PACKING '+selection.map(s=>s.id).join(','),number:'PL',vesselName:'SHIP',voyageNumber:'V1',selection,records:selection.map(s=>({billId:s.id,rows:[{key:s.id+':row',number:'C-'+s.id,sourceType:'BL_MANUAL'}]})),groups:[],warnings:[],fingerprint:'fixture'});
 const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
 let requests=[];
 const defaults={initialIds:['a'],lockSelection:true,expectedJourneyId:'j',outputScope:'BILL',autoPreview:false,onClose(){}};
 const tree=props=>React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(Manager,{...defaults,...props})));
 const mount=async(props={})=>{if(mounted)await act(async()=>mounted.unmount());requests=[];api.get=async url=>{requests.push(url);return {data:url==='/bl-register'?{data:[bill('a'),bill('b')],total:2}:bill(url.split('/').at(-1))};};api.post=async(url,body)=>{requests.push(url);assert.equal(url,'/operations/voyage-packing/preview');return {data:result(body.selection)};};await act(async()=>{mounted=create(tree(props));});};
 const update=async props=>act(async()=>mounted.update(tree(props)));
 const text=node=>typeof node==='string'?node:node?.children?.map(text).join('')||'';
 const button=prefix=>mounted.root.findAllByType('button').find(b=>text(b).startsWith(prefix));
 const stage=()=>mounted.root.findByProps({'data-voyage-packing':true}).props['data-stage'];
 const html=()=>JSON.stringify(mounted.toJSON());
 const run=async(name,fn)=>{if(process.env.CASE&&!name.includes(process.env.CASE))return;try{await fn();console.log('PASS '+name);}catch(e){failures++;console.error('FAIL '+name+': '+e.message);}};
 await run('retained choose after scope change issues no request',async()=>{
  await mount();const choose=button('Siapkan rekap').props.onClick;
  await update({initialIds:['b']});const count=requests.length;
  await act(async()=>choose());assert.equal(requests.length,count,'Retained A choose must not fetch/preview A after switching to B');assert.equal(stage(),'SELECT');
 });
 await run('delayed choose preview cannot overwrite same-journey BILL B',async()=>{
  await mount();const pending=deferred();api.post=()=>pending.promise;
  let choosing;await act(async()=>{choosing=button('Siapkan rekap').props.onClick();});
  await update({initialIds:['b'],autoPreview:true}); // B also awaits its own preview.
  api.post=async(url,body)=>({data:result(body.selection)});
  await update({initialIds:['b'],autoPreview:false});await act(async()=>pending.resolve({data:result([{id:'a',version:1}])}));await choosing;
  assert.equal(stage(),'SELECT','Old A response must not enter preview in B');assert(!html().includes('PACKING a'),'Old A data must not appear in B');
 });
 await run('delayed choose GET cannot dispatch preview after scope change',async()=>{
  await mount();const pending=deferred();api.get=()=>pending.promise;
  let choosing;await act(async()=>{choosing=button('Siapkan rekap').props.onClick();});
  api.get=async()=>({data:bill('b')});await update({initialIds:['b']});
  const count=requests.length;await act(async()=>pending.resolve({data:bill('a')}));await choosing;
  assert.equal(requests.length,count,'Stale detail resolution must not issue a preview');assert.equal(stage(),'SELECT');
 });
 await run('stale choose error and finally preserve successor busy state',async()=>{
  await mount();const old=deferred(),next=deferred();api.post=()=>old.promise;
  let choosing;await act(async()=>{choosing=button('Siapkan rekap').props.onClick();});
  api.get=()=>next.promise;await update({initialIds:['b']});
  await act(async()=>old.reject(Error('STALE A ERROR')));await choosing;
  assert(!html().includes('STALE A ERROR'),'Stale choose failure must not replace current error');assert(button('Siapkan rekap').props.disabled,'Stale finally must not clear successor loading');
  await act(async()=>next.resolve({data:bill('b')}));
 });
 await run('locked preview rejects wrong same-journey selection',async()=>{
  await mount();api.post=async()=>({data:result([{id:'b',version:1}])});
  await act(async()=>button('Siapkan rekap').props.onClick());assert.equal(stage(),'SELECT','Same journey and document scope do not establish exact B/L selection');assert(html().includes('Lingkup Packing List berubah'));
 });
 await run('retained sibling edit and preview callbacks ignore scope change',async()=>{
  await mount({autoPreview:true});const edit=button('Ubah rincian').props.onClick;
  await act(async()=>edit());const preview=button('Pratinjau rekap').props.onClick;
  await update({initialIds:['b'],autoPreview:true});const count=requests.length;
  await act(async()=>edit());assert.equal(stage(),'PREVIEW','Retained edit must not change successor stage');
  await act(async()=>preview());assert.equal(requests.length,count,'Retained preview must not send old selection');assert(html().includes('PACKING b'));
 });
 await run('retained source callback ignores scope change',async()=>{
  await mount({autoPreview:true});await act(async()=>button('Ubah rincian').props.onClick());
  const source=mounted.root.findByProps({'data-packing-source':true}).props.onChange;
  await update({initialIds:['b'],autoPreview:true});const count=requests.length;
  await act(async()=>source({target:{value:'AUTO'}}));assert.equal(requests.length,count,'Retained source callback must not preview A');
 });
 await run('retained output makes no publication request after editing',async()=>{
  await mount({autoPreview:true});
  assert(!mounted.root.findAllByType('input').some(n=>n.props.type==='checkbox'));
  const retained=button('Unduh Excel').props.onClick;
  api.post=async(url,body)=>{requests.push(url);if(url.endsWith('/preview'))return {data:result(body.selection)};throw Error('Synthetic publication rejected');};
  await act(async()=>button('Ubah rincian').props.onClick());
  await act(async()=>retained());
  assert.equal(requests.filter(url=>url==='/operations/voyage-packing').length,0,'Retained confirmed preview must not POST after entering EDIT');
  const cargo=mounted.root.findByProps({'aria-label':'Uraian cetak C-a'});
  await act(async()=>cargo.props.onChange({target:{value:'Changed cargo'}}));
  await act(async()=>button('Pratinjau rekap').props.onClick());
  await act(async()=>retained());
  assert.equal(requests.filter(url=>url==='/operations/voyage-packing').length,0,'A new preview must not revive a callback for the old preview');
  await act(async()=>button('Unduh Excel').props.onClick());
  assert.equal(requests.filter(url=>url==='/operations/voyage-packing').length,1,'Fresh confirmed output must still reach publication');
 });
 await run('draft export 409 synchronously blocks retained output and reload only previews',async()=>{
  await mount();
  api.post=async(url,body)=>{requests.push(url);if(url.endsWith('/preview')){assert.equal(body.allowDraft,true);return {data:{...result(body.selection),draft:true}};}assert.equal(url,'/operations/voyage-packing/draft-export');throw Object.assign(Error('Stale draft'),{response:{status:409}});};
  await act(async()=>button('Siapkan rekap').props.onClick());const retained=button('Unduh Excel').props.onClick;
  await act(async()=>retained());assert(button('Unduh Excel').props.disabled);assert(html().includes('Stale draft'));
  await act(async()=>retained());await act(async()=>button('Muat ulang dan tinjau').props.onClick());await act(async()=>retained());
  assert.equal(requests.filter(url=>url.endsWith('/draft-export')).length,1);assert(!requests.includes('/operations/voyage-packing'));assert(!button('Unduh Excel').props.disabled);
 });
 await run('per-B/L print will not substitute a newer editor revision',async()=>{
  const expectedEditor={id:'a',version:1,revision:'saved-editor'};
  await mount({autoPreview:true,expectedEditor});
  assert.equal(stage(),'SELECT');assert(html().includes('Revisi Packing List tersimpan berubah'));
  assert(!requests.some(url=>url.endsWith('/preview')),'Unverified revision never reaches preview');
  api.get=async()=>({data:{...bill('a'),registerData:{packingEditor:{revision:'saved-editor'}}}});
  api.post=async(url,body)=>{requests.push(url);const data=result(body.selection);data.records[0].editorRevision='new-editor';return {data};};
  await act(async()=>button('Siapkan rekap').props.onClick());assert.equal(stage(),'SELECT','A changed preview revision cannot be published');
  api.post=async(url,body)=>{requests.push(url);const data=result(body.selection);data.records[0].editorRevision='saved-editor';return {data};};
  await act(async()=>button('Siapkan rekap').props.onClick());assert.equal(stage(),'PREVIEW','The exact verified revision can preview');
 });
 await run('publication disables both outputs and ignores concurrent retained callbacks',async()=>{
  await mount({autoPreview:true});const xls=button('Unduh Excel').props.onClick,pdf=button('Cetak / Simpan PDF').props.onClick;
  const pending=deferred();let writing;
  api.post=(url,body)=>{requests.push(url);assert.equal(body.confirmed,true);return pending.promise;};
  await act(async()=>{writing=xls();await xls();await pdf();});
  assert(button('Unduh Excel').props.disabled&&button('Cetak / Simpan PDF').props.disabled);
  await act(async()=>{pending.reject(Error('Fixture rollback'));await writing;});
  assert.equal(requests.filter(url=>url==='/operations/voyage-packing').length,1);
 });
 await run('stale output rejection cannot contaminate successor error',async()=>{
  await mount({autoPreview:true});const old=deferred();api.post=()=>old.promise;
  let output;await act(async()=>{output=button('Unduh Excel').props.onClick();});
  await update({initialIds:['b'],autoPreview:false});await act(async()=>old.reject(Error('STALE OUTPUT ERROR')));await output;
  assert(!html().includes('STALE OUTPUT ERROR'),'Stale output catch must not update current scope');
 });
 await run('reload ignores detail response after scope change',async()=>{
  await mount({autoPreview:true});await act(async()=>button('Ubah rincian').props.onClick());
  api.post=async()=>{throw Object.assign(Error('Conflict'),{response:{status:409}});};
  await act(async()=>button('Pratinjau rekap').props.onClick());const old=deferred();api.get=()=>old.promise;
  let reloading;await act(async()=>{reloading=button('Muat ulang dan tinjau').props.onClick();});
  api.get=async()=>({data:bill('b')});api.post=async(url,body)=>{requests.push(url);return {data:result(body.selection)};};
  await update({initialIds:['b'],autoPreview:true});const count=requests.length;
  await act(async()=>old.resolve({data:bill('a')}));await reloading;
  assert.equal(requests.length,count,'Stale reload must not issue more previews');assert(html().includes('PACKING b'));assert(!html().includes('PACKING a'));
 });
 await run('failed successor load clears A preview and retry requests only B',async()=>{
  await mount({autoPreview:true});const retained=button('Unduh Excel').props.onClick;
  api.get=async url=>{requests.push(url);throw Error('B load failed');};
  await update({initialIds:['b'],autoPreview:true});
  assert.equal(stage(),'SELECT','A preview must disappear even when successor GET fails');
  assert(!html().includes('PACKING a'),'Failed B load must not retain visible A preview');
  assert(html().includes('B load failed'));assert(button('Siapkan rekap'),'Failed B load must offer safe retry');
  api.get=async url=>{requests.push(url);return {data:bill(url.split('/').at(-1))};};
  api.post=async(url,body)=>{requests.push({url,body:structuredClone(body)});return {data:result(body.selection)};};
  const count=requests.length;await act(async()=>retained());assert.equal(requests.length,count);
  await act(async()=>button('Siapkan rekap').props.onClick());assert.equal(stage(),'PREVIEW');assert(html().includes('PACKING b'));
  const retry=requests.slice(count);assert.deepEqual(retry.filter(r=>typeof r==='string'),['/bl-register/b']);
  assert.deepEqual(retry.find(r=>typeof r==='object').body.selection,[{id:'b',version:1}]);
 });
 await run('failed successor preview clears A and permits fresh B retry',async()=>{
  await mount({autoPreview:true});api.post=async()=>{throw Error('B preview failed');};
  await update({initialIds:['b'],autoPreview:true});assert.equal(stage(),'SELECT');assert(!html().includes('PACKING a'));assert(html().includes('B preview failed'));
  api.post=async(url,body)=>({data:result(body.selection)});
  await act(async()=>button('Siapkan rekap').props.onClick());assert.equal(stage(),'PREVIEW');assert(html().includes('PACKING b'));
 });
 await run('standalone freely selected bills remain supported',async()=>{
  await mount({initialIds:[],lockSelection:false});
  await act(async()=>mounted.root.findByProps({'aria-label':'Pilih BL-b'}).props.onChange({target:{checked:true}}));
  await act(async()=>button('Siapkan rekap').props.onClick());assert.equal(stage(),'PREVIEW');assert(html().includes('PACKING b'));
 });
 assert.deepEqual(await readFile(sourceURL),before,'Source changed during this run; rerun against stable source');
 if(failures)process.exitCode=1;
}finally{
 if(mounted)await act(async()=>mounted.unmount());await server.close();await rm(cacheDir,{recursive:true,force:true});ReactDOM.createPortal=portal;delete globalThis.document;delete globalThis.window;delete globalThis.localStorage;delete globalThis.__staleSelectionAPI;
}
