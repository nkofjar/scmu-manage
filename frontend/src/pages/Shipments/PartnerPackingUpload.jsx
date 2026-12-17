import {useEffect,useReducer,useRef,useState} from 'react';
import {editorLocked,hasLinkedPacking} from '../BL/packingListEditorModel.mjs';
import {useBL} from '../../i18n/bl.mjs';
import VoyagePacking from '../BL/VoyagePacking';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import {DetailModal} from '../../components/jpt/Workspace';
const english={
 'Upload PL mitra':'Upload partner PL','Siap dibuat PL':'Ready to create PL',
 'Belum diunggah':'Not uploaded','Ada bagian belum terbaca':'Some parts unreadable',
 'Baca ulang PL':'Reread PL','Lihat Packing List':'View Packing List',
 'Muat ulang data':'Reload data','Pratinjau PL mitra':'Partner PL preview',
 'Ukuran file maksimal 5 MB.':'Maximum file size is 5 MB.',
 'PL yang diunggah menjadi sumber rincian Packing List. PDF dan gambar tetap disimpan sebagai asli.':'Uploaded PL supplies Packing List details. PDFs and images are retained as originals.',
 'Hasil belum terverifikasi. Muat ulang data sebelum melanjutkan.':'The result is not verified yet. Reload data before continuing.',
 'Hasil penghapusan belum dapat dipastikan. Muat ulang data sebelum melanjutkan.':'Deletion outcome is unconfirmed. Reload data before continuing.',
 'Sumber PL atau versi data berubah. Muat ulang data.':'PL source or data version changed. Reload data.',
 'Sumber PL mitra tidak tersedia.':'The partner PL source is unavailable.',
 'Sumber PL terhubung. Buka file asli; pembacaan ulang hanya tersedia untuk lampiran B/L.':'Linked partner PL source. Open the original; only B/L attachments can be reread.',
 'Simpan atau selesaikan perubahan di editor sebelum mengubah lampiran.':'Save or finish editing before changing attachments.',
 'Tidak dapat memproses PL mitra.':'Unable to process the partner PL.',
 'Hapus':'Delete','Hapus PL mitra':'Delete partner PL','Batal':'Cancel',
 'Alasan penghapusan':'Deletion reason','Konfirmasi hapus lampiran':'Confirm attachment deletion',
 'Hanya lampiran PL yang dipilih dilepas. B/L dan lampiran lainnya tetap tersimpan.':'Only the selected PL attachment is removed. The B/L and other attachments are retained.',
};
const locked=bill=>bill&&editorLocked(bill);
const hasPartnerSource=bill=>Boolean(bill&&(bill.documentAvailability?.externalPackingList===true||hasLinkedPacking(bill)||['packingEditor','partnerPackingDocument','partnerPackingAuto'].some(key=>Object.hasOwn(bill.registerData||{},key))));

// Scope objects invalidate retained handlers synchronously during render.
function ownsFile(bill,fileId){
 if(typeof fileId!=='string'||!fileId)return null;
 const file=Array.isArray(bill?.files)&&bill.files.find(f=>f?.id===fileId&&f.category==='PACKING_LIST');
 return file&&(!file.billId||file.billId===bill.id)&&(!file.seaBillId||file.seaBillId===bill.id)&&(!file.scope?.billIds||Array.isArray(file.scope.billIds)&&file.scope.billIds.includes(bill.id))?file:null;
}
import api from '../../api/client';

