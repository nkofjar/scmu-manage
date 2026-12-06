
import {useEffect,useRef} from 'react';
import api from '../../api/client';

import {DetailModal,Notice,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import VoyagePacking from '../BL/VoyagePacking';
import {isRegisterArchived,isRegisterDeleted} from '../BL/registerModel.mjs';


export default function ShipmentPackingDialog({journeyId,onClose,onSaved}){
 return <ScopedShipmentPackingDialog key={journeyId} journeyId={journeyId} onClose={onClose} onSaved={onSaved}/>;
}
function ScopedShipmentPackingDialog({journeyId,onClose,onSaved}){
 const {t}=useBL(),resource=useResource('/journeys/'+journeyId);
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const journey=resource.loadedUrl==='/journeys/'+journeyId&&resource.data?.id===journeyId?resource.data:null;
 const reload=async()=>{if(!alive.current)return;const current=(await api.get('/journeys/'+journeyId)).data;if(!alive.current)return;if(current?.id!==journeyId)throw Error(t('B/L tidak tersedia pada pengiriman ini.'));resource.update(current);await onSaved?.();};
 if(!journey)return <DetailModal title="Packing List Pengiriman" onClose={onClose}><Notice message={resource.error}/><p>{t('Memuat pengiriman…')}</p></DetailModal>;
 const bills=journey.bills.filter(b=>!isRegisterArchived(b));
 const independent=b=>{const document=b.registerData?.partnerPackingDocument;return document&&typeof document==='object'&&!Array.isArray(document)&&['READY','PARTIAL','UNREADABLE'].includes(document.status);};
 const incomplete=bills.map(b=>({bill:b,reasons:[!b.billNumber?.trim()&&'Lengkapi nomor B/L',!independent(b)&&(!b.containers?.length||b.containers.some(c=>!c.number?.trim()))&&'Lengkapi nomor kontainer'].filter(Boolean)})).filter(b=>b.reasons.length);
 const blocked=isRegisterDeleted(journey)||isRegisterArchived(journey)||!bills.length||!journey.vesselName?.trim()||!journey.voyageNumber?.trim()||incomplete.length;
 if(blocked)return <DetailModal title="Packing List Pengiriman" onClose={onClose}><p>{t(journey.archived||journey.deleted?'Pengiriman hanya baca.':'Lengkapi nomor B/L, kapal, dan voyage terlebih dahulu.')}</p>{!journey.archived&&!journey.deleted&&incomplete.length>0&&<><p className="mt-3">{t('Packing List harus memuat semua B/L aktif. Perbaiki data berikut sebelum melanjutkan.')}</p><ul className="mt-3 space-y-2">{incomplete.map(({bill:b,reasons})=><li key={b.id}><a className="text-brand-500 underline" href={'/bl-register/'+b.id}>{b.billNumber?.trim()||b.id}</a>: {reasons.map(reason=>t(reason)).join('; ')}</li>)}</ul></>}</DetailModal>;
 return <VoyagePacking initialIds={bills.map(b=>b.id)} lockSelection expectedJourneyId={journeyId} autoPreview onClose={onClose} onSaved={reload}/>;
}
