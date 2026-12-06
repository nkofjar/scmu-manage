import {DataTable} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {formatMoney} from '../../utils/format.mjs';
import {expenseComponents} from '../../i18n/operatingCosts.mjs';
import {Link} from 'react-router-dom';

export const hasRevenueHistory=(rows,count)=>(rows?.length||0)>0||Number(count)>0;
export function SharedExpenseHistory({data}){
 const {t,locale}=useBL(),rows=data?.legacySharedCosts||[],money=v=>v==null?'—':formatMoney(v,'IDR',locale);
 if(!rows.length&&data?.sharedCostTotal==null)return null;
 return <section data-legacy-shared-costs className="space-y-3"><h3 className="font-semibold">{t('Biaya bersama belum dialokasikan')}</h3><p className="text-sm text-amber-400">{t('Biaya bersama lama tidak termasuk total dan tidak dialokasikan otomatis ke B/L.')}</p>{data?.sharedCostTotal!=null&&<p data-shared-cost-total>{t('Nilai historis')}: {money(data.sharedCostTotal)}</p>}<DataTable rows={rows} mobileCards columns={[{key:'description',label:t('Uraian'),primary:true},{key:'amount',label:t('Nilai historis'),render:r=>money(r.totalAmount??r.actualAmount??r.estimatedAmount)},{key:'status',label:t('Status historis'),render:r=>t(r.status)}]}/></section>;
}
const sumKnown=rows=>{const priced=rows.filter(r=>r.pricingStatus!=='UNPRICED').map(r=>r.totalAmount??r.line?.amount??r.estimatedAmount).filter(v=>v!=null&&Number.isFinite(Number(v)));return priced.length?String(priced.reduce((sum,v)=>sum+Number(v),0)):rows.length?null:'0';};
export function ExpenseSummary({data,rows=[]}){
 const {t,locale}=useBL(),money=v=>v==null?'—':formatMoney(v,'IDR',locale);
 const work=data?.bonrateCost??(data?.byBill?.length?sumKnown(data.byBill.map(r=>({totalAmount:r.bonrateCost}))):sumKnown(rows.filter(r=>r.source==='BONRATE'))),additional=data?.manualCost??(data?.byBill?.length?sumKnown(data.byBill.map(r=>({totalAmount:r.manualCost}))):sumKnown(rows.filter(r=>r.source!=='BONRATE')));
 return <div data-expense-summary className="grid gap-3 sm:grid-cols-3">{[['Biaya pekerjaan',work],['Biaya tambahan',additional],['Total biaya tercatat',data?.totalCost]].map(([key,value])=><p key={key} className="rounded-lg border border-zinc-700/40 p-3 text-sm">{t(key)}<strong className="block text-lg">{money(value)}</strong></p>)}</div>;
}
export function ExpenseGroups({rows=[],byType}){
 const {t,locale}=useBL(),typeOf=r=>r.source==='BONRATE'?(r.rateType||'UNKNOWN'):(r.expenseComponent||'UNKNOWN');
 const groups=byType||[...new Set(rows.map(typeOf))].map(type=>{const group=rows.filter(r=>typeOf(r)===type);return {type,totalCost:sumKnown(group),count:group.length,unpricedCount:group.filter(r=>r.pricingStatus==='UNPRICED').length};});
 return <section data-expense-groups className="space-y-3"><h3 className="font-semibold">{t('Ringkasan per komponen')}</h3><DataTable rows={groups.map(r=>({...r,id:r.type}))} mobileCards columns={[{key:'type',label:t('Komponen biaya'),primary:true,render:r=>expenseComponents[r.type]?t(expenseComponents[r.type]):r.type==='UNKNOWN'?'—':r.type},{key:'count',label:t('Jumlah pekerjaan / entri')},{key:'totalCost',label:t('Total biaya'),render:r=>r.totalCost==null?'—':formatMoney(r.totalCost,'IDR',locale)},{key:'unpricedCount',label:t('Belum dihitung')}]}/></section>;
}

