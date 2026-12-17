import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter,Routes,Route,useLocation,useNavigate}=require('react-router-dom'),{createServer}=require('vite');
const scratchRoot=path.join(homedir(),'AppData/Local/hermes/cache/scratch');
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratchRoot;
const scratch=await mkdtemp(path.join(scratchRoot,'journey-saved-navigation-'));
const sources=['frontend/src/pages/Shipments/JourneyDetail.jsx','frontend/src/pages/Shipments/ShipmentPackingDialog.jsx','frontend/src/pages/BL/VoyagePacking.jsx','scripts/test-journey-saved-navigation.mjs'];
const hashes=async()=>Object.fromEntries(await Promise.all(sources.map(async name=>[name,createHash('sha256').update(await readFile(new URL('../'+name,import.meta.url))).digest('hex')])));
const before=await hashes();
process.chdir(fileURLToPath(new URL('../frontend',import.meta.url)));
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
let get,calls=[],navigate,location,mounted,failures=0;
globalThis.__savedNavigationAPI={get:(...args)=>{calls.push(['GET',...args]);return get(...args);},post:(...args)=>{calls.push(['POST',...args]);throw Error('Unexpected mutation');}};
const stubs=new Map([['./SavedShipmentEditor','saved-editor'],['./JourneySharedCostRecap','cost-recap'],['./JourneyDocuments','documents'],['./JourneyCosts','costs'],['./JourneyActivity','history'],['./DriverOperations','operations']]);
const server=await createServer({configFile:false,envFile:false,cacheDir:path.join(scratch,'vite'),root:process.cwd(),esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',plugins:[{name:'saved-navigation-contract',enforce:'pre',resolveId(source){const value=source.replaceAll('\\','/');if(/(?:^|\/)api\/client(?:\.js)?$/.test(value))return '\0saved-navigation-api';if(value.endsWith('/Layout/PageNavigation'))return '\0saved-navigation-nav';if(stubs.has(value))return '\0saved-navigation-stub-'+stubs.get(value);if(value==='../BL/VoyagePacking')return '\0saved-navigation-voyage';},load(id){if(id==='\0saved-navigation-api')return 'export default globalThis.__savedNavigationAPI';if(id==='\0saved-navigation-nav')return 'export function useDetailNavigation(){}';if(id==='\0saved-navigation-voyage')return 'import React from "react";export default function Voyage(props){return React.createElement("div",{"data-voyage-contract":true,...props})}';if(id.startsWith('\0saved-navigation-stub-'))return 'import React from "react";export default function Stub(props){return React.createElement("div",{"data-contract-child":'+JSON.stringify(id.slice('\0saved-navigation-stub-'.length))+',...props})}';}}]});
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
const button=label=>mounted.root.findAllByType('button').find(n=>text(n)===label);
const click=async label=>{const node=button(label);assert(node,'Missing '+label);assert(!node.props.disabled,'Disabled '+label);await act(async()=>node.props.onClick());};
const child=name=>mounted.root.findAllByProps({'data-contract-child':name});
const activeBill=(id,extra={})=>({id,journeyId:'j',version:4,billNumber:'BL-'+id,containers:[{number:'C-'+id}],files:[{id:'file-'+id,category:'FINAL'}],registerData:{},...extra});
const bills=[...Array.from({length:12},(_,i)=>activeBill('b'+i)),activeBill('archive',{archived:true}),activeBill('trash',{registerData:{trash:{deletedAt:'2026-01-01'}}})];
const journey=(id='j',extra={})=>({id,vesselName:'SHIP-'+id,voyageNumber:'V1',number:'J',data:{periodConfirmed:true},origins:[],bills:id==='j'?bills:[activeBill('other',{journeyId:id})],...extra});
function Observer(){location=useLocation();navigate=useNavigate();return null;}
let Page,Table,Actions,Dialog,DataTable,LanguageProvider;
const mount=async(node,url='/shipments/j',language='id')=>{if(mounted)await act(async()=>mounted.unmount());calls=[];get=async url=>{assert.equal(url,'/journeys/'+url.split('/').at(-1));return {data:journey(url.split('/').at(-1))};};await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{initialEntries:[url],future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(Observer),node)));});};
const run=async(name,fn)=>{try{await fn();console.log('PASS '+name);}catch(e){failures++;console.error('FAIL '+name+': '+e.stack);}};
try{
 ({LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'));
 ({default:Page,JourneyBillTable:Table,JourneyBillActions:Actions}=await server.ssrLoadModule('/src/pages/Shipments/JourneyDetail.jsx'));
 ({default:Dialog}=await server.ssrLoadModule('/src/pages/Shipments/ShipmentPackingDialog.jsx'));
 ({DataTable}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx'));
 const page=()=>React.createElement(Routes,null,React.createElement(Route,{path:'/shipments/:id',element:React.createElement(Page)}));
 await run('journey table omits PL; primary exact-B/L edit and file-only actions retain readonly guards',async()=>{
  let selected;await mount(React.createElement(Table,{bills:[bills[0]],onReview:bill=>selected=bill.id,onDelete(){},onViewFiles(){}}));
  const table=mounted.root.findByType(DataTable);assert(!table.props.columns.some(c=>c.key==='packing'),'Remove PL column only from journey table');
  const actions=table.props.columns.find(c=>c.key==='actions').items;assert.equal(actions[0].label,'Ubah B/L');assert.equal(actions[0].variant,'primary');
  await click('Ubah B/L');assert.equal(selected,'b0');assert(button('Lihat file B/L'));assert(button('Hapus file B/L'));assert(!button('Hapus B/L'));
  await mount(React.createElement(Table,{bills:[bills[0]],readonly:true,onReview(){throw Error('Readonly edit');},onDelete(){throw Error('Readonly delete');}}));
  assert(button('Ubah B/L').props.disabled);assert(button('Hapus file B/L').props.disabled);
 });
 await run('default bills and legacy summary redirect preserve URL parameters',async()=>{
  await mount(page(),'/shipments/j?tab=summary&custom=keep');
  const tabs=mounted.root.findAllByProps({role:'tab'});assert.deepEqual(tabs.map(text),['Ringkasan kapal','Dokumen kapal','Rekap biaya','Riwayat']);
  assert.equal(new URLSearchParams(location.search).get('tab'),'bills');assert.equal(new URLSearchParams(location.search).get('custom'),'keep');
  assert.equal(tabs[0].props['aria-selected'],true);assert(!button('Ubah data kapal'));
  assert.deepEqual(mounted.root.findByProps({'data-journey-bill-actions':true}).findAllByType('button').map(text),['Buka Packing List','Download Packing List','Rekapan biaya']);
  await mount(page());assert.equal(mounted.root.findAllByProps({role:'tab'})[0].props['aria-selected'],true);
 });
 await run('top editor is voyage-scoped; row editor is exact B/L; no writes on opening/closing',async()=>{
  await mount(page());await click('Buka Packing List');assert.equal(child('saved-editor').length,1);let editor=child('saved-editor')[0];assert.equal(editor.props.journeyId,'j');assert.equal(editor.props.billId,undefined);
  await act(async()=>editor.props.onClose());await click('Ubah B/L');editor=child('saved-editor')[0];assert.equal(editor.props.billId,'b0');assert.equal(editor.props.journeyId,'j');
  assert(calls.every(c=>c[0]==='GET'));
 });
 await run('legacy packingBill opens exact saved editor and closes preserving unrelated parameters',async()=>{
  await mount(page(),'/shipments/j?tab=summary&packingBill=b8&custom=keep');const editor=child('saved-editor')[0];assert(editor,'Legacy link must open single shared editor');assert.equal(editor.props.billId,'b8');
  await act(async()=>editor.props.onClose());assert(!new URLSearchParams(location.search).has('packingBill'));assert.equal(new URLSearchParams(location.search).get('custom'),'keep');assert.equal(new URLSearchParams(location.search).get('tab'),'bills');
  await mount(page(),'/shipments/j?packingBill=foreign');assert.equal(child('saved-editor').length,0);assert(text(mounted.toJSON()).includes('B/L tidak tersedia'));
 });
 await run('aggregate download includes every active ID independently of table search/page',async()=>{
  await mount(page());await act(async()=>mounted.root.findByProps({'aria-label':'Cari nomor kontainer'}).props.onChange({target:{value:'C-b11'}}));
  await click('Download Packing List');const voyage=mounted.root.findByProps({'data-voyage-contract':true});assert.equal(voyage.props.downloadOnly,true);assert.equal(voyage.props.lockSelection,true);assert.deepEqual(voyage.props.initialIds,bills.slice(0,12).map(b=>b.id));assert.equal(voyage.props.expectedJourneyId,'j');assert.equal(voyage.props.onSaved,undefined,'Downloads never refresh as publication');assert(calls.every(c=>c[0]==='GET'));
 });
 await run('retained callbacks and pending/wrong-owner route reads cannot revive previous editor',async()=>{
  await mount(page());await click('Ubah B/L');const editor=child('saved-editor')[0],oldSaved=editor.props.onSaved,oldOpen=button('Buka Packing List').props.onClick;
  let resolve;get=()=>new Promise(done=>resolve=done);await act(async()=>navigate('/shipments/B'));assert.equal(child('saved-editor').length,0);const count=calls.length;
  await act(async()=>oldSaved());await act(async()=>oldOpen());assert.equal(calls.length,count);
  await act(async()=>resolve({data:journey('j')}));assert(!text(mounted.toJSON()).includes('SHIP-j'));assert.equal(child('saved-editor').length,0);
 });
 await run('readonly voyage disables editor/download but retains secondary cost recap',async()=>{
  await mount(React.createElement(Actions,{journey:journey('j',{archived:true})}));assert(button('Buka Packing List').props.disabled);assert(button('Download Packing List').props.disabled);assert(!button('Rekapan biaya').props.disabled);
 });
 console.log('RESULT '+(failures?'FAILED '+failures:'PASS journey saved navigation; synthetic API only'));
}finally{
 if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;
 const after=await hashes();assert.deepEqual(after,before,'Sources changed during run');console.log('STABLE_SHA256 '+JSON.stringify(after));
 await rm(scratch,{recursive:true,force:true});delete globalThis.document;delete globalThis.window;delete globalThis.localStorage;delete globalThis.__savedNavigationAPI;
}
if(failures)process.exitCode=1;
