const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
require('./manualEntryPdfUpload.cjs');

// No Prisma client, environment loading, uploads or worker is allowed in this suite.
const deny = (target, key) => {
  if (Object.hasOwn(target, key)) return target[key];
  throw Error(`Unexpected database delegate: ${String(key)}`);
};
const prismaPath = require.resolve('../src/prisma');
const prisma = new Proxy({$transaction() { throw Error('Unconfigured fixture transaction'); }}, {get:deny});
require.cache[prismaPath] = {id:prismaPath, filename:prismaPath, loaded:true, exports:prisma};
const service = () => require('../src/services/manualEntryStagingCleanup');
const actor = {id:'staff', role:'ADMIN'};
const pdf = (extra = {}) => ({id:randomUUID(), filename:randomUUID()+'.pdf', originalName:'Synthetic.pdf',
  mimeType:'application/pdf', hash:'a'.repeat(64), size:10, createdById:actor.id,
  expiresAt:new Date(Date.now()+86400000), extracted:{batch:true, manualEditor:true, documentType:'UNKNOWN'}, ...extra});
const excel = () => pdf({filename:randomUUID()+'.xlsx', originalName:'Synthetic.xlsx',
  mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  extracted:{kind:'MANUAL_ENTRY_PACKING', mode:'EXCEL'}});
function split() {
  const parent = pdf();
  const children = [1,2].map(n => pdf({extracted:{batch:true, manualEditor:true, documentType:'UNKNOWN', splitSource:{
    sessionId:parent.id, filename:parent.filename, originalName:parent.originalName, hash:parent.hash,
    startPage:n, endPage:n, pageCount:2}}}));
  parent.extracted.split = {key:JSON.stringify([{start:1,end:1},{start:2,end:2}]), pageCount:2, children:children.map(({id})=>({id}))};
  return {parent, children};
}
function fixture(t, sessions = []) {
  let state = {sessions:structuredClone(sessions), tasks:[], refs:{}};
  const flags = {}, calls = [];
  function adapter(db) {
    const count = model => async ({where}) => (db.refs[model] || []).filter(row=>row.filename===where.filename).length;
    const rows = model => async () => structuredClone(db.refs[model] || []);
    return new Proxy({
      bLImportSession:{
        findUnique:async ({where})=>structuredClone(db.sessions.find(row=>row.id===where.id) || null),
        findMany:async ({where,select} = {})=>{
          let rows = db.sessions;
          if (where?.id?.in) rows = rows.filter(row=>where.id.in.includes(row.id));
          if (where?.filename) rows = rows.filter(row=>row.filename===where.filename);
          return structuredClone(rows);
        },
        count:async ({where})=>db.sessions.filter(row=>row.filename===where.filename).length,
        delete:async ({where})=>{calls.push(['delete',where.id]);const i=db.sessions.findIndex(row=>row.id===where.id);assert.notEqual(i,-1);return db.sessions.splice(i,1)[0];},
      },
      documentFilePurge:{upsert:async q=>{
        calls.push(['queue',q]);
        if (flags.failQueue) throw Error('Queue unavailable');
        const existing=db.tasks.find(row=>row.filename===q.where.filename);
        if (existing) {Object.assign(existing,q.update);return existing;}
        db.tasks.push(structuredClone(q.create));return q.create;
      }},
      ...Object.fromEntries(['seaBillFile','jobDocument','journeyFile','masterDocument'].map(name=>[name,{count:count(name)}])),
      ...Object.fromEntries(['shippingJourney','seaBill','seaBillRevision','jobCharge','directorApproval','activityLog'].map(name=>[name,{findMany:rows(name)}])),
    }, {get:deny});
  }
  t.mock.method(prisma,'$transaction',async (callback, options)=>{
    assert.equal(options.isolationLevel,'Serializable');
    calls.push(['transaction']);
    await flags.beforeTransaction?.(state);
    const working=structuredClone(state);
    const result=await callback(adapter(working));
    if (flags.conflict) throw Object.assign(Error('Concurrent claim won'), {code:'P2034'});
    state=working;
    if (flags.loseAck) throw Error('Commit acknowledgement lost');
    return result;
  });
  return {get state(){return state;}, get db(){return adapter(state);}, calls, flags, discard:ids=>service().discard(prisma,actor,{sessionIds:ids})};
}

test('explicit PDF and Excel discard retires only requested sessions and queues existing purge; missing replay is inert',async t=>{
  const a=pdf(), b=excel(), untouched=pdf(), missing=randomUUID(), f=fixture(t,[a,b,untouched]);
  assert.deepEqual(await f.discard([a.id,missing,b.id]), {discardedSessionIds:[a.id,b.id], missingSessionIds:[missing], cleanupPending:true});
  assert.deepEqual(f.state.sessions.map(row=>row.id),[untouched.id]);
  assert.deepEqual(f.state.tasks.map(row=>row.filename),[a.filename,b.filename]);
  assert.deepEqual(await f.discard([a.id,b.id]),{discardedSessionIds:[],missingSessionIds:[a.id,b.id],cleanupPending:false});
  assert.equal(f.state.tasks.length,2);
});

