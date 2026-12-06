import { Link } from 'react-router-dom';
import { PageHeader } from '../components/common';
import { DataTable, Notice, useResource, usePagedResource } from '../components/jpt/Workspace';
import {useBL} from '../i18n/bl.mjs';
import { RegisterStats } from './BL/BLRegister';

export function RegisterOverview({summary={}}) {
 const {t}=useBL();
 const target=row=>`/bl-register?${new URLSearchParams({...(row.vesselId?{vesselId:row.vesselId}:{vesselExact:row.vesselName||''}),...(row.voyageId?{voyageId:row.voyageId}:row.voyageNumber?{voyageExact:row.voyageNumber}:{})})}`;
 const vesselVoyages=summary.byVesselVoyage?.length?summary.byVesselVoyage:(summary.byVessel||[]).map((row,index)=>({vesselName:row.vesselName,voyageNumber:summary.byVoyage?.[index]?.voyageNumber,count:row.count}));
 return <div className="space-y-5" data-register-dashboard>
 <PageHeader title={t('Dasbor Pengiriman')} subtitle={t('Ringkasan operasional B/L, kelengkapan dokumen, kapal, dan voyage.')} action={<Link to="/bl-register" className="text-brand-400 text-sm">{t('Buka pengiriman →')}</Link>}/>
 <RegisterStats summary={summary}/>
 <section className="space-y-3"><h2 className="text-sm font-semibold">{t('B/L berdasarkan kapal dan voyage')}</h2><DataTable rows={vesselVoyages.map((row,index)=>({...row,id:index}))} columns={[{key:'vesselName',label:'Kapal',render:row=><Link className="text-brand-400 font-semibold hover:underline" to={target(row)}>{row.vesselName||t('Belum diketahui')}</Link>},{key:'voyageNumber',label:'Voyage / Periode',render:row=><Link className="text-brand-400 hover:underline" to={target(row)}>{row.voyageNumber||t('Belum diketahui')}{row.period?' · '+row.period:''}</Link>},{key:'count',label:'Jumlah B/L',render:row=><Link className="text-brand-400" to={target(row)}>{row.count} →</Link>}]} empty="Belum ada ringkasan tersedia."/></section>
 <section className="space-y-3"><h2 className="text-sm font-semibold">{t('B/L terbaru')}</h2><DataTable rows={summary.recentRegisters||[]} columns={[{key:'billNumber',label:'Nomor B/L',render:row=><Link className="font-mono text-brand-400" to={`/bl-register/${row.id}`}>{row.billNumber||t('B/L belum tersedia')}</Link>},{key:'vesselName',label:'Kapal'},{key:'voyageNumber',label:'Voyage'},{key:'createdAt',label:'Tanggal dibuat',render:row=>row.createdAt?.slice(0,10)||'—'}]} empty="Belum ada B/L."/></section>
 </div>;
}
export default function Dashboard(){
 const {t}=useBL(),resource=useResource('/journeys/dashboard'),recent=usePagedResource('/journeys',{archived:'active'},'recent'),summary=resource.data?.summary||{},tasks=resource.data?.tasks||{};
 return <div className="space-y-5" data-shipment-dashboard><PageHeader title={t('Dasbor Pengiriman')} subtitle={t('Ringkasan perjalanan kapal dan seluruh B/L di dalamnya.')} action={<Link className="text-brand-500 text-sm" to="/bl-register">{t('Buka pengiriman')}</Link>}/><Notice message={resource.error||recent.error}/>
 <div className="grid sm:grid-cols-3 gap-3">{[['totalJourneys','Pengiriman'],['totalBills','Jumlah B/L'],['totalContainers','Kontainer tercatat']].map(([k,l])=><div key={k} className="card p-4"><p className="text-sm text-zinc-500">{t(l)}</p><strong className="text-2xl">{resource.loading?'...':summary[k]||0}</strong></div>)}</div>
 <section className="space-y-3"><h2 className="font-semibold">{t('Perlu ditindaklanjuti')}</h2><p className="text-sm text-zinc-500">{t('Jumlah pekerjaan pada pengiriman aktif. Klik untuk membuka daftar terkait.')}</p><div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{[['missingDocuments','B/L dengan dokumen belum lengkap','/bl-register?task=missing-documents'],['pendingRecaps','B/L siap dibuat rekap barang','/packing-lists?task=pending-recaps']].map(([k,l,url])=><Link to={url} className="card p-4 border-l-4 border-l-brand-500 hover:bg-brand-500/5" key={k}><span className="text-sm block">{t(l)}</span><strong className="text-2xl text-brand-500">{resource.loading?'...':tasks[k]||0}</strong><span className="block text-xs text-zinc-500 mt-2">{t('Buka daftar')}</span></Link>)}</div></section>
 <section className="space-y-3"><h2 className="font-semibold">{t('Pengiriman terbaru')}</h2><DataTable mobileCards rows={recent.rows} pagination={recent.pagination} columns={[{key:'label',label:'Kapal & Voyage',primary:true,render:r=><Link className="font-semibold text-brand-500" to={'/shipments/'+r.id}>{r.label}</Link>},{key:'period',label:'Periode'},{key:'destination',label:'Tujuan'},{key:'billCount',label:'Jumlah B/L'},{key:'containerCount',label:'Kontainer tercatat'},{key:'documentCount',label:'File tersimpan'}]} empty="Belum ada pengiriman."/></section></div>;
}
