import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { Button } from '../../components/common';
import { DetailModal, DataTable, Notice } from '../../components/jpt/Workspace';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import { useAuth } from '../../context/AuthContext';
import { useBL } from '../../i18n/bl.mjs';
import VoyagePacking from './VoyagePacking';
import BLPageSplit from './BLPageSplit';
import './documentBatchReview.css';
import CargoMappingReview from './CargoMappingReview';
import {updateCargoMappingFields} from './cargoMappingModel.mjs';
import { batchRow, batchOutcome, resolveBatchBL } from './documentBatchModel.mjs';
import {sanitizeBatchReviewDraft} from './batchReviewDraft.mjs';
import JourneyImportGroups from '../Shipments/JourneyImportGroups';
import {journeyGroupKey,journeyGroupPlan,journeyGroupValid} from '../Shipments/journeyImportModel.mjs';
import ShipmentBatchWorkspace from './ShipmentBatchWorkspace';
import './shipmentBatchWorkspace.css';
import ManualShipmentEntry, { ManualShipmentFeedback, ManualShipmentPaper, ManualShipmentSummary, useManualShipmentSave, useShipmentDraftStore } from './ManualShipmentEntry';
import { activeBillSource, applyBillSource, applyPackingSource, emptyManualShipment, hasManualShipment, hasPackingDraft, hasUnresolvedSource, manualShipmentUrl, packingSourceEndpoint, splitPending, stagedBillSource, stagedPackingSource } from './manualShipmentModel.mjs';
import { localFingerprint } from './packingListEditorModel.mjs';
import { useManualShipmentText } from './manualShipmentText.mjs';

const types = { BILL_OF_LADING: 'B/L', DELIVERY_ORDER: 'Delivery Order (DO)', POWER_OF_ATTORNEY: 'Surat kuasa', SUPPORTING: 'Dokumen pendukung', UNKNOWN: 'Tentukan jenis dokumen' };
const labels = { vesselName: 'Nama kapal', voyageNumber: 'Nomor voyage', carrierName: 'Pelayaran', shipperName: 'Pengirim pada dokumen', consigneeName: 'Penerima pada dokumen', notifyPartyName: 'Notify party', portOfLoading: 'Pelabuhan asal', portOfDischarge: 'Pelabuhan tujuan', issueDate: 'Tanggal penerbitan B/L' };
const references = row => row.documentType === 'BILL_OF_LADING' ? [row.fields.billNumber] : row.references.split(/[,;\n]+/).map(v => v.trim()).filter(Boolean);

export default function DocumentBatch(props) {
  const {user}=useAuth();
  const direct=props.createJourneys && !props.journey && Boolean(props.onManualSaved);
  const scope=JSON.stringify([user?.id,props.createJourneys,props.journey?.id,props.blOnly,direct]);
  if(direct) return <UnifiedShipment key={scope} actor={user?.id} {...props}/>;
  return <BatchTask key={scope} {...props} blOnly={Boolean(props.blOnly||props.createJourneys)}/>;
}

const pendingSources = draft => draft.bills.some(hasUnresolvedSource);
const byKey = (draft,key) => draft.bills.find(bill => bill.key===key);
const mapBill = (draft,key,edit) => ({...draft,bills:draft.bills.map(row => row.key===key ? edit(row) : row)});

function UnifiedShipment({actor, autoOpen, onManualSaved, onSaved, buttonLabel}) {
  const {t}=useBL(), text=useManualShipmentText(), formId=useId();
  const [open,setOpen]=useState(Boolean(autoOpen)), [closePrompt,setClosePrompt]=useState(false);
  // Source ownership lives in the actor-scoped store, including detached rows.
  const [cleanupNotice,setCleanupNotice]=useState(false);

  const control=useRef({open,closePrompt});control.current={open,closePrompt};
  const [state,store]=useShipmentDraftStore(actor, emptyManualShipment);
  const {draft,selected,status}=state;
  const selectedRow=byKey(draft,selected);
  const save=useManualShipmentSave({store,status,enabled:open&&!closePrompt,canSubmit:()=>!pendingSources(store.get().draft),onSaved:receipt=>{
    control.current.open=false;setOpen(false);store.clear();onManualSaved(receipt);
  }});
  const opened=useRef(false);
  useEffect(()=>{if(autoOpen&&!opened.current){opened.current=true;setOpen(true);}},[autoOpen]);
  useLayoutEffect(()=>{control.current.open=Boolean(autoOpen);return()=>{control.current.open=false;};},[]);
  const begin = () => { control.current.open=true;setOpen(true); };
  const finish = () => { control.current={open:false,closePrompt:false};setOpen(false);setClosePrompt(false); };
  const close = () => {
    if(control.current.closePrompt)return;
    if(store.get().status.phase==='edit'&&hasManualShipment(store.get().draft)){control.current.closePrompt=true;setClosePrompt(true);}
    else finish();
  };
  const canEdit = () => control.current.open && !control.current.closePrompt && store.get().status.phase==='edit';
  const edit = change => {
    if(!canEdit())return false;
    const current=store.get(), next=change(current.draft);
    if(next===current.draft)return false;
    store.set(old=>({...old,draft:next}));return true;
  };
  const select=key=>{
    if(!canEdit() || key!==null&&!byKey(store.get().draft,key))return;
    store.set(old=>old.selected===key ? old : {...old,selected:key,selection:{}});
  };
  const cleanupPost=(url,body)=>api.post(url,body);
  const pick=async(kind,file,row,selection)=>{
    const current=store.get(), key=row.key;
    if(!canEdit()||current.selected!==key||current.selection!==selection||byKey(current.draft,key)!==row||hasUnresolvedSource(row))return;
    const bl=kind==='bl', reading=bl?'blReading':'packingReading', errorKey=bl?'blError':'packingError';
    if(bl ? row.blSource : row.packingSource)return;
    const valid=bl ? /\.pdf$/i.test(file.name) : /\.xlsx$/i.test(file.name);
    if(!valid||!file.size||file.size>5*1024*1024){edit(d=>mapBill(d,key,bill=>({...bill,[errorKey]:text(bl?'Gunakan PDF B/L hingga 5 MB.':'Gunakan file Excel .xlsx hingga 5 MB.')})));return;}
    const token=crypto.randomUUID(), owner=store.beginSource(key,reading,token);
    if(!edit(d=>mapBill(d,key,bill=>({...bill,[reading]:token,[errorKey]:null}))))return;
    // The request starts synchronously under the active selector. A later read can
    // complete while another B/L is selected, but can only land on this key/token.
    const settle=(apply)=>store.set(old=>{
      if(old.generation!==owner.generation||old.status.phase!=='edit'||byKey(old.draft,key)?.[reading]!==token)return old;
      return {...old,draft:mapBill(old.draft,key,bill=>({...apply(bill,old.draft),[reading]:null}))};
    });
    const body=new FormData();body.append('file',file);
    try {
      const {data}=await api.post(bl?'/journeys/manual-entry/pdf-source':packingSourceEndpoint,body,{timeout:110000});
      const source=bl ? stagedBillSource(data) : stagedPackingSource(data);
      if(!source || (bl ? source.originalName : source.name)!==file.name || (!bl && await localFingerprint(file)!==source.sourceHash))throw Error(text('Hasil pembacaan sumber tidak dapat diverifikasi.'));
      await store.resolveSource(owner,source,(bill,draft)=>{
        const id=bl?source.id:source.sessionId;
        if(draft.bills.some(other=>other.key!==key&&(bl?other.blSource?.id:other.packingSource?.sessionId)===id))return {...bill,[errorKey]:'Sumber ini sudah digunakan pada B/L lain.'};
        if (!bl && !hasPackingDraft({packing:source.draft})) return {...bill,[errorKey]:'Tidak ada rincian yang dapat diisi dari Excel ini. File tidak dilampirkan; isian manual tetap dapat disimpan.'};
        return {...(bl ? applyBillSource(bill,source) : applyPackingSource(bill,{...source,file})),[errorKey]:null};
      },cleanupPost);
    } catch (error) {
      settle(bill=>({...bill,[errorKey]:error.response?.data?.message||error.message||text('Sumber tidak dapat dibaca.')}));
    }
  };
  const discardDraft=()=>{
    if(!control.current.closePrompt||store.get().status.phase!=='edit'||store.get().draft.bills.some(splitPending))return;
    const cleanup=store.discardSources(cleanupPost);finish();
    void cleanup.then(confirmed=>{if(!confirmed)setCleanupNotice(true);});
  };
  const dismiss=()=>{control.current.closePrompt=false;setClosePrompt(false);};
  const receipt=status.phase==='saved'?status.receipt:null;
  const complete=()=>{if(!receipt||store.get().status!==status)return;finish();store.clear();onManualSaved(receipt);};
  return <>
    <Button disabled={open} onClick={begin}>{text(buttonLabel||'Tambah pengiriman')}</Button>
    {cleanupNotice&&<p role="status" className="text-sm text-zinc-500">{text('Form dibatalkan. Pembersihan file sementara belum terkonfirmasi; sistem akan membersihkannya setelah kedaluwarsa.')}</p>}
    {receipt&&!open&&<p role="status">{text('Pengiriman berhasil disimpan.')} <Link className="underline" to={manualShipmentUrl(receipt.journeyId)} onClick={()=>store.clear()}>{text('Lihat pengiriman')}</Link></p>}
    {open&&<DetailModal actionsEnd title="Tambah pengiriman" onClose={close} actions={<>
      <ManualShipmentSummary draft={draft}/>
      {['recover','checking','replaying'].includes(status.phase)&&<Button type="button" variant="secondary" disabled={status.phase!=='recover'} onClick={save.recover}>{text('Periksa hasil simpan')}</Button>}
      {save.canReplay&&<Button type="button" variant="secondary" onClick={save.replay}>{text('Kirim ulang permintaan yang sama')}</Button>}
      {receipt ? <Button type="button" onClick={complete}>{text('Lihat pengiriman')}</Button> : <Button type="submit" form={formId} disabled={save.locked||pendingSources(draft)||closePrompt}>{t('Simpan pengiriman')}</Button>}
    </>}>
      <ManualShipmentFeedback status={status}/>
      <ShipmentBatchWorkspace paper={<ManualShipmentPaper draft={draft} selected={selected}/>} source={activeBillSource(selectedRow)} owner={state.selection}>
        {show=><>
          <ManualShipmentEntry draft={draft} selected={selected} onChange={edit} onSelect={select} formId={formId} disabled={closePrompt||Boolean(receipt)} save={save} store={store} onFile={pick} onPreview={show}/>

        </>}
      </ShipmentBatchWorkspace>
      {closePrompt&&<DetailModal title="Perubahan belum disimpan" onClose={dismiss} actions={<>
        <Button variant="secondary" onClick={dismiss}>{t('Tetap di sini')}</Button>
        <Button variant="secondary" disabled={draft.bills.some(splitPending)} onClick={discardDraft}>{t('Buang perubahan')}</Button>
        <Button onClick={finish}>{text('Simpan draf dan tutup')}</Button>
      </>}><p>{text('Draf dapat dilanjutkan di tab ini. Menutup editor tidak menyimpan pengiriman.')}</p></DetailModal>}
    </DetailModal>}
    {!open&&<LegacyUploadRecovery onSaved={onSaved} disabled={save.locked}/>}
  </>;
}

