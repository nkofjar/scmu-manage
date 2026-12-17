import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { Button } from '../../components/common';
import { DetailModal } from '../../components/jpt/Workspace';
import BLPageSplit from './BLPageSplit';
import { editorPaper, emptyGroup, emptyItem } from './packingListEditorModel.mjs';
import {
  activeBillSource, activePacking, applyBillSource, billPaperDraft, billSourceConflicts, canAttachBillSource, changeActivePacking, detachBillSource, emptyManualBill, emptyManualPacking,
  hasPackingDraft, hasPackingToSave, hasUnresolvedSource, manualBillFields, manualEntryEndpoint,
  manualGroupFields, manualItemFields, manualJourneyFields, manualShipmentPayload, operationalBillContainers, packingFromBill,
  manualShipmentUrl, manualShipmentTooLarge, maxManualBills, maxManualShipmentBytes,
  isShipmentUuid, manualSourceUnavailable, recoverUnavailableSources, splitPdfSourceEndpoint, splitPending, stagedBillSource, verifiedManualReceipt,
} from './manualShipmentModel.mjs';
import { useManualShipmentText } from './manualShipmentText.mjs';
import { createShipmentDraftStore } from './shipmentSourceLedger.mjs';

// Own uncommitted forms and the exact sent command for the authenticated tab,
// not for a route instance. Keep private draft contents in memory, not storage.
const workspaces = new Map();
const initialStatus = {phase:'edit'};
const receiptMarkerKey = actor => `scmu_shipment_receipt_${encodeURIComponent(actor)}`;
const getReceiptMarker = actor => {
  if (!actor) return null;
  try {
    const marker = JSON.parse(sessionStorage.getItem(receiptMarkerKey(actor)) || 'null');
    if (isShipmentUuid(marker?.operationId) && Array.isArray(marker.packing) && marker.packing.length <= maxManualBills && marker.packing.every(value => typeof value === 'boolean')) {
      return {operationId:marker.operationId,bills:marker.packing.map(value => ({packingList:value ? {} : null}))};
    }
  } catch { /* Session storage may be unavailable. */ }
  return null;
};
const markReceipt = (actor, request) => {
  if (!actor) return;
  try {
    const key = receiptMarkerKey(actor);
    if (request) sessionStorage.setItem(key,JSON.stringify({operationId:request.operationId,packing:request.bills.map(bill => bill.packingList !== null)}));
    else sessionStorage.removeItem(key);
  } catch { /* The same-document operation fence remains available. */ }
};
export function useShipmentDraftStore(actor, createDraft) {
  if (!workspaces.has(actor)) {
    const marker = getReceiptMarker(actor);
    workspaces.set(actor, createShipmentDraftStore({createDraft,status:marker ? {phase:'recover'} : initialStatus,
      command:marker,remember:request=>markReceipt(actor,request)}));
  }
  const store = workspaces.get(actor);
  return [useSyncExternalStore(store.subscribe, store.get, store.get), store];
}

