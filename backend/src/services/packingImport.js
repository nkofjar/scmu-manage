const ExcelJS = require('exceljs');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const { Prisma } = require('@prisma/client');
const { fail, audit } = require('./jpt');
const files = require('./jobFiles');
const workspace = require('./blWorkspace');
const register = require('./blRegister');
const sea = require('./seaBills');

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const canonical = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Inspect ZIP directory before ExcelJS decompresses it. No macro-enabled or encrypted workbooks.
function validateArchive(buffer) {
  fail(buffer.length >= 22 && buffer.length <= 5 * 1024 * 1024 && buffer.readUInt32LE(0) === 0x04034b50, 'Select an XLSX workbook, maximum 5 MB', 415);
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  fail(end >= 0, 'Invalid XLSX archive', 415);
  const count = buffer.readUInt16LE(end + 10); let offset = buffer.readUInt32LE(end + 16); let expanded = 0;
  fail(count > 0 && count <= 2048 && buffer.readUInt16LE(end + 4) === 0, 'Workbook archive is too complex', 415);
  const names = new Set();
  for (let i = 0; i < count; i++) {
    fail(offset + 46 <= end && buffer.readUInt32LE(offset) === 0x02014b50, 'Invalid XLSX directory', 415);
    const length = buffer.readUInt16LE(offset + 28);
    const size = buffer.readUInt32LE(offset + 24); expanded += size;
    fail(!(buffer.readUInt16LE(offset + 8) & 1) && size < 0xffffffff && expanded <= 32 * 1024 * 1024, 'Encrypted or expanded workbook exceeds limits', 415);
    fail(offset + 46 + length <= end, 'Invalid XLSX entry', 415);
    const name = buffer.subarray(offset + 46, offset + 46 + length).toString();
    fail(!/vbaProject|externalLinks\//i.test(name), 'Macros and external workbook links are not supported', 415);
    names.add(name);
    offset += 46 + length + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  fail(names.has('[Content_Types].xml') && names.has('xl/workbook.xml'), 'File is not an XLSX workbook', 415);
}

function valueOf(cell, warnings, location) {
  const value = cell.value;
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (value.formula || value.sharedFormula) {
      if (value.result == null) warnings.add(`${location}: formula has no cached value`);
      return typeof value.result === 'number' || typeof value.result === 'string' ? value.result : null;
    }
    if (value.richText) return value.richText.map(part => part.text).join('');
    if (value.hyperlink) return String(value.text || '');
    return null;
  }
  return value;
}
function numeric(value, scale = 4) {
  if (value == null || String(value).trim() === '') return null;
  const input = typeof value === 'string' ? value.trim().replace(',', '.') : value;
  try { const n = new Prisma.Decimal(input); return n.isFinite() && n.gte(0) && n.lte(1000000) ? (scale == null ? n : n.toDecimalPlaces(scale)).toString() : null; } catch { return null; }
}
const total = (items, key) => items.reduce((n, item) => n.plus(item[key] || 0), new Prisma.Decimal(0)).toString();
const unitKey = unit => /^(?:COLY|COLLY|COLLI|COLI|KOLI)$/i.test(unit||'') ? 'KOLI' : unit?.trim().toUpperCase() || null;
function editorTotals(items) {
  const units = new Map(); let complete = items.length>0;
  for (const item of items) {
    const unit=unitKey(item.packageUnit);
    if (!unit) { complete=false; continue; }
    if (item.quantity==null) { complete=false; units.set(unit,null); }
    else if (units.get(unit)!==null) units.set(unit,(units.get(unit)||new Prisma.Decimal(0)).plus(item.quantity));
  }
  const comparable=complete&&units.size===1;
  const unit=comparable?units.keys().next().value:null;
  return {unit,value:unit?units.get(unit):null,byUnit:Object.fromEntries([...units].map(([key,value])=>[key,value===null?null:Number(value)]))};
}

async function parseWorkbook(buffer,{summaryOnly=false,editorDraft=false}={}) {
  fail(Buffer.isBuffer(buffer) && buffer.length >= 22, 'Invalid XLSX file', 415);
  validateArchive(buffer);
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(buffer); } catch { fail(false, 'Workbook cannot be read; use an unencrypted XLSX file', 415); }
  fail(book.worksheets.length <= 60, 'Import up to 60 worksheets at a time');
  const warnings = new Set(); const groups = []; const containers = new Map(); const headings = []; const sourceHeader={};
  // Source documents retain text within the bounded workbook; the manual import
  // branch still uses its existing normalized field limits.
  const sourceText = (value, limit) => summaryOnly ? value : value.slice(0, limit);
  const headerLabels={partnerName:/^(?:MITRA|NAMA PERUSAHAAN)(?=\s*:|\s*$)\s*:?\s*/i,vesselName:/^(?:KAPAL|NAMA KAPAL)(?=\s*:|\s*$)\s*:?\s*/i,voyageNumber:/^(?:VOY(?:AGE)?|NO\.? PELAYARAN)(?=\s*:|\s*$)\s*:?\s*/i,billNumber:/^(?:NO\.?\s*B\/?L|NOMOR\s+B\/?L)(?=\s*:|\s*$)\s*:?\s*/i,departureDate:/^(?:BERANGKAT|TGL\.? BERANGKAT|ETD)(?=\s*:|\s*$)\s*:?\s*/i,arrivalDate:/^(?:TIBA|TGL\.? TIBA|ETA)(?=\s*:|\s*$)\s*:?\s*/i,storageDate:/^(?:TGL\.? STORAGE|STORAGE)(?=\s*:|\s*$)\s*:?\s*/i,demurrageDate:/^(?:TGL\.? DEM[OU]R+AGE|DEM[OU]R+AGE)(?=\s*:|\s*$)\s*:?\s*/i};
  if (editorDraft) headerLabels.senderName = /^(?:PENGIRIM|SHIPPER|SENDER)(?=\s*:|\s*$)\s*:?\s*/i;
  let visited = 0;
  for (const sheet of book.worksheets) {
    fail(sheet.rowCount <= 10000 && sheet.columnCount <= 100, 'Worksheet exceeds import limits');
    let currentContainer = null; let group = null; let columns = null; let packageUnit = null;
    for (let r = 1; r <= sheet.rowCount; r++) {
      const location = `${sheet.name}!${r}`; const row = sheet.getRow(r);
      visited += row.cellCount; fail(visited <= 200000, 'Workbook exceeds cell import limit');
      const values = Array.from({ length: Math.min(sheet.columnCount, 100) }, (_, i) => {const cell=row.getCell(i+1);return summaryOnly&&cell.isMerged&&cell.master.address!==cell.address?null:valueOf(cell,warnings,location);});
      const labels = values.map(v => String(v ?? '').trim()); const line = labels.join(' ').replace(/\s+/g, ' ').trim();
      if (!line) continue;
      const firstLabel = labels.find(Boolean);
      // Recognized package/description cells take precedence over every source
      // structural recognizer, including header extraction and column changes.
      const cargoRow = summaryOnly && columns && numeric(values[columns.packages], null) != null && labels[columns.description];
      // Source reading accounts for every nonempty row: only known non-cargo
      // structure may be skipped, never arbitrary content in an unknown table.
      const metadataRow = Object.values(headerLabels).some(regex => regex.test(firstLabel))
        || /^(?:ALAMAT|ADDRESS|TELP|TELEPON|PHONE|CATATAN|NOTE|NOTES|KETERANGAN|REMARKS?)\s*:/i.test(firstLabel)
        || /^(?:PACKING\s*LIST|DAFTAR\s*BARANG)\s*$/i.test(line)
        || /^KM[.\s].*\bV(?:OY)?[.\s/\d]/i.test(line);
      if (!cargoRow) for(const [key,regex]of Object.entries(headerLabels))for(let c=0;c<labels.length;c++)if(regex.test(labels[c])){
        const tail=labels[c].replace(regex,'').trim();let value=tail;
        if(!value)for(let next=c+1;next<Math.min(c+4,labels.length);next++){if(!labels[next]||labels[next]===':')continue;if(Object.values(headerLabels).some(r=>r.test(labels[next])))break;value=labels[next].replace(/^:\s*/,'');break;}
        if(value&&value.length<=200&&!Object.values(headerLabels).some(r=>r.test(value))){if(sourceHeader[key]&&sourceHeader[key]!==value)warnings.add(`Source header ${key} differs; review the original document`);else sourceHeader[key]=value;}
      }
      if (!cargoRow && /\bKM[.\s]/i.test(line) && /\bV(?:OY)?[.\s/\d]/i.test(line) && headings.length < 20 && !headings.includes(line)) headings.push(line.slice(0, 1000));
      // Source headings occupy their own row/cell, not a cargo description.
      const container = !cargoRow && (summaryOnly
        ? firstLabel.match(/^(?:\d+\s+)?([A-Z]{4})\s*([\d.\s-]{7,18})\s*\/\s*SEAL\s*[:.]?\s*([A-Z0-9-]+)/i)
        : line.match(/\b([A-Z]{4})\s*([\d.\s-]{7,18})\s*\/\s*SEAL\s*[:.]?\s*([A-Z0-9-]+)/i));
      if (container) {
        const number = canonical(container[1] + container[2]);
        if (/^[A-Z]{4}\d{7}$/.test(number)) {
          if (currentContainer?.number !== number) group = null;
          const printedSize = line.match(/(?:\b(?:SIZE|UKURAN|TYPE|TIPE)\s*[:.]?\s*|\/\s*)(20|21|40|45)\s*(?:FT|FEET|['′]|DV|HC|GP)?\b/i);
          const printedType = editorDraft && line.match(/\b(?:TYPE|TIPE)\s*[:.]?\s*((?:20|21|40|45)\s*(?:FG|FB|GP|DC|HC|ST|DV))\b/i)?.[1];
          currentContainer = { number, seal: container[3].toUpperCase(), ...(printedSize ? {size:printedSize[1]} : {}), ...(printedType ? {containerType:printedType} : {}) };
          const old = containers.get(number);
          if (old && old.seal !== currentContainer.seal) warnings.add(`${location}: conflicting seals for ${number}`);
          if (old?.size && currentContainer.size && old.size !== currentContainer.size) warnings.add(`${location}: conflicting ukuran for ${number}`);
          containers.set(number, currentContainer);
          continue;
        }
      }
      // Never let an incomplete/new container heading inherit the previous owner.
      if (summaryOnly && !cargoRow && /(?:\b[A-Z]{4}\s*\d{7}\b|\/\s*SEAL\b)/i.test(firstLabel)) {
        warnings.add(`${location}: conflicting or incomplete container header; review the entire source`);
        currentContainer = null; group = null; continue;
      }
      const mark = !cargoRow && line.match(/^MERK\s*:\s*(.*)/i);
      if (mark) {
        if (!currentContainer) { warnings.add(`${location}: recipient has no container header`); group = null; continue; }
        group = { id: `group-${groups.length + 1}`, containerNumber: currentContainer.number, sealNumber: currentContainer.seal, ...(currentContainer.size ? {size:currentContainer.size} : {}),
          ...(currentContainer.containerType ? {containerType:currentContainer.containerType} : {}),
          recipientName: sourceText(mark[1], 250), recipientAddress: null, recipientPhone: null,
          sourceMark: sourceText(mark[1], 1500), sourceSheet: sheet.name, sourceRow: r, items: [], notes: null };
        groups.push(group); continue;
      }
      if (!cargoRow && labels.some(v => /^COL[LYI]/i.test(v)) && labels.some(v => /NAMA\s*BARANG/i.test(v))) {
        const find = regex => labels.findIndex(v => regex.test(v));
        const dimensions = find(/^UKURAN/i);
        columns = { packages: find(/^COL[LYI]/i), description: find(/NAMA\s*BARANG/i), itemDate: find(/^TGL$/i), shop: find(/^TOKO$/i), dimensions: dimensions >= 0 ? dimensions : columns?.dimensions ?? -1, volume: find(/M3|M³|CBM/i), unit: find(/^(?:SATUAN|UNIT|UOM)$/i) };
        if (summaryOnly) {
          if (!/^(?:COLY|COLLY|COLLI|COLI|KOLI)\s*$/i.test(labels[columns.packages])) warnings.add(`${location}: satuan / unit kemasan tidak jelas atau bertentangan: ${labels[columns.packages]}`);
          for (const label of labels.filter(Boolean)) {
            if (/^(?:SATUAN|UNIT|UOM)(?=$|[^A-Z0-9])/i.test(label) && !/^(?:SATUAN|UNIT|UOM)$/i.test(label)) warnings.add(`${location}: satuan / unit kemasan tidak didukung: ${label}`);
            if (!/^(?:COL[LYI]|NAMA\s*BARANG|UKURAN)/i.test(label) && !/^(?:TGL|TOKO|SATUAN|UNIT|UOM|P|L|T|NO\.?)$/i.test(label) && !/M3|M³|CBM/i.test(label)) warnings.add(`${location}: unrecognized source content: unsupported table column ${label}`);
          }
        }
        if (editorDraft) packageUnit = /^(?:COLY|COLLY|COLLI|COLI|KOLI)$/i.test(labels[columns.packages]) ? 'KOLI' : null;
        // Merged UKURAN header repeats across E:G. Dimension subheader is on the next row.
        continue;
      }
      if (summaryOnly && !cargoRow && (metadataRow || columns && labels.filter(Boolean).every(label => /^(?:P|L|T|PANJANG|LEBAR|TINGGI)$/i.test(label)))) continue;
      if (!columns || !group) {
        if (summaryOnly) warnings.add(`${location}: unrecognized source content; cargo cannot be safely extracted`);
        continue;
      }
      const subtotal = summaryOnly
        ? !cargoRow && labels.some(label => /^(?:SUB\s*TOTAL|TOTAL)\s*:?\s*$/i.test(label))
        : /SUB\s*TOTAL|^TOTAL\b/i.test(line);
      if (subtotal) {
        const printed=numeric(values[columns.packages],editorDraft?null:4);
        if (/SUB\s*TOTAL/i.test(line) && printed!=null) {
          if (editorDraft) {
            const expected=editorTotals(group.items),printedUnit=unitKey(labels[columns.unit]||packageUnit);
            if (!expected.value||!printedUnit||expected.unit!==printedUnit) warnings.add(`${location}: printed subtotal cannot be compared; quantities or units are incomplete or differ`);
            else if (!expected.value.eq(printed)) warnings.add(`${location}: printed subtotal differs from item rows`);
          } else if (!new Prisma.Decimal(total(group.items, 'packages')).eq(printed)) warnings.add(`${location}: printed subtotal differs from item rows`);
        }
        continue;
      }
      if (summaryOnly) {
        const consumed = new Set(Object.values(columns).filter(index => index >= 0));
        if (columns.dimensions >= 0) { consumed.add(columns.dimensions + 1); consumed.add(columns.dimensions + 2); }
        if (labels.some((label, index) => label && !consumed.has(index))) warnings.add(`${location}: unrecognized source content outside supported cargo columns`);
      }
      const description = labels[columns.description]; const count = numeric(values[columns.packages], null);
      const measurements = {};
      const measurement = (key, index, scale) => {
        measurements[key] = index >= 0 ? numeric(values[index], scale) : null;
        if (summaryOnly && index >= 0) {
          measurements[`${key}Text`] = labels[index] || null;
          if (labels[index] && measurements[key] == null) warnings.add(`${location}: unparseable measurement ${key}: ${labels[index]}`);
        }
      };
      measurement('sourceVolume', columns.volume, 4);
      measurement('lengthCm', columns.dimensions, 3);
      measurement('widthCm', columns.dimensions >= 0 ? columns.dimensions + 1 : -1, 3);
      measurement('heightCm', columns.dimensions >= 0 ? columns.dimensions + 2 : -1, 3);
      if (editorDraft) {
        const printedUnit = columns.unit >= 0 ? labels[columns.unit] || null : null;
        if (!description || count == null) warnings.add(`${location}: incomplete item row; review the original document`);
        if (description || count != null || printedUnit) {
          group.items.push({description:description || null, quantity:count, packageUnit:printedUnit ?? (count != null ? packageUnit : null), ...measurements});
        }
        continue;
      }
      if (summaryOnly && columns.unit >= 0 && labels[columns.unit] && !/^(?:COLY|COLLY|COLLI|COLI|KOLI)$/i.test(labels[columns.unit])) warnings.add(`${location}: satuan / unit kemasan bertentangan dengan COLY: ${labels[columns.unit]}`);
      if (!description || count == null) {
        if (summaryOnly) {
          warnings.add(`${location}: unrecognized source content or incomplete item row; cargo cannot be safely extracted`);
          if (count != null && !description) warnings.add(`${location}: item count has no description; review the original document`);
          if (description) group.items.push({description:sourceText(description,500),packages:null,...measurements});
        }
        continue;
      }
      if (!Number.isInteger(Number(count))) { warnings.add(`${location}: non-integer COLY; row needs manual transcription`);if(summaryOnly)group.items.push({description:sourceText(description,500),packages:null,...measurements});continue; }
      const rawDate = columns.itemDate >= 0 ? labels[columns.itemDate] : '';
      const fullDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
      if (rawDate && !fullDate) warnings.add('Partial dates are kept as source text; year is not inferred');
      group.items.push({ id: `${group.id}-row-${r}`, sourceSheet: sheet.name, sourceRow: r,
        description: sourceText(description, 500), packages: Number(count), quantity: count,
        itemDate: fullDate, itemDateText: rawDate || null, shop: columns.shop >= 0 ? sourceText(labels[columns.shop], 200) || null : null,
        ...measurements, volumeCbm: null, marks: null });
    }
  }
  const populated = groups.filter(group => group.items.length||summaryOnly&&group.recipientName);
  if (!populated.length) throw Object.assign(new Error('No supported Packing List item rows found. Keep the original document and transcribe it manually.'), { status: 422, code: 'PACKING_LAYOUT_UNSUPPORTED' });
  fail(populated.length <= 200 && populated.every(g => g.items.length <= 500), 'Packing List exceeds group or item limits');
  warnings.add('M3/TN values are not treated as CBM until the admin confirms the unit');
  const items=populated.flatMap(g=>g.items),editorTotal=editorDraft?editorTotals(items):null;
  return { parser: 'BILBA_COLUMNS_V1', hash: createHash('sha256').update(buffer).digest('hex'), headings,sourceHeader,
    containers: [...containers.values()], groups: populated, warnings: [...warnings],
    totals: { containers: new Set(populated.map(g => g.containerNumber)).size, groups: populated.length, items: items.length, ...(editorTotal?{packages:editorTotal.value===null?null:Number(editorTotal.value),byUnit:editorTotal.byUnit}:{packages:Number(total(items,'packages'))}) } };
}

async function readOriginal(buffer,options) {
  try { return await parseWorkbook(buffer,options); }
  catch (error) {
    // Only a successfully validated/read XLSX with an unknown layout may be retained.
    if (error.code !== 'PACKING_LAYOUT_UNSUPPORTED') throw error;
    return { parser: 'MANUAL_ONLY', hash: createHash('sha256').update(buffer).digest('hex'), headings: [], containers: [], groups: [],
      warnings: ['Format belum dikenali. File asli tersimpan; lanjutkan transkripsi manual pada tab Packing List.'],
      totals: { containers: 0, groups: 0, items: 0, ...(options?.editorDraft?{packages:null,byUnit:{}}:{packages:0}) } };
  }
}

async function ownedPreview(tx, id, fileId) {
  const bill = await register.get(tx, id);
  const file = bill.files.find(row => row.id === fileId && row.category === 'PACKING_LIST' && row.mimeType === MIME);
  fail(file, 'Select an attached partner XLSX Packing List', 404);
  const parsed = await readOriginal(await fs.readFile(files.filePath(file.filename)));
  return { bill, file, parsed };
}
async function preview(tx, id, fileId) {
  const { bill, file, parsed } = await ownedPreview(tx, id, fileId);
  return { ...parsed, fileId: file.id, filename: file.originalName, version: bill.version, billNumber: bill.billNumber, scope:file.scope,totalsScope:'SOURCE',mappingWarning:file.mappingWarning||null,
    groups: parsed.groups,
    alreadyImported: (bill.registerData?.packingImports || []).some(row => row.hash === parsed.hash) };
}
async function apply(tx, user, id, body) {
  const { bill, file, parsed } = await ownedPreview(tx, id, body.fileId);
  await sea.getBill(tx, bill.jobId, id, body.version);
  fail(body.confirmed === true, 'Review and confirm the import first');
  fail(body.hash === parsed.hash, 'Source workbook changed; preview it again', 409);
  fail(!(bill.registerData?.packingImports || []).some(row => row.hash === parsed.hash), 'This workbook has already been imported into this B/L', 409);
  fail(Array.isArray(body.groupIds) && body.groupIds.length && new Set(body.groupIds).size === body.groupIds.length, 'Select recipient groups to import');
  const selected = parsed.groups.filter(g => body.groupIds.includes(g.id));
  fail(selected.length === body.groupIds.length, 'Invalid import group selection');
  if(file.scope?.type==='SHARED'){
    fail(body.scopeConfirmed===true,'Konfirmasikan kelompok penerima terpilih hanya milik B/L ini.',409);
    const own=new Set(require('./blRegister').normalize({},bill).containers.map(c=>canonical(c.number)));
    fail(selected.every(g=>g.containerNumber&&own.has(canonical(g.containerNumber))),'Kelompok sumber bersama memuat kontainer di luar B/L ini. Pilih bagian yang benar.',409);
  }
  fail(['UNCONFIRMED', 'CBM'].includes(body.volumeUnit), 'Confirm the volume column unit');
  const previous = workspace.persistedOperationalOf(bill);
  await require('./packingRecap').invalidateShared(tx,user,bill);
  const imported = selected.map(g => ({ ...g, id: randomUUID(), containerNumber: g.containerNumber, sourceFileId: file.id,
    notes: g.notes||null, items: g.items.map(item => ({ ...item, id: randomUUID(), volumeCbm: body.volumeUnit === 'CBM' ? item.sourceVolume : null })) }));
  const operational = workspace.normalizeOperational({ ...previous, packing: { ...previous.packing, status: 'DRAFT', headerStatus: 'DRAFT',scopeConfirmed:body.scopeConfirmed===true,sourceHeading:parsed.headings.join(' | ').slice(0,2000)||previous.packing.sourceHeading,
    sourceFileIds: [...new Set([...previous.packing.sourceFileIds, file.id])], groups: [...previous.packing.groups, ...imported] } }, bill);
  if(Object.prototype.hasOwnProperty.call(previous,'deadlines'))operational.deadlines=previous.deadlines;else delete operational.deadlines;
  const imports = [...(bill.registerData?.packingImports || []), { hash: parsed.hash, sourceFileId: file.id, parser: parsed.parser, groupIds: body.groupIds, volumeUnit: body.volumeUnit, importedAt: new Date().toISOString(), importedById: user.id }];
  await tx.seaBill.update({ where: { id }, data: { registerData: { ...bill.registerData, workflowVersion:2, operational, packingImports: imports }, version: { increment: 1 } } });
  await audit(tx, user, 'PACKING_EXCEL_IMPORTED', 'JobOrder', bill.jobId, { seaBillId: id, sourceFileId: file.id, hash: parsed.hash, groupIds: body.groupIds, volumeUnit: body.volumeUnit });
  return { version: bill.version + 1, operational };
}
module.exports = { MIME, canonical, validateArchive, parseWorkbook, readOriginal, preview, apply };
