import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=children=>children;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
globalThis.__journeyEditorAPI=Object.fromEntries(['get','post','put','delete','patch'].map(method=>[method,async()=>{throw Error('Unconfigured isolated API: '+method);} ]));
const server=await createServer({configFile:false,envFile:false,cacheDir:join(process.env.TMPDIR,'journey-editor-vite'),esbuild:{jsx:'automatic'},root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',plugins:[{name:'isolated-editor-api',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source))return '\0isolated-editor-api';},load(id){if(id==='\0isolated-editor-api')return 'export default globalThis.__journeyEditorAPI;';}}]});
let mounted;
const initial={id:'j-fixture',version:17,vesselId:'vessel-link',voyageId:'voyage-link',vesselName:'KM FIXTURE',voyageNumber:'12',period:'2026-11',origin:'SURABAYA',origins:['SURABAYA','MEDAN'],destination:'AMBON',departureDate:'2026-11-17T00:00:00.000Z',arrivalDate:'2026-11-19T00:00:00.000Z',notes:'  historical note\nexact  '};
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {JourneyEditor}=await server.ssrLoadModule('/src/pages/Shipments/Journeys.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 assert.equal(api,globalThis.__journeyEditorAPI,'Editor uses the isolated API module, never the real HTTP client');
 let reads,writes,saved,closed;
 const text=n=>typeof n==='string'?n:(n?.children||[]).map(text).join('');
 const mount=async(language='id',row=initial)=>{reads=[];writes=[];saved=[];closed=0;api.get=async url=>{reads.push(url);return {data:{data:[]}};};api.put=async(url,body)=>{writes.push({url,body});return {data:{...body,id:row.id}};};api.post=async(url,body)=>{writes.push({url,body});return {data:{...body,id:'created'}};};await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(JourneyEditor,{initial:row,onSaved:row=>saved.push(row),onClose:()=>closed++}))));});};
 const unmount=async()=>{await act(async()=>mounted.unmount());mounted=null;};
 const edit=async(label,value)=>act(async()=>mounted.root.findByProps({'aria-label':label}).props.onChange({target:{value}}));
 const submit=async()=>act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 for(const language of ['id','en']){
  await mount(language);
  assert.equal(mounted.root.findAllByType('select').length,0,'manual editor must not expose master vessel/voyage selectors');
  assert.deepEqual(reads,[],'opening manual editor must not eagerly fetch vessel or voyage masters');
  const originLabel=language==='id'?'Pelabuhan asal':'Port of origin';
  assert.deepEqual(mounted.root.findAllByType('input').map(n=>n.props['aria-label']),language==='id'?['Nama kapal','Voyage','Periode (tahun atau tahun-bulan)',originLabel,'Pelabuhan tujuan','Tanggal berangkat','Tanggal tiba']:['Vessel name','Voyage','Period (year or year-month)',originLabel,'Port of destination','Departure date','Arrival date']);
  assert.equal(mounted.root.findByProps({'aria-label':originLabel}).props.value,'SURABAYA');
  assert(!text(mounted.toJSON()).includes(language==='id'?'Catatan':'Notes'),'retired notes control absent');
  await edit(language==='id'?'Pelabuhan tujuan':'Port of destination','SORONG');await submit();
  assert.equal(writes.length,1);assert.equal(writes[0].url,'/journeys/j-fixture');
  for(const key of ['vesselId','voyageId','notes','version'])assert.equal(writes[0].body[key],initial[key],`${key} survives unrelated save exactly`);
  assert(!Object.hasOwn(writes[0].body,'origin'),'Unchanged origin does not become an edit');
  assert.equal(saved.length,1);assert.equal(closed,1);await unmount();
  await mount(language);await edit(originLabel,'');await submit();assert.equal(writes[0].body.origin,'','Explicit clear is sent');await unmount();
 }
 console.log('PASS bilingual seven-control editor: explicit origin, clear and omission on unrelated save, hidden links/notes/version preserved');
 await mount('id',{});await edit('Nama kapal','MANUAL SHIP');await submit();assert.equal(writes[0].url,'/journeys');assert.equal(writes[0].body.vesselName,'MANUAL SHIP');await unmount();
 await mount();api.put=async()=>{throw {response:{status:409,data:{message:'Linked B/L conflict'}}};};await submit();assert(text(mounted.toJSON()).includes('Linked B/L conflict'));assert.equal(saved.length,0);assert.equal(closed,0);await unmount();
 console.log('PASS create route and unchanged server conflict feedback');
 for(const [label,value,vesselId,voyageId] of [['Nama kapal','OTHER SHIP',null,null],['Voyage','99',initial.vesselId,null],['Periode (tahun atau tahun-bulan)','',initial.vesselId,null],['Periode (tahun atau tahun-bulan)','2027',initial.vesselId,null]]){
  await mount();await edit(label,value);await submit();assert.equal(writes[0].body.vesselId,vesselId,`${label}: final identity derives vessel link`);assert.equal(writes[0].body.voyageId,voyageId,`${label}: final identity derives voyage link`);assert.equal(writes[0].body.notes,initial.notes);assert.equal(writes[0].body.version,17);await unmount();
 }
 for(const [label,original] of [['Nama kapal',initial.vesselName],['Voyage',initial.voyageNumber],['Periode (tahun atau tahun-bulan)',initial.period]]){
  await mount();await edit(label,'temporary');await edit(label,`  ${original}  `);await submit();assert.equal(writes[0].body.vesselId,initial.vesselId);assert.equal(writes[0].body.voyageId,initial.voyageId,'reverted trimmed final identity retains master links');await unmount();
 }
 console.log('PASS submit-time identity unlinking, explicit blank period and revert preservation');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;delete globalThis.__journeyEditorAPI;delete globalThis.window;delete globalThis.document;delete globalThis.localStorage;}
