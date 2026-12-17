const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
// Every Prisma delegate used by these tests must be supplied by the fixture.
const prismaPath=require.resolve('../src/prisma');
const denyUnconfigured=(target,key)=>{
  if (Object.hasOwn(target,key)) return target[key];
  throw Error(`Unexpected Prisma delegate: ${String(key)}`);
};
const prisma=new Proxy({$transaction(){throw Error('Unconfigured fixture transaction');}}, {get:denyUnconfigured});
require.cache[prismaPath]={id:prismaPath,filename:prismaPath,loaded:true,exports:prisma};
const files = require('../src/services/jobFiles');
const digestBytes = bytes => createHash('sha256').update(bytes).digest('hex');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function pdfBytes(...numbers) {
  const PDF = require('pdfkit'), doc = new PDF({autoFirstPage:false}), chunks = [];
  doc.on('data',chunk=>chunks.push(chunk));
  const complete = once(doc,'end');
  for(const number of numbers) doc.addPage().text(number === null
    ? 'This page is a general note about the office. The afternoon meeting has moved to the second floor.'
    : `BILL OF LADING\nB/L: ${number}\nShipper: Original Sender\nConsignee: Original Recipient\nVessel: Original Ship\nVoyage: Original Voyage\nPort of Loading: Original Origin\nPort of Discharge: Original Destination\nOriginal boxed goods and containers`);
  doc.end();await complete;
  return Buffer.concat(chunks);
}
async function workbookBytes() {
  const book = new (require('exceljs').Workbook)(), sheet = book.addWorksheet('Synthetic');
  sheet.addRows([['PACKING LIST'],['PENGIRIM: Original Excel sender'],['PLAU0000001 / SEAL: 00001 / TYPE: 40HC'],['MERK: Original PL recipient'],['COLY','NAMA BARANG','UNIT'],[4,'Original Excel boxes','BOX']]);
  return Buffer.from(await book.xlsx.writeBuffer());
}
const { Prisma } = require('@prisma/client');
const { isTrashed } = require('../src/services/registerLifecycle');
const { editorRecord } = require('../src/services/voyagePackingSources');
const voyagePacking = require('../src/services/voyagePacking');

function fixtureAdapter(db, flags, writes) {
  const methods = (key, defaults = {}) => ({
    findUnique: async ({where}) => db[key].find(row => Object.entries(where).every(([field,value]) => row[field] === value)) ?? null,
    create: async ({data}) => {
      writes.push([key,'create']);
      const row = {...defaults, id:randomUUID(), ...data};
      const unique = ['id', ...(key === 'journeys' ? ['number','activeKey'] : key === 'bills' ? ['registerNumber','registerIdentity'] : [])];
      for (const field of unique) if (row[field] != null && db[key].some(x => x[field] === row[field])) {
        throw Object.assign(new Error('Duplicate fixture row'), {code:'P2002', meta:{target:[field]}});
      }
      if (key === 'logs' && data.action === 'MANUAL_JOURNEY_ENTRY_COMMITTED') {
        const competing = flags.competingReceipt;
        if (competing?.state.logs.some(x=>x.id===row.id)) {
          flags.competingReceipt=null;
          competing.commit();
          throw Object.assign(new Error('Receipt PK taken concurrently'),{code:'P2002',meta:{target:['id']}});
        }
      }
      db[key].push(row);
      return row;
    },
    update: async ({where,data}) => {
      writes.push([key,'update']);
      const row = db[key].find(x => x.id === where.id);
      assert.ok(row, `Unknown ${key} update`);
      for (const [field,value] of Object.entries(data)) row[field] = value?.increment ? row[field]+value.increment : value;
      return row;
    },
  });
  const bills = methods('bills',{version:1,contentVersion:1,internalStatus:'SEA_UNCHECKED',releaseStatus:'SEA_RELEASE_PENDING'});
  function billOf(bill) {
    if (!bill) return null;
    return {...bill, journey: db.journeys.find(x => x.id === bill.journeyId), job:db.jobs.find(x => x.id === bill.jobId), shipment:db.shipments.find(x => x.id === bill.shipmentId),
      document:db.documents.find(x => x.id === bill.documentId), allocations:[], files:db.files.filter(x=>x.billId===bill.id), history:db.revisions.filter(x => x.billId === bill.id).slice().reverse()};
  }
  const journeys = methods('journeys', {version:1,archivedAt:null,deletedAt:null});
  const logs = methods('logs');
  return {
    shippingJourney:{...journeys,
      findFirst:async ({where})=>db.journeys.find(row=>row.activeKey===where.activeKey && row.id!==where.id?.not) ?? null,
      findUnique:async({where,include,select})=>{
        const row = await journeys.findUnique({where});
        return row && {...row, files:[], ...(include?.bills || select?.bills ? {bills:db.bills.filter(x=>x.journeyId===row.id).map(billOf).map(b=>flags.corruptBill?.(b) ?? b).reverse()} : {})};
      },
    },
    seaBill:{...bills,
      findMany:async({where})=>db.bills.filter(row=>where.id?.in?.includes(row.id) || where.OR?.some(match=>match.registerIdentity===row.registerIdentity)),
      findUnique:async({where})=>billOf(await bills.findUnique({where})),
      findFirst:async({where})=>billOf(db.bills.find(b => where.registerNumber ? b.registerNumber === where.registerNumber : where.billNumber ? !isTrashed(b) && b.id !== where.id?.not && b.billNumber?.toUpperCase() === where.billNumber.equals.toUpperCase() : b.id === where.id && b.jobId === where.jobId)),
      updateMany:async({where,data})=>{
        const row = db.bills.find(x=>x.id===where.id && x.version===where.version);
        if (!row) return {count:0};
        await bills.update({where,data});return {count:1};
      },
    },
    jobOrder:methods('jobs',{status:'OPEN'}),
    shipment:{...methods('shipments'),findFirst:async({where})=>db.shipments.find(x=>x.id===where.id && x.jobId===where.jobId && x.mode===where.mode && x.status!==where.status.not)},
    jobDocument:methods('documents',{status:'PENDING'}),
    company:{findUnique:async()=>({id:'scmu',name:'SCMU',isInternal:true,isActive:true})},
    packingList:{findMany:async ({where})=>{assert.deepEqual(where.id.in,[]);return [];}},
    seaBillCargo:{findMany:async ({where})=>{if(!where.packingList)assert.deepEqual(where.packingListId.in,[]);return [];}},
    seaBillFile:{...methods('files'),findMany:async ({where})=>db.files.filter(file=>where.filename.in.includes(file.filename)).map(file=>({filename:file.filename,bill:db.bills.find(row=>row.id===file.billId)}))},
    bLImportSession:{...methods('sessions'),
      findUnique:async query=>structuredClone(await methods('sessions').findUnique(query)),
      findMany:async ({where})=>db.sessions.filter(row=>where.filename.in.includes(row.filename)),
      delete:async ({where})=>{
        const index=db.sessions.findIndex(row=>row.id===where.id);
        assert.notEqual(index,-1);writes.push(['sessions','delete']);return db.sessions.splice(index,1)[0];
      },
      create:async ({data})=>{
        if(flags.rejectStageInsert) throw Error('Stage insert failed without committing');
        return methods('sessions').create({data});
      },
    },
    seaBillRevision:methods('revisions'),
    activityLog:{...logs,
      findUnique:async q=>{
        if(flags.breakReceiptRead && db === flags.committed) throw new Error('Receipt lookup unavailable');
        return logs.findUnique(q);
      },
      create:async ({data})=>{
        if (flags.failPackingAudit && data.action==='PACKING_EDITOR_SAVED') throw new Error('Fixture packing audit failure');
        return logs.create({data});
      },
    },
  };
}

