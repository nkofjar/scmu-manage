const test=require('node:test'),assert=require('node:assert/strict'),master=require('../src/services/jptTariffs');
const rate=(id,type,price,patch={})=>({id,version:1,code:id,description:id,category:'DRIVER_BON',rateType:type,unit:'RIT',unitPrice:price,enabled:true,confirmationRequired:false,size:'20',effectiveFrom:new Date('2026-11-01'),effectiveTo:new Date('2026-11-30'),...patch});
test('retired driver tariff mutations return 410 without writes or changing historical prices',async()=>{
 const row={...rate('new','RB','100'),currency:'IDR',vatIncluded:false,vatRate:null,carrierName:null,notes:null},before=structuredClone(row);let writes=0;const write=async()=>{writes++;throw new Error('Retired driver tariff must not write');};const tx={jptTariff:{findMany:async()=>[row],findUnique:async()=>row,create:write,update:write,updateMany:write,deleteMany:write},activityLog:{create:write}},director={id:'d',role:'SUPER_ADMIN'};
 const {id,version,...payload}=row;
 await assert.rejects(master.save(tx,{role:'OPERATOR'},null,payload),e=>e.status===403);
 for(const body of [payload,{...payload,unitPrice:'0'},{...payload,enabled:false}])await assert.rejects(master.save(tx,director,null,body),e=>e.status===410);
 for(const body of [{version:99},{version:1,enabled:false},{version:1,unitPrice:'200'},{version:1,category:'OTHER',rateType:null}])await assert.rejects(master.save(tx,director,id,body),e=>e.status===410);
 await assert.rejects(master.deactivate(tx,director,id,{version:1}),e=>e.status===410);
 assert.equal(writes,0);assert.deepEqual(row,before);
});
