const {isDeepStrictEqual}=require('node:util');
const {fail,text,choice,money}=require('./jpt');
const {key,onDate,score}=require('./driverTariffs');
const operationalLabel=value=>/\b(?:BURUH|RET|TRUCKING|BONGKAR|MUAT|CLEANING|LOADING|UNLOADING|STEVEDORING)\b/i.test(String(value||''));
function regionMatches(row,work,input){
 if(work.tariffArea==='CITY'){
  const cityAlias=work.truckingType==='INTERNAL'?'TRUCKING SCMU DALAM KOTA':work.truckingType==='EXTERNAL'?'TRUCKING LUAR DALAM KOTA':null;
  return key(row.routeDestination)===input.tariffRegion||Boolean(cityAlias&&key(row.routeDestination)===key(cityAlias));
 }
 return !operationalLabel(row.routeDestination)&&key(row.routeDestination)===input.tariffRegion;
}
function fields(input,before){
 const value=name=>input[name]===undefined?before?.[name]:input[name];
 const truckingType=value('truckingType')==null?null:choice(value('truckingType'),['INTERNAL','EXTERNAL'],'Jenis trucking');
 const cargo=value('cargoCategory'),weight=value('actualWeightKg');
 let actualWeightKg=null;
 if(weight!==''&&weight!=null){fail(typeof weight==='string'&&/^\d+(?:\.\d+)?$/.test(weight),'Isi berat aktual dalam kg sebagai angka desimal.');const amount=money(weight);fail(amount.gt(0)&&amount.lte('999999999999'),'Berat aktual harus lebih dari nol.');actualWeightKg=amount.toFixed();}
 const requestedTrips=value('tripCount')===undefined?1:value('tripCount');
 fail(typeof requestedTrips==='number'&&Number.isSafeInteger(requestedTrips)&&requestedTrips>0,'Isi jumlah rit sebagai bilangan bulat positif.');
 const sameType=before&&(input.rateType===undefined||input.rateType===before.rateType);
 const tripCount=sameType?(before.tripCount??1):1;
 const tariffArea=value('tariffArea')==null?null:choice(value('tariffArea'),['CITY','OUTSIDE'],'Kawasan tarif');
 const tariffRegion=tariffArea==='CITY'?'Dalam kota':text(value('tariffRegion'),'Wilayah tarif',300,true);
 if(tariffArea==='OUTSIDE')fail(tariffRegion&&key(tariffRegion)!==key('Dalam kota'),'Pilih wilayah luar kota dari tarif Shipping Routes aktif.');
 const rawUnit=value('wageUnit');
 const requestedUnit=rawUnit==null||rawUnit===''?null:choice(String(rawUnit).trim().toUpperCase(),['RIT','SAK','TON'],'Satuan upah');
 fail(requestedUnit!=='SAK'||String(before?.wageUnit||'').trim().toUpperCase()==='SAK','Satuan SAK hanya dapat dipertahankan pada pekerjaan lama.');
 const wageUnit=sameType?unitOf(before):(value('rateType')==='TONASE'?'TON':'RIT');
 return {...(truckingType?{truckingType}:{}),cargoCategory:cargo==null||cargo===''?null:choice(cargo,['MIXED','NON_MIXED'],'Kategori muatan'),tariffRegion,tariffArea,actualWeightKg,wageUnit,tripCount,carrierName:text(value('carrierName'),'Carrier',200,true)};
}
function unitOf(work){return work.wageUnit||(work.rateType==='TONASE'?'TON':'RIT');}
function quantityOf(work,unit){
 if(unit==='RIT')return String(work.tripCount??1);
 if(unit==='TON')return work.actualWeightKg?money(work.actualWeightKg).div(1000).toFixed():null;
 const count=(work.deliveries||[]).flatMap(d=>d.items||[]).filter(i=>String(i.collyType||'').trim().toUpperCase()==='SAK').reduce((total,i)=>total.plus(i.collyCount||0),money(0));
 return count.gt(0)?count.toFixed():null;
}
function scopeOf(work){const routes=[...new Set((work.deliveries||[]).map(d=>d.routeId||null))];return {...(work.truckingType?{truckingType:work.truckingType}:{}),routeId:work.routeId||((work.economicPurpose==='OPERATIONAL_EXPENSE'||!work.tariffArea)&&routes.length===1?routes[0]:null),ownershipType:work.truckingType==='INTERNAL'?'OWN':work.truckingType==='EXTERNAL'?'VENDOR':work.vehicleOwnershipType||null,carrierName:key(work.carrierName)||null};}
function containerBasis(work){return (work.containers?.length?work.containers:work.containerNumber?[{number:work.containerNumber,size:work.size}]:[]).map(c=>({number:key(c.number),size:String(c.size||'')})).sort((a,b)=>a.number.localeCompare(b.number));}
function basis(work){const unit=unitOf(work),containers=containerBasis(work),sizes=[...new Set(containers.map(c=>c.size))];return {containers,...(work.tariffArea?{tariffArea:work.tariffArea}:{}),tariffRegion:key(work.tariffRegion)||null,rateType:work.rateType,actualWeightKg:unit==='TON'?work.actualWeightKg||null:null,date:work.receivedDate||null,size:sizes.length===1?sizes[0]:containers.length?'':String(work.size||''),origin:key(work.origin),vehicleNumber:key(work.vehicleNumber),unit,quantity:quantityOf(work,unit),...scopeOf(work)};}
async function expenseSnapshot(tx,work,input){
 const {unit,quantity}=input;
 const result={pricingStatus:'UNPRICED',pricingReason:null,tariffRegion:work.tariffRegion||null,rateType:work.rateType,quantity,unit,unitPrice:null,amount:null,currency:'IDR',tariffId:null,tariffVersion:null,pricingBasis:input,pricedAt:new Date().toISOString()};
 const unknown=reason=>({...result,pricingReason:reason});
 if(!['RB','RK','RBS','TONASE'].includes(work.rateType))return unknown('NO_MATCHING_TARIFF');
 if(unit==='TON'&&!quantity)return unknown('MISSING_ACTUAL_WEIGHT');
 if(unit==='SAK'&&!quantity)return unknown('MISSING_SACK_QUANTITY');
 if(!input.date)return unknown('MISSING_DATE');
 const rows=await tx.jptTariff.findMany({where:{category:'OPERATING_COST',enabled:true,confirmationRequired:false,rateType:work.rateType,unit},include:{operatingCostType:true}});
 const matches=rows.filter(r=>r.category==='OPERATING_COST'&&r.rateType===work.rateType&&r.unit===unit&&r.operatingCostType?.isActive===true&&r.effectiveFrom&&onDate(r,input.date)&&(!r.routeId||r.routeId===input.routeId)&&(!r.ownershipType||r.ownershipType===input.ownershipType)&&(!r.carrierName||key(r.carrierName)===input.carrierName)).map(row=>({row,score:score(row,{size:input.size,origin:work.origin,destination:work.tariffRegion,vehicleNumber:work.vehicleNumber})})).filter(m=>m.score>=0).map(m=>({...m,score:m.score+Number(Boolean(m.row.routeId))+Number(Boolean(m.row.ownershipType))+Number(Boolean(m.row.carrierName))})).sort((a,b)=>b.score-a.score);
 if(!matches.length)return unknown('NO_MATCHING_TARIFF');
 if(matches[1]?.score===matches[0].score)return unknown('AMBIGUOUS_TARIFF');
 const rate=matches[0].row;
 if(rate.unitPrice==null||String(rate.unitPrice).trim()===''||!money(rate.unitPrice).isFinite()||money(rate.unitPrice).lt(0))return unknown('MISSING_PRICE');
 const amount=money(rate.unitPrice).mul(quantity);if(amount.gt('999999999999'))return unknown('AMOUNT_OUT_OF_RANGE');
 const type=rate.operatingCostType;
 return {...result,pricingStatus:'PRICED',pricingSource:'OPERATING_COST',vatIncluded:false,vatRate:null,unitPrice:money(rate.unitPrice).toFixed(2),amount:amount.toFixed(2),tariffId:rate.id,tariffVersion:rate.version,code:rate.code||null,routeOrigin:rate.routeOrigin||null,routeDestination:rate.routeDestination||null,vehicleNumber:rate.vehicleNumber||null,operatingCostType:{id:type.id,code:type.code,name:type.name,defaultUnit:type.defaultUnit}};
}
async function snapshot(tx,work,before){
 const input=basis(work);
 const companyRevenue=work.economicPurpose==='COMPANY_REVENUE';
 const previous=work.economicPurpose==='OPERATIONAL_EXPENSE'?before?.expenseSnapshot:companyRevenue?before?.revenueSnapshot:before?.wageSnapshot;
 // Missing fields in frozen historical bases are not permission to hide edits.
 // Compare the effective before/work basis before projecting to its old shape.
 const previousBasis=previous?.pricingBasis,projected={...input};
 const legacyUnit=work.rateType==='TONASE'?'TON':'RIT';
 if(previousBasis)for(const name of ['containers','tariffArea','routeId','ownershipType','carrierName','unit','quantity','truckingType'])if(!Object.hasOwn(previousBasis,name))delete projected[name];
 const sameHistorical=previousBasis&&before&&isDeepStrictEqual(basis(before),input)&&isDeepStrictEqual(projected,previousBasis)&&(Object.hasOwn(previousBasis,'unit')||(input.unit===legacyUnit&&(!previous.unit||previous.unit===legacyUnit)&&(input.unit!=='RIT'||input.quantity==='1')));
 if(previous?.pricingStatus==='PRICED'&&(isDeepStrictEqual(input,previousBasis)||sameHistorical))return structuredClone(previous);
 if(work.economicPurpose==='OPERATIONAL_EXPENSE')return expenseSnapshot(tx,work,input);
 const {unit,quantity}=input;
 if(work.tariffArea==='OUTSIDE'){
  const regions=await tx.jptTariff.findMany({where:{category:'OTHER',enabled:true,confirmationRequired:false,cargoType:{in:['RB','RK','RBS','TONASE']},routeDestination:{not:null}}});
  fail(input.tariffRegion&&input.tariffRegion!==key('Dalam kota')&&!operationalLabel(work.tariffRegion)&&regions.some(r=>r.category==='OTHER'&&['RB','RK','RBS','TONASE'].includes(r.cargoType)&&onDate(r,input.date||new Date().toISOString().slice(0,10))&&key(r.routeDestination)===input.tariffRegion),'Pilih wilayah luar kota dari tarif Shipping Routes aktif.');
 }
 const result={pricingStatus:'UNPRICED',pricingReason:null,tariffRegion:work.tariffRegion||null,rateType:work.rateType,quantity,unit,unitPrice:null,amount:null,currency:'IDR',tariffId:null,tariffVersion:null,pricingBasis:input,pricedAt:new Date().toISOString()};
 const unknown=reason=>({...result,pricingReason:reason});
 if(!input.tariffRegion)return unknown('MISSING_REGION');
 if(unit==='TON'&&!quantity)return unknown('MISSING_ACTUAL_WEIGHT');
 if(unit==='SAK'&&!quantity)return unknown('MISSING_SACK_QUANTITY');
 if(!input.date)return unknown('MISSING_DATE');
 const scoped=r=>(!r.routeId||r.routeId===input.routeId)&&(!r.ownershipType||r.ownershipType===input.ownershipType)&&(!r.carrierName||key(r.carrierName)===input.carrierName);
 const scope={size:input.size,origin:work.origin,destination:work.tariffRegion,vehicleNumber:work.vehicleNumber};
 const rank=rows=>rows.filter(r=>r.unit===unit&&regionMatches(r,work,input)&&onDate(r,input.date)&&scoped(r)).map(row=>({row,score:score({...row,routeDestination:work.tariffRegion},scope)})).filter(m=>m.score>=0).map(m=>({...m,score:m.score+Number(Boolean(m.row.routeId))})).sort((a,b)=>b.score-a.score);
 const shipping=await tx.jptTariff.findMany({where:{category:'OTHER',enabled:true,confirmationRequired:false,cargoType:work.rateType,unit,OR:[{size:null},{size:input.size}]}});
 let matches=rank(shipping.filter(r=>r.category==='OTHER'&&['RB','RK','RBS','TONASE'].includes(r.cargoType)&&r.cargoType===work.rateType));
 let pricingSource='SHIPPING_ROUTE';
 if(!matches.length&&!companyRevenue){
  const legacy=await tx.jptTariff.findMany({where:{category:'DRIVER_BON',enabled:true,confirmationRequired:false,rateType:work.rateType,unit,OR:[{size:null},{size:input.size}]}});
  matches=rank(legacy.filter(r=>r.category==='DRIVER_BON'&&r.rateType===work.rateType));pricingSource='DRIVER_BON';
 }
 if(!matches.length)return unknown('NO_MATCHING_TARIFF');
 if(matches[1]?.score===matches[0].score)return unknown('AMBIGUOUS_TARIFF');
 const rate=matches[0].row;
 if(rate.unitPrice==null||String(rate.unitPrice).trim()===''||!money(rate.unitPrice).isFinite()||money(rate.unitPrice).lt(0))return unknown('MISSING_PRICE');
 const amount=money(rate.unitPrice).mul(quantity);if(amount.gt('999999999999'))return unknown('AMOUNT_OUT_OF_RANGE');
 return {...result,pricingStatus:'PRICED',pricingSource,...(companyRevenue?{vatIncluded:false,vatRate:null}:{}),unitPrice:money(rate.unitPrice).toFixed(2),amount:amount.toFixed(2),tariffId:rate.id,tariffVersion:rate.version,code:rate.code||null,routeOrigin:rate.routeOrigin||null,routeDestination:rate.routeDestination||null,vehicleNumber:rate.vehicleNumber||null,effectiveFrom:rate.effectiveFrom?new Date(rate.effectiveFrom).toISOString().slice(0,10):null,effectiveTo:rate.effectiveTo?new Date(rate.effectiveTo).toISOString().slice(0,10):null};
}
function previewContainers(row,input,before){
 const billId=input.billId===undefined?before?.billId:input.billId;
 const bill=row.bills.find(b=>b.id===billId);
 if(!bill)return null; // Legacy unallocated work follows aggregate normalization.
 const scoped=require('./billDriverOperations');
 const numbers=input.containerNumbers===undefined?(input.containerNumber?[input.containerNumber]:before?.containerNumbers||[before?.containerNumber]):input.containerNumbers;
 fail(Array.isArray(numbers)&&numbers.length>0&&numbers.length<=100&&numbers.every(n=>typeof n==='string'&&key(n))&&new Set(numbers.map(key)).size===numbers.length,'Pilih kontainer pekerjaan yang valid.');
 const containers=numbers.map(n=>{const c=scoped.assertContainerIdentity(bill,row,n);return {number:c.number,size:String(c.size||''),seal:c.seal||null};});
 for(const old of before?.containers||[]){const current=scoped.assertContainerIdentity(bill,row,old.number);fail(String(current.size||'')===String(old.size||'')&&(!Object.hasOwn(old,'seal')||key(current.seal)===key(old.seal)),'Identitas atau ukuran kontainer pada B/L berubah. Periksa pekerjaan.',409);}
 return {containerNumbers:containers.map(c=>c.number),containers,containerNumber:containers[0].number,containerKey:key(containers[0].number),size:containers[0].size};
}
async function preview(tx,user,row,body,before){
 const operations=require('./driverOperations'),deliveries=require('./driverDeliveries');
 fail(!before||['DRAFT','REJECTED','SUBMITTED','VERIFIED'].includes(before.status),'Pekerjaan dibatalkan atau berstatus tidak dikenal tidak dapat diubah.',409);
 fail(!before?.payrollId,'Pekerjaan sudah dikunci dalam rekap upah.',409);
 fail(!before?.dispatches?.length||body.work?.billId===undefined||body.work.billId===before.billId,'B/L pekerjaan dengan surat tugas tersimpan tidak dapat dialihkan.',409);
 if(before?.billId){const bill=row.bills.find(b=>b.id===before.billId);fail(bill,'B/L pekerjaan tidak tersedia.',409);require('./billDriverOperations').currentWorkContainer(bill,before);}
 const selected=previewContainers(row,body.work,before);
 const source={...body.work,...selected};
 const assigned=await deliveries.resolveCatalogs(tx,await require('./driverIdentity').resolve(tx,source,before,{allowUnclassified:!before||before.recordingPolicy==='POST_DELIVERY'}),before);
 const work={...operations.normalizeWork(assigned,row,before),...selected};
 const saved=await snapshot(tx,work,before);
 return work.economicPurpose==='OPERATIONAL_EXPENSE'?{economicPurpose:'OPERATIONAL_EXPENSE',expenseSnapshot:saved,wageSnapshot:saved}:work.economicPurpose==='COMPANY_REVENUE'?{economicPurpose:'COMPANY_REVENUE',revenueSnapshot:saved,wageSnapshot:saved}:{wageSnapshot:saved};
}
async function previewJourney(tx,user,id,body){
 fail(require('./jpt').STAFF.includes(user?.role),'Hanya staf internal yang dapat mencatat bonrate.',403);
 const journeys=require('./journeys'),row=await journeys.get(tx,id);journeys.mutable(row,require('./jpt').integer(body.version,'Versi'));
 fail(body.work&&typeof body.work==='object','Isi pekerjaan angkut.');
 const before=body.work.id?require('./driverOperations').state(row).works.find(w=>w.id===body.work.id):null;
 fail(!body.work.id||before,'Bonrate tidak ditemukan.',404);
 return preview(tx,user,row,body,before);
}
async function previewBill(tx,user,id,body){
 const scoped=require('./billDriverOperations'),ctx=await scoped.writable(tx,user,id,body.version);
 fail(body.work&&typeof body.work==='object','Isi pekerjaan angkut.');
 const before=body.work.id?scoped.selectedWork(ctx,body.work.id):null;
 fail(!before||!require('./driverDeliveries').billIds(before).some(b=>b!==id),'Pekerjaan bersama harus diubah melalui pengiriman.',409);
 fail(!body.work.billId||body.work.billId===id,'Pekerjaan harus tetap pada B/L ini.');
 fail(!body.work.deliveries?.some(d=>d.billId!==id),'Pengantaran lintas B/L harus dicatat melalui pengiriman.',409);
 // The shared preview resolves and checks every selected container, including
 // containerNumbers-only requests; client-supplied sizes are never authoritative.
 return preview(tx,user,ctx.parent,{...body,work:{...body.work,billId:id}},before);
}
module.exports={fields,basis,snapshot,previewJourney,previewBill};
