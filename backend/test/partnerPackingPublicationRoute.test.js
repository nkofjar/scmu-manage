const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function routerFor(data){
 const filename=path.resolve(__dirname,'../src/routes/voyagePacking.js'),module={exports:{}},calls=[];
 const dependencies={express:require('express'),'node:fs/promises':{writeFile:async()=>calls.push('write')},'node:crypto':require('node:crypto'),'../prisma':{},'../services/jpt':{...require('../src/services/jpt'),transaction:async fn=>{calls.push('transaction');return fn({});}},'../services/voyagePacking':{read:async()=>({data}),workbook:async()=>{calls.push('workbook');return {xlsx:{writeBuffer:async()=>Buffer.from('synthetic')}};},save:async()=>calls.push('save')},'../services/jobFiles':{filePath:()=>'/synthetic',removeFile:async()=>calls.push('remove')}};
 dependencies['../services/packingImport']={MIME:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 vm.runInNewContext('(function(require,module,exports){'+fs.readFileSync(filename,'utf8')+'\n})',{Buffer,Promise})(id=>{assert(Object.hasOwn(dependencies,id),'Unexpected dependency: '+id);return dependencies[id];},module,module.exports);
 return {router:module.exports,calls};
}
function invoke(router,body){const layer=router.stack.find(x=>x.route?.path==='/voyage-packing'&&x.route.methods.post);return new Promise((resolve,reject)=>{const res={type(){return this;},attachment(){return this;},send:resolve};layer.route.stack.at(-1).handle({body,user:{id:'staff'}},res,reject);});}
test('partial PL publication is rejected before workbook rendering, output bytes or transaction',async()=>{
 const {router,calls}=routerFor({draft:true,fingerprint:'preview',number:'DRAFT'});
 await assert.rejects(invoke(router,{confirmed:true,fingerprint:'preview'}),error=>error.status===409&&/belum lengkap|belum terbaca/i.test(error.message));
 assert.deepEqual(calls,[]);
});
