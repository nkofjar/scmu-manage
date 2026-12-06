import {Button} from '../../components/common';
import {useBL} from '../../i18n/bl.mjs';
import {cargoMappingReview} from './cargoMappingModel.mjs';
export default function CargoMappingReview({fields,onChange,disabled=false}){
 const {t}=useBL(),review=cargoMappingReview(fields);
 if(!review.groups.length)return null;
 const accepted=review.eligible&&(fields.cargoMappingAccepted===true||fields.cargoMappingAccepted!==false&&Boolean(fields.cargoMappingAcceptance));
 return <section className="space-y-3 rounded-xl border border-amber-500/30 p-4" data-bl-cargo-groups>
  <h3 className="font-semibold">{t('Kelompok muatan dari B/L')}</h3>
  <p className="text-sm">{t('Berat kelompok tidak dibagi ke setiap kontainer. Penerimaan pencocokan bukan verifikasi fisik isi kontainer.')}</p>
  {review.groups.map((group,index)=><div key={group.id||index} className="text-sm border-t border-zinc-700 pt-2 break-words">
   <p>{group.containerCount} × {group.containerType} — {group.description}</p>
   <p>{group.sourceWeight??'—'} {group.sourceWeightUnit==='KG'?'kg':t('Satuan belum diketahui')}</p>
   <p className="text-xs text-zinc-400">{t(accepted?fields.cargoMappingAccepted===true?'Penerimaan pencocokan belum disimpan':'Pencocokan diterima admin berdasarkan tipe dan jumlah pada B/L':group.mappingStatus==='SUGGESTED'?'Usulan berdasarkan tipe/jumlah; belum dikonfirmasi':'Pemetaan kontainer belum tersedia; perlu diperiksa.')}{group.containerNumbers.length?': '+group.containerNumbers.join(', '):''}</p>
  </div>)}
  {!disabled&&review.eligible&&<Button type="button" variant="secondary" onClick={()=>onChange(!accepted)}>{t(accepted?'Batalkan penerimaan pencocokan':'Terima pencocokan')}</Button>}
  {fields.cargoMappingAccepted===true&&accepted&&<p role="status" className="text-sm">{t('Pencocokan akan disimpan saat pengiriman disimpan.')}</p>}
  {!review.eligible&&<p className="text-sm text-amber-400">{t('Pencocokan tidak tersedia: perlu kelompok Temas dengan tipe dan jumlah yang cocok tanpa rincian per kontainer atau pemetaan ambigu.')}</p>}
 </section>;
}
