// Isolated mounted SavedShipmentEditor contract. No live app, credentials, or DB.
// node scripts/test-saved-shipment-browser.mjs (installed Chrome; scratch artifacts)
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {access,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createServer as createHttpServer} from 'node:http';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkPage} from './browser-check.mjs';

const root=fileURLToPath(new URL('../frontend/',import.meta.url));
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const scratch=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'AppData','Local'),'hermes','cache','scratch');
process.env.TMPDIR=process.env.TMP=process.env.TEMP=scratch;
const output=path.join(scratch,'saved-shipment-browser-'+Date.now());
await mkdir(output,{recursive:true});
const chrome=process.env.SCMU_TEST_BROWSER||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'/snap/bin/chromium');
await access(chrome);
process.chdir(root);
const tracked=['pages/Shipments/SavedShipmentEditor.jsx','pages/Shipments/savedShipmentModel.mjs','pages/BL/ManualShipmentEntry.jsx','pages/BL/manualShipmentModel.mjs','pages/BL/manualShipmentText.mjs','pages/BL/ShipmentBatchWorkspace.jsx','pages/BL/shipmentBatchWorkspace.css','pages/BL/packingListEditorModel.mjs','pages/BL/packingPhotoPrint.mjs','i18n/bl.mjs','i18n/LanguageContext.jsx','i18n/translations.mjs','components/jpt/Workspace.jsx','components/jpt/DocumentPreview.jsx'];
const fingerprint=async()=>Object.fromEntries(await Promise.all(tracked.map(async file=>[file,await readFile(path.join(root,'src',file)).then(bytes=>createHash('sha256').update(bytes).digest('hex'),error=>{if(error.code!=='ENOENT')throw error;return 'absent';})])));
const before=await fingerprint();

