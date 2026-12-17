const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { audit, fail, text, transaction } = require('./jpt');
const register = require('./blRegister');
const sea = require('./seaBills');
const files = require('./jobFiles');
const importer = require('./packingImport');

const SESSION_KIND = 'PACKING_EDITOR';
const SAVED = 'PACKING_EDITOR_SAVED';
const PDF = 'application/pdf';
const MAX_BYTES = 5 * 1024 * 1024;
const MODES = ['EXCEL', 'PDF'];
const MIME = { EXCEL: importer.MIME, PDF };
const EXT = { EXCEL: /\.xlsx$/i, PDF: /\.pdf$/i };
const CATEGORY = { EXCEL: ['PACKING_LIST'], PDF: ['DRAFT', 'FINAL', 'LEGACY'] };
const object = value => value != null && typeof value === 'object' && !Array.isArray(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const numberKey = value => String(value ?? '').replace(/\s+/g, '').toUpperCase();

function versionOf(value) {
  const version = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  fail(Number.isSafeInteger(version) && version > 0 && version <= 2147483647, 'Versi B/L tidak valid.');
  return version;
}

function normalizeDraft(draft) {
  const optional = (value, label, max) => text(typeof value === 'string' ? value.trim() : value, label, max, true);
  const quantity = value => {
    if (value == null) return null;
    fail(typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER, 'Jumlah barang harus berupa angka nonnegatif.');
    return value;
  };
  fail(object(draft) && Array.isArray(draft.groups) && draft.groups.length <= 500, 'Data PL harus berisi hingga 500 kelompok penerima/kontainer.');
  let total = 0;
  return {
    sender: optional(draft.sender, 'Pengirim', 1000),
    groups: draft.groups.map(group => {
      fail(object(group) && Array.isArray(group.items) && group.items.length <= 500, 'Kelompok PL harus berisi hingga 500 baris barang.');
      total += group.items.length;
      fail(total <= 5000, 'Data PL maksimal 5000 baris barang.');
      return {
        recipient: optional(group.recipient, 'Penerima', 1000),
        containerNumber: optional(group.containerNumber, 'Nomor kontainer', 100),
        seal: optional(group.seal, 'Segel', 100),
        containerType: optional(group.containerType, 'Tipe kontainer', 100),
        items: group.items.map(item => {
          fail(object(item), 'Baris barang PL tidak valid.');
          return {description: optional(item.description, 'Nama barang', 3000), quantity: quantity(item.quantity), unit: optional(item.unit, 'Satuan', 100)};
        }),
      };
    }),
  };
}

function review(draft, warnings = []) {
  const issues = [...warnings];
  if (!draft.sender) issues.push('Pengirim belum terisi.');
  if (!draft.groups.length) issues.push('Rincian PL belum terbaca. Lengkapi dari file asli.');
  if (draft.groups.some(g => !g.recipient || !g.containerNumber || !g.seal || !g.containerType)) issues.push('Sebagian data penerima/kontainer belum lengkap.');
  if (draft.groups.some(g => !g.items.length || g.items.some(i => !i.description || i.quantity == null || !i.unit))) issues.push('Sebagian rincian, jumlah, atau satuan barang belum lengkap.');
  return {draft: normalizeDraft(draft), issues: [...new Set(issues)]};
}

function excelDraft(parsed) {
  const warnings = parsed.warnings || [];
  const groups = parsed.groups.map(g => ({
    recipient: g.recipientName, containerNumber: g.containerNumber, seal: g.sealNumber,
    containerType: g.containerType ?? null,
    items: g.items.map(item => ({description:item.description, quantity:item.quantity == null ? null : Number(item.quantity), unit:item.packageUnit ?? null})),
  }));
  for (const c of parsed.containers) {
    if (!groups.some(g => g.containerNumber === c.number)) groups.push({containerNumber:c.number, seal:c.seal, containerType:c.containerType, items:[]});
  }
  return review({sender:parsed.sourceHeader?.senderName ?? parsed.sourceHeader?.shipperName ?? parsed.sourceHeader?.partnerName ?? null, groups},
    warnings.filter(w => !/^M3\/TN values/.test(w) || parsed.groups.some(g => g.items.some(i => i.sourceVolume != null))));
}

function pdfDraft(fields, warnings) {
  const recipient = fields.consigneeName;
  const groups = (fields.containers || []).map(c => ({
    recipient, containerNumber:c.number, seal:c.seal, containerType:c.containerType,
    items:c.goodsDescription ? [{description:c.goodsDescription, quantity:null, unit:null}] : [],
  }));
  // Aggregates are evidence at B/L scope only. Candidate containers do not allocate cargo.
  for (const cargo of fields.cargoGroups || []) {
    groups.push({recipient, containerType:cargo.containerType, items:cargo.description ? [{description:cargo.description, quantity:null, unit:null}] : []});
  }
  return review({sender:fields.shipperName, groups}, [...warnings, ...((fields.cargoGroups || []).length ? ['Kelompok muatan B/L belum dialokasikan ke kontainer.'] : [])]);
}

function checkPdfNumbers(numbers, billNumber) {
  fail(numbers.length <= 1, 'PDF memuat beberapa nomor B/L. Pisahkan dokumen sebelum membaca sumber.', 409);
  fail(!numbers.length || !billNumber || numbers[0] === numberKey(billNumber), 'Nomor pada PDF tidak sesuai dengan B/L ini.', 409);
}

function pdfReferences(document, parsed) {
  const keyOf = value => {
    const key = numberKey(value);
    return /^[A-Z0-9][A-Z0-9./-]{2,99}$/.test(key) && /\d/.test(key) ? key : null;
  };
  const numbers = new Set();
  // The register parser is a suggestions reader, not a bundle detector. Scan
  // every page for explicit labels, including multiple labels on one line.
  const label = /(?:^|[\t ;])(?:(?:(?:NO|NOMOR)\.?\s*)?B\s*\/\s*L\b(?:\s*(?:NO|NUMBER)\b\.?)?|BILL\s+OF\s+LADING\s+(?:NO|NUMBER)\b\.?)[\t :#.-]*/gi;
  const valuePattern = /^([A-Z0-9][A-Z0-9./-]*)(?=\s|[,;]|$)/i;
  const delimiter = /^\s*(?:[,;]|(?:AND|DAN)\b)\s*/i;
  for (const page of document.pages) {
    const explicit = new Set(), lines = page.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim(), labels = [...line.matchAll(label)];
      for (const [index, match] of labels.entries()) {
        const tail = line.slice(match.index + match[0].length, labels[index+1]?.index).trim();
        let value = tail || lines[i+1]?.trim() || '';
        // A code split by OCR/column spacing is still one identifier.
        value = value.replace(/^([A-Z]{2,8})\s+(\d{5,})(?=\s|[,;]|$)/i, '$1$2');
        for (let piece = value.match(valuePattern); piece; piece = value.match(valuePattern)) {
          const number = keyOf(piece[1]);
          if (!number) break;
          explicit.add(number);
          value = value.slice(piece[0].length);
          const separator = value.match(delimiter);
          if (!separator) break;
          value = value.slice(separator[0].length);
        }
      }
    }
    const candidate = document.pages.length === 1 ? parsed : require('./blParser').parse({pages:[page]});
    const parserNumbers = [candidate.fields?.billNumber, ...(candidate.referenceBillNumbers || [])].map(keyOf).filter(Boolean);
    // Prefer a full labeled value if the generic parser stopped at a period.
    for (const number of parserNumbers) if (![...explicit].some(full => full.startsWith(number + '.'))) explicit.add(number);
    for (const number of explicit) numbers.add(number);
  }
  return [...numbers];
}

async function guard(db, id, version) {
  const bill = await register.get(db, id);
  fail(bill.version === version, 'B/L berubah. Muat ulang sebelum melanjutkan.', 409);
  fail(!require('./registerLifecycle').isTrashed(bill), 'B/L dalam sampah: hanya baca.', 409);
  await sea.getBill(db, bill.jobId, id, version);
  if (bill.journeyId) {
    fail(bill.journey?.id === bill.journeyId, 'Pengiriman induk tidak tersedia. Muat ulang sebelum melanjutkan.', 409);
    require('./journeys').mutable(bill.journey);
  }
  return bill;
}

async function readBytes(file, mode) {
  const filename = files.filePath(file.filename);
  let handle;
  try {
    handle = await fs.open(filename, 'r');
    const stat = await handle.stat();
    fail(stat.isFile() && stat.size > 0 && stat.size <= MAX_BYTES, 'Pilih file sumber hingga 5 MB.', 415);
    const buffer = await handle.readFile();
    fail(buffer.length > 0 && buffer.length <= MAX_BYTES, 'Pilih file sumber hingga 5 MB.', 415);
    fail(mode === 'PDF' ? buffer.subarray(0,5).toString() === '%PDF-' : buffer.readUInt8(0) === 0x50 && buffer[1] === 0x4b, 'Isi file tidak sesuai dengan jenis sumber PL.', 415);
    return {filename, buffer, hash:digest(buffer)};
  } catch (error) {
    if (error.code === 'ENOENT') fail(false, 'File sumber tidak tersedia. Pilih atau unggah ulang sumber.', 409);
    throw error;
  } finally {
    if (handle) await handle.close();
  }
}

async function inspect(file, mode, bill) {
  const bytes = await readBytes(file, mode);
  if (mode === 'EXCEL') return {...excelDraft(await importer.readOriginal(bytes.buffer, {summaryOnly:true, editorDraft:true})), hash:bytes.hash, numbers:[]};
  const document = await require('./blReader').read(bytes.filename, PDF);
  // The reader addresses the stored original; never persist a hash of different bytes.
  fail((await readBytes(file, mode)).hash === bytes.hash, 'File sumber berubah saat dibaca. Baca ulang file.', 409);
  const parsed = require('./blParser').parse(document);
  const numbers = pdfReferences(document, parsed);
  checkPdfNumbers(numbers, bill.billNumber);
  fail(['BILL_OF_LADING', 'UNKNOWN'].includes(parsed.documentType), 'Pilih PDF B/L, bukan jenis dokumen pengiriman lain.', 422);
  const warnings = [...parsed.warnings, ...(!numbers.length ? ['Nomor B/L tidak terbaca. Periksa PDF asli.'] : [])];
  return {...pdfDraft(parsed.fields, warnings), hash:bytes.hash, numbers};
}

function savedProof(bill, fileId) {
  return (bill.history || []).find(row => row.action === SAVED && row.snapshot?.packingEditor?.source?.fileId === fileId)?.snapshot;
}

function resolveFile(bill, fileId, mode) {
  // The mutable JobDocument slot is not an attachment: later B/L uploads
  // replace its bytes under the same ID. Only immutable attachment rows qualify.
  const file = (bill.files || []).find(row => row.id === fileId && row.filename);
  const proof = savedProof(bill, fileId);
  const known = proof?.packingEditor?.source;
  const owned = file && (!file.billId || file.billId === bill.id) && (!file.scope ||
    file.scope.type === 'BL' && file.scope.billIds?.length === 1 && file.scope.billIds[0] === bill.id);
  fail(owned && file.mimeType === MIME[mode] && (CATEGORY[mode].includes(file.category) ||
    file.category === 'SUPPORTING' && known?.mode === mode && proof.packingEditorFilename === file.filename), 'Pilih lampiran sumber PL yang cocok pada B/L ini.', 404);
  if (known) fail(known.mode === mode && proof.packingEditorFilename === file.filename, 'Lampiran sumber PL berubah. Pilih sumber lain.', 409);
  return {file, proof};
}

async function verifyHash(file, mode, expected) {
  let bytes;
  try { bytes = await readBytes(file, mode); }
  catch (error) { if (error.status === 415) fail(false, 'File sumber PL berubah. Pilih atau unggah ulang sumber.', 409); throw error; }
  fail(bytes.hash === expected, 'File sumber PL berubah. Pilih atau unggah ulang sumber.', 409);
  return bytes.hash;
}

// Publication uses the edited draft, but a file-backed source must still be
// attached and match the original bytes recorded by this editor.
async function verifySavedSource(bill) {
  const editor = bill.registerData?.packingEditor;
  const source = editor?.source;
  const prefix = `B/L ${bill.billNumber}: `;
  const unavailable = 'File asli editor PL tidak tersedia atau telah berubah. Pilih sumber dan simpan ulang PL.';
  if (source?.mode === 'MANUAL') {
    fail(source.fileId === undefined && source.hash === undefined, prefix + unavailable, 409);
    return;
  }
  fail(source && MODES.includes(source.mode) && typeof source.fileId === 'string' && /^[a-f0-9]{64}$/.test(source.hash), prefix + unavailable, 409);
  try {
    const {file,proof} = resolveFile(bill, source.fileId, source.mode);
    fail(proof?.packingEditor.revision === editor.revision && proof?.packingEditor.source.hash === source.hash, unavailable, 409);
    if (source.mode === 'PDF') {
      fail(Array.isArray(proof.packingEditorPdfNumbers), unavailable, 409);
      checkPdfNumbers(proof.packingEditorPdfNumbers, bill.billNumber);
    }
    await verifyHash(file, source.mode, source.hash);
  } catch (error) {
    if (error.status === 404 || error.status === 409) fail(false, prefix + error.message, 409);
    throw error;
  }
}

async function preview(db, user, id, body, upload, onStageMayCommit) {
  fail(object(body) && MODES.includes(body.mode), 'Pilih sumber Excel atau PDF.');
  const {mode} = body;
  const version = versionOf(body.version);
  fail(body.sessionId === undefined && (upload ? body.sourceFileId === undefined : body.sourceFileId !== undefined), 'Gunakan salah satu: unggah file atau pilih lampiran sumber.');
  const bill = await guard(db, id, version);
  let file, proof;
  if (upload) {
    const originalName = text(upload.originalname, 'Nama file sumber', 255);
    fail(EXT[mode].test(originalName), 'Ekstensi file tidak cocok dengan sumber PL.', 415);
    file = {filename:upload.filename, originalName, mimeType:MIME[mode], size:upload.size};
  } else {
    ({file,proof} = resolveFile(bill, text(body.sourceFileId, 'Lampiran sumber', 100), mode));
    if (proof) await verifyHash(file, mode, proof.packingEditor.source.hash);
  }
  const result = await inspect(file, mode, bill);
  let source;
  if (upload) {
    const session = await transaction(async tx => {
      const current = await guard(tx, id, version);
      checkPdfNumbers(result.numbers, current.billNumber);
      const staged = await tx.bLImportSession.create({data:{...file, hash:result.hash, createdById:user.id,
        extracted:{kind:SESSION_KIND, billId:id, version, mode, numbers:result.numbers}, expiresAt:new Date(Date.now()+24*60*60*1000)}});
      // Guard/insert rejection aborts this callback. After it returns, an
      // outer transaction error may instead mean commit acknowledgement lost.
      onStageMayCommit();
      return staged;
    });
    source = {mode, sessionId:session.id, name:file.originalName};
  } else {
    const current = await guard(db, id, version);
    const now = resolveFile(current, file.id, mode).file;
    fail(now.filename === file.filename, 'Lampiran sumber PL berubah. Pilih sumber lagi.', 409);
    checkPdfNumbers(result.numbers, current.billNumber);
    source = {mode, fileId:file.id, name:file.originalName, previewHash:result.hash, previewVersion:version};
  }
  return {id:bill.id, version:bill.version, source, draft:result.draft, issues:result.issues};
}

function saveInput(body) {
  fail(object(body) && object(body.source), 'Pilih sumber data PL.');
  const {mode, sessionId, fileId, previewHash, previewVersion} = body.source;
  fail(mode === 'MANUAL' || MODES.includes(mode), 'Pilih sumber data PL.');
  fail(mode === 'MANUAL' ? sessionId === undefined && fileId === undefined : (sessionId === undefined) !== (fileId === undefined), 'Gunakan satu sumber data PL.');
  const version=versionOf(body.version);
  const previewed=previewHash!==undefined||previewVersion!==undefined;
  fail(!previewed||fileId!==undefined&&typeof previewHash==='string'&&/^[a-f0-9]{64}$/.test(previewHash)&&previewVersion===version,'Baca file sumber pada versi B/L ini sebelum menyimpan PL.');
  return {version, mode, previewHash,
    sessionId:sessionId === undefined ? null : text(sessionId, 'Sesi sumber', 100),
    fileId:fileId === undefined ? null : text(fileId, 'Lampiran sumber', 100), draft:normalizeDraft(body.draft)};
}

function sourceRetry(message,status=409) {
  return Object.assign(new Error(message),{status,editorSourceRetry:true});
}

function attachOriginal(tx, bill, user, file) {
  return tx.seaBillFile.create({data:{billId:bill.id, category:'SUPPORTING', contentVersion:bill.contentVersion,
    filename:file.filename, originalName:file.originalName, mimeType:file.mimeType, size:file.size,
    note:'File asli sumber editor Packing List.', uploadedById:user.id}});
}

async function persistDraft(tx, user, bill, draft, source, filename, numbers = []) {
  const {id, version} = bill;
  const packingEditor = {revision:randomUUID(), source, ...draft};
  const saved = await tx.seaBill.updateMany({where:{id, version}, data:{registerData:{...bill.registerData, packingEditor}, version:{increment:1}}});
  fail(saved.count === 1, 'B/L berubah. Muat ulang sebelum menyimpan PL.', 409);
  const snapshot = {packingEditor, ...(filename ? {packingEditorFilename:filename} : {}), ...(source.mode === 'PDF' ? {packingEditorPdfNumbers:numbers} : {})};
  await tx.seaBillRevision.create({data:{billId:id, version:version+1, action:SAVED, createdById:user.id, snapshot}});
  return packingEditor;
}

// This stage belongs to the combined create flow, never to an existing B/L.
const MANUAL_ENTRY_PACKING_KIND = 'MANUAL_ENTRY_PACKING';
async function stageManualEntryExcel(db, user, upload, onStageAttempt) {
  fail(upload, 'Pilih file Excel sumber PL.');
  const originalName = text(upload.originalname, 'Nama file sumber', 255);
  fail(EXT.EXCEL.test(originalName), 'Gunakan file sumber .xlsx.', 415);
  const file = {filename:upload.filename, originalName, mimeType:MIME.EXCEL, size:upload.size};
  const {hash,draft,issues} = await inspect(file, 'EXCEL');
  onStageAttempt();
  const session = await db.bLImportSession.create({data:{...file, hash, createdById:user.id,
    extracted:{kind:MANUAL_ENTRY_PACKING_KIND, mode:'EXCEL'}, expiresAt:new Date(Date.now()+24*60*60*1000)}});
  return {sessionId:session.id, name:originalName, sourceHash:hash, draft, issues};
}

async function manualEntryExcel(tx, user, sessionId) {
  const session = await tx.bLImportSession.findUnique({where:{id:sessionId}});
  if (!session || session.createdById !== user.id || session.extracted?.kind !== MANUAL_ENTRY_PACKING_KIND) {
    throw sourceRetry('Pratinjau sumber PL tidak ditemukan. Unggah kembali file.', 404);
  }
  if (!(session.expiresAt > new Date())) throw sourceRetry('Pratinjau sumber PL kedaluwarsa. Unggah kembali file.', 410);
  if (session.extracted.mode !== 'EXCEL' || session.extracted.saved || session.mimeType !== MIME.EXCEL || !EXT.EXCEL.test(session.originalName) || !/^[a-f0-9]{64}$/.test(session.hash)) {
    throw sourceRetry('Pratinjau tidak cocok dengan sumber Excel PL.', 409);
  }
  try { await verifyHash(session, 'EXCEL', session.hash); }
  catch (error) { if (error.status === 409) throw sourceRetry(error.message); throw error; }
  return session;
}

async function saveManualEntryExcel(tx, user, bill, draft, session) {
  const file = await attachOriginal(tx, bill, user, session);
  const editor = await persistDraft(tx, user, bill, draft, {mode:'EXCEL',fileId:file.id,name:session.originalName,hash:session.hash}, session.filename);
  await tx.bLImportSession.delete({where:{id:session.id}});
  await audit(tx, user, SAVED, 'JobOrder', bill.jobId, {seaBillId:bill.id,version:bill.version+1,fileId:file.id});
  return {file,editor};
}

// Internal entry point: called for a newly created, transaction-owned B/L only.
async function saveManualDraft(tx, user, bill, draft) {
  const packingEditor = await persistDraft(tx, user, bill, normalizeDraft(draft), {mode:'MANUAL'});
  await audit(tx, user, SAVED, 'JobOrder', bill.jobId, {seaBillId:bill.id,version:bill.version+1});
  return packingEditor;
}

async function save(db, user, id, body) {
  let input;
  try { input = saveInput(body); }
  catch (error) {
    // This synchronous payload check runs before any DB, file, or staging work.
    if (error.status === 400 || error.status === 422) error.editorValidation = true;
    throw error;
  }
  const {version, mode, sessionId, fileId, previewHash, draft} = input;
  let preflight;
  if (fileId) {
    const bill = await guard(db, id, version);
    const {file,proof} = resolveFile(bill, fileId, mode);
    fail(proof||previewHash,'Baca file sumber pada versi B/L ini sebelum menyimpan PL.');
    if (proof) {
      const hash = await verifyHash(file, mode, proof.packingEditor.source.hash);
      preflight = {file, hash, numbers:proof.packingEditorPdfNumbers || []};
    } else {
      // Do not run local OCR inside a write transaction.
      const {hash,numbers} = await inspect(file, mode, bill);
      preflight = {file, hash, numbers};
    }
    if(previewHash && preflight.hash!==previewHash)throw sourceRetry('File sumber PL berubah setelah dibaca. Baca ulang atau pilih sumber lain.');
  }
  const run = db?.$transaction ? work => db.$transaction(work, {isolationLevel:'Serializable',timeout:20000}) : transaction;
  return run(async tx => {
    const bill = await guard(tx, id, version);
    let file, session, hash, numbers = [];
    if (sessionId) {
      session = await tx.bLImportSession.findUnique({where:{id:sessionId}});
      if (!session || session.createdById !== user.id || session.extracted?.kind !== SESSION_KIND) {
        throw sourceRetry('Pratinjau sumber PL tidak ditemukan. Unggah kembali file.', 404);
      }
      fail(session.extracted.billId === id && session.extracted.version === version && session.extracted.mode === mode && session.mimeType === MIME[mode], 'Pratinjau tidak cocok dengan B/L, versi, atau sumber PL ini.', 409);
      if(!(session.expiresAt > new Date()))throw sourceRetry('Pratinjau sumber PL kedaluwarsa. Unggah kembali file.',410);
      hash = await verifyHash(session, mode, session.hash);
      numbers = session.extracted.numbers;
      checkPdfNumbers(numbers, bill.billNumber);
      file = await attachOriginal(tx, bill, user, session);
    } else if (fileId) {
      ({file} = resolveFile(bill, fileId, mode));
      fail(file.filename === preflight.file.filename, 'Lampiran sumber PL berubah. Pilih sumber lagi.', 409);
      hash = await verifyHash(file, mode, preflight.hash);
      numbers = preflight.numbers;
      checkPdfNumbers(numbers, bill.billNumber);
    }
    const source = {mode, ...(file ? {fileId:file.id, name:file.originalName, hash} : {})};
    await persistDraft(tx, user, bill, draft, source, file?.filename, numbers);
    if (session) await tx.bLImportSession.delete({where:{id:session.id}});
    await audit(tx, user, SAVED, 'JobOrder', bill.jobId, {seaBillId:id,version:version+1, ...(file ? {fileId:file.id} : {})});
    return register.present(await register.get(tx, id));
  });
}

module.exports = { preview, save, saveManualDraft, normalizeDraft, pdfDraft, verifySavedSource, pdfReferences,
  stageManualEntryExcel, manualEntryExcel, saveManualEntryExcel, SAVED };