function LegacyUploadRecovery({onSaved,disabled}) {
  const text=useManualShipmentText(), [expanded,setExpanded]=useState(false);
  return <details data-legacy-upload-recovery onToggle={event=>setExpanded(event.currentTarget.open)}>
    <summary className="text-sm text-zinc-500 cursor-pointer">{text('Pemulihan unggahan lama (opsional)')}</summary>
    {expanded&&<BatchTask resumeOnly blOnly createJourneys onSaved={onSaved} handoffDisabled={disabled}/>}
  </details>;
}

function BatchTask({ onSaved, journey, createJourneys=false, onManual, autoOpen=false, blOnly=false, buttonLabel, resumeOnly=false, handoffDisabled=false }) {
  const { t } = useBL(), text = useManualShipmentText(), { user } = useAuth();
  const [open, setOpen] = useState(false), [phase, setPhase] = useState('CHOOSE');
  const [rows, setRows] = useState([]), [busy, setBusy] = useState(false), [refreshing, setRefreshing] = useState(false);
  const currentRows=useRef(rows);currentRows.current=rows;
  const [error, setError] = useState(''), [review, setReview] = useState(null), [recap, setRecap] = useState(false), [restored, setRestored] = useState(false);
  const [groups,setGroups]=useState([]),[groupConfirmed,setGroupConfirmed]=useState(false);
  const [drafts,setDrafts]=useState([]),[activeDraft,setActiveDraft]=useState(null),[receipt,setReceipt]=useState(null),[refreshError,setRefreshError]=useState('');
  const input=useRef(),autoStarted=useRef(false),storageKey='scmu_document_batch_'+user?.id+(createJourneys?'_new_shipments':journey?'_journey_'+journey.id+(blOnly?'_bl':''):'');
  const committing=useRef(false),splitScope=useRef(null),grouping=useRef(false),groupGate=useRef(null);
  groupGate.current={open,phase,review,groups,groupConfirmed,rows};
  const [splitRow,setSplitRow]=useState(null);
  const splitBlocked=row=>Boolean(row.splitPending||row.splitLocked||row.split);
  const canSplit=row=>Boolean(row.id&&!row.saved&&!row.splitSource&&row.mimeType==='application/pdf'&&!['SAVED','REMOVED','TRASHED','ERROR','READING'].includes(row.status));
  const openSplit=row=>{
    if(!alive.current||busy||refreshing||committing.current||splitScope.current||!canSplit(row)||!currentRows.current.includes(row))return;
    const discard=row.reviewEdited ? {id:crypto.randomUUID(),message:text('Saya setuju membuang isian draf B/L sumber ini. Isian tidak akan disalin ke hasil pisah.')} : null;
    const token={key:row.key,id:row.id,fields:row.fields,discard};splitScope.current=token;
    update(row.key,{reviewed:false,splitPending:true});setReview(null);setGroups([]);setGroupConfirmed(false);setReceipt(null);setRefreshError('');setSplitRow({...row,reviewed:false,splitPending:true,splitToken:token});
  };
  const closeSplit=()=>{
    const token=splitScope.current;splitScope.current=null;setSplitRow(null);
    if(token)setRows(old=>old.map(row=>row.key===token.key&&!row.splitLocked&&!row.split?{...row,splitPending:false,reviewed:false}:row));
  };
  const splitState=({locked},token,definiteRejection=false)=>{
    if(!alive.current||splitScope.current!==token||(!locked&&!definiteRejection))return;
    const lock=row=>row.key===token.key&&row.id===token.id&&!row.split&&Boolean(row.splitLocked)!==locked?{...row,splitLocked:locked,reviewed:false}:row;
    currentRows.current=currentRows.current.map(lock);
    setRows(old=>old.some(row=>row.key===token.key&&row.id===token.id&&!row.split&&Boolean(row.splitLocked)!==locked)?old.map(lock):old);
  };
  const acceptSplit=(documents,expectedToken)=>{
    const token=splitScope.current;
    if(!alive.current||!token||token!==expectedToken||busy||refreshing||committing.current)throw Error('Stale split scope');
    if(!Array.isArray(documents)||documents.length<2||rows.length-1+documents.length>20)throw Error('Split exceeds queue capacity');
    const index=rows.findIndex(row=>row.key===token.key&&row.id===token.id&&row.fields===token.fields);
    const ids=new Set(rows.filter((row,i)=>i!==index).map(row=>row.id));
    if(index<0||documents.some(document=>!document?.id||document.id===token.id||ids.has(document.id)||document.splitSource?.sessionId!==token.id))throw Error('Invalid split ownership');
    const children=documents.map(document=>{if(ids.has(document.id))throw Error('Duplicate split child');ids.add(document.id);return batchRow(document);});
    setRows(old=>{const at=old.findIndex(row=>row.key===token.key&&row.id===token.id);return at<0||old.length-1+children.length>20?old:[...old.slice(0,at),...children,...old.slice(at+1)];});
    setReview(null);setGroups([]);setGroupConfirmed(false);setReceipt(null);setRefreshError('');setError('');closeSplit();
  };
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const update = (key, patch) => {
    const apply=old=>old.map(row=>row.key===key?{...row,...patch}:row);
    currentRows.current=apply(currentRows.current);
    setRows(apply);
  };
  const restoreRow=async saved=>{
    try {const data=(await api.get('/bl-imports/batch/'+encodeURIComponent(saved.id))).data;if(data?.id!==saved.id)throw Error('Unexpected staged document');const current=batchRow(data),corrections=sanitizeBatchReviewDraft(saved,current);return current.status==='SAVED'?null:{...current,splitPending:Boolean(saved.splitPending||current.split),splitLocked:Boolean(saved.splitLocked||current.split),detectedDocumentType:current.documentType,...corrections,reviewEdited:Boolean(saved.reviewEdited||JSON.stringify(corrections)!==JSON.stringify(sanitizeBatchReviewDraft({},current))),reviewed:false,restoreFailed:false};}
    catch {return {...saved,key:saved.id,status:'ERROR',reviewed:false,restoreFailed:true,error:t('Draf belum dapat dimuat. Gunakan Muat ulang draf untuk mencoba lagi.')};}
  };
  useEffect(() => {
    let alive = true; setRestored(false); setRows([]);
    setDrafts([]);setActiveDraft(null);setReceipt(null);
    let stored = []; try { stored = JSON.parse(sessionStorage.getItem(storageKey) || '[]'); } catch { /* Empty queue. */ }
    const batches=Array.isArray(stored)?[{id:'legacy',rows:stored.slice(0,20).map(id=>({id}))}]:stored?.version===2&&Array.isArray(stored.drafts)?stored.drafts:[];
    Promise.all(batches.map(async draft=>({id:draft.id,rows:(await Promise.all((draft.rows||[]).slice(0,20).map(async saved=>{
      return restoreRow(saved);
    }))).filter(Boolean)}))).then(values => { if (alive) { setDrafts(values.filter(draft=>draft.rows.length)); setRestored(true); } });
    return () => { alive = false; };
  }, [storageKey]);
  useEffect(() => {
    if (restored) try {const active=rows.filter(row=>row.id&&row.status!=='SAVED');const all=[...drafts,...(active.length?[{id:activeDraft,rows:active}]:[])];sessionStorage.setItem(storageKey,JSON.stringify({version:2,drafts:all.map(draft=>({...draft,rows:draft.rows.map(({localFile,targets,saved,...row})=>row)}))}));} catch { /* Browser storage is optional. */ }
  }, [rows,drafts,activeDraft,storageKey,restored]);
  const parkDraft=()=>{const pending=currentRows.current.filter(row=>row.status!=='SAVED');if(pending.length)setDrafts(old=>[...old,{id:activeDraft||crypto.randomUUID(),rows:pending}]);setRows([]);setActiveDraft(null);setGroups([]);setGroupConfirmed(false);setReview(null);};
  const begin = () => {
    if(open)return;
    parkDraft();setOpen(true);setPhase(journey&&!drafts.length&&!rows.length?'UPLOAD':'CHOOSE');setError('');setActiveDraft(crypto.randomUUID());
  };
  const startUpload=()=>{parkDraft();setActiveDraft(crypto.randomUUID());setPhase('UPLOAD');setError('');};
  const resumeDraft=draft=>{if(handoffDisabled)return;parkDraft();setOpen(true);setDrafts(old=>old.filter(item=>item.id!==draft.id));setRows(draft.rows);setActiveDraft(draft.id);setPhase('UPLOAD');setError('');};
  const close=()=>{if(!disabled&&!committing.current){parkDraft();setOpen(false);}};

  const reloadDraft=async()=>{setRefreshing(true);const values=await Promise.all(rows.map(row=>row.restoreFailed?restoreRow(row):row));if(!alive.current)return;setRows(values.filter(Boolean));setRefreshing(false);};
  const reloadList=async()=>{if(!alive.current)return;setRefreshing(true);try{await onSaved?.();if(alive.current)setRefreshError('');}catch{if(alive.current)setRefreshError(t('Data sudah tersimpan, tetapi daftar belum diperbarui.'));}finally{if(alive.current)setRefreshing(false);}};
  useEffect(()=>{if(autoOpen&&restored&&!autoStarted.current){autoStarted.current=true;void begin();}},[autoOpen,restored]);
  const upload = async (files, existingKey = null) => {
    if (!alive.current || !restored || busy || refreshing || committing.current || splitScope.current) return; setError('');
    if ((existingKey ? 0 : files.length) + rows.length > 20) { setError(t('Maksimal 20 dokumen per antrean.')); return; }
    setBusy(true);
    for (const file of files) {
      if(!alive.current)return;
      const key = existingKey || crypto.randomUUID();
      if (existingKey) update(key, { status: 'READING', error: '', saved: null, reviewed: false });
      else setRows(old => [...old, { key, name: file.name, localFile: file, status: 'READING' }]);
      try {
        if (!file.size || file.size > 5 * 1024 * 1024) throw Error(t('Setiap file harus berisi data dan maksimal 5 MB.'));
        const body = new FormData(); body.append('file', file);
        const data = (await api.post('/bl-imports/batch/file', body, { timeout: 110000 })).data;
        if(!alive.current)return;
        update(key, { ...batchRow(data), key, localFile: file, error: '' });
      } catch (e) { if(!alive.current)return;update(key, { status: 'ERROR', error: e.response?.data?.message || e.message }); }
    }
    setBusy(false); if (input.current) input.current.value = '';
  };
  const remove = async row => {
    if(!alive.current||busy||refreshing||committing.current||splitScope.current||splitBlocked(currentRows.current.find(item=>item.key===row.key)||row))return;
    setBusy(true); setError('');
    try { if (row.id) await api.delete('/bl-imports/' + row.id); if(alive.current)setRows(old => old.filter(r => r.key !== row.key)); }
    catch (e) { if(alive.current)setError(e.response?.data?.message || e.message); }
    finally { if(alive.current)setBusy(false); }
  };
  const prepareGroups=async()=>{
    const live=groupGate.current;
    if(!alive.current||busy||refreshing||committing.current||splitScope.current||grouping.current||!live.open||live.phase!=='UPLOAD'||live.review||live.rows!==rows||!ready.length)return;
    grouping.current=true;setBusy(true);setError('');setGroupConfirmed(false);
    try{const documents=ready.filter(r=>r.documentType==='BILL_OF_LADING').map(r=>({sessionId:r.id,fields:r.fields}));const data=documents.length?(await api.post('/bl-imports/batch/journeys/preview',{documents})).data:{groups:[]};if(!alive.current)return;setGroups(data.groups);setPhase('GROUP');}
    catch(e){if(alive.current)setError(e.response?.data?.message||e.message);}finally{grouping.current=false;if(alive.current)setBusy(false);}
  };
  const commit = async () => {
    const live=groupGate.current;
    if(!alive.current||committing.current||busy||refreshing||splitScope.current||grouping.current)return;
    if(createJourneys&&(!live.open||live.phase!=='GROUP'||!live.groupConfirmed||!groupConfirmed||live.groups!==groups||live.rows!==rows||!ready.length||!groups.every(journeyGroupValid)))return;
    committing.current=true;
    setBusy(true); setError('');
    const completed=[];
    const planned=new Map();
    const selected = currentRows.current.filter(row => row.reviewed && !splitBlocked(row) && !['SAVED', 'REMOVED', 'TRASHED'].includes(row.status)).sort((a, b) => Number(b.documentType === 'BILL_OF_LADING') - Number(a.documentType === 'BILL_OF_LADING'));
    for (const row of selected) {
      if(!alive.current)return;
      try {
        if(blOnly&&row.documentType!=='BILL_OF_LADING')throw Error(t('Gunakan tab Dokumen untuk berkas pendukung. Bagian ini khusus B/L.'));
        const numbers = references(row), targets = (await api.post('/bl-imports/batch/targets', { numbers })).data;
        if(!alive.current)return;
        if (row.documentType === 'BILL_OF_LADING' && row.action === 'CREATE' && resolveBatchBL(targets, row.fields.billNumber).kind !== 'NEW') {
          update(row.key, { reviewed: false, targets, error: t('Nomor B/L kini sudah tersedia. Periksa kembali untuk menambahkan file ke pengiriman tersebut.') }); continue;
        }
        const group=createJourneys&&row.documentType==='BILL_OF_LADING'?groups.find(g=>g.documents.some(d=>d.sessionId===row.id)):null;
        if(createJourneys&&row.documentType==='BILL_OF_LADING'&&(!groupConfirmed||!group||!journeyGroupValid(group)))throw Error(t('Periksa dan konfirmasi pengelompokan pengiriman.'));
        const key=group&&journeyGroupKey(group),journeyPlan=group?(planned.get(key)||journeyGroupPlan(group)):null;
        const result = (await api.post('/bl-imports/batch/commit', { sessionId: row.id, ...(journey?{journeyId:journey.id}:{}),...(journeyPlan?{journeyPlan}:{}), confirmed: true, documentType: row.documentType, category: row.category, fields: row.fields, referenceBillNumbers: numbers, documentNumber: row.documentNumber, documentDate: row.documentDate, action: row.action, targets: targets.flatMap(target => target.bills.map(bill => ({ id: bill.id, version: bill.version }))) })).data;
        if(!alive.current)return;
        if(group&&result.journeyTarget){const target=result.journeyTarget;planned.set(key,{mode:'EXISTING',targetId:target.id,identity:target.identity,confirmed:true});setGroups(old=>old.map(g=>journeyGroupKey(g)===key?{...g,mode:'EXISTING',targetId:target.id,candidates:[...g.candidates.filter(c=>c.id!==target.id),{...target.fields,id:target.id,identity:target.identity,archived:false}]}:g));}
        update(row.key, { status: 'SAVED', saved: result, error: '' });
        completed.push({...row,status:'SAVED',saved:result});
      } catch (e) { if(!alive.current)return;update(row.key, { error: e.response?.data?.message || e.message }); }
    }
    if(completed.length){
      setReceipt(batchOutcome(completed));setRows(old=>old.filter(row=>!completed.some(saved=>saved.key===row.key)));
      if(rows.every(row=>completed.some(saved=>saved.key===row.key))){
        setOpen(false);
        setRows([]);setActiveDraft(null);setGroups([]);setGroupConfirmed(false);setReview(null);
      }
      else setPhase('UPLOAD');
      await reloadList();
    }else setPhase('UPLOAD');
    committing.current=false;setBusy(false);
  };
  const outcome = batchOutcome(rows), ready = rows.filter(row => row.reviewed && !splitBlocked(row) && !['SAVED', 'REMOVED', 'TRASHED'].includes(row.status)), disabled = busy || refreshing || Boolean(splitRow);
  const reviewable=row=>row.id&&!splitBlocked(row)&&!['SAVED','REMOVED','TRASHED','ERROR','READING'].includes(row.status);
  const showReview=row=>{
    const exact=currentRows.current.find(item=>item.key===row.key&&item.id===row.id);
    if(!alive.current||disabled||!exact||!reviewable(exact))return;
    setReview(structuredClone({...exact,localFile:undefined}));
  };
  const reviewPanel=review&&<Review key={JSON.stringify([review.key,review.id])} row={review} queue={rows.filter(reviewable)} onNavigate={showReview}
    onDraft={value=>{const {localFile,...draft}=value;update(value.key,{...draft,reviewEdited:true,reviewed:false,error:''});}}
    journey={journey} createJourneys={createJourneys} blOnly={blOnly} onClose={()=>setReview(null)}
    onConfirm={(value,next,edited)=>{const {localFile,...reviewed}=value;update(value.key,{...reviewed,reviewEdited:Boolean(edited||reviewed.reviewEdited),reviewed:true,error:''});if(next)showReview(next);else setReview(null);}}/>;
  const parkedDrafts=drafts.length>0&&<section className="border-t pt-4 space-y-3" data-batch-drafts><h3 className="font-semibold">{t('Draf belum selesai')}</h3><p className="text-sm text-zinc-500">{resumeOnly?text('Draf unggahan lama dibuka terpisah dan tidak digabung dengan pengiriman ini.'):t('Unggah B/L memulai pekerjaan baru. Draf berikut tetap tersedia untuk dilanjutkan.')}</p>{drafts.map(draft=><div key={draft.id} className="flex flex-wrap items-center gap-3 text-sm"><span className="min-w-0 break-all flex-1">{draft.rows.length} {t('dokumen')} · {draft.rows[0]?.originalName||draft.rows[0]?.name}</span><Button variant="secondary" disabled={disabled||handoffDisabled} onClick={()=>resumeDraft(draft)}>{resumeOnly?text('Lanjutkan draf unggahan lama'):t('Lanjutkan draf')}</Button></div>)}</section>;
  const uploadPanel=<div className="space-y-4" data-document-batch>
        <p className="text-sm text-zinc-500">{resumeOnly?text('Periksa dan selesaikan draf unggahan lama secara terpisah.'):t(journey?'Pilih satu atau banyak file. B/L baru ditambahkan ke pengiriman ini; dokumen untuk B/L yang sudah ada dilampirkan pada B/L tersebut.':createJourneys?'Unggah B/L, periksa hasil pembacaan, lalu tentukan pengelompokan pengiriman sebelum menyimpan.':'Pilih satu atau banyak file. Nomor B/L baru menjadi pengiriman baru; nomor yang sudah ada digunakan untuk menambahkan dokumen ke pengiriman tersebut.')}</p><Notice message={error} />
        {rows.some(row=>row.restoreFailed)&&<Button variant="secondary" disabled={disabled} onClick={reloadDraft}>{t('Muat ulang draf')}</Button>}
        {!restored&&<p role="status" className="text-sm text-zinc-500">{text('Memuat draf unggahan…')}</p>}
        {!resumeOnly&&<div className="border border-dashed border-brand-500/40 rounded-xl p-4 text-sm" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (!disabled&&restored) upload(Array.from(event.dataTransfer.files)); }}><input className="sr-only" tabIndex={-1} aria-label={t('Pilih dokumen')} ref={input} type="file" accept={blOnly?'.pdf,.jpg,.jpeg,.png':undefined} multiple disabled={disabled||!restored} onChange={event => upload(Array.from(event.target.files))} /><Button variant="secondary" disabled={disabled||!restored} onClick={()=>input.current?.click()}>{t(rows.length?'Tambah file':'Pilih dokumen')}</Button><span className="ml-3">{rows.length} / 20 {t('file dalam pekerjaan ini')}</span><p className="text-xs text-zinc-500 mt-2">{t(blOnly?'Maksimal 20 B/L, masing-masing 5 MB. Gunakan PDF, JPG, atau PNG. Dokumen pendukung ditambahkan melalui bagian Dokumen.':'Maksimal 20 file, masing-masing 5 MB. PDF/gambar yang didukung dibaca lokal. Format lain dapat disimpan sebagai dokumen pendukung.')}</p></div>}
        {rows.length>0&&<div role="status" className="text-sm" data-batch-progress>{rows.length-ready.length} {t('dokumen perlu diperiksa')} · {ready.length} {t('siap disimpan')}<p className="text-xs text-zinc-500 mt-1">{t('Koreksi yang sudah dikonfirmasi disimpan sebagai draf di tab ini. Setelah memuat ulang, periksa kembali sebelum menyimpan.')}</p></div>}
        {(outcome.saved > 0 || outcome.removed > 0 || outcome.trashed > 0) && <div role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/5 p-4 space-y-2" data-batch-outcome>
          <p className="font-medium">{createJourneys&&<>{outcome.journeyIds.length} {t('Pengiriman')} · </>}{outcome.created} {t(journey||createJourneys?'B/L baru':'pengiriman baru')} · {outcome.attached} {t(journey||createJourneys?'B/L dilengkapi':'pengiriman dilengkapi')} · {outcome.saved} {t('dokumen tersimpan')}</p>
          {outcome.pending > 0 && <p className="text-sm">{outcome.pending} {t('dokumen masih perlu diselesaikan. Rekap hanya mencakup dokumen yang sudah tersimpan dan masih tersedia.')}</p>}
          {outcome.removed > 0 && <p className="text-sm text-amber-500">{outcome.removed} {t('lampiran telah dihapus dari pengiriman. Unggah ulang jika ingin menambahkannya kembali.')}</p>}
          {outcome.trashed > 0 && <p className="text-sm text-amber-500">{outcome.trashed} {t('unggahan lama terhubung ke pengiriman di Sampah. Unggah kembali file untuk membuat pengiriman baru.')} <Link className="underline" to="/bl-register/trash">{t('Buka Sampah')}</Link></p>}
          <div className="flex flex-wrap gap-3"><Link className="text-brand-500 text-sm" to="/bl-register" onClick={() => setOpen(false)}>{t('Buka daftar pengiriman')}</Link>{createJourneys?outcome.journeyIds.map((id,i)=><Link key={id} className="text-brand-500 text-sm" to={'/shipments/'+id+'?tab=summary'} onClick={()=>setOpen(false)}>{t('Buka pengiriman')} {i+1} →</Link>):outcome.billIds.map(id => <Link key={id} className="text-brand-500 text-sm" to={'/bl-register/' + id}>{t('Buka pengiriman')} →</Link>)}</div>
        </div>}
        <div><DataTable mobileCards pagination={false} rows={rows} empty="Belum ada dokumen dipilih." actionPlacement="row" columns={[
          { key: 'name', label: 'File dokumen', primary: true, render: row => <span className="break-all">{row.originalName || row.name}</span> },
          { key: 'documentType', label: 'Jenis / Referensi', render: row => <><p>{t(types[row.documentType] || (row.status === 'READING' ? 'Membaca dokumen…' : '—'))}</p><p className="text-xs text-zinc-500 break-all">{row.documentType === 'BILL_OF_LADING' ? row.fields?.billNumber : row.references}</p></> },
          { key: 'status', label: 'Status', render: row => <div className="space-y-1"><span>{t(row.status === 'TRASHED' ? 'Pengiriman di Sampah' : row.status === 'REMOVED' ? 'Lampiran telah dihapus' : row.status === 'SAVED' ? 'Tersimpan' : row.status === 'READING' ? 'Membaca dokumen…' : row.status === 'ERROR' ? 'Gagal dibaca' : row.reviewed ? 'Siap disimpan' : 'Perlu diperiksa')}</span>{row.reviewed && row.status === 'READY' && row.documentType === 'BILL_OF_LADING' && <p className="text-xs text-zinc-500">{t(row.action === 'ATTACH' ? 'Menambahkan file ke pengiriman yang sudah ada' : createJourneys?'B/L baru; periksa pengelompokan sebelum menyimpan.':'Membuat pengiriman baru')}</p>}{row.error && <p role="alert" className="text-xs text-red-500">{row.error}</p>}{row.status === 'REMOVED' && <p className="text-xs text-amber-500">{t('Unggah ulang file bila masih diperlukan. Data pengiriman tetap tersedia.')}</p>}{!row.reviewed && row.status === 'READY' && row.targets?.some(target => target.bills.length) && <p className="text-xs text-brand-500">{t('Pengiriman sudah tersedia. File akan ditambahkan setelah diperiksa.')}</p>}</div> },
          { key: 'actions', label: 'Tindakan', items: [
            { key: 'review', label: 'Periksa', disabled: row => disabled || !reviewable(row), onClick: showReview },
            { key: 'split', label: 'Pisahkan PDF per B/L', hidden: row => !canSplit(row), disabled: row => disabled || !canSplit(row) || rows.length >= 20, onClick: openSplit },
            { key: 'retry', hidden: row => !['ERROR','REMOVED','TRASHED'].includes(row.status), label: row => ['REMOVED','TRASHED'].includes(row?.status) ? 'Unggah ulang' : 'Ulangi pembacaan', disabled: row => disabled || !row.localFile, onClick: row => upload([row.localFile], row.key) },
            { key: 'remove', label: 'Keluarkan dari antrean', disabled: row => disabled || splitBlocked(row), onClick: remove },
          ] },
        ]}/></div>
      </div>;
  return <>
    {resumeOnly ? !open&&parkedDrafts : <Button disabled={open||!restored||disabled} onClick={begin}>{t(buttonLabel||(journey?'Unggah B/L dan dokumen':'Tambah pengiriman'))}</Button>}
    {receipt&&<div role="status" className="w-full text-sm space-y-2" data-batch-receipt><p>{t('Pengiriman dan dokumen berhasil disimpan.')} {receipt.saved} {t('dokumen tersimpan')}</p><div className="flex flex-wrap gap-3">{receipt.journeyIds.map((id,i)=><Link className="text-brand-500 underline" key={id} to={'/shipments/'+id+'?tab=summary'}>{t('Lihat pengiriman')} {receipt.journeyIds.length>1?i+1:''}</Link>)}{!receipt.journeyIds.length&&<Link className="text-brand-500 underline" to={journey?'/shipments/'+journey.id:'/bl-register'}>{t('Lihat pengiriman')}</Link>}</div>{refreshError&&<><p role="alert">{refreshError}</p><Button variant="secondary" disabled={refreshing} onClick={reloadList}>{t('Muat ulang daftar')}</Button></>}</div>}
    {open && <DetailModal actionsEnd title={resumeOnly?text('Draf unggahan lama'):blOnly?'Unggah B/L':journey?'Unggah B/L dan dokumen':phase === 'CHOOSE' ? 'Tambah pengiriman' : phase==='GROUP'?'Tambah pengiriman · Pengelompokan':'Tambah pengiriman · Unggah dokumen'} onClose={close} actions={phase === 'UPLOAD' ? <>
      {!journey&&!resumeOnly&&<Button variant="secondary" disabled={disabled} onClick={() => setPhase('CHOOSE')}>{t('Kembali')}</Button>}
      <Button disabled={disabled || !ready.length} onClick={createJourneys?prepareGroups:commit}>{t(busy ? 'Memproses…' : createJourneys?'Lanjutkan ke pengelompokan':'Simpan')}</Button>
      {outcome.billIds.length > 0 && (!createJourneys||outcome.journeyIds.length===1) && <Button variant="secondary" disabled={disabled} onClick={() => setRecap(true)}>{t('Buat Packing List Pengiriman')}</Button>}
    </> : phase==='GROUP'?<><Button variant="secondary" disabled={disabled} onClick={()=>setPhase('UPLOAD')}>{t('Kembali')}</Button><Button disabled={disabled||!groupConfirmed||!groups.every(journeyGroupValid)||!ready.length} onClick={commit}>{t(busy?'Memproses…':'Simpan')}</Button></>:null}>
      {phase!=='CHOOSE'&&<ol aria-label={t('Tahapan unggah')} className="flex flex-wrap gap-x-5 gap-y-2 text-sm mb-4" data-batch-steps>{(createJourneys?['Unggah dan periksa','Pengelompokan','Simpan']:['Unggah dan periksa','Simpan']).map((step,i)=><li key={step} aria-current={(phase==='UPLOAD'?i===0:i===1)?'step':undefined} className={(phase==='UPLOAD'?i===0:i===1)?'font-semibold':'text-zinc-500'}>{i+1}. {t(step)}</li>)}</ol>}
      {phase==='GROUP'&&<><Notice message={error}/><JourneyImportGroups groups={groups} disabled={disabled} confirmed={groupConfirmed} onConfirm={setGroupConfirmed} onChange={value=>{setGroups(value);setGroupConfirmed(false);}}/></>}
      {phase==='UPLOAD'?uploadPanel:phase==='CHOOSE'&&<div className="space-y-4" data-shipment-entry>
        <p className="text-sm text-zinc-500">{t('Mulai dari dokumen yang diterima atau isi pengiriman secara manual. Semua hasil tersimpan di daftar Pengiriman yang sama.')}</p>
        <div className="grid sm:grid-cols-2 gap-4">
          <button type="button" className="card p-5 text-left border-brand-500/30 hover:bg-brand-500/5" disabled={disabled} onClick={startUpload}><span className="block font-semibold text-brand-500">{t(blOnly?'Unggah B/L':'Unggah dokumen')}</span><span className="block text-sm text-zinc-500 mt-2">{t(blOnly?'Pilih satu atau banyak B/L. Periksa hasil pembacaan sebelum menyimpan. Dokumen pendukung ditambahkan melalui bagian Dokumen.':'Pilih satu atau banyak B/L, DO, surat kuasa, atau dokumen pendukung. Periksa hasil pembacaan sebelum menyimpan.')}</span></button>
          {onManual?<button type="button" className="card p-5 text-left hover:bg-brand-500/5" onClick={()=>{setOpen(false);onManual();}}><span className="block font-semibold text-brand-500">{t('Isi manual')}</span><span className="block text-sm text-zinc-500 mt-2">{t('Buat pengiriman meskipun dokumen belum tersedia. Dokumen dapat ditambahkan kemudian.')}</span></button>:<Link className="card p-5 hover:bg-brand-500/5" to="/bl-register/new"><span className="block font-semibold text-brand-500">{t('Isi manual')}</span></Link>}
        </div>
        {parkedDrafts}
        {refreshing && <p role="status" className="text-sm">{t('Memperbarui status lampiran…')}</p>}
      </div>}
      {reviewPanel}
      {splitRow&&<DetailModal title="Pisahkan PDF per B/L" onClose={closeSplit}><BLPageSplit row={splitRow} discard={splitRow.splitToken.discard} canReplace={()=>splitScope.current===splitRow.splitToken&&currentRows.current.some(row=>row.key===splitRow.key&&row.id===splitRow.id&&row.fields===splitRow.splitToken.fields)} onSplit={documents=>acceptSplit(documents,splitRow.splitToken)} onStateChange={state=>splitState(state,splitRow.splitToken)} onRejected={()=>splitState({locked:false},splitRow.splitToken,true)} disabled={busy||refreshing||committing.current} remainingSlots={20-rows.length+1}/></DetailModal>}
      {recap && <VoyagePacking initialIds={journey?[...new Set([...journey.bills.filter(b=>!b.archived&&b.billNumber).map(b=>b.id),...outcome.billIds])]:outcome.billIds} onClose={() => setRecap(false)} onSaved={onSaved} />}
    </DetailModal>}
  </>;
}

