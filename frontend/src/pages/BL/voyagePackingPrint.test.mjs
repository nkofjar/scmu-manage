import test from 'node:test';import assert from 'node:assert/strict';import {printableVoyagePacking,voyagePages,voyageConfig} from './voyagePackingPrint.mjs';
test('partial source preview always labels printed template as incomplete draft',()=>{
 const data=sample();data.draft=true;data.sourceFirst=true;
 const before=structuredClone(data),html=printableVoyagePacking(data);
 assert.match(html,/DRAF — RINCIAN PL BELUM LENGKAP/);assert.deepEqual(data,before);
 data.draft=false;assert.doesNotMatch(printableVoyagePacking(data),/DRAF — RINCIAN PL BELUM LENGKAP/);
});
const sample=()=>({number:'RPL',title:'PACKING LIST SCMU',vesselName:'TANTO UJI',voyageNumber:'165',containerCount:3,selection:[{id:'b',version:1}],records:[{billId:'b',billNumber:'BL-1',version:1,sender:'CETAK',recipient:'GUDANG',order:0,rows:[{key:'b:C1',number:'C1',seal:'S1',quantity:500,unit:'SAK',description:'BERAS',order:0}]}],groups:[{key:'g',sender:'<script>bad()</script>',recipient:'GUDANG',billNumbers:['BL-1','BL-2'],rows:[{key:'C1',number:'C1',seal:'S1',quantity:500,unit:'SAK',description:'BERAS'},{key:'C2',number:'C2',seal:'S2',quantity:null,unit:null,description:'SEMEN'},{key:'C3',number:'C3',seal:'S3',quantity:0,unit:'DUS',description:'PAKET'}]}],notice:'Rekap dari B/L'});
test('source row weights retain units while BL group summary stays stored but hidden from print',()=>{
 const data=sample(),group=data.groups[0];
 group.rows[0].sourceWeight='28.0';group.rows[0].sourceWeightUnit=null;
 group.rows[1].sourceWeight='20000';group.rows[1].sourceWeightUnit='KG';group.rows[1].sourceWeightBasis='GROSS';
 group.rows=Array.from({length:30},(_,i)=>({...group.rows[i%3],number:'C'+i,seal:'S'+i}));
 group.cargoGroups=[{id:'cargo-1',containerType:'20FG',containerCount:3,description:'AMDK <sumber>',sourceWeight:'61250.0000',sourceWeightUnit:'KG',containerNumbers:['C1','C2','C3'],mappingStatus:'SUGGESTED'}];
 const before=structuredClone(data),html=printableVoyagePacking(data);
 assert.match(html,/Berat sumber: 28.0 \(satuan tidak tercantum\)/);
 assert.match(html,/Berat kotor: 20000 kg/);
 assert.doesNotMatch(html,/61250|AMDK &lt;sumber&gt;|3 × 20FG|RINGKASAN MUATAN B\/L|Usulan berdasarkan tipe|Berat kelompok|Rekap operasional kontainer|Bukan bukti verifikasi atau izin pelepasan barang/);
 assert.deepEqual(data,before);
 const config=voyageConfig(data);assert.equal(config.cargoGroups,undefined);assert.equal(config.rows[0].sourceWeight,undefined);
});
test('accepted descriptions remain visible without summary acceptance notes or group weights',()=>{
 const data=sample(),group=data.groups[0];
 group.cargoMappingAcceptance={basis:'TYPE_AND_COUNT',acceptedById:'admin-1',acceptedAt:'2026-11-16T00:00:00.000Z'};
 group.rows=Array.from({length:30},(_,i)=>({number:'ACCEPTED-'+i,seal:'SEAL-'+i,containerType:'20FG',description:i===0?'Uraian PL mitra tetap':'Uraian kelompok dari server',sourceType:i===0?'PARTNER_PL':'BL_MANUAL'}));
 group.cargoGroups=[{id:'cargo-accepted',containerType:'20FG',containerCount:3,description:'AMDK <sumber>',sourceWeight:'61250.0000',sourceWeightUnit:'KG',containerNumbers:['ACCEPTED-1','ACCEPTED-2','CANDIDATE <3>'],mappingStatus:'SUGGESTED'}];
 const before=structuredClone(data),html=printableVoyagePacking(data);
 assert.doesNotMatch(html,/RINGKASAN MUATAN|Pencocokan diterima admin|Usulan berdasarkan tipe|Bukan verifikasi fisik|61250|Berat kelompok|CANDIDATE &lt;3&gt;|Rekap operasional kontainer/);
 const rowsHtml=html;
 assert.doesNotMatch(rowsHtml,/Berat (?:kotor|sumber):/);
 assert.match(rowsHtml,/Uraian PL mitra tetap/);assert.match(rowsHtml,/Uraian kelompok dari server/);
 assert.equal((rowsHtml.match(/Uraian kelompok dari server/g)||[]).length,29);
 assert.deepEqual(data,before);
 assert.equal(voyagePages(data)[1].cargoMappingAcceptance.acceptedById,'admin-1');
 const config=voyageConfig(data);assert.equal(config.cargoMappingAcceptance,undefined);assert.equal(config.records[0].cargoMappingAcceptance,undefined);
});
test('accepted suggested and unresolved group metadata is hidden for every BL without modifying evidence',()=>{
 const data=sample(),group=data.groups[0],acceptance={basis:'TYPE_AND_COUNT',acceptedById:'admin-1',acceptedAt:'2026-11-16T00:00:00.000Z'};
 const cargo={containerType:'20FG',containerCount:2,description:'MUATAN',sourceWeight:'43210',sourceWeightUnit:'KG',containerNumbers:['C1','C2'],mappingStatus:'SUGGESTED'};
 group.cargoMappingAcceptance=acceptance;group.cargoGroups=[{...cargo,id:'accepted'}];
 const other={sender:'PENGIRIM LAIN',recipient:'PENERIMA LAIN',billNumbers:['BL-3'],cargoMappingAcceptance:null,rows:[{number:'OTHER',description:'Uraian server lain',cargoMappingAcceptance:acceptance}],cargoGroups:[{...cargo,id:'suggested',containerNumbers:['OTHER','OTHER-2'],cargoMappingAcceptance:acceptance},{...cargo,id:'unresolved',mappingStatus:'UNRESOLVED',containerNumbers:[]}]};
 data.groups.push(other);const before=structuredClone(data),html=printableVoyagePacking(data);
 assert.doesNotMatch(html,/Pencocokan diterima admin|Usulan berdasarkan tipe|Pemetaan kontainer belum tersedia|43210|OTHER-2|RINGKASAN MUATAN/);
 assert.match(html,/Uraian server lain/);assert.match(html,/PENGIRIM LAIN/);
 assert.deepEqual(data,before);
});
test('equipment type stays distinct from the real seal in voyage printing',()=>{const data=sample();data.groups[0].rows[0].containerType='20FG';const html=printableVoyagePacking(data);assert.match(html,/Tipe: 20FG/);assert.match(html,/class="seal">S1/);assert.doesNotMatch(html,/class="seal">20FG/);});
test('voyage print follows the photo bands, metadata and colon-separated container blocks',()=>{
 const data=sample();data.title='PACKING LIST KANTOR C';data.demurrageFrom='2026-11-11';
 const html=printableVoyagePacking(data);
 for(const text of ['Times New Roman','ETA TGL STORAGE','TGL DEMORAGE','JML CONT.','class="colon"','packing-columns'])assert(html.includes(text),text);
 assert.match(html,/NO\. BL: BL-1, BL-2/);assert.doesNotMatch(html,/<th>No\.|Page 1|border:1px solid/);
});
test('multi-B/L voyage has one document masthead above every group and continuation',()=>{
 const data=sample();data.title='PACKING LIST KANTOR C';data.departureDate='2026-10-02';data.demurrageFrom='2026-11-11';
 data.groups[0].rows=Array.from({length:30},(_,i)=>({number:'FIRST-'+i,seal:'SEAL-'+i,description:'Cargo '+i}));
 data.groups.push({sender:'SENDER TWO',recipient:'RECIPIENT TWO',billNumbers:['BL-3'],rows:[{number:'SECOND',quantity:4,unit:'DUS'}]});
 const html=printableVoyagePacking(data);
 for(const text of ['<h1>PACKING LIST KANTOR C</h1>','<dt>KAPAL</dt>','<dt>VOY</dt>','<dt>BERANGKAT</dt>','<dt>TIBA</dt>','ETA TGL STORAGE</dt>','TGL DEMORAGE</dt>','JML CONT.</dt>','JUMLAH KONT.: 3'])assert.equal(html.split(text).length-1,1,text);
 assert(html.indexOf('<h1>')<html.indexOf('<table'));assert.match(html,/SENDER TWO/);assert.match(html,/NO\. BL: BL-3/);assert.match(html,/class="no">30</);
 for(const [,header] of html.matchAll(/<thead>([\s\S]*?)<\/thead>/g))assert.doesNotMatch(header,/<h1|<dl|TGL DEMORAGE/);
});
test('routine voyage print omits automatic row provenance and fallback notices without mutating metadata',()=>{
 const data=sample(),row=data.groups[0].rows[0];row.sourceType='BL_MANUAL';row.sourceStatus='MANUAL_SELECTED';row.sourceWarnings=['Peringatan teknis sumber'];row.sources=[{name:'source-file.xlsx',billNumber:'BL-SUMBER'}];
 data.notice='Rekap dari B/L / manual';data.warnings=['B/L BL-1: PL mitra belum dikonfirmasi; gunakan B/L / manual sampai sumber diperiksa.','B/L BL-1, kontainer C1: PL mitra tersedia; B/L / manual dipilih secara eksplisit, bukan tambahan ke total PL.'];
 row.notes='Catatan <operasional>';const before=structuredClone(data),html=printableVoyagePacking(data);
 assert.doesNotMatch(html,/SUMBER:|B\/L \/ MANUAL|BL_MANUAL|MANUAL_SELECTED|manual|Peringatan teknis sumber|source-file|BL-SUMBER|PL mitra belum dikonfirmasi|dipilih secara eksplisit/i);
 assert.match(html,/Catatan &lt;operasional&gt;/);assert.match(html,/500 SAK/);assert.deepEqual(data,before);
 data.notes='Periksa manual <oleh petugas>';row.notes='Input manual disetujui pengguna';const withNotes=printableVoyagePacking(data);assert.match(withNotes,/Periksa manual &lt;oleh petugas&gt;/);assert.match(withNotes,/Input manual disetujui pengguna/);
});
test('print carries source and seal conflict warnings without replacing source identities',()=>{
 const data=sample();data.warnings=['Konflik segel S1 / S2 <periksa>','Periksa jumlah barang sebelum operasi'];data.groups[0].rows[0].sourceWarnings=['Konflik segel S1 / S2 <periksa>'];
 const html=printableVoyagePacking(data);assert.match(html,/Konflik segel S1 \/ S2 &lt;periksa&gt;/);assert.match(html,/Periksa jumlah barang sebelum operasi/);assert.equal(html.split('Konflik segel S1 / S2 &lt;periksa&gt;').length-1,1);
});
test('recipient header replaces repeated row names without dropping details or changing source data',()=>{
 const data=sample(),group=data.groups[0];group.recipient='TOKO UTAMA';
 group.rows[0].recipients=[{name:'  toko  utama ',quantity:0,unit:'DUS',address:'Gudang A',phone:'081',notes:'Tunggu bayar',instructions:'Pintu belakang'}];
 group.rows[1].recipients=[{name:'TOKO LAIN',quantity:2,unit:'SAK'}];
 group.rows[2].recipients=[{name:'TOKO UTAMA',quantity:1,unit:'DUS'},{name:'TOKO KEDUA',quantity:3,unit:'DUS'}];
 const before=structuredClone(data),html=printableVoyagePacking(data);
 assert.doesNotMatch(html,/toko  utama/);assert.equal((html.match(/TOKO UTAMA/g)||[]).length,2,'header plus explicit multi-recipient allocation');
 for(const value of ['TOKO LAIN','TOKO KEDUA','Gudang A','081','Tunggu bayar','Pintu belakang','0 DUS'])assert(html.includes(value));
 assert.deepEqual(data,before);
});
test('partner recipients and handling instructions appear in the main print with escaped provenance',()=>{
 const data=sample();data.groups[0].rows[0].sourceType='PARTNER_PL';data.groups[0].rows[0].recipients=[{name:'TOKO <A>',quantity:4,unit:'DUS',notes:'Tahan & tunggu bayar',address:'Alamat',phone:'Kontak'}];data.records[0].rows[0].sourceType='PARTNER_PL';
 data.groups[0].rows[0].recipients[0].instructions='Bongkar <pintu belakang>';
 const html=printableVoyagePacking(data);assert.match(html,/Bongkar &lt;pintu belakang&gt;/);assert.match(html,/TOKO &lt;A&gt;/);assert.match(html,/Tahan &amp; tunggu bayar/);assert.match(html,/4 DUS/);assert.equal(voyageConfig(data).rows[0].sourceType,'PARTNER_PL');assert.equal(voyageConfig(data).rows[0].recipients,undefined);
});
test('voyage output leaves absent optional data blank but retains explicit zero and container counts',()=>{const data=sample();data.groups[0].rows[1].recipients=[{name:'TOKO EMPTY',quantity:null,unit:null}];const html=printableVoyagePacking(data);assert.match(html,/A4 portrait/);assert.match(html,/table-header-group/);assert.match(html,/500 SAK/);assert.match(html,/JUMLAH KONT\.: 3/);assert.doesNotMatch(html,/belum dicatat|belum diisi|belum diketahui|—/i);assert.match(html,/TOKO EMPTY/);assert.match(html,/0 DUS/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);assert.equal((html.match(/class="no">1</g)||[]).length,1);assert.equal((html.match(/class="no">3</g)||[]).length,1);});
test('long groups continue with stable row numbers and selection-free editable config cannot change source seals',()=>{const data=sample();data.groups[0].rows=Array.from({length:30},(_,i)=>({number:'C'+i,seal:'S'+i}));const pages=voyagePages(data);assert.equal(pages.length,2);assert.equal(pages[1].offset,24);assert.match(printableVoyagePacking(data),/class="no">30</);const config=voyageConfig(sample());assert.equal(config.rows[0].seal,undefined);assert.equal(config.rows[0].number,undefined);assert.equal(config.rows[0].quantity,500);});
