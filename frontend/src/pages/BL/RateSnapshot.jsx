import {DataTable} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {formatMoney} from '../../utils/format.mjs';
export function RateSnapshot({snapshot}){
 const {t,locale}=useBL();if(!snapshot)return null;
 return <div className="space-y-3" data-driver-rate-snapshot><p className="font-medium">{snapshot.planLabel} · {snapshot.rbCount} RB + {snapshot.rkCount} RK</p><DataTable pagination={false} mobileCards rows={snapshot.lines.map((r,i)=>({...r,id:i}))} columns={[{key:'code',label:'Tarif',primary:true},{key:'rateType',label:'RB / RK'},{key:'quantity',label:'Jumlah'},{key:'unit',label:'Satuan',render:r=>t(r.unit)},{key:'unitPrice',label:'Harga satuan',render:r=>formatMoney(r.unitPrice,'IDR',locale)},{key:'amount',label:'Total',render:r=>formatMoney(r.amount,'IDR',locale)}]}/><p className="font-semibold text-right">{t('Total')}: {formatMoney(snapshot.amount,'IDR',locale)}</p></div>;
}
