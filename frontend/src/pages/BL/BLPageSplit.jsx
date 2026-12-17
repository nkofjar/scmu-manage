import {useEffect,useRef,useState} from 'react';
import api from '../../api/client';
import {useAuth} from '../../context/AuthContext';

// onSplit receives raw staged batch DTOs. The parent must atomically replace
// this source with batchRow(child) rows and require manual review before Save.
// remainingSlots is the total child capacity AFTER removing this source row.
// A submitted/aborted request is terminal for POST unless the split endpoint
// explicitly proves a validation failure before its transaction.
const attempts=new Map();
const storageKey=scope=>'scmu_bl_page_split_'+encodeURIComponent(scope);
function remembered(scope){
 if(attempts.has(scope))return attempts.get(scope);
 try{const saved=JSON.parse(sessionStorage.getItem(storageKey(scope))||'null');if(saved){attempts.set(scope,saved);return saved;}}catch{}
 return null;
}
function remember(scope,entry){attempts.set(scope,entry);try{sessionStorage.setItem(storageKey(scope),JSON.stringify(entry));}catch{}}
function forget(scope){attempts.delete(scope);try{sessionStorage.removeItem(storageKey(scope));}catch{}}
function validateRanges(ranges,pageCount,limit){
 if(!Array.isArray(ranges)||!Number.isInteger(limit)||ranges.length<2||ranges.length>Math.min(40,limit))return false;
 const used=new Set();
 return ranges.every(range=>{
  const {start,end}=range||{};
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end<start||end-start>=10||end>100||(pageCount&&end>pageCount))return false;
  for(let page=start;page<=end;page++){if(used.has(page))return false;used.add(page);}return true;
 });
}
function verified(data,id,ranges,limit){
 if(data?.sourceSessionId!==id||!Number.isInteger(data.sourcePageCount)||data.sourcePageCount<2||data.sourcePageCount>100||!validateRanges(ranges,data.sourcePageCount,limit)||!Array.isArray(data.documents)||data.documents.length!==ranges.length)throw Error('Unverified split');
 const seen=new Set();
 data.documents.forEach((document,index)=>{
  const range=ranges[index],source=document?.splitSource;
  if(typeof document?.id!=='string'||!document.id||document.id===id||seen.has(document.id)||document.mimeType!=='application/pdf'||document.pageCount!==range.end-range.start+1||source?.sessionId!==id||source.startPage!==range.start||source.endPage!==range.end||source.pageCount!==data.sourcePageCount||document.saved||document.split||document.documentType!=='UNKNOWN'||document.parser!=='MANUAL_ONLY')throw Error('Unverified split');
  seen.add(document.id);
 });return data.documents;
}
import {Button} from '../../components/common';
import {DetailModal} from '../../components/jpt/Workspace';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import {useBL} from '../../i18n/bl.mjs';

