const test=require('node:test'),assert=require('node:assert/strict');
const service=require('../src/services/journeySharedCostRecap');
test('compute uses the visible legacy shared source scope including archived but never trashed bill jobs',()=>{
 const row={...journey,bills:[...journey.bills,{id:'archived',jobId:'archive-job',archivedAt:new Date(),job:{currency:'USD'}},{id:'trash',jobId:'trash-job',registerData:{trash:{deletedAt:'2026-10-01'}},job:{currency:'IDR'}}]};
 const charge=(id,jobId,extra={})=>({id,jobId,kind:'COST',status:'APPROVED',actualAmount:'0.10',...extra});
 const charges=[charge('shared','shared'),charge('legacy','job'),charge('archive','archive-job'),charge('trash','trash-job'),charge('foreign','foreign'),charge('bill','job',{tariffSnapshot:{billId:'b'}}),charge('income','shared',{kind:'REVENUE'}),charge('void','shared',{status:'VOID'}),charge('rejected','shared',{status:'REJECTED'}),charge('bon','shared',{tariffSnapshot:{driverBonId:'old'}}),charge('payroll','shared',{tariffSnapshot:{driverPayrollSnapshot:{id:'pay'}}})];
 const result=service.compute(row,[...charges,charges[0]]);
 assert.deepEqual(result.rows.map(r=>r.id),['shared','legacy','archive']);
 assert.deepEqual(result.totals,[{currency:'IDR',total:'0.20'},{currency:'USD',total:'0.10'}]);
 assert.equal(result.total,null);
});
test('real read loads authoritative shared-job currency and preserves raw unknown amounts without writes',async()=>{
 const {Prisma}=require('@prisma/client'),{fixture}=require('./helpers/journeyBillRecapFixture'),f=fixture();
 f.row.sharedJob.currency='USD';
 const charge=(id,jobId,actual,extra={})=>({id,jobId,kind:'COST',status:'APPROVED',description:id,estimatedAmount:new Prisma.Decimal('999.99'),actualAmount:actual===null?null:new Prisma.Decimal(actual),...extra});
 f.charges=[charge('shared','shared','0.10'),charge('shared2','shared','0.20'),charge('legacy','job','1.25'),charge('unknown','shared',null),charge('pending','shared',null,{status:'PROPOSED'}),charge('trash','trashJob','888'),charge('bill','job','777',{tariffSnapshot:{billId:'a'}}),charge('income','shared','666',{kind:'REVENUE'}),charge('pay','shared','555',{tariffSnapshot:{driverPayrollSnapshot:{id:'p'}}})];
 const calls=[];
 const tx={shippingJourney:{findUnique:async args=>{calls.push(args);return {...f.row,sharedJob:args.include?.sharedJob?f.row.sharedJob:undefined};}},jobCharge:{findMany:async({where})=>f.charges.filter(c=>where.jobId.in.includes(c.jobId)&&(!where.kind||typeof where.kind==='string'?(!where.kind||c.kind===where.kind):where.kind.in.includes(c.kind)))}};
 const before=JSON.stringify(f),result=await service.read(tx,'j');
 assert.deepEqual(result.rows.map(r=>r.id),['shared','shared2','legacy','unknown','pending']);
 assert.deepEqual(result.totals,[{currency:'USD',total:'0.30'},{currency:'IDR',total:'1.25'}]);
 assert.equal(result.rows.find(r=>r.id==='unknown').actualAmount,null);assert.equal(result.unknownCount,1);assert.equal(result.total,null);
 assert.equal(JSON.stringify(f),before);
 const legacy=await require('../src/services/journeys').costs(tx,'j');assert.deepEqual(result.rows.map(r=>r.id),legacy.legacySharedCosts.map(r=>r.id));
 assert(calls.some(c=>c.include?.sharedJob),'shared currency must be explicitly loaded');
});
test('currency comes only from the owning job and unknown currencies are not summed',()=>{
 const source={...journey,bills:[...journey.bills,{id:'unknown',jobId:'unknown-job',job:{currency:null}},{id:'missing',jobId:'missing-job'}]};
 const charge=(id,jobId,extra={})=>({id,jobId,kind:'COST',status:'APPROVED',actualAmount:'0.10',...extra});
 const result=service.compute(source,[charge('owned','shared',{currency:'USD'}),charge('null','unknown-job',{currency:'USD'}),charge('missing','missing-job',{currency:'EUR'})]);
 assert.deepEqual(result.rows.map(r=>[r.id,r.currency]),[['owned','IDR'],['null',null],['missing',null]]);
 assert.deepEqual(result.totals,[{currency:'IDR',total:'0.10'},{currency:null,total:null}]);
 assert.equal(result.total,null);
 const allUnknown=service.compute({...source,sharedJob:null},[charge('unknown','shared',{currency:'IDR'})]);
 assert.equal(allUnknown.total,null);assert.deepEqual(allUnknown.totals,[{currency:null,total:null}]);
});
test('read allows archived parents but denies trashed or missing parents before charge reads with zero writes',async()=>{
 let row={id:'j',archivedAt:new Date(),sharedJobId:'shared',sharedJob:{currency:'IDR'},bills:[]},chargeReads=0;
 const tx={shippingJourney:{findUnique:async()=>row},jobCharge:{findMany:async()=>{chargeReads++;return [];}}};
 assert.equal((await service.read(tx,'j')).journey.id,'j');assert.equal(chargeReads,1);
 for(const unavailable of [{...row,deletedAt:new Date()},null]){
  row=unavailable;await assert.rejects(service.read(tx,'j'),error=>error.status===404||error.statusCode===404);
  assert.equal(chargeReads,1,'denial precedes cost access');
 }
});
test('PDF labels unknown-currency subtotal as unavailable instead of summing it',async()=>{
 const data=service.compute({...journey,sharedJob:null},[{id:'u',jobId:'shared',kind:'COST',status:'APPROVED',actualAmount:'12.50'}]);
 const bytes=await service.pdf(data),{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),loading=getDocument({data:new Uint8Array(bytes),useSystemFonts:true});
 try{const pdf=await loading.promise,text=(await(await pdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');assert(text.includes('Subtotal aktual (mata uang belum tersedia): Belum tersedia'));assert(!text.includes(': null'));}finally{await loading.destroy();}
});
test('long multipage PDF preserves every description token and row without header-only or blank trailing pages',async()=>{
 const rows=Array.from({length:75},(_,i)=>({id:`row-${i}`,jobId:'shared',kind:'COST',status:'APPROVED',actualAmount:'0.10',description:`ROW${String(i).padStart(3,'0')}START ${i===0?Array.from({length:1800},(_,n)=>`TOKEN${String(n).padStart(4,'0')}`).join(' '):'Wrapped cost description '.repeat(12)} ROW${String(i).padStart(3,'0')}END`}));
 const before=JSON.stringify(rows),bytes=await service.pdf(service.compute(journey,rows));
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),loading=getDocument({data:new Uint8Array(bytes),useSystemFonts:true}),pdf=await loading.promise;
 try{
  assert(pdf.numPages>3);const pages=[];
  for(let n=1;n<=pdf.numPages;n++){
   const page=await pdf.getPage(n),items=(await page.getTextContent()).items.filter(item=>item.str.trim());
   assert(items.length>0,`page ${n} is not blank`);
   for(const item of items){assert(item.transform[5]>=40,`page ${n} bottom bound: ${item.str}`);assert(item.transform[5]<=page.view[3]-40,`page ${n} top bound: ${item.str}`);}
   pages.push(items.map(item=>item.str).join(' '));
  }
  assert(pages[0].includes('ROW000START'),'first row must use remaining first-page space');
  const text=pages.join(' ');
  for(let i=0;i<75;i++)for(const suffix of ['START','END'])assert.equal(text.split(`ROW${String(i).padStart(3,'0')}${suffix}`).length-1,1,`row ${i} ${suffix}`);
  for(let n=0;n<1800;n++)assert.equal(text.split(`TOKEN${String(n).padStart(4,'0')}`).length-1,1,`description token ${n}`);
  assert(pages.at(-1).includes('ROW074END'),'last row and closing totals stay on final page');
  assert(text.includes('Subtotal aktual IDR: 7.50'));assert.equal(JSON.stringify(rows),before);
 }finally{await loading.destroy();}
});
test('page-boundary fixtures keep the final cost row with its details and subtotal',async()=>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 for(let count=1;count<=35;count++){
  const rows=Array.from({length:count},(_,i)=>({id:`r${i}`,jobId:'shared',kind:'COST',status:'APPROVED',actualAmount:'0.10',description:`BOUNDARY${i} ${'Cost detail '.repeat(8)}`}));
  const loading=getDocument({data:new Uint8Array(await service.pdf(service.compute(journey,rows))),useSystemFonts:true});
  try{const pdf=await loading.promise,text=(await(await pdf.getPage(pdf.numPages)).getTextContent()).items.map(item=>item.str).join(' ');assert(text.includes(`BOUNDARY${count-1} `),`count ${count}: final row must stay with subtotal`);assert(text.includes('Subtotal aktual IDR:'));}finally{await loading.destroy();}
 }
});
const journey={id:'j',number:'J1',vesselName:'SHIP',voyageNumber:'1',sharedJobId:'shared',sharedJob:{currency:'IDR'},bills:[{id:'b',jobId:'job',job:{currency:'IDR'}}]};
test('shared-only recap excludes bill costs and income, retains unknown and currency-specific actual subtotals',async()=>{
 const rows=[{id:'a',jobId:'shared',kind:'COST',status:'APPROVED',actualAmount:'12.50',description:'Shared'}, {id:'u',jobId:'shared',kind:'COST',status:'APPROVED',actualAmount:null,estimatedAmount:'99'}, {id:'e',jobId:'shared',kind:'COST',status:'PROPOSED',estimatedAmount:'3'}, {id:'b',jobId:'job',kind:'COST',status:'APPROVED',actualAmount:'100',tariffSnapshot:{billId:'b'}}, {id:'r',jobId:'shared',kind:'REVENUE',status:'APPROVED',actualAmount:'1000'}, {id:'p',jobId:'shared',kind:'COST',status:'APPROVED',actualAmount:'100',tariffSnapshot:{driverPayrollSnapshot:{}}}];
 const before=JSON.stringify(rows),data=service.compute(journey,rows);assert.deepEqual(data.rows.map(r=>r.id),['a','u','e']);assert.equal(data.total,'12.50');assert.equal(data.unknownCount,1);assert.equal(data.rows[1].actualAmount,null);assert.equal(data.rows[2].estimatedAmount,'3.00');assert.equal(JSON.stringify(rows),before);
 const mixed=service.compute({...journey,bills:[...journey.bills,{id:'usd-bill',jobId:'usd-job',job:{currency:'USD'}}]},[...rows,{id:'usd',jobId:'usd-job',kind:'COST',status:'APPROVED',actualAmount:'2'}]);assert.equal(mixed.total,null);assert.deepEqual(mixed.totals.map(r=>[r.currency,r.total]),[['IDR','12.50'],['USD','2.00']]);
 const bytes=await service.pdf(data);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');assert(bytes.length>1000);
});