async function fixture(t) {
  let state = {journeys:[],bills:[],jobs:[],shipments:[],documents:[],revisions:[],logs:[],files:[],sessions:[]};
  const flags = {}, writes = [];
  let pending = Promise.resolve(), transactions = 0;
  const adapter = db => fixtureAdapter(db,flags,writes);
  t.mock.method(prisma,'$transaction',(fn,options)=>{
    assert.equal(options.isolationLevel,'Serializable');
    transactions++;
    const next = pending.then(async()=>{
      await flags.beforeTransaction?.();
      const working = JSON.parse(JSON.stringify(state));
      for (const row of working.bills) if (row.registerAmount !== null) row.registerAmount = new Prisma.Decimal(row.registerAmount);
      for (const row of working.sessions) row.expiresAt = new Date(row.expiresAt);
      const originalSessionCount = working.sessions.length;
      const result = await fn(adapter(working));

      state = flags.committed = working;
      if (flags.uncertainStageAck && working.sessions.length > originalSessionCount) throw Error('Staging acknowledgement lost after commit');
      if (flags.loseAck) {
        const error=flags.loseAck;
        flags.loseAck=false;
        throw error instanceof Error ? error : new Error('Commit acknowledgement lost');
      }
      return result;
    });
    pending = next.catch(()=>{});
    return next;
  });
  for (const [model, methods] of Object.entries(adapter(state))) {
    const delegate=Object.fromEntries(Object.keys(methods).map(key=>[key,(...args)=>adapter(state)[model][key](...args)]));
    Object.defineProperty(prisma,model,{configurable:true,value:new Proxy(delegate,{get:denyUnconfigured})});
    t.after(()=>{delete prisma[model];});
  }
  const scratch=await fs.mkdtemp(path.join(process.env.TMPDIR,'manual-shipment-'));
  t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
  const multer=require('multer');
  t.mock.method(files,'uploadAny',multer({storage:multer.diskStorage({destination:scratch,filename:(req,file,cb)=>cb(null,randomUUID()+path.extname(file.originalname))}),limits:{files:1,fileSize:5*1024*1024}}).single('file'));
  t.mock.method(files,'filePath',name=>{assert.equal(path.basename(name),name);return path.join(scratch,name);});
  t.mock.method(files,'removeFile',name=>fs.rm(files.filePath(name),{force:true}));
  const injectUser=(req,_res,next)=>{if(req.headers['x-role'])req.user={id:req.headers['x-actor'],role:req.headers['x-role']};next();};
  const errorHandler=(error,_req,res,_next)=>res.status(error.status||500).json({message:error.message});
  // Exercise the real server's middleware ordering with no dotenv, workers or live services.
  const noop=(_req,_res,next)=>next(),expressDep=Object.assign(()=>express(),express);
  const dependencies={dotenv:{config(){}},express:expressDep,cors:()=>noop,morgan:()=>noop,helmet:()=>noop,http:{createServer:()=>({listen(){}})},
    './src/middleware/errorHandler':{errorHandler},'./src/middleware/rateLimiter':{apiLimiter:noop},'./src/middleware/auth':{authenticate:injectUser},
    './src/routes/journeys':require('../src/routes/journeys'),'./src/routes/blImports':require('../src/routes/blImports'),
    './src/routes/blRegister':require('../src/routes/registerDocuments')};
  const optional=new Set(['auth','users','journeyBillRecap','routes','goods','operatingCostTypes','fleet','drivers','vessels','operations','jptTariffs','companies']);
  const serverModule={exports:{}};
  require('node:vm').runInNewContext(await fs.readFile(path.join(__dirname,'../server.js'),'utf8'),{
    require:name=>{if(Object.hasOwn(dependencies,name))return dependencies[name];if(optional.has(name.split('/').at(-1))&&name.startsWith('./src/routes/'))return noop;throw Error(`Unexpected server dependency: ${name}`);},
    module:serverModule,process:{env:{}},console,
  });
  const {app}=serverModule.exports;
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const root=`http://127.0.0.1:${server.address().port}/api`, entry='/journeys/manual-entry';
  async function api(method,suffix,body,{role='ADMIN',actor='staff'}={}) {
    const headers = {...(body instanceof FormData?{}:{'content-type':'application/json'}),...(role?{'x-role':role,'x-actor':actor}:{})};
    const response = await fetch(root+suffix,{method,headers,body:body===undefined||body instanceof FormData?body:JSON.stringify(body)});
    const bodyType=response.headers.get('content-type');
    return {status:response.status,body:bodyType?.includes('json')?await response.json():bodyType?.includes('pdf')?Buffer.from(await response.arrayBuffer()):await response.text(),cache:response.headers.get('cache-control')};
  }
  function upload(route,bytes,name,type,options){const data=new FormData();data.append('file',new Blob([bytes],{type}),name);return api('POST',route,data,options);}
  return {get state(){return state;},get transactions(){return transactions;},writes,flags,scratch,api,
    post:(body,options)=>api('POST',entry,body,options),get:(id,options)=>api('GET',entry+'/'+id,undefined,options),
    excel:(bytes,name='source.xlsx',options)=>upload(entry+'/packing-source',bytes,name,XLSX,options),
    pdf:(bytes,name='source.pdf',options)=>upload('/bl-imports/batch/file',bytes,name,'application/pdf',options),
    manualPdf:(bytes,name='source.pdf',options)=>upload(entry+'/pdf-source',bytes,name,'application/pdf',options),
    original:(id,options)=>api('GET','/bl-imports/'+id+'/file',undefined,options),
    split:(id,ranges)=>api('POST','/bl-imports/batch/'+id+'/split',{ranges}),
  };
}
const journey = {vesselName:'KM. UJI',voyageNumber:'V.001',period:'2026-12',destination:'Merauke',departureDate:'2026-12-21',arrivalDate:'2026-12-25'};
const group = {recipient:'Recipient  A',containerNumber:'PLAU0000001',seal:'00001',containerType:'40 HC',items:[{description:'Cased goods',quantity:0,unit:'BOX'},{description:'Uncounted',quantity:null,unit:null}]};
const sample = (bills = [], fields = journey) => ({operationId:randomUUID(),journey:fields,bills});
const bill = (billNumber = '', packingList = null, extras = {}) => ({bill:{billNumber,register:{partyName:'Original B/L party',dateMeaning:'VESSEL',quantity21:0},registerAmount:'001.10',...extras},packingList});
const shape = receipt => {assert.deepEqual(Object.keys(receipt).sort(),['bills','journeyId','operationId']);for (const row of receipt.bills) assert.deepEqual(Object.keys(row).sort(),['id','packingRevision','version']);};