// Real but entirely synthetic source bytes; the extraction boundary stays mocked.
function syntheticPdf(){
  const stream='BT /F1 16 Tf 35 525 Td (SYNTHETIC SAVED SHIPMENT ORIGINAL) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 594] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let pdf='%PDF-1.4\n';const offsets=[];
  objects.forEach((object,index)=>{offsets.push(pdf.length);pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const xref=pdf.length;
  return Buffer.from(pdf+'xref\n0 6\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n'+xref+'\n%%EOF');
}
const backendRequire=createRequire(new URL('../backend/package.json',import.meta.url));
const ExcelJS=backendRequire('exceljs');
const workbook=new ExcelJS.Workbook();
workbook.addWorksheet('Synthetic packing').addRows([['Sender','Recipient','Container','Seal','Description','Quantity','Unit'],['EXCEL source sender','EXCEL source recipient','EXCEL-SOURCE-CNTR','EXCEL-SOURCE-SEAL','EXCEL source cargo',12,'BOX']]);
const sourceBytes={PDF:syntheticPdf(),EXCEL:Buffer.from(await workbook.xlsx.writeBuffer())};
const sourceFixtures=Object.fromEntries(Object.entries(sourceBytes).map(([mode,bytes])=>[mode,{base64:bytes.toString('base64'),hash:createHash('sha256').update(bytes).digest('hex'),name:'SYNTHETIC-saved-source.'+(mode==='PDF'?'pdf':'xlsx'),mime:mode==='PDF'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}]));

function syntheticApi(sourceFixtures){
  const clone=value=>structuredClone(value);
  const ids={journey:'synthetic-saved-journey',a:'synthetic-bill-a',b:'synthetic-bill-b'};
  const revision='328ca301-44ac-4e15-8828-55f5a531e279';
  const packing={sender:'PL sender A',groups:[{recipient:'PL recipient A',containerNumber:'PL-ONLY-A',seal:'PL-SEAL-A',containerType:'20GP',items:[{description:'Partner cargo A',quantity:7,unit:'BOX'}]}]};
  const seed={journey:{id:ids.journey,version:11,vesselName:'Fixture vessel',voyageNumber:'37/26',period:'2026-10',origin:'Fixture origin',destination:'Fixture destination',departureDate:'2026-10-14',arrivalDate:'2026-10-16'},scope:{billId:null},deadlines:{etaDate:'2026-10-16',storageUntil:'2026-10-18',demurrageFrom:'2026-10-19',emptyReturnDue:'2026-10-24'},legacyDeadlines:[],bills:['a','b'].map((key,index)=>({id:ids[key],jobId:'synthetic-job-'+key,journeyId:ids.journey,version:4+index,billNumber:'BL-'+key.toUpperCase(),shipperName:'Operational sender '+key.toUpperCase(),consigneeName:'Operational recipient '+key.toUpperCase(),containers:[{id:'operational-container-'+key,number:'OPS-'+key.toUpperCase(),seal:'OPS-SEAL-'+key.toUpperCase(),size:'40',containerType:'40HC',goodsDescription:'Operational cargo '+key.toUpperCase(),status:'PENDING',notes:'Preserve hidden note '+key}],files:[],registerData:index===0?{packingEditor:{...clone(packing),revision,source:{mode:'MANUAL'}}}:{}}))};
  for(const bill of seed.bills)Object.assign(bill,{vesselName:seed.journey.vesselName,voyageNumber:seed.journey.voyageNumber,portOfDischarge:seed.journey.destination});
  const state=globalThis.savedFixture={ids,seed,sourceFixtures,sources:new Map(),originals:new Map(),calls:[],forbidden:[],saved:0,closed:0,behavior:'success',readFailure:false,db:clone(seed)};
  state.reset=()=>{state.db=clone(seed);state.behavior='success';state.readFailure=false;state.saved=0;state.closed=0;state.sources.clear();state.originals.clear();};
  const error=(status,message)=>Object.assign(Error(message),{response:{status,data:{message}}});
  const deny=(method,url)=>{state.forbidden.push({method,url});throw Error('Unexpected fixture request '+method+' '+url);};
  const endpoint='/journeys/'+ids.journey+'/template-editor';
  const envelope=billId=>{
    const result={...clone(state.db),scope:{billId:billId??null},bills:clone(state.db.bills.filter(row=>!billId||row.id===billId))};
    if(state.behavior==='wrongSourceHash')for(const row of result.bills)if(row.registerData.packingEditor?.source.fileId)row.registerData.packingEditor.source.hash='0'.repeat(64);
    return result;
  };
  return {
    async get(url,options){
      state.calls.push({method:'GET',url,params:clone(options?.params??null)});
      const original=url.match(/^\/bl-register\/([^/]+)\/files\/([^/]+)$/);
      if(original){const stored=state.originals.get(original[2]);if(!stored||stored.billId!==original[1]||options?.responseType!=='blob'||!options.signal)return deny('GET',url);return {data:stored.file};}
      if(url!==endpoint)return deny('GET',url);
      if(state.readFailure)throw error(503,'Synthetic read unavailable');
      return {data:envelope(options?.params?.billId)};
    },
    async put(url,body){
      state.calls.push({method:'PUT',url,body:clone(body)});
      if(url!==endpoint)return deny('PUT',url);
      if(state.behavior==='uncommitted')throw error(502,'Synthetic unknown result');
      if(body.version!==state.db.journey.version)throw Error('Incorrect journey version');
      if(body.billId&&(body.journey||body.deadlines||body.newBills||body.bills.length!==1||body.bills[0].id!==body.billId))throw Error('Scoped command leaked siblings/journey');
      const expected=state.db.bills.filter(row=>!body.billId||row.id===body.billId);
      if(JSON.stringify(body.bills.map(row=>row.id))!==JSON.stringify(expected.map(row=>row.id)))throw Error('Incorrect existing bill IDs');
      for(const entry of body.bills){
        const row=state.db.bills.find(item=>item.id===entry.id);
        if(row.version!==entry.version)throw Error('Incorrect bill version');
        if(entry.bill){const {revisionNote,...fields}=clone(entry.bill);Object.assign(row,fields);if(revisionNote)(row.history??=[]).push({action:'SEA_BILL_UPDATED',version:row.version+1,note:revisionNote});}
        if(body.journey)Object.assign(row,{vesselName:body.journey.vesselName,voyageNumber:body.journey.voyageNumber,portOfDischarge:body.journey.destination});
        if(entry.blPackingDraft)row.registerData.detachedBlPackingDraft=clone(entry.blPackingDraft);
        if(entry.packing){
          if(entry.packing.baseRevision!==(row.registerData.packingEditor?.revision??null))throw Error('Incorrect packing base revision');
          let source=clone(entry.packing.source);
          if(source.sessionId){
            const staged=state.sources.get(source.sessionId);
            if(!staged||staged.billId!==row.id||staged.version!==entry.version||staged.mode!==source.mode)throw Error('Source claim owner/version/mode mismatch');
            const fileId='synthetic-immutable-'+source.sessionId,filename=fileId+(source.mode==='PDF'?'.pdf':'.xlsx');
            source={mode:source.mode,fileId,name:staged.file.name,hash:staged.hash};
            row.files.push({id:fileId,billId:row.id,source:'ATTACHMENT',filename,originalName:staged.file.name,mimeType:staged.file.type,category:source.mode==='PDF'?'DRAFT':'PACKING_LIST'});
            state.originals.set(fileId,{billId:row.id,file:staged.file,hash:staged.hash});
            row.registerData.packingEditorFilename=filename;
          }
          row.registerData.packingEditor={...clone(entry.packing.draft),revision:crypto.randomUUID(),source};
          row.registerData.templatePackingWorkingSet=entry.packing.workingSet;
          if(source.fileId)(row.history??=[]).push({action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:clone(row.registerData.packingEditor),packingEditorFilename:row.registerData.packingEditorFilename}});
        }
        if(entry.bill||entry.packing||entry.blPackingDraft)row.version++;
      }
      if(body.journey)Object.assign(state.db.journey,clone(body.journey));
      if(body.deadlines)Object.assign(state.db.deadlines,clone(body.deadlines));
      state.db.deadlines.etaDate=state.db.journey.arrivalDate;
      const entryKeys=(body.newBills??[]).map(entry=>entry.clientKey);
      if(entryKeys.some(key=>typeof key!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key))||new Set(entryKeys).size!==entryKeys.length||state.db.bills.some(row=>entryKeys.includes(row.registerData?.templateEntryKey)))throw Error('New row clientKey must be an unused unique UUID');
      for(const entry of body.newBills??[]){
        const {register,...bill}=clone(entry.bill);
        const row={id:crypto.randomUUID(),jobId:crypto.randomUUID(),shipmentId:crypto.randomUUID(),documentId:crypto.randomUUID(),journeyId:ids.journey,version:2+Number(Boolean(entry.packingList))+Number(Boolean(entry.blSourceSessionId)),...bill,containers:bill.containers??[],files:[],registerData:{register,templateEntryKey:entry.clientKey,templatePackingWorkingSet:entry.packingSourceSessionId?'INDEPENDENT':'BILL'}};
        const claim=(sessionId,mode)=>{
          const staged=state.sources.get(sessionId);
          if(!staged||staged.billId!==null||staged.mode!==mode)throw Error('New row source mode/ownership mismatch');
          const fileId='synthetic-immutable-'+sessionId,filename=fileId+(mode==='PDF'?'.pdf':'.xlsx');
          row.files.push({id:fileId,billId:row.id,source:'ATTACHMENT',filename,originalName:staged.file.name,mimeType:staged.file.type,category:mode==='PDF'?'DRAFT':'PACKING_LIST',scope:{type:'BL',billIds:[row.id]}});
          state.originals.set(fileId,{billId:row.id,file:staged.file,hash:staged.hash});
          return {mode,fileId,name:staged.file.name,hash:staged.hash};
        };
        const blSource=entry.blSourceSessionId?claim(entry.blSourceSessionId,'PDF'):null;
        const packingSource=entry.packingSourceSessionId?claim(entry.packingSourceSessionId,'EXCEL'):null;
        if(blSource)row.registerData.blSourceData={sessionId:entry.blSourceSessionId,fileId:blSource.fileId,originalName:blSource.name,hash:blSource.hash,packingDraft:clone(entry.blPackingDraft??entry.packingList)};
        if(entry.blPackingDraft)row.registerData.detachedBlPackingDraft=clone(entry.blPackingDraft);
        if(entry.packingList){
          const source=packingSource??{mode:'MANUAL'};
          row.registerData.templatePackingWorkingSet=packingSource?'INDEPENDENT':'BILL';
          row.registerData.packingEditor={...clone(entry.packingList),revision:crypto.randomUUID(),source};
          if(source.fileId){
            row.registerData.packingEditorFilename=row.files.find(file=>file.id===source.fileId).filename;
            row.history=[{action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:clone(row.registerData.packingEditor),packingEditorFilename:row.registerData.packingEditorFilename}}];
          }
        }
        state.db.bills.push(row);
      }
      state.db.journey.version++;
      if(state.behavior==='lostAck')throw error(502,'Synthetic acknowledgement lost after commit');
      const receipt=envelope(body.billId);
      if(state.behavior==='wrongReceipt')receipt.bills[0].billNumber='UNRELATED-WRITE';
      return {data:receipt};
    },
    async post(url,body){
      const newMode=url==='/journeys/manual-entry/pdf-source'?'PDF':url==='/journeys/manual-entry/packing-source'?'EXCEL':null;
      if(newMode){
        const fixture=sourceFixtures[newMode],file=body instanceof FormData&&body.get('file');
        if(!(file instanceof File)||file.name!==fixture.name||file.type!==fixture.mime||[...body.keys()].join()!=='file')return deny('POST',url);
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
        if(hash!==fixture.hash)throw Error('New row synthetic original bytes differ');
        const sessionId=crypto.randomUUID();state.sources.set(sessionId,{billId:null,mode:newMode,file,hash});
        const draft={sender:'EXCEL source sender',groups:[{recipient:'EXCEL source recipient',containerNumber:'EXCEL-SOURCE-CNTR',seal:'EXCEL-SOURCE-SEAL',containerType:'20GP',items:[{description:'EXCEL source cargo',quantity:12,unit:'BOX'}]}]};
        state.calls.push({method:'POST',url,mode:newMode,name:file.name,hash,sessionId});
        if(state.deferSource)await new Promise(resolve=>{state.releaseSource=resolve;});
        return {data:newMode==='PDF'?{id:sessionId,saved:false,originalName:file.name,mimeType:file.type,documentType:'BILL_OF_LADING',fields:{billNumber:'BL-SOURCE-NEW',shipperName:'PDF source sender',consigneeName:'PDF source recipient',containers:[{number:'PDF-SOURCE-CNTR',seal:'PDF-SOURCE-SEAL',size:'40',containerType:'40HC',goodsDescription:'PDF source cargo',quantity:5,unit:'BAG'}]},warnings:[]}:{sessionId,name:file.name,sourceHash:hash,draft,issues:[]}};
      }
      const match=url.match(/^\/bl-register\/([^/]+)\/packing-editor\/source$/);
      if(!match||!(body instanceof FormData))return deny('POST',url);
      const file=body.get('file'),mode=body.get('mode'),version=Number(body.get('version')),fixture=sourceFixtures[mode];
      const row=state.db.bills.find(item=>item.id===match[1]);
      if(!fixture||!row||row.version!==version||!(file instanceof File)||file.name!==fixture.name||file.type!==fixture.mime||[...body.keys()].sort().join()!=='file,mode,version')return deny('POST',url);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
      if(hash!==fixture.hash)throw Error('Synthetic original bytes differ');
      const sessionId=crypto.randomUUID();
      state.sources.set(sessionId,{billId:row.id,version,mode,file,hash});
      const draft={sender:mode+' source sender',groups:[{recipient:mode+' source recipient',containerNumber:mode+'-SOURCE-CNTR',seal:mode+'-SOURCE-SEAL',containerType:'20GP',items:[{description:mode+' source cargo',quantity:12,unit:'BOX'}]}]};
      state.calls.push({method:'POST',url,mode,version,name:file.name,hash,sessionId});
      return {data:{id:row.id,version,source:{mode,sessionId,name:file.name},draft,issues:[]}};
    },delete:(url)=>deny('DELETE',url),patch:(url)=>deny('PATCH',url),
  };
}

