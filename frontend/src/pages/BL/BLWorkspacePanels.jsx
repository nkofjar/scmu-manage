import { useEffect, useId, useRef, useState } from 'react';
import api from '../../api/client';

import { Button } from '../../components/common';
import { DetailModal, Notice, useResource } from '../../components/jpt/Workspace';
import { useBL } from '../../i18n/bl.mjs';
import { formatMoney } from '../../utils/format.mjs';
import OperationalCostTable,{ExpenseSummary,ExpenseGroups,hasRevenueHistory} from './OperationalCostTable';
import {expenseComponents} from '../../i18n/operatingCosts.mjs';
import InternalPackingCreator from './InternalPackingCreator';
import { isRegisterArchived } from './registerModel.mjs';

const input='input-field';
const day=value=>value?.slice(0,10)||'';
const Field=({label,children})=><label className="block space-y-1.5"><span className="text-xs text-zinc-400">{label}</span>{children}</label>;

function Reconciliation({value,onChange,bill}){
 const {t}=useBL();const deadlines=value.deadlines;const set=(key,val)=>onChange({...value,deadlines:{...deadlines,[key]:val||null}});
 return <div className="space-y-5"><div className="card p-5 space-y-4"><h2 className="font-semibold">{t('Batas waktu pelabuhan')}</h2><p className="text-sm text-zinc-400">{t('Tanggal ini memicu peringatan storage, demurrage, dan pengembalian kontainer; bukan bukti tagihan.')}</p><div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{[['etaDate','ETA / tiba'],['storageUntil','Batas storage'],['demurrageFrom','Mulai demurrage'],['emptyReturnDue','Batas kembali kosong']].map(([key,label])=><Field key={key} label={t(label)}><input className={input} type="date" value={day(deadlines[key])} onChange={e=>set(key,e.target.value)}/></Field>)}</div></div></div>;
}

