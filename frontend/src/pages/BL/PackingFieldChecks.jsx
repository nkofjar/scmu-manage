import {useEffect,useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {Notice,DetailModal} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {PackingInput} from './PackingSourceEditor';
import {isRegisterArchived} from './registerModel.mjs';
export default function PackingFieldChecks({bill,sourceType,onClose,onSaved,readOnly=false}){
 const {t}=useBL();const [context,setContext]=useState(null);const [form,setForm]=useState(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [success,setSuccess]=useState('');
 const [committed,setCommitted]=useState(false);const committedRef=useRef(false);
 const load=async()=>{
  if(!mounted.current||active.current)return;
  const current=latest.current;active.current=true;setBusy(true);setError('');
  try{
   const data=(await api.get(`/bl-register/${current.bill.id}/packing-field-check`,{params:{sourceType:current.sourceType}})).data;
   if(!mounted.current)return;
   if(committedRef.current&&!data.inspection)throw Error(t('Muat rincian sumber terbaru untuk mencatat hasil pengecekan kontainer.'));
   setContext(data);setForm(data.inspection?structuredClone(data.inspection):{inspector:'',inspectedAt:'',evidenceFileIds:[],rows:data.rows.map(r=>({...r,actualPackages:null,damagedPackages:null,checked:false,notes:''}))});
   // A committed write is recoverable only after both authoritative reads succeed.
   if(committedRef.current&&data.inspection&&!latest.current.readonly){
    await latest.current.onSaved?.();
    if(mounted.current&&!latest.current.readonly){committedRef.current=false;setCommitted(false);}
   }
  }
  catch(e){if(mounted.current)setError(e.response?.data?.message||e.message);}
  finally{active.current=false;if(mounted.current)setBusy(false);}
 };
 const save=async status=>{
  if(denied()||!latest.current.form||!latest.current.context)return;
  const current=latest.current;active.current=true;setBusy(true);setError('');
  try{
   const data=(await api.put(`/bl-register/${current.bill.id}/packing-field-check`,{...current.form,version:current.context.version,fingerprint:current.context.fingerprint,sourceType:current.sourceType,status})).data;
   committedRef.current=true;if(!mounted.current)return;setCommitted(true);
   setContext(p=>({...p,version:data.version}));setForm(data.inspection);setSuccess('Hasil pemeriksaan tersimpan. Data dokumen asal tetap dipertahankan.');
   if(!latest.current.readonly){await latest.current.onSaved?.();if(mounted.current&&!latest.current.readonly){committedRef.current=false;setCommitted(false);}}
  }
  catch(e){if(mounted.current)setError(e.response?.data?.message||e.message);}
  finally{active.current=false;if(mounted.current)setBusy(false);}
 };
 const readonly=Boolean(readOnly||isRegisterArchived(bill)||['CLOSED','CANCELLED'].includes(bill.jobStatus));
 const mounted=useRef(true),active=useRef(false),latest=useRef(null);
 latest.current={readonly,bill,sourceType,context,form,onSaved,onClose};
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const denied=()=>!mounted.current||latest.current.readonly||active.current||committedRef.current;
 const blocked=busy||readonly||committed;
 const change=patch=>{if(!denied())setForm(p=>({...p,...patch}));};
 const row=(key,patch)=>{if(!denied())setForm(p=>({...p,rows:p.rows.map(r=>r.key===key?{...r,...patch}:r)}));};
 return <DetailModal title="Hasil pemeriksaan lapangan" onClose={()=>!busy&&onClose()} actions={form?<><Button disabled={blocked} onClick={()=>save('CONFIRMED')}>{t('Konfirmasi hasil pemeriksaan')}</Button><Button disabled={blocked} variant="secondary" onClick={()=>save('DRAFT')}>{t('Simpan draf')}</Button>{committed&&<Button disabled={busy} variant="secondary" onClick={load}>{t('Muat lembar pemeriksaan')}</Button>}</>:<Button disabled={busy} onClick={load}>{t('Muat lembar pemeriksaan')}</Button>}><div className="space-y-4" data-packing-field-check><Notice message={error}/>{success&&<p className="text-emerald-400 text-sm">{t(success)}</p>}{!form&&<p className="text-sm">{t('Muat rincian sumber terbaru untuk mencatat hasil pengecekan kontainer.')}</p>}{context?.previousInspection&&<p className="border border-amber-500/30 p-3 text-sm">{t('Sumber berubah sejak pemeriksaan sebelumnya. Hasil lama tersimpan dalam riwayat; periksa ulang rincian terbaru.')}</p>}{form&&<fieldset disabled={blocked} className="space-y-4"><div className="grid sm:grid-cols-2 gap-3"><PackingInput label="Petugas pemeriksa" value={form.inspector} onChange={v=>change({inspector:v})}/><PackingInput label="Waktu pemeriksaan" type="datetime-local" value={form.inspectedAt?.slice(0,16)} onChange={v=>change({inspectedAt:v||null})}/></div>
 {form.rows.map(r=><section className="border border-zinc-700 p-4 rounded-lg space-y-3" key={r.key}><h3 className="font-semibold text-sm">{r.containerNumber} / {r.seal||'—'} · {r.recipient}</h3><p className="text-sm">{r.description}</p>{r.instructions&&<p className="border border-amber-500/30 p-2 text-sm">{t('Instruksi lapangan')}: {r.instructions}</p>}<p className="text-sm text-zinc-400">{t('Jumlah dokumen')}: {r.expectedPackages??'—'} {r.unit}{r.sourceActual!=null?` · ${t('Aktual menurut BA')}: ${r.sourceActual}`:''}</p><div className="grid sm:grid-cols-3 gap-3"><PackingInput label="Jumlah aktual" type="number" min="0" step="1" value={r.actualPackages} onChange={v=>row(r.key,{actualPackages:v})}/><PackingInput label="Jumlah rusak" type="number" min="0" step="1" value={r.damagedPackages} onChange={v=>row(r.key,{damagedPackages:v})}/><PackingInput label="Catatan pemeriksaan" value={r.notes} onChange={v=>row(r.key,{notes:v})} maxLength={2000}/></div><label className="flex gap-2 text-sm"><input type="checkbox" checked={r.checked} onChange={e=>row(r.key,{checked:e.target.checked})}/>{t('Baris ini sudah diperiksa')}</label></section>)}
 <details><summary className="text-sm cursor-pointer">{t('Bukti pemeriksaan')}</summary><div className="grid sm:grid-cols-2 gap-2 mt-3">{bill.files.filter(f=>['SUPPORTING','POD','RECEIVING_REPORT'].includes(f.category)).map(f=><label className="flex gap-2 text-sm" key={f.id}><input type="checkbox" checked={form.evidenceFileIds.includes(f.id)} onChange={e=>{if(!denied())setForm(p=>({...p,evidenceFileIds:e.target.checked?[...p.evidenceFileIds,f.id]:p.evidenceFileIds.filter(id=>id!==f.id)}));}}/>{f.originalName}</label>)}</div></details><p className="text-xs text-zinc-400">{t('Jumlah rusak termasuk di dalam jumlah aktual. Isian kosong berarti belum diperiksa; nol harus diisi secara eksplisit.')}</p></fieldset>}</div></DetailModal>;
}
