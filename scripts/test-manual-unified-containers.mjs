import assert from 'node:assert/strict';
import test from 'node:test';
import { activePacking, billPaperDraft, applyBillSource, applyPackingSource, changeActivePacking, changeBillPacking, detachBillSource, emptyManualBill, emptyManualShipment, manualShipmentPayload, operationalBillContainers, recoverUnavailableSources, stagedBillSource } from '../frontend/src/pages/BL/manualShipmentModel.mjs';
const id='5e044947-4269-46af-947d-123456789abc';
const source = stagedBillSource({id,originalName:'synthetic.pdf',mimeType:'application/pdf',documentType:'BILL_OF_LADING',fields:{billNumber:'BL',cargoDescription:'Retained summary',containers:[{number:'ONE',seal:'S1',containerType:'20GP',goodsDescription:'Goods one'},{number:'TWO',seal:'S2',containerType:'40HC',goodsDescription:'Goods two'}]}});
const originalSource=JSON.stringify(source);
let row=applyBillSource(emptyManualBill('bill'),source);
const payload=r=>manualShipmentPayload({...emptyManualShipment(),bills:[r]},id).bills[0];
const edit=(r,key,value,second=false)=>{const draft=activePacking(r);return changeActivePacking(r,{...draft,groups:draft.groups.map((g,i)=>i===(second?1:0)?{...g,[key]:value}:g)});};
// Reorder both collections independently: keys established at seeding, never live number or array position.
row={...row,blContainers:[...operationalBillContainers(row)].reverse(),billPacking:{...row.billPacking,draft:{...row.billPacking.draft,groups:[...row.billPacking.draft.groups].reverse()}}};
row=edit(row,'containerNumber','CORRECTED-TWO');row=edit(row,'seal','NEW-S2');row=edit(row,'containerType','21GP');
assert.deepEqual(payload(row).bill.containers.map(c=>[c.number,c.seal,c.containerType]),[['CORRECTED-TWO','NEW-S2','21GP'],['ONE','S1','20GP']]);
assert.equal(payload(row).packingList.groups[0].containerNumber,'CORRECTED-TWO');
assert.equal(payload(row).bill.register.cargoDescription,'Retained summary');
const excel={sessionId:id,name:'synthetic.xlsx',draft:{sender:'Excel',groups:[{recipient:'Independent',containerNumber:'CORRECTED-TWO',seal:'EXCEL',containerType:'20GP',items:[{description:'Excel cargo',quantity:'3',unit:'BOX'}]}]}};
row=applyPackingSource(row,excel);
row=edit(row,'seal','EXCEL-EDIT');
assert.equal(payload(row).bill.containers[0].seal,'NEW-S2');
const pdf={...row.billPacking.draft,groups:row.billPacking.draft.groups.map((g,i)=>i?g:{...g,seal:'PDF-EDIT'})};
row=changeBillPacking(row,pdf);
assert.equal(payload(row).bill.containers[0].seal,'PDF-EDIT');
assert.equal(payload(row).packingList.groups[0].seal,'EXCEL-EDIT');
assert.equal(payload(row).blPackingDraft.groups[0].seal,'PDF-EDIT');
let manual=emptyManualBill('manual');
manual=edit(manual,'containerNumber','MANUAL-ONE');manual=edit(manual,'seal','MANUAL-SEAL');
assert.equal(payload(manual).bill.containers[0].number,'MANUAL-ONE');
assert.equal(payload(manual).bill.containers[0].seal,'MANUAL-SEAL');
assert.equal(payload(applyPackingSource(emptyManualBill('excel'),excel)).bill.containers?.length||0,0);
const summary=stagedBillSource({...source,id,fields:{billNumber:'SUMMARY',cargoDescription:'Summary only',containers:[{number:'ONLY',seal:'ORIGINAL'}]}});
let summaryRow=applyBillSource(emptyManualBill('summary'),summary);
assert.equal(activePacking(summaryRow).groups[0].containerNumber,'ONLY');
summaryRow=edit(summaryRow,'seal','CORRECTED');
assert.equal(payload(summaryRow).bill.containers[0].seal,'CORRECTED');
assert.equal(payload(summaryRow).packingList,null,'identity-only PDF placeholders must not manufacture a PL');
assert.equal(billPaperDraft(summaryRow).groups[0].seal,'CORRECTED','summary preview follows the unified correction, not immutable PDF text');
assert.equal(payload(applyBillSource(summaryRow,summary)).packingList,null,'reapplying a summary retains identity-only status');
// Existing operator rows are authoritative even when numbers differ. A new
// PDF stays available as original evidence, not a second operational row set.
const manualThenPdf=applyBillSource(manual,source);
assert.deepEqual(operationalBillContainers(manualThenPdf).map(c=>c.number),['MANUAL-ONE']);
const correctedAfterManual=edit(manualThenPdf,'seal','MANUAL-AFTER-PDF');
assert.equal(payload(correctedAfterManual).bill.containers[0].seal,'MANUAL-AFTER-PDF');
assert.ok(manualThenPdf.blImportNotice);
// A corrupted binding must fail closed, not edit another source row.
const corrupted={...row,billPacking:{...row.billPacking,draft:{...row.billPacking.draft,groups:row.billPacking.draft.groups.map(g=>({...g,_sourceIdentity:{number:'FOREIGN'}}))}}};
assert.throws(()=>changeBillPacking(corrupted,{...corrupted.billPacking.draft,groups:corrupted.billPacking.draft.groups.map(g=>({...g,seal:'FORGED'}))}),/identitas|identity/i);
const cleared={...summaryRow,packing:null,billPacking:null};
const clearedEdit=edit(cleared,'seal','AFTER-CLEAR');
assert.equal(payload(clearedEdit).packingList,null,'editing retained identity after clearing cargo does not create a placeholder PL');
assert.equal(JSON.stringify(source),originalSource,'original source facts remain unchanged');
assert.ok(!JSON.stringify(payload(row)).includes('_containerKey'),'editor bindings never enter persisted/provenance payloads');
console.log('Unified containers model: passed stable binding, independent Excel, manual identity, summary-only and preserved legacy summary');

