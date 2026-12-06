import test from 'node:test';
import assert from 'node:assert/strict';
import {containerWorkCounts} from './containerWorkCounts.mjs';
const bill={id:'a',journeyId:'j',containers:[{number:'CONT-A',size:'20',seal:'S'},{number:'CONT-B',size:'40'}]};
test('container totals count persisted distinct noncancelled work and actual scoped handover rows, not document activity',()=>{
 const child=(id,billId='a',containerNumber='CONT-A')=>({id,billId,containerNumber});
 const shared={id:'w1',billId:'b',status:'DRAFT',deliveries:[child('d1'),child('d2'),child('d2'),child('foreign','b'),child('other','a','CONT-B')],dispatches:[{id:'print1'},{id:'print2'}],evidenceFileIds:['p1','p2','p3']};
 const works=[shared,structuredClone(shared),{id:'w2',billId:'a',status:'VERIFIED',deliveries:[child('d3')]},{id:'cancelled',status:'CANCELLED',deliveries:[child('d4')]},{id:'foreign',billId:'b',containerNumber:'CONT-A'},{billId:'a',containerNumber:'CONT-A'}];
 const rows=containerWorkCounts(bill,works);
 assert.deepEqual(rows.map(r=>[r.number,r.bonrateCount,r.handoverCount]),[['CONT-A',2,3],['CONT-B',1,1]]);
 assert.equal(rows[0].seal,'S');
});
test('flat persisted work contributes a bonrate but never invents handover children',()=>{
 const works=[{id:'old1',containerNumber:' cont-a ',items:[{},{}],receivedDate:'2026-01-01',evidenceFileIds:['a','b']},{id:'old2',billId:'a',containerKey:'CONTA',deliveries:[]},{id:'foreign',billId:'b',containerNumber:'CONT-A'},{id:'unknown-child',containerNumber:'CONT-A',deliveries:[{id:'d',billId:'b',containerNumber:'CONT-A'}]}];
 assert.deepEqual(containerWorkCounts(bill,works).map(r=>[r.bonrateCount,r.handoverCount]),[[2,0],[0,0]]);
});
test('modern multi-container bonrate counts once per selected container without inventing handovers',()=>{
 const work={id:'multi',billId:'a',containerNumber:'CONT-A',containerNumbers:['CONT-A','CONT-B','CONT-B'],deliveries:[{id:'d1',billId:'a',containerNumber:'CONT-A'}]};
 const empty={id:'flat-multi',billId:'a',containerNumbers:['CONT-A','CONT-B']};
 const foreign={id:'foreign',billId:'b',containerNumbers:['CONT-A','CONT-B']};
 const cancelled={...work,id:'cancelled',status:'CANCELLED'};
 assert.deepEqual(containerWorkCounts(bill,[work,structuredClone(work),empty,foreign,cancelled]).map(r=>[r.bonrateCount,r.handoverCount]),[[2,1],[2,0]]);
});
test('standalone legacy fallback uses only this bill driverBons and deduplicates containers and IDs',()=>{
 const standalone={...bill,journeyId:null,registerData:{driverBons:[{id:'b1',containerNumbers:['CONT-A','CONT-A','CONT-B'],tripCount:20},{id:'b1',containerNumbers:['CONT-A']},{id:'b2',containerNumbers:['CONT-A'],status:'CANCELLED'},{containerNumbers:['CONT-A']},{id:'foreign',billId:'b',containerNumbers:['CONT-A']}]}};
 assert.deepEqual(containerWorkCounts(standalone).map(r=>[r.bonrateCount,r.handoverCount]),[[1,0],[1,0]]);
 assert.deepEqual(containerWorkCounts({...standalone,journeyId:'j'}).map(r=>[r.bonrateCount,r.handoverCount]),[[0,0],[0,0]],'never use stale legacy fallback for journey bills');
 assert.deepEqual(containerWorkCounts(standalone,[]).map(r=>r.bonrateCount),[0,0],'explicit modern collection is authoritative');
});
