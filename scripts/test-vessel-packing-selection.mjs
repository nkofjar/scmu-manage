import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=children=>children;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const cacheDir=await mkdtemp(path.join(homedir(),'AppData/Local/hermes/cache/scratch/vessel-packing-selection-'));
globalThis.__vesselSelectionAPI={};
const server=await createServer({configFile:false,envFile:false,cacheDir,root:fileURLToPath(new URL('../frontend',import.meta.url)),esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false},appType:'custom',plugins:[{name:'selection-api-boundary',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source.replaceAll('\\','/')))return '\0selection-api';},load(id){if(id==='\0selection-api')return 'export default globalThis.__vesselSelectionAPI;';}}]});
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Dialog}=await server.ssrLoadModule('/src/pages/Shipments/ShipmentPackingDialog.jsx');
 const {default:Manager}=await server.ssrLoadModule('/src/pages/BL/VoyagePacking.jsx');
 const api=globalThis.__vesselSelectionAPI;
 const bill=n=>({id:'b'+n,journeyId:'j',version:n,billNumber:'BL-'+n,vesselName:'SHIP',voyageNumber:'V1',containers:[{number:'C'+n}],files:[]});
 const journey=bills=>({id:'j',vesselName:'SHIP',voyageNumber:'V1',bills});
 let current,requests,blockingIds=[],opened=[];
 api.get=async url=>{requests.push({method:'GET',url});if(url==='/journeys/j')return {data:current};const value=current.bills.find(b=>url==='/bl-register/'+b.id);assert(value,'Unexpected GET '+url);return {data:value};};
 api.post=async(url,body)=>{requests.push({method:'POST',url,body});assert.equal(url,'/operations/voyage-packing/preview','No publication during selection');return {data:{documentScope:body.outputScope,journeyId:'j',title:'PACKING LIST',number:'PL',vesselName:'SHIP',voyageNumber:'V1',containerCount:body.selection.length,selection:body.selection,records:body.selection.map(s=>({billId:s.id,billNumber:current.bills.find(b=>b.id===s.id).billNumber,rows:[]})),groups:[],warnings:[],draft:!!blockingIds.length,blockingBillIds:blockingIds,fingerprint:'fixture'}};};
 const mount=async (bills,incomplete=[])=>{if(mounted)await act(async()=>mounted.unmount());current=journey(bills);requests=[];blockingIds=incomplete;opened=[];await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(Dialog,{journeyId:'j',onClose(){},onEditBill:id=>opened.push(id)}))));});};
 const text=()=>JSON.stringify(mounted.toJSON());
 const manager=()=>mounted.root.findAllByType(Manager)[0];
 const active=[bill(1),bill(2),bill(3)],excluded=[{...bill(4),archived:true,billNumber:null,containers:[]},{...bill(5),deleted:true,billNumber:null,containers:[]}];
 await mount([...active,...excluded]);
 assert.deepEqual(manager().props.initialIds,active.map(b=>b.id));
 assert.deepEqual(requests.find(r=>r.method==='POST').body.selection,active.map(b=>({id:b.id,version:b.version})), 'Every active B/L ID and current version reaches preview');
 assert.equal(mounted.root.findByProps({'data-voyage-packing':true}).props['data-stage'],'PREVIEW');
 console.log('PASS all active IDs reach automatic preview; archived and deleted bills excluded');
 await mount([...active,{...bill(6),registerData:{trash:{deletedAt:'2026-11-01'}}},{...bill(7),trash:{deletedAt:'2026-11-01'}},{...bill(8),archivedAt:'2026-11-01'},{...bill(9),registerData:{archivedAt:'2026-11-01'}}]);
 assert.deepEqual(manager().props.initialIds,active.map(b=>b.id),'Raw lifecycle flags must exclude inactive B/Ls just like projected booleans');
 console.log('PASS raw archive/trash flags exclude inactive sources without projected booleans');
 const assertDraft=()=>{
  assert(manager(),'An incomplete B/L stays in the voyage preview');
  const posts=requests.filter(r=>r.method==='POST');assert.equal(posts.length,1,'Opening draft only requests a preview');
  assert.equal(posts[0].url,'/operations/voyage-packing/preview');assert.equal(posts[0].body.allowDraft,true);
  assert.deepEqual(posts[0].body.selection,[{id:'b1',version:1},{id:'b2',version:2}]);assert(text().includes('DRAF'));
 };
 await mount([bill(1),{...bill(2),billNumber:null}],['b2']);assertDraft();assert(text().includes('b2'),'Numberless B/L keeps its stable ID');
 for(const containers of [[],null,[{number:'   '}],[{number:'C2'},{number:null}]]){
  for(const withPartner of [true,false]){
   const sourceBill={...bill(1),registerData:withPartner?{partnerPackingDocument:{status:'READY',sourceFileId:'source'}}:{}};
   await mount([sourceBill,{...bill(2),containers}],['b2']);assertDraft();
  }
 }
 console.log('PASS missing number and container identities remain in the all-active draft preview');
 for(const status of ['READY','PARTIAL','UNREADABLE']){
  const sourceBill={...bill(1),containers:null,registerData:{partnerPackingDocument:{status,sourceFileId:'source'}}};
  await mount([sourceBill,bill(2)]);
  assert(manager(),'A valid source document needs no B/L container comparison, including incomplete documents');
  assert.deepEqual(requests.find(r=>r.method==='POST').body.selection,[sourceBill,bill(2)].map(b=>({id:b.id,version:b.version})));
 }
 await mount([{...bill(1),containers:null,registerData:{partnerPackingDocument:null}},bill(2)],['b1']);assertDraft();
 for(const withPartner of [true,false]){
  const first={...bill(1),registerData:withPartner?{partnerPackingDocument:{status:'READY',sourceFileId:'source'}}:{}};
  await mount([first,bill(2)]);assert(manager(),'Valid fallback remains eligible before and after last partner source removal');
 }
 console.log('PASS per-record source admission covers partial/unreadable/null and last partner removal');
 await mount(excluded);assert(!manager(),'No active B/L keeps the preview closed');assert(requests.every(r=>r.method==='GET'));
 const many=Array.from({length:41},(_,i)=>bill(i+1));
 await mount(many);
 assert.deepEqual(manager().props.initialIds,many.map(b=>b.id),'Large voyages must not be truncated');
 assert.equal(manager().props.autoPreview,true,'Large voyages must retain automatic preview rather than fall into a partial-selection workflow');
 console.log('PASS dialog forwards every large-voyage ID and requests automatic preview');
 await mount(active);
 assert.equal(manager().props.downloadOnly,true);
 assert.equal(manager().props.onSaved,undefined,'Download cannot refresh as a published result');
 const oldEdit=manager().props.onEditBill;
 let resolveNext;
 const get=api.get;api.get=url=>url==='/journeys/next'?new Promise(resolve=>{resolveNext=resolve;}):get(url);
 await act(async()=>mounted.update(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(Dialog,{journeyId:'next',onClose(){}})))));
 assert(!manager(),'Switching journey must synchronously discard the old voyage publisher');
 const before=requests.length;
 await act(async()=>oldEdit("b1"));
 assert.equal(requests.length,before,'Unmounted journey callback cannot read or update the old scope');
 await act(async()=>resolveNext({data:{...journey(active),id:'j'}}));
 assert(!manager(),'Wrong-journey response cannot mount the publisher');
 console.log('PASS journey switches discard old publisher, reject stale callbacks and wrong-scope reads');
 const editorBill={...bill(2),containers:[],registerData:{packingEditor:{revision:'editor-v1',source:{mode:'MANUAL'},sender:'Sender',groups:[{containerNumber:'PL-ONLY',recipient:'Recipient',items:[]}]}}};
 await mount([bill(1),editorBill,bill(3),...excluded],['b2']);
 assert(manager(),'A saved editor contributes its own containers even without B/L container rows');
 assert.deepEqual(requests.find(r=>r.method==='POST').body.selection,[bill(1),editorBill,bill(3)].map(b=>({id:b.id,version:b.version})));
 const list=mounted.root.findByProps({'data-voyage-packing-bills':true});
 assert.deepEqual(list.findAllByProps({'data-voyage-included-bill':true}).map(row=>row.props['data-bill-id']),['b1','b2','b3']);
 const fixes=list.findAllByProps({'data-voyage-fix-bill':true}).filter(n=>n.type==='button');
 assert.equal(fixes.length,1,'Only the exact incomplete B/L has a correction action');
 await act(async()=>fixes[0].props.onClick());
 assert.deepEqual(opened,['b2'],'Open the correct B/L editor');
 assert(mounted.root.findAllByType('button').some(n=>!n.props.disabled&&JSON.stringify(n.children).includes('Cetak / Simpan PDF')),'The incomplete voyage supports a local draft PDF');
 console.log('PASS mixed source roster includes all active B/L and directs correction to the exact incomplete editor');
}finally{
 if(mounted)await act(async()=>mounted.unmount());
 await server.close();await rm(cacheDir,{recursive:true,force:true});ReactDOM.createPortal=portal;delete globalThis.window;delete globalThis.document;delete globalThis.localStorage;delete globalThis.__vesselSelectionAPI;
}