test('voyage-only manual entry returns an exact POST/GET receipt, no B/L or document writes',async t=>{
  const f=await fixture(t),payload=sample();
  const result=await f.post(payload);assert.equal(result.status,201,JSON.stringify(result.body));shape(result.body);
  assert.deepEqual(result.body,{operationId:payload.operationId,journeyId:f.state.journeys[0].id,bills:[]});
  assert.equal(f.state.journeys[0].createdById,'staff');assert.equal(f.state.journeys[0].period,journey.period);
  assert.equal(f.state.journeys[0].departureDate,'2026-12-21T00:00:00.000Z');
  assert.deepEqual(f.state.bills,[]);assert.deepEqual(f.state.documents,[]);
  const read=await f.get(payload.operationId);assert.equal(read.status,200);assert.equal(read.cache,'private, no-store');assert.deepEqual(read.body,result.body);
});

test('the actual global parser marks only manual-save oversized bodies as definite rejections',async t=>{
  const f=await fixture(t), limit=1024*1024;
  const atLimit=sample([],{vesselName:'é'.repeat(500000)});
  atLimit.journey.vesselName+='x'.repeat(limit-Buffer.byteLength(JSON.stringify(atLimit)));
  assert.equal(Buffer.byteLength(JSON.stringify(atLimit)),limit);
  const handled=await f.post(atLimit);
  assert.equal(handled.status,422);assert.equal(handled.body.manualEntryRejected,true);
  const overLimit={...atLimit,journey:{vesselName:atLimit.journey.vesselName+'a'}};
  assert.equal(Buffer.byteLength(JSON.stringify(overLimit)),limit+1);
  const response=await f.post(overLimit);
  assert.equal(response.status,413);
  assert.deepEqual(response.body,{manualEntryRejected:true,message:'Data entri manual melebihi batas 1 MiB.'});
  assert.equal(response.cache,'private, no-store');
  for(const [method,route] of [['POST','/journeys'],['POST','/journeys/manual-entry/packing-source'],['PUT','/journeys/manual-entry']]){
    const unrelated=await f.api(method,route,overLimit);assert.equal(unrelated.status,413);assert.equal(unrelated.body.manualEntryRejected,undefined);
  }
  assert.equal(f.transactions,0);assert.deepEqual(f.writes,[]);
});

test('ordered B/L draft receipts track the exact independent MANUAL PL and missing values',async t=>{
  const f=await fixture(t),payload=sample([
    bill('REG-09',null,{containers:[{number:'BLUU1234567',seal:'BL-09',containerType:'21 RF'}],portOfLoading:'Surabaya',issueDate:'2026-11-01'}),
    bill('',{sender:'Manual Sender',groups:[group]}),
    bill('BL-02',{sender:'Other Sender',groups:[{...group,recipient:'Other recipient',containerNumber:'PLBU0000002',items:[]}]}),
  ]);
  const result=await f.post(payload);assert.equal(result.status,201,JSON.stringify(result.body));shape(result.body);
  const {bills,journeyId}=result.body;assert.equal(bills.length,3);
  assert.deepEqual(bills.map(x=>x.id),f.state.bills.map(x=>x.id));
  assert.deepEqual(bills.map(x=>x.version),[1,2,2]);assert.equal(bills[0].packingRevision,null);
  assert.equal(f.state.bills[0].registerData.containers[0].containerType,'21 RF');
  assert.equal(f.state.bills[0].registerData.register.partyName,'Original B/L party');
  assert.equal(f.state.bills[0].registerData.register.quantity21,0);
  assert.equal(f.state.bills[0].registerAmount.toFixed(2),'1.10');
  assert.deepEqual(f.state.bills.map(x=>x.billNumber),['REG-09',null,'BL-02']);
  assert.deepEqual(f.state.bills.map(x=>x.registerIdentity),['REG-09',null,'BL-02']);
  assert.equal(f.state.jobs[1].title,'Draf pengiriman');
  for(const [index,created] of f.state.bills.entries()){
    assert.equal(created.journeyId,journeyId);assert.equal(created.vesselName,journey.vesselName);assert.equal(created.portOfDischarge,journey.destination);
    assert.equal(f.state.jobs.find(job=>job.id===created.jobId).createdById,'staff');
    assert.equal(f.state.shipments.find(s=>s.id===created.shipmentId).status,'PENDING');
    const doc=f.state.documents.find(d=>d.id===created.documentId);assert.equal(doc.filename,undefined);assert.equal(doc.customerVisible,false);
    if(!index) {assert.equal(created.registerData.packingEditor,undefined);continue;}
    assert.deepEqual(created.registerData.packingEditor,{revision:bills[index].packingRevision,source:{mode:'MANUAL'},...payload.bills[index].packingList});
    assert.deepEqual(created.containers,[]);
    const revision=f.state.revisions.find(r=>r.billId===created.id&&r.action==='PACKING_EDITOR_SAVED');
    assert.equal(revision.createdById,'staff');assert.equal(revision.version,bills[index].version);
    assert.deepEqual(revision.snapshot,{packingEditor:created.registerData.packingEditor});
    assert.ok(editorRecord(created).rows.length > 0);
  }
  assert.notEqual(bills[1].packingRevision,bills[2].packingRevision);
  assert.deepEqual((await f.get(payload.operationId)).body,result.body);
  const draft = {selection:[{id:bills[1].id,version:bills[1].version}],outputScope:'BILL'};
  await assert.rejects(voyagePacking.read(prisma,draft),/Lengkapi nomor B\/L/);
  draft.selection=[{id:bills[2].id,version:bills[2].version}];
  const {data}=await voyagePacking.read(prisma,draft);
  assert.equal(data.draft,true);assert.deepEqual(data.blockingBillIds,[bills[2].id]);
  assert.match(data.blockingIssues[0],/BL-02.*rincian barang/);
  const before=f.writes.length;
  await assert.rejects(voyagePacking.save(prisma,{id:'staff'},{...draft,confirmed:true},{filename:'must-not-write.pdf'},data),/PL masih draf/);
  assert.equal(f.writes.length,before);
});

