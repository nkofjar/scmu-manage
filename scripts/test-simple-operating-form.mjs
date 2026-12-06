import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {existsSync,readFileSync} from 'node:fs';
const dictionaryUrl=new URL('../frontend/src/i18n/driverWages.mjs',import.meta.url);
assert(existsSync(dictionaryUrl),'driver wage dictionary is present for parent useBL integration');
const {driverWagesEnglish}=await import(dictionaryUrl.href);
const pricingFields=readFileSync(new URL('../frontend/src/pages/BL/BonratePricingFields.jsx',import.meta.url),'utf8');
const literalKeys=[...pricingFields.matchAll(/\bt\('([^']+)'\)/g)].map(match=>match[1]);
for(const key of [...literalKeys,'Menghitung upah…','Hitung upah','Jenis perhitungan upah','Campuran','Tidak campuran','Belum ditentukan','Wilayah tarif lama belum ditetapkan; biarkan kosong untuk mempertahankannya.','Wilayah penentu upah sopir, bukan harga layanan pelanggan. Jumlah rit atau ton dicatat pada pekerjaan.']) assert(driverWagesEnglish[key]&&driverWagesEnglish[key]!==key,'English wage translation: '+key);
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{createServer}=require('vite');
globalThis.document={body:{style:{}},documentElement:{}};
globalThis.localStorage={getItem(){return null;},setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({envFile:false,root:fileURLToPath(new URL('../frontend/',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{default:Form}=await server.ssrLoadModule('/src/pages/Masters/OperatingCostEntryForm.jsx'),{default:api}=await server.ssrLoadModule('/src/api/client.js');
 const writes=[];api.post=async(url,body)=>{writes.push({method:'post',url,body});return {data:{id:'saved'}};};api.put=async(url,body)=>{writes.push({method:'put',url,body});return {data:{id:'saved'}};};
 const mount=async(props={},language='id')=>{if(mounted)await act(async()=>mounted.unmount());await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(Form,{onSaved(){},onCancel(){},...props})));});};
 const field=label=>mounted.root.findAll(n=>['input','select'].includes(n.type)&&n.props['aria-label']===label)[0];
 const set=async(label,value)=>act(async()=>field(label).props.onChange({target:{value,checked:value}}));
 const submit=async()=>act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
 const enabled=()=>!mounted.root.findAllByType('button').find(n=>n.props.type==='submit').props.disabled;
 for(const language of ['id','en']){
  const en=language==='en',name=en?'Cost name':'Nama biaya';
  await mount({},language);
  assert.deepEqual(mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)).map(n=>n.props['aria-label']),en?['Cost name','Category','Cargo type','Unit price']:['Nama biaya','Kategori','Jenis muatan','Harga satuan'],'exactly four approved controls');
  assert.deepEqual(mounted.root.findAll(n=>['input','select'].includes(n.type)).map(n=>n.props.name),['name','category','rateType','unitPrice']);
  assert.deepEqual(field(en?'Category':'Kategori').findAllByType('option').map(n=>n.props.value),['OPERATING_COST'],'wage creation is retired');
  assert.equal(field(en?'Category':'Kategori').props.value,'OPERATING_COST');
  assert.deepEqual(field(en?'Cargo type':'Jenis muatan').findAllByType('option').map(n=>n.props.value),['','RB','RBS','RK','TONASE']);
  assert.equal(text(field(en?'Cargo type':'Jenis muatan').findAllByType('option')[0]),en?'Not cargo-related':'Tidak terkait muatan');
  await set(name,'DO ALFI meals');await set(en?'Cargo type':'Jenis muatan','TONASE');assert(enabled(),'unpriced cargo master is allowed');await submit();
  assert.deepEqual(writes.at(-1),{method:'post',url:'/jpt-tariffs/cost-entry',body:{name:'DO ALFI meals',category:'OPERATING_COST',rateType:'TONASE',unitPrice:null}});
 }
 const oldWage={id:'old-wage',version:9,description:'Old wage',category:'DRIVER_BON',rateType:'RB',unit:'CONTAINER',unitPrice:'15',routeDestination:null,size:'21',routeOrigin:'Port',vehicleNumber:'KEEP'};
 const wageBefore=structuredClone(oldWage),beforeRetired=writes.length;
 for(const language of ['id','en'])for(const kind of ['rate','type','entry']){
  await mount({initial:oldWage,kind},language);
  assert.equal(mounted.root.findAllByType('form').length,0,'retired wage cannot mount an editor or be reclassified through another kind');
  assert.equal(mounted.root.findAll(n=>['input','select','textarea'].includes(n.type)).length,0,'no retired controls or region hints');
 }
 assert.deepEqual(oldWage,wageBefore,'historical wage data is unchanged');assert.equal(writes.length,beforeRetired,'opening retired data makes no writes');
 await mount();await set('Nama biaya','Expense');await set('Kategori','DRIVER_BON');
 assert.equal(field('Kategori').props.value,'OPERATING_COST','stale wage selection cannot change the operational-only category');
 assert(!field('Wilayah tarif'));assert(!field('Jenis perhitungan upah'));await submit();
 assert.deepEqual(writes.at(-1).body,{name:'Expense',category:'OPERATING_COST',rateType:null,unitPrice:null},'expense payload stays exactly four fields');

 const master={id:'master',version:4,code:'KEEP',name:'DO',rateType:'TONASE',defaultUnit:'DOCUMENT',isActive:false};
 await mount({initial:master,kind:'type'});assert(field('Kategori').props.disabled);assert.equal(field('Jenis muatan').props.value,'TONASE');await set('Nama biaya','DO renamed');await set('Harga satuan','55');assert(enabled(),'rename and price are atomic even on existing master');await submit();assert.deepEqual(writes.at(-1),{method:'put',url:'/jpt-tariffs/cost-entry/type/master',body:{name:'DO renamed',category:'OPERATING_COST',rateType:'TONASE',unitPrice:'55',version:4}});
 const legacy={id:'legacy',version:8,category:'OPERATING_COST',description:'Legacy rate',rateType:null,unitPrice:'12',unit:'FIXED',size:'21',routeId:'keep',enabled:false,effectiveFrom:'2026-01-01',notes:'keep'};
 await mount({initial:legacy,kind:'rate'});assert(field('Kategori').props.disabled);assert.equal(field('Jenis muatan').props.value,'');await set('Harga satuan','');assert(!enabled(),'existing rate cannot be saved without price');assert(field('Harga satuan').props.required);const count=writes.length;await submit();assert.equal(writes.length,count);await set('Harga satuan','12.50');await set('Nama biaya','Revised');await submit();assert.deepEqual(writes.at(-1),{method:'put',url:'/jpt-tariffs/cost-entry/rate/legacy',body:{name:'Revised',category:'OPERATING_COST',rateType:null,unitPrice:'12.50',version:8}});
 await mount();await set('Nama biaya','Validation');for(const invalid of ['0','-1','bad']){await set('Harga satuan',invalid);assert(!enabled(),'invalid price '+invalid);}await set('Harga satuan','');assert(enabled());
 let fail=true;api.post=async(url,body)=>{if(fail){fail=false;throw Error('Fixture rejected write');}writes.push({method:'post',url,body});return {data:{id:'saved'}};};
 await submit();assert(text(mounted.toJSON()).includes('Fixture rejected write'));assert.equal(field('Nama biaya').props.value,'Validation');assert(enabled(),'rejected request stays retryable');await submit();assert(!enabled(),'committed form cannot repeat write');
 await mount({onSaved(){throw Error('Read failed after commit');}});await set('Nama biaya','Committed');const before=writes.length;await submit();assert.equal(writes.length,before+1);assert(!enabled());await submit();assert.equal(writes.length,before+1,'failed callback cannot repeat committed POST');
 console.log('PASS bilingual operational-only four-field controls, retired wage editor guards, historical preservation, atomic versioned edits and rejection/commit guards');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();}
