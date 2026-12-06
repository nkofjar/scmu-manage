import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../../../package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({root:fileURLToPath(new URL('../../../',import.meta.url)),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=n=>typeof n==='string'?n:(n?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:DriverBons}=await server.ssrLoadModule('/src/pages/BL/DriverBons.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const writes=[],reads=[];api.get=async url=>{reads.push(url);return {data:{drivers:[],vehicles:[]}};};api.post=async(...args)=>{writes.push(args);throw Error('Retired proposal must never POST');};api.put=async(...args)=>{writes.push(args);return {data:{}};};
 for(const language of ['id','en'])for(const priced of [false,true]){
  const bon={id:'legacy',number:'BON-HISTORY',bonDate:'2026-01-02',status:'COMPLETED',driverName:'Historical driver',vehicleNumber:'PA 1',origin:'Port',destination:'Warehouse',tripCount:1,containerNumbers:[],evidenceFileIds:['proof'],amount:'3750000.25',paymentStatus:'UNPAID',ratePlan:null,completedDate:'2026-01-03',notes:'Original note',updatedAt:'2026-01-03T00:00:00Z'};
  if(priced)Object.assign(bon,{ratePlan:'CUSTOM',rbCount:1,rkCount:0,rateSnapshot:{planLabel:'Historical wage',rbCount:1,rkCount:0,amount:bon.amount,lines:[]}});
  const expectedWriteCount=writes.length;
  const bill={id:'bill',billNumber:'BL-LEGACY',version:5,containers:[],files:[{id:'proof',filename:'stored.pdf',originalName:'immutable.pdf',mimeType:'application/pdf'}],registerData:{driverBons:[bon]}};
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(DriverBons,{bill,onChanged:async()=>{}}))));});
  const table=mounted.root.findAll(n=>typeof n.type==='function'&&n.props.rows&&n.props.columns)[0];
  assert.deepEqual(table.props.columns.find(c=>c.key==='actions').items.map(a=>a.key),['view'],'legacy Bonrate history exposes detail only, never an editor');
  assert(!/Ajukan biaya|Biaya sudah diajukan|proposed to the director|diajukan melalui/i.test(text(mounted.toJSON())),'no retired director guidance');
  await act(async()=>table.props.columns.find(c=>c.key==='actions').items.find(a=>a.key==='view').onClick(bon));
  assert(text(mounted.toJSON()).includes('immutable.pdf'),'stored historical evidence remains reachable');
  assert(text(mounted.toJSON()).includes('Original note'),'historical administrative notes remain visible');
  if(priced)assert(text(mounted.toJSON()).includes('Historical wage'),'extracted snapshot preserves historical wage label');
  const snapshotBefore=structuredClone(bon.rateSnapshot);
  assert(text(mounted.toJSON()).includes(language==='id'?'Belum dibayar':'Unpaid'),'historical payment status remains bilingual');
  assert.deepEqual(bon.rateSnapshot,snapshotBefore,'history rendering never reprices wage snapshots');
  const detail=mounted.root.findAll(n=>typeof n.type==='function'&&n.props.title==='BON-HISTORY'&&n.props.onClose)[0];
  await act(async()=>detail.props.onClose());
  assert.equal(mounted.root.findAllByType('form').length,0,'history has no mutable form');
  assert(!reads.some(url=>/driver-options|schemes|payments|approvals/.test(url)),'history needs no mutable driver/rate catalogs');
  assert.equal(writes.length,expectedWriteCount,'history makes zero writes');
  assert.equal(bon.amount,'3750000.25');assert.deepEqual(bon.evidenceFileIds,['proof']);
  await act(async()=>mounted.unmount());mounted=null;
 }
 console.log('PASS legacy unlinked Bonrate: no cost/payroll mutation controls, historical values and evidence retained in both languages');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