async function exercise(language){
  const state=globalThis.savedFixture,{a,b}=state.ids;
  const tr=(id,en)=>language==='en'?en:id;
  const checks=[];
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const visible=node=>Boolean(node?.getBoundingClientRect().width&&node?.getBoundingClientRect().height);
  const verify=(condition,label)=>{if(!condition)throw Error(label);checks.push(label);};
  const equal=(actual,expected,label)=>verify(JSON.stringify(actual)===JSON.stringify(expected),label+'; actual '+JSON.stringify(actual));
  const wait=async(predicate,label)=>{for(let n=0;n<180;n++){const result=predicate();if(result)return result;await pause(25);}throw Error('Timeout: '+label+'; buttons: '+[...document.querySelectorAll('button')].filter(visible).map(node=>node.textContent.trim()).join(' | '));};
  const dialogs=()=>[...document.querySelectorAll('[role="dialog"]')];
  const dialog=()=>dialogs()[0];
  const form=()=>dialog()?.querySelector('[data-saved-shipment-template]');
  const field=(name,scope=form())=>scope?.querySelector('[name="'+name+'"]');
  const button=(label,scope=dialogs().at(-1)||document)=>[...scope.querySelectorAll('button')].find(node=>visible(node)&&(node.textContent.trim()===label||node.getAttribute('aria-label')===label));
  const click=async(label,scope)=>{const node=await wait(()=>{const node=button(label,scope);return node&&!node.disabled&&node;},label);node.click();await pause(50);};
  const fill=async(name,value,scope)=>{const node=await wait(()=>{const node=field(name,scope);return visible(node)&&!node.matches(':disabled')&&!node.readOnly&&node;},'editable '+name);const proto=node instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:node instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(node,value);node.dispatchEvent(new Event(node instanceof HTMLSelectElement?'change':'input',{bubbles:true}));await pause(30);};
  const saveLabel=tr('Simpan perubahan','Save changes');
  const save=()=>button(saveLabel,dialog());
  const puts=()=>state.calls.filter(call=>call.method==='PUT');
  const additionGraph=(added,key,label)=>{
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    equal(added.registerData.templateEntryKey,key,label+' exact durable clientKey correlation');
    for(const field of ['id','jobId','shipmentId','documentId']){
      verify(uuid.test(added[field]),label+' valid UUID '+field);
      const values=state.db.bills.flatMap(row=>row[field]==null?[]:[row[field]]);
      verify(new Set(values).size===values.length,label+' unique projected '+field);
    }
  };
  const choose=async id=>{const node=await wait(()=>form()?.querySelector('[data-template-bill="'+id+'"]'),'B/L selection '+id);verify(!node.matches(':disabled'),'bill selection enabled');node.click();await pause(50);};
  const mount=async(props={})=>{const old=globalThis.fixtureMountNumber;globalThis.mountSavedFixture(props);await wait(()=>globalThis.fixtureMountNumber!==old&&form()&&field('billNumber'),'fresh editor mounted');};
  const close=()=>click(tr('Tutup','Close'),dialog());
  const mobilePanel=async preview=>{if(innerWidth<768)await click(preview?tr('Pratinjau','Preview'):tr('Sumber & Data','Source & Data'),dialog());};
  const geometry=()=>{const d=dialog(),r=d.getBoundingClientRect();verify(r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,'dialog contained in viewport');verify(d.scrollWidth<=d.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'no horizontal dialog/page overflow');};
  const paper=async(must,never=[])=>{await mobilePanel(true);const frame=await wait(()=>{const node=dialog()?.querySelector('[data-packing-editor-paper]');return visible(node)&&node;},'visible painted paper iframe');const doc=new DOMParser().parseFromString(frame.srcdoc,'text/html');equal(doc.title,'PACKING LIST KANTOR C','real KANTOR C renderer');for(const word of must)verify(doc.body.textContent.includes(word),'paper includes '+word);for(const word of never)verify(!doc.body.textContent.includes(word),'paper excludes '+word);verify(frame.getBoundingClientRect().width>=250&&frame.getBoundingClientRect().height>=300,'paper iframe readable dimensions');verify(doc.querySelector('.editor-paper-cargo')&&doc.querySelector('meta[http-equiv="Content-Security-Policy"]'),'paper has cargo and isolated CSP');geometry();await mobilePanel(false);};
  const scrollFooter=async()=>{const last=[...form().querySelectorAll('input')].filter(visible).at(-1);last.scrollIntoView({block:'end'});await pause(80);const footer=save().closest('footer')||save().parentElement;verify(last.getBoundingClientRect().bottom<=footer.getBoundingClientRect().top+1,'last input scrolls above footer');const r=save().getBoundingClientRect();verify(r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth,'primary Save visible and contained');verify([...footer.querySelectorAll('button')].filter(visible).at(-1)===save(),'Save is final footer action');geometry();};
  const upload=async mode=>{
    const fixture=state.sourceFixtures[mode],input=form().querySelector('input[type="file"][accept="'+(mode==='PDF'?'.pdf':'.xlsx')+'"]');
    verify(input&&!input.matches(':disabled'),'existing '+mode+' source input available');
    const bytes=Uint8Array.from(atob(fixture.base64),char=>char.charCodeAt(0));
    const transfer=new DataTransfer();transfer.items.add(new File([bytes],fixture.name,{type:fixture.mime}));
    const start=state.calls.length;input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(()=>state.calls.slice(start).some(call=>call.method==='POST')&&field('containerNumber')?.value===mode+'-SOURCE-CNTR'&&!save().disabled,mode+' extraction applied');
    const post=state.calls.slice(start).find(call=>call.method==='POST');
    equal(post.url,'/bl-register/'+a+'/packing-editor/source',mode+' upload is selected-owner scoped');
    equal({mode:post.mode,version:post.version,name:post.name,hash:post.hash},{mode,version:4,name:fixture.name,hash:fixture.hash},mode+' multipart source identity and exact SHA-256');
    verify(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(post.sessionId),mode+' valid extraction session UUID');
    verify(!state.calls.slice(start).some(call=>call.method==='PUT'),mode+' staging does not save shipment');
    return post;
  };
  const original=async(mode,wantedHash)=>{
    const fixture=state.sourceFixtures[mode];
    const row=[...form().querySelectorAll('.shipment-manual__sources > div')].find(node=>node.textContent.includes(fixture.name));
    await click(tr('Lihat file','View file'),row||dialog());
    const link=await wait(()=>dialogs().at(-1)?.querySelector('[data-document-preview] a[download]'),mode+' immutable original download');
    equal(link.download,fixture.name,mode+' immutable original filename');
    const blob=await(await fetch(link.href)).blob();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),byte=>byte.toString(16).padStart(2,'0')).join('');
    equal(hash,wantedHash,mode+' private original readback matches uploaded sourceHash');
    await click(tr('Tutup','Close'),dialogs().at(-1));await wait(()=>dialogs().length===1,'back to source editor');
  };
  try{
    await mount();
    equal(field('billNumber').value,'BL-A','real API fixture hydrates selected A');
    equal(field('containerNumber').value,'PL-ONLY-A','PL identity independent from operational container');
    await paper(['PL-ONLY-A','PL sender A','Partner cargo A'],['OPS-A','Operational cargo A']);
    const schedule={vesselName:'Corrected vessel',voyageNumber:'38/26',period:'2026-11',origin:'Corrected origin',destination:'Corrected destination',departureDate:'2026-11-01',arrivalDate:'2026-11-03',storageUntil:'2026-11-05',demurrageFrom:'2026-11-06',emptyReturnDue:'2026-11-10'};
    for(const [key,value]of Object.entries(schedule))await fill(key,value);
    await fill('billNumber','BL-A-CORRECTED');await fill('shipperName','Document A corrected');await fill('sender','PL A corrected');await fill('containerNumber','PL-A-CORRECTED');await fill('seal','PL-A-SEAL-CORRECTED');
    await choose(b);equal(field('billNumber').value,'BL-B','B selected');await fill('consigneeName','Document B corrected');await fill('containerNumber','OPS-B-CORRECTED');
    await choose(a);equal(field('billNumber').value,'BL-A-CORRECTED','A unsaved correction retained');equal(field('containerNumber').value,'PL-A-CORRECTED','independent PL correction retained');equal(field('arrivalDate').value,schedule.arrivalDate,'schedule retained across selection');
    await close();await wait(()=>dialogs().length===2,'dirty-close prompt');equal(puts().length,0,'close prompt writes nothing');await click(tr('Tetap di sini','Keep editing'));equal(field('billNumber').value,'BL-A-CORRECTED','keep editing retains values');
    await fill('quantity','not-a-number');await click(saveLabel,dialog());await wait(()=>dialog().textContent.includes('Jumlah barang'),'invalid quantity notice');equal(puts().length,0,'validation error sends no PUT');await fill('quantity','9');
    form().querySelector('[data-template-add]').click();await wait(()=>field('billNumber')?.value==='','new B/L selected');
    await fill('billNumber','BL-NEW-C');await fill('shipperName','New document sender');await fill('consigneeName','New document recipient');await fill('sender','New PL sender');await fill('recipient','New PL recipient');await fill('containerNumber','NEW-OPS-C');await fill('seal','NEW-SEAL-C');await fill('containerType','20GP');await fill('size','20');await fill('description','New cargo C');await fill('quantity','3');await fill('unit','BOX');
    await scrollFooter();await paper(['BL-NEW-C','NEW-OPS-C','New cargo C','Corrected vessel']);
    const manualKey=form().querySelector('[data-template-bill][aria-pressed="true"]').dataset.templateBill;
    verify(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(manualKey),'new manual row has UUID correlation key');
    const beforeSave=state.calls.length;const submit=save();submit.click();submit.click();await wait(()=>state.closed===1&&!dialog(),'verified Save closes editor');
    equal(puts().length,1,'double activation sends one atomic PUT');
    const command=puts()[0].body;
    equal(Object.keys(command).sort(),['bills','deadlines','journey','newBills','version'],'exact atomic command root fields');
    equal(command.version,11,'journey optimistic version');
    equal(command.journey,Object.fromEntries(Object.entries(schedule).slice(0,7)),'exact corrected voyage payload');
    equal(command.deadlines,{storageUntil:schedule.storageUntil,demurrageFrom:schedule.demurrageFrom,emptyReturnDue:schedule.emptyReturnDue},'exact deadline payload, ETA follows arrival');
    equal(command.bills[0],{id:a,version:4,bill:{billNumber:'BL-A-CORRECTED',shipperName:'Document A corrected'},packing:{draft:{sender:'PL A corrected',groups:[{recipient:'PL recipient A',containerNumber:'PL-A-CORRECTED',seal:'PL-A-SEAL-CORRECTED',containerType:'20GP',items:[{description:'Partner cargo A',quantity:9,unit:'BOX'}]}]},source:{mode:'MANUAL'},baseRevision:'328ca301-44ac-4e15-8828-55f5a531e279',workingSet:'INDEPENDENT'}},'exact independent A delta/revision; no operational promotion');
    equal(command.bills[1].id,b,'B correct ID');equal(command.bills[1].version,5,'B correct version');equal(command.bills[1].bill.consigneeName,'Document B corrected','B correction saved');equal(command.bills[1].bill.containers[0].number,'OPS-B-CORRECTED','B operational correction saved');equal(command.bills[1].bill.containers[0].notes,'Preserve hidden note b','hidden operation metadata retained');
    equal(command.bills[1],{id:b,version:5,bill:{consigneeName:'Document B corrected',containers:[{number:'OPS-B-CORRECTED',seal:'OPS-SEAL-B',size:'40',status:'PENDING',containerType:'40HC',goodsDescription:'Operational cargo B',notes:'Preserve hidden note b'}]},packing:{draft:{sender:'Operational sender B',groups:[{recipient:'Operational recipient B',containerNumber:'OPS-B-CORRECTED',seal:'OPS-SEAL-B',containerType:'40HC',items:[{description:'Operational cargo B',quantity:null,unit:null}]}]},source:{mode:'MANUAL'},baseRevision:null,workingSet:'BILL'}},'exact B delta preserves operation metadata and independent packing revision');
    equal(command.newBills,[{bill:{billNumber:'BL-NEW-C',shipperName:'New document sender',consigneeName:'New document recipient',containers:[{number:'NEW-OPS-C',seal:'NEW-SEAL-C',size:'20',containerType:'20GP',goodsDescription:null}],registerAmount:null,register:{cargoDescription:null,dateMeaning:'UNCONFIRMED',quantity20:null,quantity21:null,quantity40:null}},packingList:{sender:'New PL sender',groups:[{recipient:'New PL recipient',containerNumber:'NEW-OPS-C',seal:'NEW-SEAL-C',containerType:'20GP',items:[{description:'New cargo C',quantity:3,unit:'BOX'}]}]},clientKey:manualKey}],'exact appended normal manual-entry B/L and packing payload');
    additionGraph(state.db.bills.at(-1),manualKey,'manual addition');
    verify(globalThis.fixtureSavedReceipt(state.db.bills.at(-1)),'manual addition has complete savedReceipt');
    equal(state.calls.slice(beforeSave).map(call=>call.method),['PUT','GET'],'Save does exact PUT then fresh readback');equal(state.saved,1,'parent refreshed only after verified readback');equal(state.db.bills[0].containers,state.seed.bills[0].containers,'PL identity edits never promoted into operations');
    await mount();equal(field('billNumber').value,'BL-A-CORRECTED','fresh mount reads persisted exact A');await choose(b);equal(field('containerNumber').value,'OPS-B-CORRECTED','fresh mount reads persisted B');await close();await wait(()=>!dialog(),'clean close');
    state.reset();await mount({billId:a});verify(!form().querySelector('[data-template-add]')&&!form().querySelector('[data-template-bill]'),'single scope has no add or sibling selector');for(const key of Object.keys(schedule))verify(field(key).readOnly,'single scope schedule readonly '+key);verify(!form().innerText.includes('BL-B'),'single scope renders no sibling B');await fill('consigneeName','Scoped recipient');const start=puts().length;await click(saveLabel,dialog());await wait(()=>!dialog(),'single-scope Save');equal(puts().length,start+1,'single scope one PUT');equal(puts().at(-1).body,{version:11,billId:a,bills:[{id:a,version:4,bill:{consigneeName:'Scoped recipient'}}]},'exact scoped delta excludes journey and sibling');equal(state.db.bills[1],state.seed.bills[1],'single-scope sibling unchanged');
    state.reset();await mount({readOnly:true});verify(save().disabled,'readOnly Save disabled');verify([...form().querySelectorAll('input,select,textarea')].every(node=>node.matches(':disabled')),'readOnly locks all nested fields');const readOnlyWrites=puts().length;await close();await wait(()=>!dialog(),'readonly closes');equal(puts().length,readOnlyWrites,'readonly no writes');
    state.reset();state.readFailure=true;globalThis.mountSavedFixture({});await wait(()=>dialog()?.textContent.includes('Synthetic read unavailable'),'initial GET error displayed');verify(!form(),'failed initial read exposes no form');state.readFailure=false;await click(tr('Muat ulang data','Reload data'),dialog());await wait(form,'initial error GET-only retry');
    await fill('billNumber','BL-LOST-ACK');state.behavior='lostAck';const count=puts().length;await click(saveLabel,dialog());await wait(()=>dialog()?.querySelector('[data-template-reload]')&&!dialog().querySelector('[data-template-reload]').disabled,'uncertain save recovery');equal(puts().length,count+1,'uncertain write sent once');verify(save().disabled&&field('billNumber').matches(':disabled'),'uncertain result locks mutation');equal(field('billNumber').value,'BL-LOST-ACK','uncertain result retains draft');
    state.readFailure=true;const recoveryStart=state.calls.length;await click(tr('Muat ulang data','Reload data'),dialog());await wait(()=>dialog()?.textContent.includes('Synthetic read unavailable'),'failed recovery notice');verify(save().disabled,'failed recovery stays locked');state.readFailure=false;await click(tr('Muat ulang data','Reload data'),dialog());await wait(()=>save()&&!save().disabled,'exact committed recovery unlocks');equal(state.calls.slice(recoveryStart).map(call=>call.method),['GET','GET'],'uncertain recovery strictly GET-only');equal(puts().length,count+1,'recovery never resubmits PUT');equal(field('billNumber').value,'BL-LOST-ACK','recovery rehydrates exact committed data');await close();await wait(()=>!dialog(),'recovered clean close');
    state.reset();await mount();await fill('billNumber','BL-NOT-COMMITTED');state.behavior='uncommitted';await click(saveLabel,dialog());await wait(()=>dialog()?.querySelector('[data-template-reload]')&&!dialog().querySelector('[data-template-reload]').disabled,'uncommitted uncertain recovery');const noCommitCount=puts().length;await click(tr('Muat ulang data','Reload data'),dialog());await wait(()=>dialog()?.textContent.includes(tr('Hasil simpan belum dapat dipastikan','save result is still uncertain')),'unchanged GET is not proof of save');verify(save().disabled,'unchanged data cannot unlock uncertain write');equal(puts().length,noCommitCount,'unchanged GET does not repeat write');await close();await wait(()=>!dialog(),'uncertain close no write');
    state.reset();await mount();await fill('billNumber','BL-EXACT-RECEIPT');state.behavior='wrongReceipt';const wrongStart=state.calls.length;await click(saveLabel,dialog());await wait(()=>dialog()?.querySelector('[data-template-reload]')&&!dialog().querySelector('[data-template-reload]').disabled,'unrelated receipt rejected');verify(save().disabled&&state.closed===0,'2xx unrelated receipt does not close or unlock');equal(state.calls.slice(wrongStart).map(call=>call.method),['PUT'],'bad receipt cannot masquerade as verified save');await click(tr('Muat ulang data','Reload data'),dialog());await wait(()=>save()&&!save().disabled,'exact GET reconciles bad receipt');equal(state.calls.slice(wrongStart).map(call=>call.method),['PUT','GET'],'bad receipt recovery is GET-only');equal(field('billNumber').value,'BL-EXACT-RECEIPT','readback validates exact submitted fields');await close();await wait(()=>!dialog(),'reconciled receipt clean close');
    state.reset();await mount();await fill('billNumber','BL-DISCARD');await close();await wait(()=>dialogs().length===2,'explicit discard prompt');const discardCount=puts().length;await click(tr('Buang perubahan','Discard changes'));await wait(()=>!dialog(),'discard closes');equal(puts().length,discardCount,'discard writes nothing');
    for(const mode of ['PDF','EXCEL']){
      state.reset();await mount();const post=await upload(mode),fixture=state.sourceFixtures[mode];
      await fill('description',mode+' corrected cargo');await fill('containerNumber',mode+'-CORRECTED-PL');
      await choose(b);equal(field('containerNumber').value,'OPS-B',mode+' upload leaves sibling untouched');await choose(a);equal(field('description').value,mode+' corrected cargo',mode+' correction survives A/B selection');
      const start=state.calls.length;await click(saveLabel,dialog());await wait(()=>!dialog(),mode+' exact-source verified Save');
      equal(state.calls.slice(start).map(call=>call.method),['PUT','GET'],mode+' final Save is one PUT plus authoritative readback');
      const entry=puts().at(-1).body.bills[0];equal(entry.packing.source,{mode,sessionId:post.sessionId},mode+' save claims exact scoped staged source');verify(!entry.bill,mode+' independent source never promotes operational fields');
      const saved=state.db.bills[0].registerData.packingEditor;
      equal(saved.source,{mode,fileId:'synthetic-immutable-'+post.sessionId,name:fixture.name,hash:fixture.hash},mode+' persisted receipt original source name/hash');
      verify(!Object.hasOwn(saved.source,'sessionId'),mode+' immutable receipt retires staging identity');
      equal(state.db.bills[0].containers,state.seed.bills[0].containers,mode+' operational identities preserved');
      await mount();equal(field('description').value,mode+' corrected cargo',mode+' reloaded extraction corrections');await original(mode,fixture.hash);await close();await wait(()=>!dialog(),mode+' source clean close');
    }
    for(const order of [['PDF','EXCEL'],['EXCEL','PDF']]){
      const label='new row '+order.join(' then ');
      state.reset();await mount();const unchanged=structuredClone(state.db.bills);
      form().querySelector('[data-template-add]').click();await wait(()=>field('billNumber')?.value==='','new source row selected');
      const key=form().querySelector('[data-template-bill][aria-pressed="true"]').dataset.templateBill,posts={};
      for(const mode of order){
        const fixture=state.sourceFixtures[mode],input=form().querySelector('input[type="file"][accept="'+(mode==='PDF'?'.pdf':'.xlsx')+'"]');
        verify(input&&!input.matches(':disabled'),label+' '+mode+' optional upload enabled');
        const transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob(fixture.base64),char=>char.charCodeAt(0))],fixture.name,{type:fixture.mime}));
        const start=state.calls.length;input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
        await wait(()=>state.calls.slice(start).some(call=>call.method==='POST')&&!save().disabled,label+' '+mode+' staged');
        posts[mode]=state.calls.slice(start).find(call=>call.method==='POST');
        equal(posts[mode].url,'/journeys/manual-entry/'+(mode==='PDF'?'pdf-source':'packing-source'),label+' '+mode+' uses manual-entry staging');
        equal({name:posts[mode].name,hash:posts[mode].hash},{name:fixture.name,hash:fixture.hash},label+' '+mode+' multipart exact bytes');
        verify(!state.calls.slice(start).some(call=>call.method==='PUT'),label+' staging sends no save');
        equal(field('containerNumber').value,(mode==='EXCEL'||order[0]==='EXCEL'?'EXCEL':'PDF')+'-SOURCE-CNTR',label+' selected source detail shown');
      }
      equal(field('billNumber').value,'BL-SOURCE-NEW',label+' PDF B/L identity acquired');
      equal(field('sender').value,'EXCEL source sender',label+' Excel sender remains independent');
      await fill('description','EXCEL corrected independent cargo');await fill('containerNumber','EXCEL-CORRECTED-NEW');
      let details=form().querySelector('.shipment-manual__cargo details');verify(details,label+' separate operational detail exists');details.querySelector('summary').click();await pause(40);
      equal(field('containerNumber',details).value,'PDF-SOURCE-CNTR',label+' operations use PDF not Excel');
      equal(field('description',details).value,'PDF source cargo',label+' operational cargo uses PDF');
      await fill('containerNumber','PDF-CORRECTED-NEW',details);await fill('description','PDF corrected operational cargo',details);await fill('quantity','8',details);
      equal(field('containerNumber').value,'EXCEL-CORRECTED-NEW',label+' operation edit cannot rewrite Excel');
      await choose(a);equal(field('containerNumber').value,'PL-ONLY-A',label+' saved A unaffected');verify(!form().textContent.includes(state.sourceFixtures.PDF.name),label+' original name not misbound to A');
      await choose(b);equal(field('containerNumber').value,'OPS-B',label+' saved B unaffected');await choose(key);
      equal(field('description').value,'EXCEL corrected independent cargo',label+' unsaved Excel correction retained across row selection');
      await paper(['EXCEL-CORRECTED-NEW','EXCEL corrected independent cargo'],['PDF-CORRECTED-NEW','PDF corrected operational cargo']);
      const start=state.calls.length;await click(saveLabel,dialog());await wait(()=>!dialog(),label+' verified save');
      equal(state.calls.slice(start).map(call=>call.method),['PUT','GET'],label+' save then authoritative readback');
      const command=puts().at(-1).body;equal(command.bills,[{id:a,version:4},{id:b,version:5}],label+' original rows only optimistic identity');
      equal(command.newBills.length,1,label+' exactly one new bill');const entry=command.newBills[0];equal(entry.clientKey,key,label+' request retains selected row UUID clientKey');
      equal(entry.blSourceSessionId,posts.PDF.sessionId,label+' exact PDF session claimed');equal(entry.packingSourceSessionId,posts.EXCEL.sessionId,label+' exact Excel session claimed');
      equal(entry.bill.containers,[{number:'PDF-CORRECTED-NEW',seal:'PDF-SOURCE-SEAL',size:'40',containerType:'40HC',goodsDescription:'PDF source cargo'}],label+' outgoing operations retain PDF identity not Excel');
      equal(entry.packingList,{sender:'EXCEL source sender',groups:[{recipient:'EXCEL source recipient',containerNumber:'EXCEL-CORRECTED-NEW',seal:'EXCEL-SOURCE-SEAL',containerType:'20GP',items:[{description:'EXCEL corrected independent cargo',quantity:12,unit:'BOX'}]}]},label+' exact independent Excel draft');
      equal(entry.blPackingDraft,{sender:'PDF source sender',groups:[{recipient:'PDF source recipient',containerNumber:'PDF-CORRECTED-NEW',seal:'PDF-SOURCE-SEAL',containerType:'40HC',items:[{description:'PDF corrected operational cargo',quantity:8,unit:'BAG'}]}]},label+' exact independent corrected PDF packing draft');
      equal(state.db.bills.slice(0,2),unchanged,label+' persisted original bills unmodified');
      const added=state.db.bills.at(-1);additionGraph(added,key,label);verify(globalThis.fixtureSavedReceipt(added),label+' owned immutable source receipt satisfies savedReceipt');
      equal(added.registerData.packingEditor.source.fileId,'synthetic-immutable-'+posts.EXCEL.sessionId,label+' editor source binds Excel not PDF');
      await mount();await choose(a);verify(!button(tr('Lihat file','View file'),dialog()),label+' original files not shown on A');await choose(added.id);
      equal(field('description').value,'EXCEL corrected independent cargo',label+' fresh mount retains Excel correction');
      details=form().querySelector('.shipment-manual__cargo details');details.querySelector('summary').click();await pause(40);equal(field('description',details).value,'PDF corrected operational cargo',label+' fresh mount retains detached operations');
      for(const mode of ['PDF','EXCEL']){const originalStart=state.calls.length;await original(mode,state.sourceFixtures[mode].hash);equal(state.calls.slice(originalStart).filter(call=>call.method==='GET').map(call=>call.url),['/bl-register/'+added.id+'/files/synthetic-immutable-'+posts[mode].sessionId],label+' '+mode+' original uses new owner only');}
      await close();await wait(()=>!dialog(),label+' clean close');
    }
    state.reset();await mount();const mismatched=await upload('EXCEL');state.behavior='wrongSourceHash';const mismatchStart=state.calls.length;
    await click(saveLabel,dialog());await wait(()=>dialog()?.querySelector('[data-template-reload]')&&!dialog().querySelector('[data-template-reload]').disabled,'source hash receipt rejected');
    verify(save().disabled&&state.closed===0&&state.saved===0,'mismatched source hash cannot close/refresh/unlock');equal(state.calls.slice(mismatchStart).map(call=>call.method),['PUT'],'mismatched receipt never accepted as success');
    await click(tr('Muat ulang data','Reload data'),dialog());await wait(()=>!dialog().querySelector('[data-template-reload]').disabled,'wrong hash GET complete');verify(save().disabled,'same filename and content with wrong source hash remain locked');
    equal(state.calls.slice(mismatchStart).map(call=>call.method),['PUT','GET'],'wrong source hash reconciliation is GET-only');state.behavior='success';
    await click(tr('Muat ulang data','Reload data'),dialog());await wait(()=>save()&&!save().disabled,'exact hash GET reconciles');equal(state.calls.slice(mismatchStart).map(call=>call.method),['PUT','GET','GET'],'exact hash recovery never reuploads or repeats PUT');await original('EXCEL',mismatched.hash);await close();await wait(()=>!dialog(),'source hash recovered close');
    state.reset();
    const retained={sender:'Legacy retained sender',groups:[{recipient:'Legacy retained recipient',containerNumber:'OPS-A',seal:'OPS-SEAL-A',containerType:'40HC',items:[{description:'Legacy retained cargo',quantity:6,unit:'BAG'}]}]};
    state.db.bills[0].registerData.blSourceData={packingDraft:structuredClone(retained)};
    await mount();let details=form().querySelector('.shipment-manual__cargo details');details.querySelector('summary').click();await pause(40);
    equal(field('description',details).value,'Legacy retained cargo','operations hydrate blSourceData.packingDraft without overwriting independent PL');
    await fill('containerNumber','OPS-A-RETAINED',details);await fill('description','Detached corrected cargo',details);await fill('quantity','8',details);await fill('recipient','Detached recipient',details);
    equal(field('containerNumber').value,'PL-ONLY-A','operational detail correction leaves independent PL untouched');
    const opsStart=state.calls.length;await click(saveLabel,dialog());await wait(()=>!dialog(),'independent operation detail Save');
    const operationsEntry=puts().at(-1).body.bills[0];
    equal(operationsEntry.blPackingDraft,{sender:'Legacy retained sender',groups:[{recipient:'Detached recipient',containerNumber:'OPS-A-RETAINED',seal:'OPS-SEAL-A',containerType:'40HC',items:[{description:'Detached corrected cargo',quantity:8,unit:'BAG'}]}]},'exact independent operations blPackingDraft submitted');
    verify(!operationsEntry.packing,'operation detail edit does not rewrite independent saved PL');equal(operationsEntry.bill.containers[0].number,'OPS-A-RETAINED','operation identity delta persisted');equal(state.calls.slice(opsStart).map(call=>call.method),['PUT','GET'],'operation detail Save readback');
    await mount();details=form().querySelector('.shipment-manual__cargo details');details.querySelector('summary').click();await pause(40);
    equal(field('description',details).value,'Detached corrected cargo','detachedBlPackingDraft correction survives reload');equal(field('quantity',details).value,'8','detached quantity survives reload');equal(field('containerNumber',details).value,'OPS-A-RETAINED','detached operation identity survives reload');equal(field('description').value,'Partner cargo A','saved independent PL retained after operations reload');await close();await wait(()=>!dialog(),'retained operations clean close');
    // Retain the actual React handler, not a detached DOM dispatch (React ignores
    // detached-node events). Invoke it after ownership/permission has changed.
    const retainedFailures=[];
    for(const transition of ['selected-row','readOnly']){
      state.reset();await mount();form().querySelector('[data-template-add]').click();await wait(()=>field('billNumber')?.value==='','retained callback new row');
      const input=form().querySelector('input[type="file"][accept=".pdf"]');
      const props=input[Object.keys(input).find(key=>key.startsWith('__reactProps$'))];verify(typeof props?.onChange==='function',transition+' actual mounted upload callback captured');
      const fixture=state.sourceFixtures.PDF,transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob(fixture.base64),char=>char.charCodeAt(0))],fixture.name,{type:fixture.mime}));input.files=transfer.files;
      if(transition==='selected-row')await choose(b);else{globalThis.updateSavedFixture({readOnly:true});await pause(50);verify(save().disabled,'same mounted session readOnly transition locks Save');}
      const start=state.calls.length;await props.onChange({currentTarget:input});await pause(100);
      const writes=state.calls.slice(start).filter(call=>['POST','PUT','PATCH','DELETE'].includes(call.method));
      if(writes.length)retainedFailures.push({transition,error:'Retained source callback made request after ownership/permission changed',writes});
      else verify(true,transition+' retained source callback makes no request');
      if(transition==='selected-row'&&field('containerNumber').value!=='OPS-B')retainedFailures.push({transition,error:'Retained new-row callback changed selected saved sibling',actual:field('containerNumber').value});
    }
    state.reset();await mount();form().querySelector('[data-template-add]').click();await wait(()=>field('billNumber')?.value==='','pending source new row');
    const pendingInput=form().querySelector('input[type="file"][accept=".pdf"]'),pendingFixture=state.sourceFixtures.PDF,pendingTransfer=new DataTransfer();
    pendingTransfer.items.add(new File([Uint8Array.from(atob(pendingFixture.base64),char=>char.charCodeAt(0))],pendingFixture.name,{type:pendingFixture.mime}));pendingInput.files=pendingTransfer.files;
    state.deferSource=true;pendingInput.dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>state.releaseSource,'pending extraction held');
    globalThis.updateSavedFixture({readOnly:true});await pause(50);verify(save().disabled,'readOnly transition while source pending locks Save');
    state.deferSource=false;state.releaseSource();delete state.releaseSource;await pause(150);
    if(field('billNumber').value!=='')retainedFailures.push({transition:'readOnly-inflight',error:'Pending source response mutated row after readOnly transition',actual:field('billNumber').value});
    else verify(true,'pending source response cannot mutate after readOnly transition');
    if(retainedFailures.length)throw Error('RETAINED SOURCE CALLBACK BLOCKER: '+JSON.stringify(retainedFailures));
    state.reset();await mount();await paper(['PL-ONLY-A','Partner cargo A']);await mobilePanel(true);geometry();verify(!state.forbidden.length,'no unexpected fixture endpoints');
    return {ok:true,checks,calls:state.calls,screenshotState:'Clean independent PL A paper preview',sourceUploads:['PDF','EXCEL'],scope:'Mounted frontend synthetic API contract only; not actual backend, extraction, filesystem persistence, or database integration'};
  }catch(error){return {ok:false,checks,calls:state.calls,error:error.stack,dom:document.body.innerText.slice(-14000)};}
}

