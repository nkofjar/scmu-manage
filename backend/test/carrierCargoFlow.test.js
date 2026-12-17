const test=require('node:test'),assert=require('node:assert/strict');
const register=require('../src/services/blRegister'),packing=require('../src/services/voyagePacking');
const {attachPartner}=require('./helpers/voyagePartnerDocumentFixture');
// Current final output requires explicit package facts. Keep the raw carrier
// fixture incomplete so it still proves that source weights are never allocated.
function finalInput(data) {
 return {selection:data.selection,config:{number:data.number,records:data.records.map(r=>({billId:r.billId,recipient:r.recipient||'Fixture recipient'})),rows:data.records.flatMap(r=>r.rows.map(row=>({key:row.key,description:row.description||'Fixture print cargo',quantity:3,unit:'BOX'})))}};
}
test('confirmed single import and explicit reread retain omitted parser cargo while reviewed values win',async()=>{
 for(const reread of [false,true])for(const reviewed of [false,true]){
  const f=fixture(),imports=require('../src/services/blImports');
  f.tx.seaBillCargo.deleteMany=async()=>({count:0});
  const created=reread?await register.create(f.tx,f.user,{...f.body,cargoGroups:[]}):null;
  if(reread)f.state.bills[0].files.push({id:'source-file',filename:'source.pdf',category:'FINAL'});
  f.state.sessions.push({id:'single',createdById:f.user.id,expiresAt:new Date(Date.now()+60000),filename:'source.pdf',originalName:'Source.pdf',mimeType:'application/pdf',size:100,hash:'synthetic',extracted:{parser:'TEMAS_V1',fields:{cargoGroups:[group()],grossWeightKg:'61250.000'},...(reread?{sourceBillId:created.id,sourceFileId:'source-file'}:{})}});
  f.tx.bLImportSession.delete=async({where})=>{f.state.sessions=f.state.sessions.filter(s=>s.id!==where.id);};
  const body={...f.body,importSessionId:'single',importConfirmed:true,importCategory:'FINAL',...(created?{version:created.version}:{})};
  if(reviewed){body.cargoGroups=[];body.grossWeightKg='12.000';}else delete body.cargoGroups;
  const result=await imports.save(f.tx,f.user,created?.id,body),fresh=register.present(await register.get(f.tx,result.id));
  assert.deepEqual(fresh.cargoGroups,reviewed?[]:[group()]);assert.equal(Number(fresh.grossWeightKg),reviewed?12:61250);assert.equal(f.state.sessions.length,0);
 }
});
test('batch create retains parser cargo and gross kg without new inputs and honors reviewed explicit values',async()=>{
 const batch=require('../src/services/documentBatch');
 for(const reviewed of [null,{cargoGroups:[],grossWeightKg:'12.000'}]){
  const f=fixture(),originalFields={...f.body,grossWeightKg:'61250.000'};
  f.state.sessions.push({id:'session',createdById:f.user.id,expiresAt:new Date(Date.now()+60000),mimeType:'application/pdf',filename:'source.pdf',originalName:'Source.pdf',size:100,hash:'synthetic',extracted:{batch:true,parser:'TEMAS_V1',fields:originalFields}});
  const findMany=f.tx.seaBill.findMany;f.tx.seaBill.findMany=async query=>query.where?.AND?[]:findMany(query);
  const fields={...f.body,...reviewed};if(!reviewed)delete fields.cargoGroups;
  const result=await batch.commit(f.tx,f.user,{sessionId:'session',documentType:'BILL_OF_LADING',action:'CREATE',confirmed:true,fields});
  const fresh=register.present(await register.get(f.tx,result.billIds[0]));
  assert.deepEqual(fresh.cargoGroups,reviewed?[]:[group()]);assert.equal(Number(fresh.grossWeightKg),reviewed?12:61250);
 }
});
test('packing preserves group evidence once per BL and raw row weight without distributing group weight',async()=>{
 const f=fixture(),created=await register.create(f.tx,f.user,f.body),body={selection:[{id:created.id,version:created.version}]};
 Object.assign(f.state.bills[0].registerData.containers[0],{sourceType:'20FG',sourceWeight:'27.9',sourceWeightUnit:null,sourceWeightBasis:'PRINTED'});
 delete f.state.bills[0].registerData.containers[0].containerType;
 const {data}=await packing.read(f.tx,body);
 assert.deepEqual(data.records[0].cargoGroups,[group()]);assert.deepEqual(data.groups[0].cargoGroups,[group()]);
 const [a,b]=data.records[0].rows;assert.equal(a.containerType,'20FG');assert.equal(a.sourceWeight,'27.9');assert.equal(a.sourceWeightUnit,null);assert.equal(a.sourceWeightBasis,'PRINTED');assert.equal(a.quantity,null);assert.equal(b.quantity,null);assert(!Object.hasOwn(b,'sourceWeight'));
 const final=finalInput(data),ready=(await packing.read(f.tx,final,{allowDraft:true})).data;
 const snapshot=await packing.save(f.tx,f.user,{...final,confirmed:true,fingerprint:ready.fingerprint},{filename:'synthetic.xlsx'},ready);
 assert.deepEqual(snapshot.records[0].cargoGroups,[group()]);const file=f.state.bills[0].files.find(f=>f.filename==='synthetic.xlsx');assert.deepEqual((await packing.savedSnapshot(f.tx,created.id,file.id)).records[0].rows[0].sourceWeight,'27.9');
});
test('Tanto BL seal conflicts stay actionable separately from independent partner precedence and weights',async()=>{
 const f=fixture();f.body.containers=[{number:'BOX1',seal:'R000123',sourceType:"20' ST",goodsDescription:'BERAS (SEAL : 000456)',sourceWeight:'27.9',sourceWeightUnit:null}];delete f.body.cargoGroups;
 const created=await register.create(f.tx,f.user,f.body),bill=f.state.bills[0],body={selection:[{id:created.id,version:created.version}]};
 const fallback=(await packing.read(f.tx,body)).data,blRow=fallback.records[0].rows[0];
 assert.equal(blRow.sourceType,'BL_MANUAL');assert.equal(blRow.sourceWeight,'27.9');assert.equal(blRow.sourceWeightUnit,null);assert.equal(blRow.seal,'R000123');
 assert.match(blRow.sourceWarnings.join(' '),/segel/i);assert.match(fallback.warnings.join(' '),/R000123.*000456/);assert.match(fallback.warnings.join(' '),/periksa/i);
 const blBook=await packing.workbook(fallback);assert.match(JSON.stringify(blBook.getWorksheet('Packing List Kapal').getSheetValues()),/000456/);const details=JSON.stringify(blBook.getWorksheet('Sumber B-L').getSheetValues());assert.match(details,/27.9/);assert.match(details,/BILL_OF_LADING/);
 const document=attachPartner(bill,{sourceHeader:{senderName:'Partner sender',billNumber:'PARTNER-OTHER',vesselName:'OTHER SHIP',voyageNumber:'OTHER'},groups:[{id:'partner-group',containerNumber:'PARTNER-BOX',sealNumber:'PL-SEAL',recipientName:'Shop',dataLevel:'SUMMARY',summaryPackages:4,packageUnit:'BOX',goodsSummary:'Partner cargo',items:[]}]});
 const {data}=await packing.read(f.tx,body);assert.equal(data.records[0].rows.length,1);
 const row=data.records[0].rows[0];assert.equal(row.sourceType,'PARTNER_PL');assert.equal(row.number,'PARTNER-BOX');assert.equal(row.seal,'PL-SEAL');assert.equal(row.description,'Partner cargo');assert.equal(row.quantity,4);assert.equal(row.unit,'BOX');
 for(const key of ['sourceWeight','sourceWeightUnit','sourceWeightBasis','blSourceWeight'])assert(!Object.hasOwn(row,key));
 assert.equal(row.sources[0].sourceHash,document.sourceHash);assert.equal(row.sources[0].id,document.sourceFileId);assert.deepEqual(row.sources[0].groups,document.groups);
 assert.doesNotMatch([...row.sourceWarnings,...data.warnings].join(' '),/R000123|000456|Konflik segel/);
 const book=await packing.workbook(data),printed=JSON.stringify(book.getWorksheet('Packing List Kapal').getSheetValues());assert.match(printed,/Partner cargo/);assert.match(printed,/PL-SEAL/);assert.doesNotMatch(printed,/27\.9|R000123|000456/);
 assert.equal(bill.registerData.containers[0].sourceWeight,'27.9');assert.equal(bill.registerData.containers[0].seal,'R000123');
});
test('publication signature covers cargo groups and raw per-container weights even without a version change',async()=>{
 for(const change of [bill=>bill.registerData.cargoGroups[0].sourceWeight='60000',bill=>bill.registerData.containers[0].sourceWeight='9',bill=>bill.registerData.containers[0].sourceWeightUnit='KG',bill=>bill.registerData.containers[0].sourceWeightBasis='GROSS']){
  const f=fixture(),created=await register.create(f.tx,f.user,f.body),bill=f.state.bills[0];
  bill.journeyId='journey';const journey={id:'journey',number:'TEST',vesselName:bill.vesselName,voyageNumber:bill.voyageNumber,bills:[bill],data:{}};
  f.tx.shippingJourney={findUnique:async()=>journey,update:async({data})=>Object.assign(journey,data)};
  const body={selection:[{id:created.id,version:created.version}]},data=(await packing.read(f.tx,body)).data;
  const final=finalInput(data),ready=(await packing.read(f.tx,final,{allowDraft:true})).data;
  await packing.save(f.tx,f.user,{...final,confirmed:true,fingerprint:ready.fingerprint},{filename:'signature.xlsx'},ready);assert.equal(packing.outputStatus(journey).outputStatus,'SAVED');
  change(bill);assert.equal(packing.outputStatus(journey).outputStatus,'CHANGED');
 }
});
test('workbook roundtrip shows row weight raw and each BL group total once, with auditable detail',async()=>{
 const ExcelJS=require('exceljs'),f=fixture();f.body.containers[0]={...f.body.containers[0],sourceWeight:'27.9',sourceWeightUnit:null,sourceWeightBasis:'PRINTED'};
 const created=await register.create(f.tx,f.user,f.body),{data}=await packing.read(f.tx,{selection:[{id:created.id,version:created.version}]});
 const output=await packing.workbook(data),book=new ExcelJS.Workbook();await book.xlsx.load(await output.xlsx.writeBuffer());
 const sheet=book.getWorksheet('Packing List Kapal'),values=[];sheet.eachRow(row=>row.eachCell(cell=>{if(cell.isMerged&&cell.master.address!==cell.address)return;if(typeof cell.value==='string')values.push(cell.value);}));
 const printed=values.join('\n').replace(/\n/g,'');assert.equal(printed.split('61250.0000').length-1,1);assert.match(printed,/61250.0000 KG/);assert.match(printed,/Berat sumber: 27.9 \(satuan tidak tercantum\)/);assert.doesNotMatch(printed,/27.9 KG/);assert.match(printed,/B\/L BL-CARGO/);
 const detail=book.getWorksheet('Sumber B-L'),headers=detail.getRow(1).values;
 for(const [header,value]of [['Berat sumber','27.9'],['Satuan berat sumber',null],['Dasar berat sumber','PRINTED'],['Tipe kontainer sumber','20FG']]){assert(headers.includes(header));assert.equal(detail.getRow(2).getCell(headers.indexOf(header)).value,value);}
 const cargo=book.getWorksheet('Kelompok muatan B-L');assert(cargo);assert.equal(cargo.rowCount,2);assert.match(JSON.stringify(cargo.getSheetValues()),/SUGGESTED/);assert.match(JSON.stringify(cargo.getSheetValues()),/61250.0000/);
});
test('group and row weight changes after preview reject save before publication writes',async()=>{
 for(const change of [bill=>bill.registerData.cargoGroups[0].description='Changed',bill=>bill.registerData.containers[0].sourceWeight='100']){
  const f=fixture(),created=await register.create(f.tx,f.user,f.body),body={selection:[{id:created.id,version:created.version}]},data=(await packing.read(f.tx,body)).data,logs=f.state.logs.length;
  change(f.state.bills[0]);await assert.rejects(packing.save(f.tx,f.user,{...body,confirmed:true,fingerprint:data.fingerprint},{filename:'never-written.xlsx'},data),e=>e.status===409);assert.equal(f.state.logs.length,logs);assert.equal(f.state.bills[0].files.length,0);
 }
});
test('legacy packing reads do not acquire absent cargo group or row weight properties',async()=>{
 const f=fixture();delete f.body.cargoGroups;const created=await register.create(f.tx,f.user,f.body),{data}=await packing.read(f.tx,{selection:[{id:created.id,version:created.version}]});
 assert(!Object.hasOwn(data.records[0],'cargoGroups'));assert(!Object.hasOwn(data.groups[0],'cargoGroups'));
 for(const row of data.records[0].rows)for(const key of ['sourceWeight','sourceWeightUnit','sourceWeightBasis'])assert(!Object.hasOwn(row,key));
});
test('explicit cargo acceptance persists server provenance through create unrelated edit and fresh read; revoke removes it',async()=>{
 const f=fixture(),created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true,cargoMappingAcceptance:{basis:'forged',acceptedById:'attacker',acceptedAt:'2000-01-01'}});
 const accepted=created.cargoMappingAcceptance;assert(accepted);assert.equal(accepted.acceptedById,f.user.id);assert(Number.isFinite(Date.parse(accepted.acceptedAt)));assert.notEqual(accepted.basis,'forged');assert.deepEqual(created.cargoGroups,[group()]);
 assert.deepEqual(f.state.bills[0].registerData.cargoMappingAcceptance,accepted);
 const edited=await register.update(f.tx,f.user,created.id,{version:created.version,notes:'Unrelated',cargoMappingAcceptance:{basis:'forged',acceptedById:'attacker'}});
 assert.deepEqual(edited.cargoMappingAcceptance,accepted);assert.deepEqual(register.present(await register.get(f.tx,created.id)).cargoMappingAcceptance,accepted);
 const revoked=await register.update(f.tx,f.user,created.id,{version:edited.version,cargoMappingAccepted:false,cargoMappingAcceptance:accepted});
 assert(!Object.hasOwn(revoked,'cargoMappingAcceptance'));assert(!Object.hasOwn(f.state.bills[0].registerData,'cargoMappingAcceptance'));
});
test('acceptance rejects forged commands ambiguous unknown direct cargo and non TEMAS carriers without writes',async()=>{
 for(const change of [b=>b.cargoMappingAccepted='true',b=>b.cargoMappingAccepted=1,b=>b.cargoMappingAccepted=null,b=>b.cargoGroups=[],b=>b.cargoGroups=[group(),group({id:'cargo-2'})],b=>b.cargoGroups=[group({containerType:'UNKNOWN'})],b=>b.cargoGroups=[group({containerCount:1})],b=>b.containers[0].goodsDescription='Direct cargo',b=>b.containers[0].sourceWeight='0',b=>b.carrierName='TANTO',b=>b.carrierName='SPIL',b=>b.carrierName='NOT TEMAS']){
  const f=fixture(),body={...f.body,cargoMappingAccepted:true};change(body);await assert.rejects(register.create(f.tx,f.user,body),e=>e.status===422);assert.equal(f.state.bills.length,0);
 }
 const f=fixture(),forged={basis:'client',acceptedById:'client',acceptedAt:new Date().toISOString()};
 const created=await register.create(f.tx,f.user,{...f.body,cargoMappingAcceptance:forged,cargoGroups:[group({accepted:true,acceptedById:'client',mappingAcceptance:forged})]});
 assert(!Object.hasOwn(created,'cargoMappingAcceptance'));assert.deepEqual(created.cargoGroups,[group()]);
 assert(!Object.hasOwn(register.normalize({...f.body,cargoMappingAccepted:true}),'cargoMappingAcceptance'));
 const accepted=await register.update(f.tx,f.user,created.id,{version:created.version,cargoMappingAccepted:true});assert(accepted.cargoMappingAcceptance);
});
test('acceptance invalidates after any source group or container identity type seal change but not unrelated operations',async()=>{
 for(const change of [b=>b.cargoGroups[0].description='Changed',b=>b.cargoGroups[0].sourceWeight='1',b=>b.cargoGroups[0].sourceWeightUnit=null,b=>b.cargoGroups[0].containerCount=1,b=>b.cargoGroups[0].id='changed',b=>b.cargoGroups[0].containerType='40HC',b=>b.containers[0].number='NEW',b=>b.containers[0].seal='NEW',b=>b.containers[0].containerType='20GP',b=>b.containers[0].goodsDescription='Direct',b=>b.containers[0].sourceWeight='0',b=>b.carrierName='SPIL']){
  const f=fixture(),created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true}),body=structuredClone(f.body);change(body);
  const updated=await register.update(f.tx,f.user,created.id,{...body,version:created.version,cargoMappingAcceptance:created.cargoMappingAcceptance});assert(!Object.hasOwn(updated,'cargoMappingAcceptance'));assert(!Object.hasOwn(f.state.bills[0].registerData,'cargoMappingAcceptance'));
 }
 const f=fixture(),created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true});
 const updated=await register.update(f.tx,f.user,created.id,{version:created.version,containers:f.body.containers.map(c=>({...c,status:'READY'}))});assert.deepEqual(updated.cargoMappingAcceptance,created.cargoMappingAcceptance);
 const bill=f.state.bills[0];bill.registerData.cargoGroups[0].description='Changed outside register';assert(!Object.hasOwn(register.present(bill),'cargoMappingAcceptance'));assert.equal(bill.registerData.cargoMappingAcceptance.basis,created.cargoMappingAcceptance.basis);
});
test('accepted mapping supplies packing descriptions never group row weights and persists acceptance through snapshot reload',async()=>{
 for(const count of [1,2]){
  const f=fixture();f.body.containers=f.body.containers.slice(0,count);f.body.cargoGroups=[group({containerCount:count,containerNumbers:f.body.containers.map(c=>c.number)})];
  const created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true}),body={selection:[{id:created.id,version:created.version}]},data=(await packing.read(f.tx,body)).data;
  assert.deepEqual(data.records[0].cargoMappingAcceptance,created.cargoMappingAcceptance);assert.deepEqual(data.groups[0].cargoMappingAcceptance,created.cargoMappingAcceptance);
  for(const row of data.records[0].rows){assert.equal(row.description,'AMDK');assert.equal(row.cargoMappingGroupId,'cargo-1');assert.equal(row.sourceType,'BL_MANUAL');assert(!Object.hasOwn(row,'sourceWeight'));assert.equal(row.quantity,null);}
  const final=finalInput(data),ready=(await packing.read(f.tx,final,{allowDraft:true})).data;
  const snapshot=await packing.save(f.tx,f.user,{...final,confirmed:true,fingerprint:ready.fingerprint},{filename:'accepted.xlsx'},ready),file=f.state.bills[0].files.find(f=>f.filename==='accepted.xlsx');
  assert.deepEqual(snapshot.records[0].cargoMappingAcceptance,created.cargoMappingAcceptance);assert.deepEqual((await packing.savedSnapshot(f.tx,created.id,file.id)).groups[0].cargoMappingAcceptance,created.cargoMappingAcceptance);
 }
 const f=fixture(),created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true}),bill=f.state.bills[0];
 const document=attachPartner(bill,{groups:[{id:'partner-group',containerNumber:'PARTNER-BOX',sealNumber:'PL-SEAL',recipientName:'Shop',dataLevel:'SUMMARY',summaryPackages:4,packageUnit:'BOX',goodsSummary:'Partner cargo',items:[]}]});
 const data=(await packing.read(f.tx,{selection:[{id:created.id,version:created.version}]})).data;
 assert.equal(data.records[0].rows.length,1);assert.equal(data.groups.flatMap(g=>g.rows).length,1);
 const row=data.records[0].rows[0];assert.equal(row.sourceType,'PARTNER_PL');assert.equal(row.number,'PARTNER-BOX');assert.equal(row.seal,'PL-SEAL');assert.equal(row.description,'Partner cargo');assert.equal(row.quantity,4);assert.equal(row.unit,'BOX');
 assert.equal(row.sources[0].sourceHash,document.sourceHash);assert.deepEqual(row.sources[0].groups,document.groups);
 for(const key of ['cargoMappingGroupId','sourceWeight','sourceWeightUnit','sourceWeightBasis','blSourceWeight'])assert(!Object.hasOwn(row,key));
 assert(data.records[0].rows.every(r=>r.sourceType==='PARTNER_PL'&&r.description!=='AMDK'));
 assert.deepEqual(bill.registerData.cargoGroups,[group()]);assert.deepEqual(bill.registerData.cargoMappingAcceptance,created.cargoMappingAcceptance);
});
test('merged matching BLs retain separate accepted audits and full group weights through saved snapshot and workbook',async()=>{
 const f=fixture();
 for(let n=1;n<=2;n++)await register.create(f.tx,{...f.user,id:'admin'+n},{...f.body,billNumber:'BL-MERGE-'+n,shipperName:'SENDER',consigneeName:'RECIPIENT',cargoMappingAccepted:true});
 const selection=f.state.bills.map(b=>({id:b.id,version:b.version})),{data}=await packing.read(f.tx,{selection,config:{number:'MERGED'}});
 assert.equal(data.groups.length,1);assert.equal(data.groups[0].rows.length,4);assert(!Object.hasOwn(data.groups[0],'cargoMappingAcceptance'));assert(!Object.hasOwn(data.groups[0],'cargoGroups'));
 assert.deepEqual(data.records.map(r=>r.cargoMappingAcceptance.acceptedById),['admin1','admin2']);assert(data.groups[0].rows.every(r=>r.description==='AMDK'&&!Object.hasOwn(r,'sourceWeight')));
 const final=finalInput(data),ready=(await packing.read(f.tx,final,{allowDraft:true})).data;
 const saved=await packing.save(f.tx,f.user,{...final,confirmed:true,fingerprint:ready.fingerprint},{filename:'merged-accepted.xlsx'},ready);
 for(const bill of f.state.bills){const file=bill.files[0];assert.deepEqual(await packing.savedSnapshot(f.tx,bill.id,file.id),saved);}
 const book=new(require('exceljs').Workbook)();await book.xlsx.load(await(await packing.workbook(saved)).xlsx.writeBuffer());
 const cargo=book.getWorksheet('Kelompok muatan B-L');assert.equal(cargo.rowCount,3);assert.deepEqual([2,3].map(n=>cargo.getRow(n).getCell(11).value),['admin1','admin2']);assert.deepEqual([2,3].map(n=>cargo.getRow(n).getCell(6).value),['61250.0000','61250.0000']);
});
test('batch forwards explicit acceptance and trusted TEMAS parser supports saved carrier absence without trusting echoed parser metadata',async()=>{
 const batch=require('../src/services/documentBatch'),f=fixture();
 f.state.sessions.push({id:'accept-session',createdById:f.user.id,expiresAt:new Date(Date.now()+60000),mimeType:'application/pdf',filename:'accept-source.pdf',originalName:'Source.pdf',size:100,hash:'synthetic',extracted:{batch:true,parser:'TEMAS_V1',fields:f.body}});
 const findMany=f.tx.seaBill.findMany;f.tx.seaBill.findMany=async query=>query.where?.AND?[]:findMany(query);
 const result=await batch.commit(f.tx,f.user,{sessionId:'accept-session',documentType:'BILL_OF_LADING',action:'CREATE',confirmed:true,fields:{...f.body,cargoMappingAccepted:true,cargoMappingAcceptance:{basis:'forged',acceptedById:'attacker'}}});
 const fresh=register.present(await register.get(f.tx,result.billIds[0]));assert(fresh.cargoMappingAcceptance);assert.equal(fresh.cargoMappingAcceptance.acceptedById,f.user.id);
 const empty=fixture();delete empty.body.carrierName;
 await assert.rejects(register.create(empty.tx,empty.user,{...empty.body,cargoMappingAccepted:true,blSourceData:{parser:'TEMAS_V1'}}),e=>e.status===422);
 const created=await register.create(empty.tx,empty.user,empty.body);empty.state.bills[0].registerData.blSourceData={parser:'TEMAS_V1'};
 const updated=await register.update(empty.tx,empty.user,created.id,{version:created.version,cargoMappingAccepted:true});assert(updated.cargoMappingAcceptance);assert(register.present(await register.get(empty.tx,created.id)).cargoMappingAcceptance);
});
test('accepted workbook roundtrip labels admin acceptance candidate references and server provenance without duplicating group weight',async()=>{
 const ExcelJS=require('exceljs'),f=fixture(),created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true}),data=(await packing.read(f.tx,{selection:[{id:created.id,version:created.version}]})).data;
 const book=new ExcelJS.Workbook();await book.xlsx.load(await(await packing.workbook(data)).xlsx.writeBuffer());
 const printed=[],sheet=book.getWorksheet('Packing List Kapal');sheet.eachRow(row=>row.eachCell(cell=>{if(!cell.isMerged||cell.master.address===cell.address)if(typeof cell.value==='string')printed.push(cell.value);}));
 const text=printed.join('\n').replace(/\n/g,'');assert.match(text,/Pencocokan diterima admin/);assert.match(text,/BOX1.*BOX2/);assert.equal(text.split('61250.0000').length-1,1);assert.doesNotMatch(text,/bukan alokasi per kontainer/);
 const cargo=book.getWorksheet('Kelompok muatan B-L'),headers=cargo.getRow(1).values;
 for(const [header,value]of [['Dasar penerimaan',created.cargoMappingAcceptance.basis],['Diterima oleh',f.user.id],['Diterima pada',created.cargoMappingAcceptance.acceptedAt]]){assert(headers.includes(header));assert.equal(cargo.getRow(2).getCell(headers.indexOf(header)).value,value);}
 assert.equal(cargo.getRow(2).getCell(9).value,'SUGGESTED');
});
test('publication signature and preview save detect acceptance provenance changes even when row descriptions and versions stay equal',async()=>{
 for(const change of [b=>delete b.registerData.cargoMappingAcceptance,b=>b.registerData.cargoMappingAcceptance.acceptedAt='2020-01-01T00:00:00.000Z',b=>b.registerData.cargoMappingAcceptance.acceptedById='other']){
  const f=fixture(),created=await register.create(f.tx,f.user,{...f.body,cargoMappingAccepted:true}),bill=f.state.bills[0];bill.journeyId='journey';
  const journey={id:'journey',number:'TEST',vesselName:bill.vesselName,voyageNumber:bill.voyageNumber,bills:[bill],data:{}};f.tx.shippingJourney={findUnique:async()=>journey,update:async({data})=>Object.assign(journey,data)};
  const body={selection:[{id:created.id,version:created.version}]},data=(await packing.read(f.tx,body)).data;
  const final=finalInput(data),ready=(await packing.read(f.tx,final,{allowDraft:true})).data;
  await packing.save(f.tx,f.user,{...final,confirmed:true,fingerprint:ready.fingerprint},{filename:'accepted-signature.xlsx'},ready);assert.equal(packing.outputStatus(journey).outputStatus,'SAVED');
  const previewBody={...final,selection:[{id:bill.id,version:bill.version}]},preview=(await packing.read(f.tx,previewBody,{allowDraft:true})).data;change(bill);assert.equal(packing.outputStatus(journey).outputStatus,'CHANGED');
  const files=bill.files.length;await assert.rejects(packing.save(f.tx,f.user,{...previewBody,confirmed:true,fingerprint:preview.fingerprint},{filename:'no-write.xlsx'},preview),e=>e.status===409);assert.equal(bill.files.length,files);
 }
});
const group=(extra={})=>({id:'cargo-1',containerType:'20FG',containerCount:2,description:'AMDK',sourceWeight:'61250.0000',sourceWeightUnit:'KG',containerNumbers:['BOX1','BOX2'],mappingStatus:'SUGGESTED',...extra});
function fixture(){
 const state={jobs:[],shipments:[],bills:[],documents:[],logs:[],sessions:[]};
 const model=key=>({create:async({data})=>{const row={id:key+state[key].length,version:1,files:[],allocations:[],history:[],contentVersion:1,internalStatus:'SEA_UNCHECKED',releaseStatus:'SEA_RELEASE_PENDING',...data};state[key].push(row);return row;},findUnique:async({where})=>state[key].find(x=>x.id===where.id),findFirst:async({where})=>state[key].find(x=>Object.entries(where).every(([k,v])=>typeof v==='object'?v.equals?String(x[k]).toLowerCase()===v.equals.toLowerCase():true:x[k]===v)),findMany:async()=>state[key],update:async({where,data})=>{const row=state[key].find(x=>x.id===where.id);for(const [k,v]of Object.entries(data))row[k]=v&&v.increment?row[k]+v.increment:v;return row;}});
 const tx={jobOrder:model('jobs'),shipment:model('shipments'),seaBill:model('bills'),jobDocument:model('documents'),activityLog:model('logs'),bLImportSession:model('sessions'),packingList:{findMany:async()=>[]},seaBillCargo:{findMany:async()=>[],deleteMany:async()=>({count:0})},seaBillRevision:{create:async()=>({})},company:{findUnique:async()=>({id:'scmu',isInternal:true,isActive:true,name:'SCMU'})}};
 const find=tx.seaBill.findUnique;tx.seaBill.findUnique=async q=>{const row=await find(q);if(row){row.shipment=state.shipments.find(x=>x.id===row.shipmentId);row.job=state.jobs.find(x=>x.id===row.jobId);row.allocations=[];}return row;};
 tx.seaBill.findFirst=async({where})=>where.id?tx.seaBill.findUnique({where}):state.bills.find(x=>x.billNumber?.toLowerCase()===where.billNumber?.equals?.toLowerCase());
 tx.seaBillFile={findMany:async()=>[],create:async({data})=>{const file={id:'file-'+state.bills.flatMap(b=>b.files).length,...data};state.bills.find(b=>b.id===data.billId).files.push(file);return file;}};
 tx.activityLog.findMany=async()=>state.logs;
 return {tx,state,user:{id:'staff',role:'ADMIN'},body:{billNumber:'BL-CARGO',carrierName:'TEMAS',vesselName:'TEST SHIP',voyageNumber:'1',containers:[{number:'BOX1',containerType:'20FG'},{number:'BOX2',containerType:'20FG'}],cargoGroups:[group()]}};
}
test('cargo source groups persist through create, unrelated edit and fresh register read without container allocation',async()=>{
 const f=fixture(),created=await register.create(f.tx,f.user,f.body);
 assert.deepEqual(created.cargoGroups,[group()]);assert.deepEqual(f.state.bills[0].registerData.cargoGroups,[group()]);
 const updated=await register.update(f.tx,f.user,created.id,{version:created.version,notes:'Administrative edit'});
 const fresh=register.present(await register.get(f.tx,created.id));assert.deepEqual(updated.cargoGroups,[group()]);assert.deepEqual(fresh.cargoGroups,[group()]);
 assert(fresh.containers.every(c=>!Object.hasOwn(c,'sourceWeight')&&!c.goodsDescription));
 assert.equal(Object.hasOwn(register.normalize({containers:[]}), 'cargoGroups'),false);
});
test('cargo group normalization bounds identities, counts, types and weights but recomputes stale suggestions',()=>{
 const containers=[{number:'BOX1',containerType:'20FG'},{number:'BOX2',sourceType:'20FG'}];
 for(const cargoGroups of [null,{},[null],Array.from({length:101},(_,i)=>group({id:'g'+i})),[group(),group()],[group({id:''})],[group({containerCount:0})],[group({containerCount:1.5})],[group({containerCount:101})],[group({containerType:'bad\nTYPE'})],[group({sourceWeight:'-1'})],[group({sourceWeight:true})],[group({sourceWeight:'1e50'})],[group({sourceWeightUnit:'TON'})],[group({mappingStatus:'CONFIRMED'})],[group({containerNumbers:['BOX1','BOX1']})]])assert.throws(()=>register.normalize({containers,cargoGroups}),e=>e.status===422,JSON.stringify(cargoGroups));
 const clean=register.normalize({containers,cargoGroups:[group({extra:'discard',containerNumbers:['OLD'],mappingStatus:'SUGGESTED'})]}).cargoGroups;
 assert.deepEqual(clean,[group()]);assert.equal(Object.hasOwn(clean[0],'extra'),false);
 const corrected=register.normalize({containers:[containers[0],{number:'NEW',containerType:'20GP'}],cargoGroups:[group()]}).cargoGroups;
 assert.equal(corrected[0].mappingStatus,'UNRESOLVED');assert.deepEqual(corrected[0].containerNumbers,[]);assert.equal(corrected[0].sourceWeight,'61250.0000');
 const duplicateTypes=register.normalize({containers,cargoGroups:[group(),group({id:'cargo-2'})]}).cargoGroups;
 assert(duplicateTypes.every(g=>g.mappingStatus==='UNRESOLVED'&&!g.containerNumbers.length));
 const unknown=register.normalize({containers:[{number:'BOX1',containerType:'UNKNOWN'}],cargoGroups:[group({containerType:'UNKNOWN',containerCount:1,containerNumbers:[]})]}).cargoGroups[0];assert.equal(unknown.mappingStatus,'UNRESOLVED');assert.deepEqual(unknown.containerNumbers,[]);
});
