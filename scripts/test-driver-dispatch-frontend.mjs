import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({root:fileURLToPath(new URL('../frontend/',import.meta.url)),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=node=>typeof node==='string'?node:(node?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Dispatch}=await server.ssrLoadModule('/src/pages/BL/DriverDispatch.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const calls=[],saved=[{id:'doc',number:'ST-2026-1',documentType:'TRANSPORT_ORDER',taskDate:'2026-11-10'}];let fail=false;
 api.get=async url=>{calls.push(['get',url]);if(fail){fail=false;throw Error('Refresh failed');}return {data:{data:structuredClone(saved)}};};
 api.post=async(url,body)=>{calls.push(['post',url,body]);const snapshot={id:'doc',number:'ST-2026-1',documentType:body.documentType,taskDate:'2026-11-10',driverName:'Saved Driver'};saved.push(snapshot);fail=true;return {data:snapshot};};
 const props={billId:'b',version:3,work:{id:'w',number:'BON-1',driverName:'Driver A',vehicleNumber:'PA 123',containerNumber:'C1',origin:'Port',destination:'Depot',taskDate:'2026-11-10',instructions:'Handle with care',deliveries:[{billId:'b',containerNumber:'C1',recipient:'Planned recipient',destination:'Planned depot',items:[{owner:'Owner',goodsType:'Rice',collyType:'Sack',collyCount:5,packageWeightKg:25}],receivedDate:'',evidenceFileIds:[]}],receivedDate:'',status:'DRAFT'},onClose(){},onChanged:async()=>{throw Error('Parent refresh failed');}};
 for(const language of ['id','en'])for(const journeyId of [undefined,'j'])for(const readonly of [false,true]){
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Dispatch,{...props,journeyId,readonly}))));});
 const label=(id,en)=>language==='en'?en:id;
 const button=label=>mounted.root.findAllByType('button').find(n=>text(n).trim()===label);
 assert(text(mounted.toJSON()).includes('Planned recipient'),'historical child details remain readable');
 assert(!button(label('Terbitkan PDF','Publish PDF')),'legacy dispatch is immutable history only');
 assert.equal(mounted.root.findAllByType('select').filter(n=>n.props['aria-label']===label('Jenis dokumen','Document type')).length,0,'no issue document selector');
 assert.equal(mounted.root.findAllByType('input').filter(n=>n.props.type==='checkbox').length,0,'no issue confirmation');
 await act(async()=>button(label('Lihat','View')).props.onClick());assert(calls.some(c=>c[1]?.endsWith('/dispatches/doc/pdf')),'history fetches original PDF only');
 await act(async()=>button(label('Muat ulang','Reload')).props.onClick());assert.equal(calls.filter(c=>c[0]==='post').length,0,'history reload never issues');
 await act(async()=>mounted.unmount());mounted=null;
 }
 console.log('PASS legacy dispatch: historical details, archive PDF GET, reload, zero issuance controls or POST');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
