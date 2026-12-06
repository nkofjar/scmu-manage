const test=require('node:test'),assert=require('node:assert/strict');
const workspace=require('../src/services/blWorkspace'),register=require('../src/services/blRegister'),sea=require('../src/services/seaBills');
const user={id:'staff',role:'ADMIN'};
function fixture(t){
 const bill={id:'bill',jobId:'job',version:3,files:[]},writes=[];
 t.mock.method(register,'get',async()=>bill);t.mock.method(sea,'getBill',async()=>bill);
 const tx={jobCharge:{create:async({data})=>{writes.push(data);return {id:'cost',...data};}},seaBill:{update:async()=>{}},activityLog:{create:async()=>{}}};
 const body={version:3,description:'Uang makan staf',quantity:'1',unit:'JOB',unitPrice:'100000',costSource:'INTERNAL',expenseComponent:'STAFF_MEALS',notes:'Catatan biaya'};
 return {tx,body,writes};
}
test('additional operational expense keeps its explicit component through save and read projection without a second total transaction',async t=>{
 const f=fixture(t),saved=await workspace.createCost(f.tx,user,'bill',f.body);
 assert.equal(f.writes.length,1);assert.equal(saved.charge.kind,'COST');
 assert.equal(saved.charge.actualAmount,'100000.00');
 assert.equal(saved.charge.tariffSnapshot.expenseComponent,'STAFF_MEALS');
 assert.equal(saved.charge.expenseComponent,'STAFF_MEALS');
 assert.equal(saved.charge.notes,'Catatan biaya');
 assert.equal(saved.charge.tariffSnapshot.line.amount,'100000.00');
});
test('all approved additional components persist independently and invalid components fail before writes',async t=>{
 const f=fixture(t);
 for(const expenseComponent of ['STAFF_MEALS','DRIVER_MEALS','KP3','QUARANTINE','EXTERNAL_VEHICLE','FORKLIFT','ESCORT','OTHER']){
  const saved=await workspace.createCost(f.tx,user,'bill',{...f.body,expenseComponent});
  assert.equal(saved.charge.expenseComponent,expenseComponent);
 }
 const count=f.writes.length;
 for(const expenseComponent of ['REVENUE','TOTAL',{},42])await assert.rejects(workspace.createCost(f.tx,user,'bill',{...f.body,expenseComponent}),e=>e.status===422);
 assert.equal(f.writes.length,count);
});
test('historical manual costs without an additional component are not silently reclassified',async t=>{
 const f=fixture(t);delete f.body.expenseComponent;
 const saved=await workspace.createCost(f.tx,user,'bill',f.body);
 assert(!Object.hasOwn(saved.charge.tariffSnapshot,'expenseComponent'));
 assert.equal(saved.charge.expenseComponent,null);
});
test('approved historical amounts stay explicitly unpriced in manual and BONRATE reads and summary counters',async t=>{
 const costs=require('../src/services/blOperationalCosts'),journeys=require('../src/services/journeys'),{money}=require('../src/services/jpt');
 const f=fixture(t),charges=['MANUAL','BONRATE'].map(source=>({
  id:source,jobId:'job',kind:'COST',status:'APPROVED',estimatedAmount:money('999999'),actualAmount:null,
  tariffSnapshot:{billId:'bill',source,...(source==='BONRATE'?{workId:'historical-work',rateType:'RB'}:{expenseComponent:'STAFF_MEALS'}),line:{quantity:'1',unit:'JOB',unitPrice:'888888',amount:'888888'},expenseSnapshot:{pricingStatus:'PRICED',amount:'777777'}}
 }));
 charges.push({...charges[0],id:'known',actualAmount:money('125'),tariffSnapshot:{...charges[0].tariffSnapshot,expenseComponent:'OTHER'}});
 charges.push({...charges[0],id:'zero',actualAmount:money(0)});
 charges.push({...charges[0],id:'pending',status:'PROPOSED',actualAmount:money('500')});
 f.tx.jobCharge.findMany=async()=>charges;
 const read=await workspace.get(f.tx,'bill'),rows=costs.billRows({id:'bill',jobId:'job'},charges);
 for(const data of [read.costs,rows]){
  for(const source of ['MANUAL','BONRATE']){
   const row=data.find(row=>row.id===source);
   assert.equal(row.pricingStatus,'UNPRICED',source+' must not claim an unknown actual amount is priced');
   assert.equal(row.pricingReason,'MISSING_ACTUAL_AMOUNT');
   assert.equal(row.actualAmount,null);assert.equal(row.totalAmount,null);
   assert.equal(row.estimatedAmount,'999999.00','historical estimate remains evidence, never a reporting fallback');
   assert.equal(row.status,'APPROVED','read projection must not rewrite historical approval');
  }
  const zero=data.find(row=>row.id==='zero'),pending=data.find(row=>row.id==='pending');
  assert.equal(zero.pricingStatus,'PRICED');assert.equal(zero.totalAmount,'0.00');assert.equal(zero.pricingReason,null);
  assert.equal(pending.pricingStatus,'LEGACY_PENDING');assert.equal(pending.pricingReason,'LEGACY_APPROVAL_PENDING');assert.equal(pending.totalAmount,null);
 }
 assert.deepEqual(costs.totals(rows),{totalCost:'125.00',unpricedCount:2});
 assert.equal(read.totalCost,'125.00');assert.equal(read.unpricedCount,2);
 const summary=journeys.costSummary(rows);
 assert.equal(summary.totalCost,'125.00');assert.equal(summary.unpricedCount,2);
 assert.equal(summary.workCost,'0.00');assert.equal(summary.additionalCost,'125.00');
 for(const type of ['RB','STAFF_MEALS'])assert.equal(summary.byType.find(row=>row.type===type).unpricedCount,1);
 assert.equal(summary.byType.find(row=>row.type==='OTHER').unpricedCount,0);
 assert.equal(f.writes.length,0,'historical projection is read-only');
});
test('real staff HTTP cost route saves and fresh workspace GET returns the same component and computed total',async t=>{
 const express=require('express'),prisma=require('../src/prisma'),f=fixture(t);
 f.tx.jobCharge.findMany=async()=>f.writes.map((row,i)=>({id:'cost-'+i,...row}));
 t.mock.method(prisma,'$transaction',async callback=>callback(f.tx));
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.user=user;next();});
 app.use('/api/bl-register',require('../src/routes/blRegister'));
 app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));
 const server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));
 try{
  const base=`http://127.0.0.1:${server.address().port}/api/bl-register/bill`;
  const posted=await fetch(base+'/operational-costs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(f.body)});
  assert.equal(posted.status,201);const saved=await posted.json();assert.equal(saved.charge.expenseComponent,'STAFF_MEALS');
  const response=await fetch(base+'/workspace');assert.equal(response.status,200);const read=await response.json();
  assert.equal(read.costs.length,1);assert.equal(read.totalCost,'100000.00');
  assert.equal(read.costs[0].expenseComponent,'STAFF_MEALS');assert.equal(read.costs[0].notes,'Catatan biaya');
  assert.equal(f.writes.length,1,'GET makes no second cost or total transaction');
 }finally{await new Promise(resolve=>server.close(resolve));}
});
