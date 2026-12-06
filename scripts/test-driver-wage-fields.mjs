import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{createServer}=require('vite');
globalThis.document={documentElement:{}};globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({root:fileURLToPath(new URL('../frontend/',import.meta.url)),envFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});let mounted;
const realSetTimeout=globalThis.setTimeout,realClearTimeout=globalThis.clearTimeout,realFetch=globalThis.fetch;
const timers=new Map();let timerId=0,now=0;
const tick=async(ms=300)=>act(async()=>{now+=ms;for(const [id,timer] of [...timers])if(timer.at<=now){timers.delete(id);timer.run();}});
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
const priced={pricingStatus:'UNPRICED',pricingReason:'CURRENT_BASIS',amount:null};
try{
 const {default:Fields}=await server.ssrLoadModule('/src/pages/BL/BonratePricingFields.jsx'),{LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{default:api}=await server.ssrLoadModule('/src/api/client.js');
 const {blankDriverWork,driverWorkPayload,changeDriverWork}=await server.ssrLoadModule('/src/pages/BL/driverDeliveriesModel.mjs');
 globalThis.setTimeout=(run,delay=0)=>{const id=++timerId;timers.set(id,{run,at:now+delay});return id;};
 globalThis.clearTimeout=id=>timers.delete(id);
 globalThis.fetch=async()=>{throw new Error('Unexpected network access in isolated wage-fields test');};
 const calls=[];let resolvePreview,rejectPreview;
 api.get=async url=>({data:{data:[...['BURUH / RET','TRUCKING LUAR DALAM KOTA','TRUCKING SCMU DALAM KOTA','Cleaning','Description-only town'].map(description=>({category:'OTHER',enabled:true,description})),...['BURUH / RET','TRUCKING LUAR DALAM KOTA','TRUCKING SCMU DALAM KOTA','RET','BONGKAR MUAT'].map(routeDestination=>({category:'OTHER',enabled:true,routeDestination})),{category:'OTHER',enabled:true,cargoType:'RB',unit:'RIT',routeDestination:'Semangga'},{category:'SERVICE',enabled:true,rateType:'RB',routeDestination:'Customer price'},{category:'DRIVER_BON',enabled:true,rateType:'RB',unit:'RIT',routeDestination:'semangga'},{category:'DRIVER_BON',enabled:true,rateType:'RK',unit:'RIT',routeDestination:'RK only'},{category:'OTHER',enabled:true,cargoType:'RB',unit:'SAK',routeDestination:'Sack region'}]}});
 api.post=(url,body,options)=>{calls.push([url,body,options]);return new Promise((resolve,reject)=>{resolvePreview=resolve;rejectPreview=reject;});};
 let form={...blankDriverWork('a','C1'),economicPurpose:'COMPANY_REVENUE',truckingType:'EXTERNAL',cargoCategory:'MIXED',tariffRegion:'Semangga',driverName:'Driver',vehicleNumber:'PA 1234',deliveries:[{billId:'a',containerNumber:'C1',recipient:'Receiver',destination:'Depot',receivedDate:'2026-01-01',items:[{owner:'Owner',label:'Rice',packaging:'Sack',quantity:'2'}]}]};
 let version=1;
 const render=()=>React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(Fields,{form,onChange:(key,value)=>{form=changeDriverWork(form,key,value);},base:'/bl-register/a/driver-operations',version}));
 const update=async()=>act(async()=>mounted.update(render()));
 await act(async()=>{mounted=create(render());});
 assert.deepEqual(mounted.root.findByProps({'aria-label':'Wilayah tarif'}).findAllByType('option').map(n=>n.props.value),['','Customer price','Sack region','Semangga']);
 const originalForm=form;
 form={...form,id:'historical-region',tariffRegion:'  TRUCKING SCMU DALAM KOTA  '};await update();
 const legacyRegion=mounted.root.findByProps({'data-legacy-tariff-region':true});
 assert(text(legacyRegion.toJSON?.()||{children:legacyRegion.children}).includes(form.tariffRegion),'historical region remains readable verbatim');
 assert(!mounted.root.findByProps({'aria-label':'Wilayah tarif'}).findAllByType('option').some(n=>String(n.props.value).includes('TRUCKING')),'historical operational text is not a selectable territory');
 assert.equal(driverWorkPayload(form).tariffRegion,'  TRUCKING SCMU DALAM KOTA  ','unrelated saves preserve exact historical region text');
 form=originalForm;await update();
 assert.equal(calls.length,0,'opening waits for debounce before preview');
 assert.equal(mounted.root.findAllByProps({'aria-label':'Satuan tarif'}).length,0);assert.equal(mounted.root.findAllByProps({'aria-label':'Jumlah rit'}).length,0);assert.equal(mounted.root.findAllByProps({'data-driver-wage-summary':true}).length,0);
 const pause=()=>tick(300);
 await pause();
 assert.equal(calls.length,1,'debounced automatic preview fires once');assert(!('wageSnapshot' in calls[0][1].work));
 form={...form,tariffRegion:'Different region'};await update();
 await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));assert(!text(mounted.toJSON()).includes('CURRENT_BASIS'),'late preview never reappears after changing wage basis');
 form={...form,tariffRegion:'Semangga'};await update();
 await pause();await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));assert(text(mounted.toJSON()).includes('CURRENT_BASIS'));
 form={...form,cargoCategory:'NON_MIXED'};await update();assert(text(mounted.toJSON()).includes('CURRENT_BASIS'),'cargo category is not a wage multiplier or pricing-basis change');
 form={...form,id:'historical',wageUnit:'SAK'};await update();
 await pause();await act(async()=>resolvePreview({data:{wageSnapshot:{...priced,pricingReason:'CURRENT_SAK'}}}));
 assert(text(mounted.toJSON()).includes('CURRENT_SAK'));
 form={...form,deliveries:form.deliveries.map(d=>({...d,items:d.items.map(i=>({...i,packaging:'SAK',quantity:'21'}))}))};await update();
 assert(!text(mounted.toJSON()).includes('CURRENT_SAK'),'sack count changes invalidate the preview');
 form={...form,wageUnit:'RIT'};await update();
 await pause();await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));
 version++;await update();assert(!text(mounted.toJSON()).includes('CURRENT_BASIS'),'completed preview belongs to the exact source version');
 await pause();await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));
 form={...form,vehicleNumber:'PA 9999'};await update();assert(!text(mounted.toJSON()).includes('CURRENT_BASIS'),'vehicle-scoped wage preview invalidates after manual plate change');
 for(const scopeChange of [()=>({...form,carrierName:'Changed carrier'}),()=>({...form,vehicleOwnershipType:'VENDOR'}),()=>({...form,deliveries:form.deliveries.map(d=>({...d,routeId:'changed-route'}))})]){
  await pause();await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));
  assert(text(mounted.toJSON()).includes('CURRENT_BASIS'));
  form=scopeChange();await update();assert(!text(mounted.toJSON()).includes('CURRENT_BASIS'),'tariff scope changes invalidate wage previews');
 }
 const forged=driverWorkPayload({...form,wageSnapshot:{...priced,amount:'1'}});
 assert(!Object.hasOwn(forged,'wageSnapshot'),'read-only server wage snapshot is never sent back as a writable input');
 form={...form,tariffRegion:'Unknown'};await update();
 await pause();await act(async()=>resolvePreview({data:{wageSnapshot:{pricingStatus:'UNPRICED',pricingReason:'NO_MATCHING_TARIFF',amount:null}}}));
 assert(!text(mounted.toJSON()).includes('CURRENT_BASIS'));assert(!text(mounted.toJSON()).includes('Rp\u00a00'),'unknown wage is not rendered as a zero amount');
 await act(async()=>mounted.unmount());mounted=null;
 mounted=create(React.createElement(LanguageProvider,{initialLanguage:'en'},React.createElement(Fields,{form,onChange(){},base:'/bl-register/a/driver-operations',version:1})));
 assert(!text(mounted.toJSON()).includes('Cargo category'));assert(text(mounted.toJSON()).includes('Tariff area'));assert(text(mounted.toJSON()).includes('Tariff region'));assert.equal(mounted.root.findAllByProps({'data-driver-wage-summary':true}).length,0);
 await act(async()=>mounted.unmount());mounted=null;
 const validForm={...blankDriverWork('a','C1'),economicPurpose:'COMPANY_REVENUE',truckingType:'EXTERNAL',driverName:'Manual driver',vehicleNumber:'PA 1234',tariffArea:'CITY',tariffRegion:'Dalam kota',deliveries:[{billId:'a',containerNumber:'C1',recipient:'Receiver',receivedDate:'2026-01-01',items:[{owner:'Owner',label:'Rice',packaging:'SAK',quantity:'2'}]}]};
 for(const base of ['/bl-register/a/driver-operations','/journeys/j/driver-operations']){
  form=structuredClone(validForm);
  const renderRevenue=()=>React.createElement(LanguageProvider,{initialLanguage:'en'},React.createElement(Fields,{form,onChange(){},base,version:1}));
  await act(async()=>{mounted=create(renderRevenue());});await tick();
  assert.equal(calls.at(-1)[0],base+'/wages/preview');
  assert.equal(calls.at(-1)[1].work.economicPurpose,'COMPANY_REVENUE');
  assert(!Object.hasOwn(calls.at(-1)[1].work,'revenueSnapshot'));
  await act(async()=>resolvePreview({data:{economicPurpose:'COMPANY_REVENUE',revenueSnapshot:{...priced,pricingReason:'AUTHORITATIVE_PREVIEW'},wageSnapshot:{...priced,pricingReason:'WRONG_PREVIEW_ALIAS'}}}));
  assert(text(mounted.toJSON()).includes('AUTHORITATIVE_PREVIEW'),'preview uses authoritative revenue rather than a compatibility wage alias');
  assert(!text(mounted.toJSON()).includes('WRONG_PREVIEW_ALIAS'));
  form={...form,economicPurpose:undefined};await act(async()=>mounted.update(renderRevenue()));
  assert(!text(mounted.toJSON()).includes('AUTHORITATIVE_PREVIEW'),'economic-purpose changes invalidate previews even when the tariff basis is otherwise unchanged');
  await act(async()=>mounted.unmount());mounted=null;
  for(const result of [
   {economicPurpose:'COMPANY_REVENUE',revenueSnapshot:{...priced,pricingReason:'REVENUE_ONLY'}},
   {economicPurpose:'COMPANY_REVENUE',wageSnapshot:{...priced,pricingReason:'INVALID_ALIAS_FALLBACK'}},
  ]){
   form=structuredClone(validForm);
   await act(async()=>{mounted=create(renderRevenue());});await tick();
   await act(async()=>resolvePreview({data:result}));
   assert(text(mounted.toJSON()).includes(result.revenueSnapshot?'REVENUE_ONLY':'Service tariff result unavailable.'),'revenue-only previews work; marked previews missing revenue fail closed');
   assert(!text(mounted.toJSON()).includes('INVALID_ALIAS_FALLBACK'));
   await act(async()=>mounted.unmount());mounted=null;
  }
 }
 for(const [purpose,expected] of [['COMPANY_REVENUE','SAVED_REVENUE'],[undefined,'SAVED_WAGE']]){
  form={...structuredClone(validForm),id:'saved-snapshot',economicPurpose:purpose,revenueSnapshot:{...priced,pricingReason:'SAVED_REVENUE'},wageSnapshot:{...priced,pricingReason:'SAVED_WAGE'}};
  await act(async()=>{mounted=create(render());});
  assert(text(mounted.toJSON()).includes(expected),'saved fields use the same economic-purpose snapshot boundary as summaries');
  assert(!text(mounted.toJSON()).includes(expected==='SAVED_REVENUE'?'SAVED_WAGE':'SAVED_REVENUE'));
  await act(async()=>mounted.unmount());mounted=null;
 }
 for(const [label,change] of [
  ['external driver name',f=>({...f,driverName:'  '})],
  ['external plate',f=>({...f,vehicleNumber:'  '})],
  ['internal driver master',f=>({...f,truckingType:'INTERNAL',driverId:null,vehicleId:'vehicle'})],
  ['internal vehicle master',f=>({...f,truckingType:'INTERNAL',driverId:'driver',vehicleId:null})],
  ['trucking choice',f=>({...f,truckingType:''})],
  ['saved post-delivery trucking choice',f=>({...f,id:'saved-post-delivery',truckingType:null})],
  ['invalid internal employment',f=>({...f,truckingType:'INTERNAL',driverId:'driver',vehicleId:'vehicle',driverEmploymentType:'EXTERNAL'})],
  ['invalid internal ownership',f=>({...f,truckingType:'INTERNAL',driverId:'driver',vehicleId:'vehicle',vehicleOwnershipType:'VENDOR'})],
  ['external internal-driver conflict',f=>({...f,driverEmploymentType:'INTERNAL'})],
 ]){
  form=change(validForm);const before=calls.length;
  await act(async()=>{mounted=create(render());});await tick();
  assert.equal(calls.length,before,`incomplete ${label} must not POST a wage preview`);
  assert(!text(mounted.toJSON()).includes('Pilih '),'preview must not emit premature payload validation errors');
  await act(async()=>mounted.unmount());mounted=null;
 }
 form=structuredClone(validForm);await act(async()=>{mounted=create(render());});await tick();
 await act(async()=>rejectPreview({response:{data:{message:'SERVER_DELIVERY_VALIDATION'}}}));
 assert(text(mounted.toJSON()).includes('SERVER_DELIVERY_VALIDATION'),'eligible current validation error is visible');
 form={...form,deliveries:form.deliveries.map(d=>({...d,recipient:'Different receiver'}))};await update();
 assert(!text(mounted.toJSON()).includes('SERVER_DELIVERY_VALIDATION'),'recipient edit must clear a stale server validation error even when wage basis is unchanged');
 await tick();assert.equal(calls.at(-1)[1].work.deliveries[0].recipient,'Different receiver','retry uses the current administrative fields');
 await act(async()=>mounted.unmount());mounted=null;
 form=structuredClone(validForm);await act(async()=>{mounted=create(render());});await tick();
 await act(async()=>resolvePreview({data:{wageSnapshot:{pricingStatus:'UNPRICED',pricingReason:'TARIFF_SCOPE_FAILURE',amount:null}}}));
 assert(text(mounted.toJSON()).includes('TARIFF_SCOPE_FAILURE'),'legitimate tariff errors remain visible for eligible inputs');
 const pricedCalls=calls.length;
 form={...form,deliveries:form.deliveries.map(d=>({...d,items:d.items.map(i=>({...i,owner:''}))}))};await update();
 assert(!text(mounted.toJSON()).includes('TARIFF_SCOPE_FAILURE'),'incomplete current input must not show an old tariff validation result');
 await tick();assert.equal(calls.length,pricedCalls,'incomplete owner never triggers a preview');
 form=structuredClone(validForm);await update();await tick();
 assert.equal(calls.length,pricedCalls,'restoring completeness reuses the same tariff basis without repricing');
 assert(text(mounted.toJSON()).includes('TARIFF_SCOPE_FAILURE'),'eligible input retains the legitimate tariff result');
 form={...form,deliveries:form.deliveries.map(d=>({...d,recipient:'Another valid recipient',items:d.items.map(i=>({...i,owner:'Another valid owner'}))}))};await update();await tick();
 assert.equal(calls.length,pricedCalls,'valid administrative edits do not reprice an UNPRICED tariff result');
 assert(text(mounted.toJSON()).includes('TARIFF_SCOPE_FAILURE'),'valid administrative edits must not hide a legitimate tariff reason');
 await act(async()=>mounted.unmount());mounted=null;
 for(const [field,value] of [['owner','New owner'],['label','New goods'],['quantity','4'],['packaging','BOX']]){
  form=structuredClone(validForm);await act(async()=>{mounted=create(render());});await tick();
  await act(async()=>rejectPreview({response:{data:{message:'STALE_ADMIN_ERROR'}}}));
  assert(text(mounted.toJSON()).includes('STALE_ADMIN_ERROR'));
  form={...form,deliveries:form.deliveries.map(d=>({...d,items:d.items.map(i=>({...i,[field]:value}))}))};await update();
  assert(!text(mounted.toJSON()).includes('STALE_ADMIN_ERROR'),`${field} edit clears errors independently of the amount basis`);
  await tick();
  await act(async()=>resolvePreview({data:{wageSnapshot:{pricingStatus:'PRICED',amount:'50000',unit:'RIT',quantity:'1',unitPrice:'50000'}}}));
  const before=calls.length;
  form={...form,cargoCategory:'NON_MIXED',notes:'Administrative edit',deliveries:form.deliveries.map(d=>({...d,recipient:'New recipient',evidenceFileIds:['proof'],items:d.items.map(i=>({...i,owner:'Another owner',label:'Another label',quantity:'9'}))}))};await update();await tick();
  assert.equal(calls.length,before,'successful RIT wage is not recalculated for administrative edits');
  await act(async()=>mounted.unmount());mounted=null;
 }
 for(const [label,change] of [
  ['recipient',f=>({...f,deliveries:f.deliveries.map(d=>({...d,recipient:''}))})],
  ['owner',f=>({...f,deliveries:f.deliveries.map(d=>({...d,items:d.items.map(i=>({...i,owner:''}))}))})],
  ['label',f=>({...f,deliveries:f.deliveries.map(d=>({...d,items:d.items.map(i=>({...i,label:''}))}))})],
  ['quantity',f=>({...f,deliveries:f.deliveries.map(d=>({...d,items:d.items.map(i=>({...i,quantity:'0'}))}))})],
 ]){
  form=structuredClone(validForm);await act(async()=>{mounted=create(render());});await tick();
  const staleResolve=resolvePreview,staleReject=rejectPreview,signal=calls.at(-1)[2].signal,before=calls.length;
  form=change(form);await update();assert(signal.aborted,`${label} change aborts the pending request`);
  await act(async()=>staleReject({response:{data:{message:'LATE_VALIDATION_ERROR'}}}));
  assert(!text(mounted.toJSON()).includes('LATE_VALIDATION_ERROR'),'late errors cannot leak into incomplete inputs');
  await act(async()=>staleResolve({data:{wageSnapshot:priced}}));await tick();
  assert.equal(calls.length,before,'incomplete delivery has no automatic POST');
  form=structuredClone(validForm);await update();await tick();assert.equal(calls.length,before+1,'completion resumes one debounced preview');
  await act(async()=>mounted.unmount());mounted=null;
 }
 for(const identity of [{truckingType:'EXTERNAL',driverName:'Manual without master',driverId:null,vehicleId:null},{truckingType:'INTERNAL',driverId:'master-driver',vehicleId:'master-vehicle',driverEmploymentType:'INTERNAL',vehicleOwnershipType:'OWN'}]){
  form={...structuredClone(validForm),...identity};const before=calls.length;
  await act(async()=>{mounted=create(render());});await tick(299);assert.equal(calls.length,before);
  await tick(1);assert.equal(calls.length,before+1,'valid manual external and internal master identities preview normally');
  await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));
  await act(async()=>mounted.unmount());mounted=null;
 }
 form=structuredClone(validForm);await act(async()=>{mounted=create(render());});await tick();
 const oldResolve=resolvePreview,oldSignal=calls.at(-1)[2].signal,beforeAdminChange=calls.length;
 form={...form,deliveries:form.deliveries.map(d=>({...d,recipient:'Latest recipient'}))};await update();
 assert(oldSignal.aborted,'a pending administrative request is aborted, even with an unchanged amount basis');
 await act(async()=>oldResolve({data:{wageSnapshot:{...priced,pricingReason:'OLD_ADMIN_RESULT'}}}));
 assert(!text(mounted.toJSON()).includes('OLD_ADMIN_RESULT'),'late successful result cannot replace the current request');
 await tick();assert.equal(calls.length,beforeAdminChange+1);assert.equal(calls.at(-1)[1].work.deliveries[0].recipient,'Latest recipient');
 await act(async()=>resolvePreview({data:{wageSnapshot:priced}}));
 await act(async()=>mounted.unmount());mounted=null;
 for(const weight of [{rateType:'TONASE',actualWeightKg:'',_actualWeightTon:'bad'},{rateType:'TONASE',actualWeightKg:'1000',_actualWeightTon:'0'}]){
  form={...structuredClone(validForm),...weight};const before=calls.length;
  await act(async()=>{mounted=create(render());});await tick();assert.equal(calls.length,before,'invalid ton input never POSTs');
  await act(async()=>mounted.unmount());mounted=null;
 }
 for(const [label,change] of [
  ['unclassified legacy missing driver name',f=>({...f,id:'legacy-draft',recordingPolicy:null,truckingType:null,driverName:'  '})],
  ['unclassified legacy missing plate',f=>({...f,id:'legacy-draft',recordingPolicy:null,truckingType:'',vehicleNumber:'  '})],
 ]){
  form=change(validForm);const before=calls.length;
  await act(async()=>{mounted=create(render());});await tick();
  assert.equal(calls.length,before,`incomplete ${label} must not POST a wage preview`);
  await act(async()=>mounted.unmount());mounted=null;
 }
 for(const legacy of [
  {truckingType:null},
  {truckingType:''},
  {truckingType:null,deliveries:validForm.deliveries.map(d=>({...d,recipient:'',receivedDate:'',items:[]}))},
  {truckingType:'EXTERNAL'},
  {truckingType:'INTERNAL',driverId:'master-driver',vehicleId:'master-vehicle',driverEmploymentType:'INTERNAL',vehicleOwnershipType:'OWN'},
 ]){
  form={...structuredClone(validForm),id:'legacy-draft',recordingPolicy:null,...legacy};const before=calls.length;
  await act(async()=>{mounted=create(render());});await tick();
  assert.equal(calls.length,before+1,'legacy drafts retain preview without acquiring post-delivery classification/completion requirements');
  assert.equal(calls.at(-1)[1].work.recordingPolicy,null,'preview must not migrate a legacy recording policy');
  await act(async()=>resolvePreview({data:{wageSnapshot:{...priced,pricingReason:'LEGACY_TARIFF_REASON'}}}));
  assert(text(mounted.toJSON()).includes('LEGACY_TARIFF_REASON'),'legacy tariff results remain visible');
  await act(async()=>mounted.unmount());mounted=null;
 }
 const {driverWagesEnglish,driverServiceReasonKeys}=await server.ssrLoadModule('/src/i18n/driverWages.mjs');
 assert.equal(driverWagesEnglish['Upah sopir'],'Driver wage','genuine legacy payroll translation remains intact');
 assert(!/wage/i.test(driverWagesEnglish['Muat ulang wilayah tarif']),'tariff catalog recovery is not a payroll action');
 for(const key of ['MISSING_REGION','MISSING_ACTUAL_WEIGHT','MISSING_DATE','NO_MATCHING_TARIFF','AMBIGUOUS_TARIFF','MISSING_PRICE','AMOUNT_OUT_OF_RANGE','MISSING_SACK_QUANTITY']){
  assert(driverServiceReasonKeys[key],`${key} has a service-specific display reason`);
  assert(!/upah|wage/i.test(driverServiceReasonKeys[key]));
  assert(driverWagesEnglish[driverServiceReasonKeys[key]],`${key} has an English service display reason`);
 }
 const {BonrateValueSummary}=await server.ssrLoadModule('/src/pages/BL/BonratePricingFields.jsx');
 const summarySnapshot=reason=>({pricingStatus:'UNPRICED',pricingReason:reason,amount:null});
 for(const language of ['id','en']){
  for(const [work,expected,forbidden] of [
   [{economicPurpose:'COMPANY_REVENUE',revenueSnapshot:summarySnapshot('AUTHORITATIVE_REVENUE'),wageSnapshot:summarySnapshot('WRONG_ALIAS')},'AUTHORITATIVE_REVENUE','WRONG_ALIAS'],
   [{economicPurpose:'COMPANY_REVENUE',revenueSnapshot:summarySnapshot('NEW_SAVED_REVENUE')},'NEW_SAVED_REVENUE','Driver wage'],
   [{economicPurpose:'COMPANY_REVENUE',wageSnapshot:summarySnapshot('MUST_NOT_FALL_BACK')},null,'MUST_NOT_FALL_BACK'],
   [{revenueSnapshot:summarySnapshot('NOT_A_HISTORICAL_WAGE'),wageSnapshot:summarySnapshot('HISTORICAL_WAGE')},'HISTORICAL_WAGE','NOT_A_HISTORICAL_WAGE'],
  ]){
   await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(BonrateValueSummary,{work})));});
   const output=text(mounted.toJSON());
   if(expected)assert(output.includes(expected),'summary chooses the snapshot for its economic purpose');
   assert(!output.includes(forbidden),'summary must never fall back across revenue and historical wages');
   assert(output.includes(work.economicPurpose==='COMPANY_REVENUE'?(language==='id'?'Pendapatan layanan perusahaan':'Company service revenue'):(language==='id'?'Upah sopir':'Driver wage')),'summary labels preserve historical wage semantics');
   await act(async()=>mounted.unmount());mounted=null;
  }
 }
 for(const [language,expected,forbidden] of [['id','Pendapatan layanan perusahaan','Upah sopir'],['en','Company service revenue','Driver wage']]){
  form=structuredClone(validForm);
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(BonrateValueSummary,{work:{...form,revenueSnapshot:{pricingStatus:'PRICED',amount:'50000',currency:'IDR',quantity:'1',unit:'RIT',unitPrice:'50000'},wageSnapshot:{pricingStatus:'PRICED',amount:'99999',currency:'IDR'}}})));});
  assert(text(mounted.toJSON()).includes('50.000')||text(mounted.toJSON()).includes('50,000'),'new saved works display their authoritative revenue amount');
  assert(!/99[.,]999/.test(text(mounted.toJSON())),'a conflicting compatibility wage amount is never displayed');
  assert(text(mounted.toJSON()).includes(expected),'Bonrate amount describes company service revenue');
  assert(!text(mounted.toJSON()).includes(forbidden),'Bonrate must not call company revenue a driver wage');
  assert(!/perhitungan upah|Wage calculation/.test(text(mounted.toJSON())));
  await act(async()=>mounted.unmount());mounted=null;
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(Fields,{form,onChange(){},base:'/bl-register/a/driver-operations',version:1})));});
  await tick();assert(!/upah|wage/i.test(text(mounted.toJSON())),'busy copy uses service tariff terminology');
  await act(async()=>resolvePreview({data:{wageSnapshot:{pricingStatus:'UNPRICED',pricingReason:'NO_MATCHING_TARIFF',amount:null}}}));
  assert(!/upah|wage/i.test(text(mounted.toJSON())),'unpriced reasons use service tariff terminology in both languages');
  await act(async()=>mounted.unmount());mounted=null;
 }
 for(const language of ['id','en']){
  for(const expenseSnapshot of [undefined,{pricingStatus:'UNPRICED',pricingReason:'NO_MATCHING_TARIFF'},{pricingStatus:'PRICED',amount:'123456',unitPrice:'123456',unit:'RIT',quantity:'1'}]){
   await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(BonrateValueSummary,{work:{...validForm,economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot,wageSnapshot:{pricingStatus:'PRICED',amount:'999999'},revenueSnapshot:{pricingStatus:'PRICED',amount:'888888'}}})));});
   const output=text(mounted.toJSON());assert(output.includes(language==='id'?'Biaya operasional':'Operational expense'));
   assert(!/pendapatan|revenue|upah|wage|999[.,]999|888[.,]888/i.test(output),'expense summary never crosses purpose boundaries');
   assert(!expenseSnapshot?.amount||/123[.,]456/.test(output));
   await act(async()=>mounted.unmount());mounted=null;
  }
  for(const base of ['/bl-register/a/driver-operations','/journeys/j/driver-operations']){
   form={...structuredClone(validForm),economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{amount:'FORGED'},revenueSnapshot:{amount:'FORGED'},wageSnapshot:{amount:'FORGED'}};
   const renderExpense=()=>React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(Fields,{form,onChange(){},base,version:1}));
   await act(async()=>{mounted=create(renderExpense());});await tick();
   for(const field of ['expenseSnapshot','revenueSnapshot','wageSnapshot'])assert(!Object.hasOwn(calls.at(-1)[1].work,field),'preview must not forward '+field);
   await act(async()=>resolvePreview({data:{economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{...priced,pricingReason:'EXPENSE_ONLY'},wageSnapshot:{...priced,pricingReason:'WRONG_EXPENSE_ALIAS'}}}));
   assert(text(mounted.toJSON()).includes('EXPENSE_ONLY'));assert(!text(mounted.toJSON()).includes('WRONG_EXPENSE_ALIAS'));
   form={...form,tariffRegion:'Changed',tariffArea:'OUTSIDE'};await act(async()=>mounted.update(renderExpense()));assert(!text(mounted.toJSON()).includes('EXPENSE_ONLY'),'expense pricing basis invalidates old result');
   await tick();await act(async()=>resolvePreview({data:{economicPurpose:'OPERATIONAL_EXPENSE',wageSnapshot:{...priced,pricingReason:'NO_EXPENSE_FALLBACK'}}}));
   assert(!text(mounted.toJSON()).includes('NO_EXPENSE_FALLBACK'));assert(text(mounted.toJSON()).includes(language==='id'?'Hasil tarif biaya operasional tidak tersedia.':'Operational expense tariff result unavailable.'));
   await act(async()=>mounted.unmount());mounted=null;
  }
 }
 api.get=async()=>({data:{data:[{category:'OTHER',enabled:true,routeDestination:'Selling only'},{category:'OPERATING_COST',enabled:true,rateType:'RB',routeDestination:'Cost only'},{category:'OPERATING_COST',enabled:true,rateType:'RB',routeDestination:null}]}});
 for(const tariffArea of ['', 'OUTSIDE']){
  form={...structuredClone(validForm),economicPurpose:'OPERATIONAL_EXPENSE',tariffArea,tariffRegion:''};const before=calls.length;
  await act(async()=>{mounted=create(render());});
  if(tariffArea==='OUTSIDE')assert.deepEqual(mounted.root.findByProps({'aria-label':'Wilayah tarif'}).findAllByType('option').map(n=>n.props.value),['','Cost only'],'expense geography excludes selling destinations');
  await tick();assert.equal(calls.length,before+1,'generic operational expense preview does not require geographic area or region');
  await act(async()=>resolvePreview({data:{economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{...priced,pricingReason:'GENERIC_EXPENSE'}}}));assert(text(mounted.toJSON()).includes('GENERIC_EXPENSE'));
  await act(async()=>mounted.unmount());mounted=null;
 }
 console.log('PASS expense boundaries: ID/EN authoritative summaries, both preview scopes, snapshot-free requests, basis invalidation, no wage/revenue fallback, cost-only optional geography');
 console.log('PASS revenue contract: marked summaries/saved fields/BL and journey previews use revenueSnapshot, ignore conflicting wage aliases, fail closed for missing revenue, invalidate economic-purpose changes; unmarked historical wage snapshots retain ID/EN wage semantics');
 console.log('PASS legacy previews: unclassified and explicit internal/external drafts retain their original recording policy');
 console.log('PASS wage request isolation: current errors, administrative correction, abort/late error, incomplete delivery, valid manual external/internal identity');
 console.log('PASS wage amount semantics: RIT administrative edits reuse successful preview; tariff errors retained only for eligible input');
 console.log('PASS wage identity gate: incomplete identity/payload never POSTs');
 console.log('PASS wage fields: separate catalog, automatic read-only preview, duplicate lock, late-result isolation, cargo-independent wage, snapshot-free payload');
}finally{if(mounted)await act(async()=>mounted.unmount());globalThis.setTimeout=realSetTimeout;globalThis.clearTimeout=realClearTimeout;globalThis.fetch=realFetch;await server.close();}
