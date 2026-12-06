const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path');
const service=require('../src/services/voyagePacking'),auto=require('../src/services/partnerPackingAuto'),files=require('../src/services/jobFiles');
function fixture(){
 const journey={id:'journey',version:1,vesselName:'KM CONTEXT',voyageNumber:'10',period:'2026-11',arrivalDate:'2026-11-20',data:{keep:true}},writes=[],logs=[];
 const bills=[1,2].map(n=>({id:'b'+n,journeyId:journey.id,jobId:'job'+n,version:1,contentVersion:1,billNumber:'BL'+n,vesselName:journey.vesselName,voyageNumber:journey.voyageNumber,shipperName:'BL sender',consigneeName:'BL recipient',containers:[],files:[],allocations:[],shipment:{mode:'SEA',status:'PENDING'},registerData:{containers:[]}}));journey.bills=bills;
 const tx={seaBill:{findFirst:async({where})=>bills.find(b=>b.id===where.id),findUnique:async({where})=>bills.find(b=>b.id===where.id),update:async({where,data})=>{writes.push('bill');const b=bills.find(b=>b.id===where.id);Object.assign(b,{...data,version:b.version+1});return b;}},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},shippingJourney:{findUnique:async()=>journey,update:async({data})=>{writes.push('journey');Object.assign(journey,{...data,version:journey.version+1});return journey;}},seaBillFile:{create:async({data})=>{writes.push('file');const file={...data,id:'f'+writes.length};bills.find(b=>b.id===data.billId).files.push(file);return file;}},activityLog:{create:async({data})=>{writes.push('audit');logs.push(structuredClone(data));return data;},findMany:async()=>logs}};
 return {journey,bills,tx,writes,body:{selection:bills.map(b=>({id:b.id,version:1})),config:{number:'SOURCE-OUTPUT'}}};
}
async function source(t,f,bill,{bytes=bill.id,status='READY',issues=[],groups}={}){
 if(!f.root){f.root=await fs.mkdtemp(path.join(process.env.TMPDIR,'source-output-'));t.mock.method(files,'filePath',name=>path.join(f.root,name));t.after(()=>fs.rm(f.root,{recursive:true,force:true}));}
 const filename=bill.id+'.xlsx',sourceFileId='pl-'+bill.id;await fs.writeFile(path.join(f.root,filename),bytes);bill.files.push({id:sourceFileId,filename,originalName:filename,category:'PACKING_LIST'});
 bill.registerData.partnerPackingDocument={sourceFileId,sourceHash:createHash('sha256').update(bytes).digest('hex'),status,issues,warnings:[],sourceHeader:{partnerName:'PL sender',vesselName:'KM FOREIGN',voyageNumber:'99',billNumber:'FOREIGN'},headings:[],parser:'FIXTURE',containers:groups?[...new Set(groups.map(g=>g.containerNumber))].map(number=>({number})):[{number:'FOREIGN123',seal:'PL-SEAL',size:'40'}],groups:groups||[{id:'g1',containerNumber:'FOREIGN123',sealNumber:'PL-SEAL',size:'40',recipientName:'PL recipient',recipientAddress:'Source address',instructions:'Keep dry',items:[{id:'i1',description:'PL goods',packages:12,packageUnit:'SAK'}]}]};bill.registerData.partnerPackingDocument.detailsHash=auto.basis(bill);
}
test('source-only output retains foreign PL identities and rows without any B/L containers',async t=>{
 const f=fixture();for(const bill of f.bills)await source(t,f,bill);
 const before=structuredClone(f.bills),{data}=await service.read(f.tx,f.body);
 assert.equal(data.title,'PACKING LIST KANTOR C');assert.equal(data.vesselName,'KM CONTEXT');assert.equal(data.containerCount,2);assert.equal(data.groups[0].sender,'PL sender');assert.equal(data.groups[0].recipient,'PL recipient');
 assert.deepEqual(data.records.map(r=>[r.rows[0].number,r.rows[0].seal,r.rows[0].size,r.rows[0].quantity,r.rows[0].description]),[['FOREIGN123','PL-SEAL','40',12,'PL goods'],['FOREIGN123','PL-SEAL','40',12,'PL goods']]);assert.equal(data.records[0].rows[0].sources[0].sourceHash,before[0].registerData.partnerPackingDocument.sourceHash);assert(!data.warnings.some(w=>/konflik.*B\/L/i.test(w)));assert.deepEqual(f.bills,before);
 const book=await service.workbook(data);assert.equal(book.getWorksheet('Sumber B-L').rowCount,3);
});
test('combined output deduplicates exact source bytes across bills, not repeated containers or recipient groups',async t=>{
 const f=fixture(),groups=[{id:'a',containerNumber:'FOREIGN123',recipientName:'Shop A',items:[{description:'Rice',packages:5,packageUnit:'SAK'}]},{id:'b',containerNumber:'FOREIGN123',recipientName:'Shop B',items:[{description:'Sugar',packages:7,packageUnit:'SAK'}]}];
 for(const b of f.bills)await source(t,f,b,{bytes:'same original',groups});
 const {data}=await service.read(f.tx,f.body);assert.equal(data.containerCount,1);assert.equal(data.groups.length,2);assert.deepEqual(data.groups.map(g=>[g.recipient,g.rows[0].quantity]),[['Shop A',5],['Shop B',7]]);assert.deepEqual(data.groups[0].billIds,['b1','b2']);assert.deepEqual(data.groups[0].rows[0].sourceBillIds,['b1','b2']);assert.equal(data.records.length,2);assert.equal(data.records[1].rows.length,2);
});
test('BILL scope allows one source from a multi-bill voyage without replacing its combined pointer',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const original={filename:'combined-history.xlsx',billIds:['b1','b2']};f.journey.data.voyagePacking=structuredClone(original);
 const body={...f.body,outputScope:'BILL',selection:[f.body.selection[0]]},{data}=await service.read(f.tx,body);assert.equal(data.documentScope,'BILL');assert.equal(data.sourceFirst,true);
 await service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'individual.xlsx'},data);assert.deepEqual(f.journey.data.voyagePacking,original);assert.equal(f.bills[1].files.length,0);assert.equal(f.bills[0].registerData.billPacking.filename,'individual.xlsx');
});
test('partial and unreadable sources retain preview rows but cannot publish',async t=>{
 for(const status of ['PARTIAL','UNREADABLE']){const f=fixture();await source(t,f,f.bills[0],{status,issues:['Unrecognized source content']});await source(t,f,f.bills[1]);const {data}=await service.read(f.tx,f.body);assert.equal(data.draft,true);assert.equal(data.records[0].rows[0].quantity,12);assert(data.blockingIssues.some(i=>i.includes('BL1')));await assert.rejects(service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'blocked.xlsx'},data),e=>e.status===409);assert.deepEqual(f.writes,[]);}
});
test('attachment-free B/L joins independent partner output with its own cargo and survives save and reload',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const bill=f.bills[1];bill.containers=[{number:'BL-ONLY',seal:'BL-SEAL'}];bill.registerData.containers=[{number:'BL-ONLY',seal:'BL-SEAL',goodsDescription:'B/L cargo'}];bill.packages=0;bill.registerData.register={packageUnit:'BOX'};
 const before=structuredClone(f.bills),{data}=await service.read(f.tx,f.body);assert.equal(data.draft,false);assert.deepEqual(data.blockingIssues,[]);assert.equal(data.containerCount,2);assert.equal(data.records.length,2);
 const row=data.records[1].rows[0];assert.equal(row.number,'BL-ONLY');assert.equal(row.description,'B/L cargo');assert.equal(row.quantity,0);assert.equal(row.unit,'BOX');assert.equal(row.sourceType,'BL_MANUAL');assert.equal(data.records[0].rows[0].number,'FOREIGN123');assert.deepEqual(f.bills,before);
 assert.equal((await service.read(f.tx,{...f.body,config:service.configOf(data)})).data.fingerprint,data.fingerprint);
 const book=await service.workbook(data);assert.equal(book.getWorksheet('Sumber B-L').rowCount,3);
 const snapshot=await service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'mixed.xlsx'},data);assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 for(const bill of f.bills){const file=bill.files.find(f=>f.filename==='mixed.xlsx');assert.deepEqual(await service.savedSnapshot(f.tx,bill.id,file.id),snapshot);}
 await assert.rejects(service.read(f.tx,{...f.body,selection:[{id:f.bills[0].id,version:f.bills[0].version}]}),e=>e.status===409);
});
test('source-first uses journey authority and rejects stale source details or bytes before any save writes',async t=>{
 const f=fixture();for(const b of f.bills){await source(t,f,b);b.vesselName='KM WRONG';b.voyageNumber='99';b.registerData.containers=[{number:'same'},{number:'same'}];b.registerData.cargoGroups={malformed:'must not normalize'};}
 const {data}=await service.read(f.tx,{...f.body,config:{number:'SOURCE-OUTPUT',vesselName:'FORGED',voyageNumber:'FORGED'}});assert.equal(data.vesselName,f.journey.vesselName);assert.equal(data.voyageNumber,f.journey.voyageNumber);
 await fs.writeFile(path.join(f.root,'b1.xlsx'),'changed source');await assert.rejects(service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'blocked.xlsx'},data),e=>e.status===409&&/sumber PL mitra berubah/i.test(e.message));assert.deepEqual(f.writes,[]);
});
test('old matching metadata without a document requires explicit reread, never converts retained packing',async()=>{
 const f=fixture();f.bills[0].registerData.partnerPackingAuto={status:'MATCHED'};await assert.rejects(service.read(f.tx,f.body),e=>e.status===409&&/baca ulang/i.test(e.message));assert.deepEqual(f.writes,[]);
});
test('source item quantities remain visible individually and combined save preserves exact historical provenance',async t=>{
 const f=fixture(),groups=[{id:'g',containerNumber:'C1',recipientName:'Shop',items:[{id:'i1',description:'Rice',packages:2,packageUnit:'SAK'},{id:'i2',description:'Sugar',packages:9,packageUnit:'KOLI'}]}];for(const b of f.bills)await source(t,f,b,{bytes:'shared',groups});
 const {data}=await service.read(f.tx,f.body),row=data.groups[0].rows[0];assert.match(row.description,/Rice.*2 SAK/);assert.match(row.description,/Sugar.*9 KOLI/);assert.equal(row.quantity,null);assert.deepEqual(row.sources.map(s=>s.billId),['b1','b2']);
 f.bills.forEach(b=>{b.registerData.cargoGroups={malformed:true};b.registerData.containers=[{number:'duplicate'},{number:'duplicate'}];});
 const snapshot=await service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'combined.xlsx'},data);assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');const file=f.bills[0].files.find(f=>f.filename==='combined.xlsx');assert.deepEqual(await service.savedSnapshot(f.tx,'b1',file.id),snapshot);
 f.bills[0].registerData.partnerPackingDocument.groups[0].items[0].packages=100;assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');assert.deepEqual(await service.savedSnapshot(f.tx,'b1',file.id),snapshot);
});
test('BILL source output rejects removed journey membership at preview and save before writes',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const body={...f.body,outputScope:'BILL',selection:[f.body.selection[0]]},{data}=await service.read(f.tx,body);f.journey.bills=[f.bills[1]];
 await assert.rejects(service.read(f.tx,body),e=>e.status===409);await assert.rejects(service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'blocked.xlsx'},data),e=>e.status===409);assert.deepEqual(f.writes,[]);
});
test('source echoes roundtrip but forged cargo and party edits cannot appear to save',async t=>{
 const f=fixture();for(const b of f.bills)await source(t,f,b);const {data}=await service.read(f.tx,f.body),config=service.configOf(data);assert.equal((await service.read(f.tx,{...f.body,config})).data.fingerprint,data.fingerprint);
 for(const [field,value] of [['description','FORGED'],['quantity',999],['unit','FORGED'],['sourceType','BL_MANUAL']]){const forged=structuredClone(config);forged.rows[0][field]=value;await assert.rejects(service.read(f.tx,{...f.body,config:forged}),e=>e.status===409);}
 for(const field of ['sender','recipient']){const forged=structuredClone(config);forged.records[0][field]='FORGED';await assert.rejects(service.read(f.tx,{...f.body,config:forged}),e=>e.status===409);}assert.deepEqual(f.writes,[]);
});
test('partial preview keeps parsed empty-container identities and exposes issues in workbook',async t=>{
 const f=fixture();await source(t,f,f.bills[0],{status:'PARTIAL',issues:['Missing cargo for second container']});await source(t,f,f.bills[1]);const d=f.bills[0].registerData.partnerPackingDocument;d.containers.push({number:'EMPTY123',seal:'EMPTY-SEAL',size:'20'});d.detailsHash=auto.basis(f.bills[0]);
 const {data}=await service.read(f.tx,f.body);assert.equal(data.draft,true);assert(data.records[0].rows.some(r=>r.number==='EMPTY123'&&r.quantity===null));assert(data.warnings.some(w=>w.includes('Missing cargo')));const book=await service.workbook(data);assert(JSON.stringify(book.getWorksheet('Packing List Kapal').getSheetValues()).includes('Missing cargo'));
});
test('attached but unread partner source requires explicit reread in mixed voyage and BILL scopes',async t=>{
 for(const outputScope of ['VOYAGE','BILL']){const f=fixture();if(outputScope==='VOYAGE')await source(t,f,f.bills[0]);const bill=f.bills[1];bill.containers=[{number:'BL-ONLY'}];bill.registerData.containers=[{number:'BL-ONLY',goodsDescription:'Not partner cargo'}];bill.files.push({id:'unread',filename:'unread.xlsx',category:'PACKING_LIST'});bill.registerData.operational={packing:{status:'CONFIRMED',sourceFileIds:['unread'],groups:[{id:'legacy',containerNumber:'BL-ONLY',sourceFileId:'unread',recipientName:'Old mapping',items:[{id:'item',description:'Stale mapped cargo',packages:77,packageUnit:'BOX'}]}]}};
 const body={...f.body,outputScope,selection:outputScope==='BILL'?[f.body.selection[1]]:f.body.selection},{data}=await service.read(f.tx,body);assert.equal(data.draft,true);assert.equal(data.records.find(r=>r.billId===bill.id).rows.length,0);assert.match(data.blockingIssues.join(' '),/BL2.*baca ulang/i);await assert.rejects(service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'blocked.xlsx'},data),e=>e.status===409);assert.deepEqual(f.writes,[]);}
});
test('mixed and BILL attachment-free output marks missing cargo facts actionable without inventing values',async t=>{
 for(const outputScope of ['VOYAGE','BILL']){const f=fixture();if(outputScope==='VOYAGE')await source(t,f,f.bills[0]);const b=f.bills[1];b.containers=[{number:'UNKNOWN'}];b.registerData.containers=[{number:'UNKNOWN'}];b.consigneeName=null;
 const body={...f.body,outputScope,selection:outputScope==='BILL'?[f.body.selection[1]]:f.body.selection},{data}=await service.read(f.tx,body),row=data.records.find(r=>r.billId===b.id).rows[0];assert.equal(data.draft,true);assert.equal(row.quantity,null);assert.equal(row.unit,null);assert.equal(row.description,null);assert.equal(row.recipients[0].name,null);for(const field of ['jumlah','satuan','uraian','penerima'])assert.match(data.blockingIssues.join(' '),new RegExp('BL2.*'+field,'i'));await assert.rejects(service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'blocked.xlsx'},data),e=>e.status===409);assert.deepEqual(f.writes,[]);}
});
test('malformed or null partner metadata never becomes an attachment-free fallback',async()=>{
 for(const key of ['partnerPackingDocument','partnerPackingAuto'])for(const value of [null,false,{},'bad']){const f=fixture(),b=f.bills[0];b.containers=[{number:'C1'}];b.registerData.containers=[{number:'C1',goodsDescription:'B/L cargo'}];b.registerData[key]=value;await assert.rejects(service.read(f.tx,{...f.body,outputScope:'BILL',selection:[f.body.selection[0]]}),e=>e.status===409&&/baca ulang/i.test(e.message));assert.deepEqual(f.writes,[]);}
});
test('attachment-free confirmed manual groups supply saved per-container details with independent provenance',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const b=f.bills[1];b.containers=[{number:'C2',seal:'BL-SEAL'}];b.registerData.containers=[{number:'C2',goodsDescription:'Administrative cargo'}];
 b.registerData.manualPacking={status:'CONFIRMED',basis:'Independent admin entry',sourceFileIds:[],recordedById:'staff',groups:[{id:'m1',containerNumber:'C2',recipientName:'Manual shop',instructions:'Rear gate',items:[{id:'mi1',description:'Manual rice',packages:3,packageUnit:'BOX'}]}]};
 const {data}=await service.read(f.tx,f.body),row=data.records[1].rows[0];assert.equal(data.draft,false);assert.equal(row.description,'Manual rice');assert.equal(row.quantity,3);assert.equal(row.unit,'BOX');assert.equal(row.sourceType,'BL_MANUAL');assert.equal(row.recipients[0].name,'Manual shop');assert.equal(row.recipients[0].instructions,'Rear gate');assert.equal(row.sources[0].category,'MANUAL');assert.equal(row.sources[0].manual.basis,'Independent admin entry');
 assert.equal((await service.read(f.tx,{...f.body,config:service.configOf(data)})).data.fingerprint,data.fingerprint);
 const snapshot=await service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'manual.xlsx'},data);assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');const file=b.files.find(f=>f.filename==='manual.xlsx');b.registerData.manualPacking.groups[0].items[0].packages=4;assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');assert.deepEqual(await service.savedSnapshot(f.tx,b.id,file.id),snapshot);
});
test('malformed sibling metadata cannot bypass full active voyage membership',async()=>{
 const f=fixture();f.bills[0].containers=[{number:'C1'}];f.bills[0].registerData.containers=[{number:'C1',goodsDescription:'Cargo'}];f.bills[1].registerData.partnerPackingDocument=null;
 await assert.rejects(service.read(f.tx,{...f.body,selection:[f.body.selection[0]]}),e=>e.status===409&&/seluruh B\/L aktif/i.test(e.message));assert.deepEqual(f.writes,[]);
});
test('manual mixed units keep item counts without inventing an aggregate; summary unknowns remain draft',async t=>{
 for(const summary of [false,true]){const f=fixture();await source(t,f,f.bills[0]);const b=f.bills[1];b.containers=[{number:'C2'}];b.registerData.containers=[{number:'C2'}];b.registerData.manualPacking={status:'CONFIRMED',basis:'Explicit input',sourceFileIds:[],groups:[{id:'m',containerNumber:'C2',recipientName:'Shop',...(summary?{dataLevel:'SUMMARY',goodsSummary:'Rice',summaryPackages:null}:{}),items:summary?[]:[{id:'a',description:'Rice',packages:2,packageUnit:'SAK'},{id:'b',description:'Boxes',packages:0,packageUnit:'BOX'}]}]};const {data}=await service.read(f.tx,f.body);assert.equal(data.draft,summary);assert.equal(data.records[1].rows[0].quantity,null);assert.equal(data.records[1].rows[0].unit,null);if(!summary){assert.match(data.records[1].rows[0].description,/2 SAK/);assert.match(data.records[1].rows[0].description,/0 BOX/);}}
});
test('removed attachment never revives old mapped groups and fallback no-container admission stays explicit',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const b=f.bills[1];b.containers=[{number:'C2'}];b.registerData.containers=[{number:'C2',goodsDescription:'Fresh B/L'}];b.packages=5;b.registerData.register={packageUnit:'BOX'};b.registerData.operational={packing:{status:'CONFIRMED',sourceFileIds:['removed'],groups:[{id:'old',containerNumber:'C2',sourceFileId:'removed',recipientName:'Old recipient',items:[{description:'Old cargo',packages:100,packageUnit:'BOX'}]}]}};
 const {data}=await service.read(f.tx,f.body),row=data.records[1].rows[0];assert.equal(data.draft,false);assert.equal(row.description,'Fresh B/L');assert.equal(row.quantity,5);assert.deepEqual(row.sourceWarnings,[]);assert.equal(row.sourceStatus,'BL_MANUAL');
 b.containers=[];b.registerData.containers=[];await assert.rejects(service.read(f.tx,f.body),e=>e.status===422&&/Isi kontainer.*BL2/i.test(e.message));
});
test('unread attachment siblings also require full active membership before rendering',async()=>{
 const f=fixture();f.bills[0].containers=[{number:'C1'}];f.bills[0].registerData.containers=[{number:'C1'}];f.bills[1].files.push({id:'unread',category:'PACKING_LIST',filename:'unread.xlsx'});await assert.rejects(service.read(f.tx,{...f.body,selection:[f.body.selection[0]]}),e=>e.status===409&&/seluruh B\/L aktif/i.test(e.message));
});
test('BILL manual overrides retain count without unit as an actionable draft, then publish after correction',async()=>{
 const f=fixture(),b=f.bills[0];b.containers=[{number:'C1'}];b.registerData.containers=[{number:'C1'}];const body={...f.body,outputScope:'BILL',selection:[f.body.selection[0]],config:{number:'MANUAL',records:[{billId:b.id,recipient:'Manual recipient'}],rows:[{key:'b1:C1',description:'Manual cargo',quantity:4}]}};
 const {data}=await service.read(f.tx,body);assert.equal(data.draft,true);assert.equal(data.records[0].rows[0].quantity,4);assert.equal(data.records[0].rows[0].unit,null);assert.match(data.blockingIssues.join(' '),/satuan/);body.config.rows[0].unit='BOX';const ready=(await service.read(f.tx,body)).data;assert.equal(ready.draft,false);await service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:ready.fingerprint},{filename:'bill-manual.xlsx'},ready);assert.equal(f.bills[1].files.length,0);assert.equal(f.journey.data.voyagePacking,undefined);
});
test('adding null source metadata after mixed publication invalidates current status without rewriting history',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const b=f.bills[1];b.containers=[{number:'C2'}];b.registerData.containers=[{number:'C2',goodsDescription:'Cargo'}];b.packages=5;b.registerData.register={packageUnit:'BOX'};const {data}=await service.read(f.tx,f.body);await service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'history.xlsx'},data);assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');b.registerData.partnerPackingDocument=null;assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');
});
test('legacy-linked unread PL with complete B/L cargo stays an explicit reread draft before save',async()=>{
 const f=fixture(),b=f.bills[0];b.containers=[{number:'C1'}];b.registerData.containers=[{number:'C1',goodsDescription:'Complete B/L cargo'}];b.packages=5;b.registerData.register={packageUnit:'BOX'};
 b.allocations=[{packingListId:'linked',packingList:{document:{id:'legacy-pl',filename:'unread-partner.xlsx'}}}];
 const before=structuredClone(f.bills),body={...f.body,outputScope:'BILL',selection:[f.body.selection[0]]},{data}=await service.read(f.tx,body);
 assert.equal(data.draft,true);assert.deepEqual(data.records[0].rows,[]);assert.match(data.blockingIssues.join(' '),/BL1.*baca ulang/i);
 await assert.rejects(service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'blocked.xlsx'},data),e=>e.status===409&&/draf|baca ulang/i.test(e.message));assert.deepEqual(f.writes,[]);assert.deepEqual(f.bills,before);
});
test('legacy-linked sibling forces full active voyage membership using the actual source projection',async()=>{
 const f=fixture(),b=f.bills[0];b.containers=[{number:'C1'}];b.registerData.containers=[{number:'C1',goodsDescription:'Cargo'}];b.packages=5;b.registerData.register={packageUnit:'BOX'};f.bills[1].allocations=[{packingListId:'linked',packingList:{document:{filename:'unread-partner.xlsx'}}}];
 const queries=[];f.tx.shippingJourney.findUnique=async args=>{queries.push(args);const include=args.include?.bills?.include;return {...f.journey,bills:f.bills.map(bill=>({...bill,files:include?.files?bill.files:undefined,allocations:include?.allocations?bill.allocations:undefined}))};};
 await assert.rejects(service.read(f.tx,{...f.body,selection:[f.body.selection[0]]}),e=>e.status===409&&/seluruh B\/L aktif/i.test(e.message));
 assert(queries[0].include.bills.include.allocations);assert.deepEqual(f.writes,[]);
});
test('legacy-linked additions invalidate mixed saved status while immutable history stays exact',async t=>{
 const f=fixture();await source(t,f,f.bills[0]);const b=f.bills[1];b.containers=[{number:'C2'}];b.registerData.containers=[{number:'C2',goodsDescription:'B/L cargo'}];b.packages=5;b.registerData.register={packageUnit:'BOX'};
 const {data}=await service.read(f.tx,f.body),snapshot=await service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'linked-history.xlsx'},data),file=b.files.find(file=>file.filename==='linked-history.xlsx');assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 b.allocations=[{packingListId:'linked',packingList:{document:{filename:'unread-partner.xlsx'}}}];assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');assert.deepEqual(await service.savedSnapshot(f.tx,b.id,file.id),snapshot);
 const body={...f.body,selection:f.bills.map(b=>({id:b.id,version:b.version}))},preview=(await service.read(f.tx,body)).data;assert.equal(preview.draft,true);assert.equal(preview.records[1].rows.length,0);assert.equal(preview.records[0].rows[0].description,'PL goods');const writes=[...f.writes];await assert.rejects(service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:preview.fingerprint},{filename:'blocked.xlsx'},preview),e=>e.status===409);assert.deepEqual(f.writes,writes);
 b.allocations=[];assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');assert.deepEqual(await service.savedSnapshot(f.tx,b.id,file.id),snapshot);
});
test('linked identity changes and removal invalidate source-document signatures and stale previews',async t=>{
 const f=fixture();for(const bill of f.bills)await source(t,f,bill);const b=f.bills[0],link={packingListId:'linked',packingList:{document:{id:'legacy-pl',filename:'b1.xlsx'}}};b.allocations=[link];
 const {data}=await service.read(f.tx,f.body),snapshot=await service.save(f.tx,{id:'staff'},{...f.body,confirmed:true,fingerprint:data.fingerprint},{filename:'linked-document.xlsx'},data),file=b.files.find(file=>file.filename==='linked-document.xlsx');assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 for(const change of [()=>link.packingListId='replacement',()=>link.packingList.document.filename='replacement.xlsx',()=>b.allocations=[]]){const original=structuredClone(b.allocations);change();assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED');assert.deepEqual(await service.savedSnapshot(f.tx,b.id,file.id),snapshot);b.allocations=original;Object.assign(link,original[0]);b.allocations=[link];}
 delete link.packingList.document.id;assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 const body={...f.body,selection:f.bills.map(b=>({id:b.id,version:b.version}))},preview=(await service.read(f.tx,body)).data;b.allocations=[];const writes=[...f.writes];await assert.rejects(service.save(f.tx,{id:'staff'},{...body,confirmed:true,fingerprint:preview.fingerprint},{filename:'stale.xlsx'},preview),e=>e.status===409);assert.deepEqual(f.writes,writes);
});
test('removing an attachment alias cannot enable fallback while the legacy source is still linked',async()=>{
 const f=fixture(),b=f.bills[0];b.containers=[{number:'C1'}];b.registerData.containers=[{number:'C1',goodsDescription:'Fresh B/L cargo'}];b.packages=5;b.registerData.register={packageUnit:'BOX'};
 b.allocations=[{packingListId:'linked',packingList:{document:{filename:'unread-partner.xlsx'}}}];b.files=[{id:'alias',category:'PACKING_LIST',filename:'unread-partner.xlsx'}];
 b.registerData.operational={packing:{status:'CONFIRMED',sourceFileIds:['alias'],groups:[{id:'old',containerNumber:'C1',sourceFileId:'alias',recipientName:'Old recipient',items:[{description:'Stale cargo',packages:77,packageUnit:'BOX'}]}]}};
 const body={...f.body,outputScope:'BILL',selection:[f.body.selection[0]]};b.files=[];const before=structuredClone(b.registerData),unread=(await service.read(f.tx,body)).data;assert.equal(unread.draft,true);assert.deepEqual(unread.records[0].rows,[]);
 b.allocations=[];const ready=(await service.read(f.tx,body)).data;assert.equal(ready.draft,false);assert.equal(ready.records[0].rows[0].description,'Fresh B/L cargo');assert.equal(ready.records[0].rows[0].quantity,5);assert.equal(ready.records[0].rows[0].sourceStatus,'BL_MANUAL');assert.deepEqual(b.registerData,before);assert.deepEqual(f.writes,[]);
});
module.exports={fixture,source};
