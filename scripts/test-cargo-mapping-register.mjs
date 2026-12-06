// Mounted saved-register flow with injected API only; no live application calls.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({envFile:false,root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
const text=node=>typeof node==='string'?node:node?.children?.map(text).join('')||'';
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{default:Form}=await server.ssrLoadModule('/src/pages/BL/RegisterForm.jsx'),{default:api}=await server.ssrLoadModule('/src/api/client.js');
 for(const language of ['id','en'])for(const carrierName of ['TEMAS',null,'TANTO','SPIL']){
  let saved={id:'bill',version:1,billNumber:'BL-SYNTHETIC',carrierName,vesselName:'Test',voyageNumber:'1',register:{},containers:[{number:'C1',seal:'S1',containerType:'20GP'}],cargoGroups:carrierName==='TEMAS'?[{id:'g',containerType:'20GP',containerCount:1,description:'BATA RINGAN',sourceWeight:'22650',sourceWeightUnit:'KG',mappingStatus:'SUGGESTED',containerNumbers:['C1']}]:undefined};
  if(carrierName===null){saved.cargoGroups=[{id:'g',containerType:'20GP',containerCount:1,description:'BATA RINGAN',sourceWeight:'22650',sourceWeightUnit:'KG',mappingStatus:'SUGGESTED',containerNumbers:['C1']}];saved.blSourceData={parser:'TEMAS_V1'};}
  const writes=[];api.get=async url=>({data:url==='/bl-register/bill'?structuredClone(saved):{data:[]}});api.delete=async()=>({});
  api.put=async(url,body)=>{writes.push(structuredClone(body));saved={...saved,...body,version:saved.version+1,cargoMappingAcceptance:body.cargoMappingAccepted===undefined?saved.cargoMappingAcceptance:body.cargoMappingAccepted?{basis:'synthetic-server',acceptedById:'admin',acceptedAt:'2026-11-16T00:00:00Z'}:undefined};delete saved.cargoMappingAccepted;return {data:{id:'bill'}};};
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Form,{initial:saved}))));});
  const label=language==='en'?'Accept matching':'Terima pencocokan',accept=()=>mounted.root.findAllByType('button').find(n=>text(n)===label);
  if(carrierName==='TEMAS'||carrierName===null){
   assert(accept(),'saved B/L exposes acceptance without reupload');assert.equal(writes.length,0);
   await act(async()=>accept().props.onClick());assert.equal(writes.length,0,'accept stages only');
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   assert.equal(writes.length,1);assert.equal(writes[0].cargoMappingAccepted,true);assert.equal(writes[0].cargoMappingAcceptance,undefined);
   assert(mounted.root.findAllByType('button').some(n=>text(n)===(language==='en'?'Revoke matching acceptance':'Batalkan penerimaan pencocokan')),'readback retains accepted state');
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   assert.equal(writes[1].cargoMappingAccepted,undefined,'unrelated save does not silently reaccept');
   const revoke=mounted.root.findAllByType('button').find(n=>text(n)===(language==='en'?'Revoke matching acceptance':'Batalkan penerimaan pencocokan'));
   await act(async()=>revoke.props.onClick());assert.equal(writes.length,2,'revocation stages without saving');
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   assert.equal(writes[2].cargoMappingAccepted,false);assert.equal(saved.cargoMappingAcceptance,undefined);assert(accept(),'readback confirms revocation');
   await act(async()=>accept().props.onClick());
   await act(async()=>mounted.root.findByType('form').props.onSubmit({preventDefault(){}}));
   const input=mounted.root.findAllByType('input').find(n=>n.props['aria-label']===(language==='en'?'Seal':'Segel'));
   await act(async()=>input.props.onChange({target:{value:'S2'}}));
   assert(accept(),'source correction requires new acceptance');
  }else assert(!accept(),'other carriers unchanged');
  await act(async()=>mounted.unmount());mounted=null;
  console.log('PASS saved register matching '+language+' '+carrierName);
 }
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();}