export function useManualShipmentSave({ store, status, enabled, canSubmit, onSaved }) {
  const live = useRef(null), active = useRef(false);
  live.current = { enabled, canSubmit, onSaved };
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const transition = (request, next, command = request) => {
    store.set(current => current.command === request ? {...current, command, status:next} : current);
  };
  const accept = (receipt, request) => {
    if (store.get().command !== request || !verifiedManualReceipt(receipt, request)) return false;
    live.current.enabled = false;
    transition(request, {phase:'saved', receipt}, null);
    if (active.current && live.current.onSaved) live.current.onSaved(receipt);
    return true;
  };
  const renderedDraft = store.get().draft;
  const submit = async event => {
    event.preventDefault();
    const current = store.get();
    if (!active.current || !live.current.enabled || !live.current.canSubmit() || current.draft !== renderedDraft || current.command || current.status.phase !== 'edit') return;
    let request;
    try { request = manualShipmentPayload(current.draft, crypto.randomUUID()); }
    catch (error) { transition(null, {phase:'edit', message:error.message}); return; }
    if (new TextEncoder().encode(JSON.stringify(request)).byteLength > maxManualShipmentBytes) {
      transition(null, {phase:'edit', message:manualShipmentTooLarge});
      return;
    }
    store.remember(request);
    transition(null, {phase:'saving'}, request);
    let receipt;
    try { receipt = (await api.post(manualEntryEndpoint, request)).data; }
    catch (error) {
      const rejection = error.response?.data;
      if (rejection?.manualEntryRejected === true) {
        if (store.get().command === request) store.remember(null);
        const fallback = error.response.status === 413 ? manualShipmentTooLarge : 'Data belum dapat disimpan. Periksa kembali isian.';
        store.set(current => {
          if (current.command !== request) return current;
          const draft = recoverUnavailableSources(current.draft,request,rejection);
          return {...current,draft,command:null,status:{phase:'edit',
            message:draft !== current.draft ? manualSourceUnavailable : typeof rejection.message === 'string' && rejection.message ? rejection.message : fallback,
            existingUrl:manualShipmentUrl(rejection.existingJourneyId)}};
        });
      } else transition(request, {phase:'recover'});
      return;
    }
    if (!accept(receipt, request)) transition(request, {phase:'recover'});
  };
  const readRequest = status.phase === 'recover' ? store.get().command : null;
  const recover = async () => {
    const current = store.get();
    if (!active.current || !live.current.enabled || !readRequest || current.command !== readRequest || current.status !== status) return;
    transition(readRequest, {phase:'checking'});
    let receipt, missing = false;
    try { receipt = (await api.get(`${manualEntryEndpoint}/${encodeURIComponent(readRequest.operationId)}`)).data; }
    catch (error) { missing = error.response?.status === 404; }
    if (!accept(receipt, readRequest)) transition(readRequest, {phase:'recover', checked:true, missing});
  };
  // The storage marker can verify receipt shape after reload, but it is never
  // a replayable command. Only the exact command still owned by this tab is.
  const canReplay = Boolean(status.missing && readRequest && Object.hasOwn(readRequest,'journey'));
  const replay = async () => {
    const current = store.get();
    if (!active.current || !live.current.enabled || !canReplay || current.command !== readRequest || current.status !== status) return;
    transition(readRequest, {phase:'replaying'});
    let receipt;
    try { receipt = (await api.post(manualEntryEndpoint, readRequest)).data; }
    catch { /* Even a definite rejection of this replay cannot resolve the first attempt. */ }
    if (!accept(receipt, readRequest)) transition(readRequest, {phase:'recover', checked:true});
  };
  return { status, submit, recover, replay, canReplay, locked: status.phase !== 'edit' };
}

export function ManualShipmentFeedback({ status }) {
  const t = useManualShipmentText();
  const uncertain = ['recover','checking','replaying'].includes(status.phase);
  if (!status.message && !status.existingUrl && !uncertain) return null;
  return <div className="shipment-manual__feedback">
    {status.message && <p className="shipment-manual__alert" role="alert">{t(status.message)}</p>}
    {status.existingUrl && <Link className="text-brand-500 underline" to={status.existingUrl} target="_blank" rel="noopener noreferrer">{t('Buka pengiriman yang sudah ada')}</Link>}
    {uncertain && <p className="shipment-manual__alert" role="alert">{t(status.missing ? 'Tanda terima belum ditemukan. Ini tidak berarti penyimpanan gagal.' : status.checked ? 'Belum ada tanda terima yang terverifikasi. Data mungkin sudah tersimpan; periksa kembali tanpa mengulang penyimpanan.' : 'Hasil simpan belum dapat dipastikan. Periksa hasil untuk pengiriman ini tanpa menyimpan ulang.')}</p>}
  </div>;
}

const packingLabels = {
  sender: ['Pengirim', 1000], recipient: ['Penerima', 1000], containerNumber: ['Nomor kontainer', 100], seal: ['Segel', 100], containerType: ['Tipe kontainer', 100],
  description: ['Nama barang', 3000], quantity: ['Jumlah', 40], unit: ['Satuan', 100],
};
const updateAt = (rows, index, update) => rows.map((row, i) => i === index ? update(row) : row);
function EntryField({ name, spec, value, onChange, inputMode, t }) {
  const [label, maxLength, type = 'text'] = spec;
  const Tag = type === 'textarea' ? 'textarea' : 'input';
  return <label className="shipment-manual__field"><span>{t(label)}</span>
    <Tag className="input-field" name={name} type={Tag === 'input' ? type : undefined} rows={Tag === 'textarea' ? 2 : undefined} maxLength={maxLength} inputMode={inputMode} value={value} onChange={event => onChange(event.target.value)}/>
  </label>;
}

