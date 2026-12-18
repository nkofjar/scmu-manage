import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm,readFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=children=>children;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://127.0.0.1'},addEventListener(){},removeEventListener(){}};
const scratch=process.env.SCMU_TEST_SCRATCH || tmpdir();
await mkdir(scratch,{recursive:true});
const cacheDir=await mkdtemp(path.join(scratch,'voyage-mixed-source-'));
const sourceURL=new URL('../frontend/src/pages/BL/VoyagePacking.jsx',import.meta.url),before=await readFile(sourceURL);
const api=globalThis.__mixedSourceAPI={};
const server=await createServer({configFile:false,envFile:false,cacheDir,root:fileURLToPath(new URL('../frontend',import.meta.url)),esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',plugins:[{name:'mixed-source-api-boundary',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source.replaceAll('\\','/')))return '\0mixed-source-api';},load(id){if(id==='\0mixed-source-api')return 'export default globalThis.__mixedSourceAPI;';}}]});
let mounted,failures=0;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Manager}=await server.ssrLoadModule('/src/pages/BL/VoyagePacking.jsx');
 const fixture=(partner=true)=>['a','b'].map((id,index)=>({billId:id,billNumber:'BL-'+id,sender:'Sender '+id,recipient:'Recipient '+id,sourceSender:'Original sender '+id,sourceRecipient:'Original recipient '+id,order:index,...(partner&&id==='a'?{sourceDocument:{fileId:'partner-a'}}:{}),rows:[{key:id+':row',number:'C-'+id,seal:'SEAL-'+id,sourceType:partner&&id==='a'?'PARTNER_PL':'BL_MANUAL',description:'Cargo '+id,quantity:index+2,unit:'SAK',notes:''}]}));
 let records,requests=[];
 const response=body=>{
  const values=structuredClone(records);
  for(const record of values){Object.assign(record,body.config?.records?.find(r=>r.billId===record.billId));for(const row of record.rows)Object.assign(row,body.config?.rows?.find(r=>r.key===row.key));}
  return {documentScope:body.outputScope,journeyId:'j',title:'PACKING LIST KANTOR C',number:'PL',vesselName:'SHIP',voyageNumber:'V1',sourceFirst:values.some(r=>r.sourceDocument),selection:body.selection,records:values,groups:values.map(r=>({key:r.billId,sender:r.sender,recipient:r.recipient,billNumbers:[r.billNumber],rows:r.rows})),containerCount:values.length,warnings:[],fingerprint:'synthetic-mixed'};
 };
 const mount=async(values=fixture())=>{
  if(mounted)await act(async()=>mounted.unmount());records=values;requests=[];
  api.get=async url=>{assert(['/bl-register/a','/bl-register/b'].includes(url),'Unexpected GET '+url);return {data:{id:url.split('/').at(-1),version:1,journeyId:'j',containers:[]}};};
  api.post=async(url,body)=>{assert.equal(url,'/operations/voyage-packing/preview','Only synthetic preview requests are permitted');requests.push(structuredClone(body));return {data:response(body)};};
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(Manager,{initialIds:['a','b'],lockSelection:true,expectedJourneyId:'j',onClose(){}}))));});
 };
 const text=node=>typeof node==='string'?node:node?.children?.map(text).join('')||'';
 const button=label=>mounted.root.findAllByType('button').find(n=>text(n)===label);
 const field=label=>mounted.root.findByProps({'aria-label':label});
 const stage=()=>mounted.root.findByProps({'data-voyage-packing':true}).props['data-stage'];
 const edit=async()=>{assert(button('Ubah rincian'),'Mixed preview must expose Ubah rincian for its B/L/manual fallback');await act(async()=>button('Ubah rincian').props.onClick());assert.equal(stage(),'EDIT');};
 const set=async(label,value)=>act(async()=>field(label).props.onChange({target:{value}}));
 const run=async(name,fn)=>{if(process.env.CASE&&!name.includes(process.env.CASE))return;try{await fn();console.log('PASS '+name);}catch(e){failures++;console.error('FAIL '+name+': '+e.message);}};
 await run('mixed preview edits fallback and sends both sources in one common template',async()=>{
  await mount();await edit();
  for(const [label,value] of [['Pengirim cetak BL-b','Manual sender'],['Penerima / tujuan lapangan BL-b','Manual recipient'],['Uraian cetak C-b','Manual cargo'],['Jumlah kemasan C-b','19'],['Satuan C-b','BOX']]){assert(!field(label).props.disabled,'Fallback must remain editable: '+label);await set(label,value);}
  await act(async()=>button('Pratinjau rekap').props.onClick());assert.equal(stage(),'PREVIEW');
  const body=requests.at(-1);assert.equal(body.config.title,'PACKING LIST KANTOR C');assert.deepEqual(body.selection,[{id:'a',version:1},{id:'b',version:1}]);
  assert.equal(body.config.records.find(r=>r.billId==='b').sender,'Manual sender');assert.equal(body.config.records.find(r=>r.billId==='b').recipient,'Manual recipient');
  const row=body.config.rows.find(r=>r.key==='b:row');assert.equal(row.description,'Manual cargo');assert.equal(row.quantity,'19');assert.equal(row.unit,'BOX');
  assert(JSON.stringify(mounted.toJSON()).includes('Manual cargo'),'Fresh preview must show the edited fallback');
 });
 await run('mixed editor disables independent partner identities and cargo with guarded handlers',async()=>{
  await mount();await edit();
  const protectedLabels=['Pengirim cetak BL-a','Penerima / tujuan lapangan BL-a','Uraian cetak C-a','Jumlah kemasan C-a','Satuan C-a'];
  for(const label of protectedLabels)assert(field(label).props.disabled,'Independent partner field must be disabled: '+label);
  assert(field('Sumber muatan C-a').props.disabled,'Independent partner source cannot switch to B/L/manual');
  const count=requests.length;await set('Sumber muatan C-a','BL_MANUAL');assert.equal(requests.length,count,'Forged source handler must not request a source downgrade');
  for(const label of protectedLabels){const original=field(label).props.value;await set(label,'FORGED');assert.equal(field(label).props.value,original,'Disabled handler must preserve '+label);}
  await set('Urutan B/L BL-a','8');await set('Catatan kontainer C-a','Operational note');
  await act(async()=>button('Pratinjau rekap').props.onClick());
  const config=requests.at(-1).config,partner=config.records.find(r=>r.billId==='a'),row=config.rows.find(r=>r.key==='a:row');
  assert.equal(partner.sender,'Sender a');assert.equal(partner.recipient,'Recipient a');assert.equal(partner.order,'8');
  assert.equal(row.sourceType,'PARTNER_PL');assert.equal(row.description,'Cargo a');assert.equal(row.quantity,2);assert.equal(row.unit,'SAK');assert.equal(row.notes,'Operational note');
 });
 await run('retained legacy field handlers cannot overwrite newly independent partner records',async()=>{
  await mount(fixture(false));await edit();
  const retained=['Pengirim cetak BL-a','Penerima / tujuan lapangan BL-a','Uraian cetak C-a','Jumlah kemasan C-a','Satuan C-a','Sumber muatan C-a'].map(label=>({label,onChange:field(label).props.onChange}));
  records=fixture();await act(async()=>button('Pratinjau rekap').props.onClick());await edit();const count=requests.length;
  for(const {onChange} of retained)await act(async()=>onChange({target:{value:'FORGED'}}));
  assert.equal(requests.length,count,'Retained legacy source callback must not issue a downgrade request');
  for(const {label} of retained)assert.notEqual(field(label).props.value,'FORGED','Retained callback must read current source authority: '+label);
 });
 await run('confirmed manual cargo is locked while identities notes and order remain editable',async()=>{
  const manual=fixture();manual[1].rows[0].sources=[{category:'MANUAL',manual:{basis:'CONTAINER'},groups:[{containerNumber:'C-b',items:[{description:'Cargo b',packages:3,packageUnit:'SAK'}]}]}];
  await mount(manual);await edit();
  const labels=['Uraian cetak C-b','Jumlah kemasan C-b','Satuan C-b'];
  for(const label of labels)assert(field(label).props.disabled,'Saved manual cargo must be disabled: '+label);
  assert(field('Sumber muatan C-b').props.disabled,'Saved manual source selection must be locked');
  assert(JSON.stringify(mounted.toJSON()).includes('Ubah sumber manual'),'Explain where to edit authoritative manual cargo');
  const count=requests.length;await set('Sumber muatan C-b','PARTNER_PL');assert.equal(requests.length,count,'Manual source handler must not dispatch a switch');
  for(const label of labels){const original=field(label).props.value;await set(label,label.startsWith('Jumlah')?'3':'FORGED');assert.equal(field(label).props.value,original,'Manual handler must preserve exact source value and type');}
  for(const [label,value] of [['Pengirim cetak BL-b','Printable sender'],['Penerima / tujuan lapangan BL-b','Printable recipient'],['Catatan kontainer C-b','Manual cargo note'],['Urutan B/L BL-b','7']]){assert(!field(label).props.disabled);await set(label,value);}
  await act(async()=>button('Pratinjau rekap').props.onClick());
  const config=requests.at(-1).config,row=config.rows.find(r=>r.key==='b:row'),record=config.records.find(r=>r.billId==='b');
  assert.equal(row.description,'Cargo b');assert.equal(row.quantity,3);assert.equal(row.unit,'SAK');assert.equal(row.sourceType,'BL_MANUAL');assert.equal(row.notes,'Manual cargo note');
  assert.equal(record.sender,'Printable sender');assert.equal(record.recipient,'Printable recipient');assert.equal(record.order,'7');
 });
 await run('retained fallback callbacks cannot change newly authoritative manual cargo',async()=>{
  await mount(fixture(false));await edit();
  const labels=['Uraian cetak C-b','Jumlah kemasan C-b','Satuan C-b','Sumber muatan C-b'];
  const retained=labels.map(label=>field(label).props.onChange);
  records=fixture(false);records[1].rows[0].sources=[{category:'MANUAL',manual:{basis:'CONTAINER'},groups:[{containerNumber:'C-b'}]}];
  await act(async()=>button('Pratinjau rekap').props.onClick());await edit();const count=requests.length;
  for(const onChange of retained)await act(async()=>onChange({target:{value:'FORGED'}}));
  assert.equal(requests.length,count,'Retained fallback source must consult latest manual authority');
  assert.equal(field('Uraian cetak C-b').props.value,'Cargo b');assert.equal(field('Jumlah kemasan C-b').props.value,3);assert.equal(field('Satuan C-b').props.value,'SAK');
 });
 await run('sourceDocument-free legacy remains editable and all-partner preview stays read-only',async()=>{
  await mount(fixture(false));await edit();assert(!field('Pengirim cetak BL-a').props.disabled);await set('Uraian cetak C-a','Legacy edit');assert.equal(field('Uraian cetak C-a').props.value,'Legacy edit');
  const all=fixture();all[1].sourceDocument={fileId:'partner-b'};all[1].rows[0].sourceType='PARTNER_PL';await mount(all);assert(!button('Ubah rincian'),'All independently sourced records must not expose the editor');
 });
 await run('stale readback uses the new saved editor details, not superseded overrides',async()=>{
  const asEditor=values=>{values[0].sourceDocument={source:{mode:'MANUAL'}};values[0].rows[0].sourceType='PACKING_EDITOR';return values;};
  await mount(asEditor(fixture(false)));await edit();
  await set('Uraian cetak C-b','Keep fallback draft');
  const success=api.post;
  api.post=async()=>{throw Object.assign(Error('Stale version'),{response:{status:409}});};
  await act(async()=>button('Pratinjau rekap').props.onClick());
  records=asEditor(fixture(false));records[0].sender='Corrected editor sender';records[0].rows[0].description='Corrected editor item';api.post=success;
  await act(async()=>button('Muat ulang dan tinjau').props.onClick());
  assert.equal(stage(),'PREVIEW');assert(text(mounted.root).includes('Corrected editor sender'));
  const config=requests.at(-1).config;
  assert(!Object.hasOwn(config.records.find(r=>r.billId==='a'),'sender'));
  assert(!Object.hasOwn(config.rows.find(r=>r.key==='a:row'),'description'));
  assert.equal(config.rows.find(r=>r.key==='b:row').description,'Keep fallback draft');
 });
 assert.deepEqual(await readFile(sourceURL),before,'Source changed during the run; rerun on stable source');
 if(failures)process.exitCode=1;
}finally{
 if(mounted)await act(async()=>mounted.unmount());await server.close();await rm(cacheDir,{recursive:true,force:true});ReactDOM.createPortal=portal;delete globalThis.document;delete globalThis.window;delete globalThis.localStorage;delete globalThis.__mixedSourceAPI;
}
