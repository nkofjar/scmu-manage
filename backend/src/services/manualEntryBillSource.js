const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { audit, fail } = require('./jpt');
const files = require('./jobFiles');
const sea = require('./seaBills');
const packing = require('./packingEditor');
const PDF = 'application/pdf';
const SPLIT_ORIGINAL = 'BL_SPLIT_ORIGINAL';
const MAX_BYTES = 5 * 1024 * 1024;
const splitProofs = new Map(); // Bounded cache of classification only, keyed by exact original bytes.
const splitEvidence = Symbol('split B/L evidence');
const hashOf = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceError = (message,status=409) => Object.assign(new Error(message), {status,manualEntryStageError:true});
const unavailable = (message,sessionId,status=409) => Object.assign(sourceError(message,status), {
  manualEntryUnavailable:{kind:'BL',sessionId},
});

async function sessionFor(tx,user,id) {
  const session = await tx.bLImportSession.findUnique({where:{id}});
  if (!session) throw unavailable('Pratinjau PDF B/L tidak ditemukan. Unggah kembali file.',id,404);
  if (session.createdById !== user.id || session.extracted?.batch !== true || session.extracted.kind != null || session.extracted.sourceBillId != null || session.extracted.sourceFileId != null) {
    throw sourceError('Pratinjau PDF B/L tidak ditemukan. Unggah kembali file.',404);
  }
  if (!(session.expiresAt > new Date())) throw unavailable('Pratinjau PDF B/L kedaluwarsa. Unggah kembali file.',id,410);
  if (session.extracted.saved) throw sourceError('Sumber PDF B/L sudah disimpan. Unggah kembali file.');
  if (session.extracted.split) throw sourceError('PDF ini sudah dipisahkan. Gunakan dokumen hasil pemisahan.');
  if (session.mimeType !== PDF) throw sourceError('Gunakan PDF sebagai sumber B/L.',415);
  if (!['BILL_OF_LADING','UNKNOWN'].includes(session.extracted.documentType)) throw sourceError('Pilih PDF B/L, bukan jenis dokumen lain.',422);
  const split = session.extracted.splitSource;
  if (split && (!Number.isInteger(split.startPage) || !Number.isInteger(split.endPage) || split.startPage < 1 || split.endPage < split.startPage || !/^[a-f0-9]{64}$/.test(split.hash))) {
    throw sourceError('Sumber pemisahan PDF tidak valid. Unggah kembali file.');
  }
  return session;
}

async function verifyBytes(session) {
  const changed = 'File asli B/L tidak tersedia atau berubah. Unggah kembali file.';
  const filename = files.filePath(session.filename);
  let handle;
  try {
    handle = await fs.open(filename,'r');
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_BYTES || stat.size !== session.size) throw sourceError(changed);
    const bytes = await handle.readFile();
    if (bytes.length !== session.size || bytes.subarray(0,5).toString() !== '%PDF-' || hashOf(bytes) !== session.hash) throw sourceError(changed);
    return {filename,bytes};
  } catch (error) {
    if (error.code === 'ENOENT') throw unavailable(changed,session.id);
    throw error;
  } finally {
    if (handle) await handle.close();
  }
}

async function readSplitBytes(bytes) {
  // The reader opens a path asynchronously. Give it a private snapshot of the
  // bytes we hashed, not a second open of the staged file.
  const dir = await fs.mkdtemp(join(tmpdir(),'scmu-split-pdf-'));
  try {
    const filename = join(dir,'source.pdf');
    await fs.writeFile(filename,bytes,{flag:'wx',mode:0o600});
    return await require('./blReader').read(filename,PDF);
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
  }
}

// Verify page-level identity even for explicitly split (manual-only) children.
// Never keep a transaction open during the local PDF reader/OCR work.
async function inspect(db,user,id,{qualifySplit = false} = {}) {
  const session = await sessionFor(db,user,id);
  const {splitSource} = session.extracted;
  if (qualifySplit && !splitSource) throw sourceError('Pilih hasil pemisahan PDF B/L.');
  const {filename,bytes} = await verifyBytes(session);
  const proof = session.extracted.manualEntryPdfProof;
  if (!splitSource && proof?.hash === session.hash && Number.isSafeInteger(proof.referenceCount) && proof.referenceCount >= 0) {
    if (proof.referenceCount > 1) throw sourceError('PDF memuat beberapa nomor B/L. Pisahkan dokumen terlebih dahulu.');
    return session;
  }
  if (splitSource && splitProofs.has(session.hash)) return {...session,[splitEvidence]:session.hash};
  let document;
  try { document = splitSource ? await readSplitBytes(bytes) : await require('./blReader').read(filename, PDF); }
  catch (error) {
    if (error.status === 422) throw sourceError('PDF B/L tidak dapat dibaca. Unggah PDF lain atau lepas file untuk menyimpan isian manual.',422);
    if ([429,503].includes(error.status)) throw sourceError('Pembaca PDF B/L belum tersedia. Coba lagi atau lepas file untuk menyimpan isian manual.',422);
    throw error;
  }
  await verifyBytes(session);
  const parsed = require('./blParser').parse(document);
  if (!['BILL_OF_LADING','UNKNOWN'].includes(parsed.documentType)) throw sourceError('Pilih PDF B/L, bukan jenis dokumen lain.',422);
  const references = packing.pdfReferences(document,parsed);
  if (references.length > 1) throw sourceError('PDF memuat beberapa nomor B/L. Pisahkan dokumen terlebih dahulu.');
  if (splitSource) {
    if (parsed.documentType !== 'BILL_OF_LADING' && references.length !== 1) {
      throw sourceError('Halaman hasil pisah tidak dikenali sebagai B/L.',422);
    }
    if (splitProofs.size >= 128) splitProofs.delete(splitProofs.keys().next().value);
    splitProofs.set(session.hash,true);
    return {...session,[splitEvidence]:session.hash};
  }
  return session;
}