export default function BLPageSplit(props){
 const {user}=useAuth();
 const scope=JSON.stringify([user?.id||null,props.row?.id||null]);
 return <SplitTask key={scope} {...props} scope={scope}/>;
}
function SplitTask({row,onSplit,onStateChange,onRejected,canReplace,discard,disabled=false,remainingSlots=20,scope}) {
 const {t}=useBL();
 const initial=useRef(remembered(scope)||(row?.split?{ranges:null}:null));
 const [open,setOpen]=useState(false),[ranges,setRanges]=useState([{start:'',end:''},{start:'',end:''}]);
 const [confirmed,setConfirmed]=useState(false),[locked,setLocked]=useState(Boolean(initial.current)),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [discarded,setDiscarded]=useState(null);
 const live=useRef({}),epoch=useRef(0),alive=useRef(true),controller=useRef(null),inFlight=useRef(false),entry=useRef(initial.current),delivered=useRef(false),context=useRef(''),consentEpoch=useRef(-1);
 const pdf=row?.mimeType?row.mimeType==='application/pdf':/\.pdf$/i.test(row?.name||row?.originalName||'');
 const eligible=Boolean(pdf&&row?.id&&!row.saved&&!row.splitSource&&!['SAVED','REMOVED','TRASHED'].includes(row.status));
 const pageCount=Number.isInteger(row?.pageCount)&&row.pageCount>=2&&row.pageCount<=100?row.pageCount:null;
 const normalized=ranges.map(({start,end})=>({start:start===''?NaN:Number(start),end:end===''?NaN:Number(end)}));
 const valid=validateRanges(normalized,pageCount,remainingSlots)&&!(row?.pageCount!=null&&!pageCount);
 // A parent GET can reveal a completed split after this editor mounted.
 if(row?.split&&!entry.current){entry.current={ranges:null};remember(scope,entry.current);}
 const mutationLocked=locked||Boolean(row?.split);
 const contextKey=JSON.stringify([disabled,eligible,pageCount,remainingSlots,row?.split||null,discard?.id]);
 if(context.current!==contextKey){context.current=contextKey;epoch.current++;}
 const renderEpoch=epoch.current,hasConsent=confirmed&&consentEpoch.current===renderEpoch;
 const hasDiscardConsent=!discard||discarded===discard;
 live.current={open,disabled,eligible,confirmed:hasConsent,hasDiscardConsent,valid,remainingSlots,onSplit,onStateChange,onRejected,canReplace,split:row?.split,signature:JSON.stringify(ranges)};
 useEffect(()=>{onStateChange?.({locked:Boolean(entry.current||live.current.split),busy});},[mutationLocked,busy,onStateChange]);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;epoch.current++;controller.current?.abort();};},[]);
 const change=next=>{if(inFlight.current||entry.current||live.current.disabled)return;epoch.current++;setRanges(next);setConfirmed(false);setDiscarded(null);setError('');};
 const close=()=>{epoch.current++;live.current.open=false;setOpen(false);setConfirmed(false);setDiscarded(null);controller.current?.abort();};
 const invoke=async(action,signal)=>{
  let timer;try{return await Promise.race([action(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.current?.abort();reject(Error('Timeout'));},110000);signal.addEventListener('abort',()=>reject(Error('Aborted')),{once:true});})]);}finally{clearTimeout(timer);}
 };
 const deliver=async(documents,token)=>{
  if(!alive.current||epoch.current!==token||!live.current.open||live.current.disabled||!live.current.eligible||!live.current.hasDiscardConsent||live.current.canReplace?.()===false||delivered.current)return;
  if(documents.length>live.current.remainingSlots)throw Error('Insufficient capacity');
  delivered.current=true;
  try{await live.current.onSplit?.(documents);}catch(e){delivered.current=false;throw e;}
  if(alive.current&&epoch.current===token){setOpen(false);live.current.open=false;}
 };
 const confirm=async()=>{
  const current=live.current;
  if(!alive.current||epoch.current!==renderEpoch||!current.open||current.disabled||!current.eligible||inFlight.current||entry.current||!current.confirmed||!current.hasDiscardConsent||!current.valid||current.canReplace?.()===false||current.signature!==JSON.stringify(ranges))return;
  const token=epoch.current;
  entry.current={ranges:normalized};remember(scope,entry.current);inFlight.current=true;setLocked(true);setBusy(true);setError('');
  const abort=new AbortController();controller.current=abort;
  try{
   live.current.onStateChange?.({locked:true,busy:true});
   let data;
   try { ({data}=await invoke(()=>api.post('/bl-imports/batch/'+encodeURIComponent(row.id)+'/split',{ranges:normalized},{signal:abort.signal,timeout:110000}),abort.signal)); }
   catch(error){
    const rejection=error.response?.data;
    if(rejection?.splitRejected!==true||!alive.current||!live.current.open||live.current.split||abort.signal.aborted||live.current.canReplace?.()===false)throw error;
    epoch.current++;entry.current=null;forget(scope);setLocked(false);setDiscarded(null);
    live.current.onRejected?.();
    setError(typeof rejection.message==='string'&&rejection.message?rejection.message:t('Pemisahan ditolak. Periksa PDF sumber dan rentang halaman.'));
    return;
   }
   if(pageCount&&data?.sourcePageCount!==pageCount)throw Error('Source page count mismatch');
   await deliver(verified(data,row.id,normalized,live.current.remainingSlots),token);
  }catch(e){if(alive.current&&epoch.current===token)setError(t('Hasil pemisahan belum pasti. Jangan ulangi pemisahan; periksa hasil dengan tombol di bawah.'));}
  finally{inFlight.current=false;if(alive.current){setBusy(false);setConfirmed(false);}}
 };
 const recover=async()=>{
  if(!alive.current||epoch.current!==renderEpoch||!live.current.open||live.current.disabled||!live.current.eligible||!live.current.hasDiscardConsent||live.current.canReplace?.()===false||inFlight.current||!entry.current||delivered.current)return;
  inFlight.current=true;setBusy(true);setError('');const token=epoch.current,abort=new AbortController();controller.current=abort;
  try{
   const {data:source}=await invoke(()=>api.get('/bl-imports/batch/'+encodeURIComponent(row.id),{signal:abort.signal,timeout:110000}),abort.signal);
   if(!alive.current||epoch.current!==token)return;
   const manifest=source?.split;
   if(source?.id!==row.id||source.mimeType!=='application/pdf'||source.splitSource||!manifest||!Number.isInteger(manifest.pageCount)||manifest.pageCount<2||manifest.pageCount>100||!Array.isArray(manifest.children))throw Error('Unverified manifest');
   let selected;try{selected=JSON.parse(manifest.key);}catch{throw Error('Unverified manifest');}
   if(!validateRanges(selected,manifest.pageCount,live.current.remainingSlots)||manifest.children.length!==selected.length||(entry.current.ranges&&JSON.stringify(entry.current.ranges)!==JSON.stringify(selected)))throw Error('Unverified manifest');
   const ids=manifest.children.map(child=>child?.id);
   if(ids.some(id=>typeof id!=='string'||!id||id===row.id)||new Set(ids).size!==ids.length)throw Error('Unverified manifest');
   const documents=[];
   for(const id of ids){
    if(!alive.current||epoch.current!==token||abort.signal.aborted)return;
    const {data}=await invoke(()=>api.get('/bl-imports/batch/'+encodeURIComponent(id),{signal:abort.signal,timeout:110000}),abort.signal);
    if(data?.id!==id)throw Error('Wrong child');documents.push(data);
   }
   await deliver(verified({sourceSessionId:source.id,sourcePageCount:manifest.pageCount,documents},row.id,selected,live.current.remainingSlots),token);
  }catch(e){if(alive.current&&epoch.current===token)setError(t('Hasil belum dapat dimuat. Periksa hasil lagi; pemisahan tidak akan diulang.'));}
  finally{inFlight.current=false;if(alive.current)setBusy(false);}
 };
 if(!eligible)return null;
 return <>
  <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={()=>{if(!alive.current||live.current.disabled||!live.current.eligible)return;epoch.current++;setConfirmed(false);setDiscarded(null);setOpen(true);}}>{t('Pisahkan PDF per B/L')}</Button>
  {open&&<DetailModal title="Pisahkan PDF per B/L" onClose={close} actions={<>
   <Button type="button" disabled={disabled||busy||mutationLocked||!valid||!hasConsent||!hasDiscardConsent} onClick={confirm}>{t('Konfirmasi pemisahan')}</Button>
   {mutationLocked&&<Button type="button" variant="secondary" disabled={disabled||busy||delivered.current||!hasDiscardConsent} onClick={recover}>{t('Periksa hasil pemisahan')}</Button>}
  </>}>
   {error&&<p role="alert" className="mb-4 text-sm">{error}</p>}
   {busy&&<p role="status" className="mb-4 text-sm">{t('Memeriksa pemisahan PDF...')}</p>}
   <div className="grid gap-6 lg:grid-cols-2">
    <section className="min-w-0"><h3 className="mb-3 font-semibold">{t('Dokumen asli')}</h3><DocumentPreview endpoint={'/bl-imports/'+encodeURIComponent(row.id)+'/file'} localFile={row.localFile} name={row.originalName||row.name} mimeType="application/pdf"/></section>
    <section className="min-w-0 space-y-4">
     <p className="text-sm">{t('Tentukan halaman setiap B/L secara manual. Nomor dan identitas B/L tidak ditebak.')}</p>
     <p className="text-sm">{t('Gunakan 2 sampai 40 rentang, maksimal 10 halaman per B/L. PDF sumber harus berisi 2 sampai 100 halaman.')}</p>
     {pageCount&&<p className="text-sm">{t('Jumlah halaman sumber')}: {pageCount}</p>}
     <p className="text-sm">{t('Halaman yang tidak dipilih tetap tersedia pada PDF asli.')}</p>
     {mutationLocked&&<p role="status" className="text-sm">{t('Pemisahan terkunci. Gunakan pemeriksaan hasil; jangan unggah ulang untuk mencoba lagi.')}</p>}
     <div className="space-y-4">{ranges.map((range,index)=><fieldset disabled={disabled||busy||mutationLocked} className="grid grid-cols-2 gap-3" key={index}>
      <legend className="mb-2 text-sm font-medium">B/L {index+1}</legend>
      {['start','end'].map(key=><label key={key} className="block text-sm">{t(key==='start'?'Halaman awal':'Halaman akhir')}<input className="input-field tabular-nums" aria-label={t(key==='start'?'Halaman awal':'Halaman akhir')+' '+(index+1)} type="number" min="1" max={pageCount||100} step="1" value={range[key]} onChange={event=>change(ranges.map((r,n)=>n===index?{...r,[key]:event.target.value}:r))}/></label>)}
      {ranges.length>2&&<Button type="button" variant="secondary" className="col-span-2 justify-self-start" onClick={()=>change(ranges.filter((_,n)=>n!==index))}>{t('Hapus rentang')} {index+1}</Button>}
     </fieldset>)}</div>
     <Button type="button" variant="secondary" disabled={disabled||busy||mutationLocked||ranges.length>=Math.min(40,remainingSlots)} onClick={()=>change([...ranges,{start:'',end:''}])}>{t('Tambah rentang')}</Button>
     {!valid&&!locked&&<p className="text-sm" role="status">{t('Isi rentang bilangan bulat tanpa tumpang tindih dan sesuaikan dengan sisa antrean.')}</p>}
     <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" aria-label={t('Saya memilih rentang halaman ini saja; halaman lain tidak dimasukkan dan PDF asli tetap disimpan.')} checked={hasConsent} disabled={disabled||busy||mutationLocked||!valid} onChange={event=>{if(live.current.disabled||inFlight.current||entry.current)return;epoch.current++;consentEpoch.current=epoch.current;setConfirmed(event.target.checked);}}/>{t('Saya memilih rentang halaman ini saja; halaman lain tidak dimasukkan dan PDF asli tetap disimpan.')}</label>
     {discard&&<div className="space-y-2 text-sm">
      <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" aria-label={discard.message} checked={hasDiscardConsent} disabled={disabled||busy} onChange={event=>{
       if(epoch.current!==renderEpoch||live.current.disabled||inFlight.current||live.current.canReplace?.()===false)return;
       epoch.current++;if(hasConsent)consentEpoch.current=epoch.current;
       live.current.hasDiscardConsent=event.target.checked;
       setDiscarded(event.target.checked?discard:null);
      }}/>{discard.message}</label>
      {discard.fileName&&<p className="break-all">{discard.fileName}</p>}
     </div>}
     <p className="text-sm">{t('Hasil menjadi draf terpisah. Periksa dan isi setiap B/L sebelum Simpan.')}</p>
    </section>
   </div>
  </DetailModal>}
 </>;
}
