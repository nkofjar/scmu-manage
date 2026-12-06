import {useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {Notice} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';

export default function OperatingCostEntryForm({initial,kind,onSaved,onCancel,onBusyChange}){
 const {t}=useBL();
 const editing=!!initial?.id,rate=kind==='rate',unsupported=!!initial?.category&&initial.category!=='OPERATING_COST';
 const [form,setForm]=useState(()=>({name:(rate?initial?.description||initial?.operatingCostType?.name:initial?.name)||'',category:'OPERATING_COST',rateType:initial?.rateType||'',unitPrice:rate&&initial?.unitPrice!=null?String(initial.unitPrice):''}));
 const [busy,setBusy]=useState(false),[committed,setCommitted]=useState(false),[error,setError]=useState('');
 const set=(key,value)=>{if(key!=='category')setForm(old=>({...old,[key]:value}));};
 const priced=form.unitPrice.trim()!=='';
 const valid=!unsupported&&form.name.trim()&&(!priced||Number.isFinite(Number(form.unitPrice))&&Number(form.unitPrice)>0)&&(!rate||priced);
 const save=async event=>{
  event.preventDefault();if(busy||committed||!valid)return;
  setBusy(true);onBusyChange?.(true);setError('');
  const body={name:form.name.trim(),category:'OPERATING_COST',rateType:form.rateType||null,unitPrice:priced?form.unitPrice:null};
  try{
   if(editing)await api.put(`/jpt-tariffs/cost-entry/${kind}/${initial.id}`,{...body,version:initial.version});
   else await api.post('/jpt-tariffs/cost-entry',body);
   setCommitted(true);await onSaved();
  }catch(error){setError(error.response?.data?.message||error.message);}
  finally{setBusy(false);onBusyChange?.(false);}
 };
 const input=(key,label,type='text',required=false)=><label className="text-sm space-y-1">{t(label)}<input name={key} aria-label={t(label)} className="input-field" value={form[key]} type={type} required={required} maxLength={200} min={type==='number'?'0.01':undefined} step={type==='number'?'0.01':undefined} onChange={event=>set(key,event.target.value)}/></label>;
 const select=(key,label,choices,disabled=false)=><label className="text-sm space-y-1">{t(label)}<select name={key} aria-label={t(label)} className="input-field" value={form[key]} disabled={disabled} onChange={event=>set(key,event.target.value)}>{choices.map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}</select></label>;
 if(unsupported)return null;
 return <form data-operating-cost-entry-form onSubmit={save} className="space-y-4"><Notice message={error}/><fieldset disabled={busy||committed} className="grid sm:grid-cols-2 gap-4">
  {input('name','Nama biaya','text',true)}
  {select('category','Kategori',[['OPERATING_COST','Biaya operasional']],editing)}
  {select('rateType','Jenis muatan',[['','Tidak terkait muatan'],['RB','RB'],['RBS','RBS'],['RK','RK'],['TONASE','TONASE']])}
  {input('unitPrice','Harga satuan','number',rate)}
 </fieldset><div className="flex flex-wrap gap-3"><Button type="submit" disabled={!valid||busy||committed}>{t(committed?'Tersimpan':'Simpan')}</Button><Button type="button" variant="secondary" disabled={busy||committed} onClick={onCancel}>{t('Batal')}</Button></div></form>;
}

