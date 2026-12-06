const test=require('node:test'),assert=require('node:assert/strict');
const operations=require('../src/services/driverOperations');
const scoped=require('../src/services/billDriverOperations');
const {fixture}=require('./billDriverOperations.test');

test('economic purpose is server assigned for new work and cannot silently reclassify historical work',()=>{
 const f=fixture(),input={...f.work,truckingType:'EXTERNAL',deliveries:[{billId:'a',containerNumber:'C1',recipient:'Receiver',receivedDate:'2026-01-02',items:[{owner:'Owner',goodsType:'Rice',collyCount:2,collyType:'SAK'}],evidenceFileIds:[]}]};
 assert.equal(operations.normalizeWork({...input,economicPurpose:'DRIVER_WAGE'},f.parent).economicPurpose,'OPERATIONAL_EXPENSE');
 assert.notEqual(operations.normalizeWork({...f.work,economicPurpose:'COMPANY_REVENUE'},f.parent,f.work).economicPurpose,'COMPANY_REVENUE');
 const before={...input,economicPurpose:'COMPANY_REVENUE'};
 assert.equal(operations.normalizeWork({...input,economicPurpose:'DRIVER_WAGE'},f.parent,before).economicPurpose,'COMPANY_REVENUE');
});

test('child-backed B/L projection retains corporate identity and entered handover without changing source',()=>{
 const f=fixture();
 Object.assign(f.work,{driverId:'driver',vehicleId:'vehicle',truckingType:'INTERNAL',driverEmploymentType:'INTERNAL',vehicleOwnershipType:'OWN',driverCompanyId:'company',vehicleCompanyId:'company',driverCompanyName:'SCMU',vehicleCompanyName:'SCMU',notes:'Keep notes',receiptReference:'REF',deliveries:[{id:'delivery',billId:'a',containerNumber:'C1',recipient:'Actual receiver',receivedDate:'2026-01-02',items:[{owner:'Owner',goodsType:'Rice',collyCount:2,collyType:'SAK'}],evidenceFileIds:[]}]});
 const before=structuredClone(f.work),view=scoped.projectWork(f.a,f.parent,f.work);
 for(const field of ['driverEmploymentType','vehicleOwnershipType','driverCompanyId','vehicleCompanyId','driverCompanyName','vehicleCompanyName','notes','receiptReference'])assert.equal(view[field],f.work[field],field+' must survive reload');
 assert.deepEqual(view.deliveries,f.work.deliveries);assert.deepEqual(f.work,before);
 assert.equal(operations.state(f.parent).works.find(w=>w.id===f.work.id).driverId,'driver');
});

test('company revenue deletion removes only matching unlocked revenue and refuses wrong semantics or finance locks',async()=>{
 for(const mode of ['unlocked','cost','wrong-purpose','payment','invoice','dangling']){
  const f=fixture();f.work.economicPurpose='COMPANY_REVENUE';f.work.revenue={chargeId:'revenue'};
  const charge={id:'revenue',kind:'REVENUE',jobId:f.a.jobId,payments:[],invoiceItem:null,tariffSnapshot:{type:'BONRATE_REVENUE',economicPurpose:'COMPANY_REVENUE',source:'BONRATE',billId:'a',journeyId:'j',workId:f.work.id}};
  if(mode==='cost')charge.kind='COST';if(mode==='wrong-purpose')delete charge.tariffSnapshot.economicPurpose;if(mode==='payment')charge.payments=[{id:'paid'}];if(mode==='invoice')charge.invoiceItem={id:'billed'};
  const charges=mode==='dangling'?[]:[charge];f.tx.jobCharge.findMany=async()=>charges;f.tx.jobCharge.delete=async({where})=>{assert.equal(where.id,'revenue');f.writes.push({deleted:where.id});charges.splice(0,1);};f.tx.directorApproval={findMany:async()=>[]};
  const call=()=>scoped.deleteWork(f.tx,{id:'staff',role:'ADMIN'},'a',f.work.id,{version:1});
  if(mode==='unlocked'){await call();assert.equal(charges.length,0);assert(!f.parent.data.driverOperations.works.some(w=>w.id===f.work.id));}
  else{await assert.rejects(call,e=>e.status===409,mode);assert.equal(f.writes.length,0,mode);}
 }
});