test('concurrent duplicate and network-lost acknowledgement recover one committed fingerprint, actor-scoped',async t=>{
  const f=await fixture(t),payload=sample([bill('BL-09')]);
  f.flags.loseAck=true;
  const first=await f.post(payload);assert.equal(first.status,500);assert.equal(first.body.manualEntryRejected,undefined);assert.equal(f.transactions,1);
  const recovered=await f.get(payload.operationId);assert.equal(recovered.status,200);
  const reordered={bills:payload.bills,journey:{destination:journey.destination,...journey},operationId:payload.operationId};
  const repeat=await Promise.all([f.post(payload),f.post(reordered)]);
  for (const item of repeat){assert.equal(item.status,201,JSON.stringify(item.body));assert.deepEqual(item.body,recovered.body);}
  assert.equal(f.state.journeys.length,1);assert.equal(f.state.bills.length,1);
  const changed=await f.post({...payload,bills:[bill('BL-changed')]});assert.equal(changed.status,409);assert.equal(changed.body.manualEntryRejected,true);
  const other=await f.get(payload.operationId,{actor:'other'});assert.equal(other.status,404);assert.equal(other.body.manualEntryRejected,undefined);
  assert.equal((await f.get(payload.operationId,{role:''})).status,401);
  assert.equal((await f.post(payload,{role:'CUSTOMER'})).status,403);
  f.state.bills[0].version=8;
  assert.deepEqual((await f.get(payload.operationId)).body,recovered.body);
  const sameOtherOperation=await f.post({...payload,journey:{},bills:[]},{actor:'other'});assert.equal(sameOtherOperation.status,201);
  assert.notEqual(sameOtherOperation.body.journeyId,recovered.body.journeyId);
  const concurrent=sample([bill('BL-10')],{...journey,voyageNumber:'02'});
  const parallel=await Promise.all([f.post(concurrent),f.post(concurrent)]);
  assert.equal(parallel[0].status,201);assert.deepEqual(parallel[1].body,parallel[0].body);
  assert.equal(f.state.bills.length,2);
});

test('a competing receipt PK rolls back the losing graph and reads the committed winner without retry',async t=>{
  const f=await fixture(t),payload=sample([bill()],{});
  const committed=await f.post(payload);assert.equal(committed.status,201);
  const winner={...f.state};
  for (const key of Object.keys(f.state)) f.state[key]=[];
  f.flags.competingReceipt={state:winner,commit:()=>Object.assign(f.state,winner)};
  const replay=await f.post(payload);
  assert.equal(replay.status,201,JSON.stringify(replay.body));assert.deepEqual(replay.body,committed.body);
  assert.equal(f.transactions,2);assert.equal(f.state.journeys.length,1);assert.equal(f.state.bills.length,1);
  assert.deepEqual((await f.get(payload.operationId)).body,committed.body);
});

test('commit acknowledgement is uncertain even if an outer adapter error reports an application status',async t=>{
  const f=await fixture(t),payload=sample([bill()]);
  f.flags.loseAck=Object.assign(new Error('Commit acknowledgement lost'),{status:409});
  const response=await f.post(payload);
  assert.equal(response.status,409);assert.equal(response.body.manualEntryRejected,undefined);
  assert.equal(f.transactions,1);assert.equal(f.state.bills.length,1);
  assert.equal((await f.get(payload.operationId)).status,200);
});

test('duplicate active voyage and conflicting B/L reject explicitly without matching or touching records',async t=>{
  const f=await fixture(t),baseline=await f.post(sample([bill('EXISTING')]));assert.equal(baseline.status,201);
  const before=JSON.stringify(f.state);
  const duplicate=await f.post(sample([bill('NEW')],{...journey,vesselName:'UJI',voyageNumber:'001'}));
  assert.equal(duplicate.status,409,JSON.stringify(duplicate.body));assert.equal(duplicate.body.manualEntryRejected,true);
  assert.equal(duplicate.body.existingJourneyId,baseline.body.journeyId);assert.ok(duplicate.body.message);assert.equal(JSON.stringify(f.state),before);
  const otherJourney={...journey,voyageNumber:'V.002'};
  for (const bad of [bill('existing'),bill('bad-voyage',null,{voyageNumber:'V.003'})]) {
    const rejected = await f.post(sample([bill('FIRST'),bad],otherJourney));assert.equal(rejected.status,409);assert.equal(rejected.body.manualEntryRejected,true);
    assert.equal(rejected.body.existingJourneyId,undefined);assert.equal(JSON.stringify(f.state),before);
  }
});

test('malformed inputs and forged association, source and nested draft fields are not coerced',async t=>{
  const f=await fixture(t);
  const invalid = [
    {...sample(),operationId:' '+randomUUID()},sample([], {...journey, id:'foreign'}),sample([], {...journey, arrivalDate:'2026-02-30'}),
    ...['journeyId','vesselId','voyageId','jobId','documentId','registerData','importSessionId','cargoGroups','cargoMappingAccepted','version'].map(key=>sample([bill('BL-1',null,{[key]:'foreign'})])),
    sample([null]),sample([{bill:{billNumber:''}}]),sample([bill('BL-1',null,{containers:[{number:'C1',registerData:{forged:true}}]})]),
    sample([bill('BL-1',{sender:'x',groups:[],source:{mode:'PDF',fileId:'foreign'}})]),
    sample([bill('BL-1',{sender:'x',groups:[{...group,items:[{description:'Cargo',quantity:'not-a-number',unit:'BOX'}]}]})]),
    sample([bill('BL-1',null,{registerAmount:'1e3'})]),sample([bill('BL-1',null,{billNumber:9})]),
    sample([bill('BL-1',null,{register:{quantity21:'invalid'}})]),
  ];
  for (const payload of invalid){const response=await f.post(payload);assert.equal(response.status,422,JSON.stringify(payload));assert.equal(response.body.manualEntryRejected,true,JSON.stringify(payload));}
  assert.deepEqual(f.state.journeys,[]);assert.deepEqual(f.state.bills,[]);assert.deepEqual(f.state.logs,[]);
  const missing=await f.get(randomUUID());assert.equal(missing.status,404);assert.equal(missing.body.manualEntryRejected,undefined);
});

