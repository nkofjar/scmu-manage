// Repeatable current-state print regression using actual production components.
// All API calls below are synthetic fixtures. The fake PDF blob proves UI wiring
// only: it is deliberately NOT evidence of a generated/valid/rendered PDF.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
import {mkdir,writeFile} from 'node:fs/promises';
import {checkPage} from './browser-check.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const scratch=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'AppData','Local'),'hermes','cache','scratch');
process.env.TMPDIR=scratch;process.env.TEMP=scratch;process.env.TMP=scratch;
process.env.TAILWIND_MODE='build';process.env.BROWSERSLIST_IGNORE_OLD_DATA='true';
await mkdir(scratch,{recursive:true});
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite');
process.chdir(path.join(root,'frontend'));
const entry=String.raw`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {MemoryRouter} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import Assignment from '/src/pages/BL/DriverAssignmentFields.jsx';
import Dispatch from '/src/pages/BL/DriverDispatch.jsx';
import BillOperations from '/src/pages/BL/BillDriverOperations.jsx';
import JourneyOperations from '/src/pages/Shipments/DriverOperations.jsx';
import {changeDriverWork} from '/src/pages/BL/driverDeliveriesModel.mjs';
import api from '/src/api/client.js';
import '/src/index.css';import '/src/styles/workspace.css';
const query=new URLSearchParams(location.search),en=query.get('language')==='en',scope=query.get('scope'),stage=query.get('stage');
const tr=(id,english)=>en?english:id;
const writes=[],reads=[],checks=[],metrics=[],failures=[],created=[],revoked=[];
const createURL=URL.createObjectURL.bind(URL),revokeURL=URL.revokeObjectURL.bind(URL);
URL.createObjectURL=blob=>{const url=createURL(blob);created.push(url);return url;};URL.revokeObjectURL=url=>{revoked.push(url);revokeURL(url);};
const check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,label)=>{for(let i=0;i<150;i++){if(fn())return;await pause(40);}throw Error('UI timeout: '+label);};
const field=name=>document.querySelector('[aria-label="'+name+'"]');
const button=name=>[...(document.querySelector('[role=dialog]')||document).querySelectorAll('button')].find(b=>b.textContent.trim()===name);
const set=(name,value)=>{const e=field(name);if(!e)throw Error('Missing '+name);const proto=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(e,value);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));};
const click=name=>{const b=button(name);if(!b||b.disabled)throw Error('Unavailable '+name);b.click();};
const colorLabel=tr('Warna nota','Note color'),printLabel=tr('Cetak Bonrate','Print Bonrate'),viewLabel=tr('Lihat','View');
const seed={id:'work-fixture',number:'BON-FIXTURE',billId:'bill-fixture',recordingPolicy:'POST_DELIVERY',status:'DRAFT',rateType:'RB',truckingType:'EXTERNAL',driverName:'Manual outside driver',vehicleNumber:'PA SYNTHETIC',containerNumber:'CONT-FIXTURE',containerNumbers:['CONT-FIXTURE'],receivedDate:'2026-01-01',deliveries:[{billId:'bill-fixture',containerNumber:'CONT-FIXTURE',recipient:'Synthetic receiver',receivedDate:'2026-01-01',evidenceFileIds:[],items:[{owner:'Synthetic owner',goodsType:'Rice',collyType:'SAK',collyCount:'2'}]}]};
const prefix=(scope==='aggregate'?'/journeys/journey-fixture':'/bl-register/bill-fixture')+'/driver-operations/works/work-fixture';
let history=[],generation=0,changed=0;
api.get=async(url,config)=>{reads.push({url,blob:config?.responseType==='blob'});if(url===prefix.split('/works/')[0])return {data:{version:7,works:[{...structuredClone(seed),bonrateIssued:true}],bills:[{id:'bill-fixture',billNumber:'BL-FIXTURE'}],containers:[{number:'CONT-FIXTURE',billIds:['bill-fixture'],size:'20'}],files:[],legacy:[]}};if(url==='/journeys/driver-options')return {data:{drivers:[],vehicles:[]}};if(['/jpt-tariffs','/goods?limit=200','/routes?limit=200&active=all'].includes(url))return {data:{data:[]}};if(url===prefix+'/dispatches')return {data:{data:structuredClone(history)}};if(config?.responseType==='blob'&&history.some(d=>url===prefix+'/dispatches/'+d.id+'/pdf'))return {data:new Blob(['SYNTHETIC UI FIXTURE ONLY - NOT A VALID PDF'],{type:'application/pdf'})};throw Error('Forbidden fixture GET '+url);};
api.post=async(url,body,config)=>{writes.push({url,body:structuredClone(body),responseType:config?.responseType});if(url==='/fixture/identity-save')return {data:structuredClone(body)};if(url===prefix+'/print'){check(config?.responseType==='blob','current print requests raw blob response');return {data:new Blob(['SYNTHETIC '+body.paperColor+' UI FIXTURE ONLY - NOT A VALID PDF'],{type:'application/pdf'})};}if(url!==prefix+'/dispatch')throw Error('Forbidden fixture POST '+url);const doc={id:'document-'+writes.length,number:'UI-FIXTURE-'+writes.length,documentType:body.documentType,paperColor:body.paperColor,rateType:'RB',receivedDate:'2026-01-01',createdAt:'2026-01-01'};history.push(doc);return {data:structuredClone(doc)};};
api.put=api.patch=api.delete=async()=>{throw Error('Fixture forbids non-POST mutations');};
api.defaults.adapter=async()=>{throw Error('Real API transport forbidden');};
window.fetch=async()=>{throw Error('Application fetch forbidden in synthetic fixture');};
XMLHttpRequest.prototype.send=function(){throw Error('Application XHR forbidden in synthetic fixture');};
const root=createRoot(document.getElementById('root'));
const mount=node=>flushSync(()=>root.render(<LanguageProvider key={++generation} initialLanguage={en?'en':'id'}><MemoryRouter future={{v7_startTransition:true,v7_relativeSplatPath:true}}><main className="p-4 md:p-6">{node}</main></MemoryRouter></LanguageProvider>));
let identityDraft;
function IdentityFixture({options={drivers:[],vehicles:[]}}){const [form,setForm]=useState({recordingPolicy:'POST_DELIVERY',truckingType:'',driverId:null,vehicleId:null,driverName:'',vehicleNumber:''});identityDraft=form;return <form data-identity-form onSubmit={e=>{e.preventDefault();api.post('/fixture/identity-save',{work:form});}}><h1 className="text-xl font-semibold mb-4">{tr('Identitas trucking — fixture sintetis','Trucking identities — synthetic fixture')}</h1><Assignment form={form} options={options} onChange={(key,value)=>setForm(old=>changeDriverWork(old,key,value))}/><button className="btn-primary mt-4" type="submit">{tr('Simpan fixture','Save fixture')}</button></form>;}
const dispatch=(work=seed,readonly=false)=>mount(<Dispatch work={structuredClone(work)} {...(scope==='aggregate'?{journeyId:'journey-fixture'}:{billId:'bill-fixture'})} version={7} readonly={readonly} onChanged={async()=>{changed++;}} onClose={()=>{}}/>);
const settleHistory=async()=>{await wait(()=>reads.some(r=>r.url===prefix+'/dispatches'),'history read');await pause(100);};
const geometry=async(label,control)=>{await pause(100);const dialog=document.querySelector('[role=dialog]'),body=dialog?.querySelector('.modal-body'),footer=dialog?.querySelector('.modal-footer');if(control&&body)control.scrollIntoView({block:'center'});await pause(80);const r=control?.getBoundingClientRect(),d=dialog?.getBoundingClientRect(),f=footer?.getBoundingClientRect(),b=body?.getBoundingClientRect();const measurement={label,width:innerWidth,pageWidth:document.documentElement.scrollWidth,dialog:d&&{left:d.left,right:d.right},control:r&&{left:r.left,right:r.right,top:r.top,bottom:r.bottom},footerTop:f?.top,bodyTop:b?.top};metrics.push(measurement);check(document.documentElement.scrollWidth<=innerWidth+1,label+' page has no horizontal overflow');if(d)check(d.left>=-1&&d.right<=innerWidth+1,label+' modal contained');if(r){check(r.width>100&&r.left>=-1&&r.right<=innerWidth+1,label+' control visible and contained');if(f&&b)check(r.top>=b.top-1&&r.bottom<=f.top+1,label+' control scrolls fully above footer');const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);check(hit===control||control.contains(hit),label+' control is not covered');}};
const checkColors=()=>{const el=field(colorLabel);check(el?.tagName==='SELECT','translated color selector exists');check(el.closest('label').textContent.trim().startsWith(colorLabel),'visible translated color label');check(JSON.stringify([...el.options].map(o=>[o.value,o.textContent]))===JSON.stringify([['PINK',tr('Merah muda','Pink')],['WHITE',tr('Putih','White')],['LIGHT_BLUE',tr('Biru muda','Light blue')]]),'exact three color values and translated labels');check(el.value==='PINK','PINK is default');};
const noColor=()=>check(!field('Warna nota')&&!field('Note color'),'no color selector in read-only or non-BONRATE state');
(async()=>{try{
 if(stage==='identities'){
  mount(<IdentityFixture/>);const trucking=tr('Jenis trucking','Trucking type'),driver=tr('Nama sopir','Driver name'),plate=tr('Nomor plat','Registration number'),masterDriver=tr('Pilih sopir master','Select master driver'),masterVehicle=tr('Pilih kendaraan master','Select master vehicle');
  check(!field(driver)&&!field(plate)&&!field(masterDriver),'explicit trucking choice required before identities');
  set(trucking,'INTERNAL');await wait(()=>field(masterDriver),'internal masters');
  check(field(masterDriver).required&&field(masterVehicle).required,'internal master identities remain required');
  check(!field(driver)&&!field(plate),'internal never offers manual identity bypass');
  check(document.querySelectorAll('[data-driver-identities] [role=status]').length===2,'empty internal masters retain two availability warnings');
  const before=writes.length;click(tr('Simpan fixture','Save fixture'));await pause(100);check(writes.length===before,'native internal required guard blocks submit with empty masters');
  set(trucking,'EXTERNAL');await wait(()=>field(driver)&&field(plate),'outside manual inputs');
  check(field(masterDriver).options.length===1&&field(masterVehicle).options.length===1,'external masters really are empty');
  check(!field(masterDriver).required&&!field(masterVehicle).required,'external masters optional');
  check(!document.querySelector('[data-driver-identities] [role=status]')&&!document.querySelector('[data-driver-identities] [role=alert]')&&!document.querySelector('[data-driver-identities] small.text-amber-500'),'zero external vendor/company warnings with empty masters');
  check(!/vendor.*(?:unavailable|not available)|company.*(?:unavailable|not available)|vendor.*belum tersedia|perusahaan.*belum tersedia/i.test(document.querySelector('[data-driver-identities]').innerText),'no external vendor/company warning copy');
  set(driver,'Outside manual driver');await wait(()=>identityDraft.driverName==='Outside manual driver','manual driver React state');set(plate,'PA 123 MANUAL');await wait(()=>identityDraft.vehicleNumber==='PA 123 MANUAL','manual plate React state');
  check(writes.length===before,'selecting trucking and typing identities makes zero POSTs');click(tr('Simpan fixture','Save fixture'));await wait(()=>writes.length===before+1,'synthetic submit');
  check(writes.at(-1).body.work.driverId===null&&writes.at(-1).body.work.vehicleId===null&&writes.at(-1).body.work.driverName==='Outside manual driver'&&writes.at(-1).body.work.vehicleNumber==='PA 123 MANUAL','outside manual identities submit exact text and null master IDs');
  // Classification guards are tested separately from the empty-master fixture.
  const good={companyId:'internal-company',companyEligible:true,companyIsActive:true,companyIsInternal:true,isActive:true};
  mount(<IdentityFixture options={{drivers:[{...good,id:'internal',name:'Internal driver',employmentType:'INTERNAL'},{...good,id:'vendor',name:'Vendor driver',employmentType:'VENDOR',companyIsInternal:false},{...good,id:'inactive',name:'Inactive',employmentType:'INTERNAL',isActive:false},{...good,id:'unclassified',name:'Unknown',employmentType:null}],vehicles:[{...good,id:'own',registrationNo:'PA OWN',ownershipType:'OWN'},{...good,id:'vendor-vehicle',registrationNo:'PA VENDOR',ownershipType:'VENDOR',companyIsInternal:false},{...good,id:'bad-company',registrationNo:'PA BAD',ownershipType:'OWN',companyEligible:false}]}}/>);
  set(trucking,'INTERNAL');await wait(()=>field(masterDriver),'classified internal');check([...field(masterDriver).options].map(o=>o.value).join('|')==='|internal','internal excludes vendor inactive unclassified drivers');check([...field(masterVehicle).options].map(o=>o.value).join('|')==='|own','internal excludes vendor and ineligible-company vehicles');set(masterDriver,'internal');await wait(()=>identityDraft.driverId==='internal','internal driver selected');check(!identityDraft.vehicleId,'driver selection never auto-pairs a vehicle');set(masterVehicle,'own');await wait(()=>field(plate),'own plate snapshot');check(field(plate).readOnly&&field(plate).value==='PA OWN','internal master plate remains read-only');
  // Leave the primary acceptance state visible for screenshot review.
  mount(<IdentityFixture/>);set(trucking,'EXTERNAL');await wait(()=>field(driver),'external screenshot');set(driver,'Outside manual driver');set(plate,'PA 123 MANUAL');await wait(()=>identityDraft.vehicleNumber==='PA 123 MANUAL','screenshot draft');await geometry('outside manual identity',field(plate));
 }else{
  const initial=writes.length;
  for(const work of [{...seed,status:'CANCELLED'},{...seed,deliveries:[]},{...seed,driverName:''},{...seed,vehicleNumber:''}]){history=[];dispatch(work);await pause(80);const b=button(printLabel);check(work.status==='CANCELLED'?!b:Boolean(b?.disabled),'cancelled/incomplete/identity print guard retained');if(b)b.click();await pause(50);check(writes.length===initial,'guarded print makes zero POSTs');}
  // A historical issued flag must not force current work into archive mode.
  const historical={id:'historical',number:'HISTORICAL-PDF',documentType:'BONRATE',paperColor:'WHITE',rateType:'RB',receivedDate:'2026-01-01'};
  history=[structuredClone(historical)];dispatch({...seed,bonrateIssued:true},true);await pause(80);noColor();check(!button(printLabel),'readonly current work has no print mutation');check(!button(viewLabel),'normal print dialog does not expose history');check(!reads.length,'post-delivery dialog never fetches historical dispatches');
  // Legacy documents are history-only; opening them must never publish again.
  for(const type of ['TRANSPORT_ORDER','DELIVERY_NOTE']){history=[{...structuredClone(historical),documentType:type}];const count=writes.length;dispatch({...seed,recordingPolicy:'LEGACY',taskDate:'2026-01-01'});await settleHistory();noColor();check(!button(tr('Terbitkan PDF','Issue PDF')),'legacy publication action is absent');check(!field(tr('Jenis dokumen','Document type')),'legacy document selection is absent');check(!document.querySelector('[data-driver-dispatch] input[type=checkbox]'),'legacy publication consent is absent');check(writes.length===count,'legacy archive opening makes no POST');}
  history=[structuredClone(historical)];const stored=JSON.stringify(history),readCount=reads.length,callbackCount=changed;dispatch({...seed,bonrateIssued:stage==='history'});await wait(()=>field(colorLabel),'current print color selector');checkColors();check(document.querySelector('[role=dialog] h2').textContent===printLabel,'translated print dialog title');
  for(const chosen of ['PINK','WHITE','LIGHT_BLUE']){check(button(printLabel)&&!button(printLabel).disabled,'complete bonrate prints without confirmation');check(!document.querySelector('[data-driver-dispatch] input[type=checkbox]'),'BONRATE has no legacy confirmation checkbox');const before=writes.length;for(const value of ['WHITE','LIGHT_BLUE','PINK',chosen]){set(colorLabel,value);await wait(()=>field(colorLabel)?.value===value,'selected color');}await pause(80);check(writes.length===before,'changing colors makes zero POSTs');await geometry(chosen+' before submit',field(colorLabel));const old=document.querySelector('[data-document-preview] iframe')?.src;click(printLabel);await wait(()=>writes.length===before+1,'BONRATE synthetic POST');const sent=writes.at(-1);check(sent.url===prefix+'/print'&&sent.responseType==='blob'&&JSON.stringify(sent.body)===JSON.stringify({version:7,paperColor:chosen}),'exact '+scope+' '+chosen+' print payload with unchanged version');await wait(()=>document.querySelector('[data-document-preview] iframe')?.src&&document.querySelector('[data-document-preview] iframe').src!==old,'new raw response blob preview');check(field(colorLabel)&&button(printLabel)&&!button(printLabel).disabled,'color selection and print remain available after each print');if(old)check(revoked.includes(old),'replaced preview URL cleaned up');check(changed===callbackCount&&reads.length===readCount,'printing makes no parent callback or reload or PDF GET');check(JSON.stringify(history)===stored,'printing leaves historical fixture metadata unchanged');}
  check(changed===0,'printing and historical reads make no mutation callbacks');
  if(stage==='history'){
   const bill={id:'bill-fixture',billNumber:'BL-FIXTURE'},journey={id:'journey-fixture',bills:[bill]},edit=tr('Ubah','Edit');
   mount(scope==='aggregate'?<JourneyOperations journey={journey}/>:<BillOperations bill={bill}/>);await wait(()=>button(edit),'issued row edit action');check(!button(edit).disabled,'historically issued work remains editable in actual '+scope+' table');check(Boolean(button(printLabel)),'actual row label is translated Cetak Bonrate');click(edit);await wait(()=>document.querySelector('form'),'actual issued-work editor');check(document.querySelector('[role=dialog] form fieldset')&&!document.querySelector('[role=dialog] form fieldset').disabled,'historically issued work editor enabled');document.querySelector('[role=dialog] .modal-close').click();await wait(()=>!document.querySelector('[role=dialog]'),'close editor');click(printLabel);await wait(()=>field(colorLabel),'actual row opens color print dialog');check(document.querySelector('[role=dialog] h2').textContent===printLabel,'actual row opens print not history');const before=writes.length;click(printLabel);await wait(()=>writes.length===before+1&&document.querySelector('[data-document-preview] iframe'),'actual row raw print preview');check(writes.at(-1).url===prefix+'/print'&&writes.at(-1).body.version===7,'actual parent print uses unchanged version');document.querySelector('[role=dialog] .modal-close').click();await wait(()=>!document.querySelector('[role=dialog]'),'close printed preview');check(!button(edit).disabled,'printing leaves actual parent edit action enabled');
  }
  const last=created.at(-1);dispatch({...seed,bonrateIssued:true});await wait(()=>field(colorLabel)?.value==='PINK'&&!document.querySelector('[data-document-preview] iframe'),'reopened current print');check(revoked.includes(last),'unmount cleans final blob URL');checkColors();set(colorLabel,'LIGHT_BLUE');await wait(()=>field(colorLabel)?.value==='LIGHT_BLUE','screenshot selected color');await geometry(stage==='history'?'historically issued current print':'final color selector',field(colorLabel));check(!document.querySelector('[data-driver-dispatch] table'),'no history table in normal post-delivery print');
 }
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks,metrics,posts:writes,readCount:reads.length,pdfEvidence:'UI-only fake blob; no PDF generation or content verification'}));
}catch(e){failures.push(e.stack);document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,checks,metrics,error:e.message,failures}));}})();
`;
const fixtureId=path.join(root,'frontend','__nota-colors-fixture.jsx').replaceAll('\\','/');
const server=await createServer({root:path.join(root,'frontend'),envFile:false,plugins:[{
  name:'synthetic-nota-colors-fixture',
  resolveId(id){if(id==='/__nota-colors-fixture.jsx')return fixtureId;},
  load(id){if(id.replaceAll('\\','/')===fixtureId)return entry;},
  configureServer(server){server.middlewares.use(async(req,res,next)=>{
    if(!req.url.startsWith('/__nota-colors.html'))return next();
    res.setHeader('Content-Type','text/html');
    res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__nota-colors-fixture.jsx"></script></body></html>'));
  });},
}],server:{host:'127.0.0.1',port:0,hmr:false}});
const output=path.join(scratch,'nota-colors-browser-'+Date.now());
await mkdir(output,{recursive:true});
await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
const results=[];
try{
  for(const width of [1440,390])for(const language of ['id','en']){
    const scenarios=[{scope:'bill',stage:'identities'},...['bill','aggregate'].flatMap(scope=>['controls','history'].map(stage=>({scope,stage})))];
    for(const {scope,stage} of scenarios){
      const name=[width,language,scope,stage].join('-');
      const screenshot=path.join(output,name+'.png');
      const result=await checkPage({chrome:process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',output,width,height:1000,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__nota-colors.html?'+new URLSearchParams({language,scope,stage}),screenshot});
      results.push({name,screenshot,...result});
      await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,pdfEvidence:false,results},null,2));
      assert(result.ok,name+': '+result.error+'; passed '+result.checks.join('; '));
      console.log('PASS '+name+' '+result.checks.length+' checks; screenshot '+screenshot);
    }
  }
  assert.equal(results.length,20,'complete 1440/390 ID/EN matrix');
  console.log('PASS 20 sequential real-Chrome characterization scenarios. Synthetic POSTs only; fake PDF blobs are UI evidence only. Results '+path.join(output,'results.json'));
}finally{await server.close();}