const containerSpecs = {
  number:['blContainerNumber','Nomor kontainer B/L',50], seal:['blContainerSeal','Segel B/L',100],
  containerType:['blContainerType','Tipe kontainer B/L',100], size:['blContainerSize','Ukuran kontainer B/L'],
};
function OperationalContainers({ containers, disabled, onChange, t }) {
  if (!containers.length) return null;
  return <fieldset className="shipment-manual" disabled={disabled} data-unified-bl-containers>
    <h5>{t('Kontainer operasional B/L')}</h5>
    {containers.map((container,index) => <div className="shipment-manual__grid" key={index}>
      {Object.entries(containerSpecs).map(([key,[name,label,max]]) => {
        const change = value => onChange(updateAt(containers,index,row => ({...row,[key]:value})));
        return key === 'size' ? <label className="shipment-manual__field" key={key}><span>{t(label)}</span>
          <select className="input-field" name={name} value={container[key]} onChange={event => change(event.target.value)}>
            <option value="">{t('Belum diketahui')}</option>{['20','21','40'].map(size => <option key={size}>{size}</option>)}
          </select>
        </label> : <EntryField key={key} name={name} spec={[label,max]} value={container[key]} onChange={change} t={t}/>;
      })}
    </div>)}
  </fieldset>;
}

function ManualPackingFields({ draft, onChange, t }) {
  const field = (key, value, change) => <EntryField key={key} name={key} spec={packingLabels[key]} value={value} onChange={change} t={t} inputMode={key === 'quantity' ? 'decimal' : undefined}/>;
  const updateGroup = (index, update) => onChange({ ...draft, groups: updateAt(draft.groups, index, update) });
  const groupCount = draft.groups.length, itemCount = draft.groups.reduce((count, group) => count + group.items.length, 0);
  return <>
    <p className="shipment-batch__muted">{t('Isi rincian langsung atau impor Excel. Biarkan kosong jika belum ada Packing List.')}</p>
    {field('sender', draft.sender, sender => onChange({ ...draft, sender }))}
    {draft.groups.map((group, groupIndex) => <div className="shipment-manual__box" key={groupIndex}>
      <div className="shipment-manual__header"><h5>{t('Kelompok penerima / kontainer')} {groupIndex + 1}</h5>
        {groupCount > 1 && <Button size="sm" variant="secondary" type="button" onClick={() => onChange({ ...draft, groups: draft.groups.filter((_, i) => i !== groupIndex) })}>{t('Hapus kelompok')}</Button>}
      </div>
      <div className="shipment-manual__grid">{manualGroupFields.map(key => field(key, group[key], value => updateGroup(groupIndex, current => ({ ...current, [key]: value }))))}</div>
      {group.items.map((item, itemIndex) => <div className="shipment-manual__item" key={itemIndex}>
        <div className="shipment-manual__header"><h6>{t('Barang')} {itemIndex + 1}</h6>
          {group.items.length > 1 && <Button size="sm" variant="secondary" type="button" onClick={() => updateGroup(groupIndex, current => ({ ...current, items: current.items.filter((_, i) => i !== itemIndex) }))}>{t('Hapus barang')}</Button>}
        </div>
        <div className="shipment-manual__grid">{manualItemFields.map(key => field(key, item[key], value => updateGroup(groupIndex, current => ({ ...current, items: updateAt(current.items, itemIndex, old => ({ ...old, [key]: value })) }))))}</div>
      </div>)}
      <Button variant="secondary" size="sm" type="button" disabled={group.items.length >= 500 || itemCount >= 5000} onClick={() => updateGroup(groupIndex, current => ({ ...current, items: [...current.items, emptyItem()] }))}>{t('Tambah barang')}</Button>
    </div>)}
    <Button variant="secondary" type="button" disabled={groupCount >= 500 || itemCount >= 5000} onClick={() => onChange({ ...draft, groups: [...draft.groups, emptyGroup()] })}>{t('Tambah kelompok')}</Button>
  </>;
}