const replacementId='5e044947-4269-46af-947d-abcdef123456';
const replacement=stagedBillSource({id:replacementId,originalName:'replacement.pdf',mimeType:'application/pdf',documentType:'BILL_OF_LADING',fields:{billNumber:'BL',containers:[{number:'ONE',seal:'DIFFERENT',goodsDescription:'Replacement cargo'},{number:'THREE',goodsDescription:'Unrelated incoming cargo'}]}});
for (const recovery of ['detach','expiry']) test(`new-session ${recovery} retains corrections without matching or duplicate identities`,()=>{
  let edited=applyBillSource(emptyManualBill('replacement'),source);
  edited=edit(edited,'seal','OPERATOR-SEAL');
  const draft={...emptyManualShipment(),bills:[edited]};
  const retained=recovery==='detach'?detachBillSource(edited):recoverUnavailableSources(draft,manualShipmentPayload(draft,id),{manualEntryRejected:true,invalidSources:[{kind:'BL',sessionId:id}]}).bills[0];
  const next=applyBillSource(retained,replacement);
  assert.deepEqual(payload(next).bill.containers.map(c=>c.number),['ONE','TWO']);
  assert.equal(payload(next).bill.containers[0].seal,'OPERATOR-SEAL');
  assert.deepEqual(next.billPacking.draft,retained.billPacking.draft,'no matching, rebinding or cargo merge from an independent source');
  assert.equal(next.blSource,replacement,'replacement original remains available independently');
  assert.match(next.blImportNotice,/tidak.*(?:digabung|ditambahkan)|dipertahankan/i,'visible guidance must explain retained operator rows');
  assert.equal(payload(next).blSourceSessionId,replacementId);
});
test('renamed original and repeated identical evidence are not rebound by source number',()=>{
  let edited=edit(applyBillSource(emptyManualBill('renamed'),source),'containerNumber','OPERATOR-RENAME');
  const retained=detachBillSource(edited);
  for(const incoming of [replacement,stagedBillSource({...source,id:replacementId,fields:{billNumber:'BL',containers:[{number:'ONE',seal:'S1',containerType:'20GP',goodsDescription:'Goods one'},{number:'TWO',seal:'S2',containerType:'40HC',goodsDescription:'Goods two'}]}})]) {
    const next=applyBillSource(retained,incoming);
    assert.deepEqual(payload(next).bill.containers.map(c=>c.number),['OPERATOR-RENAME','TWO']);
    assert.deepEqual(next.billPacking.draft,retained.billPacking.draft,'even equal extracted facts are not immutable source-byte proof');
    assert.ok(next.blImportNotice);
  }
});
test('manual ONE then independent PDF ONE keeps manual operations and original separately',()=>{
  let entered=edit(emptyManualBill('collision'),'containerNumber',' one ');
  entered=edit(entered,'seal','MANUAL-SEAL');
  const next=applyBillSource(entered,replacement);
  assert.equal(payload(next).bill.containers.length,1);
  assert.equal(payload(next).bill.containers[0].seal,'MANUAL-SEAL');
  assert.equal(next.blSource,replacement);
  assert.ok(next.blImportNotice);
  assert.equal(payload(next).packingList.groups.length,1,'no hidden duplicate packing group');
});
test('manual cargo stays independent and clean while Excel is active',()=>{
  let entered=edit(emptyManualBill('cargo'),'containerNumber','MANUAL-ONE');
  entered=changeBillPacking(entered,{...activePacking(entered),sender:'Manual sender',groups:activePacking(entered).groups.map(g=>({...g,recipient:'Manual recipient',items:[{description:'Manual description',quantity:'7',unit:'BOX'}]}))});
  let next=applyPackingSource(entered,excel);
  next=changeBillPacking(next,{...next.packing,groups:next.packing.groups.map(g=>({...g,seal:'MANUAL-WITH-EXCEL'}))});
  const submitted=payload(next);
  assert.deepEqual(submitted.blPackingDraft,{sender:'Manual sender',groups:[{recipient:'Manual recipient',containerNumber:'MANUAL-ONE',seal:'MANUAL-WITH-EXCEL',containerType:null,items:[{description:'Manual description',quantity:7,unit:'BOX'}]}]});
  assert.equal(submitted.bill.containers[0].seal,'MANUAL-WITH-EXCEL');
  assert.equal(submitted.packingList.groups.find(g=>g.containerNumber==='CORRECTED-TWO').items[0].description,'Excel cargo');
  assert.ok(!JSON.stringify(submitted).includes('_sourceIdentity'));
  assert.equal(submitted.blSourceSessionId,undefined,'backend stores detachedBlPackingDraft, never invented PDF provenance');
});
test('summary-only identities do not manufacture an independent draft when Excel is active',()=>{
  const next=applyPackingSource(summaryRow,excel);
  assert.equal(payload(next).blPackingDraft,undefined);
  const reattached=applyBillSource(detachBillSource(next),replacement);
  assert.equal(payload(reattached).blPackingDraft,undefined,'reattachment retains summary-only semantics despite incoming cargo');
});
test('blank cargo edits and sender-only entries still permit the first PDF prefill',()=>{
  let blank=changeBillPacking(emptyManualBill('blank'),{sender:'Operator sender',groups:[{recipient:'',containerNumber:'',seal:'',containerType:'',items:[{description:'',quantity:'',unit:''}]}]});
  assert.deepEqual(blank.blContainers,[]);
  const next=applyBillSource(blank,source);
  assert.deepEqual(payload(next).bill.containers.map(c=>c.number),['ONE','TWO']);
  assert.equal(payload(next).packingList.sender,'Operator sender');
  assert.equal(payload(next).packingList.groups[0].items[0].description,'Goods one');
  assert.equal(next.blImportNotice,null);
});
test('removing source operations intentionally is not undone by a replacement',()=>{
  let entered=applyBillSource(emptyManualBill('removed'),source);
  entered=changeBillPacking(entered,{...activePacking(entered),groups:[]});
  const next=applyBillSource(detachBillSource(entered),replacement);
  assert.equal(payload(next).bill.containers?.length||0,0);
  assert.equal(next.billPacking.draft.groups.length,0);
  assert.ok(next.blImportNotice);
});
