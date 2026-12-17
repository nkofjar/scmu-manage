import {useEffect,useRef,useState} from 'react';
import {Link,useParams,useSearchParams} from 'react-router-dom';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DataTable,DetailModal,Notice,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {useDetailNavigation} from '../../components/Layout/PageNavigation';
import JourneyDocuments from './JourneyDocuments';
import JourneyCosts from './JourneyCosts';
import DriverOperations from './DriverOperations';
import {documentOwner} from './documentOwnership.mjs';
import DeleteBillFiles from './DeleteBillFiles';
import BillDeliveryOrder,{DeliveryOrderCell} from './BillDeliveryOrder';
import ShipmentFileAccess,{OriginalBillFiles} from './ShipmentFileAccess';
import ShipmentPackingDialog from './ShipmentPackingDialog';
import JourneySharedCostRecap from './JourneySharedCostRecap';
import SavedShipmentEditor from './SavedShipmentEditor';
import JourneyActivity from './JourneyActivity';
import {isRegisterArchived,isRegisterDeleted} from '../BL/registerModel.mjs';
import {searchJourneyBills,containerMatchParts} from './journeyBillSearch.mjs';

export {partnerPackingFiles} from './JourneyPackingSources';

export function JourneyBillActions({journey,onOpen,onRecap,onSharedRecap,recapReason}){
 const {t}=useBL(),readonly=isRegisterArchived(journey);
 return <div className="flex flex-wrap gap-2" data-journey-bill-actions>
  <Button className="journey-action-add" disabled={readonly} onClick={onOpen}>{t('Buka Packing List')}</Button>
  <Button className="journey-action-packing" variant="secondary" disabled={!!recapReason||readonly} title={recapReason?t(recapReason):undefined} onClick={onRecap}>{t('Download Packing List')}</Button>
  <Button className="journey-action-recap" variant="secondary" onClick={onSharedRecap}>{t('Rekapan biaya')}</Button>
 </div>;
}
export function JourneyBillTable({bills,onDelete,onDeliveryOrder,onViewFiles,onReview,readonly=false}){
 const {t}=useBL(),[query,setQuery]=useState('');
 const found=searchJourneyBills(bills,query);
 return <>
  <label className="block text-sm space-y-1"><span>{t('Cari nomor kontainer')}</span><input className="input-field" aria-label={t('Cari nomor kontainer')} value={query} placeholder="ABCU123 / 1234567" onChange={event=>setQuery(event.target.value)}/></label>
  <p className="text-sm text-zinc-400">{found.length} {t('B/L cocok')} / {bills.filter(b=>!isRegisterDeleted(b)).length} {t('B/L')}</p>
  <DataTable resetKey={query} mobileCards actionPlacement="row" rows={found} columns={[
   {key:'billNumber',label:'Nomor B/L',primary:true,render:b=><Link className="font-semibold text-brand-500" to={'/bl-register/'+b.id}>{b.billNumber||t('Draf / B/L menyusul')}</Link>},
   {key:'carrierName',label:'Pelayaran'},
   {key:'portOfLoading',label:'Pelabuhan asal'},
   {key:'containers',label:'Kontainer',render:b=><div className="space-y-1 font-mono text-xs">{(b.containers||[]).map((c,i)=><div key={i}>{containerMatchParts(c.number,query).map((p,n)=>p.match?<mark key={n} className="bg-amber-200 text-zinc-950 rounded px-0.5">{p.text}</mark>:<span key={n}>{p.text}</span>)}</div>)}</div>},
   {key:'deliveryOrder',label:'DO / Delivery Order',render:b=><DeliveryOrderCell bill={b} readonly={readonly} onManage={onDeliveryOrder}/>},
   {key:'actions',label:'Tindakan',items:[
    {key:'review-bl',label:t('Ubah B/L'),variant:'primary',disabled:b=>readonly||isRegisterArchived(b)||!onReview,onClick:b=>{if(!readonly&&!isRegisterArchived(b))onReview?.(b);}},
    {key:'view-bl-files',label:t('Lihat file B/L'),disabled:()=>!onViewFiles,onClick:onViewFiles},
    {key:'delete-bl-file',label:t('Hapus file B/L'),disabled:b=>readonly||isRegisterArchived(b)||!onDelete||!(b.files||[]).some(f=>documentOwner(f.category)==='BL'),onClick:b=>{if(!readonly&&!isRegisterArchived(b))onDelete?.(b);}},
   ]},
  ]} empty={query?'Tidak ada B/L dengan kontainer ini.':'Belum ada B/L pada pengiriman ini.'}/>
 </>;
}

