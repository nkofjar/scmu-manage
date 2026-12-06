import test from 'node:test';import assert from 'node:assert/strict';import {printablePartnerSummary,summaryTotals} from './partnerSummaryPrint.mjs';
test('partner print uses photo structure without treating partner name as an invented sender or goods description',()=>{
 const data={sourceName:'PL source',header:{partnerName:'MITRA BUKAN PENGIRIM',billNumber:'BL-A, BL-B',demurrageDate:'tanggal belum pasti'},rows:[{containerNumber:'C1',sealNumber:'S1',recipients:['TOKO A'],quantities:[{unit:'DUS',quantity:null}],notes:'Asli'}],totals:[],sourceHeading:'Heading asli',notice:'Berdasarkan Packing List mitra',warnings:['Periksa <sumber>'],mappingWarning:'Belum dialokasi',reviewedByName:'Admin',reviewedAt:'2026-11-11',mode:'MANUAL'};
 const html=printablePartnerSummary(data);
 for(const value of ['PACKING LIST KANTOR C','Times New Roman','packing-columns','Heading asli','Periksa &lt;sumber&gt;','Belum dialokasi','Admin','tanggal belum pasti','— DUS'])assert(html.includes(value),value);
 assert.doesNotMatch(html,/Cara pencatatan|MANUAL|BL_MANUAL|MANUAL_SELECTED/);assert.equal(data.mode,'MANUAL');
 assert.match(html,/PENGIRIM: —/);assert.match(html,/PENERIMA: TOKO A/);assert.doesNotMatch(html,/PENGIRIM: MITRA|<th>No\.|<th>Catatan|Page 1/);
});
test('partner summary has one document masthead for multiple recipient groups',()=>{
 const data={header:{vesselName:'VESSEL',demurrageDate:'DATE'},rows:[{containerNumber:'FIRST',recipients:['Recipient A'],quantities:[{quantity:8,unit:'DUS'}]},{containerNumber:'SECOND',recipients:['Recipient B'],quantities:[{quantity:0,unit:'SAK'}]}],totals:[]};
 const html=printablePartnerSummary(data);
 assert.equal((html.match(/<h1>PACKING LIST KANTOR C<\/h1>/g)||[]).length,1);assert.equal((html.match(/<dt>KAPAL<\/dt>/g)||[]).length,1);
 for(const [,header] of html.matchAll(/<thead>([\s\S]*?)<\/thead>/g))assert.doesNotMatch(header,/<h1|<dl|TGL DEMORAGE/);
 for(const text of ['Recipient A','Recipient B','<b>FIRST</b>','<b>SECOND</b>','8 DUS','0 SAK'])assert(html.includes(text),text);
});
test('printed recipient cells contain names only without changing source or notes',()=>{
 const data={sourceName:'PL',header:{},rows:[{containerNumber:'C',sealNumber:'007',recipients:['NOVI JL HUSEIN PALELA DPN HOKY MART','HENDRIK DIANTAR KE SOTA HUB BPK HP 081234567890','FARID / PICE SIRY PORY – JLN. M. WIRATNO','ANNA-MARIA / JEAN - PAUL'],quantities:[{unit:'KOLI',quantity:8}],notes:'Catatan asli'}],totals:[{unit:'KOLI',quantity:8}]},before=structuredClone(data);
 const html=printablePartnerSummary(data);
 assert.match(html,/NOVI<\/p><p>HENDRIK<\/p><p>FARID \/ PICE SIRY PORY<\/p><p>ANNA-MARIA \/ JEAN - PAUL<\/p>/);
 assert.doesNotMatch(html,/HUSEIN|DIANTAR|WIRATNO|081234/);assert.match(html,/Catatan asli/);assert.deepEqual(data,before);
});
test('quick preview totals preserve zero, unknown counts and separate units',()=>{assert.deepEqual(summaryTotals([{quantities:[{unit:'KOLI',quantity:0},{unit:'DUS',quantity:''}]},{quantities:[{unit:'DUS',quantity:3}]}]),[{unit:'KOLI',quantity:0},{unit:'DUS',quantity:null}]);});
test('summary print has source-only status, no BL prerequisite and safe original names',()=>{const data={sourceName:'<img src=x onerror=alert(1)>.xlsx',header:{partnerName:'Mitra & A'},notice:'Berdasarkan Packing List mitra',rows:[{containerNumber:'C',sealNumber:'007',recipients:['<script>alert(1)</script>'],quantities:[{unit:'KOLI',quantity:0}],notes:'A&B'}],totals:[{unit:'KOLI',quantity:0}],reviewedByName:'Admin'};const html=printablePartnerSummary(data);assert.match(html,/A4 portrait/);assert.match(html,/Berdasarkan Packing List mitra/);assert.match(html,/0 KOLI/);assert.match(html,/Mitra &amp; A/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<img|<script>/);});
test('long recipient lists are split into continuation rows with quantities counted once',()=>{const recipients=Array.from({length:40},(_,i)=>'Recipient '+i+' '+'.'.repeat(100));const html=printablePartnerSummary({sourceName:'PL',header:{},notice:'SOURCE',rows:[{containerNumber:'C',recipients,quantities:[{unit:'KOLI',quantity:98}]}],totals:[{unit:'KOLI',quantity:98}]});assert.match(html,/lanj\./);assert.equal((html.match(/98 KOLI/g)||[]).length,2);assert(html.includes('Recipient 39'));assert.doesNotMatch(html,/<th[^>]*class="recipient"[^>]*>[^<]{500}/);});
