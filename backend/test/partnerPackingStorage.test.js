const test=require('node:test'),assert=require('node:assert/strict');
const register=require('../src/services/blRegister'),workspace=require('../src/services/blWorkspace');
test('ordinary B/L edits preserve server-owned PL details and ignore forged document payloads',()=>{
 const document={sourceFileId:'source',sourceHash:'bytes',detailsHash:'signed-details',status:'READY',groups:[{containerNumber:'FOREIGN1234567',recipientName:'PL receiver',items:[{description:'PL goods',packages:12}]}]};
 const before={containers:[{number:'ABCD1234567',seal:'BL-seal',size:'20'}],registerData:{partnerPackingDocument:document,partnerPackingDocumentHistory:[{status:'PARTIAL'}],register:{partyName:'Original'}}};
 const result=register.normalize({register:{partyName:'Updated'},partnerPackingDocument:{status:'READY',groups:[]},registerData:{partnerPackingDocument:null}},before,{id:'staff'});
 assert.deepEqual(result.partnerPackingDocument,document);assert.deepEqual(result.partnerPackingDocumentHistory,before.registerData.partnerPackingDocumentHistory);assert.equal(result.register.partyName,'Updated');assert.equal(before.registerData.register.partyName,'Original');
});
test('workspace unrelated operational update retains complete source-only document and raw deadlines',async t=>{
 const document={sourceFileId:'source',sourceHash:'bytes',status:'READY',groups:[{containerNumber:'FOREIGN1234567',items:[{packages:12}]}]};
 const bill={id:'b',jobId:'job',version:4,registerData:{partnerPackingDocument:document,operational:{...workspace.defaultOperational(),deadlines:{etaDate:null}}}};
 t.mock.method(register,'get',async()=>structuredClone(bill));t.mock.method(require('../src/services/seaBills'),'getBill',async()=>bill);
 let saved;const tx={seaBill:{update:async({data})=>{saved=data;}},activityLog:{create:async()=>({})}};
 const operational=workspace.operationalOf(bill);operational.unloading.notes='unrelated note';await workspace.update(tx,{id:'staff'},'b',{version:4,operational});
 assert.deepEqual(saved.registerData.partnerPackingDocument,document);assert.deepEqual(saved.registerData.operational.deadlines,workspace.defaultOperational().deadlines);assert.equal(saved.registerData.operational.unloading.notes,'unrelated note');
});
