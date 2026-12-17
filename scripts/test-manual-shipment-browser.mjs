// Synthetic Chrome contract: actual App/Journeys/DocumentBatch, no live API or environment files.
// Run from the repository: node scripts/test-manual-shipment-browser.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPage } from './browser-check.mjs';
import { execFileSync } from 'node:child_process';
// Keep ownership regressions bounded while exercising the real mounted store.
execFileSync(process.execPath,[fileURLToPath(new URL('./test-manual-source-ledger.mjs',import.meta.url))],{stdio:'inherit'});
execFileSync(process.execPath,[fileURLToPath(new URL('./test-manual-unified-containers.mjs',import.meta.url))],{stdio:'inherit'});

const root = fileURLToPath(new URL('../frontend/', import.meta.url));
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { createServer } = require('vite');
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const scratch = path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'hermes', 'cache', 'scratch');
process.env.TMPDIR = process.env.TEMP = process.env.TMP = scratch;
const output = path.join(scratch, 'manual-shipment-browser-' + Date.now());
await mkdir(output, { recursive: true });
const chrome = process.env.SCMU_TEST_BROWSER || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/snap/bin/chromium');
await access(chrome);
process.chdir(root);
const tracked = ['App.jsx', 'pages/Shipments/Journeys.jsx', 'pages/BL/DocumentBatch.jsx', 'pages/BL/ShipmentBatchWorkspace.jsx', 'pages/BL/shipmentBatchWorkspace.css', 'pages/BL/ManualShipmentEntry.jsx', 'pages/BL/manualShipmentModel.mjs', 'pages/BL/shipmentSourceLedger.mjs', 'pages/BL/manualShipmentText.mjs', 'pages/BL/packingListEditorModel.mjs', 'pages/BL/packingPhotoPrint.mjs', 'pages/BL/registerModel.mjs', 'i18n/bl.mjs', 'i18n/LanguageContext.jsx', 'components/jpt/Workspace.jsx', 'components/jpt/DocumentPreview.jsx','pages/BL/BLPageSplit.jsx'];
const fingerprint = async () => Object.fromEntries(await Promise.all(tracked.map(async file => [file,
  await readFile(path.join(root, 'src', file)).then(data => createHash('sha256').update(data).digest('hex'), error => { if (error.code !== 'ENOENT') throw error; return 'absent'; }),
])));
const before = await fingerprint();