test('unexpected packing write, wrong persisted ownership and missing acknowledgement do not become known rejection',async t=>{
  const f=await fixture(t),payload=sample([bill('BEFORE'),bill('WITH-PL',{sender:'X',groups:[group]})]);
  f.flags.failPackingAudit=true;
  const failed=await f.post(payload);assert.equal(failed.status,500);assert.equal(failed.body.manualEntryRejected,undefined);
  assert.ok(f.writes.some(([table])=>table==='revisions'));assert.equal(f.state.bills.length,0);assert.equal(f.state.journeys.length,0);assert.equal(f.state.logs.length,0);
  f.flags.failPackingAudit=false;f.flags.corruptBill=b=>b.billNumber==='WITH-PL'?{...b,job:{...b.job,createdById:'wrong'}}:b;
  const corrupt=await f.post(payload);assert.equal(corrupt.status,500);assert.equal(corrupt.body.manualEntryRejected,undefined);
  assert.equal(f.state.bills.length,0);assert.equal((await f.get(payload.operationId)).status,404);
  f.flags.corruptBill=null;f.flags.breakReceiptRead=true;
  const unavailable=await f.post(payload);assert.equal(unavailable.status,500);assert.equal(unavailable.body.manualEntryRejected,undefined);
  assert.equal(f.state.bills.length,2);
  f.flags.breakReceiptRead=false;
  assert.equal((await f.get(payload.operationId)).status,200);
});

test('shared origin overrides child values only when present, including explicit null',async t=>{
  const f=await fixture(t);
  const first=await f.post(sample([bill('OR-1',null,{portOfLoading:'Old origin'}),bill('OR-2')],{...journey,origin:' Shared port '}));
  assert.equal(first.status,201,JSON.stringify(first.body));shape(first.body);
  assert.equal(f.state.journeys[0].data.origin,'Shared port');
  assert.deepEqual(f.state.bills.map(b=>b.portOfLoading),['Shared port','Shared port']);
  assert.equal((await f.post(sample([bill('OR-3',null,{portOfLoading:'Old origin'})],{origin:null}))).status,201);
  assert.equal(f.state.journeys[1].data.origin,null);assert.equal(f.state.bills[2].portOfLoading,null);
  assert.equal((await f.post(sample([],{origin:'Journey only'}))).status,201);
  assert.equal(f.state.journeys[2].data.origin,'Journey only');
  assert.equal((await f.post(sample([],{origin:23}))).status,422);
});

test('manual editor PDF upload carries server provenance through real multipart staging and save',async t=>{
  const f=await fixture(t),bytes=await pdfBytes('MANUAL-UPLOAD');
  const uploaded=await f.manualPdf(bytes,'Manual.pdf');
  assert.equal(uploaded.status,201,JSON.stringify(uploaded.body));
  assert.equal(uploaded.cache,'private, no-store');
  const staged=f.state.sessions.find(row=>row.id===uploaded.body.id);
  assert.equal(staged.extracted.manualEditor,true);assert.equal(staged.extracted.batch,true);
  assert.equal(staged.extracted.manualEntryPdfProof.hash,digestBytes(bytes));
  const result=await f.post(sample([{...bill('MANUAL-UPLOAD'),blSourceSessionId:uploaded.body.id}],journey));
  assert.equal(result.status,201,JSON.stringify(result.body));shape(result.body);
  assert.equal(f.state.bills[0].registerData.blSourceData.sessionId,uploaded.body.id);
  assert.deepEqual(await fs.readFile(files.filePath(f.state.files[0].filename)),bytes);
});

test('multipart PDF and Excel originals link to the exact new B/L while preserving edits separately',async t=>{
  const f=await fixture(t),pdf=await pdfBytes('ORIGINAL-123'),xlsx=await workbookBytes();
  const bl=await f.pdf(pdf,'Bukti.pdf');assert.equal(bl.status,201,JSON.stringify(bl.body));assert.equal(bl.cache,'private, no-store');
  assert.equal(f.state.sessions.find(row=>row.id===bl.body.id).extracted.manualEditor,undefined,'historical batch source remains saveable without discard provenance');
  const original=await f.original(bl.body.id);assert.equal(original.status,200);assert.equal(original.cache,'private, no-store');assert.deepEqual(original.body,pdf);
  assert.equal((await f.original(bl.body.id,{actor:'other'})).status,404);
  const pl=await f.excel(xlsx,'Source.xlsx');assert.equal(pl.status,201,JSON.stringify(pl.body));assert.equal(pl.cache,'private, no-store');
  assert.deepEqual(Object.keys(pl.body).sort(),['draft','issues','name','sessionId','sourceHash']);
  assert.equal(pl.body.name,'Source.xlsx');assert.equal(pl.body.sourceHash,digestBytes(xlsx));
  assert.equal(pl.body.draft.groups[0].items[0].description,'Original Excel boxes');
  assert.equal((await f.original(pl.body.sessionId)).status,409);
  const payload=sample([
    bill('OTHER-MANUAL',{sender:'Manual X',groups:[group]}),
    {...bill('EDITED-123',{sender:'Edited PL',groups:[group]},{shipperName:'Edited BL shipper',consigneeName:'Edited BL consignee',register:{cargoDescription:'Edited BL cargo'},portOfLoading:'PDF must not win'}),blSourceSessionId:bl.body.id,packingSourceSessionId:pl.body.sessionId},
  ],{...journey,origin:'Shared port'});
  // Upload already derived identity from the exact hashed bytes; ordinary save
  // should not start a second OCR worker for a staged PDF.
  t.mock.method(require('../src/services/blReader'),'read',async()=>{throw Error('Unexpected save-time PDF OCR');});
  const result=await f.post(payload);assert.equal(result.status,201,JSON.stringify(result.body));shape(result.body);
  const target=f.state.bills[1], filesForBill=f.state.files.filter(x=>x.billId===target.id), [blFile,plFile]=filesForBill;
  assert.deepEqual(filesForBill.map(x=>x.category),['DRAFT','SUPPORTING']);assert.equal(f.state.files.length,2);
  assert.equal(result.body.bills[1].id,target.id);assert.equal(result.body.bills[1].version,target.version);
  assert.equal(target.portOfLoading,'Shared port');assert.equal(target.portOfDischarge,journey.destination);assert.equal(target.vesselName,journey.vesselName);assert.equal(target.voyageNumber,journey.voyageNumber);
  assert.equal(target.billNumber,'EDITED-123');assert.equal(target.registerData.register.cargoDescription,'Edited BL cargo');
  assert.equal(target.registerData.blSourceData.fileId,blFile.id);
  assert.equal(target.registerData.blSourceData.originalFields.billNumber,'ORIGINAL-123');
  assert.equal(target.registerData.blSourceData.originalFields.portOfLoading,'Original Origin');
  const provenance=target.registerData.blSourceData;
  assert.deepEqual(provenance.savedFields,{billNumber:'EDITED-123',shipperName:'Edited BL shipper',consigneeName:'Edited BL consignee',register:{cargoDescription:'Edited BL cargo'}});
  assert.equal(provenance.savedById,'staff');
  assert.ok(Number.isFinite(Date.parse(provenance.savedAt)));
  const imported=target.registerData.documentImports[0];
  assert.equal(imported.hash,digestBytes(pdf));
  assert.equal(imported.savedAt,provenance.savedAt);
  for(const record of [provenance,imported]) for(const key of ['reviewedFields','reviewedById','reviewedAt']) assert.equal(Object.hasOwn(record,key),false);
  assert.deepEqual(await fs.readFile(files.filePath(blFile.filename)),pdf);
  assert.deepEqual(await fs.readFile(files.filePath(plFile.filename)),xlsx);
  const editor=target.registerData.packingEditor, history=f.state.revisions.find(r=>r.billId===target.id&&r.action==='PACKING_EDITOR_SAVED');
  assert.deepEqual(editor,{revision:result.body.bills[1].packingRevision,source:{mode:'EXCEL',fileId:plFile.id,name:'Source.xlsx',hash:pl.body.sourceHash},...payload.bills[1].packingList});
  assert.deepEqual(history.snapshot,{packingEditor:editor,packingEditorFilename:plFile.filename});
  await require('../src/services/packingEditor').verifySavedSource({...target,files:filesForBill,history:[history]});
  assert.ok(f.state.documents.every(d=>!d.customerVisible&&d.status!=='VERIFIED'));assert.deepEqual((await f.post(payload)).body,result.body);
  await assert.rejects(require('../src/services/blImports').save(prisma,{id:'staff',role:'ADMIN'},null,{importSessionId:bl.body.id,importConfirmed:true,importCategory:'DRAFT'}),e=>e.status===409);
  assert.equal((await f.post(sample([{...bill('SECOND-PDF'),blSourceSessionId:bl.body.id}],{}))).status,409);
  assert.equal((await f.post(sample([{...bill('SECOND-PL',{sender:'X',groups:[]}),packingSourceSessionId:pl.body.sessionId}],{}))).status,404);
});

