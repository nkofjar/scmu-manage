import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({esbuild:{jsx:'automatic'},configFile:false,envFile:false,root:fileURLToPath(new URL('../frontend/',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {OperationalCosts}=await server.ssrLoadModule('/src/pages/BL/BLWorkspacePanels.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const mount=async(Component,props,language)=>act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(Component,props))));});
 const button=label=>mounted.root.findAllByType('button').find(n=>text(n).trim()===label);
 const field=label=>mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)&&n.props['aria-label']===label)[0];
 const change=async(label,value)=>act(async()=>field(label).props.onChange({target:{value}}));
 const codes=['STAFF_MEALS','DRIVER_MEALS','KP3','QUARANTINE','EXTERNAL_VEHICLE','FORKLIFT','ESCORT','OTHER'];
 for(const language of ['id','en']){
  const en=language==='en',labels=en?['Staff meals','Driver meals','KP3 post','Quarantine','External vehicle / cash','Forklift / heavy equipment','Police escort','Other']:['Uang makan staf','Uang makan sopir','Pos KP3','Karantina','Mobil luar / cash','Forklift / alat berat','Patwal','Lain-lain'];
  const add=en?'Add cost':'Tambah biaya',component=en?'Expense component':'Komponen biaya',description=en?'Cost description':'Uraian biaya',unit=en?'Unit':'Satuan',quantity=en?'Quantity':'Jumlah',price=en?'Unit price':'Harga satuan',category=en?'Category':'Kategori',reload=en?'Reload data':'Muat ulang data';
  const writes=[],reads=[];let saved=[],version=4,failParent=true;
  api.get=async url=>{reads.push(url);return {data:url.includes('/workspace')?{costs:saved,totalCost:saved.length?'250':'0',unpricedCount:0}:{data:[]}};};
  api.post=async(url,body)=>{writes.push({url,body});saved=[{...body,id:'saved',source:'MANUAL',totalAmount:'250',pricingStatus:'PRICED'}];version++;return {data:{}};};
  const props={bill:{id:'fixture-bill',version,files:[]},onChanged:async()=>{if(failParent)throw Error('Synthetic parent refresh failure');props.bill={...props.bill,version};mounted.update(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(OperationalCosts,props))));}};
  await mount(OperationalCosts,props,language);await act(async()=>button(add).props.onClick());
  assert(field(component),'Additional expense component selector is present');
  assert.deepEqual(field(component).findAllByType('option').map(n=>[n.props.value,text(n)]),codes.map((code,i)=>[code,labels[i]]));
  assert.equal(field(description).props.value,'','default component does not populate description before explicit choice');assert.equal(field(unit).props.value,'');assert.equal(field(price).props.value,'');
  await change(component,'STAFF_MEALS');assert.equal(field(description).props.value,labels[0]);assert.equal(field(unit).props.value,'JOB');assert.equal(field(quantity).props.value,'1');assert.equal(field(price).props.value,'');
  await change(description,'Manual expense note');await change(unit,'SHIFT');await change(quantity,'2');
  await change(component,'FORKLIFT');assert.equal(field(description).props.value,'Manual expense note');assert.equal(field(unit).props.value,'SHIFT');assert.equal(field(quantity).props.value,'2');
  await change(category,'FUEL');await change(price,'125');assert.equal(writes.length,0);
  const notes=field(en?'Notes':'Catatan');assert(!notes.props.required);assert(!mounted.root.findAllByType('input').find(n=>n.props.type==='file').props.required);
  await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
  assert.equal(writes.length,1);assert.equal(writes[0].url,'/bl-register/fixture-bill/operational-costs');assert.equal(writes[0].body.expenseComponent,'FORKLIFT');assert.equal(writes[0].body.costCategory,'FUEL');assert.equal(writes[0].body.unitPrice,'125');assert.equal(writes[0].body.evidenceFileId,'');assert.equal(writes[0].body.notes,'');assert.equal(writes[0].body.version,4);
  assert.equal(mounted.root.findAllByType('form').length,0);assert(button(add).props.disabled,'committed save locks stale-version writes');
  failParent=false;await act(async()=>button(reload).props.onClick());assert.equal(writes.length,1,'GET-only recovery cannot replay save');assert(reads.includes('/bl-register/fixture-bill/workspace'));assert(!button(add).props.disabled);assert(text(mounted.toJSON()).includes('Manual expense note'));assert(text(mounted.toJSON()).includes(labels[5]));
  await act(async()=>mounted.unmount());mounted=null;
 }
 console.log('PASS bilingual explicit component selection, manual edit preservation, independent payload, optional evidence/notes, save→GET-only recovery');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
