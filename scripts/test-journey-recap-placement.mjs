import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
globalThis.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
const server=await createServer({envFile:false,root:fileURLToPath(new URL('../frontend',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {JourneyBillActions}=await server.ssrLoadModule('/src/pages/Shipments/JourneyDetail.jsx');
 const render=(language,extra={})=>renderToStaticMarkup(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,React.createElement(JourneyBillActions,{journey:{documentCount:2,data:{voyagePacking:{number:'RPL-CURRENT'}}},onRecap(){},...extra})))));
 const html=render('id');
 assert(html.indexOf('Tambah B/L')<html.indexOf('Buat Packing List kapal'));assert(!html.includes('Isi B/L manual'));assert(!html.includes('Unggah dokumen'),'Choices are disclosed only after Add B/L');
 assert(!html.includes('Rekapan B/L'),'obsolete per-B/L recap action is removed');
 assert(html.indexOf('Buat Packing List kapal')<html.indexOf('Rekapan biaya'),'shared-cost recap is the third global action');
 for(const name of ['journey-action-add','journey-action-packing','journey-action-recap'])assert(html.includes(name),'distinct toolbar color hook '+name);
 assert(!html.includes('RPL-CURRENT'));assert(!html.includes('recapFiles=1'));assert(!html.includes('legacyFiles=1'));assert(!html.includes('type="file"'));
 assert(render('id').includes('Buat Packing List kapal'));
 assert.match(render('id',{recapReason:'Lengkapi nomor B/L terlebih dahulu.'}),/disabled[^>]*title="Lengkapi nomor B\/L terlebih dahulu\."/);
 console.log('PASS shipment recap action beside upload with no saved-results section or archive links');
}finally{await server.close();delete globalThis.localStorage;}
