
const fs = require('node:fs/promises');
const prisma = require('../prisma');
const { transaction } = require('./jpt');
const jobFiles = require('./jobFiles');

// The callback must finish before Prisma can commit. A failed INSERT inside
// that callback cannot create an owner later, even if its DB reply was lost.
// A failed COMMIT/readback is different: absence from a later read is not a fence.
async function prepareStagedUpload(upload, prepare) {
  let mayCommit = false;
  const db = {
    seaBill: prisma.seaBill,
    bLImportSession: {
      findUnique: query => prisma.bLImportSession.findUnique(query),
      create: query => transaction(async tx => {
        const row = await tx.bLImportSession.create(query);
        mayCommit = true;
        return row;
      }),
    },
  };
  try {
    return await prepare(db);
  } catch (error) {
    // Names come from this request's private, UUID-named Multer upload only.
    // No directory scan, ownership inference from absence, or unrelated unlink.
    if (upload && !mayCommit) {
      const filename = upload.filename;
      try { await fs.unlink(jobFiles.filePath(filename)); }
      catch (failure) {
        if (failure.code !== 'ENOENT') {
          try { await prisma.documentFilePurge.upsert({where:{filename},create:{filename},update:{}}); }
          catch (queueFailure) { console.error('Upload cleanup unavailable:', queueFailure.code || 'DATABASE_ERROR'); }
        }
      }
    }
    throw error;
  }
}

async function purge(filename) {
  try {
    return await transaction(async tx => {
      const task = await tx.documentFilePurge.findUnique({ where: { filename } });
      const relationalReferences = await tx.seaBillFile.count({ where: { filename } }) + await tx.jobDocument.count({ where: { filename } }) + await tx.bLImportSession.count({where:{filename}}) + await tx.journeyFile.count({where:{filename}}) + await tx.masterDocument.count({where:{filename}});
      jobFiles.filePath(filename);
      if (!task) return { cleanupPending: false, sharedFileRetained: relationalReferences > 0 };
      const contains = value => typeof value === 'string' ? value === filename : Array.isArray(value) ? value.some(contains) : value && typeof value === 'object' ? Object.values(value).some(contains) : false;
      let jsonReference = false;
      for (const [model, select] of [
        ['shippingJourney', {data:true}], ['seaBill', {registerData:true,approvedSnapshot:true,reviewChecks:true}],
        ['seaBillRevision', {snapshot:true}], ['jobCharge', {tariffSnapshot:true}],
        ['directorApproval', {payload:true,snapshot:true}], ['bLImportSession', {extracted:true}], ['activityLog', {metadata:true}],
      ]) for (const row of await tx[model].findMany({select})) if (contains(row)) jsonReference = true;
      if (relationalReferences || jsonReference) {
        await tx.documentFilePurge.deleteMany({ where: { filename } });
        return { cleanupPending: false, sharedFileRetained: true };
      }
      // Permanent journey purge has a stricter physical-retention policy: its
      // durable marker survives retries until all reference creators coordinate.
      // An unlink cannot be rolled back by a serializable database transaction.
      if (task.lastError === 'REFERENCE_CREATION_NOT_COORDINATED') return { cleanupPending: true, cleanupDeferred: task.lastError };
      // Preserve ordinary document/import cleanup, with the final JSON check
      // above added to its existing relational protection.
      try { await fs.unlink(jobFiles.filePath(filename)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      await tx.documentFilePurge.delete({ where: { filename } });
      return { cleanupPending: false, sharedFileRetained: false };
    });
  } catch (error) {
    await prisma.documentFilePurge.updateMany({ where: { filename }, data: { attempts: { increment: 1 } } }).catch(() => {});
    // Do not overwrite the durable policy marker, even when a reference read
    // failed before the task could be loaded or a purge upsert raced this retry.
    await prisma.documentFilePurge.updateMany({ where: { filename, OR: [{ lastError: null }, { lastError: { not: 'REFERENCE_CREATION_NOT_COORDINATED' } }] }, data: { lastError: String(error.code || 'CLEANUP_FAILED').slice(0, 100) } }).catch(() => {});
    return { cleanupPending: true };
  }
}
function startWorker() {
  let running = false;
  const drain = async () => {
    if (running) return; running = true;
    try {
      await transaction(async tx=>{const expired=await tx.bLImportSession.findMany({where:{expiresAt:{lt:new Date()}},take:25});for(const session of expired){await tx.bLImportSession.delete({where:{id:session.id}});await tx.documentFilePurge.upsert({where:{filename:session.filename},create:{filename:session.filename},update:{}});}});
      const rows = await prisma.documentFilePurge.findMany({ where: { OR: [{ lastError: null }, { lastError: { not: 'REFERENCE_CREATION_NOT_COORDINATED' } }] }, orderBy: { requestedAt: 'asc' }, take: 25 }); for (const row of rows) await purge(row.filename);
    }
    catch (error) { console.error('Document cleanup unavailable:', error.code || 'DATABASE_ERROR'); }
    finally { running = false; }
  };
  void drain(); const timer = setInterval(drain, 60000); timer.unref(); return timer;
}
module.exports = { purge, startWorker, prepareStagedUpload };