const entry=`import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {MemoryRouter} from 'react-router-dom';
import {LanguageProvider} from '/src/i18n/LanguageContext.jsx';
import SavedShipmentEditor from '/src/pages/Shipments/SavedShipmentEditor.jsx';
import {savedReceipt} from '/src/pages/BL/packingListEditorModel.mjs';
globalThis.fixtureSavedReceipt=savedReceipt;
import '/src/index.css';import '/src/styles/workspace.css';
const language=new URLSearchParams(location.search).get('language');
localStorage.clear();sessionStorage.clear();document.body.dataset.appTheme='light';
window.confirm=message=>{(globalThis.savedFixture.confirmations??=[]).push(message);return true;};
const root=createRoot(document.getElementById('root'));let mountNumber=0,mountedProps={};
const renderFixture=()=>flushSync(()=>root.render(<LanguageProvider initialLanguage={language}><MemoryRouter><main className="app-workspace" style={{padding:24}}><SavedShipmentEditor key={mountNumber} journeyId={globalThis.savedFixture.ids.journey} {...mountedProps} onSaved={async()=>{globalThis.savedFixture.saved++;}} onClose={()=>{globalThis.savedFixture.closed++;flushSync(()=>root.render(null));}}/></main></MemoryRouter></LanguageProvider>));
globalThis.mountSavedFixture=(props)=>{mountNumber++;mountedProps=props;renderFixture();globalThis.fixtureMountNumber=mountNumber;};
globalThis.updateSavedFixture=(props)=>{mountedProps={...mountedProps,...props};renderFixture();};
(${exercise.toString()})(language).then(result=>{document.documentElement.dataset.scmuCheck=btoa(Array.from(new TextEncoder().encode(JSON.stringify(result)),byte=>String.fromCharCode(byte)).join(''));});`;
const entryId=path.join(root,'__saved-shipment-browser.jsx').replaceAll('\\','/');
const apiId='\0synthetic-saved-shipment-api';
const blocked=[];
const {createServer}=require('vite');
const react=(await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const server=await createServer({root,configFile:false,envFile:false,cacheDir:path.join(output,'vite-cache'),plugins:[{
  name:'isolated-saved-shipment-fixture',enforce:'pre',
  resolveId(value,importer){if(value==='/__saved-shipment-browser.jsx')return entryId;if(importer&&/(?:^|\/)api\/client(?:\.[jt]s)?$/.test(value.replaceAll('\\','/')))return apiId;},
  load(id){if(id===apiId)return `export default (${syntheticApi.toString()})(${JSON.stringify(sourceFixtures)});`;if(id.replaceAll('\\','/')===entryId)return entry;},
  configureServer(app){app.middlewares.use(async(req,res,next)=>{
    if(/^\/(?:api|uploads)(?:[/?]|$)/.test(req.url)||/\/src\/api\/client\.[jt]s/.test(req.url)){blocked.push(req.url);res.statusCode=403;res.end('Live routes denied');return;}
    if(!req.url.startsWith('/__saved-shipment-browser.html'))return next();
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-src 'self' blob:; font-src 'self' data:; object-src 'none'; form-action 'none'; base-uri 'none'");
    res.end(await app.transformIndexHtml(req.url,'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__saved-shipment-browser.jsx"></script></body></html>'));
  });},
},react()],optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react-router-dom','react/jsx-runtime']},appType:'custom',server:{middlewareMode:true,hmr:false,ws:false,proxy:{}}});
const http=createHttpServer(server.middlewares),results=[];
try{
  await new Promise((resolve,reject)=>{http.once('error',reject);http.listen(0,'127.0.0.1',resolve);});
  for(const width of [1440,390])for(const language of ['id','en']){
    const screenshot=path.join(output,`${language}-${width}.png`);
    try{const result=await checkPage({chrome,output,width,height:1000,url:`http://127.0.0.1:${http.address().port}/__saved-shipment-browser.html?language=${language}`,screenshot});results.push({width,language,screenshot,...result});console.log(`${result.ok?'PASS':'FAIL'} ${language} ${width}: ${result.checks?.length??0} assertions ${result.error??''}`);}catch(error){results.push({width,language,screenshot,ok:false,error:error.stack});console.error(error.stack);}
    await writeFile(path.join(output,'results.json'),JSON.stringify({before,blocked,results},null,2));
  }
  const after=await fingerprint(),drift=tracked.filter(file=>before[file]!==after[file]);
  await writeFile(path.join(output,'results.json'),JSON.stringify({before,after,drift,blocked,results},null,2));
  console.log('Synthetic saved-shipment report: '+path.join(output,'results.json'));
  if(drift.length)console.error('SOURCE DRIFT (run invalidated): '+drift.join(', '));
  assert.equal(results.length,4);assert.deepEqual(blocked,[],'No live API/upload request allowed');assert.deepEqual(drift,[],'Source changed; rerun stable revision');assert(results.every(result=>result.ok),'Mounted saved-shipment cases failed; see scratch results');
}finally{await Promise.all([server.close(),new Promise(resolve=>http.close(resolve))]);}
