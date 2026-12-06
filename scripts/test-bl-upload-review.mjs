// Actual review component with synthetic sessions; no live API, uploads or DB.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=node=>node;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({id:'synthetic-user',role:'ADMIN'}):null,setItem(){},removeItem(){}};
globalThis.sessionStorage={getItem:()=>JSON.stringify(['synthetic-session']),setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({envFile:false,root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const text=node=>typeof node==='string'?node:node?.children?.map(text).join('')||'';
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {default:Batch}=await server.ssrLoadModule('/src/pages/BL/DocumentBatch.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 for(const language of ['id','en'])for(const mode of ['new','bill','mixed'])for(const detected of ['BILL_OF_LADING','UNKNOWN','DELIVERY_ORDER']){
  const tr=(id,en)=>language==='en'?en:id;
  const source={id:'synthetic-session',originalName:'Synthetic vessel V.37.pdf',documentType:detected,fields:{},warnings:['Synthetic source warning']};
  api.get=async url=>{assert.equal(url,'/bl-imports/batch/synthetic-session');return {data:structuredClone(source)};};
  api.post=async(url,body)=>{assert.equal(url,'/bl-imports/batch/targets');return {data:body.numbers.map(number=>({number,bills:[]}))};};
  if(mounted)await act(async()=>mounted.unmount());
  const props=mode==='new'?{createJourneys:true}:mode==='bill'?{journey:{id:'synthetic-journey',bills:[]},blOnly:true,buttonLabel:'Unggah B/L'}:{journey:{id:'synthetic-journey',bills:[]}};
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(AuthProvider,null,React.createElement(MemoryRouter,null,React.createElement(Batch,props)))));await pause(20);});
  const click=async label=>{const b=mounted.root.findAllByType('button').find(n=>text(n)===label);assert(b,'Missing '+label);assert(!b.props.disabled,'Disabled '+label);await act(async()=>{b.props.onClick();await pause(5);});};
  await click(mode==='new'?tr('Tambah pengiriman','Add shipment'):mode==='bill'?tr('Unggah B/L','Upload B/Ls'):tr('Unggah B/L dan dokumen','Upload B/Ls and documents'));
  await click(tr('Lanjutkan draf','Continue draft'));
  const action=mounted.root.findAllByType('button').find(n=>n.props.title===tr('Periksa','Review')||text(n)===tr('Periksa','Review'));assert(action);await act(async()=>{action.props.onClick();await pause(320);});
  const review=mounted.root.findByProps({'data-batch-review':true});
  const selector=review.findAllByType('select').find(n=>n.props['aria-label']===tr('Jenis dokumen','Document type'));
  if(mode==='mixed')assert(selector,'Mixed document workflow retains classification');
  else{
   assert(!selector,'B/L upload must not ask for document type');
   const warning=review.findAll(n=>n.props['data-bl-type-warning']===true);
   assert.equal(warning.length,detected==='BILL_OF_LADING'?0:1,'Keep unrecognized/non-BL source warning');
   if(warning.length)assert(text(warning[0]).includes(tr('File belum dikenali sebagai B/L. Periksa file asli. DO, surat kuasa, dan dokumen pendukung diunggah melalui bagian Dokumen.','This file was not identified as a B/L. Check the original file. Upload DOs, powers of attorney and supporting documents in Documents.')));
   const number=review.findByProps({'aria-label':tr('Nomor B/L','B/L number')});
   assert.equal(number.props.value,'');assert.equal(review.findByProps({'aria-label':tr('Nama kapal','Vessel name')}).props.value,'','Never infer from filename');
   assert(review.findAll(n=>n.props['data-bl-reading-warning']===true).length,'Incomplete extraction is visible, not hidden in details');
   await act(async()=>number.props.onChange({target:{value:'SYNTHETIC-ONLY'}}));await act(async()=>pause(320));
   const checks=review.findAllByType('input').filter(n=>n.props.type==='checkbox');
   const ack=checks.find(n=>n.props['data-bl-type-ack']===true);
   const confirm=mounted.root.findAllByType('button').find(n=>text(n)===tr('Tandai sudah diperiksa','Mark as reviewed'));
   if(detected!=='BILL_OF_LADING'){
    assert(ack,'Unknown source requires explicit B/L acknowledgment');
    assert(confirm.props.disabled);
    await act(async()=>ack.props.onChange({target:{checked:true}}));
   }
   const final=review.findAllByType('input').find(n=>n.props.type==='checkbox'&&!n.props['data-bl-type-ack']);assert(!final.props.disabled);
   await act(async()=>final.props.onChange({target:{checked:true}}));
   await click(tr('Tandai sudah diperiksa','Mark as reviewed'));
   assert.equal(mounted.root.findAll(n=>n.props['data-batch-review']===true).length,0);
   await act(async()=>action.props.onClick());await act(async()=>pause(320));
   assert.equal(mounted.root.findAll(n=>n.props['data-bl-type-warning']===true).length,detected==='BILL_OF_LADING'?0:1,'Reopening retains source classification evidence');
   assert.equal(source.documentType,detected);assert.deepEqual(source.fields,{});
  }
  console.log('PASS B/L review '+language+' '+mode+' source='+detected);
 }
}finally{if(mounted)await act(async()=>mounted.unmount());ReactDOM.createPortal=portal;await server.close();}
