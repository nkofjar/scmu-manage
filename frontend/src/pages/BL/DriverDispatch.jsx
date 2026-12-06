import {useEffect,useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DataTable,DetailModal,Notice,useResource} from '../../components/jpt/Workspace';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import {DriverDeliveriesSummary} from './DriverDeliveriesEditor';
import {BonrateValueSummary} from './BonratePricingFields';
import {completedDriverWork,workContainerNumbers} from './driverDeliveriesModel.mjs';
import {useTransport} from '../../i18n/transport.mjs';
export default function DriverDispatch({billId,journeyId,work,version,readonly=false,onClose}){
 const {t}=useTransport(),postDelivery=work.recordingPolicy==='POST_DELIVERY',base=`${journeyId?'/journeys/'+journeyId:'/bl-register/'+billId}/driver-operations/works/${work.id}`,resource=useResource(postDelivery?null:base+'/dispatches');
 const printing=useRef(false),active=useRef(true);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const [paperColor,setPaperColor]=useState('PINK'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[view,setView]=useState(null);
 const rows=resource.data?.data||[];
 const canIssue=postDelivery&&!readonly&&work.status!=='CANCELLED';
 const ready=postDelivery?completedDriverWork(work)&&Boolean(work.driverName?.trim()&&work.vehicleNumber?.trim()):Boolean(work.taskDate);
 const issue=async()=>{if(printing.current||busy||!canIssue||!ready)return;printing.current=true;setBusy(true);setError('');try{
  const pdf=(await api.post(base+'/print',{version,paperColor},{responseType:'blob'})).data;if(active.current)setView({pdf});
 }catch(e){let message=e.response?.data?.message||e.message;
  if(e.response?.data instanceof Blob){try{message=JSON.parse(await e.response.data.text()).message||message;}catch{/* Keep the transport error for non-JSON responses. */}}
  if(active.current)setError(message);
 }finally{printing.current=false;if(active.current)setBusy(false);}};
 const title=postDelivery?'SURAT JALAN MOBIL / BONRATE '+work.rateType:t('Surat tugas / jalan');
 return <DetailModal title={postDelivery?t('Cetak Bonrate'):title} onClose={()=>{if(!busy)onClose();}} actions={canIssue&&<Button disabled={busy||!ready} onClick={issue}>{t('Cetak Bonrate')}</Button>}><div className="space-y-4" data-driver-dispatch>
 <Notice message={error||resource.error}/><h3 className="font-semibold">{postDelivery?title:t('Pratinjau penugasan')}</h3>
 {postDelivery&&<p className="text-sm">{t('Pilih warna nota setiap kali mencetak. PDF menggunakan data Bonrate yang tersimpan saat ini tanpa mengunci perubahan.')}</p>}
 <dl className="grid sm:grid-cols-2 gap-3 text-sm">{[['Nomor bon',work.number],[postDelivery?'Tanggal selesai aktual':'Tanggal tugas',postDelivery?work.receivedDate:work.taskDate],['Nama sopir',work.driverName],['Nomor plat',work.vehicleNumber],['Kontainer',workContainerNumbers(work).join(', ')],['Rute',[work.origin,work.destination].filter(Boolean).join(' → ')],...(!postDelivery?[['Instruksi',work.instructions]]:[])].map(([label,value])=><div key={label}><dt className="text-zinc-500">{t(label)}</dt><dd className="whitespace-pre-wrap break-words">{value||''}</dd></div>)}</dl><BonrateValueSummary work={work}/><DriverDeliveriesSummary work={work}/>
 {canIssue&&<fieldset disabled={busy} className="space-y-3"><label className="block text-sm">{t('Jenis dokumen')}<select className="input-field" aria-label={t('Jenis dokumen')} value="BONRATE" onChange={()=>{}}><option value="BONRATE">{title}</option></select></label></fieldset>}
 {canIssue&&postDelivery&&<label className="block text-sm space-y-1">{t('Warna nota')}<select className="input-field" aria-label={t('Warna nota')} value={paperColor} disabled={busy} onChange={e=>setPaperColor(e.target.value)}>{[['PINK','Merah muda'],['WHITE','Putih'],['LIGHT_BLUE','Biru muda']].map(([value,label])=><option key={value} value={value}>{t(label)}</option>)}</select></label>}
 {!postDelivery&&<><div className="flex justify-between gap-3"><h3 className="font-semibold">{t('Riwayat terbit')}</h3><Button variant="secondary" onClick={()=>{resource.reload();setError('');}}>{t('Muat ulang')}</Button></div>
 <DataTable rows={rows} actionPlacement="row" columns={[{key:'number',label:t('Nomor dokumen')},{key:'documentType',label:t('Jenis dokumen'),render:r=>r.documentType==='BONRATE'?'SURAT JALAN MOBIL / BONRATE '+(r.rateType||work.rateType):t(r.documentType==='TRANSPORT_ORDER'?'Surat tugas angkutan':'Surat jalan')},{key:postDelivery?'receivedDate':'taskDate',label:t(postDelivery?'Tanggal selesai aktual':'Tanggal tugas')},{key:'createdAt',label:t('Tanggal terbit')},{key:'actions',label:t('Tindakan'),items:[{key:'view',label:t('Lihat'),onClick:setView}]}]}/>
 </>}
 {view&&<DocumentPreview localFile={postDelivery?view.pdf:undefined} endpoint={postDelivery?undefined:base+'/dispatches/'+view.id+'/pdf'} name={(postDelivery?work.number:view.number)+'.pdf'} mimeType="application/pdf"/>}
 </div></DetailModal>;
}
