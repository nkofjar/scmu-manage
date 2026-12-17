import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const scratchRoot=path.join(homedir(),'AppData/Local/hermes/cache/scratch');for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratchRoot;
const scratch=await mkdtemp(path.join(scratchRoot,'voyage-download-only-'));
const files=['frontend/src/pages/BL/VoyagePacking.jsx','scripts/test-voyage-download-only.mjs'];
const hashes=async()=>Object.fromEntries(await Promise.all(files.map(async name=>[name,createHash('sha256').update(await readFile(new URL('../'+name,import.meta.url))).digest('hex')])));
const before=await hashes();process.chdir(fileURLToPath(new URL('../frontend',import.meta.url)));
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;URL.createObjectURL=()=> 'blob:fixture';URL.revokeObjectURL=()=>{};
let frames=[],downloads=[],printed=0,calls=[],mounted,failures=0;
globalThis.document={body:{style:{},appendChild:frame=>frames.push(frame)},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){},createElement:type=>type==='a'?{click(){downloads.push(this.download);}}:{style:{},remove(){},contentWindow:{focus(){},print(){printed++;}}}};
globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const api=globalThis.__downloadOnlyAPI={};
const server=await createServer({configFile:false,envFile:false,root:process.cwd(),cacheDir:path.join(scratch,'vite'),esbuild:{jsx:'automatic'},server:{middlewareMode:true,hmr:false,ws:false},appType:'custom',plugins:[{name:'isolated-download-only',enforce:'pre',resolveId(source){if(/(?:^|\/)api\/client(?:\.js)?$/.test(source.replaceAll('\\','/')))return '\0download-only-api';},load(id){if(id==='\0download-only-api')return 'export default globalThis.__downloadOnlyAPI';}}]});
const text=n=>typeof n==='string'?n:n?.children?.map(text).join('')||'';
const button=label=>mounted.root.findAllByType('button').find(n=>text(n)===label);
const result=(selection,draft)=>({documentScope:'VOYAGE',journeyId:'j',title:'PACKING LIST KANTOR C',number:'PL-READONLY',vesselName:'SHIP',voyageNumber:'1',selection,records:selection.map(s=>({billId:s.id,billNumber:'BL-'+s.id,sender:'Sender',recipient:'Recipient',rows:[{key:s.id,number:'CONT',sourceType:'BL_MANUAL',description:'Cargo',quantity:1,unit:'BOX'}]})),groups:[],warnings:[],draft,containerCount:2,fingerprint:'read-only-fixture'});
let LanguageProvider,Manager;
const tree=(language,extra={})=>React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(Manager,{initialIds:['a','b'],lockSelection:true,downloadOnly:true,expectedJourneyId:'j',onClose(){},onSaved(){assert.fail('Download must not invoke publication refresh');},...extra})));
const mount=async(language,draft,extra={})=>{if(mounted)await act(async()=>mounted.unmount());frames=[];downloads=[];calls=[];printed=0;api.get=async url=>{calls.push(['GET',url]);return {data:{id:url.split('/').at(-1),journeyId:'j',version:3}};};api.post=async(url,body,options)=>{calls.push(['POST',url,body,options]);if(url.endsWith('/preview'))return {data:result(body.selection,draft)};assert.equal(url,'/operations/voyage-packing/draft-export','No final publication');assert.equal(body.confirmed,undefined);assert.equal(body.fingerprint,'read-only-fixture');assert.deepEqual(body.selection,[{id:'a',version:3},{id:'b',version:3}]);assert.equal(options.responseType,'blob');return {data:new Blob(['fixture workbook'])};};await act(async()=>{mounted=create(tree(language,extra));});};
const run=async(name,fn)=>{try{await fn();console.log('PASS '+name);}catch(e){failures++;console.error('FAIL '+name+': '+e.stack);}};
try{
 ({LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'));({default:Manager}=await server.ssrLoadModule('/src/pages/BL/VoyagePacking.jsx'));
 for(const language of ['id','en'])for(const draft of [false,true])await run(language+' '+(draft?'incomplete':'complete')+' download-only preview prints locally and exports without final publication',async()=>{
  await mount(language,draft);assert.equal(mounted.root.findByProps({'data-voyage-packing':true}).props['data-stage'],'PREVIEW');
  assert(!button(language==='id'?'Ubah rincian':'Edit details'),'Download preview is read-only');assert(!mounted.root.findAllByType('input').some(n=>n.props.type==='checkbox'));
  const pdf=button(language==='id'?'Cetak / Simpan PDF':'Print / Save PDF');assert(pdf);const count=calls.length;await act(async()=>pdf.props.onClick());await act(async()=>pdf.props.onClick());assert.equal(calls.length,count,'PDF print uses preview only');assert.equal(frames.length,1,'Duplicate frame blocked until print completes');assert.equal(frames[0].srcdoc.includes('DRAF — RINCIAN PL BELUM LENGKAP'),draft);frames[0].onload();assert.equal(printed,1);frames[0].contentWindow.onafterprint();
  await act(async()=>button(language==='id'?'Unduh Excel':'Download Excel').props.onClick());assert.equal(downloads.length,1);assert.equal(downloads[0],(draft?'DRAF-':'')+'PL-READONLY.xlsx');assert.equal(calls.filter(c=>c[0]==='POST'&&!c[1].endsWith('/preview')).length,1);assert.equal(mounted.root.findByProps({'data-voyage-packing':true}).props['data-stage'],'PREVIEW');
 });
 await run('download-only change invalidates retained publication callback',async()=>{
  await mount('id',false,{downloadOnly:false});const retained=button('Unduh Excel').props.onClick;await act(async()=>mounted.update(tree('id')));const count=calls.length;await act(async()=>retained());assert.equal(calls.length,count,'Retained publication callback cannot run after downloadOnly changes');
 });
 await run('download-only conflict requires GET/preview-only recovery and stale handler remains invalid',async()=>{
  await mount('id',false);const retained=button('Unduh Excel').props.onClick;
  api.post=async(url,body)=>{calls.push(['POST',url,body]);if(url.endsWith('/preview'))return {data:result(body.selection,false)};throw Object.assign(Error('Changed source'),{response:{status:409}});};
  await act(async()=>retained());assert(button('Unduh Excel').props.disabled);const count=calls.length;await act(async()=>retained());assert.equal(calls.length,count);await act(async()=>button('Muat ulang dan tinjau').props.onClick());assert(!button('Unduh Excel').props.disabled);const after=calls.length;await act(async()=>retained());assert.equal(calls.length,after);assert(!calls.some(c=>c[1]==='/operations/voyage-packing'));
 });
 console.log('RESULT '+(failures?'FAILED '+failures:'PASS read-only voyage output; synthetic API only'));
}finally{
 if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;
 const after=await hashes();assert.deepEqual(after,before,'Sources changed during run');console.log('STABLE_SHA256 '+JSON.stringify(after));await rm(scratch,{recursive:true,force:true});delete globalThis.document;delete globalThis.window;delete globalThis.localStorage;delete globalThis.__downloadOnlyAPI;
}
if(failures)process.exitCode=1;
