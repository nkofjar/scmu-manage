import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
globalThis.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
const cacheDir=await mkdtemp(path.join(homedir(),'AppData/Local/hermes/cache/scratch/recap-placement-'));
const server=await createServer({configFile:false,esbuild:{jsx:'automatic'},cacheDir,envFile:false,root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {JourneyBillActions}=await server.ssrLoadModule('/src/pages/Shipments/JourneyDetail.jsx');
 const render=(language,extra={})=>renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,React.createElement(JourneyBillActions,{journey:{documentCount:2,data:{voyagePacking:{number:'RPL-CURRENT'}}},onRecap(){},...extra})))));
 const html=render('id');
 assert(html.indexOf('Buka Packing List')<html.indexOf('Download Packing List'));assert(!html.includes('Isi B/L manual'));assert(!html.includes('Unggah dokumen'),'No retired chooser');
 assert(!html.includes('Rekapan B/L'),'obsolete per-B/L recap action is removed');
 assert(html.indexOf('Download Packing List')<html.indexOf('Rekapan biaya'),'shared-cost recap is the third global action');
 for(const name of ['journey-action-add','journey-action-packing','journey-action-recap'])assert(html.includes(name),'distinct toolbar color hook '+name);
 assert(!html.includes('RPL-CURRENT'));assert(!html.includes('recapFiles=1'));assert(!html.includes('legacyFiles=1'));assert(!html.includes('type="file"'));
 assert(render('id').includes('Download Packing List'));
 assert.match(render('id',{recapReason:'Lengkapi nomor B/L terlebih dahulu.'}),/disabled[^>]*title="Lengkapi nomor B\/L terlebih dahulu\."/);
 console.log('PASS shipment recap action beside upload with no saved-results section or archive links');
}finally{await server.close();await rm(cacheDir,{recursive:true,force:true});delete globalThis.localStorage;}