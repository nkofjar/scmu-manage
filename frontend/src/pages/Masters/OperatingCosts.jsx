import {useState} from 'react';
import api from '../../api/client';
import {useAuth} from '../../context/AuthContext';
import {Button,PageHeader} from '../../components/common';
import {DataTable,DetailModal,Notice,TableToolbar,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {formatMoney} from '../../utils/format.mjs';
import OperatingCostEntryForm from './OperatingCostEntryForm';

export function OperatingCostRateForm(props){return <OperatingCostEntryForm {...props} kind="rate"/>;}

export default function OperatingCosts(){
 const {t,locale}=useBL(),{user}=useAuth(),writable=['ADMIN','SUPER_ADMIN'].includes(user?.role),resource=useResource('/jpt-tariffs'),types=useResource('/operating-cost-types?limit=200&active=all',true);
 const [editing,setEditing]=useState(null),[removing,setRemoving]=useState(null),[busy,setBusy]=useState(false),[search,setSearch]=useState(''),[error,setError]=useState('');
 const locked=resource.loading||types.loading||!!resource.error||!!types.error||busy;
 const reload=()=>{resource.reload();types.reload();};
 const saved=()=>{setEditing(null);reload();};
 const rates=(resource.data?.data||[]).filter(rate=>rate.category==='OPERATING_COST');
 const typeRows=types.data?.data||[];
 const rows=[...rates.map(rate=>({id:'rate-'+rate.id,kind:'rate',entry:rate,name:rate.description||rate.operatingCostType?.name||typeRows.find(type=>type.id===rate.operatingCostTypeId)?.name||t('Jenis biaya tidak tersedia')})),...typeRows.filter(type=>!rates.some(rate=>rate.operatingCostTypeId===type.id)).map(type=>({id:'type-'+type.id,kind:'type',entry:type,name:type.name}))].filter(row=>`${row.name} ${row.entry.code||''} ${row.entry.rateType||''} ${t('Biaya operasional')}`.toLowerCase().includes(search.toLowerCase()));
 const remove=async()=>{
  if(locked||!removing)return;
  setBusy(true);setError('');
  try{await api.delete(`/jpt-tariffs/cost-entry/${removing.kind}/${removing.entry.id}`,{data:{version:removing.entry.version}});setRemoving(null);reload();}
  catch(error){setError(error.response?.data?.message||error.message);}
  finally{setBusy(false);}
 };
 return <div className="space-y-4" data-operating-cost-master><PageHeader title={t('Jenis biaya operasional')} subtitle={t('Kelola jenis biaya dan tarif operasional RB, RK, RBS, dan tonase.')}/>
  <Notice message={error||resource.error||types.error}/><TableToolbar action={writable&&<Button disabled={locked} onClick={()=>setEditing({kind:'entry',entry:{}})}>{t('Tambah jenis biaya operasional')}</Button>}><input aria-label={t('Cari tarif biaya')} className="input-field max-w-md" value={search} onChange={event=>setSearch(event.target.value)}/><Button variant="secondary" disabled={resource.loading||types.loading||busy} onClick={reload}>{t('Muat ulang tarif')}</Button></TableToolbar>
  <DataTable rows={rows} resetKey={search} mobileCards actionPlacement="row" empty={resource.loading||types.loading?t('Memuat...'):t('Belum ada data')} columns={[
   {key:'name',label:t('Nama biaya'),primary:true,render:row=>row.name},
   {key:'category',label:t('Kategori'),render:()=>t('Biaya operasional')},
   {key:'rateType',label:t('Jenis muatan'),render:row=>row.entry.rateType||t('Tidak terkait muatan')},
   {key:'price',label:t('Harga satuan'),render:row=>row.kind==='rate'&&row.entry.unitPrice!=null&&row.entry.unitPrice!==''?formatMoney(row.entry.unitPrice,'IDR',locale):t('Belum ditetapkan')},
   {key:'actions',label:t('Tindakan'),items:writable?[
    {label:t('Ubah'),disabled:()=>locked,onClick:row=>setEditing(row)},
    {label:t('Hapus'),disabled:()=>locked,onClick:row=>{setError('');setRemoving(row);}},
   ]:[]},
  ]}/>

  {editing&&<DetailModal title={t(editing.kind==='entry'?'Tambah jenis biaya operasional':'Ubah')} onClose={()=>!busy&&setEditing(null)}><OperatingCostEntryForm kind={editing.kind} initial={editing.entry} onSaved={saved} onCancel={()=>setEditing(null)} onBusyChange={setBusy}/></DetailModal>}
  {removing&&<DetailModal title={t('Hapus')} onClose={()=>!busy&&setRemoving(null)}><p className="mb-4">{removing.name}</p><p className="mb-4 text-sm">{t('Biaya ini akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.')}</p><Notice message={error}/><div className="flex gap-3"><Button disabled={locked} onClick={remove}>{t('Konfirmasi')}</Button><Button variant="secondary" disabled={busy} onClick={()=>setRemoving(null)}>{t('Batal')}</Button></div></DetailModal>}
 </div>;
}

