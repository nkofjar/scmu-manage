import test from 'node:test';import assert from 'node:assert/strict';import {printableInternalPacking} from './internalPackingPrint.mjs';
const report=()=>({documentNumber:'PL-UJI',billNumber:'BL-UJI',vesselName:'KM Uji',voyageNumber:'04/26',sourceType:'RECEIVING_REPORT',sources:[{number:'BA-001',date:'2026-10-27'}],inspector:'Petugas',groups:[{containerNumber:'SCMU1234567',recipientName:'Toko uji',items:[{description:'Barang uji',expectedPackages:10,packages:9,damagedPackages:2,volumeCbm:null}]}],totals:{packages:9,volumeCbm:null},warnings:[]});

test('field summary and legacy print use portrait photo groups without losing actual detail pages',()=>{
 const data=report();data.outputMode='SUMMARY';data.shipperName='PENGIRIM ASLI';data.departureDate='2026-10-02';data.demurrageFrom='2026-11-11';data.groups[0].sealNumber='007';data.groups[0].notes='JANGAN HILANG';
 const html=printableInternalPacking(data);
 for(const value of ['A4 portrait','PACKING LIST KANTOR C','packing-columns','PENGIRIM ASLI','PENERIMA: Toko uji','NO. BL: BL-UJI','TGL DEMORAGE','JANGAN HILANG','9 KOLI','BA-001'])assert(html.includes(value),value);
 assert.doesNotMatch(html,/<th>Muatan|<th>Instruksi lapangan|LEMBAR PEMERIKSAAN/);
 data.outputMode='BOTH';const both=printableInternalPacking(data);assert(both.indexOf('packing-columns')<both.indexOf('LEMBAR PEMERIKSAAN'));assert.match(both,/@page checklist/);
 delete data.outputMode;const legacy=printableInternalPacking(data);assert.match(legacy,/packing-columns/);assert.match(legacy,/<td>10<\/td><td>9<\/td><td>2<\/td><td>-1<\/td>/);
});
test('internal summary prints document metadata once across recipient groups and long continuations',()=>{
 const data=report();data.outputMode='SUMMARY';data.groups[0].items[0].description='LONG '.repeat(1500)+'END-LONG';data.groups.push({...structuredClone(data.groups[0]),containerNumber:'SECOND',recipientName:'Second recipient',items:[{description:'Second cargo',packages:0}]});
 const before=structuredClone(data),html=printableInternalPacking(data);
 assert.equal((html.match(/<h1>PACKING LIST KANTOR C<\/h1>/g)||[]).length,1);assert.equal((html.match(/<dt>KAPAL<\/dt>/g)||[]).length,1);
 assert.match(html,/END-LONG/);assert.match(html,/Second recipient/);assert.match(html,/0 KOLI/);
 for(const [,header] of html.matchAll(/<thead>([\s\S]*?)<\/thead>/g))assert.doesNotMatch(header,/<h1|<dl|TGL DEMORAGE/);
 assert.deepEqual(data,before);
});
test('summary preserves recorded inspection actual counts separately from source counts',()=>{
 const data=report();data.outputMode='SUMMARY';data.groups[0].id='g';data.groups[0].items[0].id='i';data.inspection={rows:[{key:'item:g:i',actualPackages:8,damagedPackages:1,difference:-2,checked:true,notes:'Satu kemasan rusak'}]};
 const html=printableInternalPacking(data);for(const text of ['9 KOLI','Aktual: 8 KOLI','Rusak: 1','Selisih: -2','Satu kemasan rusak'])assert(html.includes(text),text);
});
test('summary retains source-level notes and all source references with dates',()=>{
 const data=report();data.outputMode='SUMMARY';data.notes='CATATAN SUMBER <penting>';
 assert.match(printableInternalPacking(data),/CATATAN SUMBER &lt;penting&gt;/);
});
test('manual PL omits automatic source labels but retains the authored basis and safe author reference',()=>{
 const data=report();data.sourceType='MANUAL';data.sources=[];data.outputMode='BOTH';data.manual={basis:'Konfirmasi <b>pengirim</b>',recordedByName:'Admin & SCMU',recordedAt:'2026-10-28T01:00:00Z'};
 const before=structuredClone(data),html=printableInternalPacking(data);assert.doesNotMatch(html,/Input manual|Sumber:|BL_MANUAL|MANUAL_SELECTED/);assert.match(html,/Konfirmasi &lt;b&gt;pengirim&lt;\/b&gt;/);assert.match(html,/Admin &amp; SCMU/);assert.match(html,/2026-10-28/);assert.doesNotMatch(html,/Dasar: Berita Acara/);assert.deepEqual(data,before);
});
test('legacy manual print hides the generated source-choice label without removing notes or quantities',()=>{
 const data=report();data.sourceType='MANUAL';data.notes='Periksa manual <di gudang>';const before=structuredClone(data),html=printableInternalPacking(data);
 assert.doesNotMatch(html,/Dasar: Input manual|BL_MANUAL|MANUAL_SELECTED/);assert.match(html,/Periksa manual &lt;di gudang&gt;/);assert.match(html,/BA-001/);assert.match(html,/9 KOLI/);assert.deepEqual(data,before);
});
test('printed receiving-based PL retains expected, actual, damage, negative difference and source number',()=>{
 const html=printableInternalPacking(report());assert.match(html,/BA-001 \/ 2026-10-27/);assert.match(html,/Koli dokumen/);assert.match(html,/Koli aktual/);assert.match(html,/<td>10<\/td><td>9<\/td><td>2<\/td><td>-1<\/td>/);assert.match(html,/TOTAL KOLI: 9 \| CBM: —/);
});
test('untrusted source references and recipient/item strings are escaped in printed documents',()=>{
 const data=report();data.sources[0].number='<script>alert(1)</script>';data.groups[0].recipientName='<img src=x onerror=alert(1)>';data.groups[0].items[0].description='A&B <b>barang</b>';const html=printableInternalPacking(data);assert.doesNotMatch(html,/<script>|<img/);assert.match(html,/&lt;script&gt;/);assert.match(html,/A&amp;B &lt;b&gt;barang&lt;\/b&gt;/);
});
test('checklist-only output keeps provenance on its landscape sheet without a portrait cover',()=>{
 const data=report();data.outputMode='CHECKLIST';const html=printableInternalPacking(data);
 assert.match(html,/<main class="photo-packing"><div class="checklist"><p class="source">PT SCMU/);
});
test('field checklist uses blank actual/damage cells and repeats container identity in the print table header',()=>{
 const data=report();data.outputMode='CHECKLIST';data.groups[0].id='g';data.groups[0].items[0].id='i';data.groups[0].instructions='AMBIL SENDIRI';data.containers=[{number:'SCMU1234567',seal:'007'}];
 const html=printableInternalPacking(data);assert.match(html,/<thead>[\s\S]*Kontainer SCMU1234567 \/ Segel 007[\s\S]*<\/thead>/);assert.match(html,/AMBIL SENDIRI/);assert.match(html,/<td>________<\/td><td>________<\/td><td>________<\/td>/);assert.doesNotMatch(html,/☑/);assert.match(html,/☐ Diperiksa/);
 data.inspection={rows:[{key:'item:g:i',actualPackages:9,damagedPackages:2,difference:-1,checked:true,notes:'Kurang satu'}]};const checked=printableInternalPacking(data);assert.match(checked,/<td>9<\/td><td>2<\/td><td>-1<\/td>/);assert.match(checked,/Kurang satu/);
});
