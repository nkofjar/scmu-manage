
import {useEffect,useRef} from 'react';
import api from '../../api/client';

import {DetailModal,Notice,useResource} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import VoyagePacking from '../BL/VoyagePacking';
import {isRegisterArchived} from '../BL/registerModel.mjs';


export default function ShipmentPackingDialog(props){
 return <ScopedShipmentPackingDialog key={props.journeyId} {...props}/>;
}
function ScopedShipmentPackingDialog({journeyId,onClose,onSaved,onEditBill}){
 const {t}=useBL(),resource=useResource('/journeys/'+journeyId);
 const alive=useRef(true),currentJourney=useRef(null);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const journey=resource.loadedUrl==='/journeys/'+journeyId&&resource.data?.id===journeyId?resource.data:null;
 currentJourney.current=journey;
 const reload=async()=>{if(!alive.current)return;const current=(await api.get('/journeys/'+journeyId)).data;if(!alive.current)return;if(current?.id!==journeyId)throw Error(t('B/L tidak tersedia pada pengiriman ini.'));resource.update(current);await onSaved?.();};
 if(!journey)return <DetailModal title="Packing List Pengiriman" onClose={onClose}><Notice message={resource.error}/><p>{t('Memuat pengiriman…')}</p></DetailModal>;
 const bills=journey.bills.filter(b=>!isRegisterArchived(b));
 const editBill=id=>{if(alive.current&&currentJourney.current===journey&&bills.some(bill=>bill.id===id))onEditBill?.(id);};
 const blocked=isRegisterArchived(journey)||!bills.length;
 if(blocked)return <DetailModal title="Packing List Pengiriman" onClose={onClose}><p>{t(isRegisterArchived(journey)?'Pengiriman hanya baca.':'Belum ada B/L pada pengiriman ini.')}</p></DetailModal>;
 return <VoyagePacking initialIds={bills.map(b=>b.id)} lockSelection expectedJourneyId={journeyId} autoPreview onClose={onClose} onSaved={reload} onEditBill={onEditBill?editBill:undefined}/>;
}