const selectedBill = (draft, key) => draft.bills.find(row => row.key === key);
const hasPackingText = (row, keys) => keys.some(key => row[key]?.trim());

function ScopedFile({ name, label, accept, disabled, onFile }) {
  const id = useId();
  return <div className="shipment-manual__pick">
    <label htmlFor={id}>{label}</label>
    <input id={id} name={name} type="file" accept={accept} disabled={disabled} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) onFile(file);
    }}/>
  </div>;
}

function ExcelOriginal({ source, current, t }) {
  const [link, setLink] = useState(null);
  useEffect(() => {
    if (!source?.file) return;
    const url = URL.createObjectURL(source.file);
    setLink({source,url});
    return () => URL.revokeObjectURL(url);
  },[source]);
  if (!link || link.source !== source) return null;
  return <a className="underline break-all" href={link.url} download={source.name} onClick={event => {if (!current()) event.preventDefault();}}>{t('Unduh Excel asli')}</a>;
}

function SourceFiles({ row, setRow, chooseFile, changePacking, onPreview, store, disabled, busy, t, children }) {
  const [confirmation, setConfirmation] = useState(null);
  const consent = useRef(null), mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; consent.current = null; };
  }, []);
  const source = activeBillSource(row), hasPacking = hasPackingToSave(row);
  const packing = activePacking(row), pdfPacking = packingFromBill(row);
  const [showPdfPacking, setShowPdfPacking] = useState(false);
  const storeSelection = store.get().selection;
  const current = () => {
    const live = store.get();
    return mounted.current && !disabled && live.status.phase === 'edit' && live.selected === row.key && live.selection === storeSelection && selectedBill(live.draft, row.key) === row;
  };
  const splitLocked = splitPending(row);
  const locked = disabled || splitLocked;
  const update = edit => { if (current() && !splitLocked && !busy) setRow(edit); };
  const request = (message, action) => {
    if (!current() || consent.current) return;
    const next = {message, action}; consent.current = next; setConfirmation(next);
  };
  const dismiss = () => { consent.current = null; setConfirmation(null); };
  const confirm = () => { if (!confirmation || consent.current !== confirmation) return; dismiss(); confirmation.action(); };
  const discardMessage = Object.values(row.fields).some(Boolean)
    ? hasPacking ? 'Saya setuju membuang isian draf B/L dan Packing List dari B/L sumber ini. Data tidak akan disalin ke hasil pisah.' : 'Saya setuju membuang isian draf B/L sumber ini. Isian tidak akan disalin ke hasil pisah.'
    : hasPacking ? 'Saya setuju membuang Packing List dari B/L sumber ini. Packing List tidak akan disalin ke hasil pisah.' : null;
  const discardLabel = discardMessage && t(discardMessage);
  const discard = useMemo(() => discardLabel ? {id:crypto.randomUUID(),message:discardLabel,fileName:row.packingSource?.name} : null,
    [row.fields,row.packing,row.billPacking,row.excelPacking,row.blContainers,row.packingSource,source,discardLabel]);
  const canReplace = () => {
    const live = store.get(), bill = selectedBill(live.draft,row.key);
    return live.status.phase === 'edit' && live.selected === row.key && live.selection === storeSelection && activeBillSource(bill) === source &&
      bill.fields === row.fields && bill.packing === row.packing && bill.billPacking === row.billPacking &&
      bill.excelPacking === row.excelPacking && bill.blContainers === row.blContainers && bill.packingSource === row.packingSource && !bill.blReading && !bill.packingReading;
  };
  const detachBill = () => update(detachBillSource);
  const stopReading = kind => {
    const key = `${kind}Reading`;
    if (!current() || splitLocked || !row[key]) return;
    // Invalidate the response token only; the upload may have reached staging.
    setRow(bill => ({...bill,[key]:null,[`${kind}Error`]:'Pembacaan dilewati. Isian manual tetap dapat disimpan.'}));
  };
  const readingNotice = (kind,label) => <div className="shipment-batch__choices">
    <p role="status">{t(label)}</p>
    <Button variant="secondary" size="sm" type="button" disabled={locked} onClick={() => stopReading(kind)}>{t('Lewati pembacaan file')}</Button>
  </div>;
  return <>
    <section className="shipment-manual__sources" aria-label={t('Sumber B/L')}>
      <ScopedFile name="blFile" label={t('Unggah PDF B/L')} accept=".pdf,application/pdf"
        disabled={locked || busy || Boolean(source)} onFile={file => chooseFile('bl', file)}/>
      {row.blReading && readingNotice('bl','Membaca sumber B/L…')}
      {row.blError && <p role="alert">{t(row.blError)}</p>}
      {children}
      {source && <div className="shipment-manual__sources" data-unified-bl-source>
        <p className="break-all"><strong>{source.originalName}</strong></p>
        <div className="shipment-batch__choices">
          <Button variant="secondary" size="sm" type="button" onClick={() => {if (current()) onPreview('original');}}>{t('Lihat dokumen asli B/L')}</Button>
          {source.splitSource && <Button variant="secondary" size="sm" type="button" onClick={() => {if (current()) onPreview('parent');}}>{t('Lihat PDF sumber sebelum dipisahkan')}</Button>}
          {source.mimeType === 'application/pdf' && !source.splitSource && source.pageCount !== 1 && <BLPageSplit key={source.id}
            row={source} disabled={disabled || busy} remainingSlots={maxManualBills - store.get().draft.bills.length + 1} discard={discard} canReplace={canReplace}
            onStateChange={({locked:splitStarted}) => { if (splitStarted) markSplit(store, row.key, source.id, storeSelection); }}
            onRejected={() => markSplit(store, row.key, source.id, storeSelection, false)}
            onSplit={documents => replaceSplit(store, row.key, source.id, storeSelection, documents)}/>}
        </div>
        {splitLocked ? <p role="status">{t('Selesaikan pemeriksaan hasil pemisahan sebelum menyimpan.')}</p> : <>
          <p role="status">{t(canAttachBillSource(row) ? 'PDF asli akan dilampirkan saat disimpan. Hasil baca hanya mengisi kolom yang kosong.' :
            source.requiresBillSplit ? 'PDF memuat beberapa nomor B/L. Pisahkan untuk melampirkannya; isian manual dapat disimpan tanpa PDF ini.' :
            billSourceConflicts(row) ? 'Nomor B/L pada PDF berbeda dari isian. Simpan tetap tersedia tanpa melampirkan PDF ini.' :
            'PDF ini tidak dapat digunakan sebagai sumber B/L. File tidak dilampirkan; isian manual tetap dapat disimpan.')}</p>
          {source.warnings.length > 0 && <details><summary>{t('Catatan pembacaan sumber')}</summary>{source.warnings.map((warning, index) => <p key={index}>{t(warning)}</p>)}</details>}
          <Button type="button" size="sm" variant="secondary" disabled={disabled || busy} onClick={() => {
            if (canAttachBillSource(row)) request('Lepas file B/L dari draf tanpa menghapus isian?', detachBill);
            else detachBill();
          }}>{t('Lepas file B/L')}</Button>
        </>}
      </div>}
    </section>
    <section className="shipment-manual__cargo" data-unified-packing aria-label={t('Rincian barang (Packing List)')}>
      <h5>{t('Rincian barang (Packing List)')}</h5>
      <ScopedFile name="packingFile" label={t('Impor Excel PL mitra')} accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={locked || busy || Boolean(row.packingSource)} onFile={file => chooseFile('packing', file)}/>
      {row.packingReading && readingNotice('packing','Membaca Excel Packing List…')}
      {row.packingError && <p role="alert">{t(row.packingError)}</p>}
      {row.packingSource && <div data-unified-packing-source>
        <p role="status" className="break-all">{t('Sumber Excel')}: {row.packingSource.name}</p>
        <p>{t('Excel asli akan dilampirkan saat disimpan. Hasil baca hanya mengisi kolom yang kosong.')}</p>
        <ExcelOriginal source={row.packingSource} current={current} t={t}/>
        {row.packingSource.issues.length > 0 && <details><summary>{t('Catatan pembacaan sumber')}</summary><ul>{row.packingSource.issues.map((issue, index) => <li key={index}>{t(issue)}</li>)}</ul></details>}
        <Button type="button" size="sm" variant="secondary" disabled={locked || busy} onClick={() =>
          request('Lepas file Excel dari draf tanpa menghapus isian?', () => update(bill => ({...bill, packingSource:null})))}>{t('Lepas file Excel')}</Button>
      </div>}
      {pdfPacking && !row.excelPacking && hasPacking && <p role="status" className="shipment-batch__muted">{t('Rincian dari PDF B/L masuk sebagai draf. Koreksi dan lengkapi kolom yang masih kosong.')}</p>}
      <fieldset className="shipment-manual" disabled={locked}>
        <ManualPackingFields draft={packing ?? emptyManualPacking()} onChange={changePacking} t={t}/>
        {hasPacking && <Button variant="secondary" type="button" size="sm" disabled={busy} onClick={() =>
          request('Kosongkan rincian barang dan lepas sumber Excel jika ada?', () => update(bill => bill.excelPacking
            ? {...bill,excelPacking:null,packingSource:null}
            : {...bill,packing:null,billPacking:null}))}>{t('Kosongkan rincian barang')}</Button>}
      </fieldset>
      {row.excelPacking && hasPackingDraft({packing:pdfPacking}) && <details open={showPdfPacking} onToggle={event => setShowPdfPacking(event.currentTarget.open)}>
        <summary>{t('Rincian terpisah dari PDF B/L')}</summary>
        <p>{t('Rincian PDF ini tidak digabungkan ke Packing List Excel.')}</p>
        {showPdfPacking && <fieldset className="shipment-manual" data-unified-pdf-packing disabled={locked}>
          <ManualPackingFields draft={pdfPacking} onChange={draft => setRow(bill => ({...bill,billPacking:{...bill.billPacking,draft}}))} t={t}/>
        </fieldset>}
      </details>}
    </section>
    {confirmation && <DetailModal title="Konfirmasi perubahan sumber" onClose={dismiss} actions={<>
      <Button variant="secondary" type="button" onClick={dismiss}>{t('Batalkan')}</Button>
      <Button type="button" onClick={confirm}>{t('Konfirmasi perubahan')}</Button>
    </>}><p>{t(confirmation.message)}</p></DetailModal>}
  </>;
}