async function splitParent(tx,user,child) {
  const split = child.extracted.splitSource;
  if (!split) return null;
  const parent = await tx.bLImportSession.findUnique({where:{id:split.sessionId}});
  if (!parent) throw unavailable('PDF asli sebelum dipisahkan tidak tersedia atau berubah. Unggah kembali file.',child.id);
  const manifest = parent.extracted?.split;
  let range;
  if (Array.isArray(manifest?.children) && typeof manifest.key === 'string') {
    const index = manifest.children.findIndex(entry=>entry.id === child.id);
    const ranges = JSON.parse(manifest.key);
    if (index >= 0 && Array.isArray(ranges) && ranges.length === manifest.children.length) range = ranges[index];
  }
  if (parent.createdById !== user.id || parent.extracted?.batch !== true || parent.extracted.kind != null ||
      parent.extracted.splitSource || parent.extracted.saved || parent.mimeType !== PDF || parent.filename === child.filename ||
      parent.filename !== split.filename || parent.originalName !== split.originalName || parent.hash !== split.hash ||
      manifest?.pageCount !== split.pageCount || range?.start !== split.startPage || range?.end !== split.endPage ||
      split.endPage > split.pageCount) {
    throw sourceError('PDF asli sebelum dipisahkan tidak tersedia atau berubah. Unggah kembali file.');
  }
  if (!(parent.expiresAt > new Date())) throw unavailable('PDF asli sebelum dipisahkan kedaluwarsa. Unggah kembali file.',child.id);
  try { await verifyBytes(parent); }
  catch (error) {
    if (error.manualEntryUnavailable) throw unavailable(error.message,child.id,error.status);
    throw error;
  }
  return parent;
}

async function sameSource(tx,user,proof) {
  const session = await sessionFor(tx,user,proof.id);
  const {splitSource} = session.extracted;
  if (session.hash !== proof.hash || session.filename !== proof.filename ||
      !isDeepStrictEqual(splitSource,proof.extracted.splitSource) || (splitSource && proof[splitEvidence] !== session.hash)) {
    throw sourceError('Sumber PDF B/L berubah. Unggah kembali file.');
  }
  await verifyBytes(session);
  return {...session,parent:await splitParent(tx,user,session)};
}

function checkUnique(sessions) {
  for (const [i,file] of sessions.entries()) {
    const split = file.extracted.splitSource;
    for (const prior of sessions.slice(0,i)) {
      const other = prior.extracted.splitSource;
      const same = file.hash === prior.hash || !split && file.hash === other?.hash || !other && prior.hash === split?.hash ||
        split && other && split.hash === other.hash && split.startPage <= other.endPage && other.startPage <= split.endPage;
      if (same) throw sourceError('PDF B/L atau halaman sumber yang sama tidak dapat digunakan untuk beberapa B/L.');
    }
  }
}

async function attach(tx,user,bill,session,normalized) {
  const original = session.extracted;
  const after = await sea.attach(tx,user,bill.jobId,bill.id,{version:bill.version,category:'DRAFT',note:'File asli sumber entri B/L.'},
    {filename:session.filename,originalname:session.originalName,mimetype:session.mimeType,size:session.size});
  const file = after.files.find(f=>f.category==='DRAFT'&&f.filename===session.filename);
  fail(file,'Lampiran PDF B/L tidak dapat diverifikasi.',500);
  // One link per bill, sharing the existing immutable original bytes. Do not
  // run sea.attach for this category: only the child is the current B/L PDF.
  const splitOriginal = session.parent ? await tx.seaBillFile.create({data:{
    billId:bill.id,category:SPLIT_ORIGINAL,contentVersion:after.contentVersion,filename:session.parent.filename,
    originalName:session.parent.originalName,mimeType:session.parent.mimeType,size:session.parent.size,
    uploadedById:user.id,note:'File asli sebelum pemisahan halaman B/L.',
  }}) : null;
  const provenance = {fileId:file.id,hash:session.hash,parser:original.parser ?? null,
    ...(splitOriginal?{splitSource:{...original.splitSource,fileId:splitOriginal.id}}:{}),savedById:user.id,savedAt:new Date().toISOString()};
  const {billNumber,shipperName,consigneeName} = normalized.fields;
  // Unified Save claims an original and records the form contents; it does not certify a PDF review.
  const data = {documentState:{blMissing:false},documentImports:[{...provenance,category:'DRAFT'}],
    blSourceData:{...provenance,sessionId:session.id,originalFields:original.fields ?? {},
      savedFields:{billNumber,shipperName,consigneeName,register:{cargoDescription:normalized.ops.register.cargoDescription}}}};
  await tx.seaBill.update({where:{id:bill.id},data:{registerData:{...after.registerData,...data}}});
  const result = {billIds:[bill.id],fileIds:[file.id],journeyIds:[bill.journeyId],documentType:'BILL_OF_LADING',createdBillIds:[bill.id],attachedBillIds:[],savedAt:provenance.savedAt};
  await tx.bLImportSession.update({where:{id:session.id},data:{extracted:{...original,manualEntryClaimed:true,saved:result}}});
  await audit(tx,user,'DOCUMENT_BATCH_SAVED','JobOrder',bill.jobId,{seaBillId:bill.id,...provenance,documentType:result.documentType});
  return {bill:{...after,registerData:{...after.registerData,...data}},data,file,splitOriginal};
}

module.exports = { inspect, sameSource, checkUnique, attach, SPLIT_ORIGINAL };
