import test from 'node:test';
import assert from 'node:assert/strict';
import * as model from './driverDeliveriesModel.mjs';
const completed=()=>({...model.blankDriverWork('a','C1'),truckingType:'EXTERNAL',driverName:'Manual',vehicleNumber:'PA 1',containerNumbers:['C1','C2'],deliveries:[{billId:'a',containerNumber:'C1',recipient:'Receiver',receivedDate:'2026-01-01',items:[{owner:'Owner',label:'Rice',packaging:'SAK',quantity:2}]}]});
test('completion diagnostics identify the exact receipt and goods row without requiring optional destination or proof',()=>{
 const form=completed(),before=structuredClone(form);
 assert.deepEqual(model.driverDeliveryIssues(form),[]);
 assert.deepEqual(form,before);
 const invalid=structuredClone(form);invalid.deliveries.push({...structuredClone(form.deliveries[0]),recipient:'',receivedDate:'2999-01-01',containerNumber:'FOREIGN',items:[{owner:'',label:'',packaging:'',quantity:0}]});
 assert.deepEqual(model.driverDeliveryIssues(invalid),[
  {delivery:1,field:'Kontainer serah terima'},{delivery:1,field:'Penerima'},{delivery:1,field:'Tanggal diterima'},
  {delivery:1,item:0,field:'Merek / pemilik'},{delivery:1,item:0,field:'Jenis barang'},{delivery:1,item:0,field:'Jenis colli'},{delivery:1,item:0,field:'Banyak colli'}
 ]);
 assert.equal(model.completedDriverWork(invalid),false);
 assert.throws(()=>model.driverWorkPayload(invalid),{message:'Serah terima 2 · Kontainer serah terima wajib diisi.'});
 for(const [key,value,label] of [['owner',' ','Merek / pemilik'],['quantity',1.5,'Banyak colli'],['quantity',1000001,'Banyak colli'],['label',' ','Jenis barang']]){
  const draft=completed();draft.deliveries[0].items[0][key]=value;assert(model.driverDeliveryIssues(draft).some(i=>i.field===label));assert.equal(model.completedDriverWork(draft),false);
 }
 const empty={...form,deliveries:[]};assert.deepEqual(model.driverDeliveryIssues(empty),[{field:'Daftar Serah Terima Barang'}]);
 const missing={...form,deliveries:[{...form.deliveries[0],items:[]}]};assert.deepEqual(model.driverDeliveryIssues(missing),[{delivery:0,field:'Rincian barang'}]);
});
test('saved canonical handovers and editable aliases share completion, date and quantity rules',()=>{
 const saved=completed();saved.id='saved';saved.deliveries[0].items=[{owner:'Owner',goodsType:'Rice',collyType:'SAK',collyCount:2}];
 const before=structuredClone(saved),edited={...model.editDriverWork(saved),deliveries:model.editDeliveries(saved)};
 assert.deepEqual(model.driverDeliveryIssues(saved),[]);assert.deepEqual(model.driverDeliveryIssues(edited),[]);
 assert.deepEqual(model.deliveryProgress(saved),{complete:1,total:1,receivedDate:'2026-01-01'});
 assert.deepEqual(model.driverWorkPayload(saved).deliveries,model.driverWorkPayload(edited).deliveries);
 for(const patch of [{owner:''},{collyCount:1.5},{collyCount:1000001},{label:''},{packaging:''},{quantity:''}]){
  const invalid=structuredClone(saved);Object.assign(invalid.deliveries[0].items[0],patch);
  assert.equal(model.completedDriverWork(invalid),false);
  assert.equal(model.deliveryProgress(invalid).complete,0,'summary must not claim a receipt complete when save rejects it');
 }
 for(const date of ['2026-02-30','2999-01-01','2026-01-01T00:00:00.000Z']){
  const invalid=structuredClone(saved);invalid.deliveries[0].receivedDate=date;
  assert.equal(model.completedDriverWork(invalid),false);assert.equal(model.deliveryProgress(invalid).complete,0);
 }
 assert.deepEqual(saved,before,'opening, validating and saving never mutate the source handover');
 const changed=model.changeDriverWork(edited,'notes','Unrelated');assert.equal(changed.deliveries[0].receivedDate,'2026-01-01');
});
test('editing authoritative saved handovers seeds editable aliases without cloning them into a new work',()=>{
 const source=completed();source.id='saved-work';source.deliveries[0].id='saved-handover';source.deliveries[0].items=[{owner:'Owner',goodsType:'Rice',collyType:'SAK',collyCount:2}];
 const before=structuredClone(source),form=model.editDriverWork(source);
 assert.equal(form.id,'saved-work');assert.equal(form.deliveries.length,1);assert.equal(form.deliveries[0].id,'saved-handover');
 assert.equal(form.deliveries[0].items[0].label,'Rice');assert.equal(form.deliveries[0].items[0].packaging,'SAK');assert.equal(form.deliveries[0].items[0].quantity,2);
 form.deliveries[0].recipient='Edited';form.deliveries[0].items[0].owner='Edited owner';
 assert.deepEqual(source,before,'editing owns its draft, never the authoritative source object');
 assert.deepEqual(model.editDriverWork({...source,deliveries:[]}).deliveries,[],'no source means no invented saved receipt');
});
test('save reports only the first exact missing handover field in a short message',()=>{
 const form=completed();form.deliveries[0].recipient='';form.deliveries[0].receivedDate='';form.deliveries[0].items[0].owner='';
 assert.throws(()=>model.driverWorkPayload(form),{message:'Serah terima 1 · Penerima wajib diisi.'});
 form.deliveries[0].recipient='Receiver';form.deliveries[0].receivedDate='2026-01-01';
 assert.throws(()=>model.driverWorkPayload(form),{message:'Serah terima 1 · Barang 1 · Merek / pemilik wajib diisi.'});
});
test('editable payload never submits server-authoritative financial snapshots',()=>{
 const form={...completed(),expenseSnapshot:{amount:'777'},revenueSnapshot:{amount:'999'},wageSnapshot:{amount:'888'}};
 const payload=model.driverWorkPayload(form);
 assert.equal(Object.hasOwn(payload,'revenueSnapshot'),false);assert.equal(Object.hasOwn(payload,'wageSnapshot'),false);assert.equal(Object.hasOwn(payload,'expenseSnapshot'),false);
 assert.equal(form.revenueSnapshot.amount,'999');
});
test('blank goods includes an explicit editable owner without inventing a handover source',()=>{
 assert.equal(model.blankGoods().owner,'');
 const form=model.blankDriverWork('a','C1');
 assert.equal(form.deliveries[0].items[0].owner,'');
 assert.equal(form.deliveries[0].recipient,'');
 assert.equal(form.deliveries[0].receivedDate,'');
});
test('new bonrate requires explicit trucking and automatically derives one trip for every cargo type',()=>{
 assert.equal(model.blankDriverWork().truckingType,'');
 assert.equal(model.blankDriverWork().economicPurpose,'OPERATIONAL_EXPENSE');
 assert.equal(model.driverWorkPayload(completed()).economicPurpose,'OPERATIONAL_EXPENSE');
 const revenue={...completed(),id:'historical-revenue',economicPurpose:'COMPANY_REVENUE'};
 assert.equal(model.driverWorkPayload(revenue).economicPurpose,'COMPANY_REVENUE','historical revenue is not reclassified');
 const legacy=completed();legacy.id='legacy';delete legacy.economicPurpose;
 assert.equal(model.driverWorkPayload(legacy).economicPurpose,undefined,'opening legacy work never silently reclassifies historical finances');
 for(const rateType of ['RB','RK','RBS','TONASE']){
  const input={...completed(),rateType,actualWeightKg:'1250'};
  const saved=model.driverWorkPayload(input);
  assert.equal(saved.wageUnit,rateType==='TONASE'?'TON':'RIT');assert.equal(saved.tripCount,1);
  assert.throws(()=>model.driverWorkPayload({...input,truckingType:''}),/trucking/i);
 }
});
test('historical wage units and trips survive unrelated edits; explicit type changes derive a fresh unit and one trip',()=>{
 for(const unit of ['SAK','CONTAINER','RIT','TON',undefined]){
  const original={...completed(),id:'old',rateType:'RB',wageUnit:unit,tripCount:7};delete original.truckingType;
  const draft=model.editDriverWork(original);
  const saved=model.driverWorkPayload(model.changeDriverWork(draft,'notes','Corrected'));
  assert.equal(saved.wageUnit,unit);assert.equal(saved.tripCount,7);assert.equal(saved.truckingType,undefined);
  assert(!('_originalRateType' in saved));
  const changed=model.driverWorkPayload(model.changeDriverWork(draft,'rateType','TONASE'));
  assert.equal(changed.wageUnit,'TON');assert.equal(changed.tripCount,1);
  const switchedBack=model.driverWorkPayload(model.changeDriverWork(model.changeDriverWork(draft,'rateType','TONASE'),'rateType','RB'));
  assert.equal(switchedBack.wageUnit,'RIT');assert.equal(switchedBack.tripCount,1);
 }
});
test('tonne editor uses exact decimal strings and rejects malformed/negative/non-finite/zero values',()=>{
 for(const [tons,kg] of [['1.001','1001'],['0.000001','0.001'],['1.23456789','1234.56789'],['9007199254740.993','9007199254740993'],['0002.5000','2500'],['2,5','2500']]){
  assert.equal(model.tonToKg(tons),kg);assert.equal(model.tonToKg(model.kgToTon(kg)),kg);
  const form=model.changeDriverWork({...completed(),rateType:'TONASE'},'actualWeightTon',tons);
  const saved=model.driverWorkPayload(form);assert.equal(saved.actualWeightKg,kg);assert(!('_actualWeightTon' in saved));assert(!('actualWeightTon' in saved));
 }
 assert.equal(model.kgToTon('2500.50'),'2.5005');
 for(const invalid of ['-1','0','NaN','Infinity','1e3','1.2.3','2,000.1',' ','+1']){
  assert.throws(()=>model.tonToKg(invalid),/berat/i);
  assert.throws(()=>model.driverWorkPayload(model.changeDriverWork({...completed(),rateType:'TONASE'},'actualWeightTon',invalid)),/berat/i);
 }
});
test('explicit internal requires a master; legacy manual identity is preserved until a trucking selection',()=>{
 const legacy={...completed(),id:'old',truckingType:undefined,driverId:null};
 assert.equal(model.driverWorkPayload(legacy).driverName,'Manual');
 assert.throws(()=>model.driverWorkPayload({...legacy,truckingType:'INTERNAL'}),/sopir/i);
 assert.throws(()=>model.driverWorkPayload({...legacy,truckingType:'INTERNAL',driverId:'internal',driverEmploymentType:'INTERNAL'}),/kendaraan/i);
 assert.throws(()=>model.driverWorkPayload({...legacy,truckingType:'INTERNAL',driverId:'internal',vehicleId:'vendor',vehicleOwnershipType:'VENDOR'}),/kendaraan/i);
 const saved=model.driverWorkPayload({...legacy,truckingType:'INTERNAL',driverId:'internal',driverEmploymentType:'INTERNAL',vehicleId:'own',vehicleOwnershipType:'OWN'});assert.equal(saved.driverId,'internal');assert.equal(saved.vehicleId,'own');
 assert.throws(()=>model.driverWorkPayload({...legacy,truckingType:'EXTERNAL',driverId:'internal',driverEmploymentType:'INTERNAL'}),/sopir/i);
 const changed=model.changeDriverWork({...legacy,driverId:'internal',driverEmploymentType:'INTERNAL',driverCompanyId:'old-company'},'truckingType','EXTERNAL');
 assert.equal(changed.driverId,null);assert.equal(changed.driverCompanyId,null);assert.equal(changed.driverName,'');
});