test('independent cargo drafts survive detachment without claiming the detached originals',async t=>{
 const f=await fixture(t), stage=await f.pdf(await pdfBytes('KEEP-124'),'Keep.pdf');
 assert.equal(stage.status,201,JSON.stringify(stage.body));
 const packingList={sender:'Retained Excel fields',groups:[group]};
 const blPackingDraft={sender:'Retained B/L fields',groups:[group]};
 const payload=sample([
   {...bill('KEEP-124',packingList),blSourceSessionId:stage.body.id,blPackingDraft},
   {...bill('NO-ORIGINAL',packingList,{containers:[{number:'KEPT1234567',seal:'Operator seal'}]}),blPackingDraft},
 ],journey);
 const result=await f.post(payload);assert.equal(result.status,201,JSON.stringify(result.body));shape(result.body);
 const [attached,detached]=f.state.bills;
 assert.deepEqual(attached.registerData.blSourceData.packingDraft,blPackingDraft);
 assert.equal(attached.registerData.packingEditor.source.mode,'MANUAL');
 assert.deepEqual(detached.registerData.detachedBlPackingDraft,blPackingDraft);
 assert.equal(detached.registerData.blSourceData,undefined);
 assert.deepEqual(detached.containers.map(({number,seal})=>({number,seal})),[{number:'KEPT1234567',seal:'Operator seal'}]);
 assert.deepEqual(f.state.files.map(({billId,category})=>({billId,category})),[{billId:attached.id,category:'DRAFT'}]);
 assert.deepEqual((await f.get(payload.operationId)).body,result.body);
});

test('reviewed PDF with corrected cargo keeps an independent Packing List draft and the original',async t=>{
  const f=await fixture(t), pdf=await pdfBytes('CARGO-123');
  const stage=await f.pdf(pdf,'Cargo.pdf');assert.equal(stage.status,201,JSON.stringify(stage.body));
  const packingList={sender:'Reviewed sender',groups:[{...group,items:[{description:'Corrected container goods',quantity:null,unit:null}]}]};
  const payload=sample([{...bill('CARGO-123',packingList,{register:{cargoDescription:'B/L summary only'}}),blSourceSessionId:stage.body.id}],journey);
  const saved=await f.post(payload);assert.equal(saved.status,201,JSON.stringify(saved.body));
  const [target]=f.state.bills, [attachment]=f.state.files;
  assert.equal(target.registerData.register.cargoDescription,'B/L summary only');
  assert.deepEqual(target.registerData.packingEditor,{revision:saved.body.bills[0].packingRevision,source:{mode:'MANUAL'},...packingList});
  assert.equal(target.registerData.blSourceData.fileId,attachment.id);
  assert.deepEqual((await f.api('GET',`/bl-register/${target.id}/files/${attachment.id}`)).body,pdf);
  assert.deepEqual((await f.post(payload)).body,saved.body);
});

