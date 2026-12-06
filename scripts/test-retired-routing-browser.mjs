import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {checkPage} from './browser-check.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),require=createRequire(new URL('../frontend/package.json',import.meta.url)),{createServer}=require('vite');
process.chdir(path.join(root,'frontend'));
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import App from '/src/App.jsx';import api from '/src/api/client';import '/src/index.css';import '/src/styles/workspace.css';
const language=new URLSearchParams(location.search).get('language')||'id';localStorage.setItem('scmu_language',language);localStorage.setItem('scmu_user',JSON.stringify({id:'fixture',name:'ISOLATED UI TEST',role:'SUPER_ADMIN'}));
const requests=[];api.defaults.adapter=async config=>{requests.push(config.url);if(config.method!=='get')throw Error('Unexpected write: '+config.url);return {data:config.url.includes('/dashboard')?{summary:{},tasks:{}}:{data:[],total:0,page:1,limit:10},status:200,statusText:'OK',headers:{},config};};
createRoot(document.getElementById('root')).render(<App/>);
const checks=[],check=(ok,msg)=>{if(!ok)throw Error(msg);checks.push(msg);},pause=()=>new Promise(r=>setTimeout(r,30)),wait=async fn=>{for(let i=0;i<240;i++){if(fn())return;await pause();}throw Error('Routing timeout: '+location.pathname);};
(async()=>{try{await wait(()=>document.querySelector('aside'));
for(const route of ['approvals','billing-tax','driver-trips','vessels','vessels/old/voyages/old','partners','goods-types']){history.pushState({},'', '/'+route);dispatchEvent(new PopStateEvent('popstate'));await wait(()=>location.pathname==='/');check(!!document.querySelector('[data-shipment-dashboard]'),'retired deep link returns to dashboard: '+route);}
for(const name of ['approvals','billing-tax','driver-trips','vessels','partners','goods-types'])check(!document.querySelector('a[href="/'+name+'"]'),'no retired navigation: '+name);
check(!requests.some(url=>/^\\/(approvals|driver-trips)(?:[?\\/]|$)/.test(url)||url.startsWith('/operations/billing')),'no retired feature reads');check(document.documentElement.scrollWidth<=innerWidth+1,'routed layout contained');document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,checks}));}catch(e){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,checks,error:e.stack}));}})();`;
const fixture=path.join(root,'frontend','__retired-routing.jsx').replaceAll('\\','/');
const server=await createServer({root:path.join(root,'frontend'),envFile:false,plugins:[{name:'retired-routing-fixture',resolveId(id){if(id==='/__retired-routing.jsx')return fixture;},load(id){if(id.replaceAll('\\','/')===fixture)return entry;},configureServer(server){server.middlewares.use(async(req,res,next)=>{if(!req.url.startsWith('/__retired-routing.html'))return next();res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__retired-routing.jsx"></script></body></html>'));});}}],server:{host:'127.0.0.1',port:0,hmr:false}});
const output=path.join(process.env.TMPDIR||process.env.TEMP,'retired-routing-browser');await mkdir(output,{recursive:true});await new Promise(resolve=>server.httpServer.listen(0,'127.0.0.1',resolve));
try{for(const width of [1440,390])for(const language of ['id','en']){const result=await checkPage({chrome:process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',output,width,height:1000,url:'http://127.0.0.1:'+server.httpServer.address().port+'/__retired-routing.html?language='+language,screenshot:path.join(output,language+'-'+width+'.png')});assert(result.ok,language+' '+width+': '+result.error);console.log('PASS '+language+' '+width+': '+result.checks.join('; '));}}finally{await server.close();}
