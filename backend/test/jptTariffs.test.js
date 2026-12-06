const test=require('node:test'); const assert=require('node:assert/strict');
const tariffs=require('../src/services/jptTariffs');
test('cargo type schema migration is nullable bounded text without altering historical tariffs',()=>{
 const fs=require('node:fs'), path=require('node:path');
 const schema=fs.readFileSync(path.join(__dirname,'../prisma/schema.prisma'),'utf8');
 const model=schema.match(/model JptTariff \{([\s\S]*?)\n\}/)[1];
 assert.match(model,/\bcargoType\s+String\?\s+@db\.Text\b/);
 const migration=fs.readFileSync(path.join(__dirname,'../prisma/migrations/20261107010000_service_tariff_cargo_type/migration.sql'),'utf8');
 assert.match(migration,/ADD COLUMN "cargoType" TEXT/);
 assert.match(migration,/CHECK \("cargoType" IS NULL OR char_length\("cargoType"\) <= 200\)/);
 assert.doesNotMatch(migration,/\b(?:UPDATE|DELETE|DROP|TRUNCATE|NOT NULL|DEFAULT)\b/i);
});
test('unsafe selections reject unknown, disabled, unconfirmed, expired, wrong carrier and zero size matches',()=>{
 const bill={carrierName:'Tanto',containers:[{number:'A',size:'21'},{number:'B'}]};
 for(const [rows,ids,pattern] of [ [[tariff],['missing'],/Unknown/], [[{...tariff,enabled:false}],['door20'],/disabled/], [[{...tariff,confirmationRequired:true}],['door20'],/confirmation/], [[{...tariff,effectiveTo:'2020-01-01'}],['door20'],/effective/], [[{...tariff,carrierName:'SPIL'}],['door20'],/carrier/], [[tariff],['door20'],/matching/], [[tariff],['door20','door20'],/distinct/], [[tariff],[],/Select/] ]) assert.throws(()=>tariffs.estimate(bill,rows,ids),pattern);
});
test('tariff master permits administrator writes and validates rates before persisting',async()=>{
 const rows=[];const tx={jptTariff:{create:async({data})=>{rows.push(data);return {id:'new',...data}}},activityLog:{create:async x=>x}};
 const {id,vatIncluded,vatRate,...payload}=tariff;
 await assert.rejects(tariffs.save(tx,{id:'a',role:'OPERATOR'},null,payload),e=>e.status===403);
 for(const patch of [{unitPrice:'-1'},{unitPrice:'NaN'},{vatRate:'2'},{enabled:'yes'},{effectiveFrom:'2027-01-01',effectiveTo:'2020-01-01'},{size:'22'}]) await assert.rejects(tariffs.save(tx,{id:'d',role:'SUPER_ADMIN'},null,{...payload,...patch}));
 assert.equal(rows.length,0);
 const saved=await tariffs.save(tx,{id:'d',role:'SUPER_ADMIN'},null,payload); assert.equal(saved.unitPrice.toFixed(2),'3750000.00');assert.equal(saved.vatIncluded,false);assert.equal(saved.vatRate,null);
});
test('partial tariff edit preserves a persisted Decimal rate without requiring the client to resend it',async()=>{
 let current={...tariff,version:1,unitPrice:require('../src/services/jpt').money(tariff.unitPrice)};
 const tx={jptTariff:{findUnique:async()=>current,updateMany:async({data})=>{current={...current,...data,version:2};return {count:1};}},activityLog:{create:async()=>({})}};
 const result=await tariffs.save(tx,{id:'d',role:'SUPER_ADMIN'},'rate',{enabled:false,version:1});assert.equal(result.unitPrice.toFixed(2),'3750000.00');assert.equal(result.enabled,false);assert.equal(result.vatIncluded,true);assert.equal(result.vatRate,'1.1');
 for(const tax of [{vatIncluded:false},{vatRate:null},{vatRate:'2'}]) {
  const before=JSON.stringify(current);
  await assert.rejects(tariffs.save(tx,{id:'d',role:'SUPER_ADMIN'},'rate',{version:2,...tax}),error=>error.status===422 && /Tax fields are retired/.test(error.message));
  assert.equal(JSON.stringify(current),before);
 }
});
const tariff={id:'door20',code:'DOOR20',description:'Dooring 20',category:'DOORING',size:'20',carrierName:null,unit:'CONTAINER',unitPrice:'3750000',currency:'IDR',vatIncluded:true,vatRate:'1.1',enabled:true,confirmationRequired:false,effectiveFrom:null,effectiveTo:null};
test('explicit estimates match container size, charge BL once and never apply historical tax or infer costs',()=>{
 const result=tariffs.estimate({carrierName:'SPIL',containers:[{number:'A',size:'20'},{number:'B',size:'20'},{number:'C',size:'21'}]},[tariff,{...tariff,id:'do',size:null,carrierName:'SPIL',unit:'BL',unitPrice:'200000'}],['door20','do']);
 assert.deepEqual(result.lines.map(x=>[x.quantity,x.amount]),[[2,'7500000.00'],[1,'200000.00']]);
 assert.equal(result.total,'7700000.00');
 for(const line of result.lines) {assert.equal(line.vatIncluded,false);assert.equal(line.vatRate,null);}
 assert.equal(tariff.vatIncluded,true);assert.equal(tariff.vatRate,'1.1','estimation must not rewrite historical master tax');
 assert.ok(result.warnings.every(x=>!/(?:VAT|PPN|PPh)/i.test(x)));
});