export const pricingReasonLabels={MISSING_SACK_QUANTITY:'Jumlah sak belum tersedia',MISSING_REGION:'Wilayah tarif belum ditetapkan',MISSING_DATE:'Tanggal selesai belum ditetapkan',MISSING_PRICE:'Harga upah belum ditetapkan',AMOUNT_OUT_OF_RANGE:'Hasil upah melebihi batas nominal',NO_RATE:'Belum ada tarif',MULTIPLE_BL:'Pekerjaan lintas B/L belum dialokasikan',MISSING_ACTUAL_WEIGHT:'Dasar tonase belum tersedia',WORK_NOT_ACTIVE:'Pekerjaan tidak aktif',BILL_UNAVAILABLE:'B/L tidak tersedia',NO_MATCHING_TARIFF:'Belum ada tarif',MISSING_RATE:'Belum ada tarif',AMBIGUOUS_TARIFF:'Tarif ambigu',AMBIGUOUS_RATE:'Tarif ambigu',MISSING_TONNAGE:'Dasar tonase belum tersedia',MISSING_TONNAGE_BASIS:'Dasar tonase belum tersedia',UNALLOCATED_MULTI_BL:'Pekerjaan lintas B/L belum dialokasikan',MULTI_BL_UNALLOCATED:'Pekerjaan lintas B/L belum dialokasikan'};
export default function OperationalCostTable({rows=[],showBill=false,purpose='COST'}){
 const {t,locale}=useBL(),revenue=purpose==='REVENUE';const money=value=>value==null?'—':formatMoney(value,'IDR',locale);
 const reason=row=>row.pricingReason==='MISSING_ACTUAL_AMOUNT'?'Nominal aktual belum tersedia':row.pricingReason==='MISSING_PRICE'?(revenue?'Harga layanan belum ditetapkan':'Harga biaya belum ditetapkan'):row.pricingReason==='AMOUNT_OUT_OF_RANGE'?(revenue?'Hasil layanan melebihi batas nominal':'Hasil biaya melebihi batas nominal'):pricingReasonLabels[row.pricingReason]||row.pricingReason;
 return <DataTable rows={rows} mobileCards empty={t(revenue?'Belum ada pendapatan bonrate.':'Belum ada biaya operasional.')} columns={[
  ...(showBill?[{key:'billNumber',label:t('B/L number'),render:r=>r.billId?<Link className="text-brand-400 hover:underline" to={`/bl-register/${r.billId}?tab=costs`}>{r.billNumber||r.billId}</Link>:r.billNumber||'—'}]:[]),
  ...(!revenue?[{key:'expenseComponent',label:t('Komponen biaya'),render:r=>expenseComponents[r.expenseComponent]?t(expenseComponents[r.expenseComponent]):'—'}]:[]),
  {key:'source',label:t(revenue?'Sumber pendapatan':'Sumber biaya'),render:r=>t(r.source==='BONRATE'?'Bonrate':'Manual')},
  {key:'description',label:t('Uraian'),primary:true,render:r=><>{r.description||r.line?.description||r.bonrateNumber||'—'}{r.tariffSnapshot?.operatingCostType&&<small className="block text-zinc-500">{r.tariffSnapshot.operatingCostType.code} · {r.tariffSnapshot.operatingCostType.name}</small>}</>},
  {key:'bonrateNumber',label:t('Nomor bonrate'),render:r=>r.bonrateNumber||r.workNumber||'—'},
  {key:'containerNumber',label:t('Container number'),render:r=>r.containerNumbers?.length?r.containerNumbers.join(', '):r.containerNumber||'—'},
  {key:'rateType',label:t('Jenis angkutan')},
  {key:'quantity',label:t('Jumlah'),render:r=>r.quantity??r.line?.quantity??'—'},
  {key:'unit',label:t('Satuan'),render:r=>r.unit??r.line?.unit??'—'},
  {key:'unitPrice',label:t('Harga satuan'),render:r=>r.pricingStatus==='UNPRICED'?'—':money(r.unitPrice??r.line?.unitPrice)},
  {key:'totalAmount',label:t(revenue?'Total pendapatan':'Total biaya'),render:r=>r.pricingStatus==='UNPRICED'?'—':money(r.totalAmount??r.line?.amount??r.estimatedAmount)},
  {key:'pricingStatus',label:t('Status tarif'),render:r=><>{t(r.pricingStatus==='UNPRICED'?'Belum dihitung':'Tercatat')}{r.pricingReason&&<small className="block text-amber-400">{t(reason(r))}</small>}</>},
 ]}/>;
}
