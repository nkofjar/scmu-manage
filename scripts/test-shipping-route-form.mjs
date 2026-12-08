import assert from 'node:assert/strict';
import '../frontend/src/utils/rupiah.test.mjs';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{createServer}=require('vite');
const root=fileURLToPath(new URL('../frontend/',import.meta.url));
assert(existsSync(root+'src/pages/Masters/ShippingRouteForm.jsx'),'ShippingRouteForm exists as the dedicated five-field shipping route editor');
globalThis.document={documentElement:{}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
const sessionValues=new Map();
globalThis.sessionStorage={getItem:key=>sessionValues.get(key)??null,setItem:(key,value)=>sessionValues.set(key,String(value)),removeItem:key=>sessionValues.delete(key)};
globalThis.window={localStorage,sessionStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
// react-test-renderer has no DOM portal host; keep modal contents in its tree.
const server=await createServer({root,envFile:false,plugins:[{name:'test-inline-modal-portal',enforce:'pre',transform(code,id){if(id.replaceAll('\\','/').endsWith('/components/common/index.jsx'))return code.replace("import { createPortal } from 'react-dom';",'const createPortal = children => children;');}}],server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
try{
 const {default:Form}=await server.ssrLoadModule('/src/pages/Masters/ShippingRouteForm.jsx');
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {useBL}=await server.ssrLoadModule('/src/i18n/bl.mjs');
 function PayrollLabels(){const {t}=useBL();return React.createElement('span',null,t('Upah sopir'),' | ',t('Tarif upah sopir'));}
 for(const language of ['id','en']){
  const labels=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(PayrollLabels)));
  assert.equal(text(labels.toJSON()),language==='en'?'Driver wage | Driver wage rates':'Upah sopir | Tarif upah sopir','genuine payroll translations are never globally renamed to revenue');labels.unmount();
 }
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const writes=[];let saved=0;
 api.post=async(url,body)=>{writes.push({url,body:structuredClone(body)});return {data:{...body,id:'created'}};};
 api.put=api.post;api.get=async()=>{throw Error('Simple shipping route form must not fetch unrelated master catalogs');};
 const mount=async(initial,language='id',onSaved=()=>{saved++;})=>{
  if(mounted)await act(async()=>mounted.unmount());
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(Form,{initial,onSaved,onCancel(){}})));});
 };
 const field=label=>mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)&&n.props['aria-label']===label)[0];
 const change=async(label,value)=>act(async()=>field(label).props.onChange({target:{value}}));
 const submit=async()=>act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 for(const cargo of ['RB','RBS','RK','TONASE']){
  await mount();
  assert('data-shipping-route-form' in mounted.root.findByType('form').props);
  assert.deepEqual(mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)).map(n=>n.props['aria-label']),['Tujuan','Harga','Jenis muatan','Satuan tarif','Catatan']);
  assert.deepEqual(field('Satuan tarif').findAllByType('option').map(n=>n.props.value),['RIT','SAK','TON']);
  assert.equal(field('Satuan tarif').props.value,'RIT');assert.equal(field('Satuan tarif').props.required,true);
  assert.deepEqual(field('Jenis muatan').findAllByType('option').filter(n=>n.props.value).map(n=>n.props.value),['RB','RBS','RK','TONASE']);
  assert.equal(field('Jenis muatan').props.value,'RB');
  assert.equal(field('Tujuan').props.maxLength,200);assert.equal(field('Catatan').props.required,undefined);
  assert.equal(field('Harga').props.type,'text','live Rupiah is a text input, not an unformatted number input');
  assert.equal(field('Harga').props.inputMode,'decimal');
  await change('Harga','1500000');assert.equal(field('Harga').props.value,'Rp 1.500.000','typing formats price immediately');
  await change('Harga','');assert.equal(field('Harga').props.value,'','price can be cleared');
  await change('Harga','57.23');assert.equal(field('Harga').props.value,'Rp 57,23','raw dot-decimal programmatic setters remain supported');
  await change('Harga','');
  await submit();assert.equal(writes.length,['RB','RBS','RK','TONASE'].indexOf(cargo),'empty form cannot write');
  await change('Tujuan','Test '+cargo);await change('Harga','1500.25');await change('Jenis muatan',cargo);assert.equal(field('Satuan tarif').props.value,'RIT','cargo changes never silently change the independent unit');await change('Satuan tarif','SAK');await change('Catatan','Note '+cargo);await submit();
  const {url,body}=writes.at(-1);assert.equal(url,'/jpt-tariffs');
  assert.deepEqual(body,{category:'OTHER',description:'Test '+cargo,routeDestination:'Test '+cargo,unitPrice:'1500.25',cargoType:cargo,notes:'Note '+cargo,unit:'SAK',currency:'IDR',vatIncluded:false,vatRate:null,rateType:null,enabled:true,confirmationRequired:false,effectiveFrom:null,effectiveTo:null});
  assert(!('code' in body));assert.equal(saved,writes.length);
  await submit();assert.equal(saved,writes.length,'committed submit cannot repeat');
 }
 console.log('PASS shipping route create: exact five fields, RB/RBS/RK/TONASE payloads with selected SAK, independent unit, no wage rateType/code, empty/duplicate guards');
 await mount({cargoType:'TONASE'});assert.equal(field('Satuan tarif').props.value,'TON','new legacy TONASE preset defaults to TON');
 await change('Tujuan','Required unit');await change('Harga','100');
 for(const invalid of ['', 'CONTAINER', 'BL']){const before=writes.length;await change('Satuan tarif',invalid);await submit();assert.equal(writes.length,before,'new rows require an allowed explicit unit');}
 await mount(undefined,'en');assert.deepEqual(mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)).map(n=>n.props['aria-label']),['Destination','Price','Cargo type','Tariff unit','Notes']);
 for(const [input,display,payload] of [['Rp 1.500.000,25','Rp 1.500.000,25','1500000.25'],['9007199254740993.12','Rp 9.007.199.254.740.993,12','9007199254740993.12'],['0','Rp 0','0'],['57,','Rp 57,','57']]){
  await mount();await change('Tujuan','Exact money');await change('Harga',input);assert.equal(field('Harga').props.value,display);await submit();assert.equal(writes.at(-1).body.unitPrice,payload);
 }
 await mount();await change('Tujuan','Validation');await change('Harga','57.23');
 for(const invalid of ['-1','1e3','1,234','Infinity']){await change('Harga',invalid);assert.equal(field('Harga').props.value,'Rp 57,23','invalid input is rejected without weakening price validation');}
 await change('Harga','');const countBeforeClear=writes.length;await submit();assert.equal(writes.length,countBeforeClear,'cleared price cannot save');
 console.log('PASS exact large decimal/zero/grouped paste/trailing decimal payloads and negative/exponent/max-two/clear validation');
 const legacy={id:'legacy',version:8,code:'OLD-CODE',description:'Historical service name',category:'HANDLING',routeDestination:'Old destination',cargoType:'Colly / arbitrary',notes:'Historical notes',unitPrice:'2300.75',size:'40',rateType:null,routeOrigin:'Old origin',routeId:'route-id',operatingCostTypeId:'cost-id',ownershipType:'VENDOR',vehicleNumber:null,carrierName:'Legacy carrier',unit:'CONTAINER',currency:'IDR',vatIncluded:true,vatRate:'1.1',enabled:false,confirmationRequired:true,effectiveFrom:'2026-01-05T00:00:00.000Z',effectiveTo:'2099-12-31T00:00:00.000Z',createdAt:'2020-01-01',route:{name:'Linked route'}};
 for(const language of ['id','en']){
  for(const category of ['HANDLING','DRIVER_BON']){
   await mount({...legacy,category},language);
   assert(text(mounted.toJSON()).includes(language==='en'?'Legacy tariff: the original category is preserved. Changing cargo type or unit does not change its tariff category or wage history.':'Tarif historis: kategori asal tetap dipertahankan. Mengubah jenis muatan atau satuan tidak mengubah kategori tarif maupun riwayat upah.'),'legacy instructions preserve category and historical wages without calling service revenue wages');
   assert(!/not a driver wage rate|bukan tarif upah sopir|convert it into wages|mengubahnya menjadi upah/.test(text(mounted.toJSON())),'legacy guidance never reinterprets the tariff economic purpose');
   await submit();assert.equal(writes.at(-1).body.category,category,'historical DRIVER_BON and service categories retain their original meaning after save');
  }
 }
 await mount(legacy);
 assert.equal(field('Tujuan').props.value,'Old destination','edit uses stored destination');
 assert.equal(field('Jenis muatan').props.value,'','unknown legacy cargo has no silently selected RB');
 assert(text(mounted.toJSON()).includes('Colly / arbitrary'),'legacy cargo preservation hint shows exact old value');
 assert.deepEqual(field('Jenis muatan').findAllByType('option').filter(n=>n.props.value).map(n=>n.props.value),['RB','RBS','RK','TONASE']);
 await change('Tujuan','New destination');await change('Harga','2400');await change('Catatan','Edited notes');await submit();
 const expected={...legacy,routeDestination:'New destination',unitPrice:'2400',notes:'Edited notes'};delete expected.id;delete expected.createdAt;delete expected.route;
 assert.equal(writes.at(-1).url,'/jpt-tariffs/legacy');assert.deepEqual(writes.at(-1).body,expected,'unrelated edit preserves all hidden historical metadata without sending read-only relations');
 await mount({...legacy,...writes.at(-1).body});await submit();assert.deepEqual(writes.at(-1).body,expected,'save reload save preserves arbitrary cargo and hidden metadata');
 await mount({...legacy,description:'Old destination',cargoType:'RB'});await change('Tujuan','Renamed destination');await change('Jenis muatan','TONASE');await submit();
 assert.equal(writes.at(-1).body.description,'Renamed destination','description following destination is renamed together');assert.equal(writes.at(-1).body.cargoType,'TONASE');assert.equal(writes.at(-1).body.unit,'CONTAINER','legacy unit remains unchanged on a cargo edit');
 await mount(legacy);assert.equal(field('Satuan tarif').props.value,'','legacy unit has a preservation choice, not a silent replacement');assert(text(mounted.toJSON()).includes('CONTAINER'));
 await change('Satuan tarif','SAK');await submit();assert.equal(writes.at(-1).body.unit,'SAK');assert.equal(writes.at(-1).body.category,'HANDLING','explicit unit change never recategorizes');assert.equal(writes.at(-1).body.cargoType,legacy.cargoType);
 for(const unit of [null,undefined,'TON','RIT','SAK']){await mount({...legacy,unit,cargoType:'TONASE'});await change('Catatan','Unit preservation');await submit();assert.equal(writes.at(-1).body.unit,unit,'unrelated edits preserve original unit including null/missing');}
 console.log('PASS shipping route edit: unknown cargo preservation, explicit unit replacement, exact legacy scopes/code/category/unit/VAT/dates/version, save reload save');
 const noDestination={...legacy,routeDestination:null,cargoType:null,notes:null};
 await mount(noDestination);assert.equal(field('Tujuan').props.value,'Linked route');await change('Harga','2600');await submit();
 assert.equal(writes.at(-1).body.routeDestination,null,'editing only price must not backfill a missing historical route destination');assert.equal(writes.at(-1).body.cargoType,null);assert.equal(writes.at(-1).body.notes,null);
 console.log('PASS historical missing destination, cargo and notes retain null on unrelated edits');
 let attempts=0;api.post=async()=>{attempts++;if(attempts===1)throw {response:{data:{message:'TEST stale/error'}}};return {data:{}};};
 await mount();await change('Tujuan','Retry destination');await change('Harga','100');await submit();
 assert(text(mounted.toJSON()).includes('TEST stale/error'));assert.equal(field('Tujuan').props.value,'Retry destination');assert(!mounted.root.findByType('fieldset').props.disabled);
 await submit();assert.equal(attempts,2);assert(mounted.root.findByType('fieldset').props.disabled);
 let concurrentWrites=0,finishSave;api.post=()=>{concurrentWrites++;return new Promise(resolve=>{finishSave=resolve;});};
 await mount();await change('Tujuan','Double activation');await change('Harga','100');
 await act(async()=>{const save=mounted.root.findByType('form').props.onSubmit;const first=save({preventDefault(){}}),second=save({preventDefault(){}});assert.equal(concurrentWrites,1,'same-render double submit has exactly one POST');finishSave({data:{}});await Promise.all([first,second]);});
 let committedWrites=0;api.post=async()=>{committedWrites++;return {data:{}};};
 await mount(undefined,'id',async()=>{throw Error('TEST parent refresh failure');});await change('Tujuan','Committed');await change('Harga','100');await submit();await submit();assert.equal(committedWrites,1,'failed parent refresh after a committed save never repeats POST');assert(text(mounted.toJSON()).includes('TEST parent refresh failure'));
 console.log('PASS save failure retains input for retry; committed save locks repeat POST after callback failure');
 // Catalog fixtures exercise the real page and details, without HTTP or a database.
 const {default:Catalog}=await server.ssrLoadModule('/src/pages/BL/JPTTariffs.jsx');
 const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {DataTable,DetailModal}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');

 Object.assign(document,{body:{style:{}},getElementById:()=>null,addEventListener(){},removeEventListener(){},querySelectorAll:()=>[]});
 let userId='catalog-admin';
 localStorage.getItem=key=>key==='scmu_user'?JSON.stringify({id:userId,role:'ADMIN'}):null;
 const fixture=[{id:'revenue-sak',version:3,category:'OTHER',description:'Driver district',cargoType:'RB',unit:'SAK',unitPrice:'1500000.25',enabled:true,confirmationRequired:false},{id:'legacy-service',version:2,category:'HANDLING',description:'Legacy district',cargoType:'TONASE',unit:'CONTAINER',unitPrice:'2200',enabled:true},{id:'separate-driver',category:'DRIVER_BON',description:'Separate driver cost'},{id:'separate-cost',category:'OPERATING_COST',description:'Separate operating cost'}];
 api.get=async url=>{assert(['/jpt-tariffs','/routes?limit=200&active=all'].includes(url));return {data:{data:url==='/jpt-tariffs'?fixture:[]}};};
 api.post=api.put=async()=>{throw Error('Catalog read/detail checks must not write');};
 for(const language of ['id','en']){
  await act(async()=>mounted.unmount());
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(AuthProvider,null,React.createElement(Catalog))));});
  const table=mounted.root.findByType(DataTable),unitLabel=language==='en'?'Tariff unit':'Satuan tarif';
  assert.deepEqual(table.props.rows.map(row=>row.id),['revenue-sak','legacy-service'],'cost menu categories remain separate, historical categories stay visible');
  assert.deepEqual(table.props.columns.filter(column=>column.key!=='actions').map(column=>column.label),language==='en'?['Destination','Price','Cargo type','Tariff unit','Notes']:['Tujuan','Harga','Jenis muatan','Satuan tarif','Catatan']);
  assert(text(mounted.toJSON()).includes(language==='en'?'Company service revenue tariffs by region, cargo type and tariff unit; not driver wages or operating expenses.':'Tarif pendapatan layanan perusahaan berdasarkan wilayah, jenis muatan, dan satuan tarif; bukan upah sopir atau biaya operasional.'),'catalog explicitly identifies company service revenue, separate from payroll and operating costs');
  assert(!/Driver wages paid by|company to driver|Upah sopir yang dibayar|perusahaan kepada sopir/.test(text(mounted.toJSON())),'catalog never instructs treating customer prices as company-paid driver wages');
  assert.equal(table.props.columns.find(column=>column.key==='unit').render(fixture[0]),'SAK');
  assert.equal(table.props.columns.find(column=>column.key==='unit').render(fixture[1]),'CONTAINER','legacy units display verbatim');
  assert(table.props.mobileCards,'mobile cards remain enabled');
  const legacyText=language==='en'?'Legacy tariff — original category preserved':'Tarif historis — kategori asal dipertahankan';
  const legacyCell=create(table.props.columns.find(column=>column.key==='routeDestination').render(fixture[1]));
  assert(text(legacyCell.toJSON()).includes(legacyText),'historical service rows retain their category label');legacyCell.unmount();
  await act(async()=>table.props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='view').onClick(fixture[1]));
  assert(text(mounted.root.findByType(DetailModal)).includes(legacyText),'legacy details do not misrepresent service prices as wages');
  await act(async()=>mounted.root.findByType(DetailModal).props.onClose());
  await act(async()=>table.props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='view').onClick(fixture[0]));
  const details=mounted.root.findByType(DetailModal);
  assert(details.findAllByType('dt').some(node=>text(node)===unitLabel),'detail displays tariff unit');
  assert(details.findAllByType('dd').some(node=>text(node)==='SAK'));
  assert.equal(details.props.title,language==='en'?'Company service revenue':'Pendapatan layanan perusahaan','current shipping-route details identify service revenue, not wages');
  assert(!/Driver wages|Upah sopir|not a driver wage rate|bukan tarif upah sopir/.test(text(details)),'read-only revenue detail never labels the price as driver wages');
  await act(async()=>details.props.onClose());
 }
 console.log('PASS ID/EN company service revenue catalog headers/details, selected and legacy units, separate payroll/cost categories and read-only preview');
 // Permanent deletion uses mounted production handlers and a persisted in-memory boundary.
 const route={...fixture[0],description:'Permanent destination'},draft={...fixture[1],enabled:false,confirmationRequired:true};
 let persisted,deleteCalls,readFailure=false,deleteFailure=null,finishDelete;
 const mountCatalog=async(language='id')=>{
  if(mounted)await act(async()=>mounted.unmount());
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(AuthProvider,null,React.createElement(Catalog))));});
 };
 const resetDeletion=()=>{
  userId+='-next';
  persisted=structuredClone([route,draft]);deleteCalls=[];readFailure=false;deleteFailure=null;
  api.get=async url=>{if(url.startsWith('/routes'))return {data:{data:[]}};assert.equal(url,'/jpt-tariffs');if(readFailure)throw Error('TEST reload failed');return {data:{data:structuredClone(persisted)}};};
  api.delete=async(url,config)=>{deleteCalls.push({url,body:structuredClone(config.data)});if(deleteFailure)throw deleteFailure;persisted=persisted.filter(row=>url!=='/jpt-tariffs/'+row.id);return {data:{id:url.split('/').at(-1),deleted:true}};};
 };
 const table=()=>mounted.root.findByType(DataTable);
 const ids=()=>table().props.rows.map(row=>row.id);
 const openDelete=async()=>act(async()=>table().props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='delete').onClick(table().props.rows.find(row=>row.id===route.id)));
 const modalButton=label=>mounted.root.findByType(DetailModal).findAll(n=>n.type==='button'&&text(n)===label)[0];
 const refresh=()=>mounted.root.findAll(n=>n.type==='button'&&['Refresh','Muat ulang'].includes(text(n)))[0];
 for(const language of ['id','en']){
  resetDeletion();await mountCatalog(language);await openDelete();
  const message=language==='en'?'This shipping route tariff will be permanently deleted. This cannot be undone. Saved transactions and financial history are preserved.':'Tarif rute pengiriman ini akan dihapus permanen. Tindakan ini tidak dapat dibatalkan. Transaksi tersimpan dan riwayat keuangan tetap dipertahankan.';
  assert(text(mounted.root.findByType(DetailModal)).includes(message),'permanent confirmation explicitly explains irreversibility and preserved financial history in '+language);
  assert(!/deactivated|dinonaktifkan/.test(text(mounted.root.findByType(DetailModal))));
  assert.equal(deleteCalls.length,0);await act(async()=>modalButton(language==='en'?'Cancel':'Batal').props.onClick());assert.equal(deleteCalls.length,0,'cancel sends no request');assert(ids().includes(route.id));
  await openDelete();await act(async()=>modalButton(language==='en'?'Confirm':'Konfirmasi').props.onClick());
  assert.deepEqual(deleteCalls,[{url:'/jpt-tariffs/'+route.id,body:{version:route.version}}]);assert(!ids().includes(route.id),'successful delete removes exact row');assert(ids().includes(draft.id),'unrelated disabled draft remains');
  assert(text(mounted.toJSON()).includes(language==='en'?'Draft / disabled':'Draf / nonaktif'),'legitimate draft state stays visible');
  await act(async()=>refresh().props.onClick());assert(!ids().includes(route.id),'deleted row stays absent after refresh');await mountCatalog(language);assert(!ids().includes(route.id),'persisted deletion survives remount');
 }
 console.log('PASS permanent deletion ID/EN confirmation, cancel, exact versioned DELETE, no inactive transition, reload/remount and unrelated draft retention');
 resetDeletion();await mountCatalog();await openDelete();deleteFailure={response:{status:409,data:{message:'TEST financial history prevents deletion'}}};
 await act(async()=>modalButton('Konfirmasi').props.onClick());assert(ids().includes(route.id));assert(text(mounted.root.findByType(DetailModal)).includes('TEST financial history prevents deletion'),'server conflict remains visible and row preserved');
 resetDeletion();await mountCatalog();await openDelete();
 api.delete=(url,config)=>{deleteCalls.push({url,body:config.data});return new Promise(resolve=>{finishDelete=()=>{persisted=persisted.filter(row=>row.id!==route.id);resolve({data:{id:route.id,deleted:true}});};});};
 await act(async()=>{const remove=modalButton('Konfirmasi').props.onClick;const first=remove(),second=remove();assert.equal(deleteCalls.length,1,'same-render double confirmation cannot duplicate DELETE');finishDelete();await Promise.all([first,second]);});
 console.log('PASS server 409 visible with retained row and synchronous duplicate confirmation guard');
 resetDeletion();await mountCatalog();await openDelete();readFailure=true;
 await act(async()=>modalButton('Konfirmasi').props.onClick());assert(!ids().includes(route.id),'failed post-delete reload cannot restore a ghost row');assert(text(mounted.toJSON()).includes('TEST reload failed'));
 readFailure=false;await act(async()=>refresh().props.onClick());assert(!ids().includes(route.id));assert.equal(deleteCalls.length,1,'read recovery never repeats committed DELETE');
 for(const committed of [false,true]){
  resetDeletion();await mountCatalog();await openDelete();
  api.delete=async(url,config)=>{deleteCalls.push({url,body:config.data});if(committed)persisted=persisted.filter(row=>row.id!==route.id);throw Error('TEST connection lost');};
  await act(async()=>modalButton('Konfirmasi').props.onClick());
  assert(text(mounted.toJSON()).includes('Status penghapusan belum dapat dipastikan. Muat ulang hanya memeriksa status. Perubahan tetap dikunci selama rute masih ada; jangan ulangi penghapusan. Jika rute tetap ada, hubungi administrator.'),'uncertain outcome explains present-row lock and GET-only recovery');
  assert.equal(mounted.root.findAllByType(DetailModal).length,0,'uncertain request cannot be blindly reconfirmed');
  assert(table().props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='delete').disabled(),'mutations locked until readback');
  readFailure=true;await act(async()=>refresh().props.onClick());assert.equal(deleteCalls.length,1);assert(table().props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='delete').disabled());
  readFailure=false;await act(async()=>refresh().props.onClick());assert.equal(deleteCalls.length,1,'recovery performs GET only');
  assert.equal(table().props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='delete').disabled(),!committed,'present row cannot prove an in-flight DELETE failed; only absence unlocks');
 }
 console.log('PASS failed reload has no ghost; uncommitted outcomes remain safely pending and absence alone recovers GET-only');
 // Axios can time out before a transaction commits. A present GET is NOT failure proof.
 resetDeletion();await mountCatalog();await openDelete();
 let timeout;
 api.delete=(url,config)=>{deleteCalls.push({url,body:config.data});return new Promise((resolve,reject)=>{timeout=()=>reject(Object.assign(Error('TEST timeout before commit'),{code:'ECONNABORTED'}));});};
 let timedOut;
 await act(async()=>{timedOut=modalButton('Konfirmasi').props.onClick();});
 await act(async()=>{timeout();await timedOut;});
 await act(async()=>refresh().props.onClick());
 assert(table().props.columns.find(column=>column.key==='actions').items.find(item=>item.key==='delete').disabled(),'deferred DELETE timeout -> GET still sees exact row -> mutations MUST remain locked');
 persisted=persisted.filter(row=>row.id!==route.id);
 await act(async()=>refresh().props.onClick());assert.equal(deleteCalls.length,1,'late commit then absence recovers without another DELETE');
 resetDeletion();await mountCatalog();await openDelete();
 let rejectDelete;
 api.delete=(url,config)=>{deleteCalls.push({url,body:config.data});return new Promise((resolve,reject)=>{rejectDelete=reject;});};
 let pendingDelete;
 await act(async()=>{pendingDelete=modalButton('Konfirmasi').props.onClick();});
 const persistedPending=[...sessionValues.values()].map(value=>JSON.parse(value)).find(value=>value.id===route.id);
 assert.equal(persistedPending?.version,route.version,'exact ID/version is persisted BEFORE the DELETE settles');
 await mountCatalog();
 const mutationsLocked=()=>table().props.columns.find(column=>column.key==='actions').items.filter(item=>['edit','delete'].includes(item.key)).every(item=>item.disabled());
 assert(mutationsLocked(),'remount during pending DELETE stays locked');
 await act(async()=>refresh().props.onClick());assert(mutationsLocked(),'GET before completion sees the row and stays locked');assert.equal(deleteCalls.length,1);
 await act(async()=>{rejectDelete(Object.assign(Error('TEST timeout before commit'),{code:'ECONNABORTED'}));await pendingDelete;});
 await mountCatalog();assert(mutationsLocked(),'uncertain outcome survives a second remount');
 await act(async()=>refresh().props.onClick());assert(mutationsLocked(),'timeout then present GET must not enable a duplicate DELETE');
 assert.equal(deleteCalls.length,1,'pending/remount/uncertain recovery never retries DELETE');
 persisted=persisted.filter(row=>row.id!==route.id); // late server-side commit, NOT a second request
 await act(async()=>refresh().props.onClick());assert(!mutationsLocked(),'complete absence readback finally unlocks');assert(!ids().includes(route.id));assert.equal(deleteCalls.length,1);
 console.log('PASS deferred timeout/read-before-commit race, persisted pending ID/version, pending/uncertain remount and late-commit GET-only recovery');
 // A fresh module simulates document reload (no in-memory guard survives).
 const freshGuard=()=>import(new URL('../frontend/src/pages/BL/shippingRouteDeletion.mjs?test='+crypto.randomUUID(),import.meta.url));
 const guard=await freshGuard();
 const reloadScope='TEST-reload',pending=guard.beginDeletion(reloadScope,route);
 assert(pending);assert.equal(guard.beginDeletion(reloadScope,route),null,'synchronous pending guard forbids a second operation');
 const reloaded=await freshGuard();
 assert.deepEqual(reloaded.deletionState(reloadScope).pending,pending,'reload hydrates exact pending operation from session storage');
 assert.equal(reloaded.beginDeletion(reloadScope,route),null,'reload never repeats pending DELETE');
 assert.equal(reloaded.deletionState('TEST-other-account').pending,null,'accounts have independent pending scopes');
 assert(reloaded.finishDeletion(reloadScope,pending));
 const successor=reloaded.beginDeletion(reloadScope,draft);
 assert.equal(reloaded.finishDeletion(reloadScope,pending,true),false,'stale DELETE callback cannot clear successor');
 assert.equal(reloaded.deletionState(reloadScope).pending.token,successor.token);
 for(const malformed of ['{','null','{}',JSON.stringify({schema:1,id:route.id,version:'3',token:'bad'})]){
  const scope='malformed-'+crypto.randomUUID();sessionStorage.setItem(guard.deletionStorageKey(scope),malformed);
  assert((await freshGuard()).deletionState(scope).pending?.blocked,'malformed persisted guard must fail closed: '+malformed);
 }
 const setSession=sessionStorage.setItem;
 sessionStorage.setItem=()=>{throw Error('TEST storage blocked');};
 const noStorage=await freshGuard();assert.equal(noStorage.beginDeletion('TEST-unavailable',route),null);assert(noStorage.deletionState('TEST-unavailable').pending.blocked,'storage failure blocks BEFORE any dispatch');sessionStorage.setItem=setSession;
 for(const payload of [{data:[],total:1},{data:[],page:2},{data:[],hasMore:true},{data:[],has_more:true},{data:[{}]},{data:[route,route]}])assert(!guard.completeTariffList(payload),'partial/malformed lists never prove absence');
 assert(guard.completeTariffList({data:[]}));assert(guard.completeTariffList({data:[draft],total:1,page:1}));
 resetDeletion();await mountCatalog();await openDelete();api.delete=async(url,config)=>{deleteCalls.push({url,body:config.data});return {data:{id:'wrong-id',deleted:true}};};
 await act(async()=>modalButton('Konfirmasi').props.onClick());assert(mutationsLocked(),'invalid success receipt is uncertain, never a tombstone');
 console.log('PASS fresh-module reload, account scopes, malformed/unavailable storage fail-closed, stale callback ownership, complete-list checks and validated receipt');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();}
