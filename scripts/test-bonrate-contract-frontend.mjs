import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite'),ReactDOM=require('react-dom');
const portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:k=>k==='scmu_user'?JSON.stringify({role:'ADMIN'}):null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({root:fileURLToPath(new URL('../frontend/',import.meta.url)),envFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});let mounted;
const text=n=>typeof n==='string'?n:(n?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx'),{default:api}=await server.ssrLoadModule('/src/api/client.js');
 const {default:Editor}=await server.ssrLoadModule('/src/pages/BL/DriverDeliveriesEditor.jsx');
 const {DataTable}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 for(const scope of ['bill','journey'])for(const language of ['id','en']){
  const en=language==='en',label=(id,english)=>en?english:id;
  const {default:Manager}=await server.ssrLoadModule(scope==='bill'?'/src/pages/BL/BillDriverOperations.jsx':'/src/pages/Shipments/DriverOperations.jsx');
  const base=scope==='bill'?'/bl-register/a/driver-operations':'/journeys/j/driver-operations',bill={id:'a',billNumber:'BL-A',journeyId:'j'};
  const data={version:1,works:[],bills:[bill],containers:[{number:'C1',billIds:['a'],size:'20'},{number:'C2',billIds:['a'],size:'40'}],files:[],budgets:[],quotaRequests:[],recaps:[],legacy:[],legacyReviewed:true},calls=[];
  const internalCompany={companyId:'company-own',companyEligible:true,companyIsInternal:true,companyIsActive:true},vendorCompany={companyId:'company-vendor',companyEligible:true,companyIsInternal:false,companyIsActive:true};
  api.get=async url=>({data:url===base?structuredClone(data):url==='/journeys/driver-options'?{drivers:[{id:'internal',name:'Internal Driver',employmentType:'INTERNAL',isActive:true,...internalCompany},{id:'vendor',name:'Vendor Driver',employmentType:'VENDOR',isActive:true,...vendorCompany},{id:'inactive',name:'Inactive Driver',employmentType:'INTERNAL',isActive:false,...internalCompany},{id:'unknown',name:'Unclassified',employmentType:null}],vehicles:[{id:'own',registrationNo:'PA OWN',ownershipType:'OWN',isActive:true,...internalCompany},{id:'vendor-vehicle',registrationNo:'PA VENDOR',ownershipType:'VENDOR',isActive:true,...vendorCompany}]}:url.endsWith('/payments')?[]:{data:[]}});
  const write=async(url,body)=>{if(url.endsWith('/wages/preview'))return {data:{economicPurpose:body.work.economicPurpose,...{[body.work.economicPurpose==='OPERATIONAL_EXPENSE'?'expenseSnapshot':body.work.economicPurpose==='COMPANY_REVENUE'?'revenueSnapshot':'wageSnapshot']:{pricingStatus:'UNPRICED',pricingReason:'NO_MATCHING_TARIFF'}}}};calls.push({url,body});data.version++;data.works=[{...body.work,id:'w',number:'BON-ONE',status:'DRAFT'}];return {data:{}};};api.post=write;api.put=write;
  const render=()=>React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,React.createElement(Manager,scope==='bill'?{bill}:{journey:{id:'j',bills:[bill]}}))));
  await act(async()=>{mounted=create(render());});
  const button=name=>mounted.root.findAllByType('button').find(n=>text(n).trim()===name),input=name=>mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)&&n.props['aria-label']===name)[0];
  const set=(id,english,value)=>act(async()=>input(label(id,english)).props.onChange({target:{value}}));
  const open=()=>act(async()=>button(label('Catat Bonrate','Record Bonrate')).props.onClick());
  const submit=()=>act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
  for(const rateType of ['RB','RK','TONASE','RBS']){
   await open();assert.equal(input(label('Jenis trucking','Trucking type')).props.value,'');assert(input(label('Jenis trucking','Trucking type')).props.required);
   assert.deepEqual(input(label('Jenis trucking','Trucking type')).findAllByType('option').map(text),en?['Not selected','Internal trucking','External trucking']:['Belum dipilih','Trucking dalam','Trucking luar']);
   assert(!input(label('Jenis perhitungan upah','Wage calculation type')),'new work does not describe company revenue as wages');
   assert(input(label('Jenis perhitungan biaya operasional','Operational expense calculation type')),'new-work calculation input uses operational-expense wording');
   await set('Jenis perhitungan biaya operasional','Operational expense calculation type',rateType);
   assert(!input(label('Satuan tarif','Rate unit')));assert(!input(label('Jumlah rit','Trips')));
   const dialog=mounted.root.find(n=>n.props.role==='dialog');assert.equal(dialog.findAll(n=>n.props['data-driver-wage-summary']!==undefined).length,0);
   assert(!text(dialog).includes(label('Upah sopir','Driver wage')));
   await set('Jenis trucking','Trucking type','INTERNAL');
   assert(!input(label('Nama sopir','Driver name')),'internal forbids manual driver identity');
   const drivers=input(label('Pilih sopir master','Select master driver'));
   assert(drivers.props.required);assert.deepEqual(drivers.findAllByType('option').map(n=>n.props.value),['','internal']);
   assert(!input(label('Pilih kendaraan master','Select master vehicle')).findAllByType('option').some(n=>n.props.value==='vendor-vehicle'));
   if(scope==='journey')await set('Nomor B/L','B/L number','a');
   for(const number of ['C1','C2']){const c=input(label('Kontainer','Containers')+' '+number);if(!c.props.checked)await act(async()=>c.props.onChange({target:{checked:true}}));}
   await act(async()=>mounted.root.findByType(Editor).props.onChange([{billId:'a',containerNumber:'C1',recipient:'Receiver',receivedDate:'2026-01-01',items:[{owner:'Owner',label:'Rice',packaging:'SAK',quantity:20}]}]));
   await submit();assert(!calls.some(c=>c.body.work?.rateType===rateType),'missing internal master is rejected at mutation boundary');
   await set('Pilih sopir master','Select master driver','internal');
   await submit();assert(!calls.some(c=>c.body.work?.rateType===rateType),'missing internal vehicle is rejected at mutation boundary');
   assert(!input(label('Nomor plat','Registration number')),'internal has no manual plate');
   await set('Pilih kendaraan master','Select master vehicle','own');
   assert.equal(input(label('Nomor plat','Registration number')).props.value,'PA OWN');assert.equal(input(label('Nomor plat','Registration number')).props.readOnly,true);assert(!input(label('Nomor plat','Registration number')).props.onChange);
   if(rateType==='TONASE'){
    assert(input(label('Berat total (ton)','Total weight (tonnes)')));
    await set('Berat total (ton)','Total weight (tonnes)','1.23456789');
   }else assert(!input(label('Berat total (ton)','Total weight (tonnes)')));
   await submit();const saved=calls.at(-1).body.work;
   assert.equal(saved.economicPurpose,'OPERATIONAL_EXPENSE');assert.equal(saved.truckingType,'INTERNAL');assert.equal(saved.driverId,'internal');assert.equal(saved.driverName,'Internal Driver');assert.equal(saved.wageUnit,rateType==='TONASE'?'TON':'RIT');assert.equal(saved.tripCount,1);assert.deepEqual(saved.containerNumbers,['C1','C2']);
   for(const field of ['expenseSnapshot','revenueSnapshot','wageSnapshot'])assert(!Object.hasOwn(saved,field));
   if(rateType==='TONASE')assert.equal(saved.actualWeightKg,'1234.56789');
   assert(!('_originalRateType' in saved));assert(!('_actualWeightTon' in saved));
   assert(text(mounted.toJSON()).includes(label('Biaya operasional','Operational expense')),'expense summary retained outside editor');
   assert(text(mounted.toJSON()).includes(label('Biaya / nilai historis','Expense / historical value')),'mixed-purpose table header includes expense without reclassifying history');
   assert(!mounted.root.findAll(n=>n.props['data-driver-wage-summary']!==undefined).some(n=>text(n).includes(label('Upah sopir','Driver wage'))),'company rows do not display historical wage labels');
   await act(async()=>button(label('Ubah','Edit')).props.onClick());
   assert(text(mounted.root.find(n=>n.props.role==='dialog')).startsWith(label('Ubah bonrate','Edit bonrate')),'company work uses a neutral edit title');
   assert(input(label('Jenis perhitungan biaya operasional','Operational expense calculation type')),'persisted expense work keeps the expense label');
   await act(async()=>button(label('Tutup','Close')).props.onClick());
  }
  await open();await set('Jenis trucking','Trucking type','EXTERNAL');
  assert.deepEqual(input(label('Pilih sopir master','Select master driver')).findAllByType('option').map(n=>n.props.value),['','vendor']);
  assert(input(label('Nama sopir','Driver name')));await set('Nama sopir','Driver name','Manual Vendor');
  await set('Pilih sopir master','Select master driver','vendor');assert(!input(label('Nama sopir','Driver name')));
  await set('Pilih sopir master','Select master driver','');assert.equal(input(label('Nama sopir','Driver name')).props.value,'Vendor Driver');
  await act(async()=>button(label('Tutup','Close')).props.onClick());
  // Load an actually historical row, not a new row with a forged unit.
  await act(async()=>mounted.unmount());
  data.works=[{id:'legacy',number:'BON-OLD',status:'DRAFT',rateType:'RB',wageUnit:'SAK',tripCount:7,actualWeightKg:'2500.50',driverName:'Old manual',vehicleNumber:'OLD PLATE',billId:'a',containerNumber:'C1',containerNumbers:['C1'],deliveries:[{billId:'a',containerNumber:'C1',recipient:'Receiver',receivedDate:'2026-01-01',items:[{owner:'Owner',goodsType:'Rice',collyType:'SAK',collyCount:2}]}]}];
  await act(async()=>{mounted=create(render());});await act(async()=>button(label('Ubah','Edit')).props.onClick());
  assert(!input(label('Jenis perhitungan upah','Wage calculation type')),'historical wage calculation is no longer an active input');
  assert(text(mounted.root.find(n=>n.props.role==='dialog')).includes(label('Upah sopir','Driver wage')),'historical wage summary keeps its original meaning');
  assert(!input(label('Jenis perhitungan layanan','Service calculation type')),'historical work is not relabelled as company revenue');
  assert(!input(label('Nama sopir','Driver name'))&&!input(label('Pilih sopir master','Select master driver')),'historical unclassified identity stays read-only until trucking type is chosen');assert(text(mounted.root.find(n=>n.props.role==='dialog')).includes('Old manual'));assert(text(mounted.root.find(n=>n.props.role==='dialog')).includes('OLD PLATE'));assert.equal(input(label('Jenis trucking','Trucking type')).props.required,false);
  await set('Catatan','Notes','Unrelated edit');await submit();assert.equal(calls.at(-1).body.work.wageUnit,'SAK');assert.equal(calls.at(-1).body.work.tripCount,7);assert.equal(calls.at(-1).body.work.actualWeightKg,'2500.50');assert.equal(calls.at(-1).body.work.truckingType,undefined);assert.equal(calls.at(-1).body.work.driverId,undefined);
  assert.equal(calls.at(-1).body.work.driverName,'Old manual');assert.equal(calls.at(-1).body.work.vehicleNumber,'OLD PLATE','unrelated save preserves both historical identities');
  assert.equal(calls.at(-1).body.work.economicPurpose,undefined,'historical work remains unclassified rather than converted to revenue');
  assert.equal(calls.at(-1).body.work.rateType,'RB','unrelated save preserves the exact historical calculation type');
  await act(async()=>button(label('Ubah','Edit')).props.onClick());assert(!input(label('Berat total (ton)','Total weight (tonnes)')),'historical wage inputs are retired, not changed');await act(async()=>button(label('Tutup','Close')).props.onClick());
  await act(async()=>mounted.unmount());mounted=null;
  if(scope==='journey'){
   const companyWorks=[{id:'company-internal',number:'REVENUE-INTERNAL',economicPurpose:'COMPANY_REVENUE',status:'VERIFIED',driverId:'internal',driverName:'Internal Driver',driverEmploymentType:'INTERNAL',receivedDate:'2026-01-01'},{id:'company-pending',number:'REVENUE-PENDING',economicPurpose:'COMPANY_REVENUE',status:'VERIFIED',driverId:'pending',driverName:'Pending Driver',driverEmploymentType:'PENDING',receivedDate:'2026-01-01'},...['INTERNAL','PENDING'].map(driverEmploymentType=>({id:'expense-'+driverEmploymentType,number:'EXPENSE-'+driverEmploymentType,economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{pricingStatus:'UNPRICED',amount:null},status:'VERIFIED',driverId:'internal',driverEmploymentType,receivedDate:'2026-01-01'}))];
   data.works=companyWorks;
   await act(async()=>{mounted=create(render());});
   assert(!button(label('Rekap upah','Wage recaps'))&&!button(label('Buat rekap upah','Create wage recap')),'company revenue exposes no payroll workflow');
   await act(async()=>mounted.unmount());
   data.works=[...companyWorks,{id:'legacy-payroll',number:'LEGACY-PAYROLL',status:'VERIFIED',driverId:'legacy-driver',driverName:'Legacy Driver',driverEmploymentType:'INTERNAL',receivedDate:'2026-01-01'}];
   await act(async()=>{mounted=create(render());});
   assert(!button(label('Rekap upah','Wage recaps'))&&!button(label('Buat rekap upah','Create wage recap')),'legacy data cannot reactivate retired payroll');
   assert(!button(label('Jatah kontainer','Container quotas')),'quota workflow remains retired in both languages');
   assert(text(mounted.toJSON()).includes('LEGACY-PAYROLL'),'historical work itself remains visible');
   await act(async()=>mounted.unmount());mounted=null;
  }
  console.log('PASS latest bonrate mounted mutation contract '+scope+' '+language+' all four rates, internal/external scopes, exact kg, one multi-container rit, legacy preservation');
 }
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
