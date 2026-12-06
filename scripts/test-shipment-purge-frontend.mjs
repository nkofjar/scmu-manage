import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({configFile:false,envFile:false,esbuild:{jsx:'automatic'},root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});let mounted;
const text=n=>typeof n==='string'?n:(n?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {JourneyPurge,default:Journeys}=await server.ssrLoadModule('/src/pages/Shipments/Journeys.jsx');
 assert.equal(typeof JourneyPurge,'function','Permanent deletion needs a dedicated confirmation workflow');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const {DataTable}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 api.defaults.adapter=async()=>{throw Error('Live HTTP is forbidden');};
 const row={id:'trash-1',label:'SHIP FIXTURE / 17',number:'J-17',version:2,origins:[],data:{trash:{reason:'duplicate'}}};
 let ctx,writes,reads,closed,saved;
 const setup=()=>{ctx={id:row.id,version:19,canPurge:true,summary:{bills:2,containers:9,documents:4},blockers:[]};writes=[];reads=[];closed=0;saved=0;api.get=async url=>{reads.push(url);assert.equal(url,'/journeys/trash-1/purge-context');return {data:structuredClone(ctx)};};api.delete=async(url,body)=>{writes.push({url,body});return {data:{id:row.id,deleted:true}};};};
 const mount=async(language,Component=JourneyPurge,props={})=>{if(mounted)await act(async()=>mounted.unmount());await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Component,{row,onClose:()=>closed++,onSaved:()=>saved++,...props}))));});};
 const button=label=>{const n=mounted.root.findAllByType('button').find(n=>text(n).trim()===label);assert(n,'Missing '+label);return n;};
 const click=async label=>{assert(!button(label).props.disabled);await act(async()=>button(label).props.onClick());};
 const confirm=async()=>act(async()=>mounted.root.findByProps({type:'checkbox'}).props.onChange({target:{checked:true}}));
 for(const language of ['id','en']){
  const remove=language==='id'?'Hapus permanen':'Delete permanently',reload=language==='id'?'Muat ulang data':'Reload data';
  setup();await mount(language);assert.deepEqual(reads,['/journeys/trash-1/purge-context']);assert.deepEqual(writes,[]);assert(button(remove).props.disabled);assert(text(mounted.toJSON()).includes(row.label));assert(/2 B\/L/.test(text(mounted.toJSON())));assert(/9/.test(text(mounted.toJSON()))&&/4/.test(text(mounted.toJSON())));
  assert(text(mounted.toJSON()).includes(language==='id'?'tidak dapat dipulihkan':'cannot be restored'),'Explain irreversible deletion');
  assert(text(mounted.toJSON()).includes(language==='id'?'Pembersihan fisik berkas ditunda':'Physical file cleanup is deferred'),'Distinguish deleted records from retained physical bytes');
  await confirm();assert.equal(button(remove).props.disabled,false);await click(remove);assert.deepEqual(writes,[{url:'/journeys/trash-1/permanent',body:{data:{version:19,confirmed:true}}}]);assert.equal(closed,1);assert.equal(saved,1);
  setup();ctx.canPurge=false;ctx.blockers=[{message:'Invoice linked'}];await mount(language);await confirm();assert(button(remove).props.disabled);assert(text(mounted.toJSON()).includes('Invoice linked'));assert.deepEqual(writes,[]);
  setup();let settle;api.delete=async(url,body)=>{writes.push({url,body});return await new Promise(resolve=>settle=resolve);};await mount(language);await confirm();const submit=button(remove).props.onClick;await act(async()=>{submit();submit();});assert.equal(writes.length,1,'Double activation makes one DELETE');await act(async()=>settle({data:{id:row.id,deleted:true}}));
  setup();let refresh=0;await mount(language,JourneyPurge,{onSaved:async()=>{if(++refresh===1)throw Error('List unavailable');saved++;}});await confirm();await click(remove);assert.equal(writes.length,1);assert(button(remove).props.disabled,'Committed delete cannot repeat after list refresh fails');await act(async()=>button(remove).props.onClick());assert.equal(writes.length,1);await click(reload);assert.equal(writes.length,1);assert.equal(saved,1);assert.equal(closed,1);
  setup();api.delete=async()=>{throw {response:{status:409,data:{message:'Version changed'}}};};await mount(language);await confirm();await click(remove);assert(button(remove).props.disabled);ctx.version=20;let releaseRead;api.get=async()=>await new Promise(resolve=>releaseRead=resolve);await click(reload);assert(button(remove).props.disabled,'Reload cannot enable stale context while pending');assert.equal(mounted.root.findAllByProps({type:'checkbox'}).length,0,'Pending reload hides stale consent');await act(async()=>releaseRead({data:structuredClone(ctx)}));assert.equal(mounted.root.findByProps({type:'checkbox'}).props.checked,false,'Reload requires fresh consent');await confirm();api.delete=async(url,body)=>{writes.push({url,body});return {data:{id:row.id,deleted:true}};};await click(remove);assert.equal(writes[0].body.data.version,20);
  setup();api.get=async url=>{assert(url.startsWith('/journeys'));return {data:{data:[row],total:1,page:1,limit:20,summary:{totalJourneys:1,totalBills:2,totalContainers:9}}};};await mount(language,Journeys,{trash:true});const actions=mounted.root.findByType(DataTable).props.columns.find(c=>c.key==='actions').items;assert(actions.some(a=>a.key==='restore'));const purge=actions.find(a=>a.key==='purge');assert(purge,'Trash row exposes permanent deletion');assert.equal(purge.variant,'danger');
  console.log('PASS '+language+': permanent-delete consent, exact target/version, blockers, double activation, conflict recovery, committed refresh recovery and row action (synthetic only)');
 }
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;delete globalThis.window;delete globalThis.document;delete globalThis.localStorage;}