export default function JourneyDetail(){
 const {id}=useParams();
 return <JourneyDetailScope key={id} id={id}/>;
}

function JourneyDetailScope({id}){
 const mounted=useRef(false),currentJourney=useRef(null),returnToRecap=useRef(false);
 const [editor,setEditor]=useState(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const {t}=useBL(),[params,setParams]=useSearchParams(),resource=useResource('/journeys/'+id);
 const [recap,setRecap]=useState(false),[billRecap,setBillRecap]=useState(false),[deleteBill,setDeleteBill]=useState(null),[deliveryBill,setDeliveryBill]=useState(null),[fileBill,setFileBill]=useState(null);
 const tabs=[['bills','Ringkasan kapal'],['documents','Dokumen kapal'],['costs','Rekap biaya'],['history','Riwayat']];
 const tab=params.get('shippingFiles')==='1'?'documents':tabs.some(([key])=>key===params.get('tab'))?params.get('tab'):'bills';
 useEffect(()=>{
  if(params.get('shippingFiles')==='1'||params.get('tab')==='summary')setParams(previous=>{
   const next=new URLSearchParams(previous);
   if(next.get('shippingFiles')==='1'){next.delete('shippingFiles');next.set('tab','documents');}
   else next.set('tab','bills');
   return next;
  },{replace:true});
 },[params,setParams]);
 const j=resource.loadedUrl==='/journeys/'+id&&resource.data?.id===id?resource.data:null;
 useDetailNavigation(j?.label||'Pengiriman',null);
 currentJourney.current=j;
 const reload=async()=>{
  if(!mounted.current)return;
  const data=(await api.get('/journeys/'+id)).data;
  if(!mounted.current)return;
  if(data?.id!==id)throw Error(t('B/L tidak tersedia pada pengiriman ini.'));
  resource.update(data);return data;
 };
 if(!j)return <div><Notice message={resource.error}/><p>{t('Memuat pengiriman…')}</p></div>;
 const readonly=isRegisterArchived(j),activeBills=j.bills.filter(b=>!isRegisterArchived(b));
 const openEditor=(billId,fromRecap=false)=>{
  const current=currentJourney.current;
  if(!mounted.current||!current||isRegisterArchived(current)||billId&&!current.bills.some(bill=>bill.id===billId&&!isRegisterArchived(bill)))return;
  returnToRecap.current=fromRecap;setRecap(false);setEditor({billId});
 };
 const openPackingEditor=billId=>openEditor(billId,true);
 const closeEditor=()=>{
  if(!mounted.current)return;
  setEditor(null);
  setParams(previous=>{const next=new URLSearchParams(previous);next.delete('packingBill');return next;});
  if(returnToRecap.current&&currentJourney.current&&!isRegisterArchived(currentJourney.current))setRecap(true);
  returnToRecap.current=false;
 };
 const packingBill=params.get('packingBill'),packingAvailable=!!packingBill&&!readonly&&activeBills.some(b=>b.id===packingBill);
 const shownEditor=editor||(packingAvailable?{billId:packingBill}:null);
 const recapReason=readonly?'Pengiriman hanya baca.':!activeBills.length?'Belum ada B/L pada pengiriman ini.':'';
 const selectTab=key=>setParams(previous=>{const next=new URLSearchParams(previous);next.set('tab',key);return next;});

 return <div className="bl-detail-page" data-journey-detail>
  <header className="bl-page-header"><Link className="bl-back" to={j.deleted?'/bl-register/trash':'/bl-register'}>← {t('Kembali')}</Link><div className="bl-header-title"><p className="text-xs font-semibold tracking-wide">{t('PENGIRIMAN KAPAL')}</p><h1>{[j.vesselName,j.voyageNumber].filter(Boolean).join(' / ')||j.label}</h1><p>{j.period||t('Periode belum diisi')} · {j.destination||t('Tujuan belum diisi')} · {j.number}</p></div><div className="bl-header-actions"><span className="table-pill">{t(j.deleted?'Di Sampah':j.archived?'Diarsipkan':'Aktif')}</span></div></header>
  <div className="bl-workspace-body space-y-5"><Notice message={resource.error}/>{j.deleted&&<p className="card p-3 text-sm">{t('Pengiriman berada di Sampah dan hanya dapat dibaca.')} <Link className="text-brand-500 underline" to="/bl-register/trash">{t('Buka Sampah')}</Link></p>}
   <div className="grid grid-cols-3 gap-3">{[['billCount','Jumlah B/L'],['containerCount','Kontainer tercatat'],['documentCount','Total file pengiriman & B/L']].map(([key,label])=><div className="card p-3" key={key}><p className="text-xs text-zinc-500">{t(label)}</p><strong className="text-xl">{j[key]}</strong></div>)}</div>
   <nav className="bl-primary-tabs" role="tablist">{tabs.map(([key,label])=><button role="tab" aria-selected={tab===key} key={key} onClick={()=>selectTab(key)}>{t(label)}</button>)}</nav>
   {tab==='bills'&&<section className="space-y-4">
    <div className="flex flex-wrap justify-between gap-3"><h2 className="font-semibold">{t('B/L dalam pengiriman')}</h2><JourneyBillActions journey={j} onOpen={()=>openEditor()} onRecap={()=>{if(mounted.current&&currentJourney.current&&!isRegisterArchived(currentJourney.current))setRecap(true);}} onSharedRecap={()=>{if(mounted.current)setBillRecap(true);}} recapReason={recapReason}/></div>
    {recapReason&&<p className="text-sm text-amber-600">{t(recapReason)}</p>}
    {params.has('packingBill')&&!packingAvailable&&<Notice message={t('B/L tidak tersedia pada pengiriman ini.')}/>}
    <JourneyBillTable bills={j.bills} readonly={readonly} onDelete={setDeleteBill} onDeliveryOrder={setDeliveryBill} onViewFiles={setFileBill} onReview={bill=>openEditor(bill.id)}/>
   </section>}
   {tab==='documents'&&<ShipmentFileAccess key={j.id} journey={j} onChanged={reload}/>}
   {tab==='costs'&&<JourneyCosts journey={j} onChanged={reload}/>}
   {tab==='history'&&<JourneyActivity key={id} journeyId={id}/>}
  </div>
  {fileBill&&<OriginalBillFiles key={fileBill.id} bill={fileBill} onClose={()=>setFileBill(null)}/>}
  {deleteBill&&<DeleteBillFiles key={deleteBill.id} bill={deleteBill} onClose={()=>setDeleteBill(null)} onSaved={reload}/>}
  {deliveryBill&&<BillDeliveryOrder key={deliveryBill.id} bill={j.bills.find(b=>b.id===deliveryBill.id)||deliveryBill} readonly={readonly} onClose={()=>setDeliveryBill(null)} onSaved={reload}/>}
  {params.get('legacyFiles')==='1'&&<DetailModal title="Lampiran tersimpan" onClose={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.delete('legacyFiles');return next;})}><JourneyDocuments journey={j} owner={params.get('owner')==='packing'?'PACKING':'SUPPORTING'} onChanged={reload}/></DetailModal>}
  {params.get('operations')==='1'&&<DetailModal title={t('Operasional gabungan pengiriman')} onClose={()=>setParams({tab:'costs'})}><p className="text-sm text-amber-600 mb-4">{t('Catat serah terima yang sudah selesai untuk membuat bonrate. Lampiran bukti dapat dipilih atau diunggah bila diperlukan, tetapi tidak wajib.')}</p><DriverOperations journey={j} onChanged={reload}/></DetailModal>}
  {billRecap&&<JourneySharedCostRecap key={id} journeyId={id} onClose={()=>setBillRecap(false)}/>}
  {recap&&<ShipmentPackingDialog journeyId={id} onClose={()=>setRecap(false)} onEditBill={openPackingEditor}/>}
  {shownEditor&&!readonly&&(!shownEditor.billId||activeBills.some(bill=>bill.id===shownEditor.billId))&&<SavedShipmentEditor key={shownEditor.billId||'journey'} journeyId={id} billId={shownEditor.billId} onSaved={reload} onClose={closeEditor}/>}
 </div>;
}
