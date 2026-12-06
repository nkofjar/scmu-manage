import {useBL} from '../../i18n/bl.mjs';
import {workContainerNumbers} from './driverDeliveriesModel.mjs';
export default function DriverContainerFields({form,containers=[],onChange,disabled=false}){
 const {t}=useBL(),selected=workContainerNumbers(form),choices=[...containers,...selected.filter(number=>!containers.some(c=>c.number===number)).map(number=>({number}))];
 return <fieldset disabled={disabled} className="space-y-2 min-w-0"><legend className="text-sm">{t('Kontainer')}</legend><div className="flex flex-wrap gap-3">{choices.map(c=><label key={c.number} className="flex items-center gap-2 text-sm min-w-0"><input type="checkbox" aria-label={`${t('Kontainer')} ${c.number}`} checked={selected.includes(c.number)} onChange={e=>onChange('containerNumbers',e.target.checked?[...selected,c.number]:selected.filter(n=>n!==c.number))}/><span className="break-all">{c.number} · {c.size||'?'} feet</span></label>)}</div></fieldset>;
}