test('company revenue is explicitly excluded from driver payroll even when it has internal master identities',async()=>{
 const f=fixture();Object.assign(f.work,{economicPurpose:'COMPANY_REVENUE',status:'VERIFIED',driverId:'driver',driverEmploymentType:'INTERNAL',truckingType:'INTERNAL',receivedDate:'2026-01-02'});
 assert.equal(operations.wageEstimate,undefined);assert.equal(operations.createWage,undefined);
 assert.equal(f.writes.length,0);
});

test('save retains server financial linkage when the invoice-linked revenue lost its tariff key',async()=>{
 const f=fixture(),work={...f.work,recordingPolicy:'POST_DELIVERY',economicPurpose:'COMPANY_REVENUE',truckingType:'EXTERNAL',tariffArea:'CITY',tariffRegion:'Dalam kota',wageUnit:'RIT',tripCount:1,deliveries:[{id:'d',billId:'a',containerNumber:'C1',size:'20',seal:null,recipient:'Receiver',receivedDate:'2026-01-02',items:f.work.items,evidenceFileIds:[]}]};
 Object.assign(work,operations.normalizeWork(work,f.parent,work));
 const pricing=require('../src/services/bonratePricing'),finance=require('../src/services/blOperationalCosts');
 work.revenueSnapshot={pricingStatus:'PRICED',pricingSource:'SHIPPING_ROUTE',currency:'IDR',unit:'RIT',quantity:'1',unitPrice:'100.00',amount:'100.00',pricingBasis:pricing.basis(work)};
 const charge={id:'existing-revenue',kind:'REVENUE',status:'APPROVED',jobId:'job',tariffKey:null,payments:[],invoiceItem:{id:'invoice'},tariffSnapshot:{type:'BONRATE_REVENUE',economicPurpose:'COMPANY_REVENUE',source:'BONRATE',billId:'a',journeyId:'j',workId:work.id,sourceFingerprint:finance.fingerprint(work)}};
 work.revenue={chargeId:charge.id};f.parent.data.driverOperations.works=[work];
 let creates=0;f.tx.jobCharge.findUnique=async({where})=>where.id===charge.id?charge:null;f.tx.jobCharge.create=async()=>{creates++;throw Error('Duplicate revenue created');};
 const saved=await operations.saveWork(f.tx,{id:'staff',role:'ADMIN'},'j',work.id,{version:1,work:{...work,notes:'Administrative edit',revenue:{chargeId:'forged'}}});
 assert.equal(saved.revenue.chargeId,charge.id);assert.equal(creates,0);assert.equal(charge.status,'APPROVED');assert.equal(charge.invoiceItem.id,'invoice');
});

test('historical director references alone do not block deletion, but actual payment and invoice links still do',async()=>{
 for(const mode of ['approval-only','payment','invoice']){
  const f=fixture(),charge={id:'cost',kind:'COST',status:'VOID',jobId:'job',payments:mode==='payment'?[{id:'paid',amount:'100.00'}]:[],invoiceItem:mode==='invoice'?{id:'invoice-item'}:null,tariffSnapshot:{source:'BONRATE',type:'OPERATIONAL_COST',billId:'a',journeyId:'j',workId:f.work.id}};
  const approvals=[{id:'historical-approval',entityId:charge.id,status:'APPROVED'},{id:'historical-authorization',status:'SUBMITTED',payload:{chargeId:charge.id}}],beforeApprovals=structuredClone(approvals),before=structuredClone(f.parent.data),deleted=[];
  f.tx.directorApproval.findMany=async()=>approvals;
  f.tx.jobCharge.findMany=async query=>{assert.deepEqual(query.include,{payments:true,invoiceItem:true});return [charge];};
  f.tx.jobCharge.delete=async({where})=>{assert.equal(mode,'approval-only','Financially linked charge must not be deleted');deleted.push(where.id);};
  const call=()=>scoped.deleteWork(f.tx,{id:'staff',role:'ADMIN'},'a',f.work.id,{version:1});
  if(mode==='approval-only'){
   const result=await call();assert.equal(result.deleted,true);assert.deepEqual(deleted,[charge.id]);
   assert.deepEqual(f.parent.data.driverOperations.works,before.driverOperations.works.filter(w=>w.id!==f.work.id));
   assert.deepEqual(f.parent.data.driverOperations.recaps,before.driverOperations.recaps);
  }else{
   await assert.rejects(call,e=>e.status===409&&/pembayaran\/invoice/i.test(e.message),mode);assert.deepEqual(deleted,[]);assert.equal(f.writes.length,0);assert.deepEqual(f.parent.data,before);
  }
  assert.deepEqual(approvals,beforeApprovals,'Stored approval history must remain untouched');
 }
});
