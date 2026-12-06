import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{createServer}=require('vite');
const saved=new Map(),listeners=new Map();
globalThis.localStorage={getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value)};
globalThis.window={localStorage,addEventListener(){},removeEventListener(){}};
globalThis.document={documentElement:{},addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:key=>listeners.delete(key)};
const server=await createServer({root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=node=>typeof node==='string'?node:node?.children?.map(text).join('')||'';
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Switcher}=await server.ssrLoadModule('/src/components/common/LanguageSwitcher.jsx');
 const {workspaceEnglish}=await server.ssrLoadModule('/src/i18n/workspace.mjs');
 assert.equal(workspaceEnglish['Rekapan biaya'],'Cost recap');
 for(const language of ['id','en']){
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(Switcher,{compact:true})));});
  assert.equal(mounted.root.findAllByType('select').length,0,'Navigation uses icon, not menu-like select');
  const toggle=()=>mounted.root.findByProps({'data-language-toggle':true});
  assert.equal(toggle().props['aria-expanded'],false);
  assert.equal(text(toggle()),'','Globe trigger has no visible menu text');
  assert(toggle().props.title&&toggle().props['aria-label']);
  await act(async()=>toggle().props.onClick());
  const choices=mounted.root.findAll(n=>n.type==='button'&&n.props['data-language-option']);
  assert.deepEqual(choices.map(n=>n.props['data-language-option']),['id','en']);
  assert.equal(choices.find(n=>n.props['aria-pressed']).props['data-language-option'],language);
  await act(async()=>choices.find(n=>n.props['data-language-option']!==language).props.onClick());
  assert.equal(saved.get('scmu_language'),language==='id'?'en':'id');
  assert.equal(toggle().props['aria-expanded'],false);
  await act(async()=>toggle().props.onClick());
  await act(async()=>listeners.get('keydown')({key:'Escape'}));
  assert.equal(toggle().props['aria-expanded'],false);
  await act(async()=>mounted.unmount());mounted=null;
 }
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,null,React.createElement(Switcher)));});
 assert.equal(mounted.root.findAllByType('select').length,1,'Settings/login retain explicit language selector');
 console.log('PASS bilingual compact globe picker, persistent selection, Escape close, full selector retained and cost recap translation');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();delete globalThis.window;delete globalThis.document;delete globalThis.localStorage;}
