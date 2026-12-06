const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./billDriverOperations.test');
const dispatch=require('../src/services/driverDispatch');
const user={id:'staff',name:'Staff',role:'ADMIN'};
function assertPrintOnly(text){assert(!/Kategori muatan|Jenis perhitungan|Wilayah tarif|Berat aktual total|Biaya operasional:|Pendapatan jasa:|Upah:|IDR|600000\.00|123456\.00|123000\.00|999999\.00|888888\.00/i.test(text),'technical and monetary pricing blocks are not part of Surat Jalan Mobil');}
async function parse(bytes){const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;const pages=[];for(let n=1;n<=pdf.numPages;n++){const p=await pdf.getPage(n),content=await p.getTextContent();pages.push({width:p.view[2],height:p.view[3],text:content.items.map(i=>i.str).join(' '),items:content.items});}await pdf.cleanup();return pages;}
function setup(){const f=fixture();f.tx.company={findUnique:async({where})=>({id:where.id,name:'PT SARANA CIPTA MANDIRI UTAMA',address:'Alamat perusahaan sebenarnya',isInternal:true,isActive:true})};Object.assign(f.parent,{vesselName:'KM Actual',voyageNumber:'V-07'});Object.assign(f.work,{recordingPolicy:'POST_DELIVERY',status:'VERIFIED',receivedDate:'2026-01-03',taskDate:'2026-01-02',deliveries:[{id:'first',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',recipient:'Penerima Satu',destination:'Gudang Satu',receivedDate:'2026-01-02',receiptReference:'REC-001',evidenceFileIds:['own'],items:[{owner:'Owner Satu',collyCount:2,collyType:'SAK',goodsType:'Beras Satu',packageWeightKg:25},{owner:'Owner Dua',collyCount:3,collyType:'DRUM',goodsType:'Minyak Dua'}]},{id:'second',billId:'a',containerNumber:'C1',containerKey:'C1',size:'20',recipient:'Penerima Dua',destination:'Gudang Dua',receivedDate:'2026-01-03',receiptReference:'REC-002',evidenceFileIds:['own'],items:[{owner:'Owner Tiga',collyCount:4,collyType:'BOX',goodsType:'Barang Tiga'}]}]});return f;}
test('new BONRATE is a landscape six-column nota with actual snapshot header and all child items',async()=>{
 const f=setup(),saved=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a','work-a'),pages=await parse(dispatch.pdf(saved));
 assert.equal(pages.length,1);assert(pages[0].width>pages[0].height,'BONRATE must be landscape');const text=pages.map(p=>p.text).join(' ');
 for(const s of ['JASA PENGURUSAN TRANSPORTASI (JPT)','PT SARANA CIPTA MANDIRI UTAMA','Alamat perusahaan sebenarnya','SURAT JALAN MOBIL','BONRATE RB','No. Auto','PA123','EX KM','KM Actual','V-07','Nomor',saved.number,'Dari','Port','Ke','Gudang Satu','Gudang Dua','No.','Merk & Nomor','Banyaknya','Colli','Jenis Colli','Jenis Barang','Tanda Terima','Owner Satu','Owner Dua','Owner Tiga','Penerima Satu','Penerima Dua','2026-01-02','2026-01-03','REC-001','REC-002','25 kg/kemasan','Jumlah','9','Pengemudi','Driver','Gudang / Penerima','Catatan','Dengan diterimanya Surat Jalan Mobil ini, Sopir harus','bertanggung jawab atas muatan yang diangkutnya.'])assert(text.includes(s),s);
 for(const s of ['Beras Satu','Minyak Dua','Barang Tiga'])assert.equal(text.split(s).length-1,1,s+' printed once');
 assert(text.includes('PT. SBN'),'approved carrier signature');for(const s of ['Bulog','undefined','null'])assert(!text.includes(s),s+' must not be invented');
 const stored=dispatch.pdf(saved);f.tx.company.findUnique=async()=>{throw Error('No current masters on reprint');};f.work.driverName='Changed';const repeated=await dispatch.getBill(f.tx,'a','work-a',saved.id);assert.deepEqual(dispatch.pdf(repeated),stored);assert.equal(f.writes.length,0);
});
test('long BONRATE cargo paginates with repeated masthead and table, complete text and no clipping or empty trailing pages',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();const snapshot={...f.work,documentType:'BONRATE',number:'SJ-PAGINATION',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Actual Company'},items:[]};
 snapshot.deliveries=Array.from({length:24},(_,n)=>({...f.work.deliveries[0],recipient:`Recipient ${n}`,destination:`Destination ${n}`,items:[{owner:`OWNER-${n}`,collyCount:n+1,collyType:'SAK',goodsType:n===3?'LONGSTART '+('Long goods description '.repeat(220))+'LONGEND':`GOODS-${n}`}]}));
 const pages=await parse(await renderBonratePdf(snapshot));assert(pages.length>1,'must actually exercise multiple pages');assert(pages.length<20,'must not produce runaway blank pages');const text=pages.map(p=>p.text).join(' ');
 for(let n=0;n<24;n++)assert(text.includes(`OWNER-${n}`),`missing child ${n}`);for(const s of ['LONGSTART','LONGEND','GOODS-23','Jumlah 300 Colli','Pengemudi'])assert(text.includes(s),s);
 assert(pages[pages.length-1].text.includes('GOODS-23'),'final cargo row stays with closing signatures, not a header-only trailing sheet');
 for(const [index,page]of pages.entries()){
  assert(page.width>page.height);for(const s of ['JASA PENGURUSAN TRANSPORTASI (JPT)','SURAT JALAN MOBIL','Merk & Nomor','Tanda Terima'])assert(page.text.includes(s),`header missing page ${index+1}: ${s}`);
  assert(page.items.length>30,'no empty trailing page');
  for(const item of page.items.filter(i=>i.str.trim())){assert(item.transform[4]>=30,'text outside left margin');assert(item.transform[4]+item.width<=page.width-28,`text outside right margin: ${item.str}`);assert(item.transform[5]>=28,`text below page: ${item.str}`);assert(item.transform[5]+item.height<=page.height-25,`text above page: ${item.str}`);}
 }
});
test('incomplete colly is never reported as a numeric complete total and long unbroken values stay inside cells',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup(),snapshot={...f.work,documentType:'BONRATE',number:'SJ-EDGE',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Company Actual'},instructions:'INSTRUCTIONSTART '+('long instruction '.repeat(120))+' INSTRUCTIONEND'};
 snapshot.deliveries[0].items[0].collyCount=null;snapshot.deliveries[0].items[0].owner='MARKSTART'+('A'.repeat(260))+'MARKEND';
 const pages=await parse(await renderBonratePdf(snapshot)),text=pages.map(p=>p.text).join(' ');assert(text.includes('Belum lengkap'));assert(!text.includes('Jumlah 7 Colli'));for(const s of ['MARKSTART','MARKEND','INSTRUCTIONSTART','INSTRUCTIONEND'])assert(text.replace(/\s/g,'').includes(s),s);
 for(const page of pages)for(const item of page.items.filter(i=>i.str.trim())){assert(item.transform[4]>=30);assert(item.transform[4]+item.width<=page.width-28);assert(item.transform[5]>=28);}
});
test('long company signature labels reserve handwriting space below their complete wrapped text',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup(),name=('Nama Perusahaan Resmi '.repeat(10)).trim(),snapshot={...f.work,number:'SJ-LONG-COMPANY',createdAt:'2026-01-03T00:00:00.000Z',company:{name},deliveries:[f.work.deliveries[0]]};
 const pages=await parse(await renderBonratePdf(snapshot));
 // Below the table, every wrapped company label must remain above its signature line.
 const last=pages[pages.length-1],driver=last.items.find(i=>i.str==='Driver');assert(driver,'driver below the shared signature baseline');
 const labelLines=last.items.filter(i=>i.transform[4]>last.width*0.64&&i.transform[5]<200&&/Nama|Perusahaan|Resmi/.test(i.str));assert(labelLines.length>4,'exercise tall signature label');
 assert(labelLines.every(i=>i.transform[5]>driver.transform[5]+35),'company label must be above the blank signing area');
});
test('fresh legacy wage print omits pricing while retaining saved wages and immutable archive bytes',async()=>{
 const f=setup();
 Object.assign(f.work,{rateType:'TONASE',wageUnit:'SAK',tariffRegion:'Semangga',wageSnapshot:{pricingStatus:'PRICED',pricingSource:'SHIPPING_ROUTE',unit:'SAK',quantity:'20',unitPrice:'30000.00',amount:'600000.00',currency:'IDR'}});
 const saved=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a','work-a');
 assert.equal(saved.wageUnit,'SAK');
 const bytes=dispatch.pdf(saved),pages=await parse(bytes),text=pages.map(p=>p.text).join(' ');
 assertPrintOnly(text);assert.equal(saved.wageSnapshot.amount,'600000.00');
 f.work.wageSnapshot.amount='1.00';
 const repeated=await dispatch.getBill(f.tx,'a','work-a',saved.id);
 assert.deepEqual(dispatch.pdf(repeated),bytes);assert.equal(repeated.wageSnapshot.amount,'600000.00');
});
test('fresh company revenue print hides technical pricing without changing saved revenue or immutable bytes',async()=>{
 const f=setup();f.work.deliveries=[{...f.work.deliveries[0],receivedDate:f.work.receivedDate,items:[f.work.deliveries[0].items[0]]}];
 Object.assign(f.work,{economicPurpose:'COMPANY_REVENUE',rateType:'TONASE',wageUnit:'SAK',tariffRegion:'Semangga',revenueSnapshot:{pricingStatus:'PRICED',pricingSource:'SHIPPING_ROUTE',unit:'SAK',quantity:'20',unitPrice:'30000.00',amount:'600000.00',currency:'IDR'}});
 const saved=await require('./helpers/driverDispatchHistory').archiveCurrent(dispatch,f.tx,user,f.parent,'a','work-a');
 assert.equal(saved.economicPurpose,'COMPANY_REVENUE');assert.equal(saved.revenueSnapshot.amount,'600000.00');
 const bytes=dispatch.pdf(saved),pages=await parse(bytes),text=pages.map(p=>p.text).join(' ');
 assertPrintOnly(text);
 assert.equal(pages.length,1);assert(pages[0].width>pages[0].height);
 for(const item of pages[0].items.filter(i=>i.str.trim())){assert(item.transform[4]>=30);assert(item.transform[4]+item.width<=pages[0].width-28);assert(item.transform[5]>=28);}
 f.work.revenueSnapshot.amount='1.00';f.work.driverName='Changed after issuance';
 f.tx.company.findUnique=async()=>{throw Error('No current masters on revenue reprint');};
 const repeated=await dispatch.getBill(f.tx,'a','work-a',saved.id);
 assert.deepEqual(dispatch.pdf(repeated),bytes);assert.equal(repeated.revenueSnapshot.amount,'600000.00');assert.equal(f.writes.length,0);
});
test('fresh unmarked legacy print omits wage and revenue blocks without reclassifying either snapshot',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 const legacy={...f.work,number:'SJ-LEGACY-WAGE',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Legacy Company'},deliveries:[f.work.deliveries[0]],wageSnapshot:{pricingStatus:'PRICED',quantity:'2',unit:'RIT',unitPrice:'125000.00',amount:'250000.00'},revenueSnapshot:{pricingStatus:'PRICED',quantity:'1',unit:'RIT',unitPrice:'999999.00',amount:'999999.00'}};
 const before=structuredClone(legacy),text=(await parse(await renderBonratePdf(legacy))).map(p=>p.text).join(' ');
 assertPrintOnly(text);assert(!text.includes('250000.00'));assert.deepEqual(legacy,before);
 delete legacy.wageSnapshot;
 const withoutPricing=(await parse(await renderBonratePdf(legacy))).map(p=>p.text).join(' ');
 assert(!/Jenis perhitungan|Pendapatan jasa|Upah:/.test(withoutPricing),'unmarked historical document without wages gains no pricing block');
});
test('explicit company revenue never falls back to wage amounts when service pricing is missing or unpriced',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 for(const revenueSnapshot of [undefined,{pricingStatus:'UNPRICED',quantity:'0',unit:'TON',unitPrice:'0.00',amount:'0.00'}]){
  const snapshot={...f.work,economicPurpose:'COMPANY_REVENUE',number:'SJ-UNPRICED-REVENUE',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Company'},deliveries:[f.work.deliveries[0]],revenueSnapshot,wageSnapshot:{pricingStatus:'PRICED',quantity:'1',unit:'RIT',unitPrice:'999999.00',amount:'999999.00'}};
  const text=(await parse(await renderBonratePdf(snapshot))).map(p=>p.text).join(' ');
  assertPrintOnly(text);
  assert(!/upah|999999|IDR 0/i.test(text),'unknown company revenue is neither legacy wages nor zero');
 }
});
test('photo-style surat jalan places number centrally, route at right and four signing spaces below a spacious cargo table',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup(),snapshot={...f.work,number:'SJ-PHOTO-001',createdAt:'2026-01-03T00:00:00.000Z',origin:'Pelabuhan Uji',company:{name:'PT SARANA CIPTA MANDIRI UTAMA',address:'Alamat master'},deliveries:[f.work.deliveries[0]]};
 const pages=await parse(await renderBonratePdf(snapshot));assert.equal(pages.length,1);const page=pages[0],find=s=>page.items.find(i=>i.str.includes(s));
 const auto=find('No. Auto:'),from=find('Dari:'),to=find('Ke:'),number=find('Nomor:'),total=find('Jumlah'),goods=find('Beras Satu');
 assert(from.transform[4]>page.width/2,'origin is in the right header like the paper form');assert(to.transform[4]>page.width/2);
 assert(Math.abs((number.transform[4]+number.width/2)-page.width/2)<3,'document number centered under title');
 assert(auto.transform[5]<number.transform[5],'identity fields below centered number');
 assert(goods.transform[5]-total.transform[5]>100,'short cargo leaves ruled handwriting space');
 for(const s of ['Pengemudi','PT. SBN','Gudang / Penerima','JPT. PT SARANA CIPTA MANDIRI UTAMA','Tanggal: 2026-01-03'])assert(page.text.includes(s),s);
 const signatures=['Pengemudi','PT. SBN','Gudang / Penerima','JPT. PT'].map(find);assert(signatures.every(i=>Math.abs(i.transform[5]-signatures[0].transform[5])<1),'four aligned signing labels');
 assert(!page.text.includes('Pengangkut'),'replace generic carrier signing label');
 snapshot.vehicleCompanyName='Stored carrier identity';const before=structuredClone(snapshot),withCarrier=(await parse(await renderBonratePdf(snapshot))).map(p=>p.text).join(' ');
 assert(withCarrier.includes('PT. SBN'));assert(!withCarrier.includes('Stored carrier identity'),'print-specific signing label does not replace the stored carrier');assert.deepEqual(snapshot,before);
});
test('fresh operational expense print omits technical blocks while preserving all pricing snapshots',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 for(const expenseSnapshot of [undefined,{pricingStatus:'UNPRICED',amount:null},{pricingStatus:'PRICED',unit:'RIT',quantity:'1',unitPrice:'123456.00',amount:'123456.00'}]){
  const snapshot={...f.work,economicPurpose:'OPERATIONAL_EXPENSE',cargoCategory:'MIXED',tariffRegion:'TECHNICAL-REGION',actualWeightKg:'765432',number:'SJ-EXPENSE',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Company'},deliveries:[f.work.deliveries[0]],expenseSnapshot,revenueSnapshot:{pricingStatus:'PRICED',amount:'888888.00'},wageSnapshot:{pricingStatus:'PRICED',amount:'999999.00'}};
  const before=structuredClone(snapshot),pages=await parse(await renderBonratePdf(snapshot)),text=pages.map(p=>p.text).join(' ');
  assertPrintOnly(text);assert(!/TECHNICAL-REGION|765432/.test(text),'technical values also stay off the printed face');
  assert.deepEqual(snapshot,before);for(const page of pages)for(const item of page.items.filter(i=>i.str.trim())){assert(item.transform[4]>=30);assert(item.transform[4]+item.width<=page.width-28);assert(item.transform[5]>=28);}
 }
});
test('selected containers print number size and seal independently of handovers without duplicating cargo or expense',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 const snapshot={...f.work,number:'SJ-SELECTED-CONTAINERS',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Company'},economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{pricingStatus:'PRICED',quantity:'1',unit:'RIT',unitPrice:'123000.00',amount:'123000.00'},containerNumbers:['C1','C2'],containers:[{containerNumber:'C2',size:'40',seal:'SEAL-TWO'},{containerNumber:'C1',size:'20',seal:'SEAL-ONE'},{containerNumber:'C3',size:'45',seal:'UNSELECTED-SEAL'}],deliveries:[{...f.work.deliveries[0],items:[f.work.deliveries[0].items[0]]}]};
 const before=structuredClone(snapshot),pages=await parse(await renderBonratePdf(snapshot)),text=pages.map(p=>p.text).join(' ');
 for(const s of ['Kontainer: C1 | Ukuran (ft): 20 | Seal: SEAL-ONE','Kontainer: C2 | Ukuran (ft): 40 | Seal: SEAL-TWO'])assert(text.includes(s),`missing selected identity: ${s}`);
 assertPrintOnly(text);for(const s of ['Penerima Satu','REC-001','Beras Satu','Jumlah 2 Colli'])assert.equal(text.split(s).length-1,1,`${s} printed once`);
 assert(!/C3|UNSELECTED-SEAL|Belum lengkap/.test(text),'unselected containers and fabricated cargo must not appear');
 assert.deepEqual(snapshot,before,'printing must not fabricate handovers or mutate selection');
 assert.equal(pages.length,1,'short selected-container expense stays on one sheet');
 for(const item of pages[0].items.filter(i=>i.str.trim())){assert(item.transform[4]>=30);assert(item.transform[4]+item.width<=pages[0].width-28);assert(item.transform[5]>=28);}
});
test('number-only selections use primary saved metadata without borrowing it for other containers',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 const snapshot={...f.work,number:'SJ-NUMBERS-ONLY',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Company'},containerNumber:'C1',size:'20',seal:'PRIMARY-SEAL',containerNumbers:['C1','C2'],deliveries:[f.work.deliveries[0]]};
 delete snapshot.containers;
 const text=(await parse(await renderBonratePdf(snapshot))).map(p=>p.text).join(' ');
 assert(text.includes('Kontainer: C1 | Ukuran (ft): 20 | Seal: PRIMARY-SEAL'));
 assert(text.includes('Kontainer: C2 | Ukuran (ft): | Seal:'),'missing secondary metadata remains blank');
 assert.equal(text.split('PRIMARY-SEAL').length-1,1,'primary metadata is not copied to C2');
});
test('container-object selections print without handovers while absent selections keep the legacy cargo output',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 const snapshot={...f.work,number:'SJ-OBJECTS-ONLY',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'Company'},containers:[{number:'C1',size:'20',seal:'ONE'},{number:'C2',size:'40',seal:'TWO'}],deliveries:[f.work.deliveries[0]]};
 delete snapshot.containerNumbers;
 const selected=(await parse(await renderBonratePdf(snapshot))).map(p=>p.text).join(' ');
 for(const s of ['Kontainer: C1 | Ukuran (ft): 20 | Seal: ONE','Kontainer: C2 | Ukuran (ft): 40 | Seal: TWO','Jumlah 5 Colli'])assert(selected.includes(s),s);
 delete snapshot.containers;
 const legacy=(await parse(await renderBonratePdf(snapshot))).map(p=>p.text).join(' ');
 assert(!legacy.includes('Kontainer:'),'no new selection block for legacy snapshots');
 for(const s of ['C1','Owner Satu','Owner Dua','REC-001','Jumlah 5 Colli'])assert(legacy.includes(s),s);
});
test('long selected-container lists paginate every identity without printing work expenses',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),f=setup();
 const containers=Array.from({length:40},(_,n)=>({number:`SELECTED-${n+1}`,size:n%2?'40':'20',seal:`SEAL-${n+1}`}));
 const snapshot={...f.work,number:'SJ-LONG-SELECTION',createdAt:'2026-01-03T00:00:00.000Z',company:{name:'PT SARANA CIPTA MANDIRI UTAMA',address:'Alamat perusahaan uji'},economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:{pricingStatus:'PRICED',quantity:'1',unit:'RIT',unitPrice:'123000.00',amount:'123000.00'},containerNumbers:containers.map(c=>c.number),containers,deliveries:[f.work.deliveries[0]]};
 const pages=await parse(await renderBonratePdf(snapshot)),text=pages.map(p=>p.text).join(' ');
 assert(pages.length>1&&pages.length<10,'exercise bounded selection pagination');
 for(const c of containers)assert.equal(text.split(`Kontainer: ${c.number} | Ukuran (ft): ${c.size} | Seal: ${c.seal}`).length-1,1,`${c.number} printed once`);
 assertPrintOnly(text);
 for(const s of ['Beras Satu','Minyak Dua','Jumlah 5 Colli'])assert.equal(text.split(s).length-1,1,s);
 assert.equal(text.split('REC-001').length-1,2,'receipt remains on its two real item rows');
 assert(pages.at(-1).text.includes('Minyak Dua'),'final recorded cargo stays with total and signatures after a long selected-container list');
 snapshot.deliveries[0].items=[snapshot.deliveries[0].items[0]];
 const singleRowPages=await parse(await renderBonratePdf(snapshot));assert(singleRowPages.at(-1).text.includes('Beras Satu'),'a single final cargo row also stays with closing signatures');
 for(const page of pages)for(const item of page.items.filter(i=>i.str.trim())){assert(item.transform[4]>=30);assert(item.transform[4]+item.width<=page.width-28);assert(item.transform[5]>=28);}
});
test('confirmed SCMU artwork prints as black ink on a white logo tile for every paper color and continuation page',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),{createCanvas}=require('@napi-rs/canvas'),{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const containers=Array.from({length:40},(_,n)=>({number:`MARK-${n+1}`,size:'20',seal:`SEAL-${n+1}`}));
 for(const paperColor of ['WHITE','PINK','LIGHT_BLUE']){
  const f=setup(),snapshot={...f.work,number:'SJ-MONOCHROME',createdAt:'2026-01-03T00:00:00.000Z',paperColor,company:{name:'PT SCMU'},containerNumbers:containers.map(c=>c.number),containers,deliveries:[f.work.deliveries[0]]};
  const loading=getDocument({data:new Uint8Array(await renderBonratePdf(snapshot)),useSystemFonts:true});
  try{const pdf=await loading.promise;assert(pdf.numPages>1);
   for(let n=1;n<=pdf.numPages;n++){
    const page=await pdf.getPage(n),scale=3,viewport=page.getViewport({scale}),canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height)),context=canvas.getContext('2d');
    await page.render({canvasContext:context,viewport}).promise;
    const tile=context.getImageData(30*scale,30*scale,Math.floor(760/900*32*scale),32*scale),pixels=tile.data;let ink=0,white=0;
    for(let p=0;p<pixels.length;p+=4){assert.equal(pixels[p],pixels[p+1],'logo has no colored ink');assert.equal(pixels[p+1],pixels[p+2],'logo has no colored ink');if(pixels[p]<100)ink++;if(pixels[p]>245)white++;}
    assert(ink/pixels.length*4>0.1,'existing emblem and lettering must not disappear');assert(white/pixels.length*4>0.45,'white negative space, not the old black image background');
    assertPrintOnly((await page.getTextContent()).items.map(i=>i.str).join(' '));
   }
  }finally{await loading.destroy();}
 }
});
module.exports={parse,setup};
