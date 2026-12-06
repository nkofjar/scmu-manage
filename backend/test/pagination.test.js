const test=require('node:test');const assert=require('node:assert/strict');
const {pageOptions,pageMeta,listPage}=require('../src/services/pagination');
test('pagination rejects malformed or excessive queries and recovers after deleting the last page',async()=>{
  for(const query of [{page:'0'},{page:'-1'},{page:'1.5'},{page:'1e3'},{page:['1']},{page:'9007199254740992'},{limit:'201'},{limit:'0'}])assert.throws(()=>pageOptions(query));
  assert.deepEqual(pageMeta(0,{page:'99',limit:'25'}),{total:0,page:1,limit:25,pages:1});
  const model={count:async()=>11,findMany:async options=>{assert.equal(options.skip,10);assert.equal(options.take,10);assert.equal(options.where.status,'OPEN');return [{id:'last'}];}};
  assert.deepEqual(await listPage(model,{where:{status:'OPEN'},orderBy:[{createdAt:'desc'},{id:'asc'}]},{page:99,limit:10}),{data:[{id:'last'}],total:11,page:2,limit:10,pages:2});
});
