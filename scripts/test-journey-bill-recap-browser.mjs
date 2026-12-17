import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {existsSync} from 'node:fs';
import {checkPage} from './browser-check.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),require=createRequire(new URL('../frontend/package.json',import.meta.url)),backend=createRequire(new URL('../backend/package.json',import.meta.url));
const scratch=path.join(homedir(),'AppData','Local','hermes','cache','scratch');
await mkdir(scratch,{recursive:true});
for(const key of ['TMPDIR','TEMP','TMP'])process.env[key]=scratch;
const output=path.join(scratch,'journey-bill-recap-browser-'+Date.now());
await mkdir(output,{recursive:true});
// Prevent environment reads / database construction before loading the real shared service.
backend('../scripts/helpers/isolated-backend-preload.cjs');
const {createServer}=require('vite'),service=backend('./src/services/journeySharedCostRecap');
const raw={id:'j',version:1,number:'JOURNEY-FIXTURE',vesselName:'Ship',voyageNumber:'V1',period:'2026-10',destination:'Makassar',sharedJobId:'shared-job',sharedJob:{currency:'IDR'},data:{},bills:Array.from({length:25},(_,i)=>({id:'b'+i,jobId:'job'+i,billNumber:'BL-'+i,shipperName:'Sender '+i,consigneeName:'Receiver '+i,containers:[{number:i>20?'ABCU 123-4567':'OTHER'+i,size:'20'}],registerData:{register:{cargoDescription:'Rice '+i}},registerAmount:'12000',job:{currency:'IDR'}}))};
const recap=service.compute(raw,[
 {id:'shared-cost',jobId:'shared-job',kind:'COST',status:'APPROVED',actualAmount:'125.50',estimatedAmount:'125.50',description:'SHARED-ONLY-COST',tariffSnapshot:{approvalPolicy:'NONE'}},
 {id:'shared-unknown',jobId:'shared-job',kind:'COST',status:'APPROVED',actualAmount:null,estimatedAmount:'999',description:'SHARED-UNKNOWN-COST',tariffSnapshot:{approvalPolicy:'NONE'}},
 {id:'income',jobId:'shared-job',kind:'REVENUE',status:'APPROVED',actualAmount:'800',description:'FORBIDDEN-SHARED-REVENUE'},
 {id:'bill-cost',jobId:'job21',kind:'COST',status:'APPROVED',actualAmount:'25',description:'FORBIDDEN-BILL-COST',tariffSnapshot:{billId:'b21'}},
 {id:'bill-income',jobId:'job21',kind:'REVENUE',status:'APPROVED',actualAmount:'100',description:'FORBIDDEN-BILL-INCOME'},
 {id:'payroll',jobId:'shared-job',kind:'COST',status:'APPROVED',actualAmount:'50',description:'FORBIDDEN-PAYROLL',tariffSnapshot:{driverBonId:'payroll-fixture',driverPayrollSnapshot:{}}}
]);
const files={pdf:await service.pdf(recap)};
assert(Buffer.isBuffer(files.pdf)&&files.pdf.subarray(0,5).toString()==='%PDF-','shared export is a real generated PDF');
assert(JSON.stringify(recap).includes('SHARED-ONLY-COST'),'real shared service retains shared cost');
for(const forbidden of ['FORBIDDEN-BILL-COST','FORBIDDEN-BILL-INCOME','FORBIDDEN-SHARED-REVENUE','FORBIDDEN-PAYROLL'])assert(!JSON.stringify(recap).includes(forbidden),'shared service excludes '+forbidden);
const chrome=process.env.SCMU_TEST_BROWSER||(existsSync('/snap/bin/chromium')?'/snap/bin/chromium':'C:/Program Files/Google/Chrome/Application/chrome.exe');
process.chdir(path.join(root,'frontend'));

// Hash authored frontend files around every run; concurrent changes invalidate evidence.
async function fingerprint(){
 const files=[];async function visit(dir){for(const item of await readdir(dir,{withFileTypes:true})){const target=path.join(dir,item.name);if(item.isDirectory())await visit(target);else files.push(target);}}
 await visit(path.join(root,'frontend','src'));files.push(path.join(root,'backend','src','services','journeySharedCostRecap.js'));
 const hashes={};for(const file of files.sort())hashes[path.relative(root,file).replaceAll('\\','/')]=createHash('sha256').update(await readFile(file)).digest('hex');return hashes;
}
const before=await fingerprint();