export function OperationalWorkspace({bill,section,onChanged}){
 const {t}=useBL();const resource=useResource(`/bl-register/${bill.id}/workspace`);const [value,setValue]=useState(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [success,setSuccess]=useState('');
 useEffect(()=>{if(resource.data)setValue(structuredClone(resource.data.operational));},[resource.data]);
 const save=async()=>{setBusy(true);setError('');setSuccess('');try{await api.put(`/bl-register/${bill.id}/workspace`,{version:bill.version,operational:value});await onChanged();resource.reload();setSuccess('Ruang kerja B/L tersimpan.');}catch(err){setError(err.response?.data?.message||err.message);}finally{setBusy(false);}};
 if(resource.loading&&!value)return <p className="text-sm text-zinc-400">{t('Memuat ruang kerja…')}</p>;
 const type=bill.workflow?.sourceType||bill.registerData?.internalPackingList?.sourceType;const groups=(type==='MANUAL'?bill.registerData?.manualPacking:type==='RECEIVING_REPORT'?bill.registerData?.receivingReport:bill.registerData?.operational?.packing)?.groups||[];
 if(section==='packing')return <section className="space-y-4"><Notice message={resource.error}/><div className="card p-5 space-y-4"><h2 className="font-semibold">{t('Packing List SCMU')}</h2><p className="text-sm text-zinc-400">{t('Satu alur dari sumber sampai lembar pemeriksaan: pilih PL mitra, berita acara, atau input manual, periksa data, lalu cetak sesuai kebutuhan lapangan.')}</p><div className="grid sm:grid-cols-3 gap-3 text-sm"><div>{t('Kontainer pada PL')}<strong className="block text-lg">{new Set(groups.map(g=>g.containerNumber).filter(Boolean)).size||t('Belum diketahui')}</strong></div><div>{t('Packing List internal')}<strong className="block">{t(bill.documentAvailability?.internalPackingList?'Sudah tersedia':'Perlu disiapkan')}</strong></div><div>{t('Sumber terakhir')}<strong className="block">{t(bill.registerData?.internalPackingList?.sourceType==='MANUAL'?'Input manual':bill.registerData?.internalPackingList?.sourceType==='RECEIVING_REPORT'?'Berita Acara':bill.registerData?.internalPackingList?'Packing List mitra':'Belum dipilih')}</strong></div></div><InternalPackingCreator bill={bill} disabled={busy||isRegisterArchived(bill)} onCreated={async()=>{await onChanged();resource.reload();}}/></div></section>;
 const dirty=value&&resource.data?.operational&&JSON.stringify(value)!==JSON.stringify(resource.data.operational);
 return <section className="space-y-4"><Notice message={error||resource.error}/>{success&&<p className="text-sm text-emerald-400">{t(success)}</p>}
  {value&&<fieldset disabled={busy||isRegisterArchived(bill)} className="space-y-4">{section==='checks'&&<Reconciliation bill={bill} value={value} onChange={setValue}/>} <div className="flex justify-end"><Button type="button" disabled={busy||isRegisterArchived(bill)} onClick={save}>{t(busy?'Saving...':'Simpan perubahan')}</Button></div></fieldset>}</section>;
}

const blankCost=()=>({expenseComponent:'OTHER',operatingCostTypeId:'',description:'',quantity:'1',unit:'',unitPrice:'',costSource:'INTERNAL',costCategory:'LOADING_UNLOADING',vendorId:'',vatIncluded:false,vatRate:'',pph23Applicable:false,evidenceFileId:'',notes:''});
export function OperationalCosts({bill,onChanged}){
 const {t,locale,language}=useBL(),workspace=useResource(`/bl-register/${bill.id}/workspace`),companies=useResource('/companies?limit=200'),costTypes=useResource('/operating-cost-types?limit=200');
 const formId=useId(),label=(id,en)=>language==='en'?en:id;
 const selectedEvidence=evidenceId=>evidence.find(row=>row.id===evidenceId);
 const [form,setForm]=useState(blankCost),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState(''),[refreshRequired,setRefreshRequired]=useState(false);
 const [file,setFile]=useState(null),[fileInputKey,setFileInputKey]=useState(0),[readback,setReadback]=useState(null);
 const mutationBusy=useRef(false),pendingUpload=useRef(null),autoCost=useRef({description:'',unit:'',quantity:'1'});
 // A successful upload advances the bill even when the parent still holds the old prop.
 const currentBill=readback?.bill.id===bill.id&&readback.bill.version>=bill.version?readback.bill:bill;
 const version=currentBill.version;
 const archived=isRegisterArchived(bill)||bill.deleted||isRegisterArchived(currentBill)||currentBill.deleted,locked=busy||archived||refreshRequired||workspace.loading||!!workspace.error;
 const vendors=(companies.data?.data||[]).filter(row=>!row.isInternal&&['TRANSPORTER','BROKER','BOTH'].includes(row.type));
 const evidence=(currentBill===readback?.bill?readback.files:bill.files||[]).filter(file=>['INVOICE','SUPPORTING','TAX_INVOICE'].includes(file.category));
 const activeCostTypes=(costTypes.data?.data||[]).filter(row=>row.isActive);
 const set=(key,value)=>{if(['description','unit','quantity'].includes(key))autoCost.current={...autoCost.current,[key]:null};setForm(old=>({...old,[key]:value}));};
 const chooseComponent=code=>{
  if(!expenseComponents[code])return;
  const next={description:t(expenseComponents[code]),unit:'JOB',quantity:'1'},previous=autoCost.current;
  const derived=Object.fromEntries(Object.keys(next).map(key=>[key,!form[key]||form[key]===previous[key]?next[key]:form[key]]));
  autoCost.current=Object.fromEntries(Object.keys(next).map(key=>[key,!form[key]||form[key]===previous[key]?next[key]:null]));
  setForm(old=>({...old,expenseComponent:code,...derived}));
 };
 const chooseCostType=id=>{
  const row=activeCostTypes.find(item=>item.id===id),previous=autoCost.current;
  const next={description:row?.name||'',unit:row?.defaultUnit||''};
  // Track each derived field independently; explicit edits remain manual even if
  // their text happens to equal another master's value. Manual mode keeps drafts.
  setForm(old=>({...old,operatingCostTypeId:id,...Object.fromEntries(['description','unit'].map(key=>[key,row&&(!old[key]||old[key]===previous[key])?next[key]:old[key]]))}));
  if(row)autoCost.current={...autoCost.current,...Object.fromEntries(['description','unit'].map(key=>[key,!form[key]||form[key]===previous[key]?next[key]:null]))};
 };
 const refresh=async()=>{await onChanged?.();const response=await api.get(`/bl-register/${bill.id}/workspace`);workspace.update(response.data);setRefreshRequired(false);};
 const readUploaded=async()=>{
  const pending=pendingUpload.current;
  // Start both reads even if one fails; neither the POST list nor parent props prove persistence.
  const results=await Promise.allSettled([api.get(`/bl-register/${bill.id}`),api.get(`/bl-register/${bill.id}/files`)]);
  const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
  const fresh=results[0].value.data,listing=results[1].value.data;
  const candidates=listing.data?.filter(row=>!pending.beforeIds.includes(row.id)&&row.category==='INVOICE')||[];
  const uploaded=pending.id?candidates.find(row=>row.id===pending.id):candidates.length===1?candidates[0]:null;
  if(fresh.id!==bill.id||!Number.isInteger(fresh.version)||fresh.version<pending.version||listing.version!==fresh.version||!uploaded)throw Error(t('Unggahan belum dapat dikonfirmasi. Muat ulang data tanpa mengunggah ulang.'));
  setReadback({bill:fresh,files:listing.data});setForm(old=>({...old,evidenceFileId:uploaded.id}));pendingUpload.current=null;setRefreshRequired(false);
  setSuccess('Bukti tersimpan dan dipilih. Biaya belum disimpan.');
 };
 const reload=async()=>{if(mutationBusy.current)return;mutationBusy.current=true;setBusy(true);setError('');try{if(pendingUpload.current)await readUploaded();else {await refresh();workspace.reload();}}catch(e){setError(e.response?.data?.message||e.message);}finally{mutationBusy.current=false;setBusy(false);}};
 const chooseFile=event=>{if(locked||mutationBusy.current)return;const selected=event.target.files?.[0]||null;setError('');if(selected?.size>5*1024*1024){setFile(null);setFileInputKey(old=>old+1);setError(t('Ukuran file maksimal 5 MB.'));return;}setFile(selected);};
 const upload=async()=>{
  if(locked||mutationBusy.current||!file||pendingUpload.current)return;
  if(file.size>5*1024*1024){setError(t('Ukuran file maksimal 5 MB.'));return;}
  mutationBusy.current=true;setBusy(true);setError('');setSuccess('');let committed=false;
  try{
   const body=new FormData();body.append('file',file);body.append('version',String(version));body.append('category','INVOICE');
   const response=await api.post(`/bl-register/${bill.id}/files`,body);committed=true;
   const beforeIds=evidence.map(row=>row.id),added=(response.data.data||[]).filter(row=>!beforeIds.includes(row.id)&&row.category==='INVOICE');
   pendingUpload.current={beforeIds,id:added.length===1?added[0].id:null,version:Math.max(version+1,response.data.version||0)};
   setRefreshRequired(true);setFile(null);setFileInputKey(old=>old+1);await readUploaded();
  }catch(e){setError((committed?t('Bukti sudah tersimpan. Muat ulang data tanpa mengunggah ulang.')+' ':'')+(e.response?.data?.message||e.message));}finally{mutationBusy.current=false;setBusy(false);}
 };
 const valid=form.description.trim()&&form.unit.trim()&&Number(form.quantity)>0&&Number(form.unitPrice)>0&&(form.costSource!=='VENDOR'||form.vendorId);
 const save=async()=>{
  if(locked||mutationBusy.current||file||!valid)return;mutationBusy.current=true;setBusy(true);setError('');setSuccess('');let committed=false;
  try{await api.post(`/bl-register/${bill.id}/operational-costs`,{...form,vendorId:form.costSource==='VENDOR'?form.vendorId:'',version});committed=true;setRefreshRequired(true);setOpen(false);setForm(blankCost());setFile(null);setSuccess('Biaya tersimpan. Belum berarti dibayar.');await refresh();}
  catch(e){setError((committed?t('Perubahan sudah tersimpan. Muat ulang data tanpa mengirim ulang.')+' ':'')+(e.response?.data?.message||e.message));}finally{mutationBusy.current=false;setBusy(false);}
 };
 const field=(key,label,type='text')=><Field label={t(label)}><input aria-label={t(label)} className={input} type={type} required value={form[key]} min={type==='number'?'0.0001':undefined} step={type==='number'?'any':undefined} onChange={e=>set(key,e.target.value)}/></Field>;
 return <section className="space-y-4" data-operational-costs>
  <div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-lg font-semibold">{t('Rekap Biaya Operasional')}</h2><p className="text-sm text-zinc-400">{t('Biaya dicatat langsung pada B/L. Tercatat tidak berarti dibayar.')}</p></div><Button disabled={locked} onClick={()=>{setForm(blankCost());autoCost.current={description:'',unit:'',quantity:'1'};setFile(null);setFileInputKey(old=>old+1);setOpen(true);setError('');}}>{t('Tambah biaya')}</Button></div>
  <Notice message={error||workspace.error}/>{success&&<p role="status" className="text-sm text-emerald-400">{t(success)}</p>}
  <Button variant="secondary" disabled={busy} onClick={reload}>{t('Muat ulang data')}</Button>
  <section className="space-y-3" data-operational-expenses>
   <ExpenseSummary data={workspace.data} rows={workspace.data?.costs||[]}/>
   <ExpenseGroups rows={workspace.data?.costs||[]} byType={workspace.data?.byType}/>
   {Number(workspace.data?.unpricedCount)>0&&<p className="text-sm text-amber-400">{t('Belum dihitung')}: {workspace.data.unpricedCount} · {t('Biaya tanpa tarif tidak termasuk total.')}</p>}
   <OperationalCostTable rows={workspace.data?.costs||[]}/>
  </section>
  {hasRevenueHistory(workspace.data?.revenues||workspace.data?.workRevenues,workspace.data?.unpricedRevenueCount||workspace.data?.revenueCount)&&<details className="space-y-3" data-operational-revenue><summary className="cursor-pointer text-sm text-zinc-400">{t('Riwayat pendapatan (terpisah dari biaya)')}</summary><p>{t('Total pendapatan tercatat')}: <strong>{workspace.data?.totalRevenue==null&&workspace.data?.revenueTotal==null?'—':formatMoney(workspace.data.totalRevenue??workspace.data.revenueTotal,'IDR',locale)}</strong></p><p className="text-sm text-zinc-400">{t('Pendapatan tercatat belum berarti diterima.')}</p>{Number(workspace.data?.unpricedRevenueCount)>0&&<p className="text-sm text-amber-400">{t('Pendapatan tanpa tarif tidak termasuk total.')}</p>}<OperationalCostTable purpose="REVENUE" rows={workspace.data?.revenues||workspace.data?.workRevenues||[]}/></details>}
  {open&&!archived&&<DetailModal title={t('Tambah biaya')} width="max-w-4xl" actionsEnd onClose={()=>!busy&&!pendingUpload.current&&setOpen(false)} actions={<Button type="submit" form={formId} disabled={locked||!!file||!valid}>{t(busy?'Saving...':'Simpan biaya')}</Button>}>
   <form id={formId} onSubmit={e=>{e.preventDefault();save();}} className="space-y-4"><Notice message={error||companies.error||costTypes.error}/>{refreshRequired&&<Button type="button" variant="secondary" disabled={busy} onClick={reload}>{t('Muat ulang data')}</Button>}
    <input type="hidden" name="evidenceFileId" value={form.evidenceFileId}/>
    <fieldset disabled={locked} className="min-w-0 space-y-5">
     <section className="space-y-3"><h3 className="text-sm font-semibold">{label('Detail biaya','Cost details')}</h3><div className="grid sm:grid-cols-2 gap-3">
      <Field label={t('Komponen biaya')}><select aria-label={t('Komponen biaya')} className={input} value={form.expenseComponent} onChange={e=>chooseComponent(e.target.value)}>{Object.entries(expenseComponents).map(([code,name])=><option key={code} value={code}>{t(name)}</option>)}</select></Field>
      <Field label={t('Jenis biaya operasional')}><select aria-label={t('Jenis biaya operasional')} className={input} value={form.operatingCostTypeId} disabled={busy||costTypes.loading} onChange={e=>chooseCostType(e.target.value)}><option value="">{t('Tanpa master / manual')}</option>{activeCostTypes.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
      {field('description','Uraian biaya')}
      <Field label={t('Sumber biaya')}><select aria-label={t('Sumber biaya')} className={input} value={form.costSource} onChange={e=>{set('costSource',e.target.value);set('vendorId','');}}><option value="INTERNAL">{t('Internal SCMU')}</option><option value="VENDOR">{t('Vendor/JPT')}</option></select></Field>
      <Field label={t('Kategori')}><select aria-label={t('Kategori')} className={input} value={form.costCategory} onChange={e=>set('costCategory',e.target.value)}>{['LOADING_UNLOADING','FREIGHT','FUEL','TOLL','PARKING','DRIVER_ALLOWANCE','OTHER'].map(value=><option key={value} value={value}>{t(value)}</option>)}</select></Field>
      {form.costSource==='VENDOR'&&<Field label={t('Vendor/JPT')}><select aria-label={t('Vendor/JPT')} required className={input} value={form.vendorId} onChange={e=>set('vendorId',e.target.value)}><option value="">—</option>{vendors.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>}
     </div></section>
     <section className="space-y-3 border-t border-zinc-700/50 pt-4"><h3 className="text-sm font-semibold">{label('Perhitungan','Calculation')}</h3><div className="grid sm:grid-cols-3 gap-3">{field('quantity','Jumlah','number')}{field('unit','Satuan')}{field('unitPrice','Harga satuan','number')}</div>

     </section>
     <section className="min-w-0 space-y-3 border-t border-zinc-700/50 pt-4"><h3 className="text-sm font-semibold">{label('Lampiran','Attachments')}</h3>
      <div className="min-w-0 space-y-2"><Field label={t('File bukti / invoice (opsional)')}><input key={fileInputKey} aria-label={t('File bukti / invoice (opsional)')} type="file" className="input-field w-full min-w-0 max-w-full" onChange={chooseFile}/></Field><p className="text-xs text-zinc-400">{t('Opsional, maksimal 5 MB. Unggah lalu simpan biaya secara terpisah.')}</p><Button type="button" variant="secondary" disabled={locked||!file} onClick={upload}>{t('Unggah bukti / invoice')}</Button></div>
      {form.evidenceFileId&&<p role="status" data-cost-evidence-status className="text-sm text-emerald-400 break-all">{label('Bukti terunggah','Evidence uploaded')}: {selectedEvidence(form.evidenceFileId)?.originalName||form.evidenceFileId}</p>}
      <Field label={t('Catatan')}><textarea aria-label={t('Catatan')} className={input} value={form.notes} onChange={e=>set('notes',e.target.value)}/></Field>
     </section>
    </fieldset>
   </form>
  </DetailModal>}
 </section>;
}
