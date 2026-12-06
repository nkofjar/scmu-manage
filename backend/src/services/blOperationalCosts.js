const {fail,money,audit}=require('./jpt');
const deliveries=require('./driverDeliveries');
const {isTrashed}=require('./registerLifecycle');
const json=value=>JSON.parse(JSON.stringify(value));
const sourceKey=work=>'OPS_WORK:'+work.id;
const isRevenue=work=>work.economicPurpose==='COMPANY_REVENUE';
const isExpense=work=>work.economicPurpose==='OPERATIONAL_EXPENSE';
const metadataKey=work=>isRevenue(work)?'revenue':'operationalCost';
const chargeKind=work=>isRevenue(work)?'REVENUE':'COST';
const snapshotType=work=>isRevenue(work)?'BONRATE_REVENUE':'OPERATIONAL_COST';
function fingerprint(work){
 const basis={billIds:deliveries.billIds(work).sort(),containerKey:require('./driverTariffs').key(work.containerNumber),size:work.size,rateType:work.rateType,receivedDate:work.receivedDate,routes:[...new Set((work.deliveries||[]).map(d=>d.routeId||null))].sort()};
 // Preserve absent legacy classification signatures; explicit classification is a financial input.
 if(work.truckingType==='INTERNAL'||work.truckingType==='EXTERNAL')basis.truckingType=work.truckingType;
 // Preserve legacy signatures; modern prices are authoritative saved wage inputs.
 if(isRevenue(work)){basis.economicPurpose=work.economicPurpose;const {pricedAt,...revenue}=work.revenueSnapshot||{};basis.revenueSnapshot=revenue;}
 else if(isExpense(work)){basis.economicPurpose=work.economicPurpose;const {pricedAt,...expense}=work.expenseSnapshot||{};basis.expenseSnapshot=expense;}
 else if(work.wageSnapshot!=null){const {pricedAt,...wage}=work.wageSnapshot;basis.wageSnapshot=wage;}
 if(Array.isArray(work.containerNumbers))basis.containers=work.containerNumbers.map(number=>{
  const key=require('./driverTariffs').key,source=(work.containers||[]).find(c=>key(c.number)===key(number));
  return {number:key(number),size:String(source?.size||''),seal:key(source?.seal)};
 }).sort((a,b)=>a.number.localeCompare(b.number));
 return require('./canonicalDigest').digest(basis);
}
const eligible=work=>work.recordingPolicy==='POST_DELIVERY'&&!['CANCELLED','REJECTED'].includes(work.status)&&deliveries.hasChildren(work)&&work.deliveries.every(deliveries.complete);
async function price(tx,work){
 const ids=deliveries.billIds(work);
 if(ids.length!==1)return {pricingReason:'MULTIPLE_BL'};
 const saved=isExpense(work)?work.expenseSnapshot:isRevenue(work)?work.revenueSnapshot:work.wageSnapshot;
 if(saved?.pricingStatus==='PRICED'){
  const wage=saved,amount=money(wage.amount),quantity=money(wage.quantity),unitPrice=money(wage.unitPrice);
  fail(wage.amount!=null&&wage.quantity!=null&&wage.unitPrice!=null&&amount.isFinite()&&amount.gte(0)&&amount.lte('999999999999')&&quantity.isFinite()&&quantity.gt(0)&&unitPrice.isFinite()&&unitPrice.gte(0)&&['RIT','SAK','TON'].includes(wage.unit),'Snapshot upah sopir tidak valid.',409);
  if(isRevenue(work))fail(wage.pricingSource==='SHIPPING_ROUTE'&&wage.currency==='IDR'&&quantity.mul(unitPrice).toDecimalPlaces(2).eq(amount),'Snapshot pendapatan perusahaan tidak valid.',409);
  if(isExpense(work))fail(wage.pricingSource==='OPERATING_COST'&&wage.currency==='IDR'&&quantity.mul(unitPrice).toDecimalPlaces(2).eq(amount),'Snapshot biaya operasional tidak valid.',409);
  return {...(isExpense(work)?{expenseSnapshot:json(wage),operatingCostType:json(wage.operatingCostType||null)}:isRevenue(work)?{revenueSnapshot:json(wage)}:{wageSnapshot:json(wage)}),tariff:json({...wage,id:wage.tariffId,version:wage.tariffVersion,category:isExpense(work)?'OPERATING_COST':wage.pricingSource==='SHIPPING_ROUTE'?'OTHER':'DRIVER_BON'}),line:{description:(isExpense(work)?'Biaya operasional Bonrate ':isRevenue(work)?'Pendapatan Bonrate ':'Upah sopir ')+work.rateType+(wage.tariffRegion?' - '+wage.tariffRegion:''),quantity:quantity.toFixed(Math.max(4,quantity.decimalPlaces())),unit:wage.unit,unitPrice:unitPrice.toFixed(2),amount:amount.toFixed(2),...((isRevenue(work)||isExpense(work))&&Object.hasOwn(wage,'vatIncluded')?{vatIncluded:wage.vatIncluded}:{}),...((isRevenue(work)||isExpense(work))&&Object.hasOwn(wage,'vatRate')?{vatRate:wage.vatRate}:{})},amount};
 }
 if(isExpense(work)||isRevenue(work)||saved!=null)return {pricingReason:saved?.pricingReason||(isExpense(work)?'EXPENSE_UNPRICED':isRevenue(work)?'REVENUE_UNPRICED':'WAGE_UNPRICED')};
 const routes=[...new Set((work.deliveries||[]).map(d=>d.routeId||null))],routeId=routes.length===1?routes[0]:null;
 const date=work.receivedDate;
 const rows=await tx.jptTariff.findMany({where:{category:'OPERATING_COST',enabled:true,confirmationRequired:false,rateType:work.rateType},include:{operatingCostType:true}});
 const valid=rows.filter(r=>r.category==='OPERATING_COST'&&r.enabled&&!r.confirmationRequired&&r.rateType===work.rateType&&r.operatingCostType?.isActive&&r.unit===(work.rateType==='TONASE'?'TON':'RIT')&&money(r.unitPrice).gt(0)&&(!r.size||String(r.size)===String(work.size))&&(!r.routeId||r.routeId===routeId)&&!r.ownershipType&&!r.vehicleNumber&&!r.routeOrigin&&!r.routeDestination&&r.effectiveFrom&&new Date(r.effectiveFrom).toISOString().slice(0,10)<=date&&(!r.effectiveTo||new Date(r.effectiveTo).toISOString().slice(0,10)>=date));
 if(!valid.length)return {pricingReason:'NO_RATE'};
 const score=r=>Number(Boolean(r.size))+Number(Boolean(r.routeId));
 const best=Math.max(...valid.map(score)),matches=valid.filter(r=>score(r)===best);
 if(matches.length!==1)return {pricingReason:'AMBIGUOUS_RATE'};
 const tariff=matches[0];let quantity=money(1);
 // Historical package weights are not an actual delivered-total basis.
 if(work.rateType==='TONASE')return {pricingReason:'MISSING_ACTUAL_WEIGHT'};
 const amount=quantity.mul(tariff.unitPrice).toDecimalPlaces(2);
 fail(amount.gt(0)&&amount.lte('999999999999'),'Jumlah biaya operasional tidak valid.');
 const type=tariff.operatingCostType;
 return {tariff:json({...tariff,unitPrice:money(tariff.unitPrice).toFixed(2)}),operatingCostType:{id:type.id,code:type.code,name:type.name,defaultUnit:type.defaultUnit},line:{description:tariff.description,quantity:quantity.toFixed(4),unit:tariff.unit,unitPrice:money(tariff.unitPrice).toFixed(2),amount:amount.toFixed(2)},amount};
}
function assertChargeRoot(charge,journey,work,signature){
 const source=charge.tariffSnapshot,bill=journey.bills.find(b=>b.id===source?.billId);
 fail(charge.kind===chargeKind(work)&&source?.type===snapshotType(work)&&(!isRevenue(work)||source.economicPurpose==='COMPANY_REVENUE')&&(!isExpense(work)||source.economicPurpose==='OPERATIONAL_EXPENSE')&&source.source==='BONRATE'&&source.workId===work.id&&source.journeyId===journey.id&&bill&&charge.jobId===bill.jobId&&!source.driverPayrollSnapshot&&!source.driverBonId&&(charge.tariffKey==null||charge.tariffKey===sourceKey(work)),'Referensi transaksi bonrate tidak sesuai dengan sumber B/L atau pekerjaan.',409);
 fail(source.sourceFingerprint!==signature||deliveries.billIds(work).includes(bill.id),'Referensi B/L transaksi bonrate tidak sesuai.',409);
 deliveries.assertMutableSources(journey,{billId:bill.id});
}
async function syncWork(tx,user,journeyId,workId,staged=null){
 const journey=staged?.journey||await require('./journeys').get(tx,journeyId),ops=staged?.ops||require('./driverOperations').state(journey),work=ops.works.find(w=>w.id===workId);
 fail(work,'Bonrate tidak ditemukan.',404);
 fail(!require('./driverOperations').payrollDeleteBlockedReason(ops,work),'Pekerjaan sudah dikunci dalam rekap upah.',409);
 if(work.recordingPolicy!=='POST_DELIVERY')return {changed:false};
 const key=sourceKey(work),signature=fingerprint(work);
 let current=await tx.jobCharge.findUnique({where:{tariffKey:key},include:{payments:true,invoiceItem:true}});
 if(current)assertChargeRoot(current,journey,work,signature);
 // The durable metadata reference is an independent root, not a fallback for
 // tariffKey. Retired rows may still carry invoice/payment links.
 const linkedId=work[metadataKey(work)]?.chargeId;
 if(linkedId){
  const linked=await tx.jobCharge.findUnique({where:{id:linkedId},include:{payments:true,invoiceItem:true}});
  fail(linked,'Referensi transaksi bonrate tidak tersedia; transaksi tidak dibuat ulang.',409);
  assertChargeRoot(linked,journey,work,signature);
  await require('./jpt').mutableJob(tx,linked.jobId);
  const retired=['REJECTED','VOID'].includes(linked.status);
  if(retired||current&&current.id!==linked.id)fail(!(linked.payments||[]).length&&!linked.invoiceItem,'Transaksi bonrate historis terkait pembayaran/invoice dan tidak dapat diganti.',409);
  fail(!current||current.id===linked.id||retired,'Bonrate memiliki referensi transaksi aktif ganda.',409);
  if(!current&&!retired)current=linked;
 }
 require('./journeys').mutable(journey);deliveries.assertMutableSources(journey,work);if(current?.tariffSnapshot?.billId)deliveries.assertMutableSources(journey,{billId:current.tariffSnapshot.billId});
 for(const id of new Set([...deliveries.billIds(work).map(id=>journey.bills.find(b=>b.id===id)?.jobId),current?.jobId].filter(Boolean)))await require('./jpt').mutableJob(tx,id);
 if(eligible(work)){
  const key=require('./driverTariffs').key;
  if(Array.isArray(work.containerNumbers))for(const number of work.containerNumbers){
   const source=(work.containers||[]).find(c=>key(c.number)===key(number)),{selected}=deliveries.container(journey,work.billId,number);
   fail(source&&String(source.size||'')===String(selected.size||'')&&key(source.seal)===key(selected.seal),'Identitas kontainer bonrate berubah.',409);
  }
  for(const child of work.deliveries){
   const {selected}=deliveries.container(journey,child.billId,child.containerNumber);
   const source=Array.isArray(work.containerNumbers)?(work.containers||[]).find(c=>key(c.number)===key(child.containerNumber)):work;
   fail(source&&String(selected.size||'')===String(source.size||'')&&(!child.size||String(child.size)===String(selected.size))&&key(child.seal)===key(selected.seal),'Identitas kontainer pengantaran berubah.',409);
  }
 }
 fail(!current||current.kind===chargeKind(work)&&(!isRevenue(work)||current.tariffSnapshot?.type==='BONRATE_REVENUE'&&current.tariffSnapshot?.economicPurpose==='COMPANY_REVENUE'),'Semantik keuangan bonrate berbeda dari transaksi tersimpan. Rekonsiliasi historis diperlukan; transaksi tidak diubah.',409);
 if(current&&current.status==='APPROVED'&&current.tariffSnapshot?.sourceFingerprint===signature&&eligible(work)){
  const metadata={pricingStatus:current.actualAmount==null?'UNPRICED':'PRICED',pricingReason:current.actualAmount==null?'MISSING_ACTUAL_AMOUNT':null,sourceFingerprint:signature,chargeId:current.id},changed=!require('node:util').isDeepStrictEqual(work[metadataKey(work)],metadata);
  work[metadataKey(work)]=metadata;
  if(changed&&!staged)await tx.shippingJourney.update({where:{id:journeyId},data:{data:{...journey.data,driverOperations:ops},version:{increment:1}}});
  return {changed,charge:current};
 }
 // Validate replacement pricing before superseding any existing financial row.
 const prepared=eligible(work)?await price(tx,work):{pricingReason:'WORK_NOT_ACTIVE'};
 if(current){
  fail(!(current.payments||[]).length&&!current.invoiceItem,'Biaya bonrate sudah dipakai dalam transaksi keuangan dan tidak dapat diganti.',409);
  await tx.jobCharge.update({where:{id:current.id},data:{status:'REJECTED',tariffKey:null,notes:'Superseded/cancelled operational work cost; immutable source snapshot retained.'}});
  await audit(tx,user,'BL_BONRATE_COST_SUPERSEDED','JobOrder',current.jobId,{seaBillId:current.tariffSnapshot?.billId,chargeId:current.id,workId});
 }
 let result=prepared;
 const billIds=deliveries.billIds(work),bill=billIds.length===1?journey.bills.find(b=>b.id===billIds[0]&&!isTrashed(b)):null;
 if(!bill&&result.amount!=null)result={pricingReason:'BILL_UNAVAILABLE'};
 let charge=null;
 if(result.amount!=null){
  const snapshot=json({type:snapshotType(work),...((isRevenue(work)||isExpense(work))?{economicPurpose:work.economicPurpose}:{}),source:'BONRATE',approvalPolicy:'NONE',billId:bill.id,journeyId,workId,bonrateNumber:work.number,truckingType:work.truckingType||null,driverId:work.driverId||null,driverName:work.driverName||null,containerNumber:work.containerNumber,...(Array.isArray(work.containerNumbers)?{containerNumbers:work.containerNumbers,containers:work.containers}:{}),rateType:work.rateType,sourceFingerprint:signature,tariff:result.tariff,expenseSnapshot:result.expenseSnapshot,wageSnapshot:result.wageSnapshot,revenueSnapshot:result.revenueSnapshot,operatingCostType:result.operatingCostType,line:result.line,currency:'IDR'});
  charge=await tx.jobCharge.create({data:{jobId:bill.jobId,kind:chargeKind(work),status:'APPROVED',costSource:'INTERNAL',costCategory:'OTHER',vendorId:null,shipmentId:null,tariffKey:key,description:result.line.description,estimatedAmount:result.amount,actualAmount:result.amount,tariffSnapshot:snapshot,createdById:user.id}});
  await audit(tx,user,isRevenue(work)?'BL_BONRATE_REVENUE_RECORDED':'BL_BONRATE_COST_RECORDED','JobOrder',bill.jobId,{seaBillId:bill.id,workId,chargeId:charge.id,snapshot});
 }
 const metadata={pricingStatus:charge?'PRICED':'UNPRICED',pricingReason:result.pricingReason||null,sourceFingerprint:signature,chargeId:charge?.id||null};
 const changed=Boolean(current||charge)||JSON.stringify(work[metadataKey(work)])!==JSON.stringify(metadata);
 if(changed){
  work[metadataKey(work)]=metadata;
  if(!staged)await tx.shippingJourney.update({where:{id:journeyId},data:{data:{...journey.data,driverOperations:ops},version:{increment:1}}});
  const touched=new Set([...billIds,current?.tariffSnapshot?.billId].filter(Boolean));
  if(current||charge)for(const id of touched)if(journey.bills.some(b=>b.id===id&&!isTrashed(b)))await tx.seaBill.update({where:{id},data:{version:{increment:1}}});
 }
 return {changed,charge,...metadata};
}
const visibleCharge=c=>c.kind==='COST'&&!['REJECTED','VOID'].includes(c.status)&&!c.tariffSnapshot?.driverBonId&&!c.tariffSnapshot?.driverPayrollSnapshot;
function pendingWork(work,billId){const wage=isExpense(work)?work.expenseSnapshot:work.wageSnapshot;return {id:'UNPRICED:'+work.id,...(isExpense(work)?{economicPurpose:'OPERATIONAL_EXPENSE'}:{}),billId,source:'BONRATE',workId:work.id,bonrateNumber:work.number,containerNumber:work.containerNumber||null,truckingType:work.truckingType||null,driverId:work.driverId||null,driverName:work.driverName||null,containerNumbers:Array.isArray(work.containerNumbers)?work.containerNumbers.filter(number=>deliveries.billIds(work).length===1||(work.deliveries||[]).some(d=>d.billId===billId&&d.containerNumber===number)):null,containers:Array.isArray(work.containers)?structuredClone(work.containers.filter(c=>deliveries.billIds(work).length===1||(work.deliveries||[]).some(d=>d.billId===billId&&d.containerNumber===c.number))):null,rateType:work.rateType,quantity:wage!=null?wage.quantity??null:isExpense(work)||work.rateType==='TONASE'?null:'1.0000',unit:wage!=null?wage.unit:work.rateType==='TONASE'?'TON':'RIT',unitPrice:null,totalAmount:null,estimatedAmount:null,actualAmount:null,status:'PENDING',statusLabel:'Belum dihargai',pricingStatus:'UNPRICED',pricingReason:deliveries.billIds(work).length!==1?'MULTIPLE_BL':work.operationalCost?.pricingReason||wage?.pricingReason||'NOT_SYNCED',tariffSnapshot:null,line:null};}
function billRows(bill,charges,works=[]){
 const data=charges.filter(c=>visibleCharge(c)&&c.jobId===bill.jobId&&c.tariffSnapshot?.billId===bill.id).map(c=>({...require('./blWorkspace').presentCost(c),billId:bill.id,billNumber:bill.billNumber||null}));
 for(const work of works.filter(w=>!isRevenue(w)&&eligible(w)&&deliveries.billIds(w).includes(bill.id)))if(!data.some(c=>c.workId===work.id))data.push({...pendingWork(work,bill.id),billNumber:bill.billNumber||null});
 return data;
}
function totals(data){return {totalCost:data.reduce((n,c)=>n.plus(c.pricingStatus==='PRICED'?c.totalAmount||0:0),money(0)).toFixed(2),unpricedCount:data.filter(c=>c.pricingStatus==='UNPRICED').length};}
function billRevenueRows(bill,charges,works=[]){
 const data=charges.filter(c=>c.kind==='REVENUE'&&!['REJECTED','VOID'].includes(c.status)&&c.jobId===bill.jobId&&c.tariffSnapshot?.billId===bill.id).map(c=>({...require('./blWorkspace').presentCost(c),billId:bill.id,billNumber:bill.billNumber||null,economicPurpose:'COMPANY_REVENUE'}));
 for(const work of works.filter(w=>isRevenue(w)&&eligible(w)&&deliveries.billIds(w).includes(bill.id)))if(!data.some(c=>c.workId===work.id)){
  const pending=pendingWork({...work,wageSnapshot:work.revenueSnapshot,operationalCost:work.revenue},bill.id);
  data.push({...pending,billNumber:bill.billNumber||null,kind:'REVENUE',economicPurpose:'COMPANY_REVENUE',pricingReason:deliveries.billIds(work).length!==1?'MULTIPLE_BL':work.revenue?.pricingReason||work.revenueSnapshot?.pricingReason||'NOT_SYNCED'});
 }
 return data;
}
function revenueTotals(data){const summary=totals(data);return {totalRevenue:summary.totalCost,unpricedCount:summary.unpricedCount};}
async function readBill(tx,bill){
 const charges=await tx.jobCharge.findMany({where:{jobId:bill.jobId,kind:{in:['COST','REVENUE']},status:{not:'REJECTED'},tariffSnapshot:{path:['billId'],equals:bill.id}},include:{vendor:{select:{id:true,name:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}]});
 const journey=bill.journeyId?await require('./journeys').get(tx,bill.journeyId):null,works=journey?.data?.driverOperations?.works||[];
 const costs=billRows(bill,charges,works),revenues=billRevenueRows(bill,charges,works),income=revenueTotals(revenues);return {costs,...totals(costs),revenues,workRevenues:revenues,totalRevenue:income.totalRevenue,revenueTotal:income.totalRevenue,unpricedRevenueCount:income.unpricedCount};
}
async function syncBill(tx,user,id,body){
 const bill=await require('./blRegister').get(tx,id);await require('./seaBills').getBill(tx,bill.jobId,id,require('./jpt').integer(body.version,'Versi'));
 if(bill.journeyId){const parent=await require('./journeys').get(tx,bill.journeyId);require('./journeys').mutable(parent);for(const work of parent.data?.driverOperations?.works||[])if(deliveries.billIds(work).includes(id)&&work.recordingPolicy==='POST_DELIVERY')await syncWork(tx,user,parent.id,work.id);}
 const latest=await require('./blRegister').get(tx,id);return {operational:require('./blWorkspace').operationalOf(latest),...await readBill(tx,latest),version:latest.version};
}
module.exports={price,syncWork,syncBill,readBill,billRows,totals,billRevenueRows,revenueTotals,isRevenue,visibleCharge,eligible,fingerprint,sourceKey};
