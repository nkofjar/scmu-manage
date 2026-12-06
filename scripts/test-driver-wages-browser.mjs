import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
const scratch=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'AppData','Local'),'hermes','cache','scratch');
process.env.TMPDIR=scratch;process.env.TEMP=scratch;process.env.TMP=scratch;
process.env.BROWSERSLIST_IGNORE_OLD_DATA='true';
import {checkPage} from './browser-check.mjs';

// ISOLATED SYNTHETIC CONTRACT FIXTURE ONLY. No live backend, prices, DB or .env.
// Actual scoped + aggregate managers mount their real shared DriverWageFields.
const root=fileURLToPath(new URL('..',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {createServer}=require('vite'),react=require('@vitejs/plugin-react').default;
process.chdir(path.join(root,'frontend'));
const output=path.join(process.env.SCMU_WAGE_BROWSER_OUTPUT||scratch,'driver-wages-contract-browser');
await mkdir(output,{recursive:true});
const chrome=process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const bill={id:'fixture-bill-a',journeyId:'fixture-journey',billNumber:'SYNTHETIC BL A'};
const bills=[bill,{id:'fixture-bill-b',journeyId:'fixture-journey',billNumber:'SYNTHETIC BL B'}];
const baseBill='/bl-register/'+bill.id+'/driver-operations',baseAggregate='/journeys/fixture-journey/driver-operations';
const rates={RB:'111.11',RK:'222.22',RBS:'333.33',TONASE:'444.44'};
const catalog=Object.keys(rates).flatMap(cargoType=>['RIT','SAK','TON'].flatMap(unit=>[
 {id:'synthetic-shipping-'+cargoType+'-'+unit,category:'OTHER',cargoType,unit,routeDestination:'Semangga',unitPrice:unit==='SAK'?'30000':rates[cargoType],enabled:true},
 {id:'synthetic-city-'+cargoType+'-'+unit,category:'OTHER',cargoType,unit,routeDestination:'Dalam kota',unitPrice:'7.77',enabled:true},
 {id:'synthetic-duplicate-'+cargoType+'-'+unit,category:'OTHER',cargoType,unit,routeDestination:' semangga ',enabled:true},
]));
// Legacy DRIVER_BON remains eligible, but SERVICE/OPERATING_COST never are.
catalog.push({id:'legacy',category:'DRIVER_BON',rateType:'RB',unit:'RIT',routeDestination:'Legacy wage region',enabled:true},...['SERVICE','OPERATING_COST'].map(category=>({id:category,category,rateType:'RB',cargoType:'RB',unit:'RIT',routeDestination:category+' MUST NOT LEAK',enabled:true})),{id:'disabled',category:'OTHER',cargoType:'RB',unit:'RIT',routeDestination:'DISABLED MUST NOT LEAK',enabled:false},{id:'confirm',category:'OTHER',cargoType:'RB',unit:'RIT',routeDestination:'UNCONFIRMED MUST NOT LEAK',enabled:true,confirmationRequired:true},{id:'unknown-cargo',category:'OTHER',cargoType:'UNRECOGNIZED',unit:'RIT',routeDestination:'UNKNOWN MUST NOT LEAK',enabled:true},{id:'sak-only',category:'OTHER',cargoType:'RB',unit:'SAK',routeDestination:'WRONG UNIT MUST NOT LEAK',enabled:true});
let state,events=[],deferNext=false,pendingPreview;
const clone=x=>structuredClone(x);
function reset(){
 state={version:11,bills:clone(bills),containers:[{number:'SYNTH-CONT-1',size:'20',billIds:bills.map(b=>b.id)}],works:[{
  id:'synthetic-work',number:'SYNTHETIC BONRATE',billId:bill.id,containerNumber:'SYNTH-CONT-1',size:'20',rateType:'RB',cargoCategory:null,tariffRegion:'',actualWeightKg:null,
  truckingType:'EXTERNAL',wageUnit:'SAK',tripCount:7,recordingPolicy:'POST_DELIVERY',status:'DRAFT',driverName:'Synthetic manual driver',vehicleNumber:'SYNTHETIC PLATE',driverId:null,vehicleId:null,routeId:null,receivedDate:'2026-01-01',taskDate:'',items:[],evidenceFileIds:[],notes:'Synthetic contract fixture, not live prices',
  deliveries:['Dalam kota','Semangga','Semangga'].map((destination,i)=>({id:'synthetic-child-'+i,billId:bill.id,containerNumber:'SYNTH-CONT-1',recipient:'Synthetic recipient '+i,destination,routeId:null,receivedDate:'2026-01-01',evidenceFileIds:[],items:[{owner:'Independent synthetic owner '+i,goodsType:'Synthetic goods',collyType:['SAK',' sak ','SAK'][i],collyCount:String([5,7,8][i]),packageWeightKg:null},...(i===2?[{owner:'Independent synthetic owner '+i,goodsType:'Ignored box goods',collyType:'BOX',collyCount:'99',packageWeightKg:null}]:[])]})),
  wageSnapshot:{pricingStatus:'UNPRICED',pricingReason:'Belum ditentukan',amount:null,currency:'IDR'},
 }],sharedWork:[],files:[],budgets:[],quotaRequests:[],recaps:[],legacy:[],legacyReviewed:true,finance:[],payments:[],quotaUsage:0};
 events=[];deferNext=false;pendingPreview=null;
}
reset();
function wage(work){
 const unit=work.wageUnit||(work.rateType==='TONASE'?'TON':'RIT');
 const unknown=pricingReason=>({pricingStatus:'UNPRICED',pricingReason,tariffRegion:work.tariffRegion||null,rateType:work.rateType,unit,amount:null,currency:'IDR',tariffId:null});
 if(work.tariffRegion!=='Semangga')return unknown('Belum ditentukan');
 if(unit==='TON'&&!(Number(work.actualWeightKg)>0))return unknown('Berat aktual total (kg)');
 // Deliberately synthetic HTTP response generation; not production pricing-engine coverage.
 const quantity=unit==='TON'?Number(work.actualWeightKg)/1000:unit==='SAK'?(work.deliveries||[]).flatMap(d=>d.items||[]).filter(i=>String(i.packaging??i.collyType??'').trim().toUpperCase()==='SAK').reduce((sum,i)=>sum+Number(i.quantity??i.collyCount??0),0):1;
 const unitPrice=unit==='SAK'?'30000':rates[work.rateType];
 return {pricingStatus:'PRICED',tariffRegion:'Semangga',rateType:work.rateType,quantity:String(quantity),unit,unitPrice,amount:String(Number((quantity*Number(unitPrice)).toFixed(2))),currency:'IDR',tariffId:'synthetic-shipping-'+work.rateType+'-'+unit};
}
async function body(req){let text='';for await(const chunk of req)text+=chunk;if(text.length>200000)throw Error('Fixture request too large');return text?JSON.parse(text):{};}
function json(res,value,status=200){res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));}
const apiModule=`const request=async(method,url,data)=>{if(!url.startsWith('/')||url.startsWith('//'))throw Error('Fixture rejects non-relative API');const r=await fetch('/__wage_fixture_api'+url,{method,headers:{'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});const value=await r.json();if(!r.ok)throw Error(value.error||'Fixture rejected request');return {data:value};};export default {get:(u)=>request('GET',u),post:(u,b)=>request('POST',u,b),put:(u,b)=>request('PUT',u,b),delete:()=>{throw Error('Deletion forbidden in wage fixture');}};`;
const entry=String.raw`import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import {AuthProvider} from '/src/context/AuthContext.jsx';
import BillManager from '/src/pages/BL/BillDriverOperations.jsx';
import AggregateManager from '/src/pages/Shipments/DriverOperations.jsx';
import '/src/index.css';import '/src/styles/workspace.css';
const params=new URLSearchParams(location.search),en=params.get('lang')==='en',aggregate=params.get('scope')==='aggregate';
localStorage.clear();localStorage.setItem('scmu_language',en?'en':'id');localStorage.setItem('scmu_user',JSON.stringify({role:'ADMIN'}));
const bill={id:'fixture-bill-a',journeyId:'fixture-journey',billNumber:'SYNTHETIC BL A'};
createRoot(document.getElementById('root')).render(<LanguageProvider initialLanguage={en?'en':'id'}><MemoryRouter><AuthProvider><main className="p-3 md:p-6"><p className="text-xs">ISOLATED SYNTHETIC WAGE CONTRACT FIXTURE — NOT LIVE PRICES</p>{aggregate?<AggregateManager journey={{id:'fixture-journey',bills:[]}}/>:<BillManager bill={bill}/>}</main></AuthProvider></MemoryRouter></LanguageProvider>);
const labels=en?{edit:'Edit',save:'Save',region:'Wage rate region',area:'Tariff area',type:'Wage calculation type',unit:'Rate unit',trips:'Trips',weight:'Total weight (tonnes)',notes:'Notes',trucking:'Trucking type',driver:'Driver name',master:'Select master driver'}:{edit:'Ubah',save:'Simpan',region:'Wilayah tarif',area:'Area tarif',type:'Jenis perhitungan upah',unit:'Satuan tarif',trips:'Jumlah rit',weight:'Berat total (ton)',notes:'Catatan',trucking:'Jenis trucking',driver:'Nama sopir',master:'Pilih sopir master'};
const checks=[],check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,message)=>{for(let i=0;i<200;i++){if(fn())return;await pause(40);}throw Error('UI wait timed out: '+message);};
const btn=(text,scope=document)=>[...scope.querySelectorAll('button')].find(n=>n.textContent.trim()===text);
const click=(text,scope=document)=>{const el=btn(text,scope);if(!el||el.disabled)throw Error('Unavailable '+text);el.click();};
const field=name=>document.querySelector('[aria-label="'+name+'"]');
const set=async(name,value)=>{const el=field(name);if(!el)throw Error('Missing field '+name);const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));await wait(()=>field(name)?.value===value,'field '+name+' = '+value);await pause(30);};
const fixture=async(action,data)=>{const r=await fetch('/__wage_fixture_control/'+action,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});if(!r.ok)throw Error('Fixture control failed');return r.json();};
const panel=()=>document.querySelector('[data-driver-wage-fields]');
const previewCalls=async()=>(await fixture('audit')).events.filter(e=>e.url.endsWith('/wages/preview'));
const awaitPreview=async predicate=>{for(let i=0;i<200;i++){const calls=await previewCalls();const match=calls.findLast(e=>predicate(e.body.work));if(match)return match;await pause(30);}throw Error('Expected automatic preview missing');};
const shape=s=>JSON.stringify({version:s.version,works:s.works,finance:s.finance,payments:s.payments,quotaUsage:s.quotaUsage});
const emit=result=>{document.documentElement.dataset.scmuCheck=btoa(unescape(encodeURIComponent(JSON.stringify(result))));};
(async()=>{try{
 await wait(()=>btn(labels.edit),'manager edit action');click(labels.edit);await wait(()=>panel()&&field(labels.type),'real shared wage fields');
 check(document.querySelector(aggregate?'[data-driver-operations]':'[data-bill-driver-operations]')&&panel(),'actual '+(aggregate?'aggregate':'scoped')+' manager mounts shared wage component');
 check([...field(labels.type).options].map(o=>o.value).sort().join('|')==='RB|RBS|RK|TONASE','four calculation types');
 check(!field(labels.unit)&&!field(labels.trips)&&!field(en?'Cargo category':'Kategori muatan'),'unit/trip/category controls retired including history');
 check(!panel().querySelector('[data-driver-wage-summary]'),'no repeated tariff region/wage summary in editor');
 check(!field(labels.weight),'historical SAK does not require weight');
 check(field(labels.trucking).value==='EXTERNAL','explicit valid external trucking fixture');
 await set(labels.area,'OUTSIDE');await wait(()=>field(labels.region),'outside region selector');await set(labels.region,'Semangga');
 const before=await fixture('audit');const first=await awaitPreview(w=>w.wageUnit==='SAK'&&w.tripCount===7);
 check(first.body.work.deliveries.length===3,'historical SAK preview preserves all handovers');
 check(!('wageSnapshot' in first.body.work)&&first.body.version===11,'preview sends version and work without client wage snapshot');
 check(first.url===(aggregate?'/journeys/fixture-journey/driver-operations':'/bl-register/fixture-bill-a/driver-operations')+'/wages/preview','exact manager preview scope');
 await set(labels.notes,'HISTORICAL SAK UNRELATED EDIT');
 click(labels.save,document.querySelector('[role=dialog]'));await wait(()=>!document.querySelector('[role=dialog]'),'historical save closes');await wait(()=>btn(labels.edit)&&!btn(labels.edit).disabled,'historical readback');
 let audit=await fixture('audit');check(audit.state.works[0].wageUnit==='SAK'&&audit.state.works[0].tripCount===7,'unrelated save retains historical SAK and hidden trip count');
 check(audit.state.works[0].wageSnapshot.amount==='600000','historical SAK pricing source retained (synthetic only)');
 check(document.querySelector('[data-driver-wage-summary]'),'read-only wage summary remains outside editor');
 click(labels.edit);await wait(()=>panel()&&field(labels.region)?.value==='Semangga','reopen historical edit');
 for(const type of ['RK','RBS','RB']){await set(labels.type,type);const request=await awaitPreview(w=>w.rateType===type&&w.wageUnit==='RIT'&&w.tripCount===1);check(request.body.work.deliveries.length===3,'changing type '+type+' derives one RIT independent of handovers');check(!field(labels.weight)&&!field(labels.unit)&&!field(labels.trips),'no unit/trip controls for '+type);}
 // Ignore abort at transport boundary: stale responses must not leak into the current form.
 await fixture('defer',{});await set(labels.region,'SERVICE MUST NOT LEAK');await awaitPreview(w=>w.tariffRegion==='SERVICE MUST NOT LEAK');

 await set(labels.region,'Semangga');await fixture('release',{});await pause(120);
 check(!panel().textContent.includes('STALE_RESPONSE'),'deferred stale response never renders after region change');
 await set(labels.type,'TONASE');await wait(()=>field(labels.weight),'TON weight control');check(field(labels.weight).value==='','TON never infers weight from packages');
 await set(labels.weight,'1,234567');const ton=await awaitPreview(w=>w.rateType==='TONASE'&&w.wageUnit==='TON'&&w.actualWeightKg==='1234.567');
 check(ton.body.work.tripCount===1,'decimal ton callback converts precisely to kg and keeps one automatic trip');
 await set(labels.weight,'bad');check(field(labels.weight).getAttribute('aria-invalid')==='true','invalid decimal TON is marked invalid');const invalidCount=(await previewCalls()).length;await pause(420);check((await previewCalls()).length===invalidCount,'invalid TON does not preview');
 await set(labels.weight,'2.000001');await awaitPreview(w=>w.actualWeightKg==='2000.001');
 const modal=document.querySelector('[role=dialog]'),footer=modal.querySelector('.modal-footer'),body=modal.querySelector('.modal-body');
 check(!modal.querySelector('[data-driver-wage-summary]'),'edit form remains summary-free after previews');
 const bounds=modal.getBoundingClientRect();check(bounds.left>=-1&&bounds.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'dialog/page contained at '+innerWidth);
 check(footer&&body&&btn(labels.save,footer)&&modal.querySelectorAll('button[type=submit]').length===1,'single footer save action');
 await set(labels.notes,'SYNTHETIC SAVE READBACK — not live prices');body.scrollTop=body.scrollHeight;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const last=field(labels.notes).getBoundingClientRect(),foot=footer.getBoundingClientRect();check(last.bottom<=foot.top+1&&last.top>=body.getBoundingClientRect().top-1&&foot.bottom<=innerHeight+1,'last field and footer accessible');
 click(labels.save,modal);await wait(()=>!document.querySelector('[role=dialog]'),'save closes editor');await wait(()=>btn(labels.edit)&&!btn(labels.edit).disabled,'manager readback');
 audit=await fixture('audit');const writes=audit.events.filter(e=>e.method!=='GET'&&!e.url.endsWith('/wages/preview'));
 check(writes.length===2&&writes.every(e=>e.method==='PUT'&&e.url.endsWith('/works/synthetic-work')),'only two explicit normal work saves, no vendor workflow');
 const base=aggregate?'/journeys/fixture-journey/driver-operations':'/bl-register/fixture-bill-a/driver-operations';
 const saved=await(await fetch('/__wage_fixture_api'+base)).json(),work=saved.works[0];
 check(saved.version===13&&work.wageUnit==='TON'&&work.actualWeightKg==='2000.001'&&work.rateType==='TONASE'&&work.tripCount===1,'independent HTTP readback retains derived TON and exact decimal kg');
 check(work.wageSnapshot.unit==='TON'&&work.wageSnapshot.tariffId==='synthetic-shipping-TONASE-TON','existing shipping pricing source retained, no manual amount');
 check(saved.works.length===1&&work.deliveries.length===3&&work.driverId===null&&work.truckingType==='EXTERNAL','saved work retains manual external identity and three handovers');
 check(saved.finance.length===0&&saved.payments.length===0&&saved.quotaUsage===0&&work.status==='DRAFT','fixture makes no payment/quota/status changes');
 check(audit.events.some(e=>e.method==='GET'&&e.url===base&&e.afterVersion===13),'manager performs save readback');
 click(labels.edit);await wait(()=>field(labels.weight)?.value==='2.000001','reopened exact TON display');check(!field(labels.unit)&&!field(labels.trips)&&!panel().querySelector('[data-driver-wage-summary]'),'reopened editor remains compact');
 emit({ok:true,checks,scope:aggregate?'aggregate':'scoped',language:en?'en':'id',width:innerWidth,coverage:'Actual managers + synthetic isolated HTTP only; not live DB or pricing-engine verification'});
}catch(error){emit({ok:false,checks,error:error.stack||error.message});}})();`;
const fixtureId=path.join(root,'frontend','__driver-wages-check.jsx').replaceAll('\\','/');
const apiId='\0synthetic-driver-wages-api';
const server=await createServer({configFile:false,envFile:false,cacheDir:path.join(output,'vite-cache'),root:path.join(root,'frontend'),plugins:[{
 name:'strict-synthetic-driver-wages-fixture',enforce:'pre',
 resolveId(id){const normalized=id.replaceAll('\\','/');if(normalized==='/__driver-wages-check.jsx')return fixtureId;if(/(?:^|\/)api\/client(?:\.js)?$/.test(normalized))return apiId;},
 load(id){if(id.replaceAll('\\','/')===fixtureId)return entry;if(id===apiId)return apiModule;},
 configureServer(server){server.middlewares.use(async(req,res,next)=>{try{
  if(req.url.startsWith('/__driver-wages-check.html')){res.setHeader('Content-Type','text/html');res.setHeader('Content-Security-Policy',"connect-src 'self'; object-src 'none'");res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__driver-wages-check.jsx"></script></body></html>'));return;}
  if(req.url.startsWith('/__wage_fixture_control/')){const action=req.url.split('/').at(-1);if(action==='audit')return json(res,{state:clone(state),events:clone(events)});if(action==='defer'){deferNext=true;return json(res,{ok:true});}if(action==='release'){if(!pendingPreview)throw Error('No pending preview');const p=pendingPreview;pendingPreview=null;json(p.res,p.value);return json(res,{ok:true});}throw Error('Unknown fixture control');}
  if(!req.url.startsWith('/__wage_fixture_api/'))return next();
  const url=req.url.slice('/__wage_fixture_api'.length),data=await body(req);
  events.push({method:req.method,url,...(req.method!=='GET'?{body:clone(data)}:{}),afterVersion:state.version});
  if(req.method==='GET'){
   if(url===baseBill||url===baseAggregate)return json(res,clone(state));
   if(url==='/jpt-tariffs?limit=200'||url==='/jpt-tariffs')return json(res,{data:clone(catalog)});
   if(url==='/journeys/driver-options')return json(res,{drivers:[],vehicles:[]});
   if(url==='/goods?limit=200'||url==='/jpt-tariffs/schemes')return json(res,{data:[]});
   if(url.endsWith('/payments'))return json(res,[]);
  }
  for(const base of [baseBill,baseAggregate]){
   if(req.method==='POST'&&url===base+'/wages/preview'){
    assert.equal(data.version,state.version);assert.deepEqual(Object.keys(data).sort(),['version','work']);assert.equal('wageSnapshot' in data.work,false);
    const value={wageSnapshot:data.work.tariffRegion==='SERVICE MUST NOT LEAK'?{pricingStatus:'UNPRICED',pricingReason:'STALE_RESPONSE',amount:null}:wage(data.work)};if(deferNext){deferNext=false;pendingPreview={res,value};return;}return json(res,value);
   }
   if(req.method==='PUT'&&url===base+'/works/synthetic-work'){
    assert.equal(data.version,state.version);assert.equal('wageSnapshot' in data.work,false);
    state.works=[{...clone(data.work),id:'synthetic-work',number:'SYNTHETIC BONRATE',status:'DRAFT',wageSnapshot:wage(data.work)}];state.version++;return json(res,clone(state.works[0]));
   }
  }
  throw Error('Forbidden/unexpected fixture API '+req.method+' '+url);
 }catch(error){json(res,{error:error.message},500);}});},
},react()],server:{host:'127.0.0.1',port:0,hmr:false,proxy:{}}});
await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
const results=[];
try{
 for(const width of [1440,390])for(const language of ['id','en'])for(const scope of ['scoped','aggregate']){
  const name=width+'-'+language+'-'+scope;if(process.env.SCMU_BROWSER_CASE&&process.env.SCMU_BROWSER_CASE!==name)continue;
  reset();const screenshot=path.join(output,name+'.png');
  let result;try{result=await checkPage({chrome,output,width,height:1000,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__driver-wages-check.html?lang='+language+'&scope='+scope,screenshot});}catch(error){result={ok:false,error:error.stack};}
  const recorded={name,...result,screenshot};results.push(recorded);
  await writeFile(path.join(output,name+'.json'),JSON.stringify(recorded,null,2));
  await writeFile(path.join(output,'results.json'),JSON.stringify({fixtureOnly:true,syntheticPrices:true,results},null,2));
  console.log((result.ok?'PASS ':'FAIL ')+name+': '+JSON.stringify(result));
 }
 assert(results.length>0,'No matching browser case');
 if(!process.env.SCMU_BROWSER_CASE)assert.equal(results.length,8,'All width/language/scope cases executed');
 console.log('RESULTS '+path.join(output,'results.json'));
 const failures=results.filter(result=>!result.ok);
 assert.equal(failures.length,0,failures.map(result=>result.name+': '+result.error).join('\n'));
}finally{if(pendingPreview)pendingPreview.res.end();await server.close();}
