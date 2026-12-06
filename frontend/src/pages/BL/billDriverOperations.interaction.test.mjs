import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../../../package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener:()=>{},removeEventListener:()=>{}};
globalThis.localStorage={getItem:()=>null,setItem:()=>{}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener:()=>{},removeEventListener:()=>{}};
const server=await createServer({root:fileURLToPath(new URL('../../../',import.meta.url)),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:BillDriverOperations}=await server.ssrLoadModule('/src/pages/BL/BillDriverOperations.jsx');
 const {DataTable}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const base='/bl-register/a/driver-operations',calls=[];
 const data={version:1,journeyId:'j',containers:[{number:'C1',size:'20'},{number:'C2',size:'40'}],files:[{id:'proof',evidenceId:'proof',category:'POD',originalName:'Own receipt'}],works:[]};
 api.get=async url=>{calls.push(['get',url]);if(['/routes?limit=200','/goods?limit=200'].includes(url))return {data:{data:[]}};if(url==='/journeys/driver-options')return {data:{drivers:[{id:'d1',name:'Scoped Driver',employmentType:'INTERNAL',isActive:true,companyId:'company',companyEligible:true,companyIsInternal:true,companyIsActive:true}],vehicles:[{id:'v1',name:'PA 123',registrationNo:'PA 123',ownershipType:'OWN',isActive:true,companyId:'company',companyEligible:true,companyIsInternal:true,companyIsActive:true}]}};assert.equal(url,base,'main B/L must not fetch aggregate journey data');return {data:structuredClone(data)};};
 api.post=async(url,body)=>{calls.push(['post',url,body]);data.version++;if(url===base+'/works')data.works.push({...body.work,id:'new-work',number:'BON-OWN',status:'DRAFT'});if(url.endsWith('/status'))data.works[0].status=body.status;return {data:{id:'new-work'}};};
 api.put=async(url,body)=>{calls.push(['put',url,body]);data.version++;data.works[0]={...data.works[0],...body.work};return {data:data.works[0]};};
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(BillDriverOperations,{bill:{id:'a',journeyId:'j'},onChanged:async()=>{}}))));});
 const text=node=>typeof node==='string'?node:(node?.children||[]).map(text).join('');
 const button=label=>mounted.root.findAllByType('button').find(node=>text(node).trim()===label);
 assert(button('Catat Bonrate'),'selected B/L exposes create action');
 assert(!text(mounted.toJSON()).includes('Pengaturan lanjutan dan rekap gabungan'),'aggregate settings removed');
 const parentSection=mounted.root.find(node=>node.props['data-bill-driver-operations']);
 const parentText=text(parentSection);
 assert(parentText.includes('Belum ada pekerjaan sopir'));
 assert.equal(mounted.root.findAll(node=>node.props['data-driver-evidence-section']).length,0,'standalone evidence panel is removed');
 assert.equal(mounted.root.findAllByType('input').filter(n=>n.props.type==='file').length,0,'upload belongs inside handover only');
 assert(!parentText.includes('Own receipt'),'stored attachments are not a standalone list');
 await act(async()=>button('Catat Bonrate').props.onClick());
 const input=label=>mounted.root.findAll(node=>['input','select','textarea'].includes(node.type)&&node.props['aria-label']===label)[0];
 assert.equal(input('Nomor B/L'),undefined,'B/L ownership cannot be reassigned in scoped editor');
 const containers=mounted.root.findAllByType('input').filter(n=>n.props.type==='checkbox'&&n.props['aria-label']?.startsWith('Kontainer '));assert.equal(containers.length,2,'parent native multi-container choices');
 await act(async()=>containers[0].props.onChange({target:{checked:true}}));
 await act(async()=>containers[1].props.onChange({target:{checked:true}}));
 await act(async()=>input('Jenis trucking').props.onChange({target:{value:'INTERNAL'}}));
 assert(mounted.root.findAllByType('input').filter(n=>n.props.type==='checkbox'&&n.props['aria-label']?.startsWith('Kontainer ')).every(n=>n.props.checked),'fixture explicitly selects both owned containers');
 assert(!input('Tujuan pengantaran'),'post-delivery destination retired without clearing metadata');
 assert(!text(mounted.root.find(n=>n.props.role==='dialog')).includes('Bonrate dicatat setelah seluruh'),'no workflow explanation in edit form');
 assert.equal(input('Tanggal diterima').props.value,'','new work must not invent receipt date');
 assert(!input('Instruksi'),'instructions are historical display only');
 assert(!input('Lokasi pengambilan'),'pickup is supplied by route, not manual');
 assert(!input('Nomor bukti serah terima'),'manual receipt number is retired');
 assert(button('Tambah serah terima'),'one parent supports multiple child deliveries');assert.equal(mounted.root.find(n=>n.props.role==='dialog').findAllByType('input').filter(n=>n.props.type==='file').length,1,'evidence upload belongs only to child, no duplicate parent chooser');
 assert(!input('Tanggal tugas'),'new bonrate is post-delivery, not scheduling');
 for(let i=1;i<5;i++)await act(async()=>button('Tambah serah terima').props.onClick());
 const deliveries=mounted.root.findAll(n=>n.type==='fieldset'&&n.props['data-driver-delivery']!==undefined);assert.equal(deliveries.length,5);
 await act(async()=>deliveries[4].findAllByType('input').find(n=>n.props['aria-label']==='Penerima').props.onChange({target:{value:'Recipient five'}}));
 const owner=deliveries[4].findAllByType('input').find(n=>n.props['aria-label']==='Merek / pemilik');assert(owner,'cargo owner can differ from delivery recipient');await act(async()=>owner.props.onChange({target:{value:'Cargo owner'}}));

 await act(async()=>input('Pilih sopir master').props.onChange({target:{value:'d1'}}));
 await act(async()=>input('Pilih kendaraan master').props.onChange({target:{value:'v1'}}));
 const {default:Editor}=await server.ssrLoadModule('/src/pages/BL/DriverDeliveriesEditor.jsx');
 await act(async()=>mounted.root.findByType(Editor).props.onChange(mounted.root.findByType(Editor).props.deliveries.map((d,i)=>({...d,containerNumber:'C1',recipient:d.recipient||'Receiver '+i,destination:'Depot',receivedDate:'2026-01-01',evidenceFileIds:['proof'],items:d.items.map(item=>({...item,owner:item.owner||'Owner '+i,label:'Rice',packaging:'Sack',quantity:2}))}))));

 await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 const saved=calls.find(c=>c[0]==='post'&&c[1]===base+'/works');assert(saved,'create uses scoped URL');assert.equal(saved[2].work.deliveries.length,5);assert.equal(saved[2].work.deliveries[4].recipient,'Recipient five');assert.equal(saved[2].work.billId,'a');assert.equal(saved[2].work.deliveries[4].items[0].owner,'Cargo owner');assert.equal(saved[2].work.driverName,'Scoped Driver');assert.equal(saved[2].version,1);
 assert(text(mounted.toJSON()).includes('BON-OWN'),'read-after-write reload shows persisted work');
 await act(async()=>button('Ubah').props.onClick());
 await act(async()=>input('Pilih sopir master').props.onChange({target:{value:'d1'}}));
 await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 assert.equal(calls.find(c=>c[0]==='put')[1],base+'/works/new-work');assert.equal(data.works[0].driverId,'d1');assert.equal(saved[2].work.vehicleId,'v1');assert.equal(saved[2].work.taskDate,'');assert.equal(saved[2].work.receivedDate,'2026-01-01');assert.equal(saved[2].work.recordingPolicy,'POST_DELIVERY');
 assert(!button('Ajukan'),'POST_DELIVERY has no approval action');
 await act(async()=>mounted.unmount());delete data.works[0].recordingPolicy;
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(BillDriverOperations,{bill:{id:'a',journeyId:'j'}}))));});
 for(const retired of ['Ajukan','Verifikasi','Tolak'])assert(!button(retired),`historical work must not offer ${retired}`);
 assert(!calls.some(c=>c[1].endsWith('/status')),'save/edit never calls retired operational transitions');
 assert(!mounted.root.findAllByType('th').some(node=>text(node)==='Status'),'work table omits status column');
 assert(!button('Batalkan'),'delete replaces cancel');
 assert(button('Hapus'),'work has a delete action');
 let rejectDelete=true,failRefresh=false;
 const originalGet=api.get;
 api.get=async url=>{if(failRefresh&&url===base)throw Error('Fixture refresh failed');return originalGet(url);};
 api.delete=async(url,options)=>{calls.push(['delete',url,options]);if(rejectDelete)throw Error('Fixture financial lock');assert.equal(options.data.version,data.version);data.works=data.works.filter(w=>!url.endsWith('/'+w.id));data.version++;return {data:{deleted:true}};};
 await act(async()=>button('Hapus').props.onClick());
 assert.equal(calls.filter(c=>c[0]==='delete').length,0,'opening confirmation does not delete');
 assert(text(mounted.root.find(n=>n.props.role==='dialog')).includes('transaksi otomatis'),'deletion describes automatic transactions, not costs only');
 const confirmDelete=()=>button('Hapus pekerjaan');
 assert(text(mounted.toJSON()).includes('BON-OWN'),'confirmation identifies selected work');
 await act(async()=>confirmDelete().props.onClick());
 assert(text(mounted.toJSON()).includes('Fixture financial lock'));
 assert(confirmDelete()&&!confirmDelete().props.disabled,'rejected deletion remains retryable');
 rejectDelete=false;failRefresh=true;
 await act(async()=>confirmDelete().props.onClick());
 assert(!confirmDelete(),'committed deletion cannot be posted again after refresh failure');
 const deleteCount=calls.filter(c=>c[0]==='delete').length;
 failRefresh=false;
 await act(async()=>button('Muat ulang data').props.onClick());
 assert.equal(calls.filter(c=>c[0]==='delete').length,deleteCount,'recovery performs reads only');
 assert(!text(mounted.toJSON()).includes('BON-OWN'),'readback removes deleted work from list');
 assert.equal(data.files[0].id,'proof','original evidence retained');
 for(const language of ['id','en']){
  await act(async()=>mounted.unmount());
  data.works=[{id:'locked',number:'BON-LOCKED',status:'VERIFIED',payrollId:'payroll'}];
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(BillDriverOperations,{bill:{id:'a',journeyId:'j'}}))));});
  assert(button(language==='en'?'Delete':'Hapus').props.disabled,'payroll locked work cannot be deleted');
  assert(!mounted.root.findAllByType('th').some(node=>text(node)==='Status'),'status absent in both languages');
 }
 await act(async()=>mounted.unmount());data.works=[];data.sharedWork=[{id:'shared',number:'BON-SHARED',status:'DRAFT',deliveries:[{billId:'a',recipient:'Shared recipient'}]}];
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(BillDriverOperations,{bill:{id:'a',journeyId:'j'}}))));});
 assert(text(mounted.toJSON()).includes('BON-SHARED'),'shared work remains reachable read-only without cloning a record');
 assert(mounted.root.findAllByType('a').some(n=>n.props.href==='/shipments/j?tab=costs&operations=1'),'shared work links to aggregate editor');
 // Retirement preserves old snapshots/identity but never mounts the wage calculator on historical edits.
 const {default:JourneyDriverOperations}=await server.ssrLoadModule('/src/pages/Shipments/DriverOperations.jsx');
 // Exercise the actual parent checkbox handlers and child form, with no live requests.
 const containerFailures=[];
 for(const [Manager,scope] of [[BillDriverOperations,'bill'],[JourneyDriverOperations,'journey']])for(const scenario of ['A->B','A+B->B','multi-container']){
  await act(async()=>mounted.unmount());
  const numbers=scenario==='A->B'?['A']:['A','B'];
  const delivery=number=>({billId:'a',containerNumber:number,recipient:'Recipient '+number,destination:'Original depot',routeId:'old-route',routeSnapshot:{name:'Original route'},receivedDate:'2026-01-01',receiptReference:'Receipt '+number,evidenceFileIds:['proof'],items:[{owner:'Owner '+number,label:'Rice '+number,packaging:'Sack',quantity:2,packageWeightKg:'25.50'}]});
  const original={id:'container-work',number:'BON-CONTAINER',billId:'a',recordingPolicy:'POST_DELIVERY',status:'DRAFT',containerNumbers:numbers,containerNumber:'A',truckingType:'EXTERNAL',driverName:'External driver',vehicleNumber:'PA 1',rateType:'RB',deliveries:numbers.map(delivery)};
  const fixture={version:31,works:[structuredClone(original)],files:[],legacy:[],containers:['A','B','C'].map(number=>({number,size:'20',billIds:['a']})),bills:[{id:'a',billNumber:'BL-A'}]};
  const scopedBase=scope==='bill'?base:'/journeys/j/driver-operations',requests=[];
  api.get=async url=>{if(url===scopedBase)return {data:structuredClone(fixture)};if(url==='/journeys/driver-options')return {data:{drivers:[],vehicles:[]}};assert(['/goods?limit=200','/jpt-tariffs'].includes(url),'only synthetic catalogs may be fetched');return {data:{data:[]}};};
  api.put=async(url,body)=>{requests.push(['put',url,body]);fixture.works[0]={...fixture.works[0],...body.work};fixture.version++;return {data:structuredClone(fixture.works[0])};};
  api.post=async()=>{throw Error('Unexpected container regression POST');};
  const props=scope==='bill'?{bill:{id:'a',journeyId:'j'}}:{journey:{id:'j',bills:fixture.bills}};
  try{
   await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(Manager,props))));});
   await act(async()=>button('Ubah').props.onClick());
   const choose=async(number,checked)=>act(async()=>input('Kontainer '+number).props.onChange({target:{checked}}));
   const editor=()=>mounted.root.findByType(Editor);
   if(scenario==='multi-container'){
    await choose('C',true);await choose('A',false);
    assert.deepEqual(editor().props.deliveries,original.deliveries,'multiple choices must not silently reassign handover provenance');
    const selector=input('Kontainer serah terima');assert(selector,'incompatible handover remains correctable');
    assert.equal(selector.props.value,'A');
    assert.deepEqual(selector.findAllByType('option').filter(n=>!n.props.disabled&&n.props.value).map(n=>n.props.value),['B','C']);
    await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
    assert.equal(requests.length,0,'ambiguous stale provenance blocks save rather than being guessed');
    assert(text(mounted.toJSON()).includes('Kontainer serah terima'),'container rejection remains visible');
    await act(async()=>selector.props.onChange({target:{value:'C'}}));
   }else{
    await choose('A',false);
    if(scenario==='A->B')await choose('B',true);
    assert.deepEqual(editor().props.deliveries,original.deliveries.map(d=>({...d,containerNumber:'B'})),`${scope} ${scenario}: every handover follows the sole selected container without losing recipient/goods/metadata`);
    assert(!input('Kontainer serah terima'),'a compatible single-container handover needs no duplicate selector');
   }
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   assert.equal(requests.length,1,'valid reconciliation reaches exactly one scoped save');
   assert.equal(requests[0][1],scopedBase+'/works/container-work');
   assert.deepEqual(fixture.works[0].containerNumbers,scenario==='multi-container'?['B','C']:['B']);
   const expected=original.deliveries.map((d,i)=>({...d,containerNumber:scenario==='multi-container'?(i===0?'C':'B'):'B'}));
   const {driverWorkPayload}=await import('./driverDeliveriesModel.mjs');
   assert.deepEqual(fixture.works[0].deliveries,driverWorkPayload({...original,containerNumbers:fixture.works[0].containerNumbers,deliveries:expected}).deliveries,'authoritative reload preserves reconciled handovers and all recipient/goods fields');
   assert(!mounted.root.findAll(n=>n.props.role==='dialog').length,'successful save closes editor');
   console.log(`PASS mounted container reconciliation ${scope} ${scenario}`);
  }catch(error){containerFailures.push(`${scope} ${scenario}: ${error.message}`);}
 }
 assert.deepEqual(containerFailures,[],'mounted container reconciliation regressions');
 for(const [Manager,scope] of [[BillDriverOperations,'bill'],[JourneyDriverOperations,'journey']])for(const language of ['id','en'])for(const historicalStatus of ['SUBMITTED','VERIFIED']){
  await act(async()=>mounted.unmount());
  const historical={id:'historical',number:'BON-HISTORY',billId:'a',recordingPolicy:null,status:historicalStatus,containerNumber:'C1',driverName:'Historical driver',vehicleNumber:'OLD 1',tariffRegion:'Old region',rateType:'TONASE',actualWeightKg:'1250',wageSnapshot:{pricingStatus:'PRICED',amount:'81234',unit:'TON',quantity:'1.25',unitPrice:'64987.2'},notes:'Original note',deliveries:[]};
  const fixture={...data,legacy:[],works:[historical],sharedWork:[],containers:[{number:'C1',size:'20',billIds:['a']}],bills:[{id:'a',billNumber:'BL-A'}]};
  const scopedBase=scope==='bill'?base:'/journeys/j/driver-operations',requests=[];
  api.get=async url=>{requests.push(['get',url]);if(url==='/journeys/driver-options')return {data:{drivers:[],vehicles:[]}};return {data:structuredClone(fixture)};};
  api.put=async(url,body)=>{requests.push(['put',url,body]);fixture.works[0]={...fixture.works[0],...body.work};fixture.version++;return {data:fixture.works[0]};};
  api.post=async(url,body)=>{requests.push(['post',url,body]);throw Error('Unexpected legacy pricing write');};
  const props=scope==='bill'?{bill:{id:'a',journeyId:'j'}}:{journey:{id:'j',bills:fixture.bills}};
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Manager,props))));});
  assert(!button(language==='en'?'Edit':'Ubah').props.disabled,'historical status alone must not block administrative edits');
  await act(async()=>button(language==='en'?'Edit':'Ubah').props.onClick());
  assert.equal(mounted.root.findAll(n=>n.props['data-driver-wage-fields']).length,0,`${scope}: legacy wage calculator is retired, stored snapshot remains historical`);
  assert.equal(input('Jenis perhitungan upah'),undefined,'legacy wage basis is no longer editable');
  await act(async()=>input(language==='en'?'Notes':'Catatan').props.onChange({target:{value:'Corrected note'}}));
  await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
  assert.equal(requests.find(r=>r[0]==='put')[1],scopedBase+'/works/historical');
  assert.equal(fixture.works[0].notes,'Corrected note','administrative edit survives authoritative reload');
  assert.equal(fixture.works[0].status,historicalStatus,'administrative edit does not verify or resubmit history');
  assert.equal(fixture.works[0].economicPurpose,undefined,'unrelated save does not reclassify historical data');
  for(const key of ['wageSnapshot','tariffRegion','rateType','actualWeightKg','driverName','vehicleNumber'])assert.deepEqual(fixture.works[0][key],historical[key],`${scope}: retained ${key}`);
  assert(!requests.some(r=>/\/wages|\/payments|\/schemes|quota|approval/.test(r[1])),'legacy save issues no retired financial or quota requests');
  for(const denial of ['Historical invoice/payment lock','Source container lifecycle lock']){
   await act(async()=>button(language==='en'?'Edit':'Ubah').props.onClick());
   api.put=async()=>{throw {response:{status:409,data:{message:denial}}};};
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   assert(text(mounted.toJSON()).includes(denial),'server finance/source denial remains visible, not bypassed by status retirement');
   assert.equal(fixture.works[0].status,historicalStatus);
   await act(async()=>mounted.root.findAll(n=>typeof n.type==='function'&&n.props.onClose&&n.props.title)[0].props.onClose());
  }
 }
 for(const [Manager,scope] of [[BillDriverOperations,'bill'],[JourneyDriverOperations,'journey']])for(const language of ['id','en'])for(const recordingPolicy of [null,'POST_DELIVERY']){
  await act(async()=>mounted.unmount());
  const states=['DRAFT','SUBMITTED','VERIFIED','REJECTED','CANCELLED'];
  const fixture={version:17,works:states.map(status=>({id:status,number:'BON-'+status,billId:'a',containerNumber:'C1',status,recordingPolicy,driverName:'Historical driver',notes:'Saved history',deliveries:[],evidenceFileIds:['proof']})),files:[{id:'proof',evidenceId:'proof',originalName:'Historical receipt'}],legacy:[],containers:[{number:'C1',billIds:['a']}],bills:[{id:'a',billNumber:'BL-A'}]};
  const scopedBase=scope==='bill'?base:'/journeys/j/driver-operations',requests=[];
  api.get=async url=>{requests.push(['get',url]);return {data:url==='/journeys/driver-options'?{drivers:[],vehicles:[]}:structuredClone(fixture)};};
  api.post=async(url,body)=>{requests.push(['post',url,body]);assert.equal(body.status,'CANCELLED','only cancellation may use the status endpoint');fixture.works.find(w=>url.includes('/'+w.id+'/')).status='CANCELLED';fixture.version++;return {data:{}};};
  const props=scope==='bill'?{bill:{id:'a',journeyId:'j'}}:{journey:{id:'j',bills:fixture.bills}};
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Manager,props))));});
  const table=()=>mounted.root.findAllByType(DataTable).find(n=>n.props.rows?.some(w=>w.number==='BON-DRAFT'));
  const actions=table().props.columns.find(c=>c.key==='actions').items;
  for(const retired of ['Ajukan','Verifikasi','Tolak'])assert(!actions.some(a=>a.label===retired),`${scope}/${language}/${recordingPolicy}: ${retired} definition must be removed, not hidden`);
  assert(!requests.some(r=>r[0]==='post'),'loading any historical status never mutates work');
  const submitted=fixture.works.find(w=>w.id==='SUBMITTED');
  await act(async()=>actions.find(a=>a.key==='view').onClick(submitted));
  const detail=mounted.root.find(n=>n.props.role==='dialog');
  assert(text(detail).includes(language==='id'?'Diajukan':'Submitted'),'historical status remains readable');
  assert(text(detail).includes('Saved history'),'historical notes remain readable');
  assert(text(detail).includes('Historical receipt'),'historical evidence remains reachable');
  assert.equal(detail.findAllByType('input').filter(n=>n.props.type==='checkbox').length,0,'view has no verification controls');
  await act(async()=>mounted.root.findAll(n=>typeof n.type==='function'&&n.props.title==='BON-SUBMITTED'&&n.props.onClose)[0].props.onClose());
  if(scope==='journey'){
   const filter=mounted.root.findAllByType('select').find(n=>n.props['aria-label']===(language==='id'?'Filter status pekerjaan':'Filter work status'));
   assert(filter,'historical status filter remains available');
   assert.deepEqual(filter.findAllByType('option').map(n=>n.props.value),['',...states]);
   await act(async()=>filter.props.onChange({target:{value:'SUBMITTED'}}));
   assert.deepEqual(mounted.root.findAllByType(DataTable).find(n=>n.props.columns.some(c=>c.key==='status')).props.rows.map(w=>w.id),['SUBMITTED']);
   const cancel=actions.find(a=>a.key==='cancel');assert(cancel,'supported cancellation is retained');
   for(const locked of [{...submitted,payrollId:'payroll'},{...submitted,status:'CANCELLED'}])assert(cancel.hidden(locked),'existing cancellation locks retained');
   assert(!cancel.hidden({...submitted,bonrateIssued:true}),'printing alone never hides cancellation');
   await act(async()=>cancel.onClick(submitted));
   const cancellation=mounted.root.find(n=>n.props.role==='dialog');
   assert.equal(cancellation.findAllByType('input').filter(n=>n.props.type==='checkbox').length,0,'cancellation does not expose proofChecked verification');
   const reason=cancellation.findAllByType('input').find(n=>n.props.required);
   await act(async()=>reason.props.onChange({target:{value:'Duplicate historical entry'}}));
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   assert.deepEqual(requests.find(r=>r[0]==='post'),['post',scopedBase+'/works/SUBMITTED/status',{version:17,status:'CANCELLED',reason:'Duplicate historical entry'}]);
   assert.equal(fixture.works.find(w=>w.id==='SUBMITTED').status,'CANCELLED');
   assert.equal(fixture.files[0].id,'proof','cancellation preserves historical evidence');
  }
 }
 console.log('PASS both scopes: retired actions removed across all statuses/policies/languages; cancellation only, historical display/filter, snapshots, scoped saves, payroll locks and delete recovery retained');
}catch(e){console.error(e);throw e;}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;delete globalThis.window;delete globalThis.localStorage;delete globalThis.document;}
