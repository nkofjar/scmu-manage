const test=require('node:test'),assert=require('node:assert/strict'),service=require('../src/services/voyagePacking');
const {attachPartner}=require('./helpers/voyagePartnerDocumentFixture');
// Side-effect-free synthetic transaction; never imports another test suite or a database.
function fixture(count=41){
 const journey={id:'journey-large',version:1,vesselName:'KM UJI',voyageNumber:'10',period:'2026-11',data:{keep:'existing'}};
 const bills=Array.from({length:count},(_,i)=>{const n=String(i+1).padStart(3,'0'),containers=[{number:'CONT'+n,seal:'SEAL'+n,size:'20',goodsDescription:'BL cargo '+n}];return {id:'b'+n,journeyId:journey.id,jobId:'job'+n,version:1,contentVersion:1,billNumber:'BL'+n,vesselName:journey.vesselName,voyageNumber:journey.voyageNumber,shipperName:'SENDER',consigneeName:'SCMU',containers,files:[],allocations:[],shipment:{mode:'SEA',status:'PENDING'},registerData:{containers:structuredClone(containers)}};});
 const logs=[],writes=[];const tx={seaBill:{findFirst:async({where})=>bills.find(b=>b.id===where.id),findUnique:async({where})=>bills.find(b=>b.id===where.id),update:async({where,data})=>{writes.push('bill');const b=bills.find(b=>b.id===where.id);Object.assign(b,{...data,version:b.version+1});return b;}},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},shippingJourney:{findUnique:async()=>journey,update:async({data})=>{writes.push('journey');return Object.assign(journey,{...data,version:journey.version+1});}},seaBillFile:{create:async({data})=>{writes.push('file');const f={...data,id:'f'+writes.length};bills.find(b=>b.id===data.billId).files.push(f);return f;}},activityLog:{create:async({data})=>logs.push(structuredClone(data)),findMany:async()=>logs}};
 journey.bills=bills;
 for(const bill of bills){bill.packages=0;bill.registerData.register={packageUnit:'SAK'};}
 attachPartner(bills[0],{sourceHeader:{senderName:'SENDER'},groups:[{id:'g',containerNumber:'PARTNER001',sealNumber:'P-SEAL',recipientName:'SCMU',items:[{id:'i',description:'Reviewed rice',packages:7,packageUnit:'SAK'}]}]});
 return {tx,bills,journey,logs,writes,body:{selection:bills.map(b=>({id:b.id,version:b.version})),config:{number:'LARGE-PL'}}};
}
test('41 B/L preview -> full config -> save -> fresh snapshot retains every source origin',async()=>{
 const f=fixture(),initial=(await service.read(f.tx,f.body)).data;
 const config=service.configOf(initial);assert.equal(config.records.length,41);assert.equal(config.rows.length,41);
 config.rows.find(r=>r.key==='b002:CONT002').description='Explicit manual cargo';config.rows.find(r=>r.key==='b002:CONT002').quantity=4;config.rows.find(r=>r.key==='b002:CONT002').unit='BOX';
 const reviewed=(await service.read(f.tx,{selection:initial.selection,config})).data;
 assert.deepEqual(reviewed.selection,f.body.selection);assert.equal(reviewed.records.length,41);assert.equal(reviewed.containerCount,41);
 assert.equal(reviewed.records[0].rows[0].sourceType,'PARTNER_PL');assert.equal(reviewed.records[0].rows[0].quantity,7);assert.equal(reviewed.records[1].rows[0].description,'Explicit manual cargo');assert.equal(reviewed.records[2].rows[0].sourceType,'BL_MANUAL');assert(!JSON.stringify(reviewed.groups).includes('UNREVIEWED'));
 assert.deepEqual(reviewed.groups.flatMap(g=>g.rows.map(r=>[r.billId,r.billNumber,r.key])),f.bills.map((b,i)=>[b.id,b.billNumber,i===0?b.id+':PL:0':b.id+':'+b.containers[0].number]));
 const saved=await service.save(f.tx,{id:'admin'},{selection:reviewed.selection,config,confirmed:true,fingerprint:reviewed.fingerprint},{filename:'large.xlsx'},reviewed);
 for(const bill of f.bills){const file=bill.files.find(v=>v.filename==='large.xlsx');assert(file,bill.id);assert.deepEqual(await service.savedSnapshot(f.tx,bill.id,file.id),saved);}
 assert.equal(f.logs.length,41);assert.deepEqual(f.journey.data.voyagePacking.billIds,f.bills.map(b=>b.id));assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');
 const fresh=(await service.read(f.tx,{selection:f.bills.map(b=>({id:b.id,version:b.version})),config:service.configOf(saved)})).data;
 assert.deepEqual(fresh.records.map(r=>r.rows),reviewed.records.map(r=>r.rows));assert.deepEqual(fresh.groups,reviewed.groups);
 assert.equal(fresh.records[2].rows[0].quantity,0,'Explicit source zero survives without fabricating cargo');
 assert.equal(fresh.records[40].rows[0].quantity,0,'Every complete manual source survives save and fresh read');
 assert.equal(new Set(fresh.groups.flatMap(g=>g.rows.map(r=>r.key))).size,41,'Exactly one row survives per source container');
});
test('501 B/L rejects the entire selection with the actual 500 B/L ceiling before reads or writes',async()=>{
 const f=fixture(501);let reads=0;f.tx.seaBill.findFirst=async()=>{reads++;throw Error('Over-limit input must not load bills');};
 await assert.rejects(service.read(f.tx,f.body),e=>e.status===422&&/500 B\/L/.test(e.message));
 assert.equal(reads,0);assert.deepEqual(f.writes,[]);
});
test('41 attachment-free legacy voyage B/L retain nullable cargo in history, not new publication',async()=>{
 const f=fixture();delete f.bills[0].registerData.partnerPackingDocument;f.bills[0].files=[];
 for(const bill of f.bills){bill.packages=null;delete bill.registerData.register;}
 const initial=(await service.read(f.tx,f.body)).data;assert.equal(initial.draft,false);assert.equal(initial.containerCount,41);
 assert(initial.records.every(r=>r.rows.length===1&&r.rows[0].quantity===null&&r.rows[0].unit===null));
 const saved=JSON.parse(JSON.stringify({...initial,generatedAt:'2026-11-01T00:00:00.000Z'}));
 for(const bill of f.bills){
  const fileId='historic-'+bill.id;
  bill.files.push({id:fileId,filename:'legacy-null.xlsx',category:service.CATEGORY});
  f.logs.push({metadata:{seaBillId:bill.id,fileId,snapshot:saved}});
 }
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:initial.selection,confirmed:true,fingerprint:initial.fingerprint},{filename:'never.xlsx'},initial),error=>error.status===409&&/draf.*jumlah/.test(error.message));
 for(const bill of f.bills)assert.deepEqual(await service.savedSnapshot(f.tx,bill.id,'historic-'+bill.id),saved);
 assert.deepEqual(f.writes,[]);
 const fresh=(await service.read(f.tx,{selection:f.bills.map(b=>({id:b.id,version:b.version})),config:service.configOf(saved)})).data;
 assert.deepEqual(fresh.records.map(r=>r.rows),initial.records.map(r=>r.rows));assert.equal(f.logs.length,41);
});
test('41 B/L preserve unread attached sources as explicit reread drafts without legacy fallback',async()=>{
 const f=fixture();delete f.bills[0].registerData.partnerPackingDocument;
 const data=(await service.read(f.tx,f.body)).data;assert.equal(data.records.length,41);assert.equal(data.containerCount,40);assert.equal(data.draft,true);
 assert.deepEqual(data.records[0].rows,[]);assert.match(data.blockingIssues.join(' '),/BL001.*baca ulang/);
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:data.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'never.xlsx'},data),e=>e.status===409&&/baca ulang/.test(e.message));
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.logs,[]);
});
test('500 B/L with 500 rows accept the entire echoed configuration without truncation',async()=>{
 const f=fixture(500),initial=(await service.read(f.tx,f.body)).data,config=service.configOf(initial);
 assert.equal(config.records.length,500);assert.equal(config.rows.length,500);
 const next=(await service.read(f.tx,{selection:initial.selection,config})).data;
 assert.equal(next.fingerprint,initial.fingerprint);assert.equal(next.containerCount,500);
 assert.deepEqual(next.groups.flatMap(g=>g.rows.map(r=>r.key)),initial.groups.flatMap(g=>g.rows.map(r=>r.key)));
});
test('501 source rows across valid bills reject the entire preview and save with the row ceiling',async()=>{
 const f=fixture(41),initial=(await service.read(f.tx,f.body)).data;
 delete f.bills[0].registerData.partnerPackingDocument;f.bills[0].files=[];
 for(const [index,bill] of f.bills.entries()){
  const containers=Array.from({length:index===40?21:12},(_,i)=>i===0?bill.containers[0]:{number:'EXTRA'+index+'X'+i,seal:'S'+i,size:'20'});
  bill.containers=containers;bill.registerData.containers=structuredClone(containers);
 }
 for(const run of [()=>service.read(f.tx,f.body),()=>service.save(f.tx,{id:'admin'},{selection:initial.selection,confirmed:true,fingerprint:initial.fingerprint},{filename:'never.xlsx'},initial)]){
  await assert.rejects(run,e=>e.status===422&&/500 kontainer/.test(e.message));assert.deepEqual(f.writes,[]);
 }
});
test('501 config records or rows reject without silent filtering and identify the bounded field',async()=>{
 const f=fixture(),initial=(await service.read(f.tx,f.body)).data;
 for(const [key,label] of [['records','B/L'],['rows','kontainer']]){
  const config=service.configOf(initial);config[key]=Array.from({length:501},(_,i)=>key==='records'?{billId:'x'+i}:{key:'x'+i});
  await assert.rejects(service.read(f.tx,{selection:initial.selection,config}),e=>e.status===422&&e.message.includes('500')&&e.message.includes(label));assert.deepEqual(f.writes,[]);
 }
});
test('41 B/L stale last source rejects before any publication writes',async()=>{
 const f=fixture(),initial=(await service.read(f.tx,f.body)).data;
 f.bills[40].version++;
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:initial.selection,confirmed:true,fingerprint:initial.fingerprint},{filename:'never.xlsx'},initial),e=>e.status===409);
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.logs,[]);
});
test('41 B/L changed reviewed origin rejects before writes even without a version increment',async()=>{
 const f=fixture(),initial=(await service.read(f.tx,f.body)).data;
 f.bills[0].registerData.partnerPackingDocument.groups[0].items[0].description='Changed reviewed source';
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:initial.selection,confirmed:true,fingerprint:initial.fingerprint},{filename:'never.xlsx'},initial),e=>e.status===409);
 assert.deepEqual(f.writes,[]);assert.deepEqual(f.logs,[]);
});

