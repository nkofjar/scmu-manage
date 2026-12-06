import {useEffect,useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DetailModal,Notice} from '../../components/jpt/Workspace';
import BLPackingWorkspace from '../BL/BLPackingWorkspace';
import {isRegisterDeleted} from '../BL/registerModel.mjs';
import {useBL} from '../../i18n/bl.mjs';
export default function JourneyBillPacking(props){
 const {t}=useBL();
 if(![props.journeyId,props.billId].every(value=>typeof value==='string'&&value.trim()))return <DetailModal title="Kelola PL" onClose={props.onClose}><Notice message={t('B/L tidak tersedia pada pengiriman ini.')}/></DetailModal>;
 return <ScopedJourneyBillPacking key={JSON.stringify([props.journeyId,props.billId])} {...props}/>;
}
function ScopedJourneyBillPacking({journeyId,billId,readOnly=false,onClose,onChanged}){
 const {t}=useBL(),[bill,setBill]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[stale,setStale]=useState(false),epoch=useRef(0),active=useRef(true);
 const load=async(notify=true)=>{
  if(!active.current)return;
  const token=++epoch.current,current=()=>active.current&&token===epoch.current;
  setLoading(true);setError('');
  try{
   const {data}=await api.get('/bl-register/'+billId);
   if(!current())return;
   if(!data||data.id!==billId||data.journeyId!==journeyId||isRegisterDeleted(data)){
    setBill(null);throw Error(t('B/L tidak tersedia pada pengiriman ini.'));
   }
   setBill(data);
   if(notify)await onChanged?.();
   if(current())setStale(false);
  }catch(e){if(current()){setStale(true);setError(e.response?.data?.message||e.message);}}
  finally{if(current())setLoading(false);}
 };
 useEffect(()=>{active.current=true;load(false);return()=>{active.current=false;epoch.current++;};},[journeyId,billId]);
 const close=()=>{active.current=false;epoch.current++;onClose?.();};
 return <DetailModal title="Kelola PL" onClose={close}><div data-journey-bill-packing><Notice message={error}/>{error&&<Button variant="secondary" disabled={loading} onClick={()=>load()}>{t('Muat ulang')}</Button>}{loading&&!bill&&<p>{t('Memuat…')}</p>}{bill&&<><h2 className="font-semibold mb-4">{bill.billNumber}</h2><BLPackingWorkspace bill={readOnly||stale?{...bill,archived:true}:bill} onChanged={load}/></>}</div></DetailModal>;
}