export default function PartnerPackingUpload({bill,readonly=false,onChanged,visible=true,mutationPaused=false,canMutate,onActivity}){
 const {language,t}=useBL();
 const label=key=>language==='en'?(english[key]??t(key)):t(key);
 const input=useRef(null),mounted=useRef(true),slot=useRef(null),[,render]=useReducer(n=>n+1,0);
 const key=JSON.stringify([bill?.id,bill?.journeyId??null]);
 if(slot.current?.key!==key)slot.current={key,generation:0,busy:false,stale:false,result:null,confirmed:null,error:''};
 const scope=slot.current;
 const blocked=readonly||!bill?.id||locked(bill)||locked(scope.confirmed&&scope.confirmed.version>=bill.version?scope.confirmed:bill);
 if(scope.blocked!==blocked){scope.generation++;scope.blocked=blocked;}
 scope.bill=bill;scope.onChanged=onChanged;scope.visible=visible;scope.mutationPaused=mutationPaused;scope.canMutate=canMutate;scope.onActivity=onActivity;
 // StrictMode replays effects without rendering new handlers. Only real scope or
 // lifecycle renders advance generation; unmounted handlers use mounted below.
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const active=()=>mounted.current&&slot.current===scope;
 const generation=scope.generation;
 const valid=()=>active()&&scope.generation===generation;
 const paint=()=>{if(active()){scope.onActivity?.(scope.busy||Boolean(scope.packing),scope.stale);render();}};
 const current=()=>scope.confirmed&&scope.confirmed.version>=scope.bill.version?scope.confirmed:scope.bill;
 const mutable=()=>valid()&&scope.visible&&!scope.blocked&&!scope.mutationPaused&&(scope.canMutate?.()??true)&&!locked(current())&&!scope.busy&&!scope.stale;
 const message=e=>e?.response?.data?.message||e?.message||label('Tidak dapat memproses PL mitra.');
 const data=current(),linked=Boolean(data&&hasLinkedPacking(data));
 const [linkedResult,setLinkedResult]=useState(null);
 const linkedKey=JSON.stringify([key,data?.version]),path=`/bl-register/${encodeURIComponent(bill?.id)}`;
 async function readLinked(version){
  const {data:result}=await api.get(`${path}/files`);
  if(result?.version!==version||!Array.isArray(result.data))throw Error(label('Sumber PL atau versi data berubah. Muat ulang data.'));
  return result.data.filter(file=>file.source==='LINKED_PACKING'&&ownsFile({id:bill.id,files:[file]},file.id));
 }
 useEffect(()=>{
  if(!visible||!linked)return;
  let live=true;
  readLinked(data.version).then(files=>{if(live&&active())setLinkedResult({key:linkedKey,files});},error=>{if(live&&active())setLinkedResult({key:linkedKey,error:message(error)});});
  return()=>{live=false;};
 },[visible,linked,linkedKey]);
 const refresh=async()=>{
  let fresh=(await api.get(path)).data;if(!valid())return;
  const uncertain=scope.uncertainDelete,removedId=uncertain?.file.id||scope.removedFileId;
  if(fresh?.id!==bill.id||(fresh?.journeyId??null)!==(bill.journeyId??null)||fresh.jobId!==bill.jobId||!Number.isInteger(fresh.version)||fresh.version<Math.max(scope.result?.version??0,current()?.version??0))throw Error(label('Sumber PL atau versi data berubah. Muat ulang data.'));
  if(removedId&&hasLinkedPacking(fresh)){
   const additional=await readLinked(fresh.version);if(!valid())return;
   fresh={...fresh,files:[...(fresh.files||[]),...additional.filter(file=>!fresh.files?.some(row=>row.id===file.id))]};
  }
  const present=uncertain&&ownsFile(fresh,removedId);
  const metadataValid=!uncertain||['partnerPackingDocument','partnerPackingAuto'].every(key=>!Object.hasOwn(fresh?.registerData||{},key)||typeof fresh.registerData[key]?.sourceFileId==='string'&&fresh.registerData[key].sourceFileId.length>0);
  const sourceValid=metadataValid&&(removedId
   ?Array.isArray(fresh?.files)&&(present||!fresh.files.some(file=>file.id===removedId)&&fresh.registerData?.partnerPackingDocument?.sourceFileId!==removedId&&fresh.registerData?.partnerPackingAuto?.sourceFileId!==removedId)
   :ownsFile(fresh,scope.result?.fileId)&&fresh.registerData?.partnerPackingDocument?.sourceFileId===scope.result?.fileId);
  if(!sourceValid||uncertain&&!present&&fresh.version<=uncertain.version)throw Error(label('Sumber PL atau versi data berubah. Muat ulang data.'));
  scope.confirmed=fresh;
  if(uncertain&&!present){
   scope.removedFileId=removedId;scope.uncertainDelete=null;scope.deleting=null;
   scope.result={version:fresh.version};scope.preview=null;scope.packing=false;
  }
  paint();await scope.onChanged?.(fresh);if(!valid())return;
  if(uncertain&&present){
   scope.removedFileId=null;scope.uncertainDelete=null;
   // Replace consent identity so a pre-recovery submit cannot retry the write.
   scope.deleting=scope.deleting===uncertain?{...uncertain,file:fresh.files.find(file=>file.id===removedId),version:fresh.version}:null;
  }
  scope.stale=false;scope.error='';
 };
 const recover=async()=>{if(!valid()||scope.busy||!scope.stale)return;scope.busy=true;scope.error='';paint();try{await refresh();}catch(e){if(valid())scope.error=message(e);}finally{if(active()){scope.busy=false;paint();}}};
 const mutate=async(request,original)=>{
  if(!mutable())return;
  scope.busy=true;scope.error='';paint();
  try{
   const result=(await request(current().version)).data;
   if(!active())return;scope.removedFileId=null;scope.result=result;scope.original=original;scope.stale=true;paint();
   if(!result?.fileId||!Number.isInteger(result.version)||!['READY','PARTIAL','UNREADABLE'].includes(result.document?.status))throw Error(label('Sumber PL atau versi data berubah. Muat ulang data.'));
   if(valid())await refresh();
  }catch(e){if(valid())scope.error=message(e);}finally{if(active()){scope.busy=false;paint();}}
 };
 const upload=async event=>{
  const file=event.target.files?.[0];event.target.value='';if(!mutable()||!file)return;
  if(file.size>5*1024*1024){scope.error=label('Ukuran file maksimal 5 MB.');paint();return;}
  await mutate(version=>{const payload=new FormData();payload.append('file',file);payload.append('version',String(version));return api.post(`/bl-register/${bill.id}/packing-import/automatic`,payload);},{originalName:file.name,mimeType:file.type});
 };
 const deleting=scope.deleting;
 const inspectable=()=>{
  const value=current();
  return {...value,files:[...(value?.files||[]),...(linkedResult?.key===JSON.stringify([key,value?.version])?linkedResult.files||[]:[])]};
 };
 const closeDelete=()=>{if(valid()&&!scope.busy&&scope.deleting===deleting){scope.deleting=null;paint();}};
 const remove=async event=>{
  event.preventDefault();
  const owned=deleting&&ownsFile(inspectable(),deleting.file.id);
  if(!owned||owned.readOnly||owned.source==='LINKED_PACKING'||scope.deleting!==deleting||!mutable()||!deleting.reason.trim()||deleting.version!==current().version)return;
  scope.busy=true;scope.error='';paint();let acknowledged=false;
  try{
   const result=(await api.delete(`/bl-register/${bill.id}/files/${deleting.file.id}`,{data:{version:current().version,reason:deleting.reason.trim()}})).data;
   if(!active())return;
   acknowledged=true;scope.uncertainDelete=null;scope.removedFileId=deleting.file.id;scope.result={...result,version:Number.isInteger(result?.version)?result.version:deleting.version+1};scope.original=null;scope.stale=true;scope.deleting=null;scope.preview=null;scope.packing=false;paint();
   if(!Number.isInteger(result?.version)||result.version<=deleting.version||!Array.isArray(result?.data)||result.data.some(file=>file.id===deleting.file.id))throw Error(label('Sumber PL atau versi data berubah. Muat ulang data.'));
   if(valid())await refresh();
  }catch(e){
   if(active()){
    const status=e?.response?.status;
    const versionConflict=status===409&&e?.response?.data?.message==='Sea document changed; reload before saving';
    if(!acknowledged&&(versionConflict||!(Number.isInteger(status)&&status>=400&&status<500&&status!==408))){
     scope.uncertainDelete={...deleting};scope.stale=true;scope.result=null;scope.original=null;scope.preview=null;scope.packing=false;
     // Invalidate retained consent and keep confirmation locked until recovery.
     scope.deleting=scope.uncertainDelete;
    }
    if(valid())scope.error=message(e);
   }
  }finally{if(active()){scope.busy=false;paint();}}
 };
 const readable=inspectable(),files=[...new Map(readable.files.filter(file=>ownsFile(readable,file.id)&&!(scope.stale&&file.id===scope.removedFileId)).map(file=>[file.id,file])).values()];
 const stored=data?.registerData?.partnerPackingDocument;
 const document=scope.stale&&scope.removedFileId===stored?.sourceFileId?null:scope.stale&&scope.result?.document?scope.result.document:stored;
 const missingSource=!!stored&&!ownsFile(data,stored.sourceFileId)&&!scope.stale;
 const status=missingSource?'UNREADABLE':document?.status;
 const statusLabel=status==='READY'?'Siap dibuat PL':['PARTIAL','UNREADABLE'].includes(status)?'Ada bagian belum terbaca':linked?'Sumber PL terhubung. Buka file asli; pembacaan ulang hanya tersedia untuk lampiran B/L.':files.length?'Baca ulang PL':'Belum diunggah';
 const preview=scope.preview,packing=scope.packing;
 const paused=scope.busy||scope.stale||mutationPaused||!visible;
 const open=file=>{if(valid()&&scope.visible&&file.id!==scope.removedFileId&&ownsFile(inspectable(),file.id)){scope.preview={file};paint();}};
 const canRead=preview&&ownsFile(readable,preview.file.id);
 const canViewPacking=(value,file)=>Boolean(file&&(file.source==='LINKED_PACKING'
   ?hasLinkedPacking(value)
   :value?.registerData?.partnerPackingDocument?.sourceFileId===file.id));
 const reread=async()=>{
  const owned=preview&&ownsFile(current(),preview.file.id);
  if(!owned||scope.preview!==preview||!mutable()||owned.source==='LINKED_PACKING'||preview.file.source==='LINKED_PACKING')return;
  await mutate(version=>api.post(`/bl-register/${bill.id}/packing-import/${preview.file.id}/automatic`,{version}),preview.file);
 };
 return <div data-partner-packing-upload data-bill-id={bill?.id} className="min-w-0 space-y-2">
  {!blocked&&<button type="button" className="btn-secondary mt-2 text-sm" disabled={paused} onClick={()=>{if(mutable())input.current?.click();}}>{label('Upload PL mitra')}</button>}
  <input ref={input} type="file" hidden accept=".xlsx,.pdf,image/*" onChange={upload}/>
  {!blocked&&!files.length&&!hasPartnerSource(data)&&<button type="button" className="btn-secondary text-sm" disabled={paused} onClick={()=>{if(mutable()&&!(current()?.files||[]).some(file=>ownsFile(current(),file.id))&&!hasPartnerSource(current())){scope.packing={};paint();}}}>{label('Lihat Packing List')}</button>}
  <p className="text-xs" role="status">{label(scope.uncertainDelete?'Hasil penghapusan belum dapat dipastikan. Muat ulang data sebelum melanjutkan.':statusLabel)}</p>
  {files.map(file=><div key={file.id} className="flex min-w-0 items-start gap-2"><button type="button" className="min-w-0 max-w-full break-all text-left text-sm text-brand-500 underline" onClick={()=>open(file)}>{file.originalName||file.id}</button>{!blocked&&!file.readOnly&&file.source!=='LINKED_PACKING'&&<button type="button" className="btn-danger shrink-0 text-sm" disabled={paused} onClick={()=>{const owned=ownsFile(inspectable(),file.id);if(mutable()&&owned&&!owned.readOnly&&owned.source!=='LINKED_PACKING'){scope.deleting={file,reason:'',version:current().version};scope.error='';paint();}}}>{label('Hapus')}</button>}</div>)}
  {visible&&linked&&linkedResult?.key===linkedKey&&linkedResult.error&&<p role="alert">{linkedResult.error}</p>}
  {!blocked&&mutationPaused&&<p className="text-xs">{label('Simpan atau selesaikan perubahan di editor sebelum mengubah lampiran.')}</p>}
  {scope.stale&&scope.original&&!files.some(file=>file.id===scope.result?.fileId)&&<p className="break-all text-sm">{scope.original.originalName}</p>}
  {missingSource&&<p role="alert">{label('Sumber PL mitra tidak tersedia.')}</p>}
  {Array.isArray(document?.issues)&&document.issues.filter(issue=>typeof issue==='string').map((issue,index)=><p key={index} className="text-xs text-amber-600">{label(issue)}</p>)}
  {scope.stale&&!scope.uncertainDelete&&<p className="text-xs">{label('Hasil belum terverifikasi. Muat ulang data sebelum melanjutkan.')}</p>}
  {scope.error&&<p role="alert" className="text-xs text-red-500">{scope.error}</p>}
  {scope.stale&&!scope.busy&&<button type="button" className="btn-secondary text-sm" onClick={recover}>{label('Muat ulang data')}</button>}
  {deleting&&!blocked&&<DetailModal title={label('Hapus PL mitra')} onClose={closeDelete} width="max-w-lg"><form data-partner-packing-delete onSubmit={remove} className="space-y-4">
   <p className="font-semibold break-all">{data.billNumber||data.id}</p><p className="break-all">{deleting.file.originalName||deleting.file.id}</p>
   <p className="text-sm">{label('Hanya lampiran PL yang dipilih dilepas. B/L dan lampiran lainnya tetap tersimpan.')}</p>
   <label className="block text-sm">{label('Alasan penghapusan')}<textarea aria-label={label('Alasan penghapusan')} className="input-field" required maxLength={2000} value={deleting.reason} disabled={scope.busy||scope.stale} onChange={event=>{if(valid()&&scope.deleting===deleting&&!scope.busy){deleting.reason=event.target.value;paint();}}}/></label>
   <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" disabled={scope.busy} onClick={closeDelete}>{label('Batal')}</button><button type="submit" className="btn-danger" disabled={paused||!deleting.reason.trim()||deleting.version!==data.version}>{label('Konfirmasi hapus lampiran')}</button></div>
  </form></DetailModal>}
  {canRead&&<DetailModal title={label('Pratinjau PL mitra')} onClose={()=>{if(valid()){scope.preview=null;paint();}}} actionsEnd actions={<>{!blocked&&preview.file.source!=='LINKED_PACKING'&&<button type="button" className="btn-secondary" disabled={paused} onClick={reread}>{label('Baca ulang PL')}</button>}{!blocked&&canViewPacking(data,canRead)&&<button type="button" className="btn-secondary" disabled={paused} onClick={()=>{const owned=ownsFile(inspectable(),preview.file.id);if(mutable()&&scope.preview===preview&&canViewPacking(current(),owned)){scope.packing={};scope.preview=null;paint();}}}>{label('Lihat Packing List')}</button>}</>}>
   <p className="mb-3 text-sm">{label('PL yang diunggah menjadi sumber rincian Packing List. PDF dan gambar tetap disimpan sebagai asli.')}</p>
   <DocumentPreview endpoint={`/bl-register/${bill.id}/files/${preview.file.id}`} name={preview.file.originalName} mimeType={preview.file.mimeType}/>
  </DetailModal>}
  {packing&&!blocked&&<VoyagePacking initialIds={[bill.id]} outputScope="BILL" expectedJourneyId={bill.journeyId} lockSelection onClose={()=>{if(valid()&&scope.packing===packing){scope.packing=null;paint();}}} onSaved={async()=>{if(valid()&&scope.packing===packing)await scope.onChanged?.();}}/>}
 </div>;
}
