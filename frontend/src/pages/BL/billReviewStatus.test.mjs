import assert from 'node:assert/strict';
import {test} from 'node:test';
import {billReviewStatus} from './billReviewStatus.mjs';
test('draft identity and incomplete containers remain actionable without requiring original or partner PL',()=>{
 assert.equal(billReviewStatus({}).label,'Draf');
 assert.equal(billReviewStatus({billNumber:'BL-A',containers:[]}).label,'Perlu dilengkapi');
 assert.equal(billReviewStatus({billNumber:'BL-A',shipperName:'Sender',consigneeName:'Receiver',containers:[{number:'C1',size:'40'}]}).label,'Isian dasar lengkap');
});
test('status checks every container and never claims cargo verification',()=>{
 const bill={billNumber:'A',shipperName:'S',consigneeName:'R',containers:[{number:'C1',size:'40'},{number:'',size:null}]};
 assert.equal(billReviewStatus(bill).label,'Perlu dilengkapi');
 assert.equal(billReviewStatus({...bill,archived:true}).label,'Hanya baca');
 assert.equal(billReviewStatus({...bill,registerData:{trash:{deletedAt:'synthetic'}}}).label,'Hanya baca');
});
