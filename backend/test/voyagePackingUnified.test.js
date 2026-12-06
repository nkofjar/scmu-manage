const test=require('node:test'),assert=require('node:assert/strict'),service=require('../src/services/voyagePacking');
function fixture(){
 const journey={id:'journey',version:1,vesselName:'KM UJI',voyageNumber:'10',period:'2026-11',data:{keep:'existing'}};
 const bills=[1,2].map(n=>({id:'b'+n,journeyId:journey.id,jobId:'job'+n,version:1,contentVersion:1,billNumber:'BL'+n,vesselName:journey.vesselName,voyageNumber:journey.voyageNumber,packages:999,shipperName:'SAME',consigneeName:'SCMU',containers:[{number:'CONT'+n,seal:'BL-SEAL'}],files:[],allocations:[],shipment:{mode:'SEA',status:'PENDING'},registerData:{containers:[{number:'CONT'+n,seal:'BL-SEAL',size:'20',goodsDescription:'BL cargo'}]}}));
 const logs=[];const tx={seaBill:{findFirst:async({where})=>bills.find(b=>b.id===where.id),findUnique:async({where})=>bills.find(b=>b.id===where.id),update:async({where,data})=>{const b=bills.find(b=>b.id===where.id);Object.assign(b,{...data,version:b.version+1});return b;}},jobOrder:{findUnique:async()=>({status:'IN_PROGRESS'})},shippingJourney:{findUnique:async({where})=>where.id===journey.id?journey:null,update:async({data})=>Object.assign(journey,{...data,version:journey.version+1})},seaBillFile:{create:async({data})=>{const f={...data,id:'f'+logs.length};bills.find(b=>b.id===data.billId).files.push(f);return f;}},activityLog:{create:async({data})=>logs.push(data),findMany:async()=>logs}};
 journey.bills=bills;
 return {tx,bills,journey,logs,body:{selection:bills.map(b=>({id:b.id,version:1})),config:{number:'RPL'}}};
}
const {attachPartner,signDocument}=require('./helpers/voyagePartnerDocumentFixture');
function partner(bill){return attachPartner(bill);}
test('one recap preserves independent partner and optional manual BL provenance',async()=>{
 const f=fixture();partner(f.bills[0]);const {data}=await service.read(f.tx,f.body),row=data.records[0].rows[0];
 assert.equal(row.sourceType,'PARTNER_PL');assert.equal(data.records[1].rows[0].sourceType,'BL_MANUAL');assert.equal(data.groups.length,2);assert.equal(data.journeyId,'journey');
 assert.equal(row.quantity,7);assert.equal(row.unit,'SAK');assert.equal(row.description,'Rice');assert.deepEqual(row.recipients,[{name:'Shop A',address:'Address A',phone:'123',notes:'Handle gently',instructions:null,quantity:7,unit:'SAK'}]);assert.equal(row.sources[0].id,'pl');assert.equal(row.sources[0].groups[0].items[0].sourceRow,4);assert.equal(data.records[1].rows[0].quantity,null);assert.equal(data.draft,true,'Mixed output requires complete manual cargo');
 assert.equal(service.configOf(data).rows[0].sourceType,'PARTNER_PL');
});
module.exports={fixture,partner};
test('all selected BLs retain independent and manual sources; unread attachment requires explicit reread before save',async()=>{
 const f=fixture();partner(f.bills[0]);
 const draft=structuredClone(f.bills[1]);Object.assign(draft,{id:'b3',jobId:'job3',billNumber:'BL3',packages:null});
 draft.containers=[{number:'CONT3',seal:'SEAL3'},{number:'CONT4',seal:'SEAL4'}];draft.registerData.containers=draft.containers.map(c=>({...c,goodsDescription:'Draft BL cargo'}));
 draft.files=[{id:'draft-pl',filename:'unread.xlsx',category:'PACKING_LIST'}];delete draft.registerData.partnerPackingDocument;
 f.bills.push(draft);f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));
 f.body.config.rows=[{key:'b2:CONT2',sourceType:'BL_MANUAL',description:'Explicit manual cargo',quantity:4,unit:'BOX'}];
 const {data}=await service.read(f.tx,f.body);
 assert.deepEqual(data.selection,f.body.selection,'Every selected bill survives regardless of partner attachment availability');
 assert.deepEqual(data.records.map(r=>r.rows.map(c=>[c.key,c.sourceType,c.quantity,c.description])),[[['b1:PL:0','PARTNER_PL',7,'Rice']],[['b2:CONT2','BL_MANUAL',4,'Explicit manual cargo']],[]]);
 assert.equal(data.draft,true);assert.match(data.blockingIssues.join(' '),/baca ulang/);assert.equal(data.records.length,3,'Unread source remains visible, never omitted or converted to B/L cargo');
 await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'never.xlsx'},data),e=>e.status===409);assert.equal(f.logs.length,0);
 draft.files=[];f.body.config.rows.push(...draft.containers.map(c=>({key:'b3:'+c.number,quantity:0,unit:'BOX'})));
 const ready=(await service.read(f.tx,f.body)).data;assert.equal(ready.draft,false);assert.equal(ready.containerCount,4);
 const saved=await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:ready.fingerprint},{filename:'all-active.xlsx'},ready);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));f.body.config=service.configOf(saved);
 const fresh=(await service.read(f.tx,f.body)).data;assert.deepEqual(fresh.groups,ready.groups);assert.deepEqual(fresh.records.map(r=>r.rows),ready.records.map(r=>r.rows));
 for(const bill of f.bills){const file=bill.files.find(file=>file.category===service.CATEGORY);assert(file,'Output attached to '+bill.id);assert.deepEqual(await service.savedSnapshot(f.tx,bill.id,file.id),saved);}
 assert.equal(f.logs.length,3);assert.deepEqual(f.journey.data.voyagePacking.billIds,['b1','b2','b3']);
});
test('recipient-first sender subblocks merge exact identities only and retain stable per-BL row origins',async()=>{
 const f=fixture(),template=structuredClone(f.bills[1]);
 for(let n=3;n<=10;n++)f.bills.push({...structuredClone(template),id:'b'+n,jobId:'job'+n,billNumber:'BL'+n,containers:[{number:'CONT'+n,seal:'S'+n}],registerData:{containers:[{number:'CONT'+n,seal:'S'+n}]}});
 const identities=[['Warehouse A','Sender One'],['Warehouse B','Sender One'],[' warehouse   a ',' sender one '],['Warehouse A','Sender Two'],['WAREHOUSE A','Sender Two'],['Warehouse-A','Sender One'],[null,'Sender One'],['  ','Sender One'],['Warehouse A',null],['Warehouse A',' ']];
 f.bills.forEach((bill,i)=>{[bill.consigneeName,bill.shipperName]=identities[i];});
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));f.body.config.records=f.bills.map((b,i)=>({billId:b.id,order:i}));
 const original=JSON.stringify(f.bills),{data}=await service.read(f.tx,f.body);
 assert.deepEqual(data.groups.map(g=>g.billNumbers),[['BL1','BL3'],['BL4','BL5'],['BL9'],['BL10'],['BL2'],['BL6'],['BL7'],['BL8']]);
 assert.deepEqual(data.records.map(r=>r.billNumber),f.bills.map(b=>b.billNumber),'records stay source-scoped, not regrouped');
 assert.deepEqual(data.groups[0].billIds,['b1','b3']);assert.equal(data.groups[0].sender,'Sender One');assert.equal(data.groups[0].recipient,'Warehouse A');
 assert.deepEqual(data.groups.flatMap(g=>g.rows.map(r=>[r.billId,r.billNumber,r.key])),[['b1','BL1','b1:CONT1'],['b3','BL3','b3:CONT3'],['b4','BL4','b4:CONT4'],['b5','BL5','b5:CONT5'],['b9','BL9','b9:CONT9'],['b10','BL10','b10:CONT10'],['b2','BL2','b2:CONT2'],['b6','BL6','b6:CONT6'],['b7','BL7','b7:CONT7'],['b8','BL8','b8:CONT8']]);
 assert.equal(data.containerCount,10);assert.equal(JSON.stringify(f.bills),original);
 f.body.config.records[2].order=0;f.body.config.records[0].order=1;
 const reordered=(await service.read(f.tx,f.body)).data;
 assert.deepEqual(reordered.groups[0].billNumbers,['BL3','BL1']);assert.equal(reordered.groups[0].recipient,'warehouse   a');assert.equal(reordered.records[0].sourceRecipient,' warehouse   a ');
 const saved=await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:reordered.fingerprint},{filename:'recipients.xlsx'},reordered);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));assert.deepEqual((await service.read(f.tx,f.body)).data.groups,reordered.groups);
 for(const bill of f.bills)assert.deepEqual((await service.savedSnapshot(f.tx,bill.id,bill.files[0].id)).groups,saved.groups);
 const workbook=await service.workbook(saved),book=new(require('exceljs').Workbook)();await book.xlsx.load(await workbook.xlsx.writeBuffer());
 const bands=[];book.getWorksheet('Packing List Kapal').eachRow(row=>row.eachCell(cell=>{if((!cell.isMerged||cell.master.address===cell.address)&&typeof cell.value==='string'&&cell.value.startsWith('NO.BL:'))bands.push(cell.value);}));
 assert.deepEqual(bands,reordered.groups.map(g=>'NO.BL: '+g.billNumbers.join(', ')));assert.equal(book.getWorksheet('Sumber B-L').rowCount,11);
});
test('identity matching preserves punctuation and never merges missing senders or recipients',async()=>{
 for(const [sender,recipient,expected]of [['S.A.M.E','SCMU',2],['SAME','SC-MU',2],['SAME',null,2],[null,'SCMU',2],['  ','SCMU',2],[' same ',' scmu ',1]]){
  const f=fixture();f.bills[1].shipperName=sender;f.bills[1].consigneeName=recipient;
  assert.equal((await service.read(f.tx,f.body)).data.groups.length,expected,JSON.stringify([sender,recipient]));
 }
 const f=fixture();f.bills[1].billNumber='BL1';const {data}=await service.read(f.tx,f.body);assert.deepEqual(data.groups[0].billNumbers,['BL1']);assert.deepEqual(data.groups[0].billIds,['b1','b2']);assert.equal(data.groups[0].rows.length,2);
});
test('merged multi-BL save reload and workbook pagination retain all origins and independent source evidence',async()=>{
 const f=fixture();
 for(const [i,bill]of f.bills.entries()){
  bill.containers=Array.from({length:15},(_,n)=>({number:n===0?'CONT1':`BOX${i}${n}`,seal:`SEAL${i}${n}`,containerType:'20FG'}));
  bill.registerData.containers=structuredClone(bill.containers);
  bill.registerData.cargoGroups=[{id:'cargo',containerType:'20FG',containerCount:15,description:'SOURCE '+i,sourceWeight:i?'2000.00':'1000.00',sourceWeightUnit:'KG',containerNumbers:bill.containers.map(c=>c.number),mappingStatus:'SUGGESTED'}];
 }
 f.body.config.records=[{billId:'b1',order:1},{billId:'b2',order:0}];
 const before=JSON.stringify(f.bills),{data}=await service.read(f.tx,f.body),group=data.groups[0];
 assert.equal(data.groups.length,1);assert.deepEqual(group.billNumbers,['BL2','BL1']);assert.deepEqual(group.billIds,['b2','b1']);assert.equal(group.rows.length,30);
 assert(!Object.hasOwn(group,'cargoGroups'));assert(!Object.hasOwn(group,'cargoMappingAcceptance'));assert.equal(group.rows[15].sourceType,'BL_MANUAL');assert.equal(group.rows[15].quantity,null);assert(group.rows.every(r=>!Object.hasOwn(r,'sourceWeight')));
 assert.match(data.warnings.join(' '),/Konflik segel kontainer CONT1 antar B\/L/);assert.equal(JSON.stringify(f.bills),before);
 const paged=service.pages(data);assert.deepEqual(paged.map(p=>[p.rows.length,p.offset,p.continued]),[[24,0,false],[6,24,true]]);assert.deepEqual(paged.flatMap(p=>p.rows.map(r=>r.key)),group.rows.map(r=>r.key));
 const saved=await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'multi.xlsx'},data);
 for(const bill of f.bills){const file=bill.files.find(x=>x.filename==='multi.xlsx'),fresh=await service.savedSnapshot(f.tx,bill.id,file.id);assert.deepEqual(fresh,saved);}
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const fresh=(await service.read(f.tx,f.body)).data;assert.deepEqual(fresh.groups,data.groups);assert.deepEqual(fresh.records.map(r=>r.cargoGroups),data.records.map(r=>r.cargoGroups));
 const output=await service.workbook(saved),book=new(require('exceljs').Workbook)();await book.xlsx.load(await output.xlsx.writeBuffer());
 const sheet=book.getWorksheet('Packing List Kapal'),values=[];sheet.eachRow(row=>row.eachCell(cell=>{if(!cell.isMerged||cell.master.address===cell.address)values.push(String(cell.value||''));}));
 const text=values.join('\n');assert(text.includes('NO.BL: BL2, BL1'));assert.match(text,/lanjutan/);assert.match(text,/Konflik segel/);
 for(const row of group.rows)assert(values.includes(row.number),'printed origin '+row.key);assert.equal(values.filter(v=>v==='CONT1').length,2);
 for(const weight of ['1000.00','2000.00'])assert.equal(text.split(weight).length-1,1,'group weight printed once, never divided');
 const details=book.getWorksheet('Sumber B-L');assert.equal(details.rowCount,31);assert.deepEqual([2,17].map(n=>details.getRow(n).getCell(1).value),['BL2','BL1']);
 const cargo=book.getWorksheet('Kelompok muatan B-L');assert.equal(cargo.rowCount,3);assert.deepEqual([2,3].map(n=>cargo.getRow(n).getCell(6).value),['2000.00','1000.00']);
 const raw=[];book.getWorksheet('Snapshot sumber').eachRow((row,n)=>{if(n>1)raw.push(row.getCell(1).value);});assert.deepEqual(JSON.parse(raw.join('')),saved);
});
test('schedule changes invalidate current publication and preview without rewriting saved snapshots',async()=>{
 for(const key of ['departureDate','arrivalDate','etaDate','storageUntil','demurrageFrom','emptyReturnDue']){
  const f=fixture();f.journey.departureDate='2026-11-01';f.journey.arrivalDate='2026-11-02';f.journey.data.deadlines={etaDate:'2026-11-02',storageUntil:'2026-11-03',demurrageFrom:'2026-11-04',emptyReturnDue:'2026-11-05'};
  const {data}=await service.read(f.tx,f.body);await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'original.xlsx'},data);
  assert.equal(service.outputStatus(f.journey).outputStatus,'SAVED');const file=f.bills[0].files[0],old=JSON.stringify(await service.savedSnapshot(f.tx,'b1',file.id));
  f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const preview=(await service.read(f.tx,f.body)).data;
  if(['departureDate','arrivalDate'].includes(key))f.journey[key]='2026-11-10';else f.journey.data.deadlines[key]='2026-11-10';
  assert.equal(service.outputStatus(f.journey).outputStatus,'CHANGED',key);
  await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:preview.fingerprint},{filename:'rejected.xlsx'},preview),e=>e.status===409);
  assert.equal(f.logs.length,2);assert(f.bills.every(b=>b.files.length===1));assert.equal(JSON.stringify(await service.savedSnapshot(f.tx,'b1',file.id)),old);
 }
});
test('journey schedule overrides print date edits while standalone legacy dates remain manual',async()=>{
 const f=fixture(),dates={etaDate:'2026-11-18',storageUntil:'2026-11-20',demurrageFrom:'2026-11-21',emptyReturnDue:'2026-11-25'};
 f.journey.departureDate=new Date('2026-11-10');f.journey.arrivalDate=new Date('2026-11-17');f.journey.data.deadlines=dates;
 const keys=['departureDate','arrivalDate',...Object.keys(dates)];f.body.config={...f.body.config,...Object.fromEntries(keys.map(k=>[k,'2030-01-01']))};
 const {data}=await service.read(f.tx,f.body);
 for(const key of keys)assert.equal(data[key],new Date(key==='departureDate'?'2026-11-10':['arrivalDate','etaDate'].includes(key)?'2026-11-17':dates[key]).toISOString(),key);
 assert.deepEqual(data.journeyScope.deadlines,dates);assert.equal(service.configOf(data).etaDate,data.etaDate);assert.equal(service.configOf(data).emptyReturnDue,data.emptyReturnDue);
 delete f.journey.data.deadlines;
 const inherited=(await service.read(f.tx,f.body)).data;assert.equal(inherited.etaDate,new Date('2026-11-17').toISOString(),'existing journey arrival is canonical ETA even without deadline JSON');
 f.journey.data.deadlines=dates;f.journey.arrivalDate=null;
 const cleared=(await service.read(f.tx,f.body)).data;assert.equal(cleared.arrivalDate,null,'stale raw ETA cannot resurrect cleared canonical arrival');assert.equal(cleared.etaDate,null);
 delete f.journey.data.deadlines;f.journey.departureDate=null;
 const blank=(await service.read(f.tx,f.body)).data;for(const key of keys)assert.equal(blank[key],null,'unknown journey date cannot be invented by print config: '+key);
 for(const bill of f.bills)bill.journeyId=null;
 const manual=(await service.read(f.tx,f.body)).data;for(const key of keys)assert.equal(manual[key],new Date('2030-01-01').toISOString(),'standalone manual date: '+key);
});
test('Excel suppresses the single header recipient name but preserves allocations, instructions and source details',async()=>{
 const f=fixture(),{data}=await service.read(f.tx,f.body),g=data.groups[0];g.recipient='TOKO UTAMA';
 g.rows[0].recipients=[{name:'  toko  utama ',quantity:0,unit:'DUS',address:'Gudang A',phone:'081',notes:'Tunggu bayar',instructions:'Pintu belakang'}];
 data.records[0].rows[0].recipients=g.rows[0].recipients;
 const before=structuredClone(data),book=await service.workbook(data),loaded=new (require('exceljs').Workbook)();await loaded.xlsx.load(await book.xlsx.writeBuffer());
 const cells=[];loaded.getWorksheet('Packing List Kapal').eachRow(r=>r.eachCell(c=>{if(typeof c.value==='string')cells.push(c.value);}));
 const text=cells.join('\n').replace(/\n/g,'');assert.doesNotMatch(text,/toko  utama/);
 for(const value of ['PENERIMA: TOKO UTAMA','Gudang A','081','Tunggu bayar','Pintu belakang','0 DUS'])assert(text.includes(value));
 assert.match(JSON.stringify(loaded.getWorksheet('Sumber B-L').getSheetValues()),/toko  utama/,'original recipient remains in source detail');
 g.rows[0].recipients.push({name:'TOKO LAIN',quantity:2,unit:'SAK'});
 const multi=await service.workbook(data);assert.match(JSON.stringify(multi.getWorksheet('Packing List Kapal').getSheetValues()),/toko  utama/);assert.match(JSON.stringify(multi.getWorksheet('Packing List Kapal').getSheetValues()),/TOKO LAIN/);
 data.groups[0].rows[0].recipients.pop();assert.deepEqual(data,before);
});
test('journey scope rejects archived/deleted journeys, trash bills, mixed linkage and periods',async()=>{
 for(const change of [f=>f.journey.archivedAt='2026-11-01',f=>f.journey.deletedAt='2026-11-01',f=>f.bills[0].registerData.trash={deletedAt:'2026-11-01'},f=>f.bills[1].journeyId='other',f=>f.bills[1].journeyId=null,f=>{f.bills[0].voyage={period:'2026-10'};f.bills[1].voyage={period:'2026-11'};},f=>f.journey.voyageNumber='11']){
  const f=fixture();change(f);await assert.rejects(service.read(f.tx,f.body));
 }
});
test('saving mixed sources replaces journey current pointer while retaining previous file revisions and snapshots',async()=>{
 const f=fixture();partner(f.bills[0]);f.bills[1].registerData.register={packageUnit:'SAK'};const first=(await service.read(f.tx,f.body)).data;
 const saved=await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:first.fingerprint},{filename:'recap1.xlsx'},first);
 assert.equal(f.journey.data.voyagePacking.filename,'recap1.xlsx');assert.equal(f.journey.data.keep,'existing');assert.equal(f.journey.data.voyagePacking.fingerprint,saved.fingerprint);
 f.body.selection=f.bills.map(b=>({id:b.id,version:b.version}));const next=(await service.read(f.tx,f.body)).data;await service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:next.fingerprint},{filename:'recap2.xlsx'},next);
 assert.equal(f.journey.data.voyagePacking.filename,'recap2.xlsx');assert.equal(f.bills[0].files.filter(f=>f.category===service.CATEGORY).length,2);
 assert.equal((await service.savedSnapshot(f.tx,'b1','f0')).records[0].rows[0].sources[0].groups[0].recipientName,'Shop A');
});
test('workbook prints independent recipients, provenance and partner seal without rewriting BL evidence',async()=>{
 const f=fixture();partner(f.bills[0]);f.bills[0].registerData.partnerPackingDocument.groups[0].sealNumber='PARTNER-SEAL';signDocument(f.bills[0]);const {data}=await service.read(f.tx,f.body),row=data.records[0].rows[0];assert.equal(row.seal,'PARTNER-SEAL');assert.equal(f.bills[0].containers[0].seal,'BL-SEAL');assert.doesNotMatch(data.warnings.join(' '),/Konflik segel/);
 const book=await service.workbook(data);const printable=JSON.stringify(book.getWorksheet('Packing List Kapal').getSheetValues()).replace(/\\n/g,'');assert.match(printable,/Shop A/);assert.match(printable,/Address A/);assert.match(printable,/123/);assert.match(printable,/Handle gently/);assert.match(printable,/PARTNER-SEAL/);
 const sources=JSON.stringify(book.getWorksheet('Sumber B-L').getSheetValues());assert.match(sources,/PARTNER_PL/);assert.match(sources,/PARTNER-SEAL/);assert.match(sources,/Original.xlsx/);
 const buffer=await book.xlsx.writeBuffer();assert(buffer.byteLength>1000);
});
test('Excel distinguishes missing package quantities from the known container and recipient counts',async()=>{
 const ExcelJS=require('exceljs'),f=fixture();f.body.selection=[f.body.selection[0]];f.bills[0].packages=null;
 f.bills[0].containers=Array.from({length:6},(_,i)=>({number:'CONT'+(i+1)}));f.bills[0].registerData.containers=structuredClone(f.bills[0].containers);
 const {data}=await service.read(f.tx,f.body),book=await service.workbook(data),loaded=new ExcelJS.Workbook();await loaded.xlsx.load(await book.xlsx.writeBuffer());
 const values=[];loaded.getWorksheet('Packing List Kapal').eachRow(row=>row.eachCell(cell=>values.push(typeof cell.value==='string'?cell.value:cell.value?.richText?.map(t=>t.text).join('')||'')));
 const printed=values.join('\n').replace(/\n/g,'');
 assert.match(printed,/JML CONT: 6/);assert.doesNotMatch(printed,/belum diisi|belum diketahui|belum dicatat|tidak dialokasikan/i);
 assert.doesNotMatch(printed,/Jumlah penerima belum diketahui|Jumlah kontainer belum diketahui|total B\/L tidak dialokasikan/);
 for(const c of f.bills[0].containers)assert(printed.includes(c.number));
 const details=loaded.getWorksheet('Sumber B-L');assert.equal(details.rowCount,7);for(let n=2;n<=details.rowCount;n++){assert.equal(details.getRow(n).getCell(7).value,null);assert.equal(details.getRow(n).getCell(8).value,null);}
});
test('legacy duplicate reviewed groups never bypass explicit reread or double count partner cargo',async()=>{
 const f=fixture();f.bills[0].files=[{id:'pl',filename:'unread.xlsx',category:'PACKING_LIST'}];f.bills[0].registerData.operational={packing:{status:'CONFIRMED',groups:[{id:'duplicate'},{id:'duplicate'}]}};
 const {data}=await service.read(f.tx,f.body);assert.deepEqual(data.records[0].rows,[]);assert.equal(data.draft,true);assert.match(data.warnings.join(' '),/baca ulang/i);
 f.body.config.rows=[{key:'b1:CONT1',sourceType:'PARTNER_PL'}];await assert.rejects(service.read(f.tx,f.body));
});
test('summary partner units remain unknown when absent and incomplete confirmed attachments surface warnings',async()=>{
 const f=fixture();partner(f.bills[0]);const document=f.bills[0].registerData.partnerPackingDocument,g=document.groups[0];Object.assign(g,{dataLevel:'SUMMARY',summaryPackages:12,packageUnit:null,goodsSummary:'Cargo',items:[]});document.status='PARTIAL';document.issues=['Satuan sumber belum terbaca'];signDocument(f.bills[0]);
 const row=(await service.read(f.tx,f.body)).data.records[0].rows[0];assert.equal(row.unit,null);assert.equal(row.quantity,null);assert.deepEqual(row.sourceWarnings,document.issues);
 document.groups=[];document.status='UNREADABLE';document.issues=['PL mitra belum lengkap'];signDocument(f.bills[0]);const {data}=await service.read(f.tx,f.body);assert.equal(data.draft,true);assert.match(data.warnings.join(' '),/PL mitra.*lengkap/i);
});
test('selected reviewed source changes between preview and save reject before file writes even without a version change',async()=>{
 for(const change of [b=>b.registerData.partnerPackingDocument.groups[0].recipientAddress='Changed',b=>b.registerData.partnerPackingDocument.groups[0].items[0].packages=9,b=>b.files[0].filename='replacement.xlsx',b=>b.registerData.partnerPackingDocument.status='PARTIAL',b=>b.registerData.partnerPackingDocument.groups[0].containerNumber='OTHER']){
  const f=fixture();partner(f.bills[0]);const {data}=await service.read(f.tx,f.body);change(f.bills[0]);await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'no.xlsx'},data),e=>e.status===409);assert.equal(f.logs.length,0);assert(!f.bills.some(b=>b.files.some(f=>f.filename==='no.xlsx')));
 }
});
test('shared independent partner source requires no legacy confirmation or B/L container matching',async()=>{
 const f=fixture();partner(f.bills[0]);f.tx.seaBillFile.findMany=async()=>[{filename:f.bills[0].files[0].filename,bill:{id:'b2',billNumber:'BL2'}}];
 let data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].sourceType,'PARTNER_PL');assert.doesNotMatch(data.warnings.join(' '),/bersama|dipetakan/);
 f.bills[0].registerData.partnerPackingDocument.groups[0].containerNumber='UNRELATED';signDocument(f.bills[0]);data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].number,'UNRELATED');assert.equal(data.records[0].rows[0].quantity,7);
});
test('partner recipients and cargo cannot be forged or switched to manual by client edits',async()=>{
 const f=fixture();partner(f.bills[0]);const data=(await service.read(f.tx,f.body)).data;
 for(const edit of [{description:'FORGED'},{quantity:500},{unit:'BOX'},{sourceType:'BL_MANUAL'},{sourceType:'RECEIVING_REPORT'}]){f.body.config.rows=[{key:'b1:PL:0',...edit}];await assert.rejects(service.read(f.tx,f.body),e=>e.status===409);}
 f.body.config.rows=[{key:'b1:PL:0',recipients:[{name:'FORGED'}],sources:[]}];const row=(await service.read(f.tx,f.body)).data.records[0].rows[0];assert.deepEqual(row.recipients,data.records[0].rows[0].recipients);assert.deepEqual(row.sources,data.records[0].rows[0].sources);
});
test('BL aggregate needs one container and explicit unit; receiving actuals and internal PL are never planned cargo',async()=>{
 const f=fixture();f.bills[0].registerData.receivingReport={status:'CONFIRMED',groups:[{summaryPackages:555,packageUnit:'SAK'}]};f.bills[0].registerData.internalPackingList={sourceType:'RECEIVING_REPORT'};let data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].quantity,null);
 f.bills[0].registerData.register={packageUnit:'SAK'};data=(await service.read(f.tx,f.body)).data;assert.equal(data.records[0].rows[0].quantity,999);assert.equal(data.records[0].rows[0].unit,'SAK');
 f.bills[0].containers.push({number:'EXTRA'});f.bills[0].registerData.containers.push({number:'EXTRA'});data=(await service.read(f.tx,f.body)).data;assert(data.records[0].rows.every(r=>r.quantity===null));
});
test('missing manual package counts preserve known container identities and only explain real multi-container BL totals',async()=>{
 const cases=[
  {count:1,packages:null,unit:null},
  {count:1,packages:120,unit:null},
  {count:1,packages:null,unit:'SAK'},
  {count:6,packages:null,unit:null},
  {count:6,packages:120,unit:null},
  {count:6,packages:120,unit:'SAK'},
  {count:6,packages:0,unit:'SAK'},
  {count:1,packages:120,unit:'SAK',expected:120},
  {count:1,packages:0,unit:'SAK',expected:0},
  {count:6,packages:120,unit:'SAK',manual:0,expected:0},
 ];
 for(const scenario of cases){
  const f=fixture(),bill=f.bills[0];f.body.selection=[f.body.selection[0]];
  bill.packages=scenario.packages;bill.registerData.register={packageUnit:scenario.unit};
  bill.containers=Array.from({length:scenario.count},(_,i)=>({number:'CONT'+(i+1),seal:'SEAL'+i}));bill.registerData.containers=structuredClone(bill.containers);
  if(Object.hasOwn(scenario,'manual'))f.body.config.rows=bill.containers.map(c=>({key:bill.id+':'+c.number,quantity:scenario.manual,unit:'BOX'}));
  const {data}=await service.read(f.tx,f.body),rows=data.records[0].rows;
  assert.equal(data.containerCount,scenario.count);assert.deepEqual(rows.map(r=>r.number),bill.containers.map(c=>c.number));assert.deepEqual(rows.map(r=>r.seal),bill.containers.map(c=>c.seal));
  for(const row of rows){
   assert.equal(row.quantity,scenario.expected??null);assert.equal(row.unit,Object.hasOwn(scenario,'manual')?'BOX':scenario.unit);assert.equal(row.sources[0].declaredPackages,scenario.packages);
   assert.deepEqual(row.sourceWarnings,[],'Missing optional package data is blank, not a warning');
   assert.doesNotMatch(row.sourceWarnings.join(' '),/(?:jumlah|total) kontainer.*(?:belum|tidak) diketahui/i);
  }
 }
});
test('different partner units do not collapse to a misleading container total',async()=>{
 const f=fixture();partner(f.bills[0]);const g=f.bills[0].registerData.partnerPackingDocument.groups[0];g.items.push({id:'i2',description:'Boxes',packages:3,packageUnit:'BOX'});signDocument(f.bills[0]);const row=(await service.read(f.tx,f.body)).data.records[0].rows[0];assert.equal(row.quantity,null);assert.equal(row.unit,null);assert.deepEqual(row.sources[0].groups[0].items.map(i=>[i.packages,i.packageUnit]),[[7,'SAK'],[3,'BOX']]);assert.match(row.description,/7 SAK/);assert.match(row.description,/3 BOX/);
});
test('confirmed partner package warnings never describe the known container count as unknown',async()=>{
 for(const count of [1,6])for(const kind of ['mixed','unknown','zero']){
  const f=fixture(),bill=f.bills[0];partner(bill);f.body.selection=[f.body.selection[0]];f.body.outputScope='BILL';
  bill.containers=Array.from({length:count},(_,i)=>({number:'CONT'+(i+1),seal:'BL-SEAL'}));bill.registerData.containers=structuredClone(bill.containers);
  const packing=bill.registerData.partnerPackingDocument,g=packing.groups[0];
  packing.groups=Array.from({length:count},(_,i)=>({...structuredClone(g),id:'other'+i,containerNumber:'CONT'+(i+1)}));packing.groups[0]=g;
  if(kind==='mixed')g.items.push({id:'i2',description:'Boxes',packages:3,packageUnit:'BOX'});
  if(kind==='unknown')Object.assign(g,{dataLevel:'SUMMARY',summaryPackages:12,goodsSummary:'Cargo',packageUnit:null,items:[]});
  if(kind==='zero')g.items[0].packages=0;
  if(kind==='unknown'){packing.status='PARTIAL';packing.issues=['Satuan belum terbaca'];}signDocument(bill);
  const {data}=await service.read(f.tx,f.body),row=data.records[0].rows[0];
  assert.equal(data.containerCount,count);assert.deepEqual(data.records[0].rows.map(r=>r.number),bill.containers.map(c=>c.number));assert.equal(row.sourceType,'PARTNER_PL');
  assert.equal(row.quantity,kind==='zero'?0:null);assert.equal(row.unit,kind==='zero'?'SAK':null);
  assert.deepEqual(row.recipients.map(r=>r.quantity),kind==='zero'?[0]:[null]);
  assert.deepEqual(row.sourceWarnings,packing.issues,'Missing source data stays explicit, never fabricated');
  assert.doesNotMatch(data.warnings.join(' '),/(?:jumlah|total) kontainer.*(?:belum|tidak) diketahui/i);
 }
});
test('same physical container across BLs retains each identity and exposes conflicting seals',async()=>{
 const f=fixture();f.bills[1].containers[0]={number:'CONT1',seal:'OTHER'};f.bills[1].registerData.containers[0]={number:'CONT1',seal:'OTHER'};const {data}=await service.read(f.tx,f.body);assert.match(data.warnings.join(' '),/Konflik segel/);assert.equal(data.records[0].rows[0].seal,'BL-SEAL');assert.equal(data.records[1].rows[0].seal,'OTHER');assert.equal(data.groups.length,1);
});
test('long recipient output uses continuation rows with sufficient height and never drops the last recipient',async()=>{
 const f=fixture();f.bills[0].registerData.manualPacking={status:'CONFIRMED',basis:'Explicit saved recipient evidence',sourceFileIds:[],groups:Array.from({length:80},(_,i)=>({id:'g'+i,containerNumber:'CONT1',recipientName:'Recipient '+i,items:[{id:'item'+i,description:'Rice',packages:7,packageUnit:'SAK'}]}))};const {data}=await service.read(f.tx,f.body);const book=await service.workbook(data),sheet=book.getWorksheet('Packing List Kapal');assert.match(JSON.stringify(sheet.getSheetValues()),/Recipient 79/);
 sheet.eachRow(row=>{for(const index of [3,7]){const value=row.getCell(index).value;if(typeof value==='string'&&value.includes('Recipient '))assert(row.height>=value.split('\n').length*14+12);}});
});
test('master voyage period lookup rejects a mismatched journey period when register does not include voyage relation',async()=>{
 const f=fixture();for(const bill of f.bills)bill.voyageId='voyage';f.tx.voyage={findUnique:async()=>({id:'voyage',period:'2025-11'})};await assert.rejects(service.read(f.tx,f.body),/periode/i);
});
test('journey scope metadata is snapshotted and changing its period invalidates reviewed output',async()=>{
 const f=fixture();const {data}=await service.read(f.tx,f.body);assert.equal(data.period,'2026-11');f.journey.period='2026-12';await assert.rejects(service.save(f.tx,{id:'admin'},{selection:f.body.selection,confirmed:true,fingerprint:data.fingerprint},{filename:'no.xlsx'},data),e=>e.status===409);assert.equal(f.logs.length,0);
});
test('ambiguous canonical container aliases in manual BL cannot allocate the same source twice',async()=>{
 const f=fixture();f.bills[0].containers.push({number:'CONT-1'});f.bills[0].registerData.containers.push({number:'CONT-1'});await assert.rejects(service.read(f.tx,f.body),/duplikat/i);
});
test('operations HTTP preview and save return a real mixed-source workbook and readable historical snapshot',async()=>{
 const express=require('express'),prisma=require('../src/prisma'),fs=require('node:fs/promises'),files=require('../src/services/jobFiles'),ExcelJS=require('exceljs'),f=fixture();partner(f.bills[0]);f.bills[1].registerData.register={packageUnit:'SAK'};f.tx.seaBillFile.findMany=async()=>[];f.tx.seaBillCargo={findMany:async()=>[]};const restore=[];
 for(const [model,methods] of Object.entries(f.tx))for(const [method,fn] of Object.entries(methods)){const original=prisma[model][method];restore.push(()=>prisma[model][method]=original);prisma[model][method]=fn;}
 const originalTransaction=prisma.$transaction;prisma.$transaction=async work=>work(prisma);restore.push(()=>prisma.$transaction=originalTransaction);
 const app=express();app.use(express.json());app.use((req,res,next)=>{if(req.headers['x-test-role'])req.user={id:'admin',role:req.headers['x-test-role']};next();});app.use('/operations',require('../src/routes/operations'));app.use((error,req,res,next)=>res.status(error.status||500).json({message:error.message}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const root=`http://127.0.0.1:${server.address().port}/operations/voyage-packing`,headers={'Content-Type':'application/json','x-test-role':'ADMIN'};
 try{
  assert.equal((await fetch(root+'/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(f.body)})).status,401);
  const preview=await fetch(root+'/preview',{method:'POST',headers,body:JSON.stringify(f.body)});const data=await preview.json();assert.equal(preview.status,200,JSON.stringify(data));assert.equal(data.records[0].rows[0].sourceType,'PARTNER_PL');
  const response=await fetch(root,{method:'POST',headers,body:JSON.stringify({...f.body,config:service.configOf(data),fingerprint:data.fingerprint,confirmed:true})});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/spreadsheetml/);const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await response.arrayBuffer()));assert(book.getWorksheet('Packing List Kapal'));
  const filename=f.journey.data.voyagePacking.filename;assert((await fs.stat(files.filePath(filename))).size>1000);const recap=f.bills[0].files.find(f=>f.category===service.CATEGORY),snapshot=await fetch(root+'/b1/'+recap.id,{headers});assert.equal(snapshot.status,200);assert.equal((await snapshot.json()).records[0].rows[0].recipients[0].name,'Shop A');
 }finally{await new Promise(r=>server.close(r));for(const fn of restore.reverse())fn();for(const filename of new Set(f.bills.flatMap(b=>b.files.filter(f=>f.category===service.CATEGORY).map(f=>f.filename))))await files.removeFile(filename);}
});
