const test=require('node:test'),assert=require('node:assert/strict');
const identity=require('../src/services/driverIdentity');
const {INTERNAL_COMPANY_ID}=require('../src/services/access');
const d={id:'d',name:'Same Name',isActive:true,companyId:INTERNAL_COMPANY_ID,employmentType:'INTERNAL',licenseClass:'BII',licenseExpiry:'2028-01-01',company:{id:INTERNAL_COMPANY_ID,name:'SCMU',isActive:true,isInternal:true}};
const v={id:'v',registrationNo:'PA123',isActive:true,companyId:INTERNAL_COMPANY_ID,ownershipType:'OWN',company:d.company};
function masters(){return {company:{findUnique:async({where})=>where.id===INTERNAL_COMPANY_ID?d.company:null},driver:{findUnique:async({where})=>where.id==='d'?d:null,findMany:async()=>[d,{...d,id:'d2'}]},vehicle:{findUnique:async({where})=>where.id==='v'?v:null,findMany:async()=>[v]},shippingJourney:{findMany:async()=>[{data:{driverOperations:{works:[{id:'old',driverName:'Same Name',vehicleNumber:'PA123'}]}}}]},seaBill:{findMany:async()=>[]}};}
test('explicit master IDs are authoritative while legacy names never resolve by name',async()=>{
 const tx=masters(),saved=await identity.resolve(tx,{driverId:'d',vehicleId:'v',driverName:'Fake',vehicleNumber:'FAKE'});
 assert.equal(saved.driverName,'Same Name');assert.equal(saved.vehicleNumber,'PA123');assert.equal(saved.driverEmploymentType,'INTERNAL');assert.equal(saved.vehicleOwnershipType,'OWN');assert.equal(saved.driverCompanyId,INTERNAL_COMPANY_ID);
 const legacy=await identity.resolve(tx,{driverName:'Same Name',vehicleNumber:'PA123'});assert.equal(legacy.driverId,null);assert.equal(legacy.vehicleId,null);
 await assert.rejects(identity.resolve(tx,{driverId:'missing'}),e=>e.status===422);
 const options=await identity.options(tx);assert.equal(options.drivers.filter(x=>x.id).length,2);assert.equal(options.drivers.find(x=>x.id==='d').employmentType,'INTERNAL');assert.equal(options.drivers.find(x=>x.id==='d').companyId,INTERNAL_COMPANY_ID);assert.equal(options.drivers.find(x=>x.id==='d').licenseClass,'BII');assert(options.drivers.some(x=>!x.id&&x.unresolved));
});
test('identity options expose master and company activity without changing name and plate contracts',async()=>{
 const tx=masters();
 tx.driver.findMany=async()=>[d,{...d,id:'inactive',isActive:false},{...d,id:'no-company',company:null}];
 tx.vehicle.findMany=async()=>[v,{...v,id:'inactive',isActive:false},{...v,id:'inactive-company',company:{...v.company,isActive:false}},{...v,id:'no-company',company:null}];
 const result=await identity.options(tx);
 for(const kind of ['drivers','vehicles']){
  const active=result[kind].find(x=>x.id===(kind==='drivers'?'d':'v'));
  assert.equal(active.isActive,true);assert.equal(active.companyIsActive,true);assert.equal(active.name,kind==='drivers'?d.name:v.registrationNo);
  assert.equal(result[kind].find(x=>x.id==='inactive').isActive,false);
  assert.equal(result[kind].find(x=>x.id==='no-company').companyIsActive,false);
  const legacy=result[kind].find(x=>x.unresolved);assert.equal(legacy.isActive,false);assert.equal(legacy.companyIsActive,false);
 }
 assert.equal(result.vehicles.find(x=>x.id==='inactive-company').companyIsActive,false);
});
test('identity options carry authoritative company classification and eligibility without inferring unknown employment',async()=>{
 const tx=masters();
 const vendor={id:'vendor',name:'Vendor',isActive:true,isInternal:false};
 tx.driver.findMany=async()=>[d,{...d,id:'unknown',employmentType:null},{...d,id:'wrong-company',companyId:vendor.id,company:vendor},{...d,id:'noncanonical',companyId:'other',company:{...d.company,id:'other'}},{...d,id:'vendor',employmentType:'VENDOR',companyId:vendor.id,company:vendor}];
 const result=await identity.options(tx),byId=id=>result.drivers.find(row=>row.id===id);
 assert.equal(byId('d').companyIsInternal,true);
 assert.equal(byId('d').companyEligible,true);
 assert.equal(byId('unknown').employmentType,null,'company ownership and a matching name do not establish employment');
 assert.equal(byId('unknown').companyEligible,false);
 assert.equal(byId('wrong-company').companyEligible,false);
 assert.equal(byId('noncanonical').companyEligible,false);
 assert.equal(byId('vendor').companyIsInternal,false);
 assert.equal(byId('vendor').companyEligible,true);
 assert.equal(result.vehicles.find(row=>row.id==='v').companyEligible,true);
 assert.equal(result.drivers.find(row=>row.unresolved).companyEligible,false);
});
test('internal same-ID edits revalidate employee and own-fleet masters rather than trusting saved metadata',async()=>{
 const saved=await identity.resolve(masters(),{truckingType:'INTERNAL',driverId:'d',vehicleId:'v'});
 for(const kind of ['driver','vehicle'])for(const change of [{isActive:false},{company:{...d.company,isActive:false}},{[kind==='driver'?'employmentType':'ownershipType']:null},{companyId:'other',company:{...d.company,id:'other'}}]){
  const tx=masters(),original=kind==='driver'?d:v;tx[kind].findUnique=async()=>({...original,...change});
  await assert.rejects(identity.resolve(tx,{driverId:'d',vehicleId:'v'},saved));
 }
 const tx=masters();tx.driver.findUnique=async()=>({...d,name:'Current employee'});tx.vehicle.findUnique=async()=>({...v,registrationNo:'PA CURRENT'});
 const refreshed=await identity.resolve(tx,{driverId:'d',vehicleId:'v',driverName:'SPOOF',vehicleNumber:'SPOOF'},saved);
 assert.equal(refreshed.driverName,'Current employee');assert.equal(refreshed.vehicleNumber,'PA CURRENT');
});
module.exports={masters,d,v};
