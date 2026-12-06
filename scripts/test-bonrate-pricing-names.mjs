import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const oldBackend='backend/src/services/driverWorkWages.js',newBackend='backend/src/services/bonratePricing.js';
const oldFields='frontend/src/pages/BL/DriverWageFields.jsx',newFields='frontend/src/pages/BL/BonratePricingFields.jsx';
{
 for(const path of [newBackend,newFields])assert(existsSync(new URL('../'+path,import.meta.url)),`semantic pricing module must exist: ${path}`);
 for(const path of [oldBackend,oldFields])assert(!existsSync(new URL('../'+path,import.meta.url)),`no dead compatibility module: ${path}`);
 const fields=source(newFields);
 assert.match(fields,/export default function BonratePricingFields\(/);
 assert.match(fields,/export function BonrateValueSummary\(/);
 assert.match(fields,/base\+'\/wages\/preview'/,'HTTP compatibility endpoint is unchanged');
 for(const attribute of ['data-driver-wage-fields','data-driver-wage-summary'])assert(fields.includes(attribute),`stable DOM contract: ${attribute}`);
 for(const path of [newFields,'frontend/src/pages/BL/driverDeliveriesModel.mjs','frontend/src/pages/BL/BillDriverOperations.jsx','frontend/src/pages/Shipments/DriverOperations.jsx']){
  assert(!/\b(?:DriverWageFields|DriverWageSummary|driverWageUnit|ServiceTariffFields)\b/.test(source(path)),`no obsolete semantic aliases in ${path}`);
 }
 for(const path of ['frontend/src/pages/BL/BillDriverOperations.jsx','frontend/src/pages/Shipments/DriverOperations.jsx']){
  assert.match(source(path),/import BonratePricingFields,\{BonrateValueSummary\} from/);
  assert.match(source(path),/<BonratePricingFields\b/);assert.match(source(path),/<BonrateValueSummary\b/);
 }
}
const model=await import(new URL('../frontend/src/pages/BL/driverDeliveriesModel.mjs',import.meta.url));
const pricingUnit=model.bonratePricingUnit;
assert.equal(typeof pricingUnit,'function');
assert(!Object.hasOwn(model,'driverWageUnit'),'no compatibility helper export');
for(const rateType of ['RB','RK','RBS','TONASE'])assert.equal(pricingUnit({rateType,wageUnit:'SAK'}),rateType==='TONASE'?'TON':'RIT','new units derive from rate type');
const historical={id:'history',rateType:'RB',wageUnit:'SAK',tripCount:7,recordingPolicy:null,economicPurpose:undefined,wageSnapshot:{pricingStatus:'PRICED',amount:'123.45'}};
assert.equal(pricingUnit(historical),'SAK');
const payload=model.driverWorkPayload(model.editDriverWork(historical));
assert.equal(payload.wageUnit,'SAK');assert.equal(payload.tripCount,7);assert.equal(payload.recordingPolicy,null);
assert(!Object.hasOwn(payload,'wageSnapshot'));assert(!Object.hasOwn(payload,'revenueSnapshot'));
assert.equal(model.blankDriverWork().economicPurpose,'OPERATIONAL_EXPENSE');
const require=createRequire(new URL('../backend/package.json',import.meta.url));
// Block the shared database before loading the real pricing and validation modules.
const prismaPath=require.resolve('./src/prisma');
const previous=require.cache[prismaPath];
require.cache[prismaPath]={id:prismaPath,filename:prismaPath,loaded:true,exports:new Proxy({}, {get(){throw new Error('Unexpected shared database access');}})};
try{
 const pricing=require('./src/services/bonratePricing');
 assert.deepEqual(Object.keys(pricing).sort(),['basis','fields','previewBill','previewJourney','snapshot']);
 const work={rateType:'RB',tariffRegion:'Town',receivedDate:'2026-01-01',containerNumber:'C1',size:'20',origin:'Port',vehicleNumber:'PA123',wageUnit:'RIT',tripCount:1,deliveries:[]};
 const rate={id:'route',version:1,category:'OTHER',cargoType:'RB',unit:'RIT',enabled:true,confirmationRequired:false,routeDestination:'Town',unitPrice:'125.50'};
 let rows=[rate],queries=[];
 const tx={jptTariff:{findMany:async query=>{queries.push(query);return rows.filter(row=>row.category===query.where.category);}}};
 const revenue=await pricing.snapshot(tx,{...work,economicPurpose:'COMPANY_REVENUE'});
 assert.equal(revenue.amount,'125.50');assert.equal(revenue.pricingSource,'SHIPPING_ROUTE');assert.equal(revenue.vatIncluded,false);assert.equal(revenue.vatRate,null);
 const wage={...revenue,amount:'987.65',vatIncluded:true,vatRate:'11',historicalMetadata:{keep:['exact',null]}};
 const frozenTx={jptTariff:{findMany:async()=>assert.fail('unchanged snapshots cannot query current tariffs')}};
 for(const purpose of [undefined,'COMPANY_REVENUE']){
  const input={...work,economicPurpose:purpose},before={...input,wageSnapshot:wage,revenueSnapshot:revenue};
  assert.deepEqual(await pricing.snapshot(frozenTx,{...input,notes:'Unrelated edit'},before),purpose?revenue:wage,'purpose chooses exactly the authoritative frozen snapshot');
  const missing={...before};delete missing[purpose?'revenueSnapshot':'wageSnapshot'];
  rows=[];assert.equal((await pricing.snapshot(tx,input,missing)).pricingStatus,'UNPRICED','missing authoritative snapshot cannot use the other purpose');
 }
 rows=[{...rate,id:'legacy',category:'DRIVER_BON',cargoType:null,rateType:'RB'}];queries=[];
 assert.equal((await pricing.snapshot(tx,{...work,economicPurpose:'COMPANY_REVENUE'})).pricingReason,'NO_MATCHING_TARIFF');
 assert(!queries.some(q=>q.where.category==='DRIVER_BON'),'revenue cannot fall back to historical wage catalog');
 assert.equal((await pricing.snapshot(tx,work)).tariffId,'legacy','historical wage fallback remains unchanged');
 assert.equal(pricing.fields({rateType:'TONASE'}).wageUnit,'TON');
 assert.equal(pricing.fields({},historical).wageUnit,'SAK');
 assert.equal(pricing.fields({},historical).tripCount,7);
}finally{if(previous)require.cache[prismaPath]=previous;else delete require.cache[prismaPath];}
console.log('PASS Bonrate pricing semantic names and characterization: stable fields, units, snapshots, explicit purpose, frozen history and no revenue/wage fallback');