test('retired sources fail the real PDF and Excel claim readers before any file access',async t=>{
  const a=pdf(), b=excel(), f=fixture(t,[a,b]);
  await f.discard([a.id,b.id]);
  await assert.rejects(()=>require('../src/services/manualEntryBillSource').inspect(f.db,actor,a.id),{status:404});
  await assert.rejects(()=>require('../src/services/packingEditor').manualEntryExcel(f.db,actor,b.id),{status:404});
  assert.equal(f.state.tasks.length,2);
});

test('saved JSON session-ID-only evidence and a shared staging filename also prevent retirement',async t=>{
  const row=pdf(), f=fixture(t,[row]);
  f.state.refs.seaBill=[{registerData:{blSourceData:{sessionId:row.id}}}];
  await assert.rejects(()=>f.discard([row.id]),{status:409});
  f.state.refs.seaBill=[];
  f.state.sessions.push(pdf({filename:row.filename}));
  await assert.rejects(()=>f.discard([row.id]),{status:409});
  assert.equal(f.state.sessions.length,2);assert.deepEqual(f.state.tasks,[]);
});

test('expired eligible sessions remain explicitly discardable without reading original bytes',async t=>{
  const row=excel();row.expiresAt=new Date(0);const f=fixture(t,[row]);
  assert.deepEqual((await f.discard([row.id])).discardedSessionIds,[row.id]);
  assert.equal(f.state.tasks.length,1);
});

test('strict bounded IDs and actor role are rejected before any transaction',async t=>{
  const f=fixture(t), id=randomUUID();
  for (const body of [null,{}, {sessionIds:[]}, {sessionIds:[id,id]}, {sessionIds:['not-an-id']}, {sessionIds:Array.from({length:101},()=>randomUUID())}, {sessionIds:[id],filename:'other.pdf'}, {sessionIds:id}]) {
    await assert.rejects(()=>service().discard(prisma,actor,body),{status:422});
  }
  await assert.rejects(()=>service().discard(prisma,{id:'outsider',role:'CUSTOMER'},{sessionIds:[id]}),{status:403});
  assert.deepEqual(f.calls,[]);
});

test('unchanged historical batch PDF refuses discard with zero retirement or purge',async t=>{
  for (const documentType of ['UNKNOWN','BILL_OF_LADING']) {
    const legacy=pdf({extracted:{batch:true,documentType,manualEntryPdfProof:{hash:'a'.repeat(64),referenceCount:1}}});
    const good=excel(), before=structuredClone(legacy), f=fixture(t,[good,legacy]);
    await assert.rejects(()=>f.discard([good.id,legacy.id]),{status:409});
    assert.deepEqual(f.state.sessions,[good,before]);
    assert.deepEqual(f.state.tasks,[]);
    assert.deepEqual(f.calls.filter(([name])=>['delete','queue'].includes(name)),[]);
  }
});

test('foreign, legacy, re-read, wrong-kind and saved sources reject the whole batch',async t=>{
  for (const mutate of [
    row=>row.createdById='other', row=>delete row.extracted.batch,
    row=>row.extracted.kind='PACKING_EDITOR', row=>row.extracted.sourceBillId=randomUUID(),
    row=>row.extracted.sourceFileId=randomUUID(), row=>row.extracted.saved={},
    row=>row.extracted.manualEntryClaimed=true, row=>row.mimeType='image/png',
    row=>row.extracted.documentType='DELIVERY_ORDER',
  ]) {
    const good=excel(), bad=pdf();mutate(bad);const f=fixture(t,[good,bad]);
    await assert.rejects(()=>f.discard([good.id,bad.id]),error=>[404,409].includes(error.status));
    assert.equal(f.state.sessions.length,2);assert.deepEqual(f.state.tasks,[]);
  }
});

test('saved relational and JSON references fail closed without deleting a session or task',async t=>{
  for (const model of ['seaBillFile','jobDocument','journeyFile','masterDocument','shippingJourney','seaBill','seaBillRevision','jobCharge','directorApproval','activityLog']) {
    const row=pdf(), f=fixture(t,[row]);
    f.state.refs[model]=model.endsWith('File') || ['jobDocument','masterDocument'].includes(model)
      ? [{filename:row.filename}] : [{nested:{retained:[row.filename]}}];
    await assert.rejects(()=>f.discard([row.id]),{status:409});
    assert.equal(f.state.sessions.length,1);assert.deepEqual(f.state.tasks,[]);
  }
});

test('split child alone can be discarded without parent or sibling; parent alone cannot orphan live children',async t=>{
  const {parent,children}=split(), f=fixture(t,[parent,...children]);
  await assert.rejects(()=>f.discard([parent.id]),{status:409});
  await f.discard([children[0].id]);
  assert.deepEqual(f.state.sessions.map(row=>row.id),[parent.id,children[1].id]);
  assert.deepEqual(f.state.tasks.map(row=>row.filename),[children[0].filename]);
  await f.discard([parent.id,children[1].id]);
  assert.equal(f.state.sessions.length,0);assert.equal(f.state.tasks.length,3);
});

