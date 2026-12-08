const test = require('node:test'), assert = require('node:assert/strict');
const { withCatalogApp } = require('./helpers/transportCatalogFixture');
const service = require('../src/services/jptTariffs');
const base = { code:'SERVICE', description:'Biaya layanan', category:'OTHER', unit:'TON', unitPrice:'12.50', currency:'IDR', vatIncluded:false, enabled:true, confirmationRequired:false };
test('retired wage creates reject every catalog entry point with 410 and no catalog or audit writes', () => withCatalogApp(async ({request,rows,prisma}) => {
 const user={id:'staff',role:'SUPER_ADMIN'};
 let writes=0;
 for(const model of ['jptTariff','operatingCostType','activityLog']) for(const method of ['create','update','updateMany','deleteMany']) {
  prisma[model][method]=async()=>{writes++;throw new Error('Retired wage mutation attempted a write');};
 }
 for(const rateType of ['RB','RK','RBS','TONASE',null,'MIXED']) for(const unitPrice of ['50',undefined,null,'']) {
  const body={name:'Historical wage',category:'DRIVER_BON',rateType,unitPrice};
  const generic={...base,category:'DRIVER_BON',rateType,unitPrice,unit:rateType==='TONASE'?'TON':'RIT',effectiveFrom:'2026-01-01'};
  const before=JSON.stringify(rows);
  for(const [url,payload] of [['/jpt-tariffs',generic],['/jpt-tariffs/operating-entry',body],['/jpt-tariffs/cost-entry',body],['/jpt-tariffs/cost-entry',{...body,tariffRegion:'North'}]]) {
   const response=await request(url,payload,'POST','SUPER_ADMIN');
   assert.equal(response.status,410,JSON.stringify({url,response}));assert.match(response.data.message,/retired/i);
  }
  for(const run of [()=>service.save(prisma,user,null,generic),()=>service.createOperatingEntry(prisma,user,body),()=>service.saveCostEntry(prisma,user,null,null,body)]) await assert.rejects(run,error=>error.status===410);
  assert.equal(JSON.stringify(rows),before);
 }
 assert.equal(writes,0);
}));
test('historical wage rows remain readable but generic and cost-entry edits and deletes return 410 without writes', () => withCatalogApp(async ({request,rows,prisma}) => {
 const user={id:'staff',role:'ADMIN'};
 for(const [index,rateType] of ['RB','RK','RBS','TONASE'].entries()) rows.jptTariff.push({...base,id:`wage-${rateType}`,category:'DRIVER_BON',rateType,unit:index===0?'CONTAINER':rateType==='TONASE'?'TON':'RIT',version:8,routeDestination:index===0?null:'Old region',routeOrigin:'Historical port',vehicleNumber:'B 77 AA',size:'21',effectiveFrom:null,effectiveTo:'2026-12-31',enabled:index%2===0,confirmationRequired:index%2!==0,vatIncluded:true,vatRate:'1.1',notes:'history'});
 let writes=0;
 for(const model of ['jptTariff','operatingCostType','activityLog']) for(const method of ['create','update','updateMany','deleteMany']) prisma[model][method]=async()=>{writes++;throw new Error('Retired wage mutation attempted a write');};
 const before=JSON.stringify(rows),history=JSON.stringify(rows.jptTariff);
 for(const row of rows.jptTariff) {
  for(const category of ['DRIVER_BON','OPERATING_COST','OTHER']) {
   for(const [url,body] of [[`/jpt-tariffs/${row.id}`,{version:8,description:'Rename',category}],[`/jpt-tariffs/cost-entry/rate/${row.id}`,{version:8,name:'Rename',category,rateType:'RK',unitPrice:'99'}]]) assert.equal((await request(url,body,'PUT')).status,410);
  }
  for(const url of [`/jpt-tariffs/${row.id}`,`/jpt-tariffs/cost-entry/rate/${row.id}`]) assert.equal((await request(url,{version:8},'DELETE')).status,410);
  for(const run of [()=>service.save(prisma,user,row.id,{version:8,description:'Rename'}),()=>service.saveCostEntry(prisma,user,'rate',row.id,{version:8,name:'Rename',category:'OPERATING_COST',rateType:null,unitPrice:'99'}),()=>service.remove(prisma,user,row.id,{version:8}),()=>service.deleteCostEntry(prisma,user,'rate',row.id,{version:8})]) await assert.rejects(run,error=>error.status===410);
 }
 const list=await request('/jpt-tariffs',undefined,'GET');assert.equal(list.status,200);assert.equal(JSON.stringify(list.data.data),history);
 assert.equal(JSON.stringify(rows),before);assert.equal(writes,0);
}));
test('operational cost entries still reject tariff regions without mutating catalogs', () => withCatalogApp(async ({request,rows}) => {
 for(const tariffRegion of ['North',null,'']) {
  const before=JSON.stringify(rows);
  const rejected=await request('/jpt-tariffs/cost-entry',{name:'Generic',category:'OPERATING_COST',unitPrice:null,tariffRegion});
  assert.equal(rejected.status,422);assert.equal(JSON.stringify(rows),before);
 }
}));
test('four-field cost entry stores blank prices as cargo-aware masters with fixed defaults', () => withCatalogApp(async ({request,rows}) => {
 for (const [index,rateType] of [null,'RB','RK','RBS','TONASE'].entries()) {
  const saved=await request('/jpt-tariffs/cost-entry',{name:` Master ${index} `,category:'OPERATING_COST',rateType,unitPrice:''});
  assert.equal(saved.status,201,JSON.stringify(saved)); assert.equal(saved.data.name,`Master ${index}`); assert.equal(saved.data.rateType,rateType); assert.equal(saved.data.defaultUnit,'FIXED');
  assert.match(saved.data.code,/^TYPE-[A-F0-9]{32}$/);
 }
 assert.equal(rows.jptTariff.length,0); assert.equal(rows.operatingCostType.length,5);
 const listed=await request('/operating-cost-types?active=all',undefined,'GET'); assert.equal(listed.data.data.length,5); assert.equal(listed.data.data[4].rateType,'TONASE');
 const fs=require('node:fs'),path=require('node:path');
 assert.match(fs.readFileSync(path.join(__dirname,'../prisma/schema.prisma'),'utf8'),/model OperatingCostType \{[^}]*rateType String\?/);
 const migration=fs.readFileSync(path.join(__dirname,'../prisma/migrations/20261108090000_cost_master_rate_type/migration.sql'),'utf8');
 assert.match(migration,/ADD COLUMN "rateType" TEXT/i); assert.match(migration,/RB.*RK.*RBS.*TONASE/); assert.doesNotMatch(migration,/UPDATE |DELETE |DROP /i);
}));
test('four-field priced entries map explicit cargo and server dates while generic prices stay unscoped', () => withCatalogApp(async ({request,rows}) => {
 for(const rateType of [null,'RB','RK','RBS','TONASE']) {
  const saved=await request('/jpt-tariffs/cost-entry',{name:`Price ${rateType}`,category:'OPERATING_COST',rateType,unitPrice:'21.50'});
  assert.equal(saved.status,201,JSON.stringify(saved)); assert.equal(saved.data.description,`Price ${rateType}`); assert.equal(saved.data.unitPrice,'21.5'); assert.equal(saved.data.rateType,rateType);
  assert.equal(saved.data.unit,rateType==='TONASE'?'TON':rateType?'RIT':'FIXED');
  assert.equal(saved.data.effectiveFrom,rateType?new Date().toISOString().slice(0,10)+'T00:00:00.000Z':null);
  for(const field of ['size','routeId','effectiveTo','ownershipType','cargoType']) assert.equal(saved.data[field],null,field);
  assert.equal(saved.data.enabled,true); assert.equal(saved.data.confirmationRequired,false); assert.equal(saved.data.vatIncluded,false);
 }
 assert.equal(rows.operatingCostType.length,5); assert.equal(rows.jptTariff.length,5);
 const before=JSON.stringify(rows);
 for(const patch of [{unit:'TON'},{effectiveFrom:'2026-01-01'},{enabled:false},{version:1},{code:'INJECTED'},{rateType:'arbitrary'},{category:'OTHER'},{name:''},{unitPrice:'0'},{unitPrice:' '},{unitPrice:-1},{unitPrice:false},{unitPrice:'1.001'},{unitPrice:'bad'}]) {
  const response=await request('/jpt-tariffs/cost-entry',{name:'Invalid',category:'OPERATING_COST',rateType:null,unitPrice:'10',...patch}); assert.equal(response.status,422,JSON.stringify({patch,response})); assert.equal(JSON.stringify(rows),before);
 }
 for(const rateType of [null,'MIXED']) assert.equal((await request('/jpt-tariffs/cost-entry',{name:'Wage',category:'DRIVER_BON',rateType,unitPrice:'10'})).status,410);
 assert.equal(JSON.stringify(rows),before);
}, {rollback:true}));
test('four-field master updates use CAS preserve metadata and atomically promote the same master to a price', () => withCatalogApp(async ({request,rows,prisma}) => {
 rows.operatingCostType.push({id:'legacy-type',code:'OLD',name:'Original',defaultUnit:'DOCUMENT',rateType:'RB',isActive:true,version:4});
 const url='/jpt-tariffs/cost-entry/type/legacy-type';
 const edited=await request(url,{version:4,name:'Renamed',category:'OPERATING_COST',rateType:'TONASE',unitPrice:''},'PUT');
 assert.equal(edited.status,200,JSON.stringify(edited)); assert.equal(edited.data.version,5); assert.equal(edited.data.name,'Renamed'); assert.equal(edited.data.rateType,'TONASE'); assert.equal(edited.data.defaultUnit,'DOCUMENT'); assert.equal(edited.data.code,'OLD'); assert.equal(edited.data.isActive,true); assert.equal(rows.jptTariff.length,0);
 assert.equal((await request(url,{version:4,name:'Stale'},'PUT')).status,409);
 const unchanged=JSON.stringify(rows);
 assert.equal((await request(url,{version:5,name:'Wage',category:'DRIVER_BON',rateType:'RB',unitPrice:'10'},'PUT')).status,410);assert.equal(JSON.stringify(rows),unchanged);
 const before=JSON.stringify(rows),create=prisma.jptTariff.create;
 prisma.jptTariff.create=async()=>{throw new Error('Injected storage failure');};
 try {const failed=await request(url,{version:5,name:'Rollback',category:'OPERATING_COST',rateType:null,unitPrice:'12'},'PUT'); assert.equal(failed.status,500); assert.equal(JSON.stringify(rows),before);} finally {prisma.jptTariff.create=create;}
 const priced=await request(url,{version:5,name:'Promoted',category:'OPERATING_COST',rateType:null,unitPrice:'12'},'PUT');
 assert.equal(priced.status,200,JSON.stringify(priced)); assert.equal(priced.data.operatingCostTypeId,'legacy-type'); assert.equal(priced.data.description,'Promoted'); assert.equal(priced.data.unit,'FIXED'); assert.equal(priced.data.effectiveFrom,null);
 assert.equal(rows.operatingCostType.length,1); assert.equal(rows.operatingCostType[0].name,'Promoted'); assert.equal(rows.operatingCostType[0].version,6); assert.equal(rows.operatingCostType[0].defaultUnit,'DOCUMENT'); assert.equal(rows.operatingCostType[0].rateType,null);
 const missing=await request('/jpt-tariffs/cost-entry/type/missing',{version:1,name:'Missing'},'PUT'); assert.equal(missing.status,404);
}, {rollback:true}));
test('four-field operational rate updates preserve legacy edits but reject calculated-rate promotion with invalid historical scope', () => withCatalogApp(async ({request,rows}) => {
 rows.operatingCostType.push({id:'master',code:'MASTER',name:'Independent master',defaultUnit:'DAY',isActive:false,version:9});
 for(const [id,category,unit,rateType] of [['op','OPERATING_COST','DOCUMENT',null],['scoped-op','OPERATING_COST','RIT','RB']]) {
  const original={...base,id,category,unit,rateType,version:3,code:`OLD-${id}`,operatingCostTypeId:category==='OPERATING_COST'?'master':null,routeId:'historical-route',size:'21',routeOrigin:'Port',routeDestination:'Depot',vehicleNumber:'B 1 AA',cargoType:'Arbitrary legacy cargo',carrierName:'Old carrier',notes:'keep',enabled:false,confirmationRequired:true,effectiveFrom:null,effectiveTo:'2026-12-31',vatRate:null};
  rows.jptTariff.push(original);
  const url=`/jpt-tariffs/cost-entry/rate/${id}`;
  const saved=await request(url,{version:3,name:`Renamed ${id}`,category,rateType,unitPrice:'99'},'PUT');
  assert.equal(saved.status,200,JSON.stringify(saved)); assert.equal(saved.data.description,`Renamed ${id}`); assert.equal(saved.data.unitPrice,'99'); assert.equal(saved.data.version,4);
  for(const key of ['code','category','operatingCostTypeId','routeId','size','routeOrigin','routeDestination','vehicleNumber','cargoType','carrierName','notes','enabled','confirmationRequired','effectiveFrom','effectiveTo','unit']) assert.equal(saved.data[key],original[key],key);
  const before=JSON.stringify(rows);
  for(const patch of [{unitPrice:''},{unitPrice:null},{category:category==='OPERATING_COST'?'DRIVER_BON':'OPERATING_COST'}]) {const invalid=await request(url,{version:4,name:'Bad',category,rateType,unitPrice:'100',...patch},'PUT'); assert.equal(invalid.status,patch.category==='DRIVER_BON'?410:422,JSON.stringify(invalid)); assert.equal(JSON.stringify(rows),before);}
  const changed=await request(url,{version:4,name:'Changed cargo',category,rateType:category==='OPERATING_COST'?'TONASE':'RK',unitPrice:'100'},'PUT');
  assert.equal(changed.status,422,JSON.stringify(changed)); assert.equal(JSON.stringify(rows),before,'Invalid promotion must preserve exact historical tariff and audit state');
 }
 assert.equal(rows.operatingCostType[0].name,'Independent master'); assert.equal(rows.operatingCostType[0].version,9); assert.equal(rows.jptTariff.length,2);
 rows.jptTariff.push({...base,id:'service',version:1});
 assert.equal((await request('/jpt-tariffs/cost-entry/rate/service',{version:1,name:'Hijack',category:'OPERATING_COST',rateType:null,unitPrice:'10'},'PUT')).status,422);
}, {rollback:true}));
test('cost-entry permanent delete removes only catalogs and last linked master with minimal ID audit', () => withCatalogApp(async ({request,rows}) => {
 const body={name:'Shared master',category:'OPERATING_COST',rateType:null,unitPrice:'50'};
 const first=await request('/jpt-tariffs/cost-entry',body), second=await request('/jpt-tariffs/cost-entry',{...body,rateType:'RB'});
 const masterId=first.data.operatingCostTypeId;
 assert.equal(second.data.operatingCostTypeId,masterId);
 const history={json:{tariffSnapshot:first.data,tariffId:first.data.id},pdf:Buffer.from('immutable pdf'),payroll:{lines:[second.data],amount:'50'}}; const before=JSON.stringify(history);
 const linked=await request(`/jpt-tariffs/cost-entry/type/${masterId}`,{version:1},'DELETE'); assert.equal(linked.status,409); assert.equal(rows.jptTariff.length,2);
 const start=rows.activityLog.length;
 const deleted=await request(`/jpt-tariffs/cost-entry/rate/${first.data.id}`,{version:1},'DELETE');
 assert.equal(deleted.status,200,JSON.stringify(deleted)); assert.deepEqual(deleted.data,{id:first.data.id,kind:'rate',deleted:true});
 assert.equal(rows.jptTariff.length,1); assert.equal(rows.operatingCostType.length,1);
 const last=await request(`/jpt-tariffs/cost-entry/rate/${second.data.id}`,{version:1},'DELETE','SUPER_ADMIN'); assert.equal(last.status,200,JSON.stringify(last));
 assert.equal(rows.jptTariff.length,0); assert.equal(rows.operatingCostType.length,0);
 assert.equal(JSON.stringify(history),before);
 const unpriced=await request('/jpt-tariffs/cost-entry',{...body,name:'Master only',unitPrice:''});
 const typeDeleted=await request(`/jpt-tariffs/cost-entry/type/${unpriced.data.id}`,{version:1},'DELETE'); assert.equal(typeDeleted.status,200); assert.equal(rows.operatingCostType.length,0);
 rows.jptTariff.push({...base,id:'historical-wage',category:'DRIVER_BON',rateType:'RB',unit:'RIT',version:7});
 const historicalRows=JSON.stringify(rows);
 assert.equal((await request('/jpt-tariffs/cost-entry/rate/historical-wage',{version:7},'DELETE')).status,410);assert.equal(JSON.stringify(rows),historicalRows);
 const logs=rows.activityLog.slice(start).filter(row=>row.action==='COST_ENTRY_DELETED'); assert.equal(logs.length,3);
 for(const log of logs) {assert.equal(log.userId,'staff'); assert.equal(log.metadata.kind==='type'||log.metadata.kind==='rate',true); assert.deepEqual(Object.keys(log.metadata).sort(),log.metadata.removedMasterId?['kind','removedMasterId']:['kind']); assert.doesNotMatch(JSON.stringify(log),/before|after|snapshot|unitPrice|description|archive/i);}
 const listed=await request('/jpt-tariffs',undefined,'GET'); assert.deepEqual(listed.data.data,rows.jptTariff);assert.equal(listed.data.data[0].id,'historical-wage');
}, {rollback:true}));
test('operational catalog rows cannot be reclassified as wages through either edit API', () => withCatalogApp(async ({request,rows}) => {
 const saved=await request('/jpt-tariffs/cost-entry',{name:'Operational cost',category:'OPERATING_COST',rateType:'RB',unitPrice:'20'});assert.equal(saved.status,201);
 const before=JSON.stringify(rows);
 for(const [url,body] of [[`/jpt-tariffs/${saved.data.id}`,{version:1,category:'DRIVER_BON'}],[`/jpt-tariffs/cost-entry/rate/${saved.data.id}`,{version:1,name:'Hijack',category:'DRIVER_BON',rateType:'RB',unitPrice:'20'}]]) assert.equal((await request(url,body,'PUT')).status,410);
 assert.equal(JSON.stringify(rows),before);
}));
test('cost-entry relation failures return conflicts and roll back every catalog write', () => withCatalogApp(async ({request,rows,prisma}) => {
 const body={name:'Relation cost',category:'OPERATING_COST',rateType:null,unitPrice:'20'};
 const before=JSON.stringify(rows),create=prisma.jptTariff.create;
 prisma.jptTariff.create=async()=>{throw Object.assign(new Error('FK constraint'),{code:'P2003'});};
 try {const failed=await request('/jpt-tariffs/cost-entry',body); assert.equal(failed.status,409,JSON.stringify(failed)); assert.equal(JSON.stringify(rows),before);} finally {prisma.jptTariff.create=create;}
 const saved=await request('/jpt-tariffs/cost-entry',body); assert.equal(saved.status,201);
 const snapshot=JSON.stringify(rows),remove=prisma.operatingCostType.deleteMany;
 for(const code of ['P2003','P2014']) {
  prisma.operatingCostType.deleteMany=async()=>{throw Object.assign(new Error('Restricted relation'),{code});};
  try {const failed=await request(`/jpt-tariffs/cost-entry/rate/${saved.data.id}`,{version:1},'DELETE'); assert.equal(failed.status,409,JSON.stringify(failed)); assert.equal(JSON.stringify(rows),snapshot);} finally {prisma.operatingCostType.deleteMany=remove;}
 }
}, {rollback:true}));
test('cost-entry HTTP and services reject unauthenticated non-admin malformed versions and mass assignment without writes', () => withCatalogApp(async ({request,rows,prisma}) => {
 const body={name:'Guarded',category:'OPERATING_COST',rateType:'RBS',unitPrice:''};
 const saved=await request('/jpt-tariffs/cost-entry',body); assert.equal(saved.status,201);
 const url=`/jpt-tariffs/cost-entry/type/${saved.data.id}`,before=JSON.stringify(rows);
 for(const role of [null,'MANAGER','OPERATOR','VIEWER','FINANCE','STAFF','DIRECTOR']) {
  for(const [path,data,method] of [['/jpt-tariffs/cost-entry',body,'POST'],[url,{...body,version:1},'PUT'],[url,{version:1},'DELETE']]) assert.equal((await request(path,data,method,role)).status,role?403:401);
  if(role) {await assert.rejects(()=>service.saveCostEntry(prisma,{id:'staff',role},'type',saved.data.id,{...body,version:1}),error=>error.status===403); await assert.rejects(()=>service.deleteCostEntry(prisma,{id:'staff',role},'type',saved.data.id,{version:1}),error=>error.status===403);}
 }
 for(const version of [undefined,null,'1',0,-1,1.5,9007199254740992]) {
  assert.equal((await request(url,{...body,version},'PUT')).status,422);
  assert.equal((await request(url,{version},'DELETE')).status,422);
 }
 for(const method of ['PUT','DELETE']) {
  assert.equal((await request(url,{...(method==='PUT'?body:{}),version:2},method)).status,409);
  assert.equal((await request(url,{...(method==='PUT'?body:{}),version:1,notes:'injected'},method)).status,422);
  assert.equal((await request('/jpt-tariffs/cost-entry/type/missing',{...(method==='PUT'?body:{}),version:1},method)).status,404);
  assert.equal((await request(`/jpt-tariffs/cost-entry/unknown/${saved.data.id}`,{...(method==='PUT'?body:{}),version:1},method)).status,422);
 }
 rows.jptTariff.push({...base,id:'service',version:1});
 assert.equal((await request('/jpt-tariffs/cost-entry/rate/service',{version:1},'DELETE')).status,422); rows.jptTariff.pop();
 assert.equal(JSON.stringify(rows),before);
}));
test('cost-entry CAS rejects concurrent updates and deletes with no success audit or partial last-master removal', () => withCatalogApp(async ({request,rows,prisma}) => {
 for(const kind of ['type','rate']) {
  const created=await request('/jpt-tariffs/cost-entry',{name:`CAS ${kind}`,category:'OPERATING_COST',rateType:null,unitPrice:kind==='rate'?'10':''}); assert.equal(created.status,201);
  const model=prisma[kind==='type'?'operatingCostType':'jptTariff'],url=`/jpt-tariffs/cost-entry/${kind}/${created.data.id}`;
  for(const [method,key] of [['PUT','updateMany'],['DELETE','deleteMany']]) {
   const previous=model[key],before=JSON.stringify(rows); let called=false;
   model[key]=async args=>{called=true;assert.deepEqual(args.where,{id:created.data.id,version:1});return {count:0};};
   try {const response=await request(url,{...(method==='PUT'?{name:'CAS',category:'OPERATING_COST',rateType:null,unitPrice:kind==='rate'?'20':''}:{}),version:1},method); assert.equal(response.status,409,JSON.stringify(response)); assert.equal(called,true); assert.equal(JSON.stringify(rows),before);} finally {model[key]=previous;}
  }
 }
 const priced=rows.jptTariff[0],before=JSON.stringify(rows),remove=prisma.operatingCostType.deleteMany;
 prisma.operatingCostType.deleteMany=async args=>{assert.deepEqual(args.where,{id:priced.operatingCostTypeId,version:1});return {count:0};};
 try {assert.equal((await request(`/jpt-tariffs/cost-entry/rate/${priced.id}`,{version:1},'DELETE')).status,409); assert.equal(JSON.stringify(rows),before);} finally {prisma.operatingCostType.deleteMany=remove;}
}, {rollback:true}));
const operatingEntry = { name:'  Biaya bongkar  ', category:'OPERATING_COST', rateType:'RB', unit:'RIT', unitPrice:'12500.50', effectiveFrom:'2026-11-01', enabled:true };
test('unpriced operating entries return only the saved master for omitted null or empty price', () => withCatalogApp(async ({request,rows}) => {
 for(const [index,price] of [undefined,null,''].entries()) {
   const response=await request('/jpt-tariffs/operating-entry',{name:`  Master ${index}  `,category:'OPERATING_COST',unit:'RIT',...(price===undefined?{}:{unitPrice:price})});
   assert.equal(response.status,201,JSON.stringify(response));
   assert.equal(response.data.name,`Master ${index}`); assert.equal(response.data.defaultUnit,'RIT'); assert.equal(response.data.isActive,true); assert.equal(response.data.version,1);
   assert.match(response.data.code,/^TYPE-[A-F0-9]{32}$/); assert.equal(response.data.unitPrice,undefined);
   assert.equal(rows.jptTariff.length,0); assert.deepEqual(JSON.parse(JSON.stringify(rows.operatingCostType[index])),response.data);
 }
 assert.deepEqual(rows.activityLog.map(row=>row.action),Array(3).fill('TRANSPORT_CATALOG_CREATED'));
 const before=JSON.stringify(rows);
 const reused=await request('/jpt-tariffs/operating-entry',{name:' master 0 ',category:'OPERATING_COST',unit:'TON'});
 assert.equal(reused.status,201); assert.equal(reused.data.id,rows.operatingCostType[0].id); assert.equal(reused.data.defaultUnit,'RIT'); assert.equal(JSON.stringify(rows),before);
}));
test('generic priced operating entries accept all seven units without implicit cargo size route or dates', () => withCatalogApp(async ({request,rows}) => {
 for(const unit of ['BL','CONTAINER','RIT','TON','DAY','DOCUMENT','FIXED']) {
   const created=await request('/jpt-tariffs/operating-entry',{name:`Generic ${unit}`,category:'OPERATING_COST',unit,unitPrice:'19.50'});
   assert.equal(created.status,201,JSON.stringify({unit,created})); assert.equal(created.data.unit,unit); assert.equal(created.data.unitPrice,'19.5');
   for(const field of ['rateType','size','routeId','effectiveFrom','effectiveTo']) assert.equal(created.data[field],null,field);
   assert.equal(created.data.enabled,true); assert.equal(created.data.vatIncluded,false); assert.equal(created.data.vatRate,null);
   const edited=await request(`/jpt-tariffs/${created.data.id}`,{version:1,description:`Edited ${unit}`},'PUT');
   assert.equal(edited.status,200); assert.equal(edited.data.unit,unit); assert.equal(edited.data.unitPrice,'19.5'); assert.equal(edited.data.operatingCostTypeId,created.data.operatingCostTypeId);
 }
 assert.equal(rows.jptTariff.length,7); assert.equal(rows.operatingCostType.length,7);
 const listed=await request('/jpt-tariffs',undefined,'GET'); assert.equal(listed.data.data.length,7);
}));
test('unpriced entries still require a supported unit when reusing an explicit or named master', () => withCatalogApp(async ({request,rows}) => {
 rows.operatingCostType.push({id:'master',name:'Existing',code:'EXISTING',defaultUnit:'RIT',isActive:true,version:4});
 for(const unit of [undefined,null,'','BAD',42]) for(const scope of [{},{operatingCostTypeId:'master'}]) {
   const before=JSON.stringify(rows);
   const response=await request('/jpt-tariffs/operating-entry',{name:'Existing',category:'OPERATING_COST',unit,...scope});
   assert.equal(response.status,422,JSON.stringify({unit,scope,response})); assert.equal(JSON.stringify(rows),before);
 }
}));
test('generic operating periods require real calendar dates and an end requires its start on POST and PUT', () => withCatalogApp(async ({request,rows}) => {
 const body={name:'Calendar cost',category:'OPERATING_COST',unit:'FIXED',unitPrice:'10'};
 const before=JSON.stringify(rows);
 const endOnly=await request('/jpt-tariffs/operating-entry',{...body,effectiveTo:'2026-11-30'});
 assert.equal(endOnly.status,422,JSON.stringify(endOnly)); assert.equal(JSON.stringify(rows),before);
 const saved=await request('/jpt-tariffs/operating-entry',{...body,effectiveFrom:'2024-02-29',effectiveTo:'2024-02-29',size:'40'});
 assert.equal(saved.status,201); assert.equal(saved.data.effectiveFrom,'2024-02-29T00:00:00.000Z'); assert.equal(saved.data.size,'40'); assert.equal(saved.data.rateType,null);
 for(const patch of [{effectiveFrom:null},{effectiveFrom:'2026-02-29'},{effectiveFrom:'2026-02-30'},{effectiveFrom:'2026-04-31'},{effectiveTo:'2024-02-28'},{effectiveTo:'2024-13-01'},{effectiveTo:'not-a-date'}]) {
   const current=JSON.stringify(rows);
   const edited=await request(`/jpt-tariffs/${saved.data.id}`,{version:1,...patch},'PUT');
   assert.equal(edited.status,422,JSON.stringify({patch,edited})); assert.equal(JSON.stringify(rows),current);
 }
 const cleared=await request(`/jpt-tariffs/${saved.data.id}`,{version:1,effectiveFrom:null,effectiveTo:null},'PUT'); assert.equal(cleared.status,200); assert.equal(cleared.data.effectiveFrom,null); assert.equal(cleared.data.effectiveTo,null); assert.equal(cleared.data.size,'40');
}, {rollback:true}));
test('generic price validation never turns malformed zero or negative prices into master-only saves', () => withCatalogApp(async ({request,rows}) => {
 const body={name:'Generic price',category:'OPERATING_COST',unit:'FIXED'};
 for(const unitPrice of [' ',false,true,{},[],['10'],'bad','NaN','Infinity',0,'0',-1,'-0.01','1.001','1000000000000']) {
   const before=JSON.stringify(rows);
   const response=await request('/jpt-tariffs/operating-entry',{...body,unitPrice});
   assert.equal(response.status,422,JSON.stringify({unitPrice,response})); assert.equal(JSON.stringify(rows),before);
 }
 const valid=await request('/jpt-tariffs/operating-entry',{...body,unitPrice:0.01}); assert.equal(valid.status,201);
 for(const unitPrice of [null,'',0,'-1','bad']) {
   const before=JSON.stringify(rows);
   const response=await request(`/jpt-tariffs/${valid.data.id}`,{version:1,unitPrice},'PUT');
   assert.equal(response.status,422); assert.equal(JSON.stringify(rows),before);
 }
 assert.equal(rows.jptTariff.length,1); assert.equal(rows.operatingCostType.length,1);
}, {rollback:true}));
test('retired driver entries with no price return 410 without creating operating masters', () => withCatalogApp(async ({request,rows}) => {
 for(const unitPrice of [undefined,null,'']) {
   const response=await request('/jpt-tariffs/operating-entry',{...operatingEntry,category:'DRIVER_BON',unitPrice});
   assert.equal(response.status,410); assert.equal(rows.jptTariff.length,0); assert.equal(rows.operatingCostType.length,0); assert.equal(rows.activityLog.length,0);
 }
}));
test('generic tariffs cannot auto-price bonrate even when other scope fields match a valid scoped tariff', () => withCatalogApp(async ({request,rows}) => {
 const master=await request('/jpt-tariffs/operating-entry',{name:'Generic bonrate safety',category:'OPERATING_COST',unit:'RIT',unitPrice:'100',effectiveFrom:'2026-11-01'});
 assert.equal(master.status,201);
 const generic={...rows.jptTariff[0],operatingCostType:rows.operatingCostType[0]};
 const work={rateType:'RB',size:'40',receivedDate:'2026-11-08',deliveries:[{billId:'bill',routeId:null}]};
 const price=require('../src/services/blOperationalCosts').price;
 const tx={jptTariff:{findMany:async ({where})=>{assert.equal(where.rateType,'RB'); return [generic];}}};
 assert.deepEqual(await price(tx,work),{pricingReason:'NO_RATE'});
 const scoped={...generic,id:'scoped',rateType:'RB'};
 tx.jptTariff.findMany=async()=>[generic,scoped];
 const priced=await price(tx,work); assert.equal(priced.tariff.id,'scoped'); assert.equal(priced.line.amount,'100.00');
 for(const rateType of ['RK','RBS','TONASE']) {
   tx.jptTariff.findMany=async()=>[{...generic,unit:rateType==='TONASE'?'TON':'RIT'}];
   assert.deepEqual(await price(tx,{...work,rateType}),{pricingReason:'NO_RATE'});
 }
}));
test('unpriced operating entries support every unit without changing an explicitly reused master version', () => withCatalogApp(async ({request,rows}) => {
 for(const unit of ['BL','CONTAINER','RIT','TON','DAY','DOCUMENT','FIXED']) {
   const saved=await request('/jpt-tariffs/operating-entry',{name:`Unpriced ${unit}`,category:'OPERATING_COST',unit,unitPrice:null});
   assert.equal(saved.status,201); assert.equal(saved.data.defaultUnit,unit);
   const before=JSON.stringify(rows);
   const reused=await request('/jpt-tariffs/operating-entry',{name:'Explicit display name',category:'OPERATING_COST',unit:'BL',operatingCostTypeId:saved.data.id,unitPrice:''});
   assert.equal(reused.status,201); assert.deepEqual(reused.data,saved.data); assert.equal(JSON.stringify(rows),before);
 }
 assert.equal(rows.jptTariff.length,0);
}));
test('tariff storage failure rolls back new master and audits while retaining prior Decimal prices', () => withCatalogApp(async ({request,rows,prisma}) => {
 const saved=await request('/jpt-tariffs/operating-entry',{name:'Prior',category:'OPERATING_COST',unit:'FIXED',unitPrice:'42.50'}); assert.equal(saved.status,201);
 const before=JSON.stringify(rows),create=prisma.jptTariff.create;
 prisma.jptTariff.create=async()=>{throw new Error('Simulated tariff storage failure');};
 try {
   const failed=await request('/jpt-tariffs/operating-entry',{name:'Rolled back',category:'OPERATING_COST',unit:'DOCUMENT',unitPrice:'10'});
   assert.equal(failed.status,500); assert.match(failed.data.message,/Simulated tariff storage failure/); assert.equal(JSON.stringify(rows),before);
   assert.equal(rows.jptTariff[0].unitPrice.toFixed(2),'42.50');
 } finally {prisma.jptTariff.create=create;}
}, {rollback:true}));
test('single operating entry creates an audited master and saved tariff with generated internal identities', () => withCatalogApp(async ({request,rows,prisma}) => {
 const transact=prisma.$transaction; const options=[];
 prisma.$transaction=async (work,config)=>{options.push(config);return transact(work,config);};
 const created=await request('/jpt-tariffs/operating-entry',operatingEntry);
 assert.equal(created.status,201); assert.equal(created.data.description,'Biaya bongkar');
 assert.match(created.data.code,/^COST-[A-F0-9]{32}$/);
 assert.equal(created.data.currency,'IDR'); assert.equal(created.data.vatIncluded,false); assert.equal(created.data.vatRate,null); assert.equal(created.data.confirmationRequired,false);
 assert.equal(created.data.unitPrice,'12500.5'); assert.equal(created.data.category,'OPERATING_COST'); assert.equal(created.data.enabled,true);
 assert.equal(rows.operatingCostType.length,1); const master=rows.operatingCostType[0];
 assert.match(master.code,/^TYPE-[A-F0-9]{32}$/); assert.equal(master.name,'Biaya bongkar'); assert.equal(master.defaultUnit,'RIT'); assert.equal(master.isActive,true);
 assert.equal(created.data.operatingCostTypeId,master.id); assert.equal(rows.jptTariff.length,1);
 assert.deepEqual(rows.activityLog.map(row=>row.action),['TRANSPORT_CATALOG_CREATED','JPT_TARIFF_CREATED']);
 assert.equal(options.length,1); assert.equal(options[0].isolationLevel,'Serializable');
 const listed=await request('/jpt-tariffs',undefined,'GET'); assert.deepEqual(listed.data.data[0],created.data);
}));
test('single operating entry reuses an active exact trimmed name or an explicit active master without duplicate master audit', () => withCatalogApp(async ({request,rows}) => {
 rows.operatingCostType.push({id:'fuel',code:'OLD-FUEL',name:'  Biaya BONGKAR  ',defaultUnit:'TON',isActive:true,version:1});
 for(const extra of [{},{operatingCostTypeId:'fuel',name:'Nama harga khusus'},{operatingCostTypeId:null},{operatingCostTypeId:''}]) {
   const response=await request('/jpt-tariffs/operating-entry',{...operatingEntry,...extra},'POST','SUPER_ADMIN');
   assert.equal(response.status,201); assert.equal(response.data.operatingCostTypeId,'fuel'); assert.equal(response.data.description,(extra.name||operatingEntry.name).trim());
 }
 assert.equal(rows.operatingCostType.length,1); assert.equal(rows.operatingCostType[0].defaultUnit,'TON');
 assert.ok(rows.activityLog.every(row=>row.action==='JPT_TARIFF_CREATED'));
 assert.equal(new Set(rows.jptTariff.map(row=>row.code)).size,4);
}));
test('single operating entry resolves only active exact names and rejects ambiguous or inactive explicit masters', () => withCatalogApp(async ({request,rows}) => {
 const active={id:'active',code:'ACTIVE',name:'Biaya BONGKAR',defaultUnit:'RIT',isActive:true,version:1};
 rows.operatingCostType.push(active);
 const rejected=async (extra,status)=>{
   const before=JSON.stringify(rows);
   const response=await request('/jpt-tariffs/operating-entry',{...operatingEntry,...extra});
   assert.equal(response.status,status,JSON.stringify(response)); assert.equal(JSON.stringify(rows),before);
 };
 await rejected({operatingCostTypeId:'missing'},422);
 rows.operatingCostType.push({...active,id:'other',code:'OTHER',name:'  biaya bongkar  '});
 await rejected({},409);
 rows.operatingCostType[1].isActive=false;
 const reused=await request('/jpt-tariffs/operating-entry',operatingEntry); assert.equal(reused.status,201); assert.equal(reused.data.operatingCostTypeId,'active');
 rows.operatingCostType.splice(0,1);
 const fresh=await request('/jpt-tariffs/operating-entry',{name:operatingEntry.name,category:'OPERATING_COST',unit:'RIT'});
 assert.equal(fresh.status,201); assert.equal(fresh.data.isActive,true); assert.notEqual(fresh.data.id,'other');
 await rejected({operatingCostTypeId:'other'},422);
 const explicit=await request('/jpt-tariffs/operating-entry',{...operatingEntry,operatingCostTypeId:'other',enabled:false}); assert.equal(explicit.status,422);
}));
test('retired wage entry authorization still denies non-administrators without writes', () => withCatalogApp(async ({request,rows}) => {
 const before=JSON.stringify(rows);
 for(const role of [null,'MANAGER','OPERATOR','VIEWER','FINANCE','STAFF','DIRECTOR']) for(const url of ['/jpt-tariffs','/jpt-tariffs/cost-entry','/jpt-tariffs/operating-entry']) {
  assert.equal((await request(url,{category:'DRIVER_BON'},'POST',role)).status,role?403:401);
 }
 assert.equal(JSON.stringify(rows),before);
}));
test('single operating entry validates input and rolls back the new master and its audit when tariff validation fails', () => withCatalogApp(async ({request,rows}) => {
 const invalid=[{unitPrice:'0'},{unitPrice:'-1'},{unitPrice:'NaN'},{unitPrice:{}},{effectiveFrom:null},{effectiveFrom:'2026-02-30'},{effectiveTo:'2026-10-31'},{rateType:'BAD'},{unit:'TON'},{unit:'BL'},{unit:'DAY'},{rateType:'TONASE',unit:'RIT'},{size:'22'},{routeId:'missing'},{routeOrigin:'Port'},{routeDestination:'Depot'},{vehicleNumber:'B 1 AA'},{enabled:'true'},{enabled:null},{operatingCostTypeId:42},{name:''},{name:'   '},{name:42},{name:'x'.repeat(201)},{category:'OTHER'},{category:null},{category:'WAGES'},{code:'CUSTOM'},{description:'Override'},{currency:'USD'},{vatIncluded:true},{vatRate:'1.1'},{confirmationRequired:true},{ownershipType:'OWN'},{cargoType:'Rice'},{notes:'injected'},{version:1},{operatingCostType:{create:{name:'injected'}}}];
 for(const patch of invalid) {
   const before=JSON.stringify(rows);
   const response=await request('/jpt-tariffs/operating-entry',{...operatingEntry,...patch});
   assert.equal(response.status,422,JSON.stringify({patch,response})); assert.equal(JSON.stringify(rows),before,JSON.stringify(patch));
 }
 assert.equal((await request('/jpt-tariffs/operating-entry',[],'POST')).status,422);
 // Express rejects JSON primitives before the route's object-body validation.
 for(const body of [null,'bad']) assert.equal((await request('/jpt-tariffs/operating-entry',body,'POST')).status,400);
 assert.equal(rows.operatingCostType.length,0); assert.equal(rows.jptTariff.length,0); assert.equal(rows.activityLog.length,0);
}, {rollback:true}));
test('single operating entry enforces administrator HTTP and service authorization before any write', () => withCatalogApp(async ({request,rows,prisma}) => {
 for(const role of ['MANAGER','OPERATOR','VIEWER','FINANCE','STAFF','DIRECTOR']) {
   assert.equal((await request('/jpt-tariffs/operating-entry',operatingEntry,'POST',role)).status,403);
   await assert.rejects(()=>service.createOperatingEntry(prisma,{id:'staff',role},operatingEntry),error=>error.status===403);
 }
 assert.equal((await request('/jpt-tariffs/operating-entry',operatingEntry,'POST',null)).status,401);
 assert.equal(rows.operatingCostType.length,0); assert.equal(rows.jptTariff.length,0); assert.equal(rows.activityLog.length,0);
}));
test('single operating entry preserves all operational transport-unit pairs, optional scopes and default enabled state', () => withCatalogApp(async ({request,rows}) => {
 rows.route.push({id:'route',name:'Route',isActive:true,version:1});
 for(const rateType of ['RB','RK','RBS','TONASE']) {
   const response=await request('/jpt-tariffs/operating-entry',{...operatingEntry,name:`Name ${rateType}`,rateType,unit:rateType==='TONASE'?'TON':'RIT',enabled:undefined,routeId:'route',size:'21',effectiveTo:'2026-11-30'});
   assert.equal(response.status,201,JSON.stringify(response)); assert.equal(response.data.rateType,rateType); assert.equal(response.data.enabled,true); assert.equal(response.data.routeId,'route'); assert.equal(response.data.size,'21'); assert.equal(response.data.effectiveTo,'2026-11-30T00:00:00.000Z');
 }
 assert.equal(rows.operatingCostType.length,4); assert.equal(new Set(rows.operatingCostType.map(row=>row.code)).size,4);
 assert.equal(new Set(rows.jptTariff.map(row=>row.code)).size,4);
}));
test('new service tariffs receive unique automatic codes while existing codes and explicit API codes remain intact', () => withCatalogApp(async ({request,rows}) => {
 const {code,...body}=base;
 const created=await Promise.all(Array.from({length:8},()=>request('/jpt-tariffs',body)));
 for(const result of created) { assert.equal(result.status,201); assert.match(result.data.code,/^LAY-[A-F0-9]{32}$/); }
 assert.equal(new Set(created.map(result=>result.data.code)).size,8);
 const first=created[0].data;
 const edited=await request(`/jpt-tariffs/${first.id}`,{version:first.version,description:'Nama layanan baru'},'PUT');
 assert.equal(edited.status,200); assert.equal(edited.data.code,first.code);
 const listed=await request('/jpt-tariffs',undefined,'GET');
 assert.equal(listed.data.data.find(row=>row.id===first.id).code,first.code);
 const explicit=await request('/jpt-tariffs',{...base,code:'OLD-SERVICE'});
 assert.equal(explicit.status,201); assert.equal(explicit.data.code,'OLD-SERVICE');
 const blank=await request('/jpt-tariffs',{...body,code:''});
 assert.equal(blank.status,201); assert.match(blank.data.code,/^LAY-[A-F0-9]{32}$/);
 const count=rows.jptTariff.length;
 const before=JSON.stringify(rows);
 for(const patch of [{description:''},{code:42},{code:'   '},{category:'DRIVER_BON'},{category:'OPERATING_COST'}]) assert.equal((await request('/jpt-tariffs',{...body,...patch})).status,patch.category==='DRIVER_BON'?410:422);
 assert.equal(JSON.stringify(rows),before);
 assert.equal(rows.jptTariff.length,count,'invalid input cannot create tariffs');
}));
test('tariff HTTP admin edits optional master scopes and all supported units with CAS and no mass assignment', () => withCatalogApp(async ({request,rows}) => {
 rows.route.push({id:'route',name:'Jalan',isActive:true,version:1}); rows.operatingCostType.push({id:'fuel',code:'FUEL',name:'BBM',defaultUnit:'TON',isActive:true,version:1});
 const body={...base,routeId:'route',operatingCostTypeId:'fuel',ownershipType:'OWN',effectiveFrom:'2026-11-01',effectiveTo:'2026-11-30'};
 assert.equal((await request('/jpt-tariffs',body,'POST','OPERATOR')).status,403);
 assert.equal((await request('/jpt-tariffs',{...body,job:{deleteMany:{}}})).status,422);
 for(const patch of [{routeId:'foreign'},{operatingCostTypeId:'foreign'},{ownershipType:'INVENTED'},{effectiveFrom:'2026-02-30'}]) assert.equal((await request('/jpt-tariffs',{...body,...patch})).status,422);
 const saved=await request('/jpt-tariffs',body); assert.equal(saved.status,201); assert.equal(saved.data.routeId,'route');
 assert.equal((await request('/jpt-tariffs',undefined,'GET','OPERATOR')).status,200);
 const snapshot=service.estimate({routeId:'route',ownershipType:'OWN',weightKg:2000},[{...saved.data,unit:'BL',effectiveFrom:null,effectiveTo:null}], [saved.data.id]);
 for(const unit of ['BL','CONTAINER','RIT','TON','DAY']) {
   const current=rows.jptTariff[0]; const response=await request(`/jpt-tariffs/${current.id}`,{version:current.version,unit},'PUT'); assert.equal(response.status,200);
 }
 const current=rows.jptTariff[0]; const oldVersion=current.version;
 assert.equal((await request(`/jpt-tariffs/${current.id}`,{version:oldVersion,unitPrice:'99',enabled:false},'PUT')).status,200);
 assert.equal((await request(`/jpt-tariffs/${current.id}`,{version:oldVersion,unitPrice:'100'},'PUT')).status,409);
 assert.equal((await request(`/jpt-tariffs/${current.id}`,{enabled:true},'PUT')).status,422);
 assert.equal(snapshot.lines[0].unitPrice,'12.50'); assert.equal(rows.jptTariff.length,1);
 assert.equal((await request(`/jpt-tariffs/${current.id}`,undefined,'DELETE')).status,422); assert.equal(rows.jptTariff[0].version,oldVersion+1); assert.equal(rows.jptTariff.length,1);
}));
test('service cargo type persists through create, partial edit, list, and explicit clearing', () => withCatalogApp(async ({request}) => {
 const created=await request('/jpt-tariffs',{...base,cargoType:'  Beras premium  '});
 assert.equal(created.status,201); assert.equal(created.data.cargoType,'Beras premium');
 const edited=await request(`/jpt-tariffs/${created.data.id}`,{version:created.data.version,description:'Updated service'},'PUT');
 assert.equal(edited.status,200); assert.equal(edited.data.cargoType,'Beras premium');
 const list=await request('/jpt-tariffs',undefined,'GET');
 assert.equal(list.status,200); assert.equal(list.data.data.find(row=>row.id===created.data.id).cargoType,'Beras premium');
 const changed=await request(`/jpt-tariffs/${created.data.id}`,{version:edited.data.version,cargoType:'Semen'},'PUT');
 assert.equal(changed.status,200); assert.equal(changed.data.cargoType,'Semen');
 const cleared=await request(`/jpt-tariffs/${created.data.id}`,{version:changed.data.version,cargoType:null},'PUT');
 assert.equal(cleared.status,200); assert.equal(cleared.data.cargoType,null);
}));
test('service tariffs accept delivery routes without driver wage scopes and validate cargo text on POST and PUT', () => withCatalogApp(async ({request,rows}) => {
 const payload={...base,cargoType:'x'.repeat(200),routeOrigin:'  Pelabuhan  ',routeDestination:'  Gudang  '};
 const saved=await request('/jpt-tariffs',payload);
 assert.equal(saved.status,201); assert.equal(saved.data.routeOrigin,'Pelabuhan'); assert.equal(saved.data.routeDestination,'Gudang'); assert.equal(saved.data.cargoType.length,200);
 const edit=await request(`/jpt-tariffs/${saved.data.id}`,{version:saved.data.version,routeDestination:'Toko'},'PUT');
 assert.equal(edit.status,200); assert.equal(edit.data.routeOrigin,'Pelabuhan'); assert.equal(edit.data.routeDestination,'Toko');
 for(const patch of [{cargoType:'x'.repeat(201)},{cargoType:42},{cargoType:{}},{cargoType:[]},{cargoType:'   '},{rateType:'RB'},{vehicleNumber:'B 1234 AA'}]) {
   assert.equal((await request('/jpt-tariffs',{...payload,...patch})).status,422);
   assert.equal((await request(`/jpt-tariffs/${saved.data.id}`,{version:edit.data.version,...patch},'PUT')).status,422);
 }
 const empty=await request(`/jpt-tariffs/${saved.data.id}`,{version:edit.data.version,cargoType:''},'PUT');
 assert.equal(empty.status,200); assert.equal(empty.data.cargoType,null); assert.equal(rows.jptTariff.length,1);
}));
test('shipping DELETE permanently removes every shipping category while preserving routes masters and stored financial snapshots byte-for-byte', () => withCatalogApp(async ({request,rows,prisma}) => {
 rows.route.push({id:'route',name:'Historical route',isActive:true,version:3});
 rows.operatingCostType.push({id:'fuel',code:'FUEL',name:'Fuel',defaultUnit:'TON',isActive:true,version:1});
 for(const category of ['OTHER','DO','CLEANING','LEGACY_CUSTOM']) {
   const saved=await request('/jpt-tariffs',{...base,code:category,category,routeId:'route',operatingCostTypeId:'fuel'}); assert.equal(saved.status,201);
   const snapshot=JSON.parse(JSON.stringify(saved.data));
   // These are persisted JSON/text identities, not foreign keys to JptTariff.
   rows.jobCharge=[{id:'charge',tariffKey:`bill:${saved.data.id}`,tariffSnapshot:{tariffId:saved.data.id,tariff:snapshot},actualAmount:'12.50'}];
   rows.shipment=[{id:'shipment',registerData:{driverWorks:[{wageSnapshot:snapshot,revenueSnapshot:snapshot,expenseSnapshot:snapshot}]}}];
   rows.invoice=[{id:'invoice',amount:'12.50',pdf:Buffer.from('immutable invoice pdf').toString('base64')}];
   rows.payment=[{id:'payment',amount:'12.50',chargeId:'charge'}];
   rows.payroll=[{id:'payroll',amount:'12.50',snapshot}];
   const historical=()=>JSON.stringify({route:rows.route,operatingCostType:rows.operatingCostType,jobCharge:rows.jobCharge,shipment:rows.shipment,invoice:rows.invoice,payment:rows.payment,payroll:rows.payroll});
   const before=Buffer.from(historical()),remove=prisma.jptTariff.deleteMany,logs=rows.activityLog.length;
   let calls=0;
   prisma.jptTariff.deleteMany=async args=>{calls++;assert.deepEqual(args,{where:{id:saved.data.id,version:1}});return remove(args);};
   try {
     const deleted=await request(`/jpt-tariffs/${saved.data.id}`,{version:1},'DELETE',category==='OTHER'?'ADMIN':'SUPER_ADMIN');
     assert.equal(deleted.status,200,JSON.stringify(deleted)); assert.deepEqual(deleted.data,{id:saved.data.id,deleted:true});
     assert.equal(calls,1);assert.equal(rows.jptTariff.some(row=>row.id===saved.data.id),false);
     const list=await request('/jpt-tariffs',undefined,'GET'); assert.equal(list.status,200);assert.equal(list.data.data.some(row=>row.id===saved.data.id),false);
     assert.equal((await request(`/jpt-tariffs/${saved.data.id}`,{version:1},'DELETE')).status,404);
     assert.equal(calls,1);assert.equal(rows.activityLog.length,logs+1);
     const log=rows.activityLog.at(-1);assert.equal(log.action,'JPT_TARIFF_DELETED');assert.equal(log.entity,'JptTariff');assert.equal(log.entityId,saved.data.id);assert.equal(log.userId,'staff');assert.deepEqual(log.metadata,{});
     assert.deepEqual(Buffer.from(historical()),before);
   } finally {prisma.jptTariff.deleteMany=remove;}
 }
 assert.equal(rows.jptTariff.length,0);
}, {rollback:true}));
test('legacy operating-cost generic DELETE still deactivates without using shipping or cost-entry hard deletion', () => withCatalogApp(async ({request,rows,prisma}) => {
 rows.operatingCostType.push({id:'fuel',code:'FUEL',name:'Fuel',defaultUnit:'TON',isActive:true,version:1});
 const saved=await request('/jpt-tariffs',{...base,category:'OPERATING_COST',unit:'TON',rateType:'TONASE',effectiveFrom:'2026-11-01',operatingCostTypeId:'fuel'});assert.equal(saved.status,201);
 prisma.jptTariff.deleteMany=async()=>{assert.fail('Generic operating-cost DELETE must retain legacy behavior');};
 const disabled=await request(`/jpt-tariffs/${saved.data.id}`,{version:1},'DELETE');
 assert.equal(disabled.status,200);assert.equal(disabled.data.enabled,false);assert.equal(disabled.data.confirmationRequired,false);assert.equal(disabled.data.version,2);
 assert.equal(disabled.data.unitPrice,saved.data.unitPrice);assert.equal(rows.jptTariff.length,1);assert.equal(rows.operatingCostType.length,1);
 const list=await request('/jpt-tariffs',undefined,'GET');assert.equal(list.data.data[0].id,saved.data.id);assert.equal(list.data.data[0].enabled,false);
 const log=rows.activityLog.at(-1);assert.equal(log.action,'JPT_TARIFF_DEACTIVATED');assert.equal(log.metadata.before.enabled,true);assert.equal(log.metadata.after.enabled,false);
}));
test('DELETE requires an administrator, exact version, and a version-only body before any mutation', () => withCatalogApp(async ({request,rows,prisma}) => {
 const saved=await request('/jpt-tariffs',base); const url=`/jpt-tariffs/${saved.data.id}`;
 const original=JSON.stringify(rows.jptTariff); const auditCount=rows.activityLog.length;
 for(const role of ['MANAGER','OPERATOR','VIEWER','FINANCE','STAFF','DIRECTOR']) {
   assert.equal((await request(url,{version:1},'DELETE',role)).status,403);
   await assert.rejects(()=>service.remove(prisma,{id:'staff',role},saved.data.id,{version:1}),error=>error.status===403);
 }
 assert.equal((await request(url,{version:1},'DELETE',null)).status,401);
 for(const body of [{},[],{version:'1'},{version:0},{version:-1},{version:1.5},{version:null},{version:9007199254740992},{version:1,enabled:true},{version:1,confirmationRequired:true},{version:1,category:'OTHER'},{version:1,job:{deleteMany:{}}}]) assert.equal((await request(url,body,'DELETE')).status,422);
 assert.equal((await request(url,{version:2},'DELETE')).status,409);
 assert.equal((await request('/jpt-tariffs/missing',{version:1},'DELETE')).status,404);
 assert.equal(JSON.stringify(rows.jptTariff),original); assert.equal(rows.activityLog.length,auditCount);
 const deleted=await request(url,{version:1},'DELETE','SUPER_ADMIN'); assert.equal(deleted.status,200);
 assert.equal((await request(url,{version:1},'DELETE')).status,404);
 assert.equal(rows.activityLog.length,auditCount+1); assert.equal(rows.jptTariff.length,0);
}));
test('DELETE permanently removes previously disabled legacy shipping tariffs without revalidating obsolete master scopes', () => withCatalogApp(async ({request,rows}) => {
 rows.jptTariff.push({...base,id:'legacy',version:7,enabled:false,confirmationRequired:true,operatingCostTypeId:'retired',routeId:'deleted-master',cargoType:null});
 const response=await request('/jpt-tariffs/legacy',{version:7},'DELETE');
 assert.equal(response.status,200); assert.deepEqual(response.data,{id:'legacy',deleted:true});assert.equal(rows.jptTariff.length,0);
 assert.equal((await request('/jpt-tariffs',undefined,'GET')).data.data.length,0);
}));
test('DELETE compare-and-swap rejects a concurrent write without auditing success', () => withCatalogApp(async ({request,rows,prisma}) => {
 const saved=await request('/jpt-tariffs',base); const auditCount=rows.activityLog.length;
 const remove=prisma.jptTariff.deleteMany;
 prisma.jptTariff.deleteMany=async args=>{
   assert.deepEqual(args.where,{id:saved.data.id,version:1});
   rows.jptTariff[0].version=2; rows.jptTariff[0].description='Concurrent edit';
   return remove(args);
 };
 try {
   const response=await request(`/jpt-tariffs/${saved.data.id}`,{version:1},'DELETE');
   assert.equal(response.status,409); assert.equal(rows.jptTariff[0].enabled,true); assert.equal(rows.jptTariff[0].description,'Concurrent edit'); assert.equal(rows.activityLog.length,auditCount);
 } finally { prisma.jptTariff.deleteMany=remove; }
}));
test('shipping DELETE returns 409 on storage relation restrictions without catalog financial or audit side effects', () => withCatalogApp(async ({request,rows,prisma}) => {
 const saved=await request('/jpt-tariffs',base);assert.equal(saved.status,201);
 const remove=prisma.jptTariff.deleteMany,before=JSON.stringify(rows);
 for(const code of ['P2003','P2014']) {
   let called=false;prisma.jptTariff.deleteMany=async args=>{called=true;assert.deepEqual(args.where,{id:saved.data.id,version:1});throw Object.assign(new Error('Restricted relation'),{code});};
   try {const response=await request(`/jpt-tariffs/${saved.data.id}`,{version:1},'DELETE');assert.equal(response.status,409,JSON.stringify(response));assert.equal(called,true);assert.equal(JSON.stringify(rows),before);}
   finally {prisma.jptTariff.deleteMany=remove;}
 }
}, {rollback:true}));
test('shipping DELETE rolls back removal if its success audit cannot be persisted', () => withCatalogApp(async ({request,rows,prisma}) => {
 const saved=await request('/jpt-tariffs',base),before=JSON.stringify(rows);
 prisma.activityLog.create=async()=>{throw new Error('Injected audit failure');};
 const response=await request(`/jpt-tariffs/${saved.data.id}`,{version:1},'DELETE');assert.equal(response.status,500);assert.equal(JSON.stringify(rows),before);
}, {rollback:true}));
test('new service tariffs stay tax-free and historical tax survives unrelated edits but cannot be changed', () => withCatalogApp(async ({request,rows}) => {
 const {vatIncluded,...untaxed}=base;
 for(const body of [untaxed,{...untaxed,code:'EXPLICIT-TAX-FREE',vatIncluded:false,vatRate:null}]) {
  const saved=await request('/jpt-tariffs',body);assert.equal(saved.status,201);assert.equal(saved.data.vatIncluded,false);assert.equal(saved.data.vatRate,null);
 }
 for(const tax of [{vatIncluded:true},{vatRate:'1.1'},{vatRate:0}]) {
  const before=JSON.stringify(rows);
  const rejected=await request('/jpt-tariffs',{...untaxed,...tax});assert.equal(rejected.status,422);assert.match(rejected.data.message,/Tax fields are retired/);assert.equal(JSON.stringify(rows),before);
 }
 rows.jptTariff.push({...base,id:'tax-history',version:6,vatIncluded:true,vatRate:'1.1'});
 const edited=await request('/jpt-tariffs/tax-history',{version:6,description:'Unrelated rename'},'PUT');
 assert.equal(edited.status,200);assert.equal(edited.data.vatIncluded,true);assert.equal(edited.data.vatRate,'1.1');assert.equal(edited.data.version,7);
 for(const tax of [{vatIncluded:false},{vatRate:null},{vatRate:''},{vatRate:'2'}]) {
  const before=JSON.stringify(rows);
  const rejected=await request('/jpt-tariffs/tax-history',{version:7,...tax},'PUT');assert.equal(rejected.status,422);assert.match(rejected.data.message,/Tax fields are retired/);assert.equal(JSON.stringify(rows),before);
 }
 const listed=await request('/jpt-tariffs',undefined,'GET');const historical=listed.data.data.find(row=>row.id==='tax-history');
 assert.equal(historical.description,'Unrelated rename');assert.equal(historical.vatIncluded,true);assert.equal(historical.vatRate,'1.1');
 const before=JSON.stringify(rows),estimate=service.estimate({},[{...historical,unit:'BL'}],['tax-history']);
 assert.equal(estimate.total,'12.50');assert.equal(estimate.lines[0].vatIncluded,false);assert.equal(estimate.lines[0].vatRate,null);assert.equal(JSON.stringify(rows),before);
}));
test('historical operating tax stays frozen through both rate editors and catalog readback', () => withCatalogApp(async ({request,rows}) => {
 rows.operatingCostType.push({id:'historical-master',code:'FUEL',name:'Fuel',defaultUnit:'RIT',isActive:true,version:1});
 rows.jptTariff.push({...base,id:'historical-operating',category:'OPERATING_COST',version:4,unit:'RIT',rateType:'RB',effectiveFrom:'2026-01-01',operatingCostTypeId:'historical-master',vatIncluded:true,vatRate:'1.1'});
 const url='/jpt-tariffs/historical-operating',costUrl='/jpt-tariffs/cost-entry/rate/historical-operating';
 const generic=await request(url,{version:4,description:'Renamed operational tariff'},'PUT');
 assert.equal(generic.status,200,JSON.stringify(generic));assert.equal(generic.data.vatIncluded,true);assert.equal(generic.data.vatRate,'1.1');
 const compact=await request(costUrl,{version:5,name:'Compact rename',category:'OPERATING_COST',rateType:'RB',unitPrice:'25'},'PUT');
 assert.equal(compact.status,200,JSON.stringify(compact));assert.equal(compact.data.vatIncluded,true);assert.equal(compact.data.vatRate,'1.1');assert.equal(compact.data.unitPrice,'25');
 for(const tax of [{vatIncluded:false},{vatRate:null},{vatRate:'2'}]) for(const [path,body] of [[url,{version:6,...tax}],[costUrl,{version:6,name:'Do not write',category:'OPERATING_COST',rateType:'RB',unitPrice:'100',...tax}]]) {
  const before=JSON.stringify(rows);assert.equal((await request(path,body,'PUT')).status,422);assert.equal(JSON.stringify(rows),before);
 }
 const listed=await request('/jpt-tariffs',undefined,'GET');const loaded=listed.data.data.find(row=>row.id==='historical-operating');
 assert.equal(loaded.description,'Compact rename');assert.equal(loaded.unitPrice,'25');assert.equal(loaded.version,6);assert.equal(loaded.vatIncluded,true);assert.equal(loaded.vatRate,'1.1');
 assert.equal(rows.operatingCostType[0].name,'Fuel');assert.equal(rows.operatingCostType[0].version,1);
}));
test('BL estimates reject unsupported automatic quantities and mismatched optional scopes',()=>{
 const tariff={...base,id:'t',unit:'BL',routeId:'a',ownershipType:'OWN'};
 for(const bill of [{},{routeId:'b',ownershipType:'OWN'},{routeId:'a',ownershipType:'VENDOR'}]) assert.throws(()=>service.estimate(bill,[tariff],['t']));
 assert.throws(()=>service.estimate({},[{...base,id:'t'}],['t']));
});
