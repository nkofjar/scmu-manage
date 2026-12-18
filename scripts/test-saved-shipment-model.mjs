import assert from 'node:assert/strict';
import * as model from '../frontend/src/pages/Shipments/savedShipmentModel.mjs';
import {hydrateTemplate,templateCommand,changeTemplatePacking,changeTemplateOperations,validTemplateEnvelope,matchesTemplateWrite} from '../frontend/src/pages/Shipments/savedShipmentModel.mjs';
const journey={id:'journey-a',version:3,vesselName:'KM A',voyageNumber:'1',period:'2026',origin:'Surabaya',destination:'Merauke',departureDate:null,arrivalDate:null};
const bill=(id)=>({id,jobId:`job-${id}`,journeyId:journey.id,version:4,billNumber:id,shipperName:'Sender',consigneeName:'Receiver',containers:[{number:'CONT-A',seal:'SEAL',size:'20',containerType:'20 DC',status:'LOADED',driverName:'Keep driver',goodsDescription:'Cargo'}],registerData:{register:{cargoDescription:'Keep original'},privateEvidence:{keep:true}},files:[]});
const envelope={journey,scope:{billId:null},deadlines:{etaDate:null,storageUntil:null,demurrageFrom:null,emptyReturnDue:null},legacyDeadlines:[],bills:[bill('A'),bill('B')]};
const before=structuredClone(envelope);
assert(validTemplateEnvelope(envelope,'journey-a'));
assert(!validTemplateEnvelope({...envelope,journey:{...journey,id:'foreign'}},'journey-a'));
assert(!validTemplateEnvelope({...envelope,bills:[bill('A'),bill('A')]},'journey-a'));
assert(!validTemplateEnvelope(envelope,'journey-a','A'));
const draft=hydrateTemplate(envelope);
assert.deepEqual(templateCommand(envelope,draft).bills,[{id:'A',version:4},{id:'B',version:4}]);
let row=draft.bills[0];
row=changeTemplateOperations(row,{...row.operations,groups:row.operations.groups.map(g=>({...g,containerNumber:'CORRECTED',seal:'NEW'}))});
const request=templateCommand(envelope,{...draft,bills:[row,draft.bills[1]]});
assert.equal(request.bills[0].bill.containers[0].number,'CORRECTED');
assert.equal(request.bills[0].bill.containers[0].driverName,'Keep driver');
assert.equal(request.bills[0].bill.containers[0].status,'LOADED');
assert.deepEqual(request.bills[1],{id:'B',version:4});
assert(!JSON.stringify(request).includes('_operationKey'));
assert.equal(request.bills[0].packing.source.mode,'MANUAL','fallback does not claim unread PDF evidence');
const withExcel=structuredClone(envelope);
withExcel.bills[0].registerData.packingEditor={revision:'11111111-1111-4111-8111-111111111111',source:{mode:'MANUAL'},sender:'PL sender',groups:[{recipient:'PL recipient',containerNumber:'OTHER',seal:'OTHER SEAL',containerType:'40',items:[{description:'Independent',quantity:12,unit:'KOLI'}]}]};
const excelDraft=hydrateTemplate(withExcel);
assert.equal(excelDraft.bills[0].independent,true);
const corrected=changeTemplatePacking(excelDraft.bills[0],{...excelDraft.bills[0].packing,groups:excelDraft.bills[0].packing.groups.map(g=>({...g,containerNumber:'PL-CORRECTED'}))});
const independent=templateCommand(withExcel,{...excelDraft,bills:[corrected,excelDraft.bills[1]]});
assert(!independent.bills[0].bill,'independent PL does not change operational containers');
assert.equal(independent.bills[0].packing.draft.groups[0].containerNumber,'PL-CORRECTED');
assert.equal(independent.bills[0].packing.baseRevision,withExcel.bills[0].registerData.packingEditor.revision);
const bad={...corrected,packing:{...corrected.packing,groups:corrected.packing.groups.map(g=>({...g,items:[{description:'x',quantity:'-2',unit:'KOLI'}]}))}};
assert.throws(()=>templateCommand(withExcel,{...excelDraft,bills:[bad,excelDraft.bills[1]]}),/Jumlah/);
assert.deepEqual(envelope,before,'hydration/editing never mutates readback');
const single={...envelope,scope:{billId:'A'},bills:[envelope.bills[0]]};
assert(validTemplateEnvelope(single,'journey-a','A'));
const singleDraft=hydrateTemplate(single);
const command=templateCommand(single,{...singleDraft,journey:{...singleDraft.journey,vesselName:'forged'}});
assert.equal(command.billId,'A');assert(!command.journey);assert(!command.deadlines);assert.equal(command.bills.length,1);
const failures=[];
let checks=0;
const test=(name,run)=>{checks++;try{run();console.log(`PASS ${name}`);}catch(error){failures.push(name);console.error(`FAIL ${name}: ${error.message}`);}};
const revision='22222222-2222-4222-8222-222222222222';
const hash='a'.repeat(64);
const clean=value=>({sender:value.sender,groups:value.groups.map(({recipient,containerNumber,seal,containerType,items})=>({recipient,containerNumber,seal,containerType,items:items.map(item=>({...item,quantity:item.quantity===''?null:Number(item.quantity)}))}))});
const savedBill=(mode='MANUAL',workingSet)=>{
  const value=bill('A');
  value.registerData.packingEditor={revision,source:{mode},...clean(hydrateTemplate({...single,bills:[value]}).bills[0].operations)};
  if(workingSet)value.registerData.templatePackingWorkingSet=workingSet;
  if(mode!=='MANUAL'){
    const source={mode,fileId:'source-a',name:mode==='PDF'?'source.pdf':'source.xlsx',hash};
    value.registerData.packingEditor.source=source;
    const filename=`owned-${source.name}`;
    value.files=[{id:source.fileId,billId:value.id,source:'ATTACHMENT',category:mode==='PDF'?'FINAL':'PACKING_LIST',originalName:source.name,filename,mimeType:mode==='PDF'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}];
    value.history=[{action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:structuredClone(value.registerData.packingEditor),packingEditorFilename:filename}}];
  }
  return value;
};
const one=value=>({...single,bills:[value]});
const savePacking=value=>{
  const base=one(value),draft=hydrateTemplate(base);
  draft.bills[0]=changeTemplatePacking(draft.bills[0],{...draft.bills[0].packing,sender:'Changed sender'});
  const command=templateCommand(base,draft),fresh=structuredClone(base);
  fresh.journey.version++;fresh.bills[0].version++;
  fresh.bills[0].registerData.templatePackingWorkingSet=command.bills[0].packing.workingSet;
  fresh.bills[0].registerData.packingEditor={...structuredClone(command.bills[0].packing.draft),revision:'33333333-3333-4333-8333-333333333333',source:structuredClone(value.registerData.packingEditor.source)};
  return {base,draft,command,fresh};
};
for(const mode of ['MANUAL','PDF'])test(`BILL provenance survives ${mode} save/reopen`,()=>{
  const value=savedBill(mode,'BILL'),base=one(value),draft=hydrateTemplate(base);
  assert.equal(draft.bills[0].independent,false);
  draft.bills[0]=changeTemplateOperations(draft.bills[0],{...draft.bills[0].operations,sender:'Correction'});
  assert.equal(templateCommand(base,draft).bills[0].packing.workingSet,'BILL');
});
test('Excel remains independent even with BILL marker; unknown legacy stays independent',()=>{
  assert.equal(hydrateTemplate(one(savedBill('EXCEL','BILL'))).bills[0].independent,true);
  assert.equal(hydrateTemplate(one(savedBill())).bills[0].independent,true);
  assert.equal(request.bills[0].packing.workingSet,'BILL');
  assert.equal(independent.bills[0].packing.workingSet,'INDEPENDENT');
});
test('operational legacy aliases reuse initial editor and exact binding',()=>{
  const value=bill('A');value.containers=[{number:'ALIAS',sourceType:'40 HC',consigneeName:'Legacy receiver',goods:[{description:'Goods',quantity:7,unit:'BOX'}]},{number:'SCALAR',description:'Scalar',packages:8,packageUnit:'BAG'}];
  const base=one(value),draft=hydrateTemplate(base),groups=draft.bills[0].operations.groups;
  assert.equal(groups[0].containerType,'40 HC');assert.equal(groups[0].recipient,'Legacy receiver');assert.equal(groups[0].items[0].description,'Goods');
  assert.equal(groups[1].items[0].quantity,'8');assert.equal(groups[1].items[0].unit,'BAG');
  draft.bills[0]=changeTemplateOperations(draft.bills[0],{...draft.bills[0].operations,groups:[{...groups[1],containerNumber:'RENAMED'},groups[0]]});
  assert.equal(templateCommand(base,draft).bills[0].bill.containers[0].number,'RENAMED');
});
test('BILL saved cargo and unmatched detached cargo survive reopening',()=>{
  const value=savedBill('MANUAL','BILL');value.registerData.packingEditor.groups[0].items=[{description:'Saved cargo',quantity:15,unit:'BOX'}];
  assert.equal(hydrateTemplate(one(value)).bills[0].operations.groups[0].items[0].description,'Saved cargo');
  delete value.registerData.packingEditor;delete value.registerData.templatePackingWorkingSet;
  value.registerData.detachedBlPackingDraft={sender:'Detached',groups:[{recipient:'Other',containerNumber:'UNBOUND',seal:null,containerType:null,items:[{description:'Retained',quantity:2,unit:'BOX'}]}]};
  const base=one(value),draft=hydrateTemplate(base);assert.equal(draft.bills[0].operations.groups[1].items[0].description,'Retained');
  draft.bills[0]=changeTemplateOperations(draft.bills[0],draft.bills[0].operations);
  assert.equal(templateCommand(base,draft).bills[0].bill,undefined,'unchanged operations omit the register patch; unbound cargo never becomes a container');
});
for(const invalid of [null,{},[],{revision:'bad',source:{mode:'MANUAL'},sender:null,groups:[]}])test(`invalid owned metadata blocks packing but not header ${JSON.stringify(invalid)}`,()=>{
  const value=bill('A');value.registerData.packingEditor=invalid;
  const base=one(value),draft=hydrateTemplate(base),row=draft.bills[0];assert.equal(row.packingInvalid,true);
  row.fields.billNumber='Header only';assert.equal(templateCommand(base,draft).bills[0].bill.billNumber,'Header only');
  draft.bills[0]=changeTemplatePacking(row,row.packing);assert.throws(()=>templateCommand(base,draft),/Packing|packing|sumber/i);
});
test('packing verification accepts complete manual/PDF/Excel receipts',()=>{for(const mode of ['MANUAL','PDF','EXCEL']){const job=savePacking(savedBill(mode));assert(matchesTemplateWrite(job.fresh,job.base,job.command,job.draft),mode);}});
for(const revision of [undefined,null,'wrong',42])test(`packing receipt rejects revision ${revision}`,()=>{
  const job=savePacking(savedBill());job.fresh.bills[0].registerData.packingEditor.revision=revision;
  assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command,job.draft),false);
});
for(const mutate of [value=>value.files=[],value=>value.history=[],value=>value.files[0].billId='foreign',value=>value.history[0].snapshot.packingEditor.source.hash='b'.repeat(64),value=>value.registerData.packingEditor.source.name='other.pdf'])test(`packing source proof rejects ${mutate}`,()=>{
  const job=savePacking(savedBill('PDF'));mutate(job.fresh.bills[0]);assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command,job.draft),false);
});
const additionFixture=()=>{
  const base={...envelope,bills:[]},fresh=structuredClone(base);fresh.journey.version++;
  const packing={sender:'Sender',groups:[{recipient:'Receiver',containerNumber:'NEW',seal:'SEAL',containerType:'20 DC',items:[{description:'Exact cargo',quantity:4,unit:'BOX'}]}]};
  const entry={clientKey:revision,bill:{billNumber:'NEW BL',shipperName:'Sender',consigneeName:'Receiver',register:{cargoDescription:'Complete cargo'},containers:[{number:'NEW',seal:'SEAL',size:'20',containerType:'20 DC',goodsDescription:'Exact cargo'}]},packingList:packing};
  const value={...bill('44444444-4444-4444-8444-444444444444'),jobId:'77777777-7777-4777-8777-777777777777',shipmentId:'55555555-5555-4555-8555-555555555555',documentId:'66666666-6666-4666-8666-666666666666',billNumber:'NEW BL',containers:structuredClone(entry.bill.containers),registerData:{templateEntryKey:revision,templatePackingWorkingSet:'BILL',register:structuredClone(entry.bill.register),packingEditor:{...structuredClone(packing),revision,source:{mode:'MANUAL'}}}};
  fresh.bills=[value];return {base,fresh,command:{bills:[],newBills:[entry]}};
};
test('addition verifies complete content',()=>{const job=additionFixture();assert(matchesTemplateWrite(job.fresh,job.base,job.command));});
test('existing packing receipt rejects missing cargo and mismatched provenance',()=>{
  for(const mutate of [value=>value.registerData.packingEditor.groups[0].items=[],value=>delete value.registerData.templatePackingWorkingSet,value=>value.registerData.templatePackingWorkingSet='BILL']){
    const job=savePacking(savedBill());mutate(job.fresh.bills[0]);assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command,job.draft),false,String(mutate));
  }
});
test('explicit reset from owned PDF verifies as MANUAL',()=>{
  const base=one(savedBill('PDF','INDEPENDENT')),draft=hydrateTemplate(base);draft.bills[0]=model.resetTemplatePacking(draft.bills[0]);
  const command=templateCommand(base,draft),fresh=structuredClone(base);fresh.bills[0].version++;
  assert.equal(command.bills[0].packing.workingSet,'INDEPENDENT','reset preserves the saved independent role');
  fresh.bills[0].registerData.templatePackingWorkingSet='INDEPENDENT';fresh.bills[0].registerData.packingEditor={...structuredClone(command.bills[0].packing.draft),revision:'33333333-3333-4333-8333-333333333333',source:{mode:'MANUAL'}};
  assert(matchesTemplateWrite(fresh,base,command,draft));
});
test('new PDF/Excel packing requires exact local source hash and owned history',()=>{
  for(const mode of ['PDF','EXCEL']){
    const job=additionFixture(),value=job.fresh.bills[0],proof=savedBill(mode),source=proof.registerData.packingEditor.source;
    value.registerData.packingEditor.source=mode==='EXCEL'?source:{mode:'MANUAL'};
    value.registerData.templatePackingWorkingSet=mode==='EXCEL'?'INDEPENDENT':'BILL';
    value.files=proof.files.map(file=>({...file,billId:value.id}));value.history=proof.history;
    if(mode==='PDF')value.registerData.blSourceData={sessionId:revision,fileId:source.fileId,hash};
    const local={key:revision,fields:job.command.newBills[0].bill};
    if(mode==='EXCEL'){job.command.newBills[0].packingSourceSessionId=revision;local.packingSource={sessionId:revision,name:source.name,sourceHash:hash};}
    else {job.command.newBills[0].blSourceSessionId=revision;local.blSource={id:revision,originalName:source.name,sourceHash:hash};}
    assert(matchesTemplateWrite(job.fresh,job.base,job.command,{bills:[local]}));
    assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
    const foreign=structuredClone(local);if(mode==='PDF')foreign.blSource.id='foreign';else foreign.packingSource.sessionId='foreign';
    assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command,{bills:[foreign]}),false);
    value.files=[];assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command,{bills:[local]}),false);
  }
});
for(const mutate of [value=>value.containers=[],value=>value.containers[0].seal='wrong',value=>value.registerData.packingEditor.groups[0].items=[],value=>value.registerData.packingEditor.revision='bad',value=>value.registerData.register.cargoDescription='missing',value=>value.registerData.packingEditor.source={mode:'EXCEL'}])test(`addition rejects incomplete receipt ${mutate}`,()=>{
  const job=additionFixture();mutate(job.fresh.bills[0]);assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
});
const pairFixture=()=>{
  const job=additionFixture(),entry=structuredClone(job.command.newBills[0]),value=structuredClone(job.fresh.bills[0]);
  entry.clientKey='88888888-8888-4888-8888-888888888888';value.registerData.templateEntryKey=entry.clientKey;
  value.id='99999999-9999-4999-8999-999999999999';value.jobId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  value.shipmentId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';value.documentId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  job.command.newBills.push(entry);job.fresh.bills.unshift(value);return job;
};
test('client keys correlate numbered, identical and blank headers after reorder',()=>{
  for(const number of ['NEW BL',null]){
    const job=pairFixture();job.command.newBills.forEach(row=>row.bill.billNumber=number);job.fresh.bills.forEach(row=>row.billNumber=number);
    assert(matchesTemplateWrite(job.fresh,job.base,job.command));
    job.fresh.bills[0].registerData.packingEditor.groups[0].items=[];
    assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
  }
});
test('command carries exact local client keys, including blank drafts',()=>{
  const base={...envelope,bills:[]},draft=hydrateTemplate(base);
  draft.bills=[{key:revision,fields:{billNumber:'',shipperName:'',consigneeName:'',cargoDescription:''},packing:null}];
  assert.equal(templateCommand(base,draft).newBills[0].clientKey,revision);
  draft.bills.push({...draft.bills[0]});assert.throws(()=>templateCommand(base,draft),/identitas|key|kunci/i);
});
for(const mutate of [
  job=>delete job.fresh.bills[0].registerData.templateEntryKey,
  job=>job.fresh.bills[0].registerData.templateEntryKey=job.fresh.bills[1].registerData.templateEntryKey,
  job=>job.command.newBills[0].clientKey=job.command.newBills[1].clientKey,
  job=>job.fresh.bills[0].id='invalid',
  job=>job.fresh.bills[0].jobId=job.fresh.bills[1].jobId,
  job=>job.fresh.bills[0].shipmentId=job.fresh.bills[1].shipmentId,
  job=>job.fresh.bills[0].documentId=job.fresh.bills[1].documentId,
])test(`correlation rejects non-bijective graph ${mutate}`,()=>{
  const job=pairFixture();mutate(job);assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
});
test('addition verification preserves all base identities',()=>{
  const job=additionFixture(),old=bill('EXISTING');job.base.bills=[old];job.command.bills=[{id:old.id,version:old.version}];job.fresh.bills.push(structuredClone(old));
  assert(matchesTemplateWrite(job.fresh,job.base,job.command));
  job.fresh.bills.pop();assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
  job.fresh.bills.push({...old,shipmentId:'changed'});job.base.bills[0].shipmentId='original';
  assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
});
test('correlation rejects missing, invalid, normalized or reused command keys',()=>{
  for(const mutate of [
    job=>delete job.command.newBills[0].clientKey,
    job=>job.command.newBills[0].clientKey='not-a-uuid',
    job=>job.command.newBills[0].clientKey=` ${revision} `,
    job=>job.fresh.bills[0].id=job.fresh.bills[1].id,
  ]){const job=pairFixture();mutate(job);assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);}
  const job=additionFixture(),old=bill('EXISTING');old.registerData.templateEntryKey=revision;
  job.base.bills=[old];job.command.bills=[{id:old.id,version:old.version}];job.fresh.bills.push(structuredClone(old));
  assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false);
});
test('blank draft command verifies through durable GET-style metadata',()=>{
  const base={...envelope,bills:[]},draft=hydrateTemplate(base);
  draft.bills=[{key:revision,fields:{billNumber:'',shipperName:'',consigneeName:'',cargoDescription:''},packing:null}];
  const command=templateCommand(base,draft),fresh=structuredClone(base),entry=command.newBills[0];
  fresh.bills=[{id:'44444444-4444-4444-8444-444444444444',jobId:'77777777-7777-4777-8777-777777777777',journeyId:journey.id,version:1,
    ...entry.bill,containers:[],registerData:{register:entry.bill.register,templateEntryKey:revision}}];
  assert(matchesTemplateWrite(fresh,base,command,draft));
  assert(matchesTemplateWrite(structuredClone(fresh),base,command));
  delete fresh.bills[0].registerData.templateEntryKey;assert.equal(matchesTemplateWrite(fresh,base,command,draft),false);
});
test('new identities cannot reuse existing job/shipment/document roots',()=>{
  for(const field of ['jobId','shipmentId','documentId']){
    const job=additionFixture(),old=bill('EXISTING');old[field]=job.fresh.bills[0][field];
    job.base.bills=[old];job.command.bills=[{id:old.id,version:old.version}];job.fresh.bills.push(structuredClone(old));
    assert.equal(matchesTemplateWrite(job.fresh,job.base,job.command),false,field);
  }
});
test('explicit reset and validated upload recover invalid metadata without promoting PDF identities',()=>{
  const value=bill('A');value.registerData.packingEditor=null;
  const base=one(value),draft=hydrateTemplate(base),row=draft.bills[0];
  const reset=model.resetTemplatePacking(row);
  assert.equal(templateCommand(base,{...draft,bills:[reset]}).bills[0].packing.replaceInvalid,true,'explicit recovery command carries replacement consent');
  assert.equal(templateCommand(base,{...draft,bills:[reset]}).bills[0].packing.source.mode,'MANUAL');
  const result={id:value.id,version:value.version,source:{mode:'PDF',sessionId:revision,name:'upload.pdf'},draft:clean(row.operations),issues:[]};
  result.draft.groups[0].containerNumber='FOREIGN-PDF';
  const replaced=model.applyTemplatePackingSource(row,result,{mode:'PDF',file:{name:'upload.pdf'},sourceHash:hash});
  assert.equal(replaced.independent,true);assert.deepEqual(replaced.operations,row.operations);
  assert.equal(templateCommand(base,{...draft,bills:[replaced]}).bills[0].packing.workingSet,'INDEPENDENT');
  assert.equal(templateCommand(base,{...draft,bills:[replaced]}).bills[0].packing.replaceInvalid,true,'validated upload explicitly consents to replacing invalid owned metadata');
  assert.throws(()=>model.applyTemplatePackingSource(row,{...result,id:'foreign'},{mode:'PDF',file:{name:'upload.pdf'},sourceHash:hash}));
});
for(const mode of ['PDF','EXCEL'])test(`BILL to independent ${mode} retains untouched operational cargo through save/reopen`,()=>{
  for(const uploadedNumber of ['FOREIGN-UPLOAD','CONT-A']){
    const value=savedBill('MANUAL','BILL');
    value.containers[0].goodsDescription='OLDER CONTAINER TEXT';
    value.registerData.packingEditor.sender='CURRENT BILL SENDER';
    value.registerData.packingEditor.groups[0].items=[{description:'CURRENT SAVED BILL CARGO',quantity:19,unit:'BOX'}];
    const base=one(value),draft=hydrateTemplate(base),original=draft.bills[0];
    const name=mode==='PDF'?'replacement.pdf':'replacement.xlsx';
    const uploaded={sender:'UPLOADED PL SENDER',groups:[{recipient:'PL recipient',containerNumber:uploadedNumber,seal:'PL SEAL',containerType:'40 HC',items:[{description:'UPLOADED PL CARGO',quantity:8,unit:'BAG'}]}]};
    const result={id:value.id,version:value.version,source:{mode,sessionId:revision,name},draft:uploaded,issues:[]};
    const replaced=model.applyTemplatePackingSource(original,result,{mode,file:{name},sourceHash:hash});
    draft.bills[0]=replaced;
    assert.equal(replaced.operationsTouched,false,'source transition is not an operational identity edit');
    assert.deepEqual(replaced.operations,original.operations);
    const command=templateCommand(base,draft),entry=command.bills[0];
    assert.deepEqual(entry.blPackingDraft,clean(original.operations),'detach current BILL cargo even without operational edits');
    assert.equal(entry.bill,undefined,'neither foreign nor matching uploaded identities change containers');
    assert.equal(entry.packing.workingSet,'INDEPENDENT');
    assert.equal(entry.packing.replaceInvalid,undefined,'valid metadata replacement does not claim invalid recovery consent');
    const fresh=structuredClone(base),proof=savedBill(mode),source=proof.registerData.packingEditor.source;
    source.name=name;source.fileId='replacement-source';
    fresh.bills[0].version++;
    fresh.bills[0].registerData={...fresh.bills[0].registerData,detachedBlPackingDraft:structuredClone(entry.blPackingDraft),templatePackingWorkingSet:'INDEPENDENT',
      packingEditor:{...structuredClone(entry.packing.draft),revision:'33333333-3333-4333-8333-333333333333',source}};
    fresh.bills[0].files=proof.files.map(file=>({...file,id:source.fileId,originalName:name}));
    fresh.bills[0].history=[{action:'PACKING_EDITOR_SAVED',snapshot:{packingEditor:structuredClone(fresh.bills[0].registerData.packingEditor),packingEditorFilename:fresh.bills[0].files[0].filename}}];
    assert(matchesTemplateWrite(fresh,base,command,draft));
    const reopened=hydrateTemplate(fresh).bills[0];
    assert.equal(reopened.operations.sender,'CURRENT BILL SENDER');
    assert.equal(reopened.operations.groups[0].items[0].description,'CURRENT SAVED BILL CARGO');
    assert.equal(reopened.operations.groups[0].containerNumber,'CONT-A');
    assert.deepEqual(fresh.bills[0].containers,value.containers);
    assert.equal(reopened.packing.groups[0].containerNumber,uploadedNumber);
    assert.equal(reopened.packing.groups[0].items[0].description,'UPLOADED PL CARGO');
    assert.equal(templateCommand(fresh,hydrateTemplate(fresh)).bills[0].blPackingDraft,undefined,'unchanged independent reopen does not detach again');
  }
});
test('existing B/L receipt accepts server trim/uppercase normalization only for container number',()=>{
  const base=one(bill('A')),fresh=structuredClone(base);
  const command={billId:'A',bills:[{id:'A',version:4,bill:{containers:[{number:'  cont-a  ',seal:'Mixed Seal',size:'20'}]}}]};
  fresh.bills[0].version++;fresh.bills[0].containers=[{number:'CONT-A',seal:'Mixed Seal',size:'20'}];
  assert(matchesTemplateWrite(fresh,base,command),'server text(...).toUpperCase() is an exact operational save');
  for(const containers of [[{number:'CONT-A',seal:'MIXED SEAL',size:'20'}],[{number:'CONT A',seal:'Mixed Seal',size:'20'}],
    [{number:'CONT-A',seal:'Mixed Seal',size:'20'},{number:'cont-a',seal:'Mixed Seal',size:'20'}]]){
    const wrong=structuredClone(fresh);wrong.bills[0].containers=containers;
    assert.equal(matchesTemplateWrite(wrong,base,command),false,'other field case, internal whitespace and duplicate identities remain mismatches');
  }
});
test('new B/L uppercase operational receipt preserves exact clientKey and packing source/draft equality',()=>{
  const job=additionFixture(),entry=job.command.newBills[0],value=job.fresh.bills[0];
  entry.clientKey='abcdefab-cdef-4abc-8abc-abcdefabcdef';value.registerData.templateEntryKey=entry.clientKey;
  entry.bill.containers[0].number='  new-cont  ';value.containers[0].number='NEW-CONT';
  entry.packingList.groups[0].containerNumber='new-cont';value.registerData.packingEditor.groups[0].containerNumber='new-cont';
  assert(matchesTemplateWrite(job.fresh,job.base,job.command),'new operational container number follows server normalization');
  for(const mutate of [fresh=>fresh.registerData.templateEntryKey=entry.clientKey.toUpperCase(),
    fresh=>fresh.registerData.packingEditor.groups[0].containerNumber='NEW-CONT',
    fresh=>fresh.registerData.packingEditor.source.mode='manual',fresh=>fresh.containers[0].seal='seal']){
    const wrong=structuredClone(job.fresh);mutate(wrong.bills[0]);
    assert.equal(matchesTemplateWrite(wrong,job.base,job.command),false,'normalization must not leak into UUID correlation, PL draft, source or seal');
  }
});
if(failures.length){console.error(`${failures.length}/${checks} regression groups failed`);process.exitCode=1;}else console.log(`PASS ${checks} saved shipment model regression groups plus baseline assertions`);
