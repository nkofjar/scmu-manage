const { Prisma } = require('@prisma/client');
const { STAFF, fail } = require('./jpt');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PDF = 'application/pdf';
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const isUuid = value => typeof value === 'string' && UUID.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const contains = (value, tokens) => typeof value === 'string' ? tokens.has(value)
  : Array.isArray(value) ? value.some(entry => contains(entry,tokens))
    : object(value) && Object.values(value).some(entry => contains(entry,tokens));

function input(body) {
  fail(object(body) && Object.keys(body).length === 1 && Object.hasOwn(body,'sessionIds'), 'Isi daftar sesi sumber yang akan dilepas.');
  const ids = body.sessionIds;
  fail(Array.isArray(ids) && ids.length > 0 && ids.length <= 100 && ids.every(isUuid) && new Set(ids).size === ids.length,
    'Pilih 1 sampai 100 ID sesi sumber yang berbeda dan valid.');
  return ids;
}
function eligible(session, user) {
  fail(session.createdById === user.id, 'Pratinjau sumber tidak ditemukan.',404);
  const source = session.extracted;
  fail(object(source) && source.sourceBillId == null && source.sourceFileId == null,
    'Sesi ini bukan unggahan sementara entri pengiriman.',409);
  const pdf = session.mimeType === PDF && source.batch === true && source.manualEditor === true && source.kind == null &&
    ['BILL_OF_LADING','UNKNOWN'].includes(source.documentType);
  const excel = source.kind === 'MANUAL_ENTRY_PACKING' && source.mode === 'EXCEL' && session.mimeType === EXCEL &&
    /\.xlsx$/i.test(session.originalName) && !source.split && !source.splitSource;
  fail(pdf || excel, 'Sesi ini bukan sumber entri pengiriman yang dapat dilepas.',409);
  fail(!source.saved && !source.manualEntryClaimed, 'Sumber sudah disimpan; pelepasan dibatalkan.',409);
}
function manifest(parent) {
  const split = parent.extracted.split;
  fail(object(split) && typeof split.key === 'string' && Number.isSafeInteger(split.pageCount) && split.pageCount >= 2 &&
    Array.isArray(split.children) && split.children.length >= 2 && split.children.length <= 40 &&
    split.children.every(child=>object(child) && isUuid(child.id)) &&
    new Set(split.children.map(child=>child.id)).size === split.children.length,
  'Riwayat pemisahan sumber tidak valid.',409);
  let ranges;
  try { ranges = JSON.parse(split.key); } catch { fail(false,'Riwayat pemisahan sumber tidak valid.',409); }
  fail(Array.isArray(ranges) && ranges.length === split.children.length && ranges.every(range=>object(range) &&
    Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end) && range.start >= 1 && range.end >= range.start && range.end <= split.pageCount),
  'Rentang pemisahan sumber tidak valid.',409);
  return {split,ranges};
}
async function lineage(tx,user,session,selected) {
  const source = session.extracted;
  if (source.split) {
    fail(!source.splitSource,'Riwayat pemisahan bertingkat tidak didukung.',409);
    const {split} = manifest(session);
    // Never discover-and-delete siblings. Every remaining child must be named
    // explicitly; missing children are safe idempotent repeats, not ownership proof.
    for (const child of split.children) {
      const remaining = await tx.bLImportSession.findUnique({where:{id:child.id}});
      fail(!remaining || selected.has(child.id),'Lepas seluruh hasil pemisahan sebelum melepas PDF asli.',409);
      if (remaining) {
        eligible(remaining,user);
        fail(remaining.extracted.splitSource?.sessionId === session.id,'Riwayat sumber hasil pemisahan berubah.',409);
      }
    }
  }
  if (source.splitSource) {
    const proof = source.splitSource;
    fail(object(proof) && isUuid(proof.sessionId),'Riwayat sumber hasil pemisahan tidak valid.',409);
    const parent = await tx.bLImportSession.findUnique({where:{id:proof.sessionId}});
    fail(parent,'PDF asli hasil pemisahan tidak tersedia.',409);
    eligible(parent,user);
    fail(!parent.extracted.splitSource,'Riwayat pemisahan bertingkat tidak didukung.',409);
    const {split,ranges} = manifest(parent);
    const index = split.children.findIndex(child=>child.id===session.id);
    const range = ranges[index];
    fail(index >= 0 && parent.filename !== session.filename && parent.filename === proof.filename &&
      parent.originalName === proof.originalName && parent.hash === proof.hash && split.pageCount === proof.pageCount &&
      range.start === proof.startPage && range.end === proof.endPage,
    'Riwayat sumber hasil pemisahan berubah.',409);
  }
}
async function unreferenced(tx, sessions, selected) {
  const names = new Set(sessions.map(session=>session.filename));
  const tokens = new Set([...names,...sessions.map(session=>session.id)]);
  for (const filename of names) {
    fail(typeof filename === 'string' && filename.length > 0,'Nama sumber tidak valid.',409);
    for (const model of ['seaBillFile','jobDocument','journeyFile','masterDocument']) {
      fail(await tx[model].count({where:{filename}}) === 0,'Sumber masih digunakan dokumen tersimpan.',409);
    }
  }
  // Mirror the durable reference surfaces protected by documentFilePurge. Check
  // session IDs too, because a saved JSON proof may not repeat the filename.
  for (const [model,select] of [
    ['shippingJourney',{data:true}], ['seaBill',{registerData:true,approvedSnapshot:true,reviewChecks:true}],
    ['seaBillRevision',{snapshot:true}], ['jobCharge',{tariffSnapshot:true}],
    ['directorApproval',{payload:true,snapshot:true}], ['activityLog',{metadata:true}],
  ]) {
    for (const row of await tx[model].findMany({select})) {
      fail(!contains(row,tokens),'Sumber masih dirujuk catatan tersimpan.',409);
    }
  }
  for (const row of await tx.bLImportSession.findMany({select:{id:true,filename:true,extracted:true}})) {
    fail(selected.has(row.id) || !names.has(row.filename) && !contains(row.extracted,names),
      'Sumber masih digunakan sesi unggahan lain.',409);
  }
}
async function discard(db,user,body) {
  fail(user?.id && STAFF.includes(user.role),'Hanya staf internal yang dapat melepas sumber entri pengiriman.',403);
  const ids = input(body);
  // Both unified claims write/delete the exact staged row in their Serializable
  // create transaction. Retirement of that row is the conflict fence: an old
  // snapshot cannot later commit an attachment. Never retry an uncertain commit,
  // or unlink from this request; only enqueue the existing reference-aware purge.
  return db.$transaction(async tx=>{
    const sessions = [], missingSessionIds = [];
    for (const id of ids) {
      const session = await tx.bLImportSession.findUnique({where:{id}});
      if (!session) { missingSessionIds.push(id); continue; }
      eligible(session,user);
      sessions.push(session);
    }
    const selected = new Set(sessions.map(session=>session.id));
    for (const session of sessions) await lineage(tx,user,session,selected);
    if (sessions.length) await unreferenced(tx,sessions,selected);
    for (const session of sessions) {
      await tx.bLImportSession.delete({where:{id:session.id}});
      await tx.documentFilePurge.upsert({where:{filename:session.filename},create:{filename:session.filename},update:{}});
    }
    return {discardedSessionIds:sessions.map(session=>session.id),missingSessionIds,cleanupPending:sessions.length > 0};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:20000});
}
module.exports = {discard};
