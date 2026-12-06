const test=require('node:test'),assert=require('node:assert/strict');
const identity=require('../src/services/driverIdentity');
const {masters,d,v}=require('./driverIdentityDispatch.test');
const {fixture}=require('./billDriverOperations.test');
const operations=require('../src/services/driverOperations');
const allow={allowUnclassified:true};
function unclassified(){const tx=masters();tx.driver.findUnique=async()=>({...d,employmentType:null});tx.vehicle.findUnique=async()=>({...v,ownershipType:null});return tx;}
test('bonrate recording accepts unclassified active masters without inferring employment or ownership',async()=>{
 const work=await identity.resolve(unclassified(),{driverId:'d',vehicleId:'v',driverName:'spoof',vehicleNumber:'spoof',driverEmploymentType:'INTERNAL',vehicleOwnershipType:'OWN'},null,allow);
 assert.equal(work.driverId,'d');assert.equal(work.vehicleId,'v');assert.equal(work.driverName,d.name);assert.equal(work.vehicleNumber,v.registrationNo);
 assert.equal(work.driverEmploymentType,null);assert.equal(work.vehicleOwnershipType,null);
 assert.equal(work.driverCompanyId,d.companyId);assert.equal(work.vehicleCompanyId,v.companyId);assert.equal(work.driverCompanyName,d.company.name);assert.equal(work.vehicleCompanyName,v.company.name);
 assert.equal(work.compliance.driver.licenseClass,'BII');
 const edited=await identity.resolve(unclassified(),{driverId:'d',vehicleId:'v'},work,allow);assert.equal(edited.driverEmploymentType,null);assert.equal(edited.driverName,d.name);
});
test('legacy unclassified and EXTERNAL saved vehicle snapshots keep their existing preservation policy',async()=>{
 const legacy=await identity.resolve(unclassified(),{driverId:'d',vehicleId:'v'},null,allow),tx=unclassified();
 tx.driver.findUnique=async()=>assert.fail('legacy same-ID driver snapshot remains preserved');
 tx.vehicle.findUnique=async()=>assert.fail('legacy or EXTERNAL same-ID vehicle snapshot remains preserved');
 const edited=await identity.resolve(tx,{driverId:'d',vehicleId:'v',notes:'unrelated'},legacy,allow);
 assert.equal(edited.truckingType,undefined);assert.equal(edited.driverEmploymentType,null);assert.equal(edited.vehicleOwnershipType,null);assert.equal(edited.vehicleNumber,v.registrationNo);
 const external={truckingType:'EXTERNAL',driverName:'Manual Driver',vehicleId:'v',vehicleNumber:'SAVED',vehicleOwnershipType:'VENDOR',vehicleCompanyId:'vendor',vehicleCompanyName:'Vendor'};
 const repeated=await identity.resolve(tx,{...external,vehicleNumber:'CLIENT'},external,allow);
 assert.equal(repeated.driverId,null);assert.equal(repeated.vehicleNumber,'SAVED');assert.equal(repeated.vehicleOwnershipType,'VENDOR');assert.equal(repeated.vehicleCompanyId,'vendor');
});
test('mapped unclassified identity is preserved while retired internal wage actions remain absent',async()=>{
 const f=fixture(),resolved=await identity.resolve(unclassified(),{driverId:'d',vehicleId:'v'},null,allow);
 Object.assign(f.work,resolved,{status:'VERIFIED'});const before=structuredClone(f.work);
 assert.equal(f.work.driverEmploymentType,null);assert.equal(f.work.vehicleOwnershipType,null);
 for(const action of ['wageEstimate','createWage','voidWage','paymentRequest','recordWagePayment'])assert.equal(operations[action],undefined,action+' must remain retired');
 assert.equal(f.writes.length,0);assert.deepEqual(f.work,before);
});
test('explicit company mismatch is rejected even when preserving an existing identity snapshot',async()=>{
 const saved=await identity.resolve(masters(),{driverId:'d',vehicleId:'v'});
 for(const kind of ['driver','vehicle'])await assert.rejects(identity.resolve(masters(),{[kind+'Id']:saved[kind+'Id'],[kind+'CompanyId']:'foreign'},saved,allow),/tidak sesuai master/);
});
test('bonrate permission retains active-company, invalid classification and known classification safeguards',async()=>{
 for(const kind of ['driver','vehicle']){
  const field=kind==='driver'?'employmentType':'ownershipType',original=kind==='driver'?d:v;
  for(const change of [{isActive:false},{companyId:null},{company:{...original.company,isActive:false}},{[field]:'INVALID'},{[field]:''},{company:{...original.company,isInternal:false}},{companyId:'other',company:{...original.company,id:'other'}}]){
   const tx=masters();tx[kind].findUnique=async()=>({...original,...change});
   await assert.rejects(identity.resolve(tx,{[kind+'Id']:original.id},null,allow));
  }
  const tx=unclassified();await assert.rejects(identity.resolve(tx,{[kind+'Id']:original.id}),/Lengkapi klasifikasi/);
  await assert.rejects(identity.resolve(tx,{[kind+'Id']:original.id,recordingPolicy:'POST_DELIVERY'}),/Lengkapi klasifikasi/);
  await assert.rejects(identity.resolve(tx,{[kind+'Id']:original.id,[kind+'CompanyId']:'foreign'},null,allow),/tidak sesuai master/);
  tx[kind].findUnique=async()=>({...original,[field]:null,companyId:'vendor',company:{id:'vendor',name:'Vendor',isActive:true,isInternal:false}});
  const work=await identity.resolve(tx,{[kind+'Id']:original.id},null,allow);assert.equal(work[kind+'CompanyId'],'vendor');assert.equal(work[kind==='driver'?'driverEmploymentType':'vehicleOwnershipType'],null);
 }
});
