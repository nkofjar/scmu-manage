const test=require('node:test'),assert=require('node:assert/strict');
let service={};try{service=require('../src/services/journeyBillRecap');}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;}
const {fixture}=require('./helpers/journeyBillRecapFixture');
test('authoritative recap counts physical containers and unique approved actual transactions, not proposals or book nominal',()=>{
 assert.equal(typeof service.compute,'function');const {row,charges}=fixture(),before=JSON.stringify({row,charges});
 const recap=service.compute(row,[...charges,charges[0]]);
 assert.equal(recap.bills.length,3);assert.equal(recap.bills[0].shipperName,'Sender a');assert.equal(recap.bills[0].cargo,'Rice a');assert.equal(recap.bills[0].recordedAmount,'999999.00');
 assert.deepEqual(recap.totals.containers,{twenty:1,forty:1,other:0,total:2});
 assert.deepEqual(recap.charges.find(c=>c.id==='r').billIds,['a','b']);assert.equal(recap.charges.length,5);
 assert.equal(recap.financials[0].income,'100.10');assert.equal(recap.financials[0].cost,'25.05');assert.equal(recap.financials[0].difference,'75.05');assert.equal(recap.financials[0].profit,null);assert.equal(recap.financials[0].status,'PROVISIONAL');assert(recap.financials[0].missingIncomeJobIds.includes('other'));
 assert.equal(JSON.stringify({row,charges}),before);
});
test('archived records remain readable; trash, absent actual values, explicit zero and currency separation remain honest',()=>{
 const {row,charges}=fixture();row.archivedAt=new Date();row.bills[2].job.currency='USD';charges.push({id:'zero',jobId:'other',kind:'REVENUE',status:'APPROVED',actualAmount:'0',estimatedAmount:'555'});
 const result=service.compute(row,charges);assert.equal(result.journey.archived,true);assert.equal(result.financials.find(f=>f.currency==='USD').income,'0.00');assert.equal(result.financials.find(f=>f.currency==='USD').cost,null);assert.equal(result.financials.find(f=>f.currency==='USD').difference,null);
 charges[0].actualAmount=null;assert.equal(service.compute(row,charges).financials.find(f=>f.currency==='IDR').income,null);
 row.deletedAt=new Date();assert.throws(()=>service.compute(row,charges),e=>e.status===404);
});
test('unknown currency transactions remain visible but never aggregate into a monetary total',()=>{
 const {row,charges}=fixture();row.bills.forEach(b=>b.job.currency=null);row.sharedJob.currency=null;
 const result=service.compute(row,charges);assert.equal(result.financials[0].income,null);assert.equal(result.financials[0].cost,null);assert.equal(result.financials[0].difference,null);assert.equal(result.charges.find(c=>c.id==='r').actualAmount,'100.10');
});
test('shared physical containers with contradictory sizes stay unknown, even across repeated B/L references',()=>{
 const {row,charges}=fixture();row.bills[1].registerData.containers[0].size='40';row.bills.push({...row.bills[0],id:'alias'});
 const recap=service.compute(row,charges);assert.deepEqual(recap.totals.containers,{twenty:0,forty:1,other:1,total:2});
 assert.equal(recap.charges.filter(c=>c.id==='r').length,1);assert.equal(recap.financials[0].income,'100.10');
});
test('per-B/L recap includes only its own job and excludes unallocated journey shared costs',async()=>{
 const {row,charges}=fixture(),result=service.compute(row,charges,'a');
 assert.deepEqual(result.bills.map(b=>b.id),['a']);assert.equal(result.billId,'a');
 assert.equal(result.financials[0].income,'100.10');assert.equal(result.financials[0].cost,null);assert.equal(result.legacySharedCosts.find(c=>c.id==='c').actualAmount,'20.05');
 assert(!result.charges.some(c=>c.id==='shared'||c.jobId==='other'));
 assert.deepEqual(result.charges.find(c=>c.id==='r').billIds,['a']);
 assert(result.notes.some(n=>n.includes('tidak dialokasikan')));
 assert.throws(()=>service.compute(row,charges,'trash'),e=>e.status===404);
 assert.throws(()=>service.compute(row,charges,'missing'),e=>e.status===404);
 for(const invalid of ['',[],{}])assert.throws(()=>service.compute(row,charges,invalid),e=>e.status===422);
 const book=new(require('exceljs').Workbook)();await book.xlsx.load(await service.workbook(result));
 assert.equal(book.getWorksheet('B-L').rowCount,2);assert.equal(book.getWorksheet('B-L').getRow(2).getCell(2).value,'A');
});
test('exact snapshot B/L ownership isolates sibling costs on the same job and keeps unallocated history separate',()=>{
 const {row,charges}=fixture();
 charges.push({id:'own',jobId:'job',kind:'COST',status:'APPROVED',actualAmount:'11.10',estimatedAmount:'11.10',tariffSnapshot:{billId:'a',approvalPolicy:'NONE'}},{id:'sibling',jobId:'job',kind:'COST',status:'APPROVED',actualAmount:'22.20',estimatedAmount:'22.20',tariffSnapshot:{billId:'b',approvalPolicy:'NONE'}},{id:'payroll',jobId:'job',kind:'COST',status:'APPROVED',actualAmount:'3.00',estimatedAmount:'3.00',tariffSnapshot:{driverPayrollSnapshot:{id:'payroll'}}});
 const single=service.compute(row,[...charges,charges[1]],'a');
 assert(!single.charges.some(c=>c.id==='sibling'||c.id==='c'));assert.equal(single.financials[0].cost,'14.10');
 assert.deepEqual(single.charges.find(c=>c.id==='own').billIds,['a']);assert.deepEqual(single.legacySharedCosts.map(c=>c.id),['c']);
 assert(single.charges.some(c=>c.id==='payroll'),'historical payroll remains in general financials');
 const ship=service.compute(row,[...charges,charges[1]]);
 assert.deepEqual(ship.charges.find(c=>c.id==='sibling').billIds,['b']);assert.deepEqual(ship.charges.find(c=>c.id==='c').billIds,[]);
 assert.equal(ship.charges.filter(c=>c.id==='c').length,1);assert.deepEqual(ship.legacySharedCosts.map(c=>c.id),['c','shared','proposed']);
 assert.equal(ship.financials[0].cost,'61.35');assert.equal(ship.financials[0].income,'100.10');
});
test('operational consolidation follows exact B/L rows, excludes shared and payroll, and preserves unresolved bonrates',()=>{
 const {row,charges}=fixture(),charge=(id,billId,value,status='APPROVED',snapshot={})=>({id,jobId:'job',kind:'COST',description:id,status,actualAmount:value,estimatedAmount:value,tariffSnapshot:{billId,approvalPolicy:'NONE',...snapshot}});
 charges.push(charge('own','a','11.10'),charge('sibling','b','22.20'),charge('old-pending','a','80','PROPOSED',{approvalPolicy:'DIRECTOR'}),charge('payroll','a','500','APPROVED',{driverPayrollSnapshot:{}}));
 const work={id:'unpriced',number:'BON-UNKNOWN',recordingPolicy:'POST_DELIVERY',status:'DRAFT',billId:'a',containerNumber:'C-1',size:'20',rateType:'RB',receivedDate:'2026-02-01',deliveries:[{id:'delivery',billId:'a',containerNumber:'C-1',recipient:'Owner',destination:'Destination',receivedDate:'2026-02-01',items:[{owner:'Owner',collyCount:2,collyType:'KARUNG',goodsType:'Rice'}]}],operationalCost:{pricingStatus:'UNPRICED',pricingReason:'NO_RATE'}};
 row.data={driverOperations:{works:[work,{...work,id:'cancelled',status:'CANCELLED'}]}};
 const ship=service.compute(row,[...charges,charges[0]]),single=service.compute(row,charges,'a');
 assert.equal(ship.operational.totalCost,'33.30');assert.equal(single.operational.totalCost,'11.10');assert.equal(ship.operational.unpricedCount,1);
 assert.deepEqual(ship.operational.byBill.map(b=>b.totalCost),['11.10','22.20','0.00']);assert(!ship.operational.data.some(c=>['payroll','c','shared'].includes(c.id)));
 const unknown=single.operational.data.find(c=>c.workId==='unpriced');assert.equal(unknown.totalAmount,null);assert.equal(unknown.actualAmount,null);assert.equal(unknown.unitPrice,null);assert.equal(unknown.pricingReason,'NO_RATE');
 assert.equal(single.operational.data.find(c=>c.id==='old-pending').statusLabel,'Menunggu persetujuan lama');assert.equal(single.operational.data.find(c=>c.id==='own').statusLabel,'Tercatat');
 assert.equal(single.charges.find(c=>c.id==='own').statusLabel,'Tercatat');assert.equal(single.charges.find(c=>c.id==='old-pending').statusLabel,'Menunggu persetujuan lama');
 assert(!single.notes.some(n=>n.startsWith('Hanya transaksi APPROVED')));assert(single.notes.some(n=>n.includes('tanpa persetujuan')));assert(single.notes.some(n=>n.includes('bukan pembayaran')));
});
test('scoped JSON, PDF and XLSX include unresolved pricing reasons, direct-record labels and separate legacy history without sibling costs',async()=>{
 const {row,charges}=fixture();charges.push({id:'recorded',description:'Own expense',jobId:'job',kind:'COST',status:'APPROVED',estimatedAmount:'12.34',actualAmount:'12.34',tariffSnapshot:{billId:'a',approvalPolicy:'NONE'}},{id:'sibling-secret',description:'Sibling secret expense',jobId:'job',kind:'COST',status:'APPROVED',estimatedAmount:'99',actualAmount:'99',tariffSnapshot:{billId:'b',approvalPolicy:'NONE'}});
 row.data={driverOperations:{works:[{id:'unknown',number:'BON-UNPRICED',billId:'a',recordingPolicy:'POST_DELIVERY',status:'DRAFT',rateType:'TONASE',containerNumber:'C-1',deliveries:[{id:'d',billId:'a',containerNumber:'C-1',recipient:'Owner',destination:'Town',receivedDate:'2026-02-01',items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Goods'}]}],operationalCost:{pricingStatus:'UNPRICED',pricingReason:'MISSING_ACTUAL_WEIGHT'}}]}};
 const recap=JSON.parse(JSON.stringify(service.compute(row,charges,'a'))),book=new(require('exceljs').Workbook)();await book.xlsx.load(await service.workbook(recap));
 const operational=book.getWorksheet('Biaya operasional');assert(operational,'operational rows exported separately');const values=operational.getSheetValues().flat();for(const value of ['BON-UNPRICED','MISSING_ACTUAL_WEIGHT','Tercatat','12.34'])assert(values.includes(value),value);
 const headers=operational.getRow(1).values,unknown=operational.getRows(2,operational.rowCount-1).find(r=>r.values.includes('BON-UNPRICED'));assert.equal(unknown.getCell(headers.indexOf('Nominal tercatat')).value,null);assert.equal(unknown.getCell(headers.indexOf('Harga satuan')).value,null);
 assert(book.getWorksheet('Legacy belum dialokasikan').getSheetValues().flat().includes('20.05'));assert(!book.worksheets.flatMap(s=>s.getSheetValues().flat()).includes('sibling-secret'));
 assert(book.getWorksheet('Ringkasan').getSheetValues().flat().includes('Subtotal operasional tercatat (bukan dibayar)'));
 const bytes=await service.pdf(recap),{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),doc=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;
 let text='';for(let n=1;n<=doc.numPages;n++)text+=(await(await doc.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');await doc.cleanup();
 for(const expected of ['BON-UNPRICED','MISSING_ACTUAL_WEIGHT','Belum dihargai','Tercatat','Legacy belum dialokasikan','12.34','bukan dibayar'])assert(text.includes(expected),expected);assert(!text.includes('Sibling secret expense'));assert(!text.includes('sibling-secret'));
});
test('recap UI labels distinguish operational subtotal, general historical costs and direct-record status',()=>{
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../frontend/src/pages/Shipments/JourneyBillRecap.jsx'),'utf8');
 assert(source.includes('<ExpenseSummary data={recap.operational}'));assert(source.includes('<ExpenseGroups rows={recap.operational.data||[]} byType={recap.operational.byType}'));assert(source.includes("label:'Biaya umum termasuk riwayat'"));assert(source.includes('c.statusLabel||c.status'));assert(source.includes("t('Riwayat keuangan umum')"));
});
test('real PDF and Excel exports preserve server recap identities, totals, charges and provisional unknowns',async()=>{
 assert.equal(typeof service.pdf,'function');assert.equal(typeof service.workbook,'function');
 const {row,charges}=fixture(),recap=service.compute(row,charges),bytes=await service.pdf(recap);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;
 let text='';for(let n=1;n<=pdf.numPages;n++)text+=(await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');await pdf.cleanup();
 for(const expected of ['Rekapan B/L','Sender a','Receiver a','Rice a','75.05','PROVISIONAL','ABCU 123-4567','999999.00','proposed'])assert(text.includes(expected),expected);
 const book=new(require('exceljs').Workbook)();await book.xlsx.load(await service.workbook(recap));assert.equal(book.getWorksheet('B-L').getRow(2).getCell(2).value,'A');assert.equal(book.getWorksheet('B-L').getRow(2).getCell(3).value,'Sender a');
 assert.equal(book.getWorksheet('Keuangan').getRow(2).getCell(4).value,'75.05');assert.equal(book.getWorksheet('Keuangan').getRow(2).getCell(5).value,'PROVISIONAL');assert.equal(book.getWorksheet('Transaksi').rowCount,6);assert(book.getWorksheet('Ringkasan').getSheetValues().flat().includes(2));
});

