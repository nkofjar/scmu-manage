// Synthetic batch sessions only; never contacts the running application.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {sanitizeBatchReviewDraft} from '../frontend/src/pages/BL/batchReviewDraft.mjs';
// Optional seals accept null and strings at the backend metadata boundary.
// Review must retain absent evidence, while an explicit clear remains a correction.
const sealSource={documentType:'BILL_OF_LADING',fields:{containers:[{number:'TEGU3050134',seal:null}]}};
const sealSourceBefore=structuredClone(sealSource);
assert.equal(sanitizeBatchReviewDraft({},sealSource).fields.containers[0].seal,null,'Untouched source null must not become a presentation blank');
assert.equal(sanitizeBatchReviewDraft({fields:{containers:structuredClone(sealSource.fields.containers)}},sealSource).fields.containers[0].seal,null,'Locally saved untouched null survives restore');
assert.equal(sanitizeBatchReviewDraft({fields:{containers:[{number:'TEGU3050134',seal:''}]}},sealSource).fields.containers[0].seal,'','Explicit clear remains an empty-string correction');
for(const seal of [37,{},[]])assert.equal(sanitizeBatchReviewDraft({fields:{containers:[{number:'TEGU3050134',seal}]}},sealSource).fields.containers[0].seal,'','Malformed seal cannot bypass the typed sanitizer');
assert.deepEqual(sealSource,sealSourceBefore,'Sanitization never mutates original evidence');
console.log('PASS seal draft contract: untouched null, explicit clear, typed guards and immutable source');
if(process.argv.includes('--seal-contract'))process.exit(0);
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=node=>node;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({id:'synthetic-user',role:'ADMIN'}):null,setItem(){},removeItem(){}};
globalThis.sessionStorage={getItem:()=>JSON.stringify(['synthetic-session']),setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({envFile:false,root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=node=>typeof node==='string'?node:node?.children?.map(text).join('')||'';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {default:Batch}=await server.ssrLoadModule('/src/pages/BL/DocumentBatch.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 for(const language of ['id','en'])for(const scenario of ['single','ambiguous','unknown','accept','clear-seal'])for(const existing of (scenario==='single'?[false,true]:[false])){
  const tr=(id,en)=>language==='en'?en:id,posts=[];
  const original={id:'synthetic-session',originalName:'synthetic-temas.pdf',documentType:'BILL_OF_LADING',fields:{billNumber:'TEST-TEMAS',carrierName:'TEMAS',vesselName:'Synthetic vessel',voyageNumber:'37/26',containers:[{number:'TEGU3050134',seal:null,size:'20',containerType:'20FG',sourceWeight:'unknown'}],cargoGroups:[{id:'cargo-1',containerType:'20FG',containerCount:1,description:'AMDK',sourceWeight:'20000',sourceWeightUnit:'KG',containerNumbers:['TEGU3050134'],mappingStatus:'SUGGESTED'}]},warnings:[]};
  if(scenario==='ambiguous')original.fields.cargoGroups.push({...original.fields.cargoGroups[0],id:'cargo-2'});
  if(scenario==='unknown')original.fields.cargoGroups[0].containerType='UNKNOWN';
  if(scenario==='accept')delete original.fields.containers[0].sourceWeight;
  if(scenario==='clear-seal')original.fields.containers[0].seal='SOURCE-SEAL';
  const originalBefore=structuredClone(original);
  api.get=async url=>{assert.equal(url,'/bl-imports/batch/synthetic-session');return {data:structuredClone(original)};};
  api.post=async(url,body)=>{posts.push({url,body:structuredClone(body)});if(url==='/bl-imports/batch/targets')return {data:[{number:'TEST-TEMAS',bills:existing?[{id:'saved-bill',billNumber:'TEST-TEMAS',version:7}]:[]}]};if(url==='/bl-imports/batch/commit')return {data:{createdBillIds:['new-bill'],billIds:['new-bill']}};throw Error('Unexpected API '+url);};
  if(mounted)await act(async()=>mounted.unmount());
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(AuthProvider,null,React.createElement(MemoryRouter,null,React.createElement(Batch,{journey:{id:'journey',bills:[]}})))));await pause(30);});
  const button=label=>mounted.root.findAllByType('button').find(node=>text(node)===label);
  const click=async label=>{const node=button(label);assert(node,'Missing '+label);assert(!node.props.disabled,'Disabled '+label);await act(async()=>{node.props.onClick();await pause(10);});};
  await click(tr('Unggah B/L dan dokumen','Upload B/Ls and documents'));
  await click(tr('Lanjutkan draf','Continue draft'));
  const reviewAction=mounted.root.findAllByType('button').find(node=>node.props.title===tr('Periksa','Review'))||button('Periksa')||button('Review');
  assert(reviewAction,'Review action missing; buttons: '+mounted.root.findAllByType('button').map(text).join(' | '));
  await act(async()=>reviewAction.props.onClick());
  await act(async()=>pause(320));
  const field=label=>mounted.root.findByProps({'aria-label':label+' 1'});
  const typeLabel=tr('Tipe kontainer','Container type');
  assert.equal(field(typeLabel).props.value,'20FG');
  assert.equal(field(tr('Ukuran','Size')).props.value,'20');
  assert.equal(field(tr('Segel','Seal')).props.value,scenario==='clear-seal'?'SOURCE-SEAL':'');
  assert.equal(Boolean(field(typeLabel).props.readOnly),existing,'attachment review does not overwrite saved records');
  const cargo=mounted.root.findAll(node=>node.props['data-bl-cargo-groups']===true)[0];assert(cargo,'source cargo groups visible during review');
  for(const expected of ['AMDK','20000 kg'])assert(text(cargo).includes(expected),expected);
  if(['single','accept','clear-seal'].includes(scenario))for(const expected of ['TEGU3050134',tr('Usulan berdasarkan tipe/jumlah; belum dikonfirmasi','Suggested by type/count; not confirmed')])assert(text(cargo).includes(expected),expected);
  else assert(!text(cargo).includes('TEGU3050134'),'ambiguous/unknown initial candidates hidden');
  if(!existing){
   const correctedType=['single','clear-seal'].includes(scenario)?'20FB':scenario==='unknown'?'UNKNOWN':'20FG';
   if(scenario==='clear-seal')await act(async()=>field(tr('Segel','Seal')).props.onChange({target:{value:''}}));
   if(scenario==='accept'){
    assert(!posts.some(post=>post.url==='/bl-imports/batch/commit'));
    await click(tr('Terima pencocokan','Accept matching'));
    assert(text(mounted.root.findAll(node=>node.props['data-bl-cargo-groups']===true)[0]).includes(tr('Penerimaan pencocokan belum disimpan','Matching acceptance is not saved yet')));
    assert(text(mounted.root.findAll(node=>node.props['data-bl-cargo-groups']===true)[0]).includes(tr('Pencocokan akan disimpan saat pengiriman disimpan.','Matching will be recorded when the shipment is saved.')));
   }else await act(async()=>field(typeLabel).props.onChange({target:{value:correctedType}}));
   const checkbox=mounted.root.findAllByType('input').find(node=>node.props.type==='checkbox');
   await act(async()=>checkbox.props.onChange({target:{checked:true}}));
   await click(tr('Tandai sudah diperiksa','Mark as reviewed'));
   const save=mounted.root.findAllByType('button').find(node=>text(node)===tr('Simpan','Save'));assert(save&&!save.props.disabled);
   await act(async()=>save.props.onClick());
   const committed=posts.find(post=>post.url==='/bl-imports/batch/commit');assert(committed);
   const row=committed.body.fields.containers[0];assert.equal(row.containerType,correctedType);assert.equal(row.size,'20');assert.equal(row.seal,scenario==='clear-seal'?'':null);assert.equal(row.sourceWeight,scenario==='accept'?undefined:'unknown');
   if(scenario==='accept'){assert.equal(committed.body.fields.cargoMappingAccepted,true);assert.equal(committed.body.fields.cargoMappingAcceptance,undefined);assert.equal(committed.body.fields.cargoGroups[0].mappingStatus,'SUGGESTED');}
   else for(const group of committed.body.fields.cargoGroups){assert.equal(group.mappingStatus,'UNRESOLVED',scenario+': no stale/ambiguous/unknown suggestion');assert.deepEqual(group.containerNumbers,[]);}
   assert.equal(committed.body.fields.cargoGroups[0].sourceWeight,'20000','source group weight retained');
   assert.equal(original.fields.containers[0].containerType,'20FG','parser evidence never mutated');
  }else assert(!posts.some(post=>post.url==='/bl-imports/batch/commit'));
  assert.deepEqual(original,originalBefore,'Original parser evidence remains unchanged, including absent and explicitly cleared seals');
  console.log('PASS synthetic Temas review '+language+' '+(existing?'read-only attachment':'reviewed create payload'));
 }
}finally{if(mounted)await act(async()=>mounted.unmount());ReactDOM.createPortal=portal;await server.close();}
