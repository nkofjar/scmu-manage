import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({root:fileURLToPath(new URL('../frontend/',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
try {
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {OperationalCosts}=await server.ssrLoadModule('/src/pages/BL/BLWorkspacePanels.jsx');
 const {default:JourneyCosts}=await server.ssrLoadModule('/src/pages/Shipments/JourneyCosts.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const writes=[];let resolveTypes,failParent=false,version=4;
 const pendingTypes=new Promise(resolve=>{resolveTypes=resolve;});
 const history={id:'old-cost',source:'MANUAL',description:'Saved historical expense',totalAmount:'100',quantity:'1',unit:'RIT',unitPrice:'100',pricingStatus:'PRICED',tariffSnapshot:{operatingCostType:{id:'retired',code:'OLD',name:'Historical master name',defaultUnit:'HARI'}}};
 const unpriced={id:'work',source:'BONRATE',bonrateNumber:'BON-7',workId:'w7',containerNumber:'CONT-7',rateType:'RBS',pricingStatus:'UNPRICED',pricingReason:'NO_MATCHING_TARIFF',totalAmount:null};
 api.get=async url=>url.startsWith('/operating-cost-types')?pendingTypes:url.startsWith('/companies')?{data:{data:[]}}:{data:{costs:[history,unpriced],totalCost:'100',unpricedCount:1}};
 api.post=async (url,body)=>{writes.push({url,body});version++;return {data:{}};};
 const mount=async(Component,props,language='id')=>act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Component,props))));});
 const button=label=>mounted.root.findAllByType('button').find(n=>text(n).trim()===label);
 const field=label=>mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)&&n.props['aria-label']===label)[0];
 const evidenceBinding=()=>mounted.root.findByProps({type:'hidden',name:'evidenceFileId'});
 const assertCostLayout=language=>{
  const dialog=mounted.root.findByProps({role:'dialog'}),form=dialog.findByType('form');
  const groups=language==='en'?['Cost details','Calculation','Attachments']:['Detail biaya','Perhitungan','Lampiran'];
  assert.deepEqual(dialog.findAllByType('h3').map(text),groups,'three concise editor groups');
  assert(!/Termasuk PPN|PPh 23 perlu diperiksa|VAT included|Check PPh 23/.test(text(dialog)),'retired tax controls are absent from the retained cost editor');
  assert.equal(dialog.findAllByType('select').filter(n=>['Bukti / invoice','Evidence / invoice'].includes(n.props['aria-label'])).length,0,'retired evidence selector is absent');
  assert.equal(evidenceBinding().props.value,'','hidden binding starts empty without choosing historical files');
  assert.equal(form.findAllByType('button').filter(n=>n.props.type==='submit').length,0,'save is not duplicated in body');
  const submit=dialog.findAllByType('button').filter(n=>n.props.type==='submit');assert.equal(submit.length,1);assert.equal(submit[0].props.form,form.props.id,'footer save targets unique useId form');
  assert(dialog.findAll(n=>typeof n.props.className==='string'&&n.props.className.split(' ').includes('max-w-4xl')).length,'responsive focused modal width');
 };
 const props={bill:{id:'bill',version,files:[]},onChanged:async()=>{if(failParent)throw Error('Parent refresh failed');props.bill={...props.bill,version};mounted.update(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(OperationalCosts,props))));}};
 await mount(OperationalCosts,props);
 assert(mounted.root.findAll(n=>n.type==='section'&&'data-operational-costs' in n.props).length,'B/L cost table has a stable root');
 assert.equal(mounted.root.findAllByType('form').length,0,'editor is not inline');assert(button('Tambah biaya'));
 assert(!button('Sinkronkan biaya bonrate'),'bonrate costs are automatic, not a manual sync action');
 assert(!text(mounted.toJSON()).includes('Ajukan biaya'));assert(text(mounted.toJSON()).includes('BON-7'));assert(text(mounted.toJSON()).includes('CONT-7'));
 assert(text(mounted.toJSON()).includes('Historical master name'),'stored snapshot survives inactive master');
 assert(text(mounted.toJSON()).includes('Belum ada tarif'),'unpriced remains explicit, never zero');
 await act(async()=>button('Tambah biaya').props.onClick());assert(mounted.root.findByProps({role:'dialog'}));assertCostLayout('id');
 for(const [label,value]of [['Uraian biaya','User entered description'],['Satuan','SHIFT']])await act(async()=>field(label).props.onChange({target:{value}}));
 await act(async()=>resolveTypes({data:{data:[{id:'forklift',code:'FORKLIFT',name:'Forklift',defaultUnit:'JAM',isActive:true},{id:'storage',name:'Storage',defaultUnit:'HARI',isActive:true},{id:'unknown',name:'Unknown reference',isActive:true},{id:'inactive',code:'OLD',name:'Disabled',defaultUnit:'JOB',isActive:false}]}}));
 assert.equal(field('Uraian biaya').props.value,'User entered description');assert.equal(field('Satuan').props.value,'SHIFT');assert.equal(field('Jenis biaya operasional').props.value,'');
 assert.deepEqual(field('Jenis biaya operasional').findAllByType('option').map(n=>({value:n.props.value,label:text(n)})),[{value:'',label:'Tanpa master / manual'},{value:'forklift',label:'Forklift'},{value:'storage',label:'Storage'},{value:'unknown',label:'Unknown reference'}],'cost options show names only with stable IDs and manual choice');
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'forklift'}}));assert.equal(field('Uraian biaya').props.value,'User entered description');
 for(const label of ['Uraian biaya','Satuan'])await act(async()=>field(label).props.onChange({target:{value:''}}));
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'forklift'}}));assert.equal(field('Uraian biaya').props.value,'Forklift');assert.equal(field('Satuan').props.value,'JAM');
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:''}}));assert.equal(field('Uraian biaya').props.value,'Forklift','manual choice retains current derived text');
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'storage'}}));assert.equal(field('Uraian biaya').props.value,'Storage','master switch replaces previous automatic description');assert.equal(field('Satuan').props.value,'HARI');
 await act(async()=>field('Uraian biaya').props.onChange({target:{value:'Forklift'}}));
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'forklift'}}));
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'storage'}}));assert.equal(field('Uraian biaya').props.value,'Forklift','intentional text matching a master is still manual');
 await act(async()=>field('Uraian biaya').props.onChange({target:{value:'Custom storage'}}));
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'forklift'}}));assert.equal(field('Uraian biaya').props.value,'Custom storage','manual description survives switch');assert.equal(field('Satuan').props.value,'JAM','automatic unit still follows master independently');
 await act(async()=>field('Satuan').props.onChange({target:{value:'SHIFT'}}));
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'unknown'}}));assert.equal(field('Uraian biaya').props.value,'Custom storage');assert.equal(field('Satuan').props.value,'SHIFT','manual unit survives missing metadata');assert.equal(field('Harga satuan').props.value,'','unknown price is not guessed');assert.equal(field('Kategori').props.value,'LOADING_UNLOADING','no inferred category');
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:''}}));assert.equal(field('Uraian biaya').props.value,'Custom storage','manual mode retains explicit text');
 await act(async()=>field('Jenis biaya operasional').props.onChange({target:{value:'forklift'}}));
 for(const [label,value]of [['Harga satuan','250'],['Kategori','DRIVER_ALLOWANCE']])await act(async()=>field(label).props.onChange({target:{value}}));
 failParent=true;await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 assert.equal(writes.length,1);assert.equal(writes[0].url,'/bl-register/bill/operational-costs');
 assert.equal(writes[0].body.version,4);assert.equal(writes[0].body.operatingCostTypeId,'forklift');assert.equal(writes[0].body.costCategory,'DRIVER_ALLOWANCE');
 assert.equal(mounted.root.findAllByType('form').length,0,'committed save closes editor even if parent refresh fails');assert(button('Tambah biaya').props.disabled,'cannot repeat committed write with stale version');
 failParent=false;await act(async()=>button('Muat ulang data').props.onClick());assert.equal(writes.length,1,'recovery is read-only');assert(!button('Tambah biaya').props.disabled);
 assert(!button('Sinkronkan biaya bonrate'));await act(async()=>button('Muat ulang data').props.onClick());assert.equal(writes.length,1,'reload never writes or syncs bonrate costs');
 await act(async()=>mounted.unmount());mounted=null;
 for(const state of [{archived:true},{deleted:true}]){await mount(OperationalCosts,{bill:{id:'bill',version,...state,files:[]},onChanged:async()=>{}});assert(button('Tambah biaya').props.disabled);assert(!button('Sinkronkan biaya bonrate'));assert.equal(mounted.root.findAllByType('form').length,0);await act(async()=>mounted.unmount());mounted=null;}
 console.log('PASS B/L modal immediate versioned save, snapshots/unpriced, late master selection, refresh-only manual/sync recovery, archive/deleted');
 // Upload contract: the POST returns a list, not an individual file. Props deliberately remain stale.
 for(const language of ['id','en']){
  const labels=language==='id'?['Tambah biaya','Uraian biaya','Satuan','Harga satuan','Bukti / invoice','Unggah bukti / invoice','Simpan biaya']:['Add cost','Cost description','Unit','Unit price','Evidence / invoice','Upload evidence / invoice','Save cost'];
  const [add,description,unit,price,evidenceLabel,upload,saveCost]=labels;
  const oldFile={id:'existing',category:'SUPPORTING',originalName:'existing.pdf'};
  const newFile={id:'uploaded',category:'INVOICE',originalName:'invoice.pdf',size:7};
  const reads=[],posts=[];let currentVersion=10,storedFiles=[oldFile];
  api.get=async url=>{reads.push(url);if(url==='/bl-register/bill')return {data:{id:'bill',version:currentVersion,files:storedFiles}};if(url==='/bl-register/bill/files')return {data:{data:storedFiles,version:currentVersion,availability:{}}};if(url.includes('/workspace'))return {data:{costs:[],totalCost:'0'}};return {data:{data:[]}};};
  api.post=async(url,body)=>{posts.push({url,body});if(url.endsWith('/files')){currentVersion++;storedFiles=[oldFile,newFile];return {data:{data:storedFiles,version:currentVersion,availability:{}}};}return {data:{}};};
  await mount(OperationalCosts,{bill:{id:'bill',version:10,files:[oldFile]},onChanged:async()=>{throw Error('Parent still stale');}},language);
  await act(async()=>button(add).props.onClick());
  for(const [label,value]of [[description,'Keep draft'],[unit,'JOB'],[price,'321']])await act(async()=>field(label).props.onChange({target:{value}}));
  const fileInput=mounted.root.findAllByType('input').find(n=>n.props.type==='file');assert(fileInput,'optional direct file input in cost dialog');assert(!fileInput.props.required);
  assert.equal(button(upload).props.type,'button','upload cannot submit the cost');
  assertCostLayout(language);assert.equal(field(evidenceLabel),undefined,'old evidence select is absent');
  const file=new File(['invoice'],'invoice.pdf',{type:'application/pdf'});
  await act(async()=>fileInput.props.onChange({target:{files:[file],value:'invoice.pdf'}}));
  assert(button(saveCost).props.disabled,'selected pending file cannot be silently omitted by saving');
  await act(async()=>button(upload).props.onClick());
  assert.equal(posts.length,1,'upload never creates a cost/payment');assert.equal(posts[0].url,'/bl-register/bill/files');assert(posts[0].body instanceof FormData);
  assert.equal(posts[0].body.get('version'),'10');assert.equal(posts[0].body.get('category'),'INVOICE');assert.equal(posts[0].body.get('file').name,'invoice.pdf');
  assert(reads.includes('/bl-register/bill'));assert(reads.includes('/bl-register/bill/files'),'independent bill and file readbacks are mandatory');
  assert.equal(evidenceBinding().props.value,'uploaded');assert(text(mounted.root.findByProps({'data-cost-evidence-status':true})).includes('invoice.pdf'),'uploaded filename is visible');assert.equal(storedFiles[0],oldFile,'historical file is retained');assert.equal(field(description).props.value,'Keep draft');assert.equal(field(price).props.value,'321');
  await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
  assert.equal(posts.length,2);assert.equal(posts[1].url,'/bl-register/bill/operational-costs');assert.equal(posts[1].body.version,11,'use readback bill version, not stale props');assert.equal(posts[1].body.evidenceFileId,'uploaded');
  await act(async()=>mounted.unmount());mounted=null;
 }
 console.log('PASS optional upload bilingual form, independent readbacks, preserved draft, stale parent version safety');
 for(const failure of ['bill','files','missing','mismatched-version']){
  const posts=[],reads=[];let fail=true,committed=false;
  const uploaded={id:'recovered',category:'INVOICE',originalName:'recovery.pdf'};
  api.get=async url=>{reads.push(url);if(url==='/bl-register/bill'){if(fail&&failure==='bill')throw Error('Bill unavailable');return {data:{id:'bill',version:21,files:[uploaded]}};}if(url==='/bl-register/bill/files'){if(fail&&failure==='files')throw Error('Files unavailable');return {data:{data:fail&&failure==='missing'?[]:[uploaded],version:fail&&failure==='mismatched-version'?20:21}};}return {data:{data:[],costs:[],totalCost:'0'}};};
  api.post=async(url,body)=>{posts.push({url,body});committed=true;return {data:{data:[uploaded],version:21}};};
  await mount(OperationalCosts,{bill:{id:'bill',version:20,files:[]},onChanged:async()=>{throw Error('Parent remains unavailable');}});
  await act(async()=>button('Tambah biaya').props.onClick());
  for(const [label,value]of [['Uraian biaya','Recovery draft'],['Satuan','JOB'],['Harga satuan','700']])await act(async()=>field(label).props.onChange({target:{value}}));
  let fileInput=()=>mounted.root.findAllByType('input').find(n=>n.props.type==='file');
  await act(async()=>fileInput().props.onChange({target:{files:[new File(['x'],'recovery.pdf')]}}));
  await act(async()=>button('Unggah bukti / invoice').props.onClick());assert(committed);
  assert(reads.includes('/bl-register/bill'));assert(reads.includes('/bl-register/bill/files'));
  assert(button('Simpan biaya').props.disabled);assert(button('Unggah bukti / invoice').props.disabled);assert(mounted.root.findByType('fieldset').props.disabled);
  await act(async()=>{button('Unggah bukti / invoice').props.onClick();mounted.root.findByType('form').props.onSubmit({preventDefault(){}});});assert.equal(posts.length,1,'committed upload locks all POST retries');
  fail=false;await act(async()=>button('Muat ulang data').props.onClick());assert.equal(posts.length,1,'read-only recovery never reuploads');
  assert.equal(evidenceBinding().props.value,'recovered');assert.equal(field('Uraian biaya').props.value,'Recovery draft');assert(!button('Simpan biaya').props.disabled);
  await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));assert.equal(posts.length,2);assert.equal(posts[1].body.version,21);assert.equal(posts[1].body.evidenceFileId,'recovered');
  await act(async()=>mounted.unmount());mounted=null;
 }
 // A rejected precommit request retains file/draft and can be retried. Oversized files never reach POST.
 {
  let fail=true,count=0;const uploaded={id:'retry',category:'INVOICE',originalName:'retry.pdf'};
  api.get=async url=>url==='/bl-register/bill'?{data:{id:'bill',version:31}}:url.endsWith('/files')?{data:{data:[uploaded],version:31}}:{data:{data:[],costs:[]}};
  api.post=async()=>{count++;if(fail)throw Error('Precommit rejected');return {data:{data:[uploaded],version:31}};};
  await mount(OperationalCosts,{bill:{id:'bill',version:30,files:[]}});await act(async()=>button('Tambah biaya').props.onClick());
  const fileInput=()=>mounted.root.findAllByType('input').find(n=>n.props.type==='file');
  await act(async()=>fileInput().props.onChange({target:{files:[{size:5*1024*1024+1}]}}));await act(async()=>button('Unggah bukti / invoice').props.onClick());assert.equal(count,0);assert(text(mounted.toJSON()).includes('Ukuran file maksimal 5 MB.'));
  await act(async()=>fileInput().props.onChange({target:{files:[new File(['x'],'retry.pdf')]}}));await act(async()=>button('Unggah bukti / invoice').props.onClick());assert.equal(count,1);assert(!button('Unggah bukti / invoice').props.disabled);
  fail=false;await act(async()=>button('Unggah bukti / invoice').props.onClick());assert.equal(count,2);assert.equal(evidenceBinding().props.value,'retry');
  await act(async()=>mounted.unmount());mounted=null;
 }
 // Cancelling an unsaved editor must not carry an invisible pending File into a new cost.
 {
  api.get=async()=>({data:{data:[],costs:[]}});let count=0;api.post=async()=>{count++;return {data:{}};};
  await mount(OperationalCosts,{bill:{id:'bill',version:40,files:[]}});await act(async()=>button('Tambah biaya').props.onClick());
  await act(async()=>mounted.root.findAllByType('input').find(n=>n.props.type==='file').props.onChange({target:{files:[new File(['x'],'cancelled.pdf')]}}));
  await act(async()=>mounted.root.findAll(n=>n.props.role==='dialog')[0].findAllByType('button').find(n=>n.props['aria-label']==='Tutup').props.onClick());
  await act(async()=>button('Tambah biaya').props.onClick());assert(button('Unggah bukti / invoice').props.disabled,'new editor has no stale hidden pending file');
  await act(async()=>mounted.unmount());mounted=null;assert.equal(count,0);
 }
 console.log('PASS committed upload recovery: bill/files failures, missing file, incoherent versions; precommit retry; oversized no request; cancel reset');
 api.get=async()=>({data:{byBill:[{billId:'bill',billNumber:'BL-1',bonrateCost:'75',manualCost:'25',totalCost:'100',unpricedCount:1}],data:[{...history,billId:'bill',billNumber:'BL-1'}],totalCost:'100',legacySharedCosts:[{id:'legacy',description:'Old shared cost',estimatedAmount:'999',status:'PROPOSED'}]}});
 await mount(JourneyCosts,{journey:{id:'journey',bills:[]}});
 assert(!button('Tambah biaya'));assert(!button('Ajukan biaya'));assert.equal(mounted.root.findAllByType('form').length,0);
 assert(text(mounted.toJSON()).includes('BL-1'));assert(text(mounted.toJSON()).includes('Old shared cost'));
 assert(mounted.root.findAllByType('a').some(n=>n.props.href==='/bl-register/bill?tab=costs'),'summary links to owning B/L costs');
 assert(text(mounted.toJSON()).includes('tidak termasuk total'),'legacy shared records explicitly excluded');
 console.log('PASS vessel read-only B/L summaries, detail links, separate legacy costs excluded from total');
} finally {if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
