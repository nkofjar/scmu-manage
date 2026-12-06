import {Link} from 'react-router-dom';
import {Button} from '../../components/common';
import {DataTable,Notice,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {formatMoney} from '../../utils/format.mjs';
import OperationalCostTable,{ExpenseSummary,ExpenseGroups,SharedExpenseHistory,hasRevenueHistory} from '../BL/OperationalCostTable';

export default function JourneyCosts({journey}){
 const {t,locale}=useBL(),resource=useResource(`/journeys/${journey.id}/costs`);
 const money=value=>value==null?'—':formatMoney(value,'IDR',locale),history=resource.data?.workRevenues||resource.data?.revenues||[];
 return <section className="space-y-4" data-journey-costs>
  <div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-lg font-semibold">{t('Rekap Biaya Operasional')}</h2><p className="text-sm text-zinc-500">{t('Hanya baca. Tambah dan kelola biaya melalui B/L terkait.')}</p></div><Button variant="secondary" disabled={resource.loading} onClick={resource.reload}>{t('Muat ulang data')}</Button></div>
  <Notice message={resource.error}/>
  <ExpenseSummary data={resource.data} rows={resource.data?.data||[]}/>
  <DataTable rows={resource.data?.byBill||[]} mobileCards empty={resource.loading?t('Memuat...'):t('Belum ada biaya operasional.')} columns={[
   {key:'billNumber',label:t('B/L number'),primary:true,render:r=><Link className="text-brand-400 hover:underline" to={`/bl-register/${r.billId}?tab=costs`}>{r.billNumber||r.billId}</Link>},
   {key:'bonrateCost',label:t('Biaya pekerjaan'),render:r=>money(r.bonrateCost)},
   {key:'manualCost',label:t('Biaya tambahan'),render:r=>money(r.manualCost)},
   {key:'totalCost',label:t('Total biaya'),render:r=>money(r.totalCost)},
   {key:'unpricedCount',label:t('Belum dihitung')},
  ]}/>
  <ExpenseGroups rows={resource.data?.data||[]} byType={resource.data?.byType}/>
  <section className="space-y-3" data-journey-expenses><h3 className="font-semibold">{t('Rincian biaya per B/L')}</h3>{Number(resource.data?.unpricedCount)>0&&<p className="text-sm text-amber-400">{t('Belum dihitung')}: {resource.data.unpricedCount} · {t('Biaya tanpa tarif tidak termasuk total.')}</p>}<OperationalCostTable showBill rows={resource.data?.data||[]}/></section>
  <SharedExpenseHistory data={resource.data}/>
  {hasRevenueHistory(history,resource.data?.unpricedRevenueCount||resource.data?.revenueCount)&&<details className="space-y-3" data-journey-revenue><summary className="cursor-pointer text-sm text-zinc-400">{t('Riwayat pendapatan (terpisah dari biaya)')}</summary><p>{t('Total pendapatan tercatat')}: {money(resource.data?.revenueTotal??resource.data?.totalRevenue)}</p><p className="text-sm text-zinc-400">{t('Pendapatan tercatat belum berarti diterima.')}</p>{Number(resource.data?.unpricedRevenueCount)>0&&<p className="text-sm text-amber-400">{t('Pendapatan tanpa tarif tidak termasuk total.')}</p>}<OperationalCostTable showBill purpose="REVENUE" rows={history}/></details>}
 </section>;
}