test('customer revenue estimates reject OTHER shipping-route wages for every recognized cargo type regardless of unit',async t=>{
 const bill={containers:[{number:'A',size:'20'}]};
 for(const cargoType of ['RB','RK','RBS','TONASE']) for(const unit of ['CONTAINER','BL','RIT','TON','DAY','DOCUMENT','FIXED']) {
  await t.test(`${cargoType} wage with ${unit} unit is not customer revenue`,()=>{
   const wage={...tariff,category:'OTHER',cargoType,unit,routeOrigin:'Port',routeDestination:'Wage region'};
   assert.throws(()=>tariffs.estimate(bill,[wage],[wage.id]),/Tarif sopir dan biaya operasional bukan harga layanan tagihan B\/L\./);
  });
 }
});

test('customer revenue estimates preserve generic OTHER and SERVICE tariffs without broad cargo-type rejection',async t=>{
 const bill={containers:[{number:'A',size:'20'},{number:'B',size:'20'}]};
 const cases=[...['OTHER','SERVICE'].flatMap(category=>[undefined,null,'','General cargo','RB cargo'].map(cargoType=>({category,cargoType}))),...['RB','RK','RBS','TONASE'].map(cargoType=>({category:'SERVICE',cargoType}))];
 for(const fixture of cases) for(const unit of ['CONTAINER','BL']) {
  await t.test(`${fixture.category} ${String(fixture.cargoType)} ${unit} remains customer revenue`,()=>{
   const service={...tariff,...fixture,unit,unitPrice:'100',routeOrigin:'Port',routeDestination:'Region'};
   const result=tariffs.estimate(bill,[service],[service.id]);
   assert.equal(result.lines.length,1);
   assert.equal(result.lines[0].quantity,unit==='BL'?1:2);
   assert.equal(result.total,unit==='BL'?'100.00':'200.00');
   assert.equal(result.lines[0].vatIncluded,false);
   assert.equal(result.lines[0].vatRate,null);
  });
 }
});

test('customer revenue estimates reject a mixed service and OTHER wage selection instead of counting the wage',()=>{
 const wage={...tariff,id:'wage',category:'OTHER',cargoType:'RBS',unit:'BL'};
 assert.throws(()=>tariffs.estimate({containers:[{size:'20'}]},[tariff,wage],[tariff.id,wage.id]),/Tarif sopir dan biaya operasional bukan harga layanan tagihan B\/L\./);
});

test('customer revenue estimates retain DRIVER_BON and OPERATING_COST exclusions with legacy customer units',()=>{
 for(const category of ['DRIVER_BON','OPERATING_COST']) for(const unit of ['CONTAINER','BL']) {
  const cost={...tariff,category,unit};
  assert.throws(()=>tariffs.estimate({containers:[{size:'20'}]},[cost],[cost.id]),/Tarif sopir dan biaya operasional bukan harga layanan tagihan B\/L\./);
 }
});