function markSplit(store, key, id, selection, locked = true) {
  store.set(current => {
    if (current.status.phase !== 'edit' || current.selected !== key || current.selection !== selection) return current;
    const row = selectedBill(current.draft, key);
    const source = activeBillSource(row);
    if (source?.id !== id || (!locked && source.split) || Boolean(row.splitLocked) === locked) return current;
    return {...current, draft:{...current.draft, bills:updateAt(current.draft.bills, current.draft.bills.indexOf(row), bill => ({...bill, splitLocked:locked}))}};
  });
}

export function replaceSplit(store, key, id, selection, documents) {
  const tasks = [];
  store.set(current => {
    const {draft} = current, at = draft.bills.findIndex(bill => bill.key === key), row = draft.bills[at];
    if (current.status.phase !== 'edit' || current.selected !== key || current.selection !== selection || activeBillSource(row)?.id !== id ||
      documents.length < 2 || draft.bills.length - 1 + documents.length > maxManualBills) throw Error('Stale split owner');
    const seen = new Set(draft.bills.map(bill => bill.blSource?.id).filter(Boolean));
    const children = documents.map(document => {
      const child = stagedBillSource(document);
      if (!child || child.splitSource?.sessionId !== id || seen.has(child.id)) throw Error('Invalid split child');
      seen.add(child.id);
      const bill = {...emptyManualBill(crypto.randomUUID()),blSource:child,blReading:crypto.randomUUID()};
      tasks.push(bill);
      return bill;
    });
    // Record the entire family before replacing its parent row. Later removal,
    // detachment or route remount cannot erase cleanup ownership.
    store.trackSources([row.blSource,...children.map(child=>child.blSource)]);
    return {...current, selected:children[0].key, selection:{}, draft:{...draft, bills:[...draft.bills.slice(0,at), ...children, ...draft.bills.slice(at+1)]}};
  });
  // Sequential: the backend PDF reader handles one local read at a time. No
  // human review is inferred, and a failed check leaves a usable manual row.
  const check = async () => {
    for (const {key,blSource,blReading} of tasks) {
      if (selectedBill(store.get().draft,key)?.blReading !== blReading) continue;
      let qualifiedSplit = false, blError = null;
      try {
        const {data} = await api.get(splitPdfSourceEndpoint(blSource.id), {timeout:110000});
        if (data?.sessionId !== blSource.id) throw Error('Hasil pembacaan sumber tidak dapat diverifikasi.');
        qualifiedSplit = true;
      } catch (error) {
        blError = error.response?.data?.message || 'Hasil pembacaan sumber tidak dapat diverifikasi.';
      }
      store.set(current => {
        const bill = selectedBill(current.draft,key);
        if (current.status.phase !== 'edit' || bill?.blReading !== blReading) return current;
        return {...current, draft:{...current.draft,bills:updateAt(current.draft.bills,current.draft.bills.indexOf(bill),
          row => ({...row,blSource:{...blSource,qualifiedSplit},blReading:null,blError}))}};
      });
    }
  };
  void check();
}

