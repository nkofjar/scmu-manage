import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {homedir} from 'node:os';
const scratch=join(homedir(),'AppData','Local','hermes','cache','scratch');
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter,Routes,Route}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener:()=>{},removeEventListener:()=>{}};
globalThis.localStorage={getItem:()=>null,setItem:()=>{}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener:()=>{},removeEventListener:()=>{}};
globalThis.__journeyTestAPI=Object.fromEntries(['get','post','put','delete','patch'].map(method=>[method,async()=>{throw Error('Unconfigured isolated API: '+method);} ]));
const server=await createServer({configFile:false,esbuild:{jsx:'automatic'},envFile:false,cacheDir:join(process.env.TMPDIR,'journey-simplification-vite'),root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',plugins:[{name:'isolated-journey-api',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source))return '\0isolated-journey-api';},load(id){if(id==='\0isolated-journey-api')return 'export default globalThis.__journeyTestAPI;';}}]});let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {default:Journey,JourneyBillTable}=await server.ssrLoadModule('/src/pages/Shipments/JourneyDetail.jsx');
 const {DataTable}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx'),{default:api}=await server.ssrLoadModule('/src/api/client.js');
 const files=[{id:'bl1',category:'FINAL',originalName:'BL-A.pdf'},{id:'bl2',category:'DRAFT',originalName:'BL-A-draft.pdf'},{id:'pl',category:'PACKING_LIST',originalName:'PL-A.xlsx',scope:{type:'SHARED',billIds:['a','b']}},{id:'out',category:'INTERNAL_PACKING_RECAP',originalName:'RPL.xlsx'}];
 const bill={id:'a',billNumber:'BL-A',journeyId:'j',version:8,containers:[{number:'CONT-A',size:'20'}],files,registerData:{},workflow:{sourceType:'PARTNER_PL'},packingStatus:{detailReady:false}};
 const journey={id:'j',version:4,label:'SHIP — V1',number:'J',vesselName:'SHIP',voyageNumber:'1',origin:'SURABAYA',data:{periodConfirmed:true},origins:['SURABAYA','MAKASSAR'],bills:[bill],billCount:1,containerCount:0,documentCount:4};
 const mount=async(node,url='/shipments/j?tab=summary',language='id')=>{if(mounted)await act(async()=>mounted.unmount());await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{initialEntries:[url],future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(AuthProvider,null,node))));});};
 const text=n=>typeof n==='string'?n:n?.children?.map(text).join('')||'';const button=label=>mounted.root.findAllByType('button').find(n=>text(n)===label);const click=async label=>{const b=button(label);assert(b,'Missing '+label);assert(!b.props.disabled,'Disabled '+label);await act(async()=>b.props.onClick());};
 // Exercise the real history table, not a synthetic serializer or mocked child.
 const {default:JourneyActivity}=await server.ssrLoadModule('/src/pages/Shipments/JourneyActivity.jsx');
 const historyEnvelope=rows=>({data:rows,total:rows.length,page:1,limit:10});
 const activityRows=[
  {id:'malformed',action:'VOYAGE_PACKING_CREATED',metadata:{snapshot:{records:{billNumber:'NEVER-DUMP'},number:{toString:'NEVER-COERCE'},containerCount:0}},createdAt:'2026-11-18T01:02:03.000Z',user:{name:'Fixture user'}},
  {id:'nulls',action:'VOYAGE_PACKING_CREATED',metadata:{snapshot:{records:[null,{billNumber:{secret:'NEVER-DUMP'}},'NEVER-DUMP']}}},
  {id:'coercion',action:{toString(){assert.fail('Action object must never be coerced');}},createdAt:{slice(){assert.fail('Date object must never be coerced');}},user:{name:{toString(){assert.fail('User object must never be coerced');}}},metadata:{number:{toString(){assert.fail('Metadata object must never be coerced');}},originalName:['NEVER-DUMP'],snapshot:[]}},
 ];
 for(const language of ['id','en']){
  api.get=async url=>{assert(url.startsWith('/journeys/j/activity?'));return {data:historyEnvelope(activityRows)};};
  await mount(React.createElement(JourneyActivity,{journeyId:'j'}),'/',language);
  assert(text(mounted.toJSON()).includes(language==='id'?'Packing List kapal dibuat':'Vessel Packing List created'));
  assert(!text(mounted.toJSON()).includes('NEVER-DUMP'),'Malformed metadata is omitted, never dumped');
  assert(!text(mounted.toJSON()).includes('[object Object]'),'Objects never stringify into historical details');
 }
 console.log('PASS mounted bilingual activity safely omits malformed records and object-valued metadata');
 const readableRows=[
  {id:'saved',action:'JOURNEY_UPDATED',metadata:{fields:{vesselName:'KM READABLE',voyageNumber:'12',period:'2026-11',destination:'AMBON',departureDate:'2026-11-17T00:00:00.000Z',arrivalDate:'2026-11-19',notes:'NEVER-DUMP'},secret:'NEVER-DUMP'}},
  {id:'schedule',action:'JOURNEY_DEADLINES_UPDATED',metadata:{before:{storageUntil:'2026-11-20'},deadlines:{etaDate:'2026-11-19',storageUntil:'2026-11-21',demurrageFrom:null,emptyReturnDue:'2026-11-28'}}},
  {id:'packed',action:'VOYAGE_PACKING_CREATED',metadata:{snapshot:{number:'RPL-READABLE',records:[{billNumber:'BL-FIRST'},{billNumber:'BL-SECOND'}],containerCount:2,secret:'NEVER-DUMP'}}},
  {id:'deleted',action:'JOURNEY_FILE_REMOVED',metadata:{originalName:'<img src=x onerror=alert(1)>.pdf',reason:'Wrong upload',category:'INTERNAL_PACKING_RECAP',fileId:'NEVER-DUMP'}},
  {id:'restored',action:'JOURNEY_RESTORED',metadata:{previous:{reason:'Historical reason',deletedByName:'Old operator',billIds:['NEVER-DUMP']}}},
  {id:'archived',action:'JOURNEY_ARCHIVED',metadata:{archived:true}},
  {id:'linked',action:'JOURNEY_FILE_LINKS_UPDATED',metadata:{billIds:['NEVER-DUMP']}},
  ...['JOURNEY_SUPPORTING_FILE_UPLOADED','JOURNEY_PACKING_FILE_UPLOADED','DRIVER_EVIDENCE_UPLOADED','UNRECOGNIZED_INTERNAL_ENUM','constructor'].map((action,index)=>({id:'extra-'+index,action,metadata:{snapshot:{secret:'NEVER-DUMP'}}})),
 ];
 for(const language of ['id','en']){
  api.get=async()=>({data:historyEnvelope(readableRows)});
  await mount(React.createElement(JourneyActivity,{journeyId:'j'}),'/',language);
  const rendered=text(mounted.toJSON());
  assert.deepEqual(mounted.root.findAllByType('th').map(text),language==='id'?['No.','Tanggal','Kegiatan','Pengguna','Rincian']:['No.','Date','Activity','User','Details'],'History table headers are bilingual');
  for(const value of ['KM READABLE','12','2026-11','AMBON','2026-11-17','2026-11-19','2026-11-21','2026-11-28','RPL-READABLE','BL-FIRST, BL-SECOND','Wrong upload','Historical reason','Old operator'])assert(rendered.includes(value),'Allowlisted real metadata must be readable: '+value);
  assert(rendered.includes(language==='id'?'Tidak ada rincian tambahan.':'No additional details.'));
  assert(rendered.includes(language==='id'?'Diarsipkan':'Archived'));
  for(const label of (language==='id'?['Status arsip pengiriman diubah','Tautan dokumen diperbarui','Dokumen pendukung diunggah','Packing List diunggah','Bukti bonrate diunggah','Aktivitas pengiriman']:['Shipment archive status changed','Document links updated','Supporting document uploaded','Packing List uploaded','Bonrate evidence uploaded','Shipment activity']))assert(rendered.includes(label),'Human readable action: '+label);
  assert(!/NEVER-DUMP|INTERNAL_PACKING_RECAP|UNRECOGNIZED_INTERNAL_ENUM|JOURNEY_|DRIVER_EVIDENCE/.test(rendered),'No raw enum, identity or snapshot dumps');
  assert.equal(mounted.root.findAllByType('img').length,0,'Filename text is escaped by React');
 }
 console.log('PASS bilingual readable actual history metadata shapes without raw enums or snapshots');
 const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
 for(const language of ['id','en']){
  const pending=deferred(),activityReads=[];
  api.get=async url=>{activityReads.push(url);return pending.promise;};
  await mount(React.createElement(JourneyActivity,{journeyId:'j'}),'/',language);
  assert.equal(mounted.root.findByType('table').props['aria-busy'],true,'Loading state retained');
  await act(async()=>pending.resolve({data:{data:[readableRows[2]],total:21,page:1,limit:10}}));
  assert.equal(mounted.root.findByType(DataTable).props.pagination.total,21,'Real server total retained');
  api.get=async url=>{activityReads.push(url);const page=Number(new URLSearchParams(url.split('?')[1]).get('page'));return {data:{data:[{id:'page-'+page,action:'JOURNEY_CREATED',metadata:{number:'PAGE-'+page}}],total:21,page,limit:10}};};
  await click(language==='id'?'Berikutnya':'Next');
  assert.equal(new URLSearchParams(activityReads.at(-1).split('?')[1]).get('page'),'2','Pagination issues real scoped page read');
  assert(text(mounted.toJSON()).includes('PAGE-2'));
  api.get=async()=>({data:historyEnvelope([])});
  await mount(React.createElement(JourneyActivity,{journeyId:'j'}),'/',language);
  assert(text(mounted.toJSON()).includes(language==='id'?'Belum ada riwayat pengiriman.':'No shipment activity yet.'),'Localized empty history retained');
  api.get=async()=>{throw Error('Fixture history read failed');};
  await mount(React.createElement(JourneyActivity,{journeyId:'j'}),'/',language);
  assert(text(mounted.toJSON()).includes('Fixture history read failed'),'History read error is visible');
 }
 console.log('PASS mounted bilingual history loading, server pagination, empty and error states');
 let removed,opened;
 await mount(React.createElement(JourneyBillTable,{bills:[bill],onDelete:b=>removed=b,onReview:b=>opened=b.id}));
 const table=mounted.root.findByType(DataTable);
 assert(!table.props.columns.some(c=>c.key==='packing'),'Journey table omits Packing List column');
 assert(table.props.columns.some(c=>c.key==='deliveryOrder'));
 assert(!table.props.columns.some(c=>c.key==='docs'||c.label==='File B/L'));
 assert.equal(table.props.columns.find(c=>c.key==='billNumber').render(bill).props.to,'/bl-register/a');
 assert.equal(table.props.columns.find(c=>c.key==='actions').items[0].variant,'primary');
 await click('Ubah B/L');assert.equal(opened,'a');
 assert(!button('Upload PL mitra')&&!button('Kelola PL'));
 await click('Hapus file B/L');assert.equal(removed.id,'a');
 const {default:RegisterForm}=await server.ssrLoadModule('/src/pages/BL/RegisterForm.jsx');
 for(const language of ['id','en'])for(const grossWeightKg of [0,'901.25']) {
  const initial={id:'legacy',version:5,billNumber:'BL-LEGACY',grossWeightKg,notes:'LEGACY-NOTES',issueDate:'2026-04-01',onBoardDate:'2026-04-02',containers:[{number:'CONT-LEGACY',seal:'SEAL-LEGACY',size:'40'}],register:{dateMeaning:'VESSEL',departureDate:'2026-04-03',arrivalDate:'2026-04-04',quantity20:0,quantity21:7,quantity40:2,cargoDescription:'LEGACY-CARGO',additionalNotes:'LEGACY-ADDITIONAL',documentPolicy:'BL_AND_PACKING',includeInPackingHeader:false}};
  const before=structuredClone(initial);let stored=structuredClone(initial),sent,confirmed;
  api.get=async url=>({data:url==='/bl-register/legacy'?structuredClone(stored):{data:[]}});
  api.put=async(url,body)=>{assert.equal(url,'/bl-register/legacy');sent=structuredClone(body);stored={...stored,...body,version:6};return {data:structuredClone(stored)};};
  if(mounted)await act(async()=>mounted.unmount());
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(RegisterForm,{initial,onSaved:value=>confirmed=value}))));});
  const inContainerEditor=node=>{for(let parent=node.parent;parent;parent=parent.parent)if(parent.props['data-register-containers']!==undefined)return true;return false;};
  const controls=mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)&&!inContainerEditor(n)).map(n=>n.props['aria-label']);
  assert.equal(mounted.root.findAll(n=>n.type==='input'&&inContainerEditor(n)&&n.props['aria-label']===(language==='id'?'Uraian muatan':'Cargo description')).length,1,'Per-container cargo correction remains available independently of the retired register cargo field');
  for(const label of ['Berat kotor (kg)','Gross weight (kg)','Jumlah 20','Jumlah 21','Jumlah 40','Uraian barang','Cargo description','Notes','Catatan','Dokumen dari mitra','Documents from partner'])assert(!controls.includes(label),'Retired field is absent: '+label);
  const identity=mounted.root.findAllByType('input').find(n=>n.props.value==='BL-LEGACY');
  await act(async()=>identity.props.onChange({target:{value:'BL-UPDATED'}}));
  await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
  assert.equal(sent.billNumber,'BL-UPDATED');assert.equal(confirmed.billNumber,'BL-UPDATED');
  for(const key of ['notes','grossWeightKg','issueDate','onBoardDate','containers'])assert.deepEqual(sent[key],initial[key],'Hidden/retained payload preserves '+key);
  assert.deepEqual(sent.register,initial.register,'Hidden register fields retain zeros, false, nonempty values and dates');
  for(const key of ['notes','grossWeightKg','register','containers'])assert.deepEqual(confirmed[key],initial[key],'Independent fixture reload retains '+key);
  assert.deepEqual(initial,before,'Form does not mutate initial data');
 }
 console.log('PASS bilingual edit save/reload preserves hidden legacy cargo/policy values, explicit zero and false, containers and dates');
 const deadlineEnvelope={version:4,deadlines:{etaDate:null,storageUntil:null,demurrageFrom:null,emptyReturnDue:null},legacyDeadlines:[]};
 const reads=[],writes=[];api.get=async url=>{reads.push(url);if(url==='/journeys/j/deadlines')return {data:deadlineEnvelope};if(url==='/journeys/j')return {data:journey};if(url==='/bl-register/a/files')return {data:{version:9,data:files}};return {data:{data:[],total:0}};};
 api.post=async(url,body)=>{writes.push({url,body});return {data:{}};};
 const page=React.createElement(Routes,null,React.createElement(Route,{path:'/shipments/:id',element:React.createElement(Journey)}));
 await mount(page);
 const tabs=mounted.root.findAll(n=>n.props.role==='tab');
 assert.deepEqual(tabs.map(text),['Ringkasan kapal','Dokumen kapal','Rekap biaya','Riwayat']);
 assert.equal(text(mounted.root.findByType('h1')),'SHIP / 1');
 assert(text(mounted.toJSON()).includes('PENGIRIMAN KAPAL'));
 assert(!button('Ubah data kapal'),'Schedule and vessel edits belong to saved shipment editor');
 assert(!mounted.root.findAll(n=>n.props['data-journey-deadlines']!==undefined).length);
 assert.equal(mounted.root.findAllByType(JourneyBillTable).length,1,'Summary is the B/L table');
 assert(tabs.some(n=>text(n)==='Rekap biaya'));
 assert(!tabs.some(n=>text(n).includes('Packing List')));
 const toolbar=mounted.root.find(n=>n.props['data-journey-bill-actions']!==undefined);
 assert.deepEqual(toolbar.findAllByType('button').map(text),['Buka Packing List','Download Packing List','Rekapan biaya']);
 assert(!button('Tambah B/L')&&!button('Unggah dokumen')&&!button('Isi manual'));
 assert.equal(writes.length,0);
 assert(!JSON.stringify(mounted.toJSON()).includes('Lampiran tersimpan'),'No saved attachment section in Summary');
 assert(!mounted.root.findAll(n=>n.props['data-shipment-packing']!==undefined).length,'No standalone recap card below the table');
 assert(!mounted.root.findAllByType('a').some(n=>/recapFiles=1|legacyFiles=1/.test(n.props.href||'')),'No archive or recap history links in Summary');
 await click('Unggah DO');assert(mounted.root.findAll(n=>n.props['data-bill-delivery-order']!==undefined).length,'DO action opens selected B/L manager');
 await click('Tutup');
 await click('Hapus file B/L');
 const deletion=mounted.root.findAllByType('form').find(n=>n.props['data-bl-file-delete']!==undefined);assert(deletion,'Dedicated B/L deletion dialog');assert(text(deletion).includes('BL-A-draft.pdf'));assert(!text(deletion).includes('PL-A.xlsx'),'Delete dialog lists B/L files only; source link remains visible in underlying B/L row');
 let checks=mounted.root.findAllByType('input').filter(n=>n.props.type==='checkbox');assert(checks.length>=2);
 await act(async()=>checks[0].props.onChange({target:{checked:true}}));
 const reason=mounted.root.findByType('textarea');await act(async()=>reason.props.onChange({target:{value:'Salah unggah'}}));
 const form=mounted.root.findAllByType('form').find(n=>n.props['data-bl-file-delete']!==undefined);assert(form,'Dedicated attachment deletion form');
 await act(async()=>form.props.onSubmit({preventDefault(){}}));
 assert.deepEqual(writes,[{url:'/bl-register/a/files/delete',body:{fileIds:['bl1'],version:9,reason:'Salah unggah'}}]);
 // Read-only B/L rows must never enable attachment deletion.
 await mount(React.createElement(JourneyBillTable,{bills:[bill],readonly:true,onDelete(){throw Error('readonly delete');}}));
 assert(button('Hapus file B/L').props.disabled);
 // Conflicts retain the dialog and require a fresh version and a new selection.
 await mount(page,'/shipments/j?tab=bills');await click('Hapus file B/L');
 assert(button('Konfirmasi hapus lampiran').props.disabled);
 await act(async()=>mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox').props.onChange({target:{checked:true}}));
 assert(button('Konfirmasi hapus lampiran').props.disabled,'A reason is mandatory');
 await act(async()=>mounted.root.findByType('textarea').props.onChange({target:{value:'Salah file'}}));
 api.post=async()=>{throw {response:{status:409,data:{message:'Version conflict'}}};};
 await act(async()=>mounted.root.findAllByType('form').find(n=>n.props['data-bl-file-delete']!==undefined).props.onSubmit({preventDefault(){}}));
 assert(button('Konfirmasi hapus lampiran').props.disabled,'Conflict blocks repeated mutation');
 await click('Muat ulang data');assert(button('Konfirmasi hapus lampiran').props.disabled,'Reload clears stale selection');
 assert(mounted.root.findAllByType('input').filter(n=>n.props.type==='checkbox').every(n=>!n.props.checked));
 await mount(page,'/shipments/j?tab=packing');
 const html=JSON.stringify(mounted.toJSON());assert(html.includes('Download Packing List'));assert(!html.includes('PL-A.xlsx'));
 assert(!button('Upload PL mitra')&&!button('Kelola PL'));
 await mount(page,'/shipments/j?tab=bills&packingBill=foreign');
 assert(text(mounted.toJSON()).includes('B/L tidak tersedia pada pengiriman ini.'));
 assert(!reads.includes('/journeys/j/files'));
 assert(!button('Arsip rekap & unggah PL bersama'));
 assert(!button('Rekap barang dari Packing List'));
 assert(button('Download Packing List'));
 assert(!button('Download Packing List').props.disabled,'Partner PL detail is optional');
 api.get=async url=>url==='/bl-register/a'?{data:bill}:url==='/journeys/j'?{data:journey}:{data:{data:[]}};
 await click('Download Packing List');
 assert(mounted.root.findAll(n=>n.props['data-voyage-packing']!==undefined).length,'Unified workflow opens for this journey');
 api.get=async url=>url==='/bl-register/a'?{data:bill}:url==='/journeys/j'?{data:journey}:{data:{data:[{id:'history',category:'INTERNAL_PACKING_RECAP',source:'BILL',originalName:'Rekap-kapal.xlsx',note:'Rekap Packing List kapal; RPL',endpoint:'/bl-register/a/files/history',billIds:['a'],billNumbers:['BL-A'],createdAt:'2026-04-01'},{id:'partner',category:'PACKING_LIST',originalName:'Sumber-mitra.xlsx',billNumbers:[],billIds:[]},{id:'local',category:'INTERNAL_PACKING_LIST',originalName:'Kepala-BL.xlsx',billNumbers:[],billIds:[]}]}};
 await mount(page,'/shipments/j?tab=bills&recapFiles=1');
 const archive=JSON.stringify(mounted.toJSON());assert(!archive.includes('Rekap-kapal.xlsx'),'Retired recap deep link cannot reopen history');
 assert(!archive.includes('Hasil dan riwayat rekap pengiriman'),'Retired recap dialog is absent');
 assert(!mounted.root.findAll(n=>n.props['data-shipment-recap-history']!==undefined).length);
 assert(button('Download Packing List'),'Legacy recap URL retains creation');
 await click('Download Packing List');
 assert(!button('Hasil tersimpan & revisi'),'Create recap dialog has no retired history trigger');
 assert(mounted.root.findAll(n=>n.props['data-voyage-packing']!==undefined).length,'Creation still opens');
 await mount(page,'/shipments/j?tab=history&recapFiles=1');
 assert(mounted.root.findAll(n=>n.props.role==='tab'&&n.props['aria-selected']&&text(n)==='Riwayat').length,'Ordinary activity history remains reachable');
 await mount(page,'/shipments/j?legacyFiles=1');
 assert(JSON.stringify(mounted.toJSON()).includes('Arsip berkas asli'),'Normal legacy file archive remains available');
 assert(JSON.stringify(mounted.toJSON()).includes('Rekap-kapal.xlsx'),'Stored recap file remains in normal original-file archive');
 api.get=async url=>url==='/journeys/j'?{data:journey}:url==='/bl-register/a/files'?{data:{version:9,data:files}}:{data:{data:[],total:0}};
 const {default:DeleteBillFiles}=await server.ssrLoadModule('/src/pages/Shipments/DeleteBillFiles.jsx');
 let posts=0,refreshes=0,closed=0;api.post=async()=>{posts++;return {data:{}};};
 await mount(React.createElement(DeleteBillFiles,{bill,onClose:()=>closed++,onSaved:async()=>{if(++refreshes===1)throw Error('refresh unavailable');}}));
 await act(async()=>mounted.root.findAllByType('input').find(n=>n.props.type==='checkbox').props.onChange({target:{checked:true}}));
 await act(async()=>mounted.root.findByType('textarea').props.onChange({target:{value:'Salah unggah'}}));
 const submitDelete=()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}});
 await act(async()=>submitDelete());assert.equal(posts,1);
 assert(button('Konfirmasi hapus lampiran').props.disabled,'Committed deletion must not become retryable after refresh failure');
 await act(async()=>submitDelete());assert.equal(posts,1,'No second delete even on direct form submission');
 await click('Muat ulang data');assert.equal(posts,1);assert.equal(refreshes,2);assert.equal(closed,1);
 await mount(page,'/shipments/j?tab=documents');
 assert(!mounted.root.findAllByType('a').some(n=>n.props.href==='?tab=driver-bons'),'No obsolete voyage driver link');
 assert(mounted.root.findAll(n=>n.props['data-shipping-files']!==undefined).length,'Documents deep link opens shipping tab');
 assert(mounted.root.findAll(n=>n.props.role==='tab'&&n.props['aria-selected']&&text(n)==='Dokumen kapal').length,'Documents tab is selected by URL');
 assert(!mounted.root.findAll(n=>n.props['data-journey-documents']!==undefined).length,'Old documents URL must not mount supporting upload UI');
 // Retained legacy operations URLs describe only the Bonrate workflow, not retired quotas/payroll.
 api.get=async url=>({data:url==='/journeys/j'?journey:url==='/journeys/j/driver-operations'?{version:4,works:[],legacy:[],containers:[],files:[],bills:[bill]}:{data:[]}});
 const {DetailModal}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 for(const language of ['id','en']){
 await mount(page,'/shipments/j?operations=1',language);
 const operationsModal=mounted.root.findByType(DetailModal);
 const description=operationsModal.findAllByType('p').find(n=>n.props.className==='text-sm text-amber-600 mb-4');
 assert(description,'Legacy operations URL retains its explanatory text');
 assert(/bonrate/i.test(text(description)),'Legacy operations description is Bonrate-only');
 assert(!/jatah|upah|payroll|pembayaran|quota|allowance|payment/i.test(text(description)),'Description must not advertise retired quota, payroll or payment workflows');
 assert(mounted.root.findAll(n=>n.props['data-driver-operations']!==undefined).length,'Retained URL still opens Bonrate');
 }
 console.log('PASS journey source counts, attachment-only deletion, refresh recovery, receipt navigation, simplified packing and bilingual Bonrate-only legacy operations description');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;delete globalThis.window;delete globalThis.document;delete globalThis.localStorage;delete globalThis.__journeyTestAPI;}