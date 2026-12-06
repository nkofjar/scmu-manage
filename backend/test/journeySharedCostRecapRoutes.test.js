const test=require('node:test'),assert=require('node:assert/strict');
const express=require('express'),{Prisma}=require('@prisma/client');
const prisma=require('../src/prisma');
const {fixture}=require('./helpers/journeyBillRecapFixture');

// Honor relation loading, so a fixture cannot conceal an omitted currency include.
function project(row,args){
 if(row==null)return row;
 if(Array.isArray(row))return row.map(value=>project(value,args));
 const relations=new Set(['bills','job','sharedJob','files','vendor']);
 const result=args?.select?{}:Object.fromEntries(Object.entries(row).filter(([key])=>!relations.has(key)));
 for(const [key,spec] of Object.entries(args?.select||args?.include||{}))if(spec)result[key]=spec===true?row[key]:project(row[key],spec);
 return result;
}

test('authenticated actual router GET JSON and PDF share exact legacy scope, currencies and totals; archives readable, trash/missing denied with zero writes',async()=>{
 const f=fixture(),saved={};
 for(const key of ['user','shippingJourney','jobCharge','$transaction'])saved[key]=prisma[key];
 f.row.sharedJob.currency='USD';
 f.row.bills[2].archivedAt=new Date();f.row.bills[2].job.currency='EUR';
 const charge=(id,jobId,actual,extra={})=>({id,jobId,kind:'COST',status:'APPROVED',description:id,estimatedAmount:new Prisma.Decimal('999.99'),actualAmount:actual===null?null:new Prisma.Decimal(actual),...extra});
 f.charges=[charge('Shared decimal one','shared','0.10'),charge('Shared decimal two','shared','0.20'),charge('Legacy live bill job','job','1.25'),charge('Unknown actual','shared',null),charge('Pending estimate','shared',null,{status:'PROPOSED'}),charge('EXCLUDED BILL','job','777',{tariffSnapshot:{billId:'a'}}),charge('EXCLUDED TRASH','trashJob','888'),charge('EXCLUDED INCOME','shared','666',{kind:'REVENUE'}),charge('EXCLUDED PAYROLL','shared','555',{tariffSnapshot:{driverPayrollSnapshot:{id:'p'}}}),charge('EXCLUDED BON','shared','444',{tariffSnapshot:{driverBonId:'b'}}),charge('EXCLUDED VOID','shared','333',{status:'VOID'}),charge('EXCLUDED REJECTED','shared','222',{status:'REJECTED'})];
 f.charges.push(charge('Archived bill legacy cost','other','2.45'));
 let writes=0,reads=0;
 const forbidden=()=>{writes++;throw Error('Unexpected mutation');};
 const model=methods=>new Proxy(methods,{get:(target,key)=>key in target?target[key]:forbidden});
 const tx={shippingJourney:model({findUnique:async args=>{reads++;return project(args.where.id==='j'?f.row:null,args);}}),jobCharge:model({findMany:async args=>{
  assert.deepEqual(new Set(args.where.jobId.in),new Set(['shared','job','other']));
  return f.charges.filter(c=>args.where.jobId.in.includes(c.jobId)&&(!args.where.kind||(typeof args.where.kind==='string'?c.kind===args.where.kind:args.where.kind.in.includes(c.kind))));
 }})};
 try{
  Object.assign(prisma,tx);prisma.user=model({findUnique:async()=>({id:'staff',role:'ADMIN',isActive:true})});prisma.$transaction=async callback=>callback(tx);
  // Supply a synthetic established session without reading or replacing runtime secrets.
  // The real router still executes authenticate and authorize for every request.
  const app=express();app.use((req,res,next)=>{if(req.headers['x-isolated-role'])req.user={id:'staff',role:req.headers['x-isolated-role'],isActive:true};next();});app.use('/api/journeys',require('../src/routes/journeys'));app.use((error,req,res,next)=>res.status(error.status||error.statusCode||500).json({message:error.message}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  try{
   const base=`http://127.0.0.1:${server.address().port}/api/journeys/`,headers={'x-isolated-role':'ADMIN'};
   for(const suffix of ['','.pdf'])assert.equal((await fetch(base+'j/shared-cost-recap'+suffix)).status,401);
   for(const suffix of ['','.pdf'])assert.equal((await fetch(base+'j/shared-cost-recap'+suffix,{headers:{'x-isolated-role':'CUSTOMER'}})).status,403);
   assert.equal(reads,0);
   const result=await fetch(base+'j/shared-cost-recap',{headers});assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'private, no-store');const data=await result.json();
   assert.deepEqual(data.rows.map(r=>r.id),['Shared decimal one','Shared decimal two','Legacy live bill job','Unknown actual','Pending estimate','Archived bill legacy cost']);
   assert.deepEqual(data.totals,[{currency:'USD',total:'0.30'},{currency:'IDR',total:'1.25'},{currency:'EUR',total:'2.45'}]);assert.equal(data.unknownCount,1);assert.equal(data.total,null);assert.equal(data.rows[3].actualAmount,null);
   const legacy=await require('../src/services/journeys').costs(tx,'j');assert.deepEqual(data.rows.map(r=>r.id),legacy.legacySharedCosts.map(r=>r.id));
   const response=await fetch(base+'j/shared-cost-recap.pdf',{headers});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/application\/pdf/);assert.match(response.headers.get('content-disposition'),/rekapan-biaya-bersama\.pdf/);assert.equal(response.headers.get('cache-control'),'private, no-store');
   const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),loading=getDocument({data:new Uint8Array(await response.arrayBuffer()),useSystemFonts:true}),pdf=await loading.promise;
   let text='';try{for(let n=1;n<=pdf.numPages;n++)text+=(await(await pdf.getPage(n)).getTextContent()).items.map(item=>item.str).join(' ');}finally{await loading.destroy();}
   for(const value of ['REKAPAN BIAYA BERSAMA','Shared decimal one','Legacy live bill job','Archived bill legacy cost','USD: 0.30','IDR: 1.25','EUR: 2.45','Nominal aktual belum tersedia: 1'])assert(text.includes(value),value);
   assert(!text.includes('EXCLUDED'));assert(!text.includes('Pendapatan historis'));
   f.row.sharedJob.currency=null;
   const unknown=await(await fetch(base+'j/shared-cost-recap',{headers})).json();
   assert.equal(unknown.rows[0].currency,null);assert.deepEqual(unknown.totals,[{currency:null,total:null},{currency:'IDR',total:'1.25'},{currency:'EUR',total:'2.45'}]);assert.equal(unknown.total,null);
   const unknownResponse=await fetch(base+'j/shared-cost-recap.pdf',{headers});assert.equal(unknownResponse.status,200);
   const unknownLoading=getDocument({data:new Uint8Array(await unknownResponse.arrayBuffer()),useSystemFonts:true});
   try{const unknownPdf=await unknownLoading.promise,unknownText=(await(await unknownPdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ');assert(unknownText.includes('(mata uang belum tersedia): Belum tersedia'));assert(!unknownText.includes('USD: 0.30'));}finally{await unknownLoading.destroy();}
   f.row.sharedJob.currency='USD';
   f.row.archivedAt=new Date();for(const suffix of ['','.pdf'])assert.equal((await fetch(base+'j/shared-cost-recap'+suffix,{headers})).status,200);
   f.row.deletedAt=new Date();for(const suffix of ['','.pdf'])assert.equal((await fetch(base+'j/shared-cost-recap'+suffix,{headers})).status,404);
   for(const suffix of ['','.pdf'])assert.equal((await fetch(base+'missing/shared-cost-recap'+suffix,{headers})).status,404);
   assert.equal(writes,0);
  }finally{await new Promise(resolve=>server.close(resolve));}
 }finally{Object.assign(prisma,saved);}
});