export default function ManualShipmentEntry({ draft, selected, onChange, onSelect, formId, disabled, save, store, onFile, onPreview }) {
  const t = useManualShipmentText();
  const row = selectedBill(draft, selected);
  const selection = store.get().selection;
  const setRow = update => {
    const live = store.get();
    if (live.selected !== selected || live.selection !== selection || selectedBill(live.draft, selected) !== row || splitPending(row)) return;
    onChange(current => ({ ...current, bills: current.bills.map(bill => bill.key === selected ? update(bill) : bill) }));
  };
  const setPacking = packing => setRow(bill => changeActivePacking(bill,packing));
  const addBill = () => {
    const bill = emptyManualBill(crypto.randomUUID());
    if (onChange(current => current.bills.length < maxManualBills ? { ...current, bills:[...current.bills, bill] } : current)) onSelect(bill.key);
  };
  const removeBill = () => {
    const live = store.get();
    if (live.status.phase !== 'edit' || live.selected !== selected || live.selection !== selection || selectedBill(live.draft, selected) !== row || splitPending(row)) return;
    if ((Object.values(row.fields).some(Boolean) || row.blSource || hasPackingToSave(row)) && !window.confirm(t('Hapus B/L ini beserta sumber dan Packing List dari draf?'))) return;
    const at = draft.bills.indexOf(row);
    if (onChange(current => ({ ...current, bills:current.bills.filter(bill => bill.key !== selected) }))) onSelect((draft.bills[at+1] || draft.bills[at-1])?.key ?? null);
  };
  const sourceBusy = Boolean(row?.blReading || row?.packingReading);
  const splitLocked = splitPending(row);
  return <form id={formId} onSubmit={save.submit} data-manual-shipment className="shipment-manual">
    <fieldset disabled={disabled || save.locked} className="shipment-manual">
      <section className="shipment-manual__box">
        <h4>{t('Data perjalanan')}</h4>
        <p className="shipment-batch__muted">{t('Isi data perjalanan satu kali. B/L dan Packing List boleh ditambahkan sekarang atau nanti.')}</p>
        <div className="shipment-manual__grid">{Object.entries(manualJourneyFields).map(([key, spec]) => <EntryField key={key} name={key} spec={spec} value={draft.journey[key]} t={t}
          onChange={value => onChange(current => ({ ...current, journey: { ...current.journey, [key]: value } }))}/>)}</div>
      </section>
      <section className="shipment-manual__box">
        <div className="shipment-manual__header"><h4>{t('B/L & Data Barang')}</h4><Button variant="secondary" type="button" disabled={draft.bills.length >= maxManualBills} onClick={addBill}>{t('Tambah B/L')}</Button></div>
        {draft.bills.length ? <div role="group" aria-label="B/L" className="shipment-batch__choices">
          {draft.bills.map((bill, index) => <button type="button" key={bill.key} aria-label={`B/L ${index + 1}`} aria-pressed={bill.key === selected} onClick={() => onSelect(bill.key)}>{`B/L ${index + 1}`}{bill.fields.billNumber.trim() && ` · ${bill.fields.billNumber.trim()}`}{(bill.blReading || bill.packingReading) && ' …'}{splitPending(bill) && <span className="shipment-batch__badge">{t('Perlu diperiksa')}</span>}</button>)}
        </div> : <p className="shipment-batch__muted">{t('Belum ada B/L. Pengiriman dapat disimpan tanpa B/L.')}</p>}
        {row && <div className="shipment-manual__box" key={row.key} data-unified-bill>
          <h5>{t('Data B/L')}</h5>
          <p className="shipment-batch__muted">{t('Isi kolom ini langsung atau gunakan hasil baca PDF. Nomor B/L boleh dilengkapi kemudian.')}</p>
          <SourceFiles row={row} setRow={setRow} changePacking={setPacking} store={store} onPreview={onPreview} disabled={disabled || save.locked} busy={sourceBusy} t={t}
            chooseFile={(kind,file) => onFile(kind,file,row,selection)}>
            <fieldset className="shipment-manual__grid" data-unified-bill-fields disabled={splitLocked}>{Object.entries(manualBillFields).map(([key, spec]) => <EntryField key={key} name={key} spec={spec} value={row.fields[key]} t={t}
              onChange={value => setRow(bill => ({...bill, fields:{...bill.fields,[key]:value}}))}/>)}</fieldset>
            <OperationalContainers containers={operationalBillContainers(row)} disabled={splitLocked} t={t}
              onChange={blContainers => setRow(bill => ({...bill,blContainers}))}/>
          </SourceFiles>
          <Button variant="secondary" type="button" size="sm" disabled={sourceBusy || splitLocked} onClick={removeBill}>{t('Hapus B/L dari draf')}</Button>
        </div>}
      </section>
    </fieldset>
  </form>;
}

