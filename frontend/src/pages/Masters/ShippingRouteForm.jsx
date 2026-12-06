import {useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {Notice} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {formatRupiah,parseRupiahInput,isRupiahAmount} from '../../utils/rupiah.mjs';

const cargoChoices=['RB','RBS','RK','TONASE'];
const unitChoices=['RIT','SAK','TON'];
const editableKeys=['code','description','category','cargoType','size','rateType','routeOrigin','routeDestination','vehicleNumber','carrierName','unit','unitPrice','currency','vatIncluded','vatRate','enabled','confirmationRequired','effectiveFrom','effectiveTo','notes','operatingCostTypeId','routeId','ownershipType','version'];
export default function ShippingRouteForm({initial,onSaved,onCancel,onBusyChange}){
 const {t,language}=useBL();
 const legacyCargo=!!initial?.id&&!cargoChoices.includes(initial.cargoType);
 const legacyUnit=!!initial?.id&&!unitChoices.includes(initial.unit);
 const unitLabel=language==='en'?'Tariff unit':'Satuan tarif';
 const legacyService=!!initial?.id&&initial.category!=='OTHER';
 const initialDestination=initial?.routeDestination||initial?.route?.name||initial?.description||'';
 const [form,setForm]=useState({destination:initialDestination,unitPrice:String(initial?.unitPrice??''),cargoType:initial?.id?(legacyCargo?'':initial.cargoType):'RB',unit:initial?.id?(legacyUnit?'':initial.unit):(unitChoices.includes(initial?.unit)?initial.unit:initial?.cargoType==='TONASE'?'TON':'RIT'),notes:initial?.notes??''});
 const [busy,setBusy]=useState(false),[committed,setCommitted]=useState(false),[error,setError]=useState('');
 const saving=useRef(false);
 const set=(key,value)=>setForm(old=>({...old,[key]:value}));
 const changePrice=event=>{
  const input=event.target,value=parseRupiahInput(input.value);
  if(value===null)return;
  const right=input.selectionStart==null?null:input.value.slice(input.selectionStart).replace(/[^\d,]/g,'').length;
  set('unitPrice',value);
  if(right!==null)requestAnimationFrame(()=>{
   let position=input.value.length,remaining=right;
   while(position>0&&remaining>0){position--;if(/[\d,]/.test(input.value[position]))remaining--;}
   input.setSelectionRange(Math.max(3,position),Math.max(3,position));
  });
 };
 const priceKeyDown=event=>{
  const input=event.currentTarget,position=input.selectionStart;
  if(input.selectionEnd!==position||!['Backspace','Delete'].includes(event.key))return;
  const adjacent=event.key==='Backspace'?position-1:position;
  if(input.value[adjacent]!=='.')return;
  event.preventDefault();
  const digit=event.key==='Backspace'?adjacent-1:adjacent+1;
  const next=input.value.slice(0,digit)+input.value.slice(digit+1);
  // Removing a digit can leave a noncanonical thousands group. Regroup only
  // the integer portion before reusing the same decimal-safe change handler.
  const [whole,fraction]=next.replace(/^Rp\s*/,'').split(',');
  const raw=whole.replaceAll('.','')+(fraction===undefined?'':','+fraction);
  input.value=raw;input.setSelectionRange(Math.max(0,digit-3),Math.max(0,digit-3));
  changePrice({target:input});
 };
 const valid=!!form.destination.trim()&&isRupiahAmount(form.unitPrice)&&(cargoChoices.includes(form.cargoType)||(legacyCargo&&form.cargoType===''))&&(unitChoices.includes(form.unit)||(legacyUnit&&form.unit===''));
 const save=async event=>{
  event.preventDefault();if(saving.current||committed||!valid)return;
  saving.current=true;setBusy(true);onBusyChange?.(true);setError('');
  const destination=form.destination.trim();
  const body=initial?.id?{
   ...Object.fromEntries(editableKeys.filter(key=>initial[key]!==undefined).map(key=>[key,initial[key]])),
   routeDestination:form.destination===initialDestination?initial.routeDestination:destination,unitPrice:form.unitPrice.replace(/\.$/,''),cargoType:form.cargoType||initial.cargoType,
   notes:form.notes===String(initial.notes??'')?initial.notes:form.notes,
   ...(form.unit!==''&&form.unit!==initial.unit?{unit:form.unit}:{}),
   description:form.destination!==initialDestination&&initial.description===initial.routeDestination?destination:initial.description,
  }:{category:'OTHER',description:destination,routeDestination:destination,unitPrice:form.unitPrice.replace(/\.$/,''),cargoType:form.cargoType,notes:form.notes,unit:form.unit,currency:'IDR',vatIncluded:false,vatRate:null,rateType:null,enabled:true,confirmationRequired:false,effectiveFrom:null,effectiveTo:null};
  try{await api[initial?.id?'put':'post'](initial?.id?`/jpt-tariffs/${initial.id}`:'/jpt-tariffs',body);setCommitted(true);await onSaved();}
  catch(error){setError(error.response?.data?.message||error.message);}
  finally{saving.current=false;setBusy(false);onBusyChange?.(false);}
 };
 return <form data-shipping-route-form onSubmit={save} className="space-y-4"><Notice message={error}/>{legacyService&&<p className="text-sm text-amber-500">{t('Tarif historis: kategori asal tetap dipertahankan. Mengubah jenis muatan atau satuan tidak mengubah kategori tarif maupun riwayat upah.')}</p>}<fieldset disabled={busy||committed} className="grid sm:grid-cols-2 gap-4">
  <label className="text-sm space-y-1">{t('Destination')}<input aria-label={t('Destination')} className="input-field" required maxLength={200} value={form.destination} onChange={event=>set('destination',event.target.value)}/></label>
  <label className="text-sm space-y-1">{t('Harga')}<input aria-label={t('Harga')} className="input-field" type="text" inputMode="decimal" autoComplete="off" required value={formatRupiah(form.unitPrice)} onChange={changePrice} onKeyDown={priceKeyDown}/></label>
  <label className="text-sm space-y-1">{t('Jenis muatan')}<select aria-label={t('Jenis muatan')} className="input-field" required={!legacyCargo} value={form.cargoType} onChange={event=>set('cargoType',event.target.value)}>{legacyCargo&&<option value="">{language==='en'?'Keep legacy value':'Pertahankan nilai lama'}</option>}{cargoChoices.map(value=><option key={value} value={value}>{value}</option>)}</select>{legacyCargo&&<small className="block text-zinc-500">{language==='en'?'Stored cargo type is preserved until you choose a replacement:':'Jenis muatan tersimpan dipertahankan sampai Anda memilih pengganti:'} {initial.cargoType||'—'}</small>}</label>
  <label className="text-sm space-y-1 min-w-0">{unitLabel}<select aria-label={unitLabel} className="input-field w-full min-w-0" required={!legacyUnit} value={form.unit} onChange={event=>set('unit',event.target.value)}>{legacyUnit&&<option value="">{language==='en'?'Keep legacy value':'Pertahankan nilai lama'}</option>}{unitChoices.map(value=><option key={value} value={value}>{value}</option>)}</select>{legacyUnit&&<small className="block break-words text-zinc-500">{language==='en'?'Stored unit is preserved until you choose a replacement:':'Satuan tersimpan dipertahankan sampai Anda memilih pengganti:'} {initial.unit||'—'}</small>}</label>
  <label className="text-sm space-y-1">{t('Catatan')}<textarea aria-label={t('Catatan')} className="input-field" rows={3} maxLength={3000} value={form.notes} onChange={event=>set('notes',event.target.value)}/></label>
 </fieldset><div className="flex flex-wrap gap-3"><Button type="submit" disabled={!valid||busy||committed}>{t(committed?'Tersimpan':'Simpan')}</Button><Button type="button" variant="secondary" disabled={busy||committed} onClick={onCancel}>{t('Batal')}</Button></div></form>;
}