test('PDF ownership, duplicate bytes, multi-B/L and explicit single-B/L split protections',async t=>{
  const f=await fixture(t),pdf=await pdfBytes('FIRST-123','SECOND-234'),single=await pdfBytes('FIRST-123');
  const bundle=await f.pdf(pdf), one=await f.pdf(single), same=await f.pdf(single,'different-name.pdf');
  for(const stage of [bundle,one,same]) assert.equal(stage.status,201,JSON.stringify(stage.body));
  assert.equal(bundle.body.requiresBillSplit,true);
  assert.equal(one.body.requiresBillSplit,undefined);
  const withPdf=(number,id)=>({...bill(number),blSourceSessionId:id});
  const request=(...bills)=>sample(bills,{});
  const reject=async (payload,status,options)=>{const r=await f.post(payload,options);assert.equal(r.status,status,JSON.stringify(r.body));assert.equal(r.body.manualEntryRejected,true);assert.equal(f.state.bills.length,0);};
  await reject(request(withPdf('REG-1',bundle.body.id)),409);
  await reject(request(withPdf('REG-1',one.body.id),withPdf('REG-2',one.body.id)),422);
  await reject(request(withPdf('REG-1',one.body.id),withPdf('REG-2',same.body.id)),409);
  await reject(request(withPdf('REG-1',one.body.id)),404,{actor:'other'});
  const row=f.state.sessions.find(row=>row.id===one.body.id);
  const expiresAt=row.expiresAt;row.expiresAt=new Date(0);
  await reject(request(withPdf('REG-1',one.body.id)),410);row.expiresAt=expiresAt;
  await fs.appendFile(files.filePath(row.filename),'changed');await reject(request(withPdf('REG-1',one.body.id)),409);
  const split=await f.split(bundle.body.id,[{start:1,end:1},{start:2,end:2}]);assert.equal(split.status,201,JSON.stringify(split.body));
  await reject(request(withPdf('REG-1',bundle.body.id)),409);
  const children=split.body.documents;
  const qualify=id=>`/journeys/manual-entry/pdf-source/${id}`;
  assert.equal((await f.api('GET',qualify(children[0].id),undefined,{actor:'other'})).status,404);
  assert.equal((await f.api('GET',qualify(bundle.body.id))).status,409);
  const qualified=await f.api('GET',qualify(children[0].id));
  assert.equal(qualified.status,200,JSON.stringify(qualified.body));
  assert.deepEqual(qualified.body,{sessionId:children[0].id});
  assert.equal((await f.api('GET',qualify(children[1].id))).status,200);
  assert.equal(f.state.bills.length,0);
  const reader=t.mock.method(require('../src/services/blReader'),'read',async()=>{throw Error('A checked split child must not require another OCR at Save');});
  const saved=await f.post(request(withPdf('REG-1',children[0].id),withPdf('REG-2',children[1].id)));assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.equal(reader.mock.callCount(),0);reader.mock.restore();
  assert.deepEqual(f.state.bills.map(x=>x.registerData.blSourceData.splitSource.sessionId),[bundle.body.id,bundle.body.id]);
  assert.deepEqual(f.state.bills.map(x=>x.registerData.blSourceData.splitSource.startPage),[1,2]);
  const parent=f.state.sessions.find(row=>row.id===bundle.body.id);
  parent.expiresAt=new Date(0);
  assert.equal((await f.original(parent.id)).status,410);
  f.state.sessions.splice(f.state.sessions.indexOf(parent),1);
  const ownerLinks=f.state.bills.map(b=>b.registerData.blSourceData.splitSource.fileId);
  assert.ok(ownerLinks.every(Boolean));assert.notEqual(ownerLinks[0],ownerLinks[1]);
  const ownerRoute=(billId,fileId)=>`/bl-register/${billId}/files/${fileId}`;
  for(const [i,b] of f.state.bills.entries()) {
    const active=f.state.documents.find(d=>d.id===b.documentId), links=f.state.files.filter(file=>file.billId===b.id);
    assert.deepEqual(links.map(file=>file.category),['DRAFT','BL_SPLIT_ORIGINAL']);
    assert.equal(active.filename,links[0].filename);assert.notEqual(active.filename,parent.filename);
    assert.equal(links[1].id,ownerLinks[i]);assert.equal(links[1].filename,parent.filename);
    assert.deepEqual((await f.api('GET',ownerRoute(b.id,ownerLinks[i]))).body,pdf);
    assert.equal((await f.api('GET',ownerRoute(b.id,ownerLinks[i]),undefined,{role:'CUSTOMER'})).status,403);
    assert.equal((await f.api('GET',ownerRoute(b.id,ownerLinks[1-i]))).status,404);
  }
  const list=await f.api('GET',`/journeys/${saved.body.journeyId}/files`);
  assert.equal(list.status,200,JSON.stringify(list.body));
  assert.equal(list.body.data.filter(f=>f.category==='BL_SPLIT_ORIGINAL').length,1);
});

test('split children need the same B/L evidence at qualification and at direct save',async t=>{
  const f=await fixture(t),bytes=await pdfBytes('PROVEN-123',null);
  const uploaded=await f.pdf(bytes);assert.equal(uploaded.status,201,JSON.stringify(uploaded.body));
  const split=await f.split(uploaded.body.id,[{start:1,end:1},{start:2,end:2}]);
  assert.equal(split.status,201,JSON.stringify(split.body));
  const [recognized,unknown]=split.body.documents;
  const input=(number,id)=>({...bill(number),blSourceSessionId:id});
  const payload=sample([input('MANUAL-123',unknown.id)],{}), before=structuredClone(f.state);
  const writes=f.writes.length,transactions=f.transactions;

  const rejected=await f.post(payload); // No preceding qualification request.
  assert.equal(rejected.status,422,JSON.stringify(rejected.body));
  assert.equal(rejected.body.manualEntryRejected,true);
  const qualification=await f.api('GET',`/journeys/manual-entry/pdf-source/${unknown.id}`);
  assert.equal(qualification.status,422);
  assert.equal(qualification.body.message,rejected.body.message);
  assert.deepEqual(f.state,before);
  assert.equal(f.writes.length,writes);
  assert.equal(f.transactions,transactions);

  // A prior GET is not a required handshake. The reader must see a private
  // snapshot of the hashed bytes, not reopen the staged path asynchronously.
  const row=f.state.sessions.find(s=>s.id===recognized.id), reader=require('../src/services/blReader');
  const read=reader.read;
  let readPath;
  const readerMock=t.mock.method(reader,'read',async (filename,mime)=>{
    readPath=filename;
    assert.notEqual(filename,files.filePath(row.filename));
    assert.equal(digestBytes(await fs.readFile(filename)),row.hash);
    return read(filename,mime);
  });
  const saved=await f.post(sample([input('CORRECTED-123',recognized.id)],{}));
  assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.equal(readerMock.mock.callCount(),1);
  await assert.rejects(fs.access(readPath),{code:'ENOENT'});
  const [target]=f.state.bills;
  assert.equal(target.billNumber,'CORRECTED-123');
  assert.deepEqual(f.state.files.map(row=>row.category),['DRAFT','BL_SPLIT_ORIGINAL']);
  assert.deepEqual((await f.api('GET',`/bl-register/${target.id}/files/${f.state.files[1].id}`)).body,bytes);
});

