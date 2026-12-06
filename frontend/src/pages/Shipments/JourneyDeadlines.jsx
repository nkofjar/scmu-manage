import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/client';
import { Button } from '../../components/common';
import { useBL } from '../../i18n/bl.mjs';

const fields=[['etaDate','ETA / tiba','ETA / arrival'],['storageUntil','Batas storage','Storage deadline'],['demurrageFrom','Mulai demurrage','Demurrage starts'],['emptyReturnDue','Batas kembali kosong','Empty return deadline']];
const day=value=>value?.slice(0,10)||'';
const validDay=value=>value===null||(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value.slice(0,10));
const validEnvelope=value=>value&&Number.isInteger(value.version)&&value.version>=0&&value.deadlines&&fields.every(([key])=>Object.hasOwn(value.deadlines,key)&&validDay(value.deadlines[key]))&&Array.isArray(value.legacyDeadlines);
const sameDates=(a,b)=>fields.every(([key])=>day(a[key])===day(b[key]));
const message=error=>error?.response?.data?.message||error?.message||'Unknown error';

export function JourneyDeadlines({journeyId,readOnly=false,onChanged}){
 const {language}=useBL(),label=(id,en)=>language==='en'?en:id;
 const [data,setData]=useState(null),[draft,setDraft]=useState({});
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[success,setSuccess]=useState(false),[needsReload,setNeedsReload]=useState(false);
 const operation=useRef(false),writeLocked=useRef(true),scope=useRef(null),pending=useRef(null),currentProps=useRef(null);
 currentProps.current={journeyId,readOnly,onChanged};
 const active=token=>scope.current===token&&token?.active&&currentProps.current.journeyId===token.journeyId;
 const invalid=()=>Error(label('Jadwal belum dapat diverifikasi. Muat ulang data.','The schedule could not be verified. Reload data.'));
 const apply=fresh=>{setData(fresh);setDraft(fresh.deadlines);};
 const reload=async()=>{
  const token=scope.current;if(!active(token)||operation.current)return;
  operation.current=true;writeLocked.current=true;setBusy(true);setError('');setSuccess(false);
  try{
   const {data:fresh}=await api.get(`/journeys/${token.journeyId}/deadlines`);if(!active(token))return;
   if(!validEnvelope(fresh)||fresh.version<(pending.current?.minimumVersion??0))throw invalid();
   apply(fresh);
   if(pending.current){await currentProps.current.onChanged?.();if(!active(token))return;}
   pending.current=null;writeLocked.current=false;setNeedsReload(false);
  }catch(err){if(active(token)){setError(message(err));setNeedsReload(true);}}
  finally{if(active(token)){operation.current=false;setBusy(false);}}
 };
 useEffect(()=>{
  const token={journeyId,active:true};scope.current=token;operation.current=false;writeLocked.current=true;pending.current=null;
  setData(null);setDraft({});setError('');setSuccess(false);setNeedsReload(false);reload();
  return()=>{token.active=false;};
 },[journeyId]);
 const save=async event=>{
  event.preventDefault();const token=scope.current;
  if(!active(token)||currentProps.current.readOnly||operation.current||writeLocked.current||!data)return;
  const submitted=Object.fromEntries(fields.map(([key])=>[key,day(draft[key])||null]));
  operation.current=true;writeLocked.current=true;setBusy(true);setError('');setSuccess(false);
  // Once dispatched, any failure requires GET-only recovery, never blind re-PUT.
  pending.current={minimumVersion:data.version};
  try{
   const {data:written}=await api.put(`/journeys/${journeyId}/deadlines`,{version:data.version,deadlines:submitted});
   if(!active(token))return;
   pending.current.minimumVersion=data.version+1;setNeedsReload(true);
   if(!validEnvelope(written)||written.version<=data.version||!sameDates(written.deadlines,submitted))throw invalid();
   pending.current.minimumVersion=written.version;
   const {data:fresh}=await api.get(`/journeys/${journeyId}/deadlines`);if(!active(token))return;
   if(!validEnvelope(fresh)||fresh.version<written.version||!sameDates(fresh.deadlines,written.deadlines))throw invalid();
   apply(fresh);await currentProps.current.onChanged?.();if(!active(token))return;
   pending.current=null;writeLocked.current=false;setNeedsReload(false);setSuccess(true);
  }catch(err){if(active(token)){setError(message(err));setNeedsReload(true);}}
  finally{if(active(token)){operation.current=false;setBusy(false);}}
 };
 const locked=busy||needsReload;
 const values=deadlines=><dl className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{fields.map(([key,id,en])=><div key={key}><dt className="text-xs text-zinc-400">{label(id,en)}</dt><dd>{day(deadlines?.[key])||'—'}</dd></div>)}</dl>;
 return <section className="card p-5 space-y-4" data-journey-deadlines>
  <h2 className="font-semibold">{label('Batas waktu pelabuhan','Port deadlines')}</h2>
  {!readOnly&&<p className="text-sm text-zinc-500">{label('Jadwal ini berlaku untuk semua B/L dalam pengiriman kapal ini.','This schedule applies to every B/L in this vessel shipment.')}</p>}
  {busy&&!data&&<p className="text-sm text-zinc-400">{label('Memuat jadwal…','Loading schedule…')}</p>}
  {error&&<p role="alert">{error}</p>}{success&&<p role="status">{label('Jadwal tersimpan.','Schedule saved.')}</p>}
  {needsReload&&<div className="space-y-2"><p className="text-sm text-amber-400">{label('Muat ulang data untuk memeriksa jadwal sebelum menyimpan lagi. Perubahan tidak dikirim ulang.','Reload data to check the schedule before saving again. Changes will not be resubmitted.')}</p><Button type="button" disabled={busy} onClick={reload} variant="secondary">{label('Muat ulang data','Reload data')}</Button></div>}
  {data&&(readOnly?<><Link to={`/shipments/${journeyId}`}>{label('Mengikuti jadwal pengiriman kapal','Follows the vessel shipment schedule')}</Link>{values(data.deadlines)}</>:<form onSubmit={save} className="space-y-4"><div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{fields.map(([key,id,en])=><label key={key} className="block space-y-1.5"><span className="text-xs text-zinc-400">{label(id,en)}</span><input name={key} type="date" aria-label={label(id,en)} disabled={locked} className="input-field" value={day(draft[key])} onChange={event=>{if(!operation.current)setDraft(old=>({...old,[key]:event.target.value||null}));}}/></label>)}</div><div className="flex justify-end"><Button type="submit" disabled={locked}>{label('Simpan jadwal kapal','Save vessel schedule')}</Button></div></form>)}
  {!!data?.legacyDeadlines?.length&&<section className="space-y-3 border-t border-zinc-700 pt-4"><h3 className="font-semibold">{label('Jadwal historis per B/L','Legacy B/L deadlines')}</h3><p className="text-sm text-amber-400">{label('Verifikasi jadwal historis B/L sebelum menetapkan jadwal pengiriman kapal. Nilai lama tidak disalin otomatis.','Verify legacy B/L deadlines before setting the vessel shipment schedule. Old values are not copied automatically.')}</p>{data.legacyDeadlines.map(row=><div key={row.billId} className="space-y-2"><h4>{row.billNumber||row.billId}</h4>{values(row.deadlines)}</div>)}</section>}
 </section>;
}
export default JourneyDeadlines;
