// Synthetic packing data only. Exercise the real print templates in Chrome.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {homedir} from 'node:os';
import {checkPage} from './browser-check.mjs';
import {printableVoyagePacking} from '../frontend/src/pages/BL/voyagePackingPrint.mjs';

const scratch=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'AppData','Local'),'hermes','cache','scratch');
process.env.TMPDIR=scratch;process.env.TEMP=scratch;process.env.TMP=scratch;
const output=path.join(scratch,'packing-header-browser-'+Date.now());
await mkdir(output,{recursive:true});
const cases=[{name:'temas-five',counts:[5]},{name:'multi-bill-twenty-one',counts:[4,10,7]},{name:'recipient-multi-bl',counts:[17,4],multiBL:true},{name:'recipient-multi-bl-continued',counts:[38,4],multiBL:true},{name:'continued-sixty-five',counts:[27,38]},{name:'mapping-suggested',counts:[5],mapping:'SUGGESTED'},{name:'mapping-accepted',counts:[30],mapping:'SUGGESTED',accepted:true}];
const documents=new Map();
const backendRequire=createRequire(new URL('../backend/package.json',import.meta.url));
const pdfjs=await import(pathToFileURL(backendRequire.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
for(const scenario of cases){
  let next=0;
  const groups=scenario.counts.map((count,index)=>({sender:'Synthetic sender '+index,recipient:'Synthetic recipient '+index,billNumbers:['TEST-BL-'+index],rows:Array.from({length:count},()=>({number:'TEST'+String(++next).padStart(7,'0'),seal:'SEAL'+next,description:'Cargo '+next,quantity:next,unit:'SAK',notes:next===1?'Keep dry':null,sourceType:'BL_MANUAL',sourceStatus:'BL_MANUAL',sourceWarnings:['Internal source review'],sources:[{billNumber:'TEST-BL-'+index}]}))}));
  for(const group of groups)for(const row of group.rows){row.containerType=['20FG','20FB','20GP'][Number(row.number.slice(-1))%3];row.size='20';}
  if(scenario.multiBL){
    groups[0].billNumbers=['TEST-BL-A','TEST-BL-B','TEST-BL-C'];
    groups[0].rows.forEach((row,index)=>{row.billId='bill-'+index%3;row.billNumber=groups[0].billNumbers[index%3];});
    groups[1].billNumbers=['TEST-BL-D'];
  }
  groups[0].rows[0].sourceWeight='28.0';groups[0].rows[0].sourceWeightUnit=null;
  groups[0].rows[1].sourceWeight='20000';groups[0].rows[1].sourceWeightUnit='KG';groups[0].rows[1].sourceWeightBasis='GROSS';
  groups[0].cargoGroups=[{id:'cargo-1',containerType:'20FG',containerCount:3,description:'AMDK',sourceWeight:'61250.0000',sourceWeightUnit:'KG',containerNumbers:[],mappingStatus:'UNRESOLVED'}];
  if(scenario.mapping){
    const group=groups[0],candidates=group.rows.slice(-3);
    group.cargoGroups[0].mappingStatus=scenario.mapping;
    group.cargoGroups[0].containerNumbers=candidates.map(row=>row.number);
    candidates.forEach((row,index)=>{row.containerType='20FG';if(scenario.accepted)row.description=index===0?'Partner cargo unchanged':'Server derived group cargo';});
    candidates[0].sourceType='PARTNER_PL';
    if(scenario.accepted)group.cargoMappingAcceptance={basis:'TYPE_AND_COUNT',acceptedById:'synthetic-admin',acceptedAt:'2026-11-16T00:00:00.000Z'};
  }
  const data={title:'PACKING LIST KANTOR C',number:'SYNTHETIC-'+scenario.name,vesselName:'Synthetic vessel',voyageNumber:'37/26',containerCount:next,groups,warnings:[],notice:'Rekap utama perjalanan berdasarkan PL mitra yang diperiksa dan/atau B/L / manual. Bukan bukti verifikasi atau izin pelepasan barang.'};
  const before=structuredClone(data);
  const html=printableVoyagePacking(data);
  await writeFile(path.join(output,scenario.name+'.html'),html);
  assert.deepEqual(data,before,'rendering never mutates stored snapshot');
  const checks=`<script>
  try {
    const main=document.querySelector('main'),headings=[...main.querySelectorAll('h1')],tables=[...main.querySelectorAll('table')],identities=[...main.querySelectorAll('td.identity b')];
    const check=(ok,message)=>{if(!ok)throw Error(message);};
    check(headings.length===1,'one global title');
    if(${Boolean(scenario.multiBL)}){
      const combined=tables.filter(table=>table.querySelector('.recipient')?.textContent.includes('Synthetic recipient 0'));
      check(combined.every(table=>['TEST-BL-A','TEST-BL-B','TEST-BL-C'].every(bl=>table.querySelector('.refs').textContent.includes(bl))),'all source BL references stay together in recipient block and continuations');
      check(!combined.some(table=>table.querySelector('.refs').textContent.includes('TEST-BL-D')),'other recipient BL remains separate');
    }
    check(!headings[0].closest('table'),'title outside B/L tables and repeated table headers');
    check(headings[0].compareDocumentPosition(tables[0])&Node.DOCUMENT_POSITION_FOLLOWING,'title precedes first group');
    check(identities.length===${next},'all container rows retained');
    check((main.textContent.match(/Tipe: 20(?:FG|FB|GP)/g)||[]).length===${next},'exact equipment types printed separately');
    check([...main.querySelectorAll('.seal')].every(el=>/^SEAL[0-9]+$/.test(el.textContent.trim())),'real seals retained separately from type');
    check(new Set(identities.map(el=>el.textContent)).size===${next},'no duplicate container identities');
    check(!/SUMBER: B\\/L|BL_MANUAL|Internal source review|B\\/L\\s*\\/\\s*manual/i.test(main.textContent),'no automatic manual/provenance copy');
    check(main.textContent.includes('Keep dry'),'user instructions retained');
    check(!/RINGKASAN MUATAN|Rekap operasional kontainer|Bukan bukti verifikasi atau izin pelepasan barang|Pencocokan diterima admin|Usulan berdasarkan tipe|Bukan verifikasi fisik|Berat kelompok/.test(main.textContent),'summary and routine disclaimers hidden');
    check(tables.filter(table=>table.querySelector('.identity')).every(table=>table.querySelector('.sender')&&table.querySelector('.recipient')&&table.querySelector('.refs')),'B/L group identities retained');
    check(main.textContent.includes('Berat sumber: 28.0 (satuan tidak tercantum)'),'unknown weight unit retained');
    check(main.textContent.includes('Berat kotor: 20000 kg'),'explicit kg retained');
    check(!main.textContent.includes('61250.0000'),'group weight hidden without allocating it to rows');
    const accepted=${Boolean(scenario.accepted)},mapping=${Boolean(scenario.mapping)};
    const label='Pencocokan diterima admin berdasarkan tipe dan jumlah pada B/L';
    check(!main.textContent.includes(label),'acceptance audit hidden from printed face');
    if(mapping){
      const summaries=tables.filter(table=>!table.querySelector('.identity'));
      check(summaries.length===0,'no cargo summary across continuations');
      check(tables.filter(table=>table.querySelector('.identity')).every(table=>!table.textContent.includes('61250.0000')),'no group weight allocated to rows');
    }
    if(accepted){
      check(!main.textContent.includes('Bukan verifikasi fisik muatan'),'routine acceptance disclaimer hidden');
      check(main.textContent.includes('Partner cargo unchanged'),'partner description unchanged');
      check((main.textContent.match(/Server derived group cargo/g)||[]).length===2,'server row descriptions retained');
      check(!main.textContent.includes('belum dikonfirmasi'),'accepted mapping not labelled unconfirmed');
    }
    check(document.documentElement.scrollWidth<=innerWidth+1,'no horizontal overflow at paper width');
    const r=headings[0].getBoundingClientRect();check(r.height>0&&r.right<=innerWidth+1,'title visible inside paper width');
    document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:true,containers:identities.length,groups:${scenario.counts.length},titleCount:headings.length,synthetic:true}));
  }catch(error){document.documentElement.dataset.scmuCheck=btoa(JSON.stringify({ok:false,error:error.message}));}
  </script>`;
  documents.set('/'+scenario.name,html.replace('</body>',checks+'</body>'));
}
const server=createServer((req,res)=>{const html=documents.get(req.url);res.writeHead(html?200:404,{'Content-Type':'text/html; charset=utf-8'});res.end(html||'Not found');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const results=[];
try{
  for(const scenario of cases){
    const screenshot=path.join(output,scenario.name+'.png');
    const result=await checkPage({chrome:process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',output,width:794,height:1123,url:'http://127.0.0.1:'+server.address().port+'/'+scenario.name,screenshot});
    results.push({name:scenario.name,screenshot,...result});
    await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,results},null,2));
    assert(result.ok,scenario.name+': '+result.error);
    const pdfPath=path.join(output,scenario.name+'.pdf');
    const printed=spawnSync(process.env.SCMU_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--no-pdf-header-footer','--user-data-dir='+path.join(output,scenario.name+'-pdf-profile'),'--print-to-pdf='+pdfPath,pathToFileURL(path.join(output,scenario.name+'.html')).href],{encoding:'utf8',timeout:60000});
    assert.equal(printed.status,0,printed.stderr||'PDF generation failed');
    const pdf=await pdfjs.getDocument({data:new Uint8Array(await readFile(pdfPath))}).promise,texts=[];
    for(let page=1;page<=pdf.numPages;page++){
      const text=(await(await pdf.getPage(page)).getTextContent()).items.map(item=>item.str).join(' ');texts.push(text);
      assert.match(text,/TEST[0-9]{7}/,scenario.name+': page '+page+' must not contain only a footer');
    }
    const text=texts.join(' '),count=scenario.counts.reduce((sum,value)=>sum+value,0);
    assert.equal((text.match(/PACKING LIST KANTOR C/g)||[]).length,1);
    if(scenario.multiBL)for(const bl of ['TEST-BL-A','TEST-BL-B','TEST-BL-C','TEST-BL-D'])assert(text.includes(bl),'source BL retained in PDF '+bl);
    assert.equal((text.match(/TEST[0-9]{7}/g)||[]).length,count,'container identities printed once without summary candidates');
    assert.equal(new Set(text.match(/TEST[0-9]{7}/g)).size,count);
    if(scenario.mapping){
      for(let index=count-2;index<=count;index++)assert(text.includes('TEST'+String(index).padStart(7,'0')),'candidate identity in PDF');
      const label='Pencocokan diterima admin berdasarkan tipe dan jumlah pada B/L';
      assert(!text.includes(label),'acceptance label hidden in actual PDF');
      if(scenario.accepted){
        assert.doesNotMatch(text,/Bukan verifikasi fisik muatan/);
        assert.doesNotMatch(text,/Usulan berdasarkan tipe\/jumlah; belum dikonfirmasi/);
        assert.match(text,/Partner cargo unchanged/);
        assert.equal((text.match(/Server derived group cargo/g)||[]).length,2);
      }else assert.doesNotMatch(text,/Usulan berdasarkan tipe\/jumlah; belum dikonfirmasi/);
    }
    assert.equal((text.match(/Tipe: 20(?:FG|FB|GP)/g)||[]).length,count);
    assert.doesNotMatch(text,/61250.0000|Berat kelompok|RINGKASAN MUATAN|Rekap operasional kontainer|Bukan bukti verifikasi atau izin pelepasan barang/);
    results[results.length-1].pdf={path:pdfPath,pages:pdf.numPages,containers:count};
    await writeFile(path.join(output,'results.json'),JSON.stringify({synthetic:true,results},null,2));
    await pdf.cleanup();console.log('PASS '+scenario.name+'; screenshot '+screenshot);
  }
  assert.equal(results.length,cases.length);
  console.log('PASS packing header Chrome fixtures; results '+path.join(output,'results.json'));
}finally{await new Promise(resolve=>server.close(resolve));}
