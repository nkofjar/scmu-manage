const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {setup}=require('./bonratePdf.test');
const {setup:legacySetup}=require('./driverDispatch.test');
const dispatch=require('../src/services/driverDispatch');
const user={id:'staff',role:'ADMIN'};
const body={version:1,documentType:'BONRATE'};
const palette={PINK:[232,194,201],WHITE:[255,255,255],LIGHT_BLUE:[222,238,248]};
async function raster(bytes){
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),{createCanvas}=require('@napi-rs/canvas');
 const pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise,pages=[];
 for(let n=1;n<=pdf.numPages;n++){
  const page=await pdf.getPage(n),viewport=page.getViewport({scale:1}),canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height)),ctx=canvas.getContext('2d');
  await page.render({canvasContext:ctx,viewport}).promise;
  const content=await page.getTextContent(),rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;let blackPixels=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]===0&&rgba[i+1]===0&&rgba[i+2]===0)blackPixels++;
  pages.push({width:viewport.width,height:viewport.height,text:content.items.map(i=>i.str).join(' '),items:content.items,blackPixels,pixel:[...ctx.getImageData(2,2,1,1).data].slice(0,3),png:canvas.toBuffer('image/png')});
 }
 await pdf.cleanup();return pages;
}
function sample(long=false){return {number:'SJ-NOTA-2026',createdAt:'2026-01-03T00:00:00.000Z',receivedDate:'2026-01-03',company:{name:'PT SARANA CIPTA MANDIRI UTAMA'},rateType:'RB',vehicleNumber:'PA 1234 AA',vesselName:'KM Actual',origin:'Pelabuhan Merauke',driverName:'Sopir Tersimpan',deliveries:Array.from({length:long?18:1},(_,n)=>({recipient:`Penerima ${n}`,destination:`Gudang ${n}`,receivedDate:'2026-01-03',receiptReference:`REC-${n}`,items:[{owner:`OWNER-${n}`,collyCount:n+1,collyType:'SAK',goodsType:n===3?'LONGSTART '+('Barang panjang '.repeat(180))+' LONGEND':`GOODS-${n}`}]}))};}
test('three paper colors fill every A5 landscape page with complete nota cargo and black text',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf');
 for(const paperColor of Object.keys(palette))for(const long of [false,true]){
  const pages=await raster(await renderBonratePdf({...sample(long),paperColor})),text=pages.map(p=>p.text).join(' ');
  assert(long?pages.length>1:pages.length===1,'short nota fits one sheet; long nota continues');
  for(const p of pages){assert(Math.abs(p.width-595.28)<1&&Math.abs(p.height-419.53)<2,'A5 landscape dimensions');assert.deepEqual(p.pixel,palette[paperColor]);assert(p.blackPixels>50,'black ink remains visible on each paper stock');for(const item of p.items.filter(i=>i.str.trim())){assert(item.transform[4]>=29);assert(item.transform[4]+item.width<=p.width-28);assert(item.transform[5]>=28);}for(const heading of ['SURAT JALAN MOBIL','MERAUKE - PAPUA','Merk & Nomor','Tanda Terima'])assert(p.text.includes(heading),heading);}
  for(let n=0;n<(long?18:1);n++)assert.equal((text.match(new RegExp(`GOODS-${n}(?![0-9])`,'g'))||[]).length,n===3?0:1);
  assert(text.includes(long?'Jumlah 171 Colli':'Jumlah 1 Colli'));if(long){assert(text.includes('LONGSTART')&&text.includes('LONGEND'));assert(pages.at(-1).text.includes('GOODS-17'));}
  for(const label of ['Pengemudi','PT. SBN','Gudang / Penerima','JPT. PT SARANA CIPTA MANDIRI UTAMA'])assert(text.includes(label),label);
  assert(!text.includes('Pengangkut'),'Retired carrier signature label stays absent');
 }
});
test('SCMU nota embeds its real existing company logo asset',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf'),bytes=await renderBonratePdf(sample());
 assert(bytes.includes(Buffer.from('/Subtype /Image')),'actual logo image is embedded');
});
test('SCMU abbreviation also prints the real top-left logo on every paper color',async()=>{
 const {renderBonratePdf}=require('../src/services/bonratePdf');
 for(const paperColor of Object.keys(palette)){
  const bytes=await renderBonratePdf({...sample(),company:{name:'SCMU'},paperColor});
  assert(bytes.includes(Buffer.from('/Subtype /Image')),'SCMU short company name must not suppress the logo');
 }
});
module.exports={raster,sample,palette};
test('current BONRATE prints selected colors without persisting snapshots',async()=>{
 for(const paperColor of ['PINK','WHITE','LIGHT_BLUE']){const f=setup(),before=structuredClone(f.parent),printed=await dispatch.printBill(f.tx,user,'a','work-a',{version:1,paperColor});assert.equal(printed.snapshot.paperColor,paperColor);assert.equal(f.work.paperColor,undefined);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);}
});
test('historical colorless BONRATE returns exact original bytes despite a newly requested paper color',async()=>{
 const f=setup(),bytes=Buffer.from('%PDF-historical-original-immutable'),old={id:'historical',documentType:'BONRATE',workId:'work-a',billId:'a',evidenceFileIds:[],pdfBase64:bytes.toString('base64'),pdfSha256:createHash('sha256').update(bytes).digest('hex')};
 f.work.dispatches=[old];f.work.status='CANCELLED';f.parent.archivedAt=new Date();f.tx.company={findUnique:async()=>{throw Error('no mutable masters');}};
 for(const paperColor of ['PINK','WHITE','LIGHT_BLUE']){
  const saved=await dispatch.getBill(f.tx,'a','work-a',old.id);assert.deepEqual(saved,old);assert.deepEqual(dispatch.pdf(saved),bytes);assert(!Object.hasOwn(saved,'paperColor'));
 }
 assert.equal(f.writes.length,0);assert.throws(()=>dispatch.pdf({...old,pdfBase64:Buffer.from('tampered').toString('base64')}),e=>e.status===409);
});
test('retired non-BONRATE issuance cannot persist paper color snapshots',async()=>{
 const f=legacySetup();await assert.rejects(dispatch.issueBill(f.tx,user,'a','work-a',{version:1,documentType:'DELIVERY_NOTE',confirmed:true,paperColor:'WHITE'}),e=>e.status===410);assert.equal(f.writes.length,0);
});
test('paper color rejects every malformed present value before bill or journey database access',async()=>{
 for(const paperColor of ['RED','pink','',null,1,{},[]])for(const scope of ['bill','journey']){
  let reads=0;const tx=new Proxy({},{get(){reads++;throw Error('database must not be consulted');}});
  await assert.rejects(scope==='bill'?dispatch.printBill(tx,user,'a','work-a',{...body,paperColor}):dispatch.printJourney(tx,user,'j','work-a',{...body,paperColor}),e=>e.status===422&&/warna/i.test(e.message));
  assert.equal(reads,0);
 }
});
