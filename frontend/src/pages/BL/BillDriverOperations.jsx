import {useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DataTable,DetailModal,Notice,useResource, TableToolbar} from '../../components/jpt/Workspace';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import {useBL} from '../../i18n/bl.mjs';
import DriverAssignmentFields from './DriverAssignmentFields';
import BonratePricingFields,{BonrateValueSummary} from './BonratePricingFields';
import DriverDispatch from './DriverDispatch';
import DriverContainerFields from './DriverContainerFields';
import {workContainerNumbers} from './driverDeliveriesModel.mjs';
import DriverDeliveriesEditor,{DriverDeliveriesSummary} from './DriverDeliveriesEditor';
import {driverWorkPayload,blankDriverWork,editDriverWork,changeDriverWork,editDeliveries,appendDeliveryEvidence,deliveryProgress,workEvidenceIds,isPostDelivery} from './driverDeliveriesModel.mjs';
import {useTransport} from '../../i18n/transport.mjs';
const labels={DRAFT:'Draf',SUBMITTED:'Diajukan',VERIFIED:'Terverifikasi',REJECTED:'Ditolak',CANCELLED:'Dibatalkan'};

const blank=bill=>blankDriverWork(bill.id);
export function BillDriverWorkTable({works=[],actions,onView}){
 const {t}=useBL();
 return <DataTable mobileCards actionPlacement="row" rows={works} empty={t('Belum ada pekerjaan sopir yang dipetakan ke B/L ini.')} columns={[
  {key:'number',label:'Nomor bon',primary:true,render:row=><>{onView?<button type="button" className="text-brand-500" onClick={()=>onView(row)}>{row.number}</button>:row.number}{(row.deleteBlockedReason||row.payrollId)&&<small className="block text-xs text-zinc-500">{t(row.deleteBlockedReason||'Dikunci dalam rekap upah')}</small>}</>},
  {key:'containerNumber',label:'Nomor kontainer',render:row=>workContainerNumbers(row).join(', ')},
  {key:'driverName',label:'Nama sopir',render:row=><div>{row.driverName||'—'}<small className="block text-zinc-500">{row.vehicleNumber}</small></div>},
  {key:'route',label:'Rute',render:row=>[row.origin,row.destination].filter(Boolean).join(' → ')||'—'},
  {key:'receivedDate',label:t('Tanggal diterima')},
  {key:'deliveries',label:'Serah terima',render:row=>{const p=deliveryProgress(row);return `${p.complete}/${p.total} ${t('selesai')}`;}},
  {key:'rateType',label:t('Jenis perhitungan tarif')},
  {key:'wageSnapshot',label:t('Biaya / nilai historis'),render:row=><BonrateValueSummary work={row} compact/>},
  {key:'items',label:t('Rincian barang'),render:row=><ul className="text-xs space-y-1">{(row.items||[]).map((item,index)=><li key={index}>{[item.owner,item.goodsType,[item.collyCount,item.collyType].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</li>)}</ul>},
  ...(actions?[{key:'actions',label:'Tindakan',items:actions}]:[]),
 ]}/>;
}
export default function BillDriverOperations(props){return <BillDriverManager key={props.bill.id} {...props}/>;}
function BillDriverManager({bill,onChanged}){
 const {t,language}=useBL(),{t:tt}=useTransport(),options=useResource('/journeys/driver-options'),[dispatch,setDispatch]=useState(null),base=`/bl-register/${bill.id}/driver-operations`,resource=useResource(base);
 const [removing,setRemoving]=useState(null),deleting=useRef(false),label=(id,en)=>language==='en'?en:id;
 const [dialog,setDialog]=useState(null),[form,setForm]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState(''),[viewFile,setViewFile]=useState(null);
 const [fresh,setFresh]=useState(null),[stale,setStale]=useState(false);
 const serviceTariffEditable=!form.id||['OPERATIONAL_EXPENSE','COMPANY_REVENUE'].includes(form.economicPurpose),rateLabel=form.economicPurpose==='COMPANY_REVENUE'?'Jenis perhitungan layanan':'Jenis perhitungan biaya operasional';
 const data=fresh||(resource.loadedUrl===base?resource.data:null),readonly=stale||!data||data.readOnly||bill.archived||bill.deleted;
 const open=(type,row,initial={})=>{setDialog({type,row});setForm(type==='edit'?{...editDriverWork(initial),deliveries:editDeliveries(initial).map(d=>({...d,containerNumber:d.containerNumber||initial.containerNumber||''}))}:initial);setError('');};
 const change=(key,value)=>{setError('');setForm(old=>({...changeDriverWork(old,key,value),...(key==='containerNumbers'?{containerNumber:value[0]||'',containers:value.map(number=>data.containers.find(c=>c.number===number)||{number})}:{})}));};
 const reload=async()=>{try{setFresh((await api.get(base)).data);setStale(false);setError('');}catch(e){setStale(true);throw e;}await onChanged?.();};
 const run=async fn=>{if(busy)return;setBusy(true);setError('');try{await fn();}catch(error){setError(t(error.response?.data?.message||error.message));}finally{setBusy(false);}};
 const upload=(file,index)=>run(async()=>{const body=new FormData();body.append('file',file);body.append('version',data.version);const result=(await api.post(base+'/evidence',body)).data;setStale(true);if(index!==undefined)setForm(old=>appendDeliveryEvidence(old,index,result.evidenceId||result.id));await reload();});
 const remove=()=>{if(deleting.current||busy||readonly||!removing)return;deleting.current=true;run(async()=>{
  try{await api.delete(base+'/works/'+removing.id,{data:{version:data.version}});setRemoving(null);setStale(true);await reload();}
  finally{deleting.current=false;}
 });};
 const save=event=>{event.preventDefault();if(dialog?.type!=='edit'||readonly)return;run(async()=>{await api[form.id?'put':'post'](base+'/works'+(form.id?'/'+form.id:''),{version:data.version,work:{...driverWorkPayload(form),billId:bill.id}});setDialog(null);setStale(true);await reload();});};
 const field=(key,label,type='text',extra={})=><label className="block text-sm space-y-1">{t(label)}<input className="input-field" aria-label={t(label)} type={type} value={form[key]??''} onChange={e=>change(key,e.target.value)} {...extra}/></label>;

 const proofs=work=>(data?.files||[]).filter(f=>workEvidenceIds(work).includes(f.evidenceId)).map(f=><button type="button" key={f.id} className="block text-brand-500 text-left" onClick={()=>setViewFile(f)}>{f.originalName}</button>);
 const actions=[{key:'dispatch',label:tt('Cetak Bonrate'),onClick:setDispatch},{key:'view',label:'Lihat',onClick:w=>open('view',w)},{key:'edit',label:'Ubah',disabled:w=>readonly||busy||!!w.payrollId||w.status==='CANCELLED',onClick:w=>open('edit',w,structuredClone(w))},{key:'delete',label:label('Hapus','Delete'),disabled:w=>readonly||busy||!!w.payrollId||!!w.deleteBlockedReason,onClick:w=>{setError('');setRemoving(w);}}];
 return <section data-bill-driver-operations className="card p-5 space-y-4">
 <div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-semibold">{t('Bonrate untuk B/L ini')}</h2><p className="text-sm text-zinc-500 mt-1">{t('Bonrate baru dicatat sebagai biaya operasional. Data pendapatan dan upah historis tetap sesuai catatan semula.')}</p></div></div>
 <Notice message={(!fresh?resource.error:'')||(!dialog?error:'')}/>
 {!data&&resource.error&&<Button variant="secondary" disabled={busy} onClick={()=>run(reload)}>{tt('Muat ulang')}</Button>}
 {stale&&!dialog&&!removing&&<Button variant="secondary" disabled={busy} onClick={()=>run(reload)}>{t('Muat ulang data')}</Button>}
 {!data?<p>{t('Memuat ruang kerja…')}</p>:<>
   <div className="space-y-3">
     <TableToolbar action={<Button disabled={readonly||busy} onClick={()=>open('edit',null,{...blank(bill),containerNumber:data.containers[0]?.number||'',containerNumbers:data.containers[0]?[data.containers[0].number]:[],containers:data.containers.slice(0,1)})}>{t('Catat Bonrate')}</Button>}><Button variant="secondary" disabled={busy} onClick={()=>run(reload)}>{tt('Muat ulang')}</Button></TableToolbar>
     <BillDriverWorkTable works={data.works.filter(w=>!w.sharedWork)} onView={w=>open('view',w)} actions={actions}/>
     {[...(Array.isArray(data.sharedWork)?data.sharedWork:[]),...data.works.filter(w=>w.sharedWork)].length>0&&<section data-shared-driver-work className="space-y-2"><h3 className="font-semibold text-sm">{t('Pekerjaan bersama (hanya baca)')}</h3><BillDriverWorkTable works={[...(Array.isArray(data.sharedWork)?data.sharedWork:[]),...data.works.filter(w=>w.sharedWork)]} onView={w=>open('view',w)}/><Link className="text-brand-500 underline text-sm" to={`/shipments/${bill.journeyId}?tab=costs&operations=1`}>{t('Ubah pekerjaan bersama di pengelolaan gabungan')} →</Link></section>}{data.mappingRequired&&<p className="text-sm text-amber-600">{t('Ada pekerjaan pada kontainer bersama yang belum dipetakan ke B/L. Gunakan pengelolaan gabungan untuk memeriksa pemetaan.')}</p>}
   </div>

 </>}

 {dialog&&data&&<DetailModal actionsEnd={dialog.type==='edit'} width={dialog.type==='edit'?'max-w-5xl':'max-w-6xl'} title={dialog.type==='edit'?(form.id?(['OPERATIONAL_EXPENSE','COMPANY_REVENUE'].includes(form.economicPurpose)?label('Ubah bonrate','Edit bonrate'):'Ubah bonrate sopir'):'Catat Bonrate'):dialog.row.number} onClose={()=>{if(!busy)setDialog(null);}} actions={dialog.type==='edit'&&<Button type="submit" form="bill-driver-form" disabled={busy||readonly}>{t('Simpan')}</Button>}><Notice message={error}/>{stale&&<Button variant="secondary" disabled={busy} onClick={()=>run(reload)}>{tt('Muat ulang')}</Button>}{dialog.type==='view'?<div className="space-y-3"><BillDriverWorkTable works={[dialog.row]}/><p className="text-sm">{t('Status')}: {t(labels[dialog.row.status]||dialog.row.status)}</p><BonrateValueSummary work={dialog.row}/><DriverDeliveriesSummary work={dialog.row} files={data.files} onView={setViewFile}/><p className="text-sm whitespace-pre-wrap">{dialog.row.notes}</p>{proofs(dialog.row)}</div>:<form id="bill-driver-form" onSubmit={save} className="[&_.input-field]:py-2 [&_label]:space-y-1"><fieldset disabled={busy||readonly} className="space-y-4">
 <p className="text-sm">{t('Nomor B/L')}: {bill.billNumber||bill.id}</p><div data-bonrate-context className="grid sm:grid-cols-2 gap-4 items-start"><DriverContainerFields form={form} containers={data.containers} onChange={change}/>{serviceTariffEditable&&<label className="block text-sm">{t(rateLabel)}<select className="input-field" aria-label={t(rateLabel)} value={form.rateType} onChange={e=>change('rateType',e.target.value)}><option value="RB">RB</option><option value="RK">RK</option><option value="TONASE">{t('Tonase')}</option><option value="RBS">RBS</option></select></label>}</div>{serviceTariffEditable?<BonratePricingFields key={form.id||'new'} form={form} onChange={change} base={base} version={data.version} disabled={busy||readonly}/>:<BonrateValueSummary work={form}/>}<DriverAssignmentFields form={form} onChange={change} options={options.data||{}} error={options.error} loading={options.loading} onReload={options.reload}/><DriverDeliveriesEditor parentContainerNumber={workContainerNumbers(form).length===1?workContainerNumbers(form)[0]:undefined} parentContainerNumbers={workContainerNumbers(form)} postDelivery={isPostDelivery(form)} deliveries={form.deliveries} onChange={value=>change('deliveries',value)} bills={[bill]} selectedBillId={bill.id} containers={data.containers} files={data.files||[]} disabled={readonly||busy} onUpload={upload} onView={setViewFile}/>{field('notes','Catatan','text',{maxLength:2000})}
 </fieldset></form>}</DetailModal>}
 {removing&&<DetailModal title={label('Hapus pekerjaan','Delete work')} width="max-w-xl" actionsEnd onClose={()=>!busy&&setRemoving(null)} actions={<Button disabled={busy||readonly} onClick={remove}>{label('Hapus pekerjaan','Delete work')}</Button>}><div className="space-y-3"><Notice message={error}/><p className="font-semibold break-words">{removing.number}</p><p>{label('Hapus pekerjaan ini dari B/L? Semua transaksi otomatis yang belum terkunci akan dihapus bersama pekerjaan. Lampiran B/L dan PDF terbit tetap disimpan.','Delete this work from the B/L? Unlocked automatic transactions will be removed with the work. B/L attachments and issued PDFs will be retained.')}</p></div></DetailModal>}
 {dispatch&&<DriverDispatch billId={bill.id} work={dispatch} version={data.version} readonly={readonly} onChanged={reload} onClose={()=>setDispatch(null)}/>}
 {viewFile&&<DetailModal title="Document preview" onClose={()=>setViewFile(null)}><DocumentPreview endpoint={viewFile.endpoint} name={viewFile.originalName} mimeType={viewFile.mimeType}/></DetailModal>}
 </section>;
}
