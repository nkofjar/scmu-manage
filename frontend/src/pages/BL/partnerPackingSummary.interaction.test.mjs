import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../../../package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');

test('partner summary renders names only but edit, unrelated save and reload retain complete recipients',async()=>{
 const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;
 ReactDOM.createPortal=child=>child;
 globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
 globalThis.localStorage={getItem:()=>null,setItem(){}};
 globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
 const server=await createServer({root:fileURLToPath(new URL('../../../',import.meta.url)),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom'});
 let mounted;
 try{
  const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
  const {default:Summary}=await server.ssrLoadModule('/src/pages/BL/PartnerPackingSummary.jsx');
  const {default:api}=await server.ssrLoadModule('/src/api/client.js');
  const recipients=['NOVI JL HUSEIN PALELA DPN HOKY MART HP 081234567890','HENDRIK DIANTAR KE SOTA HUB BPK HP 081234567890','FARID / PICE SIRY PORY – JLN. M. WIRATNO','ANNA-MARIA / JEAN - PAUL'];
  const endpoint='/bl-register/b/partner-summary/f',requests=[];
  let stored={version:1,sourceHash:'fixture-hash',saved:true,sourceName:'PL.xlsx',notice:'Berdasarkan Packing List mitra',header:{},rows:[{id:'row-1',containerNumber:'C1',sealNumber:'007',recipients:[...recipients],quantities:[{unit:'KOLI',quantity:8}],notes:'Catatan asli'}],totals:[{unit:'KOLI',quantity:8}]};
  api.get=async url=>{assert.equal(url,endpoint);requests.push(['GET',url]);return {data:structuredClone(stored)};};
  api.put=async(url,body)=>{assert.equal(url,endpoint);requests.push(['PUT',url,structuredClone(body)]);stored={...stored,...body.summary,version:2,saved:true};return {data:structuredClone(stored)};};
  const tree=(readOnly=false)=>React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(Summary,{bill:{id:'b'},readOnly,file:{id:'f',category:'PACKING_LIST',originalName:'PL.xlsx',scope:{type:'BL',billIds:['b']}},onClose(){}})));
  const mount=async()=>act(async()=>{mounted=create(tree());});
  const text=node=>typeof node==='string'?node:(node?.children||[]).map(text).join('');
  const button=label=>mounted.root.findAllByType('button').find(node=>text(node).trim()===label);
  await mount();
  const paragraphs=()=>mounted.root.findAllByType('p').map(text);
  for(const name of ['NOVI','HENDRIK','FARID / PICE SIRY PORY','ANNA-MARIA / JEAN - PAUL'])assert(paragraphs().includes(name),'recipient cell must show only '+name);
  assert(!text(mounted.toJSON()).includes('HUSEIN'));
  await act(async()=>button('Ubah ringkasan').props.onClick());
  assert.equal(mounted.root.findByType('textarea').props.value,recipients.join('\n'),'edit input retains addresses, contacts and delivery instructions');
  const notes=mounted.root.findAllByType('input').find(node=>node.props['aria-label']==='Catatan ringkasan');
  await act(async()=>notes.props.onChange({target:{value:'Catatan diperbarui'}}));
  const reviewed=mounted.root.findAllByType('input').find(node=>node.props.type==='checkbox');
  await act(async()=>reviewed.props.onChange({target:{checked:true}}));
  const retainedOutput=button('Cetak / Simpan PDF').props.onClick;
  await act(async()=>mounted.update(tree(true)));
  assert(button('Cetak / Simpan PDF').props.disabled,'Nested inherited readonly blocks saving dirty summary');
  assert(mounted.root.findByType('fieldset').props.disabled);
  await act(async()=>retainedOutput());
  assert.equal(requests.filter(([method])=>method==='PUT').length,0,'Retained output handler cannot write after readonly transition');
  await act(async()=>mounted.update(tree(false)));
  // Exercise actual HTML generation; intercept only the browser iframe boundary.
  let printed;
  document.createElement=tag=>{assert.equal(tag,'iframe');return {style:{},remove(){}};};
  document.body.appendChild=frame=>{printed=frame.srcdoc;};
  const timer=globalThis.setTimeout;
  globalThis.setTimeout=(callback,delay,...args)=>{const handle=timer(callback,delay,...args);if(delay===60000)handle.unref();return handle;};
  try{await act(async()=>button('Cetak / Simpan PDF').props.onClick());}finally{globalThis.setTimeout=timer;}
  assert.equal(requests.filter(([method])=>method==='PUT').length,1);
  assert.deepEqual(requests.find(([method])=>method==='PUT')[2].summary.rows[0].recipients,recipients);
  assert.match(printed,/>NOVI<\/p><p>HENDRIK<\/p><p>FARID \/ PICE SIRY PORY<\/p><p>ANNA-MARIA \/ JEAN - PAUL<\/p>/);assert.doesNotMatch(printed,/HUSEIN|DIANTAR|WIRATNO|081234/);
  await act(async()=>mounted.unmount());await mount();
  assert(paragraphs().includes('NOVI'));assert(!text(mounted.toJSON()).includes('HUSEIN'));
  await act(async()=>button('Ubah ringkasan').props.onClick());
  assert.equal(mounted.root.findByType('textarea').props.value,recipients.join('\n'));
  assert.equal(stored.rows[0].notes,'Catatan diperbarui');
 }finally{
  if(mounted)await act(async()=>mounted.unmount());
  await server.close();ReactDOM.createPortal=portal;
  delete globalThis.document;delete globalThis.window;delete globalThis.localStorage;
 }
});