export function ManualShipmentSummary({ draft }) {
  const t = useManualShipmentText();
  const packingCount = draft.bills.filter(hasPackingToSave).length;
  const pending = draft.bills.some(hasUnresolvedSource);
  return <div className="shipment-manual__save-meta" data-manual-save-summary>
    <strong>{draft.bills.length} B/L · {packingCount} Packing List</strong>
    <p>{t('Simpan data sebagai catatan pengiriman. Tidak ada dokumen yang diterbitkan otomatis.')}</p>
    {pending && <p>{t('Tunggu pembacaan file atau selesaikan pemeriksaan hasil pemisahan.')}</p>}
  </div>;
}

export function ManualShipmentPaper({ draft, selected }) {
  const t = useManualShipmentText(), row = selectedBill(draft, selected);
  const billPreview = row && !hasPackingToSave(row);
  const packing = (row && (billPreview ? billPaperDraft(row) : activePacking(row))) || emptyManualPacking();
  const groups = packing.groups.map(group => ({ ...group, items:group.items.filter(item => hasPackingText(item, manualItemFields)) }))
    .filter(group => group.items.length || hasPackingText(group, manualGroupFields));
  const billNumber = row?.fields.billNumber.trim();
  return <>
    {billPreview && <p className="shipment-batch__muted">{t('Pratinjau dari Data B/L. Packing List belum ditambahkan.')}</p>}
    <iframe data-packing-editor-paper className="shipment-manual__paper" title={t('Packing List KANTOR C')} sandbox="" tabIndex={-1}
      srcDoc={editorPaper({ billNumber, journey:draft.journey, ...(billPreview && { billSummary:row.fields.cargoDescription }) }, { ...packing, groups:groups.length ? groups : [emptyGroup()] }, t('PRATINJAU · DRAF'))}/>
    <p className="shipment-batch__muted">{t('Pratinjau cetak · A4 potret')}</p>
  </>;
}