const test=require('node:test'),assert=require('node:assert/strict');
const {Prisma}=require('@prisma/client');
const recapService=require('../src/services/journeyBillRecap'),journeys=require('../src/services/journeys');
const {fixture}=require('./helpers/journeyBillRecapFixture');
function expenseFixture(){
 const {row}=fixture();row.files=[];row.bills=row.bills.slice(0,2).map(b=>({...b,files:[]}));
 const child=(id,number)=>({id,billId:'a',containerNumber:number,recipient:'Owner',receivedDate:'2026-02-01',items:[{owner:'Owner',collyCount:1,collyType:'BOX',goodsType:'Rice'}]});
 const work={id:'work',number:'BON-EXPENSE',billId:'a',economicPurpose:'OPERATIONAL_EXPENSE',recordingPolicy:'POST_DELIVERY',status:'DRAFT',rateType:'RB',containerNumber:'C-1',containerNumbers:['C-1','C-2'],containers:[{number:'C-1',size:'20'},{number:'C-2',size:'40'}],deliveries:[child('d1','C-1'),child('d2','C-2')],expenseSnapshot:{pricingStatus:'PRICED',amount:'100.00',quantity:'1',unit:'RIT',unitPrice:'100.00'}};
 row.data={driverOperations:{works:[work,{...work,id:'unknown',number:'BON-UNKNOWN',rateType:'TONASE',expenseSnapshot:{pricingStatus:'UNPRICED',pricingReason:'MISSING_ACTUAL_WEIGHT',quantity:null,unit:'TON'},revenueSnapshot:{pricingStatus:'PRICED',amount:'99999'},wageSnapshot:{pricingStatus:'PRICED',amount:'77777'}},{...work,id:'old-income',economicPurpose:'COMPANY_REVENUE',number:'BON-HISTORICAL',revenueSnapshot:{pricingStatus:'PRICED',amount:'900'}}]}};
 const charge=(id,value,snapshot={},kind='COST',status='APPROVED')=>({id,jobId:'job',kind,status,description:id,costSource:'INTERNAL',costCategory:'OTHER',estimatedAmount:new Prisma.Decimal(value),actualAmount:new Prisma.Decimal(value),tariffSnapshot:{billId:'a',approvalPolicy:'NONE',...snapshot}});
 const charges=[charge('work-cost','100',{source:'BONRATE',workId:'work',economicPurpose:'OPERATIONAL_EXPENSE',bonrateNumber:'BON-EXPENSE',containerNumbers:['C-1','C-2'],rateType:'RB',expenseSnapshot:work.expenseSnapshot,line:{quantity:'1',unit:'RIT',unitPrice:'100.00',amount:'100.00'}}),charge('meals','20',{source:'MANUAL',expenseComponent:'STAFF_MEALS',operatingCostType:{name:'Generic category'},line:{quantity:'1',unit:'JOB',unitPrice:'20.00',amount:'20.00'}}),charge('forklift','30',{source:'MANUAL',expenseComponent:'FORKLIFT'}),charge('sibling','40',{billId:'b',source:'MANUAL',operatingCostType:{name:'Other handling'}}),charge('shared','50',{billId:null}),charge('pending-shared','1000',{billId:null},'COST','PROPOSED'),charge('income','900',{economicPurpose:'COMPANY_REVENUE',source:'BONRATE',workId:'old-income',bonrateNumber:'BON-HISTORICAL'},'REVENUE'),charge('payroll','800',{driverPayrollSnapshot:{id:'payroll'}})];
 return {row,charges:[...charges,charges[0]]};
}
function assertSummary(value){
 assert.equal(value.totalCost,'190.00');assert.equal(value.workCost,'100.00');assert.equal(value.bonrateCost,'100.00');assert.equal(value.additionalCost,'90.00');assert.equal(value.manualCost,'90.00');assert.equal(value.sharedCostTotal,'50.00');assert.equal(value.unpricedCount,1);
 assert.deepEqual(value.byType,[{type:'RB',totalCost:'100.00',count:1,unpricedCount:0},{type:'STAFF_MEALS',totalCost:'20.00',count:1,unpricedCount:0},{type:'FORKLIFT',totalCost:'30.00',count:1,unpricedCount:0},{type:'TONASE',totalCost:'0.00',count:1,unpricedCount:1},{type:'Other handling',totalCost:'40.00',count:1,unpricedCount:0}]);
}
test('expense-first compute and journey costs aggregate one work once, with shared/history separate and authoritative unknowns',async()=>{
 const {row,charges}=expenseFixture(),before=JSON.stringify({row,charges});
 const recap=recapService.compute(row,charges);assertSummary(recap.operational);
 assert.equal(recap.revenueTotal,'900.00');assert.equal(recap.operational.byBill[0].workCost,'100.00');assert.equal(recap.operational.byBill[0].additionalCost,'50.00');assert.equal(recap.operational.byBill[1].totalCost,'40.00');assert.deepEqual(recap.operational.legacySharedCosts,recap.legacySharedCosts);
 const unknown=recap.operational.data.find(c=>c.workId==='unknown');assert.equal(unknown.totalAmount,null);assert.equal(unknown.pricingReason,'MISSING_ACTUAL_WEIGHT');
 let reads=0;const tx={shippingJourney:{findUnique:async()=>row},jobCharge:{findMany:async()=>{reads++;return charges;}}};
 const costs=await journeys.costs(tx,'j');assertSummary(costs);assert.equal(costs.revenueTotal,'900.00');assert.equal(costs.approvedCost,'190.00');assert.equal(reads,1);
 assert.equal(JSON.stringify({row,charges}),before);
});
test('real workbook and PDF lead with operational costs, split work/additional/type/shared and label historical finance separately',async()=>{
 const {row,charges}=expenseFixture(),recap=recapService.compute(row,charges),transaction=recap.charges.find(c=>c.id==='meals');
 assert.equal(transaction.expenseComponent,'STAFF_MEALS');assert.equal(transaction.costCategory,'OTHER');assert.equal(recap.charges.find(c=>c.id==='work-cost').economicPurpose,'OPERATIONAL_EXPENSE');
 const book=new(require('exceljs').Workbook)();await book.xlsx.load(await recapService.workbook(recap));
 assert.deepEqual(book.worksheets.slice(0,4).map(s=>s.name),['Ringkasan','Biaya operasional','Operasional per B-L','Biaya per jenis']);
 const summary=book.getWorksheet('Ringkasan').getSheetValues().flat();for(const value of ['100.00','90.00','50.00','190.00'])assert(summary.includes(value),value);
 const operational=book.getWorksheet('Biaya operasional'),headers=operational.getRow(1).values;
 assert(headers.includes('Komponen / jenis biaya'));assert(operational.getSheetValues().flat().includes('Makan staf'));
 const transactions=book.getWorksheet('Transaksi'),th=transactions.getRow(1).values,tr=transactions.getRows(2,transactions.rowCount-1).find(r=>r.values.includes('meals'));
 assert.equal(tr.getCell(th.indexOf('Komponen / jenis biaya')).value,'Makan staf');assert.equal(tr.getCell(th.indexOf('Kategori umum')).value,'OTHER');assert(th.includes('Tujuan ekonomi'));
 assert(book.getWorksheet('Keuangan').getRow(1).values.includes('Pendapatan historis / umum'));
 const unknown=operational.getRows(2,operational.rowCount-1).find(r=>r.values.includes('BON-UNKNOWN'));assert.equal(unknown.getCell(headers.indexOf('Nominal tercatat')).value,null);
 const bytes=await recapService.pdf(recap),{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),pdf=await getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise;
 let text='';for(let n=1;n<=pdf.numPages;n++)text+=(await(await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');await pdf.cleanup();
 for(const value of ['Rekap biaya operasional B/L','Biaya pekerjaan Bonrate','Biaya tambahan','Biaya bersama belum dialokasikan','Biaya per jenis','Makan staf','Forklift / alat berat','Pendapatan Bonrate historis','Keuangan historis / umum','MISSING_ACTUAL_WEIGHT','190.00','900.00'])assert(text.includes(value),value);
 assert(text.indexOf('Biaya operasional')<text.indexOf('Pendapatan Bonrate historis'));
});

test('authenticated real journey costs and recap export endpoints keep expense totals and selected B/L scope without writes',async()=>{
 const express=require('express'),jwt=require('jsonwebtoken'),prisma=require('../src/prisma'),{row,charges}=expenseFixture(),saved={};
 for(const name of ['user','shippingJourney','jobCharge','$transaction'])saved[name]=prisma[name];
 let writes=0;const forbidden=async()=>{writes++;throw Error('Unexpected write');},tx={shippingJourney:{findUnique:async()=>row,update:forbidden},jobCharge:{findMany:async()=>charges,create:forbidden}};
 process.env.JWT_SECRET='expense-recap-test-only';
 try{
  Object.assign(prisma,tx);prisma.user={findUnique:async()=>({id:'staff',role:'ADMIN',isActive:true})};prisma.$transaction=async fn=>fn(tx);
  const app=express();app.use('/api/journeys',require('../src/routes/journeyBillRecap'));app.use('/api/journeys',require('../src/routes/journeys'));app.use(require('../src/middleware/errorHandler').errorHandler);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  try{
   const base=`http://127.0.0.1:${server.address().port}/api/journeys/j`,headers={Authorization:'Bearer '+jwt.sign({userId:'staff'},process.env.JWT_SECRET)};
   assert.equal((await fetch(base+'/costs')).status,401);
   const response=await fetch(base+'/costs',{headers});assert.equal(response.status,200);assertSummary(await response.json());
   const single=await fetch(base+'/bill-recap?billId=a',{headers});assert.equal(single.status,200);const body=await single.json();assert.equal(body.operational.totalCost,'150.00');assert.equal(body.operational.sharedCostTotal,'50.00');assert.equal(body.revenueTotal,'900.00');assert(!body.operational.data.some(c=>c.id==='sibling'));
   const xlsx=await fetch(base+'/bill-recap.xlsx?billId=a',{headers});assert.equal(xlsx.status,200);const book=new(require('exceljs').Workbook)();await book.xlsx.load(Buffer.from(await xlsx.arrayBuffer()));assert.equal(book.getWorksheet('B-L').rowCount,2);assert(!book.worksheets.flatMap(s=>s.getSheetValues().flat()).includes('sibling'));
   const pdf=await fetch(base+'/bill-recap.pdf?billId=a',{headers});assert.equal(pdf.status,200);assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');assert.equal(writes,0);
  }finally{await new Promise(r=>server.close(r));}
 }finally{Object.assign(prisma,saved);}
});