test('explicit complete split lineage is retired atomically; saved sibling and malformed lineage prevent parent discard',async t=>{
  const group=split(), f=fixture(t,[group.parent,...group.children]);
  await f.discard([group.parent.id,...group.children.map(row=>row.id)]);
  assert.equal(f.state.tasks.length,3);
  for (const change of [
    ({children})=>children[1].extracted.saved={billIds:[randomUUID()]},
    ({children})=>children[0].extracted.splitSource.hash='b'.repeat(64),
    ({parent})=>parent.extracted.split.key='not-json',
    ({parent})=>parent.createdById='someone-else',
  ]) {
    const g=split();change(g);const x=fixture(t,[g.parent,...g.children]);
    await assert.rejects(()=>x.discard([g.parent.id,...g.children.map(row=>row.id)]),error=>[404,409].includes(error.status));
    assert.equal(x.state.sessions.length,3);assert.deepEqual(x.state.tasks,[]);
  }
});

test('unrequested staged JSON source references retain the original even with missing manifest children',async t=>{
  const {parent,children}=split(), f=fixture(t,[parent]);
  f.state.sessions.push(pdf({extracted:{batch:true,documentType:'UNKNOWN',otherSource:{filename:parent.filename}}}));
  await assert.rejects(()=>f.discard([parent.id,...children.map(row=>row.id)]),{status:409});
  assert.equal(f.state.tasks.length,0);
});

test('queue failures and serialization conflicts roll back stage retirement; no retry or unlink after uncertain commit',async t=>{
  for (const flag of ['failQueue','conflict']) {
    const row=pdf(), f=fixture(t,[row]);f.flags[flag]=true;
    await assert.rejects(()=>f.discard([row.id]));
    assert.equal(f.state.sessions.length,1);assert.equal(f.state.tasks.length,0);
    assert.equal(f.calls.filter(([name])=>name==='transaction').length,1);
  }
  const row=excel(), f=fixture(t,[row]);f.flags.loseAck=true;
  await assert.rejects(()=>f.discard([row.id]),/acknowledgement/);
  assert.equal(f.state.sessions.length,0);assert.equal(f.state.tasks.length,1);
  f.flags.loseAck=false;
  assert.deepEqual(await f.discard([row.id]),{discardedSessionIds:[],missingSessionIds:[row.id],cleanupPending:false});
});

test('a claim committed before cleanup is observed and preserved; pre-existing deferred purge marker is never overwritten',async t=>{
  const row=pdf(), f=fixture(t,[row]);
  f.flags.beforeTransaction=state=>{state.sessions[0].extracted.saved={billIds:[randomUUID()]};};
  await assert.rejects(()=>f.discard([row.id]),{status:409});
  f.flags.beforeTransaction=null;delete f.state.sessions[0].extracted.saved;
  f.state.tasks.push({filename:row.filename,lastError:'REFERENCE_CREATION_NOT_COORDINATED'});
  await f.discard([row.id]);
  assert.equal(f.state.tasks[0].lastError,'REFERENCE_CREATION_NOT_COORDINATED');
});

test('real authenticated journeys HTTP endpoint uses fixture transactions and no-store; unauthenticated and foreign requests are inert',async t=>{
  const row=pdf(), f=fixture(t,[row]);
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{if(req.headers['x-actor'])req.user={id:req.headers['x-actor'],role:req.headers['x-role']||'ADMIN'};next();});
  app.use('/api/journeys',require('../src/routes/journeys'));
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({message:error.message}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  async function request(actorId, role) {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/journeys/manual-entry/staging/discard`,{method:'POST',
      headers:{'content-type':'application/json',...(actorId?{'x-actor':actorId}:{}),...(role?{'x-role':role}:{})},body:JSON.stringify({sessionIds:[row.id]})});
    return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};
  }
  assert.equal((await request()).status,401);
  assert.equal((await request('staff','CUSTOMER')).status,403);
  assert.equal((await request('foreign')).status,404);
  assert.equal(f.state.sessions.length,1);
  const result=await request('staff');assert.equal(result.status,200);assert.equal(result.cache,'private, no-store');
  assert.deepEqual(result.body,{discardedSessionIds:[row.id],missingSessionIds:[],cleanupPending:true});
  assert.equal((await request('staff')).status,200);
});

test('discard implementation has no filesystem/worker side effects and uses the existing purge queue only',async()=>{
  const source=await fs.readFile(path.join(__dirname,'../src/services/manualEntryStagingCleanup.js'),'utf8');
  assert.doesNotMatch(source,/require\(['"](?:node:)?fs|\.unlink\(|\.removeFile\(|\.purge\(|startWorker\(/);
});