function originalPdf(name) {
  const page = `BT /F1 16 Tf 35 525 Td (${name}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 594] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${page.length} >>\nstream\n${page}\nendstream`];
  let pdf = '%PDF-1.4\n'; const offsets = [];
  objects.forEach((obj,i)=>{ offsets.push(pdf.length); pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`; });
  return pdf+'xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Root 1 0 R /Size '+(objects.length+1)+' >>\nstartxref\n'+pdf.length+'\n%%EOF';
}

function syntheticApi() {
  const state = globalThis.manualFixture = { calls: [], forbidden: [], behavior: 'duplicate', lookup: 'missing', jobs: new Map(), uploads: new Map(), packingSources: new Map() };
  const endpoint = '/journeys/manual-entry';
  const idFor = code => '5e044947-4269-46af-947d-'+Array.from(code,c=>c.charCodeAt(0).toString(16)).join('').slice(0,12).padStart(12,'0');
  const copy = value => structuredClone(value);
  const error = (status, data) => Object.assign(Error('Synthetic HTTP failure'), { response: { status, data } });
  const deny = (method, url) => { state.forbidden.push([method, url]); throw Error('Unexpected request ' + method + ' ' + url); };
  return {
    async get(url, options) {
      state.calls.push({ method: 'GET', url });
      if (url.startsWith('/journeys?')) return { data: { data: [{ id: 'editable-voyage', label: 'Existing editable vessel', vesselName: 'Existing editable vessel', voyageNumber: '1/26', period: '2026', number: 'PGR-EDIT', origins: [], version: 4 }], page: 1, limit: 25, total: 1, summary: {} } };
      const original = url.match(/^\/bl-imports\/([^/]+)\/file$/)?.[1];
      if (original && state.uploads.has(original)) {
        if (options?.responseType !== 'blob' || !options.signal) throw Error('Original must use the private preview client');
        if (state.originalGate) await state.originalGate;
        if (state.originalFailure) throw error(404, {message:'Synthetic original unavailable'});
        if (state.originalInvalid) return {data:new Blob(['{"message":"Synthetic invalid original"}'],{type:'application/json'})};
        return { data: state.uploads.get(original).bytes };
      }
      if (url === '/journeys/navigation-fixture') return { data: { id:'navigation-fixture', bills:[], files:[], origins:[], data:{periodConfirmed:true}, number:'NAVIGATION-FIXTURE' } };
      if (url === '/journeys/navigation-fixture/deadlines') return { data:{journeyId:'navigation-fixture'} };
      const qualifying = url.match(/^\/journeys\/manual-entry\/pdf-source\/([^/]+)$/)?.[1];
      if (qualifying && state.uploads.get(qualifying)?.splitSource) {
        if (qualifying === idFor('2-child')) throw error(409,{message:'Synthetic child contains multiple B/L numbers'});
        return {data:{sessionId:qualifying}};
      }
      const splitRead=url.match(/^\/bl-imports\/batch\/([^/]+)$/)?.[1];
      if (splitRead==='retained-legacy-draft') throw error(404,{message:'Pratinjau unggahan tidak ditemukan.'});
      if (splitRead && state.splitReadback?.has(splitRead)) return {data:copy(state.splitReadback.get(splitRead))};
      if (/^\/journeys\/5e044947-4269-46af-947d-/.test(url) && !url.endsWith('/deadlines')) { const id=url.split('/').at(-1);return {data:{id,bills:[],files:[],origins:[],data:{periodConfirmed:true},number:id}}; }
      if (/^\/journeys\/(?:5e044947-4269-46af-947d-[a-f0-9]{12}|navigation-fixture)\/deadlines(?:\?|$)/.test(url)) return {data:{}};
      if (url.startsWith(endpoint + '/')) {
        const id = url.slice(endpoint.length + 1);
        const receipt = state.jobs.get(id);
        if (state.lookup === 'missing' || !receipt) throw error(404, { message: 'Not found' });
        if (state.lookup === 'foreign') return { data: { ...receipt, operationId: '0ed0d9c2-1f9d-4acd-9062-9a2071213e5e' } };
        return { data: copy(receipt) };
      }
      return deny('GET', url);
    },
    async post(url, body) {
      if (url === '/journeys/manual-entry/pdf-source' || url === endpoint + '/packing-source') {
        const file = body.get('file');
        if (!(body instanceof FormData) || Array.from(body.keys()).join() !== 'file' || !(file instanceof File) || !file.name.startsWith('SYNTHETIC-')) throw Error('Unexpected source');
        const fileName = file.name, bytes = await file.text(), isBL = url === '/journeys/manual-entry/pdf-source';
        if (bytes !== (isBL ? originalPdf(fileName) : 'offline excel bytes ' + fileName)) throw Error('Only synthetic sources allowed');
        state.calls.push({ method:'POST',url,fileName });
        if (state.fileGates?.[fileName]) await state.fileGates[fileName];
        if (isBL) {
          const code = fileName.slice(10,-4);
          const multiple=code==='split'||code==='multi';
          const row = { id:idFor(code+'-bl'), originalName:fileName, mimeType:file.type, documentType:code==='notbl'?'DELIVERY_ORDER':'BILL_OF_LADING', pageCount:multiple?2:1, ...(multiple?{requiresBillSplit:true}:{}) ,
            fields:{billNumber:'BL-'+code, shipperName:'PDF sender '+code, consigneeName:'PDF recipient '+code, vesselName:'Ignore vessel', voyageNumber:'Ignore voyage', portOfLoading:'Ignore origin', portOfDischarge:'Ignore destination', carrierName:'Ignore carrier', cargoGroups:[{description:'PDF cargo '+code}], containers:[{number:'PDF-CONTAINER-'+code, seal:'PDF-SEAL-'+code, containerType:'40HC', goodsDescription:code==='summary'?null:'Cargo detail '+code, sourceWeight:'850', sourceWeightUnit:'KG'}]},warnings:[],targets:[] };
          if (code==='cancel') row.warnings=['Format Temas dikenali; periksa semua hasil pembacaan dengan dokumen asli sebelum konfirmasi.'];
          if (code==='a') row.warnings=['Nomor segel berbeda untuk PDF-CONTAINER-a. Periksa sumber.','Kolom portOfDischarge belum terbaca. Lengkapi secara manual.'];
          if (code==='cancel-replacement') {row.fields.billNumber='BL-cancel';row.fields.containers=[{number:'PDF-CONTAINER-cancel',seal:'NEW-SOURCE-SEAL',goodsDescription:'New source cargo'}];}
          if (code==='manualcollision') {row.fields.billNumber='MANUAL-COLLISION';row.fields.containers=[{number:'MANUAL-ONE',seal:'PDF-SEAL',goodsDescription:'Do not merge PDF cargo'}];}
          if (code==='cargo') row.fields.containers.push({number:'PDF-SECOND-CONTAINER',size:'21',items:[{description:'Explicit cartons',packages:12,packageUnit:'BOX'}]});
          if (['pda','xla'].includes(code)) row.fields.containers=[{number:'SHARED-CNTR',seal:'PDF-SEAL',containerType:'40 HC',size:'45',goodsDescription:'PDF-only cargo',sourceWeight:'850'}];
          state.uploads.set(row.id,{...row,bytes:file});return {data:copy(row)};
        }
        const code=fileName.slice(10,-5), id=idFor('xl-'+code);
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
        const result={sessionId:id,name:fileName,sourceHash:code==='wrong'?'a'.repeat(64):hash,draft:{sender:'Excel sender '+code,groups:[{recipient:'Excel recipient '+code,containerNumber:'EXCEL-CNTR-'+code,seal:null,containerType:'20GP',items:[{description:'Excel cargo '+code,quantity:3,unit:'BOX'}]}]},issues:code==='a'?['M3/TN values are not treated as CBM until the admin confirms the unit','Sheet1:12: incomplete item row; review the original document']:['M3/TN values are not treated as CBM until the admin confirms the unit']};
        if (['pda','xla'].includes(code)) {result.draft.groups[0].containerNumber='SHARED-CNTR';result.draft.groups[0].seal='EXCEL-SEAL';}
        if (code==='large') result.draft.groups[0].items=Array.from({length:120},()=>({description:'貨'.repeat(3000),quantity:3,unit:'BOX'}));
        if (code==='empty') result.draft={sender:null,groups:[]};
        state.packingSources.set(id,result);return {data:copy(result)};
      }
      if (url === endpoint) (state.exactCommands ||= []).push(JSON.stringify(body));
      state.calls.push({ method:'POST',url,body:body?.bills?.[0]?.packingList?.groups?.[0]?.items?.length > 100 ? {operationId:body.operationId} : copy(body) });
      if(url===endpoint+'/staging/discard') {
        const ids=body.sessionIds;
        const invalid=reason=>{state.forbidden.push(['POST',url,reason]);throw Error(reason);};
        if(Object.keys(body).join()!=='sessionIds'||!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length)invalid('Cleanup requires 1..100 unique source IDs');
        const claimed=new Set((state.exactCommands||[]).map(value=>JSON.parse(value)).filter(command=>state.jobs.has(command.operationId)).flatMap(command=>command.bills.flatMap(row=>[row.blSourceSessionId,row.packingSourceSessionId]).filter(Boolean)));
        if(ids.some(id=>claimed.has(id)))invalid('Must not clean a potentially claimed source');
        for(const id of ids)if([...state.uploads.values()].some(row=>row.splitSource?.sessionId===id))invalid('Split children must retire before their parent');
        for(const id of ids)if(!state.uploads.has(id)&&!state.packingSources.has(id))invalid('Unknown or repeated cleanup source');
        for(const id of ids){state.uploads.delete(id);state.packingSources.delete(id);}
        return {data:{discardedSessionIds:ids,missingSessionIds:[],cleanupPending:true}};
      }
      if (url === '/bl-imports/batch/'+idFor('split-bl')+'/split') {
        if (JSON.stringify(body.ranges)!==JSON.stringify([{start:1,end:1},{start:2,end:2}])) return deny('POST',url);
        const parent = state.uploads.get(idFor('split-bl'));
        if (state.rejectSplit) throw error(422,{splitRejected:true,message:'Synthetic protected PDF'});
        const documents = body.ranges.map(({start,end}) => {
          const row={id:idFor(start+'-child'),originalName:'SYNTHETIC-child-'+start+'.pdf',mimeType:'application/pdf',documentType:'UNKNOWN',parser:'MANUAL_ONLY',pageCount:1,fields:{},warnings:[],splitSource:{sessionId:parent.id,originalName:parent.originalName,startPage:start,endPage:end,pageCount:2}};
          state.uploads.set(row.id,{...row,bytes:new Blob([originalPdf(row.originalName)],{type:row.mimeType})});return row;
        });
        if (state.loseSplitAck) {
          state.splitReadback=new Map([[parent.id,{id:parent.id,mimeType:parent.mimeType,split:{pageCount:2,key:JSON.stringify(body.ranges),children:documents.map(({id})=>({id}))}}],...documents.map(row=>[row.id,row])]);
          throw error(500,{message:'Synthetic lost split acknowledgement'});
        }
        return {data:{sourceSessionId:parent.id,sourcePageCount:2,documents}};
      }
      if (url !== endpoint) return deny('POST', url);
      if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.operationId) || !Array.isArray(body.bills)) throw Error('Unexpected manual command');
      if (state.gate) await state.gate;
      if (state.behavior === 'duplicate') throw error(409, { manualEntryRejected: true, message: 'Pengiriman kapal/voyage/periode/tujuan ini sudah ada. Buka pengiriman tersebut untuk menambahkan B/L.', existingJourneyId: 'existing-voyage' });
      if (state.behavior === 'oversize') throw error(413, {manualEntryRejected:true,message:'Synthetic server size rejection'});
      if (state.behavior === 'unmarkedOversize') throw error(413, {message:'Synthetic ambiguous 413'});
      if (new TextEncoder().encode(JSON.stringify(body)).length > 1024*1024) throw error(413, {message:'Fixture JSON parser rejected an oversized request'});
      const receipt = { operationId: body.operationId, journeyId:idFor(state.behavior === 'success' ? 'empty' : state.behavior === 'badReceipt' ? 'bad' : 'ok'), bills: body.bills.map((row, index) => ({ id:idFor('bill-'+index), version: row.packingList === null ? 1 : 2, packingRevision: row.packingList === null ? null : '356bbe74-7b73-4426-92f2-1d2cdb3c9d9f' })) };
      state.jobs.set(body.operationId, receipt);
      if (state.behavior === 'ambiguous') throw error(409, { message: 'Unmarked conflict; a commit may have occurred.', existingJourneyId: 'untrusted-voyage' });
      if (state.behavior === 'badReceipt') return { data: { ...receipt, bills: receipt.bills.map(row => ({ ...row, packingRevision: 'unexpected-packing-revision' })) } };
      return { data: copy(receipt) };
    },
    async put(url, body) { if (url !== '/journeys/editable-voyage') return deny('PUT', url); state.calls.push({ method: 'PUT', url, body: copy(body) }); return { data: { ...body, id: 'editable-voyage' } }; },
    delete: url => deny('DELETE', url), patch: url => deny('PATCH', url),
  };
}

async function exercise(language) {
  const tr = (id, en) => language === 'en' ? en : id;
  const state = globalThis.manualFixture, endpoint = '/journeys/manual-entry';
  const checks = [], compact = innerWidth < 768;
  const idFor = code => '5e044947-4269-46af-947d-'+Array.from(code,c=>c.charCodeAt(0).toString(16)).join('').slice(0,12).padStart(12,'0');
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const verify = (condition, label) => { if (!condition) throw Error(label); checks.push(label); if (globalThis.manualTrace) fetch('/__manual_trace?label='+encodeURIComponent(label)).catch(()=>{}); };
  const equal = (a, b, label) => verify(JSON.stringify(a) === JSON.stringify(b), label + (JSON.stringify(a) === JSON.stringify(b) ? '' : ': ' + JSON.stringify(a)));
  const wait = async (condition, label) => { for (let i = 0; i < 220; i++) { const value = condition(); if (value) return value; await pause(25); } throw Error('Timed out: ' + label + '; controls: ' + [...document.querySelectorAll('button')].filter(visible).map(n => n.textContent.trim()).join(' | ')); };
  const visible = n => Boolean(n?.getBoundingClientRect().width && n?.getBoundingClientRect().height);
  const dialog = () => [...document.querySelectorAll('[role="dialog"]')].at(-1);
  const button = (label, scope = dialog() || document) => [...scope.querySelectorAll('button')].find(n => visible(n) && (n.textContent.trim() === label || n.getAttribute('aria-label') === label));
  const click = async (label, scope) => { const item = await wait(() => { const n = button(label, scope); return n && !n.disabled && n; }, label); item.click(); await pause(65); };
  const manual = () => dialog()?.querySelector('[data-manual-shipment]');
  const field = key => manual()?.querySelector('[name="' + key + '"]');
  const fill = async (key, value) => {
    const node = await wait(() => { const n = field(key); return visible(n) && !n.matches(':disabled') && n; }, key);
    Object.getOwnPropertyDescriptor(node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); await pause(30);
  };
  const buttons = {
    open: tr('Tambah pengiriman', 'Add shipment'), manual: tr('Isi manual', 'Enter manually'), upload: tr('Unggah B/L', 'Upload B/Ls'),
    add: tr('Tambah B/L', 'Add B/L'), seed:tr('Ambil dari B/L ini','Use this B/L'),
    save: tr('Simpan pengiriman', 'Save shipment'), close: tr('Tutup', 'Close'), stay: tr('Tetap di sini', 'Stay here'),
    data: tr('Sumber & Data', 'Source & Data'), preview: tr('Pratinjau', 'Preview'), discard: tr('Buang perubahan', 'Discard changes'),
    recover: tr('Periksa hasil simpan', 'Check save result'), original:tr('Lihat dokumen asli B/L','View original B/L'),
    useBL:tr('Konfirmasi dan gunakan B/L ini','Confirm and use this B/L'), reviewed:tr('Tandai PDF sudah diperiksa','Mark PDF as reviewed'), apply:tr('Terapkan hasil Excel','Apply Excel results'),
    confirm:tr('Konfirmasi perubahan','Confirm change'), cancel:tr('Batalkan','Cancel'),
  };
  const mobilePanel = async label => { if (compact) await click(label); };
  const chooseBill = index => click('B/L ' + index);
  const post = () => state.calls.filter(c => c.method === 'POST' && c.url === endpoint);
  const reads = () => state.calls.filter(c => c.method === 'GET' && c.url.startsWith(endpoint + '/') && !c.url.startsWith(endpoint + '/pdf-source/'));
  const writes = () => state.calls.filter(c => c.method !== 'GET');
  const geometry = () => {
    const d = dialog(), bounds = d.getBoundingClientRect();
    verify(bounds.left >= -1 && bounds.right <= innerWidth + 1 && bounds.top >= -1 && bounds.bottom <= innerHeight + 1, 'dialog contained');
    verify(d.scrollWidth <= d.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, 'no dialog or page overflow');
    equal(getComputedStyle(d.querySelector('.shipment-batch__columns')).display, compact ? 'block' : 'grid', 'correct responsive editor');
  };
  const readPaper = async (must, never, changePanel=true) => {
    if(changePanel) await mobilePanel(buttons.preview);
    const frame = await wait(() => {const n = dialog().querySelector('[data-packing-editor-paper]'); return visible(n) && n;}, 'visible default KANTOR C paper');
    const doc = new DOMParser().parseFromString(frame.srcdoc,'text/html');
    equal(doc.title, 'PACKING LIST KANTOR C', 'actual paper title');
    verify(doc.querySelector('.photo-packing') && doc.querySelectorAll('.editor-paper-cargo').length === 1, 'KANTOR C renders expected group/placeholder, not a summary');
    for(const term of [...must,tr('PRATINJAU · DRAF','PREVIEW · DRAFT')]) verify(doc.body.textContent.includes(term),'paper contains '+term);
    for(const term of never) verify(!doc.body.textContent.includes(term),'paper excludes '+term);
    geometry();
    if(changePanel) await mobilePanel(buttons.data);
  };
  const submitTwice = async () => { const n = await wait(() => { const b = button(buttons.save); return b && !b.disabled && b; }, 'enabled Save'); n.click(); n.click(); };
  const goList = async () => {
    history.pushState({},'', '/bl-register');dispatchEvent(new PopStateEvent('popstate'));
    await wait(() => location.pathname === '/bl-register' && document.querySelector('[data-journey-list]') && !dialog(), 'back to list');
  };
  const openManual = async () => { await click(buttons.open, document); await wait(manual, 'unified workspace'); };
  const dataFile = (node, name, bl) => {
    const transfer = new DataTransfer();transfer.items.add(new File([bl ? originalPdf(name) : 'offline excel bytes '+name],name,{type:bl?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    node.files=transfer.files;node.dispatchEvent(new Event('change',{bubbles:true}));
  };
  const setGate = name => {let release;state.fileGates ||= {};state.fileGates[name]=new Promise(resolve=>{release=resolve;});return release;};
  const original = async name => {
    await click(buttons.original);
    const link = await wait(()=>{const n=dialog().querySelector('[data-batch-original] a[download]');return visible(n)&&n.download===name&&n;},'private original '+name);
    equal(await (await fetch(link.href)).text(), originalPdf(name), 'exact immutable original bytes '+name);
    await click(tr('Kembali ke draf KANTOR C','Back to the KANTOR C draft'));
    await mobilePanel(buttons.data);
  };
  const navigateExisting = async () => {
    history.pushState({},'', '/shipments/navigation-fixture?tab=bills');dispatchEvent(new PopStateEvent('popstate'));
    await wait(()=>location.pathname==='/shipments/navigation-fixture' && document.querySelector('[data-journey-detail]') && !dialog(),'real App route leaves draft');
  };
  try {
    await wait(() => document.querySelector('[data-journey-list]'), 'actual register route');
    await wait(() => dialog() && dialog().querySelector('[data-shipment-entry]'), 'legacy new shipment redirect opens editor');
    equal(location.pathname, '/bl-register', 'legacy route redirects to mounted register');
    verify(visible(manual()) && !button(buttons.manual) && !button(buttons.upload), 'unified workspace opens directly without shipment source modes');
    verify(!dialog().querySelector('[data-batch-summary]') && dialog().querySelector('[data-packing-editor-paper]'), 'KANTOR C placeholder is the default preview');
    verify(!dialog().querySelector('[data-batch-drafts]')&&!state.calls.some(call=>call.method==='GET'&&call.url.startsWith('/bl-imports/batch/')),'new editor neither mounts nor hydrates the legacy upload queue');
    equal(manual().querySelectorAll('[name="origin"]').length, 1, 'exactly one voyage-owned origin');
    verify(!field('billNumber') && !field('blFile') && !field('packingFile'), 'no source pickers without a B/L');
    await readPaper(['PENGIRIM','PENERIMA'],[]);
    await fill('vesselName','Fixture vessel');await fill('voyageNumber','37/26');await fill('period','2026-10');
    await fill('origin','Explicit origin');await fill('destination','Explicit destination');await fill('departureDate','2026-10-14');await fill('arrivalDate','2026-10-16');
    await click(buttons.add);
    equal([...manual().querySelectorAll('[data-unified-bill-fields] [name]')].map(n=>n.name),['billNumber','shipperName','consigneeName'],'exact three B/L fields; cargo summary input retired');
    verify(!field('cargoDescription') && !manual().querySelector('[data-unified-bl-containers]'),'no extra summary input or duplicate operational panel');
    const concise = () => {
      const retired = [
        tr('Catatan pembacaan sumber','Source reading notes'),
        tr('Isi data perjalanan satu kali.','Enter the voyage details once.'),
        tr('Isi kolom ini langsung','Enter the details directly'),
        tr('Koreksi identitas kontainer B/L di sini','Correct the B/L container identity here'),
        tr('Rincian Excel berdiri sendiri.','Excel details are independent.'),
        tr('Kontainer dan rincian B/L / manual tidak digabungkan','B/L / manual containers and details are not merged'),
        tr('PDF asli akan dilampirkan saat disimpan.','The original PDF will be attached when you save.'),
        tr('Excel asli akan dilampirkan saat disimpan.','The original Excel file will be attached when you save.'),
        tr('Rincian dari PDF B/L masuk sebagai draf.','Cargo details from the B/L PDF are a draft.'),
        tr('Tidak ada dokumen yang diterbitkan otomatis.','No document is published automatically.'),
      ];
      verify(retired.every(text=>!dialog().textContent.includes(text)), 'routine source, prefill and publication prose is absent');
    };
    concise();
    const billSection = field('billNumber').closest('[data-unified-bill]');
    verify(['sender','recipient','description','quantity','unit','containerNumber'].every(key=>visible(field(key))&&!field(key).matches(':disabled')&&billSection.contains(field(key))),'B/L and editable cargo fields are available together immediately');
    verify(!button(tr('Isi B/L manual','Enter B/L manually'))&&!button(buttons.manual)&&!button(buttons.seed)&&!button(tr('Tambah Packing List','Add Packing List')),'no manual or packing activation buttons');
    const packingCount = () => dialog().querySelector('[data-manual-save-summary] strong').textContent;
    verify(packingCount()==='1 B/L · 0 Packing List'&&writes().length===0,'blank visible cargo fields do not create a PL');
    await click(tr('Tambah barang','Add item'));
    await fill('description','Temporary cargo');
    verify(packingCount()==='1 B/L · 1 Packing List','typing cargo activates the draft');
    await fill('description','');
    verify(packingCount()==='1 B/L · 0 Packing List','clearing the last value leaves no PL even with extra blank rows');
    dataFile(field('blFile'),'SYNTHETIC-cancel.pdf',true);
    await wait(()=>field('billNumber').value==='BL-cancel','first PDF fills the form');
    equal(field('description').value,'Cargo detail cancel','upload fills the actual Packing List input');
    concise();
    verify(!manual().querySelector('[data-bl-import-notice]')&&!manual().querySelector('[data-source-problem]'),'ordinary PDF import has no replacement or problem notice');
    const detach = tr('Lepas file B/L','Detach B/L file');
    await click(detach);await click(buttons.cancel);
    verify(field('blFile').disabled,'cancelling detach retains the original');
    await click(detach);await click(buttons.confirm);
    equal([field('billNumber').value,field('description').value],['BL-cancel','Cargo detail cancel'],'detaching original does not erase populated inputs');
    await fill('seal','OPERATOR-RETAINED');
    dataFile(field('blFile'),'SYNTHETIC-cancel-replacement.pdf',true);
    await wait(()=>manual().querySelector('[data-bl-import-notice]'),'replacement source explains retained operations');
    equal([...manual().querySelectorAll('[name="containerNumber"]')].map(n=>n.value),['PDF-CONTAINER-cancel'],'new session does not append the equal-number original');
    equal([field('seal').value,field('description').value],['OPERATOR-RETAINED','Cargo detail cancel'],'replacement PDF cannot overwrite corrected operations or cargo');
    await original('SYNTHETIC-cancel-replacement.pdf');
    equal(manual().querySelector('[data-bl-import-notice]').textContent,tr('Isian lama dipertahankan; rincian PDF baru belum diterapkan.','Existing entries retained; new PDF details have not been applied.'),'replacement notice is short, conditional and translated');
    concise();
    await click(tr('Kosongkan rincian barang','Clear cargo details'));await click(buttons.confirm);
    // Clearing cargo preserves the existing operational identity. Start a new
    // B/L rather than recycling a different PDF's retained operations.
    window.confirm=()=>true;await click(tr('Hapus B/L dari draf','Remove B/L from draft'));await click(buttons.add);
    await fill('billNumber','');await fill('shipperName','Manual A sender');await fill('consigneeName','');
    const aFile=field('blFile'), releaseA=setGate('SYNTHETIC-a.pdf');
    const retained=aFile[Object.keys(aFile).find(k=>k.startsWith('__reactProps$'))].onChange;
    dataFile(aFile,'SYNTHETIC-a.pdf',true);
    await wait(()=>writes().some(c=>c.fileName==='SYNTHETIC-a.pdf'),'A stage started');
    await click(buttons.add);
    // Exercise a retained React handler, not merely a DOM event dispatched onto a detached tree.
    const stale=new DataTransfer();stale.items.add(new File(['unused'],'SYNTHETIC-wrong-owner.pdf',{type:'application/pdf'}));
    aFile.files=stale.files;retained({currentTarget:aFile});await pause(50);
    verify(!writes().some(c=>c.fileName==='SYNTHETIC-wrong-owner.pdf'),'retained A picker cannot send a file under B');
    await fill('billNumber','BL-b');await fill('shipperName','Manual B');
    await fill('sender','Independent B PL');await fill('description','Manual cargo B');await fill('quantity','0,5');await fill('unit','BOX');
    await fill('containerNumber','MANUAL-B-IDENTITY');await fill('seal','MANUAL-B-SEAL');await fill('size','20');
    releaseA();await wait(()=>!button(buttons.save).disabled,'completed read is parked on A');
    verify(!manual().querySelector('[data-unified-bl-source]')&&field('sender').value==='Independent B PL'&&field('billNumber').value==='BL-b','A completion does not land on B');
    await readPaper(['Independent B PL','Manual cargo B','0,5 BOX'],['PDF sender a','PDF cargo a','Manual B cargo']);
    await chooseBill(1);
    equal(['billNumber','shipperName','consigneeName'].map(key=>field(key).value),['BL-a','Manual A sender','PDF recipient a'],'PDF fills only blank visible B/L fields');
    equal(['sender','recipient','description','containerNumber','seal','containerType','quantity','unit'].map(key=>field(key).value),['PDF sender a','PDF recipient a','Cargo detail a','PDF-CONTAINER-a','PDF-SEAL-a','40HC','',''],'explicit cargo and container data are editable; gross weight is not item quantity');
    verify(packingCount()==='2 B/L · 2 Packing List'&&!button(buttons.save).disabled,'recognized single B/L and incomplete cargo can be saved without PDF review');
    verify(!button(buttons.reviewed)&&!button(buttons.useBL),'ordinary PDF review/confirmation buttons are absent');
    verify(!writes().some(c=>c.url===endpoint),'staging and previews do not create a shipment');
    verify(visible(manual().querySelector('[data-unified-bl-source] [data-source-problem]')),'PDF conflict and incomplete extraction stay visible without opening diagnostics');
    await readPaper(['PDF sender a','Cargo detail a','PDF-CONTAINER-a','Fixture vessel','14 Oktober 2026'],['Ignore origin','Ignore destination','Independent B PL','PDF cargo a']);
    let releaseOriginal; state.originalGate=new Promise(resolve=>{releaseOriginal=resolve;});state.originalFailure=true;
    await click(buttons.original);await mobilePanel(buttons.data);
    verify(!button(buttons.save).disabled,'A pending optional PDF viewer does not block Save');
    releaseOriginal();state.originalGate=null;
    await wait(()=>dialog().querySelector('[data-batch-original] [role=alert]'),'failed original alert');
    verify(!button(buttons.save).disabled,'A failed optional PDF viewer does not block Save');
    await mobilePanel(buttons.preview);await click(tr('Kembali ke draf KANTOR C','Back to the KANTOR C draft'));await mobilePanel(buttons.data);
    state.originalFailure=false;
    state.originalInvalid=true;await click(buttons.original);
    await wait(()=>dialog().querySelector('[data-batch-original] [role=alert]'),'non-PDF preview bytes rejected');
    verify(!dialog().querySelector('[data-batch-original] iframe')&&!button(buttons.save).disabled,'invalid preview never enters the iframe or gates Save');
    await click(tr('Kembali ke draf KANTOR C','Back to the KANTOR C draft'));await mobilePanel(buttons.data);
    state.originalInvalid=false;
    await fill('shipperName','Corrected PDF sender');await fill('description','Corrected PDF detail');
    await readPaper(['PDF sender a','Corrected PDF detail'],['Corrected PDF summary','Cargo detail a']);
    await original('SYNTHETIC-a.pdf');
    equal([field('shipperName').value,field('description').value],['Corrected PDF sender','Corrected PDF detail'],'viewing original leaves all edits untouched');
    equal([field('billNumber').value,field('origin').value,field('destination').value,field('vesselName').value],['BL-a','Explicit origin','Explicit destination','Fixture vessel'],'PDF imports no ports or voyage fields');
    await fill('sender','Manual A PL');await fill('description','Manual A detail');await fill('shipperName','Later B/L edit');await fill('consigneeName','Edited A recipient');
    equal([field('sender').value,field('description').value],['Manual A PL','Manual A detail'],'later B/L edits never auto-overwrite cargo details');
    equal([field('sender').value,field('description').value],['Manual A PL','Manual A detail'],'later B/L edits never auto-overwrite cargo details');
    const releaseExcel=setGate('SYNTHETIC-a.xlsx');
    dataFile(field('packingFile'),'SYNTHETIC-a.xlsx',false);
    await chooseBill(2);releaseExcel();await wait(()=>!button(buttons.save).disabled,'A Excel finishes while B selected');
    equal(field('sender').value,'Independent B PL','Excel does not replace B');
    verify(!manual().querySelector('[data-unified-packing-source]'),'Excel belongs to its own B/L');
    await chooseBill(1);await wait(()=>manual().querySelector('[data-unified-packing-source]'),'Excel source restored');
    verify(!button(buttons.apply)&&!button(tr('Lihat hasil Excel','Review Excel results')),'no routine review or Apply required for Excel');
    concise();
    const issueStatus=manual().querySelector('[data-unified-packing-source] [data-source-problem]');
    verify(visible(issueStatus)&&issueStatus.textContent===tr('Ada bagian Excel belum terbaca atau tidak lengkap. Periksa file asli dan lengkapi isian.','Some Excel details are unreadable or incomplete. Check the original file and complete the entries.'),'actual partial Excel source has concise actionable status outside disclosure');
    verify(!manual().textContent.includes('M3/TN values'),'routine parser diagnostics remain internal');
    const excelLink=await wait(()=>manual().querySelector('[data-unified-packing-source] a[download]'),'local Excel original');
    equal([excelLink.download,await (await fetch(excelLink.href)).text()],['SYNTHETIC-a.xlsx','offline excel bytes SYNTHETIC-a.xlsx'],'local Excel original bytes are scoped and untouched');
    equal([field('sender').value,field('description').value,field('containerNumber').value],['Excel sender a','Excel cargo a','EXCEL-CNTR-a'],'Excel never absorbs the PDF draft or edits to its source rows');
    const separate = [...manual().querySelectorAll('[data-unified-packing] summary')].find(node=>node.textContent===tr('Kontainer B/L / manual (terpisah dari Excel)','B/L / manual containers (separate from Excel)'));
    verify(separate,'separate PDF cargo is discoverable');
    separate.click();
    const retainedPdf = await wait(()=>manual().querySelector('[data-unified-pdf-packing]'),'open separate PDF fallback');
    concise();
    equal(['sender','description','containerNumber'].map(key=>retainedPdf.querySelector(`[name="${key}"]`).value),['Manual A PL','Manual A detail','PDF-CONTAINER-a'],'PDF corrections are retained with their original row');
    separate.click();await pause(35);
    const imported = [...manual().querySelectorAll('[name="description"]')].at(-1);
    equal(imported.value,'Excel cargo a','separate Excel cargo directly appears in the form');
    equal(imported.closest('.shipment-manual__item').querySelector('[name="quantity"]').value,'3','quantity stays on its Excel cargo row');
    await fill('description','Corrected A cargo');
    await chooseBill(2);dataFile(field('blFile'),'SYNTHETIC-notbl.pdf',true);
    await wait(()=>manual().querySelector('[data-unified-bl-source]'),'recognized non-B/L classified');
    verify(!button(buttons.save).disabled && field('billNumber').value==='BL-b' && !field('consigneeName').value,'recognized non-B/L never fills fields or blocks the manual draft');
    dataFile(field('packingFile'),'SYNTHETIC-wrong.xlsx',false);
    await wait(()=>[...manual().querySelectorAll('[role=alert]')].some(p=>p.textContent.includes(tr('Hasil pembacaan sumber tidak dapat diverifikasi.','The source read could not be verified.'))),'wrong hash rejected');
    verify(!manual().querySelector('[data-unified-packing-source]')&&field('sender').value==='Independent B PL'&&!button(buttons.save).disabled,'failed Excel read preserves manual values and permits Save');
    await chooseBill(1);
    await click(buttons.close);await click(buttons.stay);equal(field('description').value,'Corrected A cargo','close/cancel retains data');
    await click(buttons.close);await click(tr('Simpan draf dan tutup','Keep draft and close'));await openManual();
    equal(field('description').value,'Corrected A cargo','explicit close and reopen retains staged draft');
    await navigateExisting();await goList();await openManual();equal(field('description').value,'Corrected A cargo','actual route remount retains manual and staged data');

    // Third source split in place into two new, independent blank child drafts.
    await click(buttons.add);dataFile(field('blFile'),'SYNTHETIC-split.pdf',true);
    await wait(()=>!button(buttons.save).disabled && manual().querySelector('[data-unified-bl-source]'),'multi-B/L source classified');
    verify(field('billNumber').value==='' && !button(buttons.useBL),'multiple B/L references never prefill a single B/L');
    await fill('shipperName','Explicit parent sender edit');
    dataFile(field('packingFile'),'SYNTHETIC-split.xlsx',false);
    await wait(()=>field('sender').value==='Excel sender split','Excel fills the parent PL immediately');
    await click(tr('Pisahkan PDF per B/L','Split PDF by B/L'));
    const split=dialog();
    const range=async(label,value)=>{const n=[...split.querySelectorAll('input[type=number]')].find(x=>x.getAttribute('aria-label')===label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,value);n.dispatchEvent(new Event('input',{bubbles:true}));await pause(35);};
    for(const page of ['1','2']){await range(tr('Halaman awal','Start page')+' '+page,page);await range(tr('Halaman akhir','End page')+' '+page,page);}
    verify(button(tr('Konfirmasi pemisahan','Confirm split')).disabled,'split blocked without explicit consent');
    split.querySelector('input[type=checkbox]').click();await pause(60);
    const confirmSplit=tr('Konfirmasi pemisahan','Confirm split');
    verify(button(confirmSplit).disabled,'Page selection consent alone cannot discard parent B/L edits or its Excel PL');
    const loss=tr('Saya setuju membuang isian draf B/L dan Packing List dari B/L sumber ini. Data tidak akan disalin ke hasil pisah.','I agree to discard this source B/L’s draft fields and Packing List. Neither will be copied to the split drafts.');
    verify(split.textContent.includes('SYNTHETIC-split.xlsx'),'Scoped consent names the independent applied Excel file');
    await click(buttons.close);
    equal([field('shipperName').value,field('sender').value],['Explicit parent sender edit','Excel sender split'],'Closing split keeps both independent drafts');
    verify(!writes().some(c=>c.url.endsWith('/split')),'Undecided split sends no POST');
    await click(tr('Pisahkan PDF per B/L','Split PDF by B/L'));
    const consentToSplit=async()=>{
      dialog().querySelector('input[type=checkbox]').click();await pause(35);
      [...dialog().querySelectorAll('input[type=checkbox]')].find(input=>input.getAttribute('aria-label')===loss).click();await pause(35);
    };
    await consentToSplit();state.rejectSplit=true;await click(confirmSplit);
    verify(dialog().textContent.includes('Synthetic protected PDF')&&button(confirmSplit).disabled,'Definite split rejection shows corrective error and revokes consent');
    await click(buttons.close);
    verify(!field('shipperName').matches(':disabled')&&field('shipperName').value==='Explicit parent sender edit'&&field('sender').value==='Excel sender split','Definite split rejection preserves and unlocks the exact parent draft');
    await click(tr('Pisahkan PDF per B/L','Split PDF by B/L'));
    state.rejectSplit=false;state.loseSplitAck=true;await consentToSplit();await click(confirmSplit);
    const recoverSplit=tr('Periksa hasil pemisahan','Check split result');
    await wait(()=>button(recoverSplit),'split acknowledgement recovery');
    verify(button(confirmSplit).disabled,'uncertain split cannot be resent');
    await click(buttons.close);
    verify(button(buttons.save).disabled&&field('shipperName').matches(':disabled'),'uncertain split fences Save and parent edits');
    await click(tr('Pisahkan PDF per B/L','Split PDF by B/L'));
    [...dialog().querySelectorAll('input[type=checkbox]')].find(input=>input.getAttribute('aria-label')===loss).click();await pause(35);
    await click(recoverSplit);
    await wait(()=>manual()?.querySelector('[data-unified-bl-source]') && button('B/L 4'),'split replaces source with two drafts');
    equal(writes().filter(c=>c.url.endsWith('/split')).length,2,'recovery uses only GET after the definite rejection and uncertain write');
    verify(!manual().textContent.includes('SYNTHETIC-split.pdf')&&field('billNumber').value===''&&field('sender').value===''&&field('description').value==='','split children start separate; no field or PL copied');
    await original('SYNTHETIC-child-1.pdf');
    await click(tr('Lihat PDF sumber sebelum dipisahkan','View source PDF before splitting'));
    const parentLink=await wait(()=>{const n=dialog().querySelector('[data-batch-original] a[download]');return n?.download==='SYNTHETIC-split.pdf'&&n;},'parent original still available');
    equal(await(await fetch(parentLink.href)).text(),originalPdf('SYNTHETIC-split.pdf'),'split parent original unchanged');
    await click(tr('Kembali ke draf KANTOR C','Back to the KANTOR C draft'));await mobilePanel(buttons.data);
    await fill('billNumber','CHILD-ONE');
    await chooseBill(4);await wait(()=>manual().textContent.includes('Synthetic child contains multiple B/L numbers'),'unsafe child withheld');
    verify(field('billNumber').value===''&&field('sender').value===''&&field('description').value===''&&!button(buttons.save).disabled,'failed split-child check allows a separate manual B/L');
    await fill('billNumber','CHILD-TWO');
    await chooseBill(1);
    const summary=dialog().querySelector('[data-manual-save-summary]');
    verify(summary.textContent.includes('4 B/L')&&summary.textContent.includes('2 Packing List')&&!summary.querySelector('details'),'footer shows counts without an incomplete-data checklist');
    const footer=button(buttons.save).parentElement;
    verify([...footer.querySelectorAll('button')].filter(visible).at(-1)===button(buttons.save),'primary Save is last');
    await submitTwice();
    const existing = await wait(() => dialog().querySelector('a[href="/shipments/existing-voyage?tab=summary"]'), 'known rejection links exact existing voyage');
    verify(visible(existing)&&existing.target==='_blank','known conflict offers new tab, retaining this draft');
    equal(post().length,1,'double-click posts once on known rejection');
    verify(!field('cargoDescription'),'legacy PDF summary remains stored but has no editable input');
    state.behavior='ambiguous';let releaseSave;state.gate=new Promise(resolve=>{releaseSave=resolve;});
    await submitTwice();await wait(()=>post().length===2,'new deliberate attempt');await pause(100);
    equal(post().length,2,'in-flight duplicate activation blocked');
    verify(button(buttons.save).disabled,'save disabled during request');
    const command=post()[1].body;
    equal(JSON.parse(sessionStorage.getItem('scmu_shipment_receipt_synthetic-manual-user')),{operationId:command.operationId,packing:[true,true,false,false]},'receipt marker stores fence only, not private draft contents');
    verify(command.operationId!==post()[0].body.operationId,'known rejection allows a new operation ID');
    equal(command.journey,{vesselName:'Fixture vessel',voyageNumber:'37/26',period:'2026-10',origin:'Explicit origin',destination:'Explicit destination',departureDate:'2026-10-14',arrivalDate:'2026-10-16'},'shared voyage payload');
    equal(command.bills.map(({bill,blSourceSessionId,packingSourceSessionId})=>[bill.billNumber,bill.shipperName,bill.consigneeName,bill.register.cargoDescription,blSourceSessionId,packingSourceSessionId]),[['BL-a','Later B/L edit','Edited A recipient','PDF cargo a',idFor('a-bl'),idFor('xl-a')],['BL-b','Manual B',null,null,null,null],['CHILD-ONE',null,null,null,idFor('1-child'),null],['CHILD-TWO',null,null,null,null,null]],'atomic payload sends only eligible originals, ordered with current edits');
    verify(command.bills.every(({bill})=>!('portOfLoading' in bill)&&!('portOfDischarge' in bill)&&!('carrierName' in bill)&&!('vesselName' in bill)),'per-B/L writes omit all route and voyage data');
    equal(command.bills.map(row=>row.packingList?.sender??null),['Excel sender a','Independent B PL',null,null],'Excel and manual details stay independent; split children without details have no PL');
    equal(command.bills[0].packingList.groups[0].items,[{description:'Corrected A cargo',quantity:3,unit:'BOX'}],'usable incomplete Excel is attached with its own corrected data');
    equal(command.bills[1].packingList.groups[0].items[0].quantity,0.5,'manual decimal stays normalized');
    equal(command.bills[1].bill.containers.map(c=>[c.number,c.seal,c.size]),[['MANUAL-B-IDENTITY','MANUAL-B-SEAL','20']],'typing unified manual identity explicitly creates operations, without a PDF or Excel promotion');
    await navigateExisting();releaseSave();await pause(80);await goList();await openManual();
    await wait(()=>button(buttons.recover),'uncertain write survives leaving actual route');
    verify(button(buttons.save).disabled&&field('sender').value==='Excel sender a','uncertain state preserves original draft and disables another save');
    await click(buttons.recover);await wait(()=>reads().length===1,'missing receipt read');
    verify(button(buttons.save).disabled&&location.pathname==='/bl-register','missing receipt cannot unlock');
    state.lookup='foreign';await click(buttons.recover);await wait(()=>reads().length===2,'mismatched receipt read');
    verify(button(buttons.save).disabled&&location.pathname==='/bl-register','wrong receipt cannot unlock');
    state.lookup='exact';await click(buttons.recover);await wait(()=>location.pathname==='/shipments/'+idFor('ok'),'verified receipt opens correct voyage');
    equal(location.search,'?tab=summary','opens summary');equal(reads().map(c=>c.url),Array(3).fill(endpoint+'/'+command.operationId),'recovery reads original operation only');
    equal(post().length,2,'recovery never re-POSTs');
    equal(sessionStorage.getItem('scmu_shipment_receipt_synthetic-manual-user'),null,'verified receipt clears its recovery marker');
    await goList();await openManual();state.behavior='success';await fill('vesselName','Voyage only');await submitTwice();
    await wait(()=>location.pathname==='/shipments/'+idFor('empty'),'direct verified receipt opens blank voyage');
    equal(post().length,3,'direct success posts once');equal(post().at(-1).body.bills,[],'voyage can be saved without B/L');
    await goList();await openManual();await click(buttons.add);await fill('sender','Discard only PL draft');
    await click(buttons.close);await click(buttons.discard);await openManual();verify(!field('billNumber')&&!field('sender'),'discarded draft does not leak into next create');
    await click(buttons.add);await fill('billNumber','WITHOUT-PL');
    dataFile(field('blFile'),'SYNTHETIC-mismatch.pdf',true);
    await wait(()=>manual().querySelector('[data-unified-bl-source]'),'mismatched PDF remains available for inspection');
    verify(field('billNumber').value==='WITHOUT-PL'&&field('description').value===''&&!button(buttons.save).disabled,'a PDF with a different B/L number must not seed cargo or block manual Save');
    await click(detach);
    const releaseSkipped=setGate('SYNTHETIC-skip.pdf');
    dataFile(field('blFile'),'SYNTHETIC-skip.pdf',true);
    await wait(()=>writes().some(c=>c.fileName==='SYNTHETIC-skip.pdf'),'slow PDF request started');
    await click(tr('Lewati pembacaan file','Skip reading file'));
    releaseSkipped();await pause(100);
    verify(!button(buttons.save).disabled&&field('billNumber').value==='WITHOUT-PL'&&!manual().querySelector('[data-unified-bl-source]'),'skip unlocks Save and late PDF response does not affect the draft');
    dataFile(field('packingFile'),'SYNTHETIC-empty.xlsx',false);
    await wait(()=>manual().textContent.includes(tr('Tidak ada rincian yang dapat diisi dari Excel ini.','No usable details were found in this spreadsheet.')),'explanation for empty Excel');
    verify(!button(buttons.save).disabled&&packingCount()==='1 B/L · 0 Packing List'&&!manual().querySelector('[data-unified-packing-source]'),'empty Excel is omitted without blocking Save');
    dataFile(field('blFile'),'SYNTHETIC-multi.pdf',true);
    await wait(()=>!button(buttons.save).disabled && manual().querySelector('[data-unified-bl-source]'),'unsplit multi-B/L stays optional');
    await fill('quantity','-2');await click(buttons.save);
    verify(post().length===3&&dialog().textContent.includes(tr('Jumlah barang harus berupa angka nonnegatif.','Item quantities must be nonnegative numbers.')),'invalid manual quantity still blocks the write');
    await fill('quantity','');
    await click(tr('Tambah barang','Add item'));await fill('description','   ');state.behavior='badReceipt';await submitTwice();await wait(()=>button(buttons.recover),'invalid success enters recovery');
    const manualOnly=post()[3].body.bills[0];
    equal([manualOnly.packingList,manualOnly.blSourceSessionId,manualOnly.packingSourceSessionId],[null,null,null],'unsplit multi-B/L and empty Excel are omitted from manual Save');verify(button(buttons.save).disabled,'malformed success cannot unlock');
    await click(buttons.recover);await wait(()=>location.pathname==='/shipments/'+idFor('bad'),'exact receipt after malformed success');
    equal(post().length,4,'malformed success recovery has zero writes');
    await goList();await click(tr('Ubah','Edit'),document);
    const standalone=await wait(()=>dialog()?.querySelector('[data-journey-editor]'),'standalone edit via real row action');
    verify(!manual()&&standalone.querySelectorAll('input').length===7,'existing edit keeps standalone form, including voyage period');
    const vessel=standalone.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(vessel,'Standalone vessel change');vessel.dispatchEvent(new Event('input',{bubbles:true}));await pause(50);
    await click(buttons.save);await wait(()=>!dialog(),'standalone edit closes');
    equal(writes().filter(c=>c.method==='PUT').map(c=>[c.url,c.body.version,c.body.vesselName]),[['/journeys/editable-voyage',4,'Standalone vessel change']],'existing voyage uses the unchanged PUT');
    await openManual();await fill('vesselName','PDF cargo fixture vessel');await click(buttons.add);
    await fill('sender','Existing manual shipper');
    dataFile(field('blFile'),'SYNTHETIC-cargo.pdf',true);
    await wait(()=>field('description').value==='Cargo detail cargo','PDF prefill creates an editable cargo draft');
    equal(field('sender').value,'Existing manual shipper','PDF does not overwrite populated manual PL field');
    equal([...manual().querySelectorAll('[name="description"]')].map(n=>n.value),['Cargo detail cargo','Explicit cartons'],'two source containers populate separate editable rows');
    await fill('description','Reviewed cargo to save');
    await fill('containerNumber','PDF-CORRECTED-CARGO');await fill('seal','PDF-CORRECTED-SEAL');await fill('containerType','20GP');await fill('size','20');
    verify(manual().querySelectorAll('[name="containerNumber"]').length===2 && !manual().querySelector('[name^="blContainer"]'),'each PDF container has exactly one identity control with its goods');

    await click(buttons.add);dataFile(field('blFile'),'SYNTHETIC-summary.pdf',true);
    await wait(()=>field('billNumber').value==='BL-summary','summary B/L arrives');
    verify(field('description').value===''&&packingCount()==='2 B/L · 1 Packing List','container identity and summary alone do not become item details');
    const operational = (key, index=0) => manual().querySelectorAll(`[data-unified-packing] [name="${key}"]`)[index];
    equal(['containerNumber','seal','containerType','size'].map(key=>operational(key)?.value),['PDF-CONTAINER-summary','PDF-SEAL-summary','40HC',''],'recognized container identity is visible in B/L even without a PL or known size');
    await fill('seal','Retained operational seal');
    await click(tr('Lepas file B/L','Detach B/L file'));await click(buttons.confirm);
    equal(operational('seal')?.value,'Retained operational seal','detaching only the PDF retains editable operational values');
    await click(buttons.add);
    dataFile(field('packingFile'),'SYNTHETIC-keepx.xlsx',false);
    await wait(()=>field('description').value==='Excel cargo keepx','Excel fills editable PL directly');
    verify(!manual().querySelector('[data-unified-packing-source] [data-source-problem]'),'routine-only Excel diagnostics do not create a problem notice');
    await fill('description','Corrected Excel data');
    dataFile(field('blFile'),'SYNTHETIC-keepx.pdf',true);
    await wait(()=>field('billNumber').value==='BL-keepx','PDF fills B/L beside existing Excel');
    equal([field('sender').value,field('description').value,field('containerNumber').value],['Excel sender keepx','Corrected Excel data','EXCEL-CNTR-keepx'],'PDF leaves existing Excel details untouched');
    await click(tr('Lepas file Excel','Detach Excel file'));await click(buttons.confirm);
    equal(field('description').value,'Corrected Excel data','detaching only Excel preserves the editable PL');

    for (const [code,pdfFirst] of [['pda',true],['xla',false]]) {
      await click(buttons.add);
      if (pdfFirst) {
        dataFile(field('blFile'),`SYNTHETIC-${code}.pdf`,true);
        await wait(()=>field('description').value==='PDF-only cargo','PDF seeds provisional cargo before Excel');
        await fill('description','Operator correction to PDF cargo');
        await fill('seal','Operator correction to PDF PL seal');
      }
      dataFile(field('packingFile'),`SYNTHETIC-${code}.xlsx`,false);
      await wait(()=>manual().querySelector('[data-unified-packing-source]'),'independent Excel loaded');
      const excelRow = [...manual().querySelectorAll('[name="description"]')].find(node=>node.value===`Excel cargo ${code}`);
      verify(excelRow,'Excel row remains directly editable');
      const excelGroup = excelRow.closest('.shipment-manual__box');
      equal(excelGroup.querySelector('[name="seal"]').value,'EXCEL-SEAL','conflicting Excel seal stays on Excel row');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(excelRow,'Reviewed Excel cargo');
      excelRow.dispatchEvent(new Event('input',{bubbles:true}));await pause(35);
      if (!pdfFirst) {
        dataFile(field('blFile'),`SYNTHETIC-${code}.pdf`,true);
        await wait(()=>field('billNumber').value===`BL-${code}`,'PDF loaded after Excel');
      }
      const sourceDetails = [...manual().querySelectorAll('[data-unified-packing] summary')].find(node=>node.textContent===tr('Kontainer B/L / manual (terpisah dari Excel)','B/L / manual containers (separate from Excel)'));
      sourceDetails.click();await wait(()=>manual().querySelector('[data-unified-pdf-packing]'),'operational identity correction lives in separate source branch');
      const pdfFields=manual().querySelector('[data-unified-pdf-packing]');
      equal(['containerNumber','seal','containerType','size'].map(key=>pdfFields.querySelector(`[name="${key}"]`)?.value),['SHARED-CNTR',pdfFirst?'Operator correction to PDF PL seal':'PDF-SEAL','40 HC',''],'operational PDF fields preserve explicit corrections and ignore independent Excel');
      if (!pdfFirst) {
        const seal=pdfFields.querySelector('[name="seal"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(seal,'PDF correction beside Excel');
        seal.dispatchEvent(new Event('input',{bubbles:true}));await pause(35);
        equal(field('seal').value,'EXCEL-SEAL','editing PDF identity beside Excel does not overwrite an equal-number Excel row');
      }
      sourceDetails.click();await pause(35);
    }
    await click(buttons.add);
    dataFile(field('packingFile'),'SYNTHETIC-excelonly.xlsx',false);
    await wait(()=>field('description').value==='Excel cargo excelonly','Excel only fills its own PL');

    await click(buttons.add);await fill('billNumber','MANUAL-COLLISION');await fill('containerNumber','MANUAL-ONE');await fill('seal','MANUAL-SEAL');
    await fill('description','Manual collision goods');
    dataFile(field('blFile'),'SYNTHETIC-manualcollision.pdf',true);
    await wait(()=>manual().querySelector('[data-bl-import-notice]'),'manual versus PDF collision guidance');
    equal([...manual().querySelectorAll('[name="containerNumber"]')].map(n=>n.value),['MANUAL-ONE'],'manual versus PDF same number remains one editable operational row');
    equal(field('description').value,'Manual collision goods','manual collision goods are never matched to independent PDF goods');
    await click(buttons.add);await fill('billNumber','MANUAL-EXCEL');await fill('sender','Manual independent sender');
    await fill('containerNumber','MANUAL-INDEPENDENT');await fill('recipient','Manual independent recipient');await fill('description','Manual independent cargo');await fill('quantity','7');await fill('unit','BOX');
    dataFile(field('packingFile'),'SYNTHETIC-manualexcel.xlsx',false);
    await wait(()=>manual().querySelector('[data-unified-packing-source]'),'manual cargo plus independent Excel');
    const manualDetails=[...manual().querySelectorAll('[data-unified-packing] summary')].find(node=>node.textContent===tr('Kontainer B/L / manual (terpisah dari Excel)','B/L / manual containers (separate from Excel)'));
    manualDetails.click();await wait(()=>manual().querySelector('[data-unified-pdf-packing]'),'manual fallback editor beside Excel');
    const manualSeal=manual().querySelector('[data-unified-pdf-packing] [name="seal"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(manualSeal,'MANUAL-BESIDE-EXCEL');manualSeal.dispatchEvent(new Event('input',{bubbles:true}));await pause(35);
    state.behavior='success';await submitTwice();await wait(()=>!dialog()&&location.pathname.startsWith('/shipments/'),'PDF cargo shipment saves once');
    equal(post().length,5,'explicit Save sends one operation for all PDF B/Ls');
    const pdfBills = post().at(-1).body.bills;
    equal(pdfBills.slice(0,3).map(row=>[row.blSourceSessionId??null,row.packingList?.groups[0].items[0]??null]),[[idFor('cargo-bl'),{description:'Reviewed cargo to save',quantity:null,unit:null}],[null,null],[idFor('keepx-bl'),{description:'Corrected Excel data',quantity:3,unit:'BOX'}]],'one Save pairs each attached original with its own corrected fields');
    equal(pdfBills[0].packingList.groups[1].items,[{description:'Explicit cartons',quantity:12,unit:'BOX'}],'only the explicit item quantity and unit reach the second container');
    equal(pdfBills[2].packingSourceSessionId??null,null,'detached Excel must not be claimed');
    equal(pdfBills[2].blPackingDraft?.groups[0].items[0].description,'Cargo detail keepx','detaching Excel does not remove separate PDF cargo from Save');
    const identities = row => (row.bill.containers || []).map(({number,seal,containerType,size})=>[number,seal,containerType,size]);
    equal(identities(pdfBills[0]),[['PDF-CORRECTED-CARGO','PDF-CORRECTED-SEAL','20GP','20'],['PDF-SECOND-CONTAINER',null,null,'21']],'one unified PDF edit updates number, seal, type and size while preserving the second source row');
    equal(pdfBills[0].packingList.groups[0].containerNumber,'PDF-CORRECTED-CARGO','the same edit also updates the PDF-derived PL identity');
    equal(identities(pdfBills[1]),[['PDF-CONTAINER-summary','Retained operational seal','40HC',null]],'operational container correction survives Save without the PDF or a PL');
    const paired = pdfBills.slice(3,5);
    for (const [index,row] of paired.entries()) {
      equal(identities(row),[['SHARED-CNTR',index===0?'Operator correction to PDF PL seal':'PDF correction beside Excel','40 HC',null]],'one PDF identity edit updates operational payload without Excel matching '+index);
      equal(row.packingList.groups,[{recipient:'Excel recipient '+['pda','xla'][index],containerNumber:'SHARED-CNTR',seal:'EXCEL-SEAL',containerType:'20GP',items:[{description:'Reviewed Excel cargo',quantity:3,unit:'BOX'}]}],'Excel payload excludes PDF rows and their corrections '+index);
      const fallback = row.blPackingDraft.groups[0];
      equal([fallback.containerNumber,fallback.seal,fallback.items[0]],['SHARED-CNTR',index===0?'Operator correction to PDF PL seal':'PDF correction beside Excel',{description:index===0?'Operator correction to PDF cargo':'PDF-only cargo',quantity:null,unit:null}],'distinct PDF draft and its corrections survive Save '+index);
    }
    verify(!identities(pdfBills[5]).length && pdfBills[5].packingList.groups[0].containerNumber==='EXCEL-CNTR-excelonly','Excel-only identity is never promoted to operational B/L');
    equal(identities(pdfBills[6]),[['MANUAL-ONE','MANUAL-SEAL',null,null]],'manual PDF collision saves exactly one operator identity');
    equal(pdfBills[6].packingList.groups[0].items[0].description,'Manual collision goods','manual PDF collision never merges independent cargo');
    equal(pdfBills[6].blSourceSessionId,idFor('manualcollision-bl'),'original PDF attached independently of retained operations');
    const manualSaved=pdfBills[7];
    equal(identities(manualSaved),[['MANUAL-INDEPENDENT','MANUAL-BESIDE-EXCEL',null,null]],'manual operational edit beside Excel reaches Save');
    equal(manualSaved.blPackingDraft,{sender:'Manual independent sender',groups:[{recipient:'Manual independent recipient',containerNumber:'MANUAL-INDEPENDENT',seal:'MANUAL-BESIDE-EXCEL',containerType:null,items:[{description:'Manual independent cargo',quantity:7,unit:'BOX'}]}]},'manual cargo description, quantity and recipient retained as detached draft');
    equal(manualSaved.packingList.groups.find(g=>g.containerNumber==='EXCEL-CNTR-manualexcel').items[0],{description:'Excel cargo manualexcel',quantity:3,unit:'BOX'},'Excel goods retain independent values');
    verify(!JSON.stringify(manualSaved).includes('_containerKey')&&!JSON.stringify(manualSaved).includes('_sourceIdentity'),'manual payload strips editor binding metadata');
    await goList();
    await openManual();await fill('vesselName','KANTOR C preview vessel');await click(buttons.add);await fill('sender','Preview shipper');await fill('description','Preview cargo');
    await mobilePanel(buttons.preview);await readPaper(['KANTOR C preview vessel','Preview cargo'],[],false);
    equal(post().length,5,'final preview read-only');
    await mobilePanel(buttons.data);
    await fill('description','');
    dataFile(field('packingFile'),'SYNTHETIC-large.xlsx',false);
    await wait(()=>field('description').value==='貨'.repeat(3000),'large Excel fills existing blank description');
    state.behavior='success';await click(buttons.save);
    const limitMessage=tr('Data pengiriman melebihi batas 1 MiB. Kurangi teks atau jumlah barang di Packing List, lalu coba simpan lagi.','Shipment data exceeds 1 MiB. Shorten text or remove Packing List items, then save again.');
    verify([...dialog().querySelectorAll('[role=alert]')].some(p=>p.textContent===limitMessage),'Local UTF-8 JSON guard gives corrective size feedback');
    verify(post().length===5&&!button(buttons.recover)&&sessionStorage.getItem('scmu_shipment_receipt_synthetic-manual-user')===null,'Oversize never POSTs or creates an operation fence');
    verify(field('description').value==='貨'.repeat(3000)&&!field('description').matches(':disabled'),'Oversized Packing List text is preserved and editable');
    for(let i=0;i<5;i++)await click(tr('Hapus barang','Remove item'));
    state.behavior='oversize';await click(buttons.save);
    verify(post().length===6&&!button(buttons.recover)&&!button(buttons.save).disabled,'Marked 413 allows a deliberate retry after editing');
    verify(sessionStorage.getItem('scmu_shipment_receipt_synthetic-manual-user')===null&&field('description').value==='貨'.repeat(3000),'Marked 413 clears fence but keeps the edited draft');
    state.behavior='unmarkedOversize';await click(buttons.save);
    verify(post().length===7&&button(buttons.save).disabled&&button(buttons.recover),'Unmarked 413 remains ambiguous; no repeated POST');
    await click(buttons.recover);
    verify(button(buttons.save).disabled,'a bare missing receipt never unlocks a fresh submission');
    const replay = tr('Kirim ulang permintaan yang sama','Resend the same request');
    state.behavior='oversize';
    await click(replay);
    verify(button(buttons.save).disabled&&post().length===8,'a marked replay rejection cannot clear the original uncertainty');
    verify(state.exactCommands[7]===state.exactCommands[6],'explicit replay reuses the exact command and ID');
    await click(buttons.recover);
    state.behavior='success';
    await click(replay);
    await wait(()=>!dialog(),'verified exact replay closes the editor');
    verify(state.exactCommands[8]===state.exactCommands[6],'successful replay uses the same exact command');
    await goList();await openManual();await click(buttons.add);
    const cleanupBefore=state.calls.filter(c=>c.url===endpoint+'/staging/discard').length;
    const releaseDiscard=setGate('SYNTHETIC-discard.pdf');
    dataFile(field('blFile'),'SYNTHETIC-discard.pdf',true);
    await wait(()=>writes().some(c=>c.fileName==='SYNTHETIC-discard.pdf'),'discard upload is in flight');
    await click(buttons.close);await click(tr('Buang perubahan','Discard changes'));releaseDiscard();
    await wait(()=>state.calls.filter(c=>c.url===endpoint+'/staging/discard').length>cleanupBefore,'late discarded upload is retired');
    equal(state.calls.filter(c=>c.url===endpoint+'/staging/discard').at(-1).body.sessionIds,[idFor('discard-bl')],'cleanup names only the returned source from the discarded form');
    await openManual();verify(!field('billNumber'),'discard leaves a fresh form and no upload queue');
    verify(!state.forbidden.length&&writes().every(c=>[endpoint,endpoint+'/staging/discard',endpoint+'/packing-source','/journeys/editable-voyage','/journeys/manual-entry/pdf-source','/bl-imports/batch/'+idFor('split-bl')+'/split'].includes(c.url)),'zero publication, grouping, or other write endpoints');
    return {ok:true,checks,calls:state.calls};
  } catch (error) { return { ok: false, checks, calls: state.calls.map(({body,...call})=>call), error: error.stack }; }
}

const entry = `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from '/src/App.jsx';
import { originalPdf } from '/src/api/client';
import '/src/index.css'; import '/src/styles/workspace.css';
const language = new URLSearchParams(location.search).get('language');
globalThis.manualTrace = ${process.argv.includes('--trace')};
localStorage.clear(); sessionStorage.clear();
localStorage.setItem('scmu_language', language);
localStorage.setItem('scmu_user', JSON.stringify({id:'synthetic-manual-user',role:'ADMIN'}));
sessionStorage.setItem('scmu_document_batch_synthetic-manual-user_new_shipments',JSON.stringify({version:2,drafts:[{id:'legacy-job',rows:[{id:'retained-legacy-draft',originalName:'SYNTHETIC-legacy.pdf',fields:{billNumber:'Retained correction'}}]}]}));
history.replaceState(null, '', '/bl-register/new');
createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
(${exercise.toString()})(language).then(result => {
 const json = JSON.stringify(result);
 document.documentElement.dataset.scmuCheck = btoa(Array.from(new TextEncoder().encode(json), byte => String.fromCharCode(byte)).join(''));
});`;
const entryId = path.join(root, '__manual-shipment-browser.jsx').replaceAll('\\', '/');
const apiId = '\0synthetic-manual-shipment-api', outsideId = '\0outside-manual-fixture';
const blocked = [];
const server = await createServer({ root, configFile: false, envFile: false, cacheDir: path.join(output, 'vite-cache'),
  plugins: [{ name: 'safe-manual-shipment-fixture', enforce: 'pre',
    resolveId(value, importer) {
      if (value === '/__manual-shipment-browser.jsx') return entryId;
      if (importer && /(?:^|\/)api\/client(?:\.js)?$/.test(value.replaceAll('\\', '/'))) return apiId;
      if (importer?.replaceAll('\\', '/').endsWith('/src/App.jsx') && value.startsWith('./pages/') && !['./pages/Shipments/Journeys','./pages/Shipments/JourneyDetail'].includes(value)) return outsideId;
    },
    load(id) {
      if (id === apiId) return `const originalPdf=${originalPdf.toString()};export {originalPdf};export default (${syntheticApi.toString()})();`;
      if (id === outsideId) return 'export default function OutsideManualFixture(){return null;}';
      if (id.replaceAll('\\', '/') === entryId) return entry;
    },
    configureServer(app) { app.middlewares.use(async (req, res, next) => {
      if (process.argv.includes('--trace') && req.url.startsWith('/__manual_trace?')) { console.log(new URL(req.url,'http://127.0.0.1').searchParams.get('label')); res.statusCode=204;res.end();return; }
      if (/^\/(?:api|uploads)(?:[/?]|$)/.test(req.url) || /\/src\/api\/client\.[jt]s/.test(req.url)) { blocked.push(req.url); res.statusCode = 403; res.end('Live routes blocked'); return; }
      if (!req.url.startsWith('/__manual-shipment-browser.html')) return next();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-src 'self' blob:; font-src 'self' data:; object-src 'none'; form-action 'none'; base-uri 'none'");
      res.end(await app.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__manual-shipment-browser.jsx"></script></body></html>'));
    }); },
  }, react()],
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react-dom', 'react-router-dom', 'react/jsx-runtime'] },
  appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, proxy: {} },
});
const http = createHttpServer(server.middlewares);
const results = [];
try {
  await new Promise((resolve, reject) => { http.once('error', reject); http.listen(0, '127.0.0.1', resolve); });
  for (const width of [1440, 390]) for (const language of ['id', 'en']) {
    const screenshot = path.join(output, `${language}-${width}.png`);
    const result = await checkPage({ chrome, output, width, height: 1000, url: `http://127.0.0.1:${http.address().port}/__manual-shipment-browser.html?language=${language}`, screenshot });
    results.push({ width, language, ...result });
    await writeFile(path.join(output, 'results.json'), JSON.stringify({ before, blocked, results }, null, 2));
    assert(result.ok, `${language} ${width}: ${result.error}`);
    console.log(`PASS ${language} ${width}: ${result.checks.length} assertions`);
  }
  const after = await fingerprint();
  assert.deepEqual(after, before, 'Source changed during verification; rerun on the stable revision');
  assert.deepEqual(blocked, [], 'Chrome did not attempt a live API/upload path');
  assert.equal(results.length, 4);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ before, after, blocked, results }, null, 2));
  console.log('Synthetic manual shipment results: ' + path.join(output, 'results.json'));
} finally {
  await Promise.all([server.close(), new Promise(resolve => http.close(resolve))]);
}