import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import api from '../../api/client';
import {useAuth} from '../../context/AuthContext';
import {Button,PageHeader} from '../../components/common';
import {DataTable,DetailModal,Notice,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {formatMoney} from '../../utils/format.mjs';
import ShippingRouteForm from '../Masters/ShippingRouteForm';
import {beginDeletion,completeTariffList,deletionState,finishDeletion,subscribeDeletion} from './shippingRouteDeletion.mjs';

const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jayapura',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const state=row=>!row.enabled||row.confirmationRequired?'Draf / nonaktif':row.effectiveTo?.slice(0,10)<today()?'Kedaluwarsa':row.effectiveFrom?.slice(0,10)>today()?'Terjadwal':'Aktif';
const serviceRoute=row=>row.category==='OTHER'&&['RB','RK','RBS','TONASE'].includes(row.cargoType)&&['RIT','SAK','TON'].includes(row.unit);
export default function JPTTariffs(){
 const {t,locale,language}=useBL(),{user}=useAuth(),writable=['ADMIN','SUPER_ADMIN'].includes(user?.role);
 const deleteLabel=language==='en'?'Delete':t('Hapus');
 const unitLabel=language==='en'?'Tariff unit':'Satuan tarif';
 const serviceLabel=t('Pendapatan layanan perusahaan');
 const legacyLabel=t('Tarif historis — kategori asal dipertahankan');
 const resource=useResource('/jpt-tariffs'),routeMaster=useResource('/routes?limit=200&active=all');
 const [editing,setEditing]=useState(null),[preview,setPreview]=useState(null),[removing,setRemoving]=useState(null),[error,setError]=useState(''),[search,setSearch]=useState(''),[busy,setBusy]=useState(false);
 const scope=typeof user?.id==='string'&&user.id?user.id:null;
 const guard=useSyncExternalStore(listener=>subscribeDeletion(scope,listener),()=>deletionState(scope),()=>deletionState(null));
 const uncertain=guard.pending,deleted=guard.deleted,deleting=useRef(false),active=useRef(true),currentScope=useRef(scope);
 currentScope.current=scope;
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const current=()=>active.current&&currentScope.current===scope;
 const uncertaintyMessage=t('Status penghapusan belum dapat dipastikan. Muat ulang hanya memeriksa status. Perubahan tetap dikunci selama rute masih ada; jangan ulangi penghapusan. Jika rute tetap ada, hubungi administrator.');
 const routeName=row=>row.route?.name||routeMaster.data?.data?.find(route=>route.id===row.routeId)?.name;
 const destination=row=>row.routeDestination||routeName(row)||row.description||'—';
 const rows=(resource.data?.data||[]).filter(row=>!deleted.has(row.id)&&row.id!==uncertain?.id&&!['DRIVER_BON','OPERATING_COST'].includes(row.category)&&`${destination(row)} ${row.cargoType||''} ${row.notes||''}`.toLowerCase().includes(search.toLowerCase()));
 const locked=resource.loading||!!resource.error||busy||!!uncertain;
 const refresh=async()=>{
  if(busy||deleting.current)return;
  const pending=deletionState(scope).pending;
  if(!pending){resource.reload();return;}
  deleting.current=true;setBusy(true);setError('');
  try{
   // Resolve a lost DELETE response through a complete read, never by retrying it.
   const response=await api.get('/jpt-tariffs');
   if(!completeTariffList(response.data))throw Error(t('Respons daftar tarif tidak valid. Muat ulang untuk memeriksa status penghapusan.'));
   if(!current()||deletionState(scope).pending!==pending)return;
   // Presence (even an unchanged version) cannot establish that DELETE failed:
   // the server transaction may still commit after this GET finishes.
   if(!pending.blocked&&!response.data.data.some(row=>row.id===pending.id))finishDeletion(scope,pending,true);
   resource.update(response.data);
  }catch(error){if(current())setError(error.response?.data?.message||error.message);}
  finally{deleting.current=false;if(current())setBusy(false);}
 };
 const remove=async()=>{
  if(locked||deleting.current||!removing||deletionState(scope).pending)return;
  const target=removing,pending=beginDeletion(scope,target);
  if(!pending)return;
  deleting.current=true;setBusy(true);setError('');
  try{
   const response=await api.delete(`/jpt-tariffs/${target.id}`,{data:{version:target.version}});
   if(response.data?.id!==target.id||response.data?.deleted!==true)throw Error(t('Respons penghapusan tidak valid. Muat ulang untuk memeriksa status penghapusan.'));
   const finished=finishDeletion(scope,pending,true);
   if(current()&&finished){setRemoving(null);resource.reload();}
  }catch(error){
   if(deletionState(scope).pending?.token!==pending.token)return;
   // Only explicit application rejection statuses establish pre-commit failure.
   const rejected=[400,401,403,404,409,422].includes(error.response?.status);
   if(rejected)finishDeletion(scope,pending);
   if(current()){setError(error.response?.data?.message||error.message);if(!rejected)setRemoving(null);}
  }
  finally{deleting.current=false;if(current())setBusy(false);}
 };
 const details=preview&&[
  ['Destination',destination(preview)],['Harga',formatMoney(preview.unitPrice,'IDR',locale)],['Jenis muatan',preview.cargoType||'—'],[unitLabel,preview.unit||'—'],['Catatan',preview.notes||'—'],
 ];
 return <div className="space-y-5" data-shipping-routes>
  <PageHeader title={t('Rute pengiriman')} subtitle={t('Tarif pendapatan layanan perusahaan berdasarkan wilayah, jenis muatan, dan satuan tarif; bukan upah sopir atau biaya operasional.')}/>
  {!writable&&<p className="text-sm text-zinc-500">{t('Hanya baca. Administrator dapat mengubah tarif.')}</p>}
  <Notice message={error||resource.error}/>
  {uncertain&&<Notice message={uncertaintyMessage}/>}
  <div data-shipping-route-toolbar className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
   <div className="flex flex-wrap items-center gap-3 min-w-0 sm:flex-1"><input aria-label={t('Cari rute pengiriman')} placeholder={t('Cari rute pengiriman')} className="input-field w-full sm:max-w-sm" value={search} onChange={event=>setSearch(event.target.value)}/><Button variant="secondary" disabled={resource.loading||busy} onClick={refresh}>{t('Refresh')}</Button></div>
   {writable&&<Button className="sm:ml-auto shrink-0 self-end" disabled={locked} onClick={()=>setEditing({})}>{t('Tambah rute pengiriman')}</Button>}
  </div>
  <DataTable mobileCards actionPlacement="row" rows={rows} resetKey={search} empty={t('No tariffs available')} columns={[
   {key:'routeDestination',label:t('Destination'),primary:true,render:row=><>{destination(row)}{!serviceRoute(row)&&<small className="block text-amber-500">{legacyLabel}</small>}{state(row)!=='Aktif'&&<small className="block text-zinc-500">{t(state(row))}</small>}</>},
   {key:'unitPrice',label:t('Harga'),render:row=>formatMoney(row.unitPrice,'IDR',locale)},
   {key:'cargoType',label:t('Jenis muatan'),render:row=>row.cargoType||'—'},
   {key:'unit',label:unitLabel,render:row=>row.unit||'—'},
   {key:'notes',label:t('Catatan'),render:row=><span className="whitespace-pre-wrap break-words">{row.notes||'—'}</span>},
   {key:'actions',label:t('Tindakan'),items:[{key:'view',label:t('Lihat'),onClick:setPreview},...(writable?[
    {key:'edit',label:t('Ubah'),disabled:()=>locked,onClick:setEditing},
    {key:'delete',label:deleteLabel,disabled:()=>locked,onClick:row=>{setError('');setRemoving(row);}},
   ]:[])]},
  ]}/>
  {editing&&<DetailModal title={t(editing.id?'Ubah rute pengiriman':'Tambah rute pengiriman')} onClose={()=>!busy&&setEditing(null)} width="max-w-2xl"><ShippingRouteForm initial={editing} onBusyChange={setBusy} onCancel={()=>setEditing(null)} onSaved={()=>{setEditing(null);resource.reload();}}/></DetailModal>}
  {removing&&<DetailModal title={t('Hapus')} onClose={()=>!busy&&setRemoving(null)}><p className="mb-4">{destination(removing)}</p><p className="mb-4 text-sm">{t('Tarif rute pengiriman ini akan dihapus permanen. Tindakan ini tidak dapat dibatalkan. Transaksi tersimpan dan riwayat keuangan tetap dipertahankan.')}</p><Notice message={error}/><div className="flex gap-3"><Button disabled={locked} onClick={remove}>{t('Konfirmasi')}</Button><Button variant="secondary" disabled={busy} onClick={()=>setRemoving(null)}>{t('Batal')}</Button></div></DetailModal>}
  {preview&&<DetailModal title={serviceRoute(preview)?serviceLabel:legacyLabel} onClose={()=>setPreview(null)}><p className="mb-4 text-sm font-medium">{serviceRoute(preview)?serviceLabel:legacyLabel}</p><dl className="grid sm:grid-cols-2 gap-4">{details.map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs text-zinc-500">{t(label)}</dt><dd className="mt-1 break-words whitespace-pre-wrap">{value??'—'}</dd></div>)}</dl></DetailModal>}
 </div>;
}