function Review({ row, queue, onNavigate, onDraft, journey, createJourneys, blOnly, onClose, onConfirm }) {
  const { t } = useBL(), [value, setValue] = useState(()=>blOnly?{...row,detectedDocumentType:row.detectedDocumentType??row.documentType,documentType:'BILL_OF_LADING'}:row), [confirmed, setConfirmed] = useState(false), [panel, setPanel] = useState('form');
  const index=queue.findIndex(item=>item.key===row.key);
  const [dirty,setDirty]=useState(false),[pending,setPending]=useState(null);
  const lifetime=useRef({active:true,revision:0,confirmed:false,pending:null});
  const guard=lifetime.current,revision=guard.revision;
  const current=()=>guard.active&&guard.revision===revision;
  useLayoutEffect(()=>{guard.active=true;return()=>{guard.active=false;guard.pending=null;guard.confirmed=false;};},[guard]);
  const invalidate=()=>{guard.active=false;guard.pending=null;guard.confirmed=false;};
  const dismissPending=()=>{if(!current())return;guard.pending=null;setPending(null);};
  const navigate=(target,after)=>{
    if(!current()||target?.key===row.key)return;
    if(guard.pending)return;
    if(dirty){const request={target,after};guard.pending=request;setPending(request);return;}
    invalidate();if(target)onNavigate(target);else {onClose();after?.();}
  };
  const leave=save=>{
    if(!current()||!pending||guard.pending!==pending)return;
    const target=pending.target;invalidate();setPending(null);
    if(save)onDraft(value);
    if(target)onNavigate(target);else {onClose();pending.after?.();}
  };
  const [typeConfirmed,setTypeConfirmed]=useState(false);
  const unrecognizedBL=blOnly&&value.detectedDocumentType!=='BILL_OF_LADING';
  const missingFields=blOnly?['billNumber','vesselName','voyageNumber','portOfLoading','portOfDischarge'].filter(key=>!value.fields[key]?.trim()):[];
  const [lookup, setLookup] = useState({ loading: true, targets: [], key: '' });
  const change = patch => { if(!current()||guard.pending)return;guard.revision++;guard.confirmed=false;setValue(old => ({ ...old, ...patch })); setDirty(true); setConfirmed(false); };
  const field = (key, input) => change({fields:updateCargoMappingFields(value.fields,key,input)});
  const isBL = value.documentType === 'BILL_OF_LADING', lookupKey = JSON.stringify(references(value));
  useEffect(() => {
    const controller = new AbortController(); setLookup({ loading: true, targets: [], key: lookupKey });guard.confirmed=false;setConfirmed(false);
    if (!JSON.parse(lookupKey).length || JSON.parse(lookupKey).some(number => !number?.trim())) { setLookup({ loading: false, targets: [], key: lookupKey }); return () => controller.abort(); }
    const timer = setTimeout(async () => {
      try { const result = await api.post('/bl-imports/batch/targets', { numbers: JSON.parse(lookupKey) }, { signal: controller.signal }); if (!controller.signal.aborted) setLookup({ loading: false, targets: result.data, key: lookupKey }); }
      catch (e) { if (!controller.signal.aborted) setLookup({ loading: false, targets: [], key: lookupKey, error: e.response?.data?.message || e.message }); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [lookupKey]);
  const resolution = resolveBatchBL(lookup.targets, value.fields.billNumber), attach = isBL && resolution.kind === 'EXISTING', checking = lookup.loading || lookup.key !== lookupKey;
  const blocked = isBL ? ['AMBIGUOUS', 'READ_ONLY'].includes(resolution.kind) : lookup.targets.some(target => target.bills.length > 1 || target.bills.some(bill => bill.readOnly || bill.archivedAt));
  const wrongJourney=attach&&journey&&resolution.bill.journeyId!==journey.id;
  const valid = (!unrecognizedBL||typeConfirmed) && !wrongJourney && (!blOnly||isBL) && value.documentType !== 'UNKNOWN' && (isBL ? value.fields.billNumber?.trim() : value.references.trim()) && (value.documentType !== 'DELIVERY_ORDER' || value.documentNumber && value.documentDate) && !checking && !lookup.error && !blocked;
  const mark=next=>{if(!current()||guard.pending||!guard.confirmed||!confirmed||!valid)return;invalidate();onConfirm({ ...value, targets: lookup.targets, action: attach ? 'ATTACH' : 'CREATE' },next,dirty);};
  const actions=<><Button variant="secondary" disabled={!confirmed || !valid} onClick={()=>mark()}>{t('Tandai sudah diperiksa')}</Button><Button disabled={!confirmed || !valid || index>=queue.length-1} onClick={()=>mark(queue[index+1])}>{t('Tandai & Berikutnya')}</Button></>;
  const content=<>
    <div className="flex flex-wrap items-end gap-3 mb-4" data-review-navigation>
      <label className="block text-sm min-w-0 flex-1">{t('Antrean dokumen')}<select className="input-field" aria-label={t('Antrean dokumen')} value={row.key} onChange={event=>navigate(queue.find(item=>item.key===event.target.value))}>{queue.map(item=><option key={item.key} value={item.key}>{item.fields?.billNumber||'—'} · {item.originalName||item.name} · {t(item.reviewed?'Siap disimpan':'Perlu diperiksa')}</option>)}</select></label>
      <Button variant="secondary" disabled={index<=0} onClick={()=>navigate(queue[index-1])}>{t('Sebelumnya')}</Button>
      <span className="text-sm tabular-nums">{index+1} / {queue.length}</span>
      <Button variant="secondary" disabled={index>=queue.length-1} onClick={()=>navigate(queue[index+1])}>{t('Berikutnya')}</Button>
    </div>
    <div className="batch-review-tabs" role="tablist" aria-label={t('Tampilan pemeriksaan')}>{[['original','Dokumen asli'],['form','Form']].map(([key,label])=><button type="button" role="tab" aria-selected={panel===key} aria-controls={'batch-review-'+key} id={'batch-review-tab-'+key} key={key} onClick={()=>setPanel(key)}>{t(label)}</button>)}</div>
    <div className="batch-review-layout" data-mobile-panel={panel}>
      <section id="batch-review-original" aria-labelledby="batch-review-tab-original" className="batch-review-original" data-review-original><h3 className="font-semibold mb-3">{t('Dokumen asli')}</h3><DocumentPreview endpoint={'/bl-imports/' + value.id + '/file'} name={value.originalName} mimeType={value.mimeType}/></section>
      <section id="batch-review-form" aria-labelledby="batch-review-tab-form" className="space-y-4 batch-review-form" data-batch-review>
      <p className="font-medium break-all">{value.originalName}</p>
      {journey&&<section className="border-b border-zinc-500/30 pb-4 space-y-2" data-review-journey><h3 className="font-semibold">{t('Konteks pengiriman')}</h3><dl className="grid sm:grid-cols-2 gap-3 text-sm">{[['vesselName','Nama kapal'],['voyageNumber','Nomor voyage'],['carrierName','Pelayaran'],['portOfLoading','Pelabuhan asal'],['portOfDischarge','Pelabuhan tujuan'],['destination','Tujuan'],['period','Periode']].map(([key,label])=><div key={key}><dt className="text-zinc-500">{t(label)}</dt><dd className="break-words">{journey[key]||'—'}</dd></div>)}</dl><p className="text-xs text-zinc-500">{t('B/L mengikuti konteks pengiriman ini. Isian di bawah tetap menampilkan hasil pembacaan dokumen untuk diperiksa.')}</p></section>}
      {!blOnly&&<label className="block text-sm">{t('Jenis dokumen')}<select aria-label={t('Jenis dokumen')} className="input-field" value={value.documentType} onChange={event => change({ documentType: event.target.value })}>{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>}
      {unrecognizedBL&&<div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3 text-sm" data-bl-type-warning><p>{t('File belum dikenali sebagai B/L. Periksa file asli. DO, surat kuasa, dan dokumen pendukung diunggah melalui bagian Dokumen.')}</p><label className="flex gap-2"><input type="checkbox" data-bl-type-ack checked={typeConfirmed} onChange={event=>{if(!current()||guard.pending)return;guard.revision++;guard.confirmed=false;setTypeConfirmed(event.target.checked);setConfirmed(false);}}/>{t('Saya telah memeriksa file asli dan memastikan dokumen ini adalah B/L.')}</label></div>}
      {missingFields.length>0&&<div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm" data-bl-reading-warning><p>{t('Beberapa kolom belum terbaca. Periksa file asli dan lengkapi kolom yang tercantum pada dokumen. Jangan mengisi berdasarkan tebakan nama file.')}</p><p className="mt-2">{missingFields.map(key=>t(key==='billNumber'?'Nomor B/L':labels[key])).join(', ')}</p></div>}
      <Notice message={lookup.error||(wrongJourney?t('B/L sudah berada pada pengiriman lain. Buka pengiriman asalnya.'):'')} />
      {isBL ? <>
        <label className="block text-sm">{t('Nomor B/L')}<input aria-label={t('Nomor B/L')} className="input-field" value={value.fields.billNumber || ''} maxLength={100} onChange={event => field('billNumber', event.target.value)} /></label>
        <div className="rounded-xl border border-brand-500/25 bg-brand-500/5 p-4 space-y-2" role="status" data-batch-resolution>
          {checking ? <p>{t('Memeriksa nomor B/L…')}</p> : attach ? <><p className="font-semibold">{t('Pengiriman sudah tersedia')}</p><Link className="text-brand-500 break-all" target="_blank" rel="noreferrer" to={'/bl-register/' + resolution.bill.id}>{resolution.bill.billNumber} →</Link><p className="text-sm">{t('File akan ditambahkan ke pengiriman ini. Isian dan kontainer yang sudah tersimpan tetap dipertahankan.')}</p></> : resolution.kind === 'NEW' ? <p>{t(journey?'B/L baru akan ditambahkan ke pengiriman ini bersama file aslinya.':createJourneys?'B/L baru. Pengiriman tujuan ditentukan pada tahap pengelompokan.':'Nomor B/L baru. Setelah disimpan, sistem membuat satu pengiriman dengan file ini.')}</p> : <p className="text-amber-500">{t(resolution.kind === 'READ_ONLY' ? 'Pengiriman ini hanya baca. Pulihkan arsip atau periksa status pengiriman sebelum menambahkan dokumen.' : 'Nomor B/L merujuk ke beberapa pengiriman. Perbaiki nomor tujuan terlebih dahulu.')}</p>}
          {resolution.bill?.deleted&&<Link className="text-brand-500 underline text-sm" to="/bl-register/trash">{t('Pengiriman berada di Sampah. Buka Sampah untuk memulihkan.')}</Link>}
        </div>
        <div className="grid sm:grid-cols-2 gap-3">{Object.entries(labels).map(([key, label]) => <label className="block text-sm" key={key}>{t(label)}<input aria-label={t(label)} className="input-field" readOnly={attach} type={key.endsWith('Date') ? 'date' : 'text'} value={key.endsWith('Date') ? value.fields[key]?.slice(0, 10) || '' : value.fields[key] || ''} maxLength={200} onChange={event => field(key, event.target.value)} /></label>)}</div>
        <label className="block text-sm">{t('Jenis B/L')}<select aria-label={t('Jenis B/L')} className="input-field" value={value.category} onChange={event => change({ category: event.target.value })}><option value="FINAL">B/L final</option><option value="DRAFT">B/L draft</option></select></label>
        <h3 className="font-semibold">{t('Kontainer hasil pembacaan')}</h3>
        {!attach && <Button variant="secondary" disabled={(value.fields.containers || []).length >= 100} onClick={() => field('containers', [...(value.fields.containers || []), { number: '', seal: '', size: '', containerType: '', goodsDescription: '' }])}>{t('Tambah kontainer')}</Button>}
        {(value.fields.containers || []).map((container, index) => <div key={index} className="grid sm:grid-cols-2 gap-2 rounded-lg border border-zinc-700 p-3">{[['number', 'Kontainer'], ['seal', 'Segel'], ['size', 'Ukuran'], ['containerType', 'Tipe kontainer'], ['goodsDescription', 'Uraian muatan']].map(([key, label]) => <label className="block text-xs" key={key}>{t(label)}<input className="input-field" readOnly={attach} aria-label={`${t(label)} ${index + 1}`} value={container[key] || ''} onChange={event => field('containers', value.fields.containers.map((item, n) => index === n ? { ...item, [key]: event.target.value } : item))} /></label>)}{!attach && <Button variant="secondary" onClick={() => field('containers', value.fields.containers.filter((_, n) => n !== index))}>{t('Hapus kontainer')}</Button>}<p className="text-xs text-zinc-500 sm:col-span-2">{t(container.sourceWeightUnit==='KG'?'Berat kotor (kg)':'Berat sumber (satuan belum dikonfirmasi)')}: {container.sourceWeight || '—'}</p></div>)}
        <CargoMappingReview fields={value.fields} disabled={attach} onChange={accepted=>field('cargoMappingAccepted',accepted)}/>
      </> : <>
        <label className="block text-sm">{t('Nomor B/L tujuan (pisahkan dengan koma)')}<textarea className="input-field" aria-label={t('Nomor B/L tujuan (pisahkan dengan koma)')} value={value.references} onChange={event => change({ references: event.target.value })} /></label>
        {(value.fields.containers || []).length > 0 && <p className="text-sm text-zinc-500">{t('Kontainer pada lampiran tidak ditambahkan sebagai kontainer baru.')}</p>}
        {blocked && <p role="alert" className="text-sm text-amber-500">{t('Periksa nomor tujuan yang ambigu atau pengiriman yang hanya baca.')}</p>}
        <div className="grid sm:grid-cols-2 gap-3"><label className="block text-sm">{t('Nomor dokumen')}<input aria-label={t('Nomor dokumen')} className="input-field" value={value.documentNumber || ''} maxLength={100} onChange={event => change({ documentNumber: event.target.value })} /></label><label className="block text-sm">{t('Tanggal dokumen')}<input aria-label={t('Tanggal dokumen')} type="date" className="input-field" value={value.documentDate?.slice(0, 10) || ''} onChange={event => change({ documentDate: event.target.value })} /></label></div>
      </>}
      <details><summary className="cursor-pointer text-sm">{t('Catatan pembacaan sumber')}</summary>{value.warnings?.map(warning => <p className="text-xs text-zinc-500 mt-2" key={warning}>{warning}</p>)}</details>
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!valid} checked={confirmed} onChange={event => {if(!current()||guard.pending)return;guard.revision++;guard.confirmed=event.target.checked;setConfirmed(event.target.checked);}} />{t(attach ? 'Saya telah memeriksa file asli dan menyetujui penambahan file ke pengiriman yang ditampilkan.' : blOnly?'Saya telah memeriksa isian dan nomor B/L terhadap file asli.':'Saya telah memeriksa jenis dokumen, isian, dan nomor B/L tujuan terhadap file asli.')}</label>
      </section>
    </div>
    {pending&&<DetailModal title="Perubahan belum disimpan" onClose={dismissPending} actions={<><Button variant="secondary" onClick={dismissPending}>{t('Tetap di sini')}</Button><Button variant="secondary" onClick={()=>leave(false)}>{t('Buang perubahan')}</Button><Button onClick={()=>leave(true)}>{t('Simpan draf lokal')}</Button></>}><p className="text-sm">{t('Simpan koreksi sebagai draf di tab ini sebelum berpindah? Dokumen belum disimpan ke pengiriman.')}</p></DetailModal>}
  </>;
  return <DetailModal title="Periksa dokumen unggahan" onClose={()=>navigate(null)} actions={actions}>{content}</DetailModal>;
}