import {useState} from 'react';
import api from '../../api/client';
import {Fields,ModalForm} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';

// Inline master editors belong to the retained B/L identity workflow.
export function VesselEditor({initial={},onClose,onSaved}) {
 const [form,setForm]=useState({...initial,aliases:(initial.aliases||[]).map(a=>a.name||a).join('\n')});const {t}=useBL();
 return <ModalForm title={initial.id?'Ubah kapal':'Tambah kapal'} onClose={onClose} onSubmit={async()=>{
  const body={...form,aliases:form.aliases.split(/\n/).map(s=>s.trim()).filter(Boolean)};
  const response=initial.id?await api.put('/vessels/'+initial.id,body):await api.post('/vessels',body);await onSaved(response.data);
 }}><Fields fields={[{key:'name',label:'Nama kapal',required:true,maxLength:200},{key:'carrierName',label:'Pelayaran',maxLength:200},{key:'imoNumber',label:'Nomor IMO',maxLength:30},{key:'aliases',label:'Alias kapal (satu per baris)',type:'textarea'}]} values={form} onChange={(key,value)=>setForm(p=>({...p,[key]:value}))}/><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.isActive!==false} onChange={e=>setForm(p=>({...p,isActive:e.target.checked}))}/>{t('Aktif')}</label><p className="text-xs text-zinc-400">{t('Alias membantu mencocokkan nama pada B/L. Perubahan master tidak menulis ulang dokumen historis.')}</p></ModalForm>;
}
export function VoyageEditor({vesselId,initial={},onClose,onSaved}) {
 const [form,setForm]=useState({...initial,departureDate:initial.departureDate?.slice(0,10)||'',arrivalDate:initial.arrivalDate?.slice(0,10)||''});const {t}=useBL();
 return <ModalForm title={initial.id?'Ubah voyage':'Tambah voyage'} onClose={onClose} onSubmit={async()=>{const endpoint='/vessels/'+vesselId+'/voyages';const response=initial.id?await api.put(endpoint+'/'+initial.id,form):await api.post(endpoint,form);await onSaved(response.data);}}><Fields fields={[{key:'number',label:'Nomor voyage',required:true,maxLength:100},{key:'period',label:'Periode (YYYY atau YYYY-MM)',required:true,maxLength:7},{key:'portOfLoading',label:'Pelabuhan asal'},{key:'portOfDischarge',label:'Pelabuhan tujuan'},{key:'departureDate',label:'Tanggal berangkat',type:'date'},{key:'arrivalDate',label:'Tanggal tiba',type:'date'}]} values={form} onChange={(key,value)=>setForm(p=>({...p,[key]:value}))}/><label className="flex gap-2 text-sm"><input type="checkbox" checked={form.isActive!==false} onChange={e=>setForm(p=>({...p,isActive:e.target.checked}))}/>{t('Aktif')}</label><p className="text-xs text-zinc-400">{t('Periode wajib diisi. Nomor dan periode yang sudah dipakai pada B/L tidak dapat diubah.')}</p></ModalForm>;
}
