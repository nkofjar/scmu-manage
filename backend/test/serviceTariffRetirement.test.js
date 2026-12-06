const test=require('node:test'),assert=require('node:assert/strict');
const service=require('../src/services/jptTariffs');
const {withCatalogApp}=require('./helpers/transportCatalogFixture');
const user={id:'staff',role:'ADMIN'};
const base={code:'SERVICE',description:'Service',category:'OTHER',unit:'BL',unitPrice:'100',currency:'IDR',enabled:true,confirmationRequired:false};
test('new tariffs need no VAT fields; historical tax is read-only and survives unrelated save/reload',()=>withCatalogApp(async({request,rows})=>{
 const created=await request('/jpt-tariffs',base); assert.equal(created.status,201,JSON.stringify(created)); assert.equal(created.data.vatIncluded,false);assert.equal(created.data.vatRate,null);
 for(const patch of [{vatIncluded:true},{vatRate:'1.1'}])assert.equal((await request('/jpt-tariffs',{...base,...patch})).status,422);
 rows.jptTariff.push({...base,id:'historic',version:7,vatIncluded:true,vatRate:'7.5',notes:'old'});
 const edited=await request('/jpt-tariffs/historic',{version:7,notes:'corrected'},'PUT');assert.equal(edited.status,200,JSON.stringify(edited));assert.equal(edited.data.vatIncluded,true);assert.equal(edited.data.vatRate,'7.5');
 const list=await request('/jpt-tariffs',undefined,'GET');assert.equal(list.data.data.find(r=>r.id==='historic').vatRate,'7.5');
 const before=JSON.stringify(rows);assert.equal((await request('/jpt-tariffs/historic',{version:8,vatIncluded:false,vatRate:null},'PUT')).status,422);assert.equal(JSON.stringify(rows),before);
 const estimated=service.estimate({containers:[]},[edited.data],['historic']);assert.equal(estimated.total,'100.00');assert.equal(estimated.lines[0].vatIncluded,false);assert.equal(estimated.lines[0].vatRate,null);assert.doesNotMatch(estimated.warnings.join(' '),/VAT|PPh|tax/i);
}));
test('DRIVER_BON catalog mutation boundaries explicitly refuse retirement without changing historical rows',()=>withCatalogApp(async({request,rows,prisma})=>{
 const historical={...base,id:'wage',version:4,category:'DRIVER_BON',rateType:'RB',unit:'RIT',vatIncluded:false,vatRate:null};rows.jptTariff.push(historical);
 const before=JSON.stringify(rows);
 for(const [path,body,method] of [
 ['/jpt-tariffs',{...base,category:'DRIVER_BON'},'POST'],['/jpt-tariffs/wage',{version:4,category:'OTHER'},'PUT'],['/jpt-tariffs/wage',{version:4},'DELETE'],
 ['/jpt-tariffs/operating-entry',{name:'Wage',category:'DRIVER_BON'},'POST'],['/jpt-tariffs/cost-entry',{name:'Wage',category:'DRIVER_BON',tariffRegion:'North'},'POST'],
 ['/jpt-tariffs/cost-entry/rate/wage',{version:4,name:'Changed',category:'OPERATING_COST'},'PUT'],['/jpt-tariffs/cost-entry/rate/wage',{version:4},'DELETE']]){
  const result=await request(path,body,method);assert.equal(result.status,410,JSON.stringify(result));assert.match(result.data.message,/retired/i);assert.equal(JSON.stringify(rows),before);
 }
 const listed=await request('/jpt-tariffs',undefined,'GET');assert.deepEqual(listed.data.data[0],historical);
 await assert.rejects(service.save(prisma,{id:'viewer',role:'VIEWER'},null,{category:'DRIVER_BON'}),e=>e.status===403);
}));
test('scheme endpoints are explicitly retired for list/create/edit and never read or mutate schemes',()=>withCatalogApp(async({request,rows})=>{
 const before=JSON.stringify(rows);
 for(const [method,path] of [['GET','/jpt-tariffs/schemes'],['POST','/jpt-tariffs/schemes'],['PUT','/jpt-tariffs/schemes/old'],['DELETE','/jpt-tariffs/schemes/old']]){const result=await request(path,method==='GET'?undefined:{},method,'SUPER_ADMIN');assert.equal(result.status,410,JSON.stringify(result));assert.match(result.data.message,/retired/i);}
 assert.equal(JSON.stringify(rows),before);
}));
