import {useEffect,useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {Notice,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {driverServiceReasonKeys,driverExpenseReasonKeys} from '../../i18n/driverWages.mjs';
import {formatMoney} from '../../utils/format.mjs';
import {tariffRegions,expenseTariffRegions,needsDeliveryRouteFallback} from './deliveryDestinations.mjs';
import {completedDriverWork,driverWorkPayload,bonratePricingUnit,isPostDelivery,kgToTon,tonToKg} from './driverDeliveriesModel.mjs';

const categoryLabel=value=>value==='MIXED'?'Campuran':value==='NON_MIXED'?'Tidak campuran':'Belum ditentukan';
const financialSnapshot=work=>work.economicPurpose==='OPERATIONAL_EXPENSE'?work.expenseSnapshot:work.economicPurpose==='COMPANY_REVENUE'?work.revenueSnapshot:work.wageSnapshot;
const sackQuantity=form=>(form.deliveries||[]).flatMap(d=>d.items||[]).filter(i=>String(i.packaging??i.collyType??'').trim().toUpperCase()==='SAK').reduce((total,i)=>total+Number(i.quantity??i.collyCount??0),0);
const routeScope=form=>{const routes=[...new Set((form.deliveries||[]).map(d=>d.routeId||null))];return form.routeId||(routes.length===1?routes[0]:null);};
// Administrative edits (owners, proof, category) are deliberately not wage multipliers.
const pricingKey=form=>JSON.stringify([form.id,form.economicPurpose,form.containerNumbers||form.containerNumber,(form.containers||[]).map(c=>[c.number,c.size]),form.tariffArea,form.tripCount,form.size,form.billId,form.rateType,bonratePricingUnit(form),form.tariffRegion||null,bonratePricingUnit(form)==='TON'?form.actualWeightKg||null:null,bonratePricingUnit(form)==='SAK'?sackQuantity(form):null,form.receivedDate,form.taskDate,form.truckingType,form.driverId,form.vehicleId,form.vehicleNumber,form.vehicleOwnership,form.vehicleOwnershipType,form.ownershipType,form.carrierName,form.origin,routeScope(form),(form.deliveries||[]).map(d=>d.receivedDate).sort().at(-1)]);
export function BonrateValueSummary({work,compact=false}){
 const {t,locale}=useBL(),expense=work.economicPurpose==='OPERATIONAL_EXPENSE',revenue=work.economicPurpose==='COMPANY_REVENUE',wage=financialSnapshot(work),priced=wage?.pricingStatus==='PRICED'&&wage.amount!=null;
 const amount=priced?formatMoney(wage.amount,wage.currency||'IDR',locale):t('Belum ditentukan');
 return <div data-driver-wage-summary className="text-sm space-y-1 min-w-0 break-words">
  {!compact&&<><p>{t('Kategori muatan')}: {t(categoryLabel(work.cargoCategory))}</p><p>{t(expense?'Jenis perhitungan biaya operasional':revenue?'Jenis perhitungan layanan':'Jenis perhitungan upah')}: {work.rateType||'—'}</p></>}
  <p>{t('Wilayah tarif')}: {work.tariffRegion||wage?.tariffRegion||t('Belum ditentukan')}</p>
  <p>{t(expense?'Biaya operasional':revenue?'Pendapatan layanan perusahaan':'Upah sopir')}: <strong>{amount}</strong></p>
  {!compact&&priced&&<p>{wage.quantity} {t(wage.unit==='TON'?'ton':wage.unit==='SAK'?'sak':'rit')} × {formatMoney(wage.unitPrice,wage.currency||'IDR',locale)}</p>}
  {!compact&&!priced&&wage?.pricingReason&&<p className="text-zinc-500">{t((expense?driverExpenseReasonKeys:revenue?driverServiceReasonKeys:{})[wage.pricingReason]||wage.pricingReason)}</p>}
 </div>;
}
export default function BonratePricingFields({form,onChange,base,version,disabled=false}){
 const {t}=useBL(),expense=form.economicPurpose==='OPERATIONAL_EXPENSE',reasonKeys=expense?driverExpenseReasonKeys:driverServiceReasonKeys,catalog=useResource('/jpt-tariffs?limit=200',true),unit=bonratePricingUnit(form),area=form.tariffArea||(form.tariffRegion?.toLowerCase()==='dalam kota'?'CITY':form.tariffRegion?'OUTSIDE':'');
 const [preview,setPreview]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),active=useRef(null),generation=useRef(0),key=JSON.stringify([base,version,pricingKey(form)]);
 let weightValidation='';if(unit==='TON'&&form._actualWeightTon!==undefined){try{tonToKg(form._actualWeightTon);}catch(e){weightValidation=t(e.message);}}
 let payload=null;try{payload=driverWorkPayload(form);}catch{/* Readiness is shown by the parent, not as a premature preview error. */}
 // Historical drafts may be unclassified and incomplete; do not migrate them through preview readiness.
 const postDelivery=isPostDelivery(form),identityReady=!postDelivery&&!form.truckingType&&Boolean(form.driverName?.trim()&&form.vehicleNumber?.trim())||['INTERNAL','EXTERNAL'].includes(form.truckingType)&&(form.truckingType!=='EXTERNAL'||Boolean(form.driverName?.trim()&&form.vehicleNumber?.trim()));
 const eligible=!disabled&&Boolean(payload)&&identityReady&&(!postDelivery||completedDriverWork(form))&&(expense||Boolean(area)&&(area==='CITY'||Boolean(form.tariffRegion?.trim())))&&(unit!=='TON'||Number(form.actualWeightKg)>0)&&!weightValidation;
 // Request/error identity includes validation fields without turning them into wage multipliers.
 const requestKey=JSON.stringify([key,payload]);
 useEffect(()=>{generation.current++;active.current?.abort();active.current=null;setBusy(false);setError('');const timer=eligible&&preview?.key!==key?setTimeout(()=>calculate(),300):null;return()=>{clearTimeout(timer);generation.current++;active.current?.abort();active.current=null;};},[requestKey,disabled,eligible]);
 const tariffRows=catalog.data?.data||[],needsRoutes=!expense&&needsDeliveryRouteFallback(tariffRows),routes=useResource(needsRoutes?'/routes?limit=200&active=all':null);
 const regions=(expense?expenseTariffRegions(tariffRows):tariffRegions(tariffRows,needsRoutes?routes.data?.data||[]:[])).filter(region=>region.toLowerCase()!=='dalam kota');
 const savedBasis=useRef({id:form.id,key});
 const wage=preview?.key===key?preview.wage:form.id&&savedBasis.current.id===form.id&&savedBasis.current.key===key?financialSnapshot(form):null;
 const calculate=async()=>{
  if(!eligible||active.current)return;
  setError('');const controller=new AbortController();active.current=controller;const token=++generation.current;setBusy(true);
  try{
   const work=driverWorkPayload(form);delete work.wageSnapshot;delete work.revenueSnapshot;delete work.expenseSnapshot;
   const result=(await api.post(base+'/wages/preview',{version,work},{signal:controller.signal,timeout:15000})).data;
   if(token===generation.current&&!controller.signal.aborted){const snapshot=result&&(expense?result.expenseSnapshot:financialSnapshot(result));if(!snapshot)throw new Error(t(expense?'Hasil tarif biaya operasional tidak tersedia.':'Hasil tarif layanan tidak tersedia.'));setPreview({key,wage:snapshot});}
  }catch(e){if(token===generation.current&&!controller.signal.aborted)setError({key:requestKey,message:e.response?.data?.message||e.message});}
  finally{if(token===generation.current){active.current=null;setBusy(false);}}
 };
 return <section data-driver-wage-fields className="rounded-lg border border-zinc-500/20 p-3 space-y-3">
  <div className="grid sm:grid-cols-2 gap-3 items-start">
   <label className="block text-sm space-y-1">{t('Area tarif')}<select className="input-field" aria-label={t('Area tarif')} value={area} disabled={disabled} onChange={e=>{onChange('tariffArea',e.target.value);onChange('tariffRegion',e.target.value==='CITY'?'Dalam kota':'');}}><option value="">{t('Belum dipilih')}</option><option value="CITY">{t('Dalam kota')}</option><option value="OUTSIDE">{t('Luar kota')}</option></select></label>
   {area==='OUTSIDE'&&<label className="block text-sm space-y-1">{t('Wilayah tarif')}<select className="input-field" aria-label={t('Wilayah tarif')} value={regions.find(region=>region.toLowerCase()===form.tariffRegion?.trim().toLowerCase())||''} disabled={disabled} onChange={e=>onChange('tariffRegion',e.target.value)}><option value="">{t('Belum dipilih')}</option>{regions.map(region=><option key={region} value={region}>{region}</option>)}</select>{form.tariffRegion&&!regions.some(region=>region.toLowerCase()===form.tariffRegion.trim().toLowerCase())&&<span data-legacy-tariff-region className="block text-zinc-500 whitespace-pre-wrap">{t('Wilayah tarif tersimpan')}: {form.tariffRegion}</span>}</label>}


   {unit==='TON'&&<label className="block text-sm space-y-1">{t('Berat total (ton)')}<input className="input-field" aria-label={t('Berat total (ton)')} inputMode="decimal" type="text" required value={form._actualWeightTon??kgToTon(form.actualWeightKg)} disabled={disabled} aria-invalid={Boolean(weightValidation)} onChange={e=>onChange('actualWeightTon',e.target.value)}/></label>}
   {unit==='SAK'&&<p className="text-sm">{t('Jumlah sak dari serah terima')}: <strong>{sackQuantity(form)}</strong></p>}
  </div>


  <Notice message={weightValidation||eligible&&error?.key===requestKey&&error.message||catalog.error||(needsRoutes&&routes.error)||eligible&&wage?.pricingStatus==='UNPRICED'&&t(reasonKeys[wage.pricingReason||'NO_MATCHING_TARIFF']||wage.pricingReason)}/>
  {(catalog.error||needsRoutes&&routes.error)&&<Button type="button" variant="secondary" disabled={disabled||catalog.loading} onClick={()=>{if(catalog.error)catalog.reload();if(needsRoutes&&routes.error)routes.reload();}}>{t('Muat ulang wilayah tarif')}</Button>}
  <div aria-live="polite" className="flex flex-wrap items-start gap-3">{busy&&<span className="text-sm">{t(expense?'Menghitung tarif biaya operasional…':'Menghitung tarif layanan…')}</span>}</div>

 </section>;
}