test('split child and parent bytes and ownership are checked again when claiming the stage',async t=>{
  const f=await fixture(t),bytes=await pdfBytes('BOUND-123','ANOTHER-234');
  const uploaded=await f.pdf(bytes);assert.equal(uploaded.status,201,JSON.stringify(uploaded.body));
  const split=await f.split(uploaded.body.id,[{start:1,end:1},{start:2,end:2}]);
  assert.equal(split.status,201,JSON.stringify(split.body));
  const [child]=split.body.documents;
  assert.equal((await f.api('GET',`/journeys/manual-entry/pdf-source/${child.id}`)).status,200);
  const row=f.state.sessions.find(s=>s.id===child.id),parent=f.state.sessions.find(s=>s.id===uploaded.body.id);
  const filename=files.filePath(row.filename),original=await fs.readFile(filename);
  const payload=sample([{...bill('BOUND-123'),blSourceSessionId:child.id}],{});
  const before=structuredClone(f.state),writes=f.writes.length;
  const reject=async change=>{
    f.flags.beforeTransaction=change;
    const response=await f.post(payload);
    f.flags.beforeTransaction=null;
    assert.equal(response.status,409,JSON.stringify(response.body));
    assert.equal(response.body.manualEntryRejected,true);
    assert.equal(f.writes.length,writes);
    assert.deepEqual(f.state.bills,[]);
  };
  const changed=Buffer.from(original);
  changed[changed.length-1]^=1; // Keep size and PDF signature identical.
  await reject(()=>fs.writeFile(filename,changed));
  await fs.writeFile(filename,original);
  const splitSource=row.extracted.splitSource;
  await reject(()=>{delete row.extracted.splitSource;});
  row.extracted.splitSource=splitSource;
  await reject(()=>{parent.createdById='another-actor';});
  parent.createdById=before.sessions.find(s=>s.id===parent.id).createdById;
  await reject(()=>fs.appendFile(files.filePath(parent.filename),'changed parent bytes'));
  await fs.writeFile(files.filePath(parent.filename),bytes);
  assert.deepEqual(f.state,before);
  const saved=await f.post(payload);
  assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.equal(f.state.bills[0].registerData.blSourceData.hash,digestBytes(original));
});

test('legacy batch PDF without precomputed evidence still allows unknown single-document manual entry',async t=>{
  const f=await fixture(t),bytes=await pdfBytes(null);
  const uploaded=await f.pdf(bytes);assert.equal(uploaded.status,201,JSON.stringify(uploaded.body));
  const [stage]=f.state.sessions;
  assert.equal(stage.extracted.documentType,'UNKNOWN');
  assert.equal(stage.extracted.manualEntryPdfProof.referenceCount,0);
  delete stage.extracted.manualEntryPdfProof;
  const saved=await f.post(sample([{...bill('LEGACY-123'),blSourceSessionId:stage.id}],{}));
  assert.equal(saved.status,201,JSON.stringify(saved.body));
  const [file]=f.state.files;
  assert.equal(file.category,'DRAFT');
  assert.deepEqual(await fs.readFile(files.filePath(file.filename)),bytes);
});

test('both upload routes remove only the candidate when a stage insert cannot commit',async t=>{
  const f=await fixture(t), xlsx=await workbookBytes(), pdf=await pdfBytes('STAGE-FAIL-123');
  const owned=await f.pdf(pdf);assert.equal(owned.status,201,JSON.stringify(owned.body));
  const before=await fs.readdir(f.scratch);
  f.flags.rejectStageInsert=true;
  assert.equal((await f.excel(xlsx)).status,500);
  assert.equal((await f.pdf(pdf)).status,500);
  assert.deepEqual(await fs.readdir(f.scratch),before);
  assert.deepEqual((await f.original(owned.body.id)).body,pdf);
  assert.equal(f.state.sessions.length,1);
});

test('Excel scope and MIME are enforced; graph rollback and uncertain ACK retain source bytes',async t=>{
  const f=await fixture(t),xlsx=await workbookBytes(),pdf=await pdfBytes('VALID-123');
  assert.equal((await f.excel(xlsx,'source.xlsx',{role:'CUSTOMER'})).status,403);
  assert.equal((await f.excel(xlsx,'source.xlsx',{role:''})).status,401);
  assert.equal((await f.excel(pdf,'wrong.xls')).status,415);
  assert.equal((await f.excel(pdf,'wrong.xlsx')).status,415);
  assert.deepEqual(await fs.readdir(f.scratch),[]);
  f.flags.uncertainStageAck=true;
  assert.equal((await f.excel(xlsx)).status,500);
  assert.equal(f.state.sessions.length,1);assert.deepEqual(await fs.readFile(files.filePath(f.state.sessions[0].filename)),xlsx);
  f.flags.uncertainStageAck=false;
  const excel=await f.excel(xlsx,'owned.xlsx'),bl=await f.pdf(pdf);assert.equal(excel.status,201);assert.equal(bl.status,201);
  const input={...bill('LINK-PL',{sender:'Checked Excel',groups:[group]}),blSourceSessionId:bl.body.id,packingSourceSessionId:excel.body.sessionId};
  const before=JSON.stringify(f.state);
  const excelStage=f.state.sessions.find(row=>row.id===excel.body.sessionId), expiry=excelStage.expiresAt;
  excelStage.expiresAt=new Date(0);
  const expired=await f.post(sample([input]));assert.equal(expired.status,410);assert.equal(expired.body.manualEntryRejected,true);
  excelStage.expiresAt=expiry;
  await fs.appendFile(files.filePath(excelStage.filename),'changed');
  const modified=await f.post(sample([input]));assert.equal(modified.status,409);assert.equal(modified.body.manualEntryRejected,true);
  await fs.writeFile(files.filePath(excelStage.filename),xlsx);
  assert.equal(JSON.stringify(f.state),before);
  const foreign=await f.post(sample([{...input,blSourceSessionId:null}]),{actor:'other'});assert.equal(foreign.status,404);assert.equal(foreign.body.manualEntryRejected,true);
  assert.equal((await f.post(sample([{...input,packingSourceSessionId:bl.body.id,blSourceSessionId:null}]))).status,404);
  assert.equal((await f.post(sample([{...input,packingList:null}]))).status,422);
  assert.equal((await f.post(sample([input,{...input,blSourceSessionId:null}]))).status,422);
  const payload=sample([input,bill('LATER')]);
  f.flags.failPackingAudit=true;
  assert.equal((await f.post(payload)).status,500);assert.equal(JSON.stringify(f.state),before);
  f.flags.failPackingAudit=false;
  f.flags.corruptBill=b=>({...b,files:b.files.map(file=>({...file,originalName:'wrong.xlsx'}))});
  const corrupt=await f.post(payload);assert.equal(corrupt.status,500);assert.equal(corrupt.body.manualEntryRejected,undefined);assert.equal(JSON.stringify(f.state),before);
  f.flags.corruptBill=null;
  f.flags.loseAck=Object.assign(new Error('ACK lost after attachment claim'),{status:409});
  const uncertain=await f.post(payload);assert.equal(uncertain.status,409);assert.equal(uncertain.body.manualEntryRejected,undefined);
  const receipt=await f.get(payload.operationId);assert.equal(receipt.status,200);
  assert.deepEqual((await f.post(payload)).body,receipt.body);
  for(const attachment of f.state.files) assert.ok((await fs.stat(files.filePath(attachment.filename))).isFile());
});