const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';import {AuthProvider} from '/src/context/AuthContext.jsx';import JourneyDetail from '/src/pages/Shipments/JourneyDetail.jsx';localStorage.setItem('scmu_user',JSON.stringify({id:'fixture',role:'ADMIN'}));import '/src/index.css';import '/src/styles/workspace.css';
const recap=${JSON.stringify(recap)},english=new URLSearchParams(location.search).get('language')==='en';
document.body.dataset.appTheme='light';
const journey={...${JSON.stringify(raw)},label:'Ship - V1',billCount:25,containerCount:22,documentCount:0,origins:[],data:{periodConfirmed:true},bills:${JSON.stringify(raw.bills)}.map(b=>({...b,files:[]}))};
const api=globalThis.__sharedRecapApi={};
let writes=0,downloads=[],reads=[],fail=false;for(const method of ['post','put','delete','patch'])api[method]=()=>{writes++;throw Error('Unexpected write');};
api.get=async(url,options)=>{reads.push({url,responseType:options?.responseType});if(url==='/journeys/j')return {data:journey};if(url==='/journeys/j/shared-cost-recap'){if(fail)throw Error('Read failed');return {data:structuredClone(recap)};}if(url==='/journeys/j/shared-cost-recap.pdf'){if(options?.responseType!=='blob')throw Error('PDF requires blob response');const response=await fetch('/fixture/shared-cost-recap.pdf');return {data:await response.blob()};}throw Error('Unexpected read '+url);};
const original=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download){downloads.push(this.download);return;}return original.call(this);};
createRoot(document.getElementById('root')).render(<AuthProvider><LanguageProvider initialLanguage={english?'en':'id'}><MemoryRouter initialEntries={['/shipments/j?tab=bills']}><main className="app-workspace" style={{padding:24,minWidth:0}}><Routes><Route path="/shipments/:id" element={<JourneyDetail/>}/><Route path="/bl-register/:id" element={<p data-direct-bill>Direct bill</p>}/></Routes></main></MemoryRouter></LanguageProvider></AuthProvider>);
const checks=[],check=(ok,message)=>{if(!ok)throw Error(message);checks.push(message);},wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,40));}throw Error('UI timeout');},button=label=>[...document.querySelectorAll('button')].find(n=>n.textContent.trim()===label),setInput=(node,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));};
(async()=>{try{
 await wait(()=>document.querySelector('[data-journey-bill-actions]'));await new Promise(resolve=>setTimeout(resolve,160));
 check(document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim()===(english?'Vessel overview':'Ringkasan kapal'),'merged overview route tab is active');
 check(document.querySelectorAll('[data-column="billNumber"]').length===10,'initial B/L list is paginated');
 check(!document.querySelector('[data-column="billNumber"] a[href="/bl-register/b21"]'),'later B/L starts beyond page one');
 const laterPage=[...document.querySelectorAll('[data-pagination] button')].find(b=>b.textContent.trim()==='3');check(!!laterPage&&!laterPage.disabled,'third B/L page is reachable');laterPage.click();await wait(()=>document.querySelector('[data-column="billNumber"] a[href="/bl-register/b21"]'));
 check(document.querySelectorAll('[data-column="billNumber"]').length===5,'last B/L page retains remaining five records');
 const input=document.querySelector('input[aria-label="Cari nomor kontainer"]');check(input,'container search beside original table');setInput(input,'cU-123');await wait(()=>document.querySelectorAll('[data-column="billNumber"]').length===4);
 check(document.querySelector('[data-pagination] [aria-current=page]')?.textContent.trim()==='1','container search resets pagination to first page');
 check(document.querySelectorAll('[data-column="containers"] mark').length===4,'canonical partial matches highlight all shared container B/Ls');check(document.querySelector('[data-column="containers"]').textContent.includes('ABCU 123-4567'),'container number is visible, not only count');
 check(document.querySelectorAll('[data-journey-detail] table').length===1,'search reuses the existing B/L table');
 setInput(input,'no-match');await wait(()=>!document.querySelector('[data-column="billNumber"]'));check(document.body.textContent.includes(english?'No B/L matches this container.':'Tidak ada B/L dengan kontainer ini.'),'empty search result is explicit');setInput(input,'1234567');await wait(()=>document.querySelectorAll('[data-column="billNumber"]').length===4);
 check(!document.querySelector('[data-column="billRecap"]')&&!button('Rekapan B/L'),'per-row B/L recap column and action removed');
 const actions=[...document.querySelectorAll('[data-journey-bill-actions] button')];
 check(JSON.stringify(actions.map(b=>b.textContent.trim()))===JSON.stringify(english?['Open Packing List','Download Packing List','Cost recap']:['Buka Packing List','Download Packing List','Rekapan biaya']),'three approved global toolbar actions');
 const preview=()=>document.querySelector('[data-journey-shared-cost-recap]'),openPreview=()=>{const action=[...document.querySelectorAll('[data-journey-bill-actions] button')][2];check(!!action&&!action.disabled,'shared recap action enabled');action.click();};
 openPreview();await wait(()=>preview()?.textContent.includes('SHARED-ONLY-COST'));
 check(preview().textContent.includes('SHARED-UNKNOWN-COST'),'unknown shared cost retained, not replaced by zero');
 for(const forbidden of ['FORBIDDEN-BILL-COST','FORBIDDEN-BILL-INCOME','FORBIDDEN-SHARED-REVENUE','FORBIDDEN-PAYROLL','Sender 21','Receiver 21','PROVISIONAL'])check(!preview().textContent.includes(forbidden),'shared-only preview excludes '+forbidden);
 check(!document.querySelector('[data-journey-bill-recap]'),'legacy B/L report not mounted');
 check(!button('Unduh Excel')&&!button('Download Excel'),'shared preview offers no Excel export');
 button(english?'Download PDF':'Unduh PDF').click();await wait(()=>downloads.length===1);check(downloads[0].endsWith('.pdf'),'genuine shared PDF downloads without publication');
 check(reads.some(r=>r.url==='/journeys/j/shared-cost-recap.pdf'&&r.responseType==='blob'),'exact shared-only PDF GET endpoint');
 check(document.documentElement.scrollWidth<=innerWidth+1,'desktop/mobile modal contains horizontal tables');
 button(english?'Close':'Tutup').click();await wait(()=>!preview());fail=true;openPreview();await wait(()=>document.querySelector('[role=alert]'));fail=false;check(!!button(english?'Reload':'Muat ulang'),'localized recap reload action: '+(english?'Reload':'Muat ulang'));button(english?'Reload':'Muat ulang').click();await wait(()=>preview()?.textContent.includes('SHARED-ONLY-COST'));check(!document.querySelector('[role=alert]'),'failed read can recover without mutations');button(english?'Close':'Tutup').click();await wait(()=>!preview());
 const link=document.querySelector('[data-column="billNumber"] a');check(link&&!link.target,'B/L match links open directly in same tab');link.click();await wait(()=>document.querySelector('[data-direct-bill]'));check(writes===0,'search preview and exports perform zero writes');
 check(reads.every(r=>!r.url.includes('bill-recap')&&!r.url.includes('billId=')&&!r.url.endsWith('.xlsx')),'no obsolete per-B/L report or Excel requests');
 document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));
}catch(error){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,checks,error:error.message}));}})();`;
const fixtureId=path.join(root,'frontend','__bill-recap-check.jsx').replaceAll('\\','/');
const clientImports=[],blockedRequests=[];
const server=await createServer({root:path.join(root,'frontend'),configFile:false,envFile:false,esbuild:{jsx:'automatic'},cacheDir:path.join(output,'vite-cache'),plugins:[{name:'shared-cost-recap-fixture',enforce:'pre',resolveId(id){if(/(?:^|\/)api\/client(?:\.[cm]?[jt]sx?)?$/.test(id.replaceAll('\\','/').split('?')[0])){clientImports.push(id);return '\0shared-recap-api';}if(id==='/__bill-recap-check.jsx')return fixtureId;},load(id){if(id==='\0shared-recap-api')return 'export default new Proxy({}, {get:(_, key)=>(...args)=>globalThis.__sharedRecapApi[key](...args)});';if(id.replaceAll('\\','/')===fixtureId)return entry;},configureServer(server){server.middlewares.use(async(req,res,next)=>{if(/^\/(?:api|uploads)(?:[/?]|$)/i.test(req.url)||/\/src\/api\/client\.[jt]s/.test(req.url)){blockedRequests.push(req.url);res.statusCode=403;res.end('Fixture forbids live requests');return;}if(req.url==='/fixture/shared-cost-recap.pdf'){res.setHeader('Content-Type','application/pdf');return res.end(files.pdf);}if(!req.url.startsWith('/__bill-recap-check.html'))return next();res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' blob:");res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__bill-recap-check.jsx"></script></body></html>'));});}}],server:{host:'127.0.0.1',port:0,hmr:false}});
const results=[];
try{await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));for(const language of ['id','en'])for(const width of [1440,390]){const result=await checkPage({chrome,output,width,height:1000,setupScript:`for(const event of ['error','unhandledrejection'])window.addEventListener(event,e=>{document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:String(e.message||e.reason),checks:[]}));});`,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__bill-recap-check.html?language='+language,screenshot:path.join(output,language+'-'+width+'.png')});results.push({language,width,...result});console.log((result.ok?'PASS':'FAIL')+' '+language+' '+width+': '+(result.ok?result.checks.join('; '):result.error));}await writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));assert(results.every(result=>result.ok),'Shared recap browser checks failed; see '+path.join(output,'results.json'));}finally{await server.close();const after=await fingerprint(),changed=Object.keys({...before,...after}).filter(f=>before[f]!==after[f]);await writeFile(path.join(output,'source-fingerprints.json'),JSON.stringify({before,after,changed,clientImports,blockedRequests},null,2));console.log('ARTIFACTS '+output);assert(clientImports.length>0,'API pre-resolution isolation exercised');assert(blockedRequests.length===0,'Live API/uploads/client requests denied');assert(changed.length===0,'Concurrent source changes: '+changed.join(', '));}
