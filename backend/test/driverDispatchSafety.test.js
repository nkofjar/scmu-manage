const test=require('node:test'),assert=require('node:assert/strict');
const {setup,user}=require('./driverDispatch.test'),dispatch=require('../src/services/driverDispatch'),scoped=require('../src/services/billDriverOperations');
test('retired monthly report service is removed without a replacement storage reader',()=>{
 const fs=require('node:fs'),path=require('node:path');
 assert.equal(fs.existsSync(path.resolve(__dirname,'../src/services/driverTrips.js')),false);
});
test('historical journey fixture retains archived identities and payroll links after report retirement',()=>{
 const {fixture}=require('./helpers/driverJourneyFixture'),f=fixture(),before=structuredClone(f.rows),ops=require('../src/services/driverOperations');
 assert.equal(ops.state(f.rows[0]).works.find(w=>w.id==='w2').payrollId,'p1');
 assert(f.rows[1].archivedAt);assert.deepEqual(ops.state(f.rows[1]).works.filter(w=>!w.driverId).map(w=>w.id),['old1','old2']);
 assert.equal(ops.state(f.rows[1]).works.find(w=>w.id==='odd-size').size,'21');assert.deepEqual(f.rows,before);
});
test('issuing an inferred legacy assignment fixes its bill ownership before later edits',async()=>{
 const f=setup();f.work.billId=null;await assert.rejects(dispatch.issueBill(f.tx,user,'a','work-a',{version:1,documentType:'TRANSPORT_ORDER',confirmed:true}),e=>e.status===410);assert.equal(f.work.billId,null);assert.equal(f.writes.length,0);
});
test('pre-receipt dispatch never submits verifies reserves counts or creates wages',async()=>{
 const f=setup(),before=structuredClone(f.parent);await assert.rejects(dispatch.issueBill(f.tx,user,'a','work-a',{version:1,documentType:'TRANSPORT_ORDER',confirmed:true}),e=>e.status===410);for(const status of ['SUBMITTED','VERIFIED'])await assert.rejects(scoped.transition(f.tx,user,'a','work-a',{version:1,status}),e=>e.status===410);assert.deepEqual(f.parent,before);assert.equal(f.writes.length,0);
});
test('saved dispatch retains original receipt references when later draft evidence is removed',async()=>{
 const f=setup();Object.assign(f.work,{evidenceFileIds:['own'],receiptReference:'REC-ORIGINAL',receivedDate:'2026-01-02'});
 const saved=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'DELIVERY_NOTE'});assert.deepEqual(saved.evidenceFileIds,['own']);assert.equal(saved.receiptReference,'REC-ORIGINAL');
 const work=f.parent.data.driverOperations.works.find(w=>w.id==='work-a');await scoped.saveWork(f.tx,user,'a','work-a',{version:1,work:{...work,evidenceFileIds:[],receiptReference:null,receivedDate:null}});
 const ops=require('../src/services/driverOperations');assert(ops.references(ops.state(f.parent),'own'));assert.deepEqual((await dispatch.getBill(f.tx,'a','work-a',saved.id)).evidenceFileIds,['own']);
});
test('stored PDF corruption is rejected instead of rerendering a mutable fallback',async()=>{
 const f=setup(),saved=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'TRANSPORT_ORDER'});saved.pdfBase64=Buffer.from('not the saved PDF').toString('base64');assert.throws(()=>dispatch.pdf(saved),e=>e.status===409);delete saved.pdfBase64;assert.throws(()=>dispatch.pdf(saved),e=>e.status===409);
});
test('published dispatch prevents aggregate bill reassignment and preserves immutable bytes on ordinary edits',async()=>{
 const f=setup(),body={version:1,documentType:'TRANSPORT_ORDER',confirmed:true},saved=require('./helpers/driverDispatchHistory').archive(f.work,f.parent,{documentType:'TRANSPORT_ORDER'}),bytes=dispatch.pdf(saved);
 const work=f.parent.data.driverOperations.works.find(w=>w.id==='work-a');
 await assert.rejects(require('../src/services/driverOperations').saveWork(f.tx,user,'j','work-a',{version:1,work:{...work,billId:'b',containerNumber:'C2'}}),e=>e.status===409);assert.equal(f.parent.version,1);
 await scoped.saveWork(f.tx,user,'a','work-a',{version:1,work:{...work,instructions:'Updated',dispatches:[],compliance:{driver:{licenseClass:'FAKE'}}}});
 const current=f.parent.data.driverOperations.works.find(w=>w.id==='work-a');await require('../src/services/driverOperations').saveWork(f.tx,user,'j','work-a',{version:2,work:{...current,billId:undefined}});assert.equal(f.parent.data.driverOperations.works.find(w=>w.id==='work-a').billId,'a');
 const historical=await dispatch.getBill(f.tx,'a','work-a',saved.id);assert.deepEqual(dispatch.pdf(historical),bytes);assert.equal(historical.instructions,'Collect sealed container');
});
