import {useEffect,useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DetailModal,Notice} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import PackingListEditor from '../BL/PackingListEditor';
import VoyagePacking from '../BL/VoyagePacking';
import {editorLocked,versioned} from '../BL/packingListEditorModel.mjs';
import {packingEditorText} from '../BL/packingListEditorText.mjs';
import {isRegisterDeleted} from '../BL/registerModel.mjs';
import PartnerPackingUpload from './PartnerPackingUpload';

export default function JourneyPackingEditor({journeyId,billId,readOnly,onChanged,onClose}){
 const {language}=useBL(),english=language==='en';
 const [bill,setBill]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[printing,setPrinting]=useState(false);
 const active=useRef(false),readGeneration=useRef(0),closeRequestRef=useRef(null),live=useRef(null),legacyGuardRef=useRef(null),legacyBusy=useRef(false),legacyInFlight=useRef(false);
 const [,setLegacyBusy]=useState(false),[showLegacy,setShowLegacy]=useState(false),text=packingEditorText(language);
 live.current={bill,readOnly,printing,onChanged};
 const owns=data=>data?.id===billId&&data.journeyId===journeyId&&(!data.journey?.id||data.journey.id===journeyId)&&!isRegisterDeleted(data)&&!data.deletedAt&&versioned(data.version);
 const load=async()=>{
  if(!active.current)return;
  const generation=++readGeneration.current,current=()=>active.current&&readGeneration.current===generation;
  setLoading(true);setError('');
  try{
   const {data}=await api.get('/bl-register/'+encodeURIComponent(billId));
   if(!current())return;
   if(!owns(data))throw Error(english?'This B/L is not available in this shipment.':'B/L tidak tersedia pada pengiriman ini.');
   setBill(data);
  }catch(error){if(current()){setBill(null);setError(error.response?.data?.message||error.message);}}
  finally{if(current())setLoading(false);}
 };
 useEffect(()=>{active.current=true;load();return()=>{active.current=false;readGeneration.current++;};},[journeyId,billId]);
 const close=()=>{if(!active.current||legacyInFlight.current)return;active.current=false;readGeneration.current++;onClose();};
 const notifyLegacy=async fresh=>{
  if(!active.current)return;
  const before=live.current.bill;
  if(fresh&&(!owns(fresh)||fresh.jobId!==before?.jobId||fresh.version<before.version))throw Error(text('badRead'));
  await live.current.onChanged?.(fresh);
  if(active.current&&fresh)setBill(current=>!current||current.version<=fresh.version?fresh:current);
 };
 const changeLegacyBusy=(busy,stale)=>{if(active.current){legacyInFlight.current=busy;legacyBusy.current=busy||stale;setLegacyBusy(legacyBusy.current);}};
 const openPrint=receipt=>{
  const current=live.current;
  const revision=receipt?.registerData?.packingEditor?.revision;
  if(active.current&&!current.readOnly&&!current.printing&&current.bill&&!editorLocked(current.bill)&&owns(receipt)&&receipt.version>=current.bill.version&&typeof revision==='string'&&revision&&!editorLocked(receipt))setPrinting({id:billId,version:receipt.version,revision});
 };
 if(printing&&!readOnly)return <VoyagePacking initialIds={[billId]} lockSelection autoPreview outputScope="BILL" expectedJourneyId={journeyId} expectedEditor={printing} onClose={()=>{setPrinting(false);setBill(null);void load();}} onSaved={onChanged}/>;
 return <DetailModal title={english?'Packing List Editor':'Editor Packing List'} width="max-w-[96rem]" onClose={()=>{if(closeRequestRef.current)closeRequestRef.current();else close();}}>
  <Notice message={error}/>{loading&&<p>{english?'Loading B/L…':'Memuat B/L…'}</p>}
  {error&&<Button variant="secondary" disabled={loading} onClick={load}>{english?'Reload B/L':'Muat ulang B/L'}</Button>}
  {bill&&<PackingListEditor bill={bill} readOnly={readOnly||editorLocked(bill)} onChanged={notifyLegacy} onClose={close} onPrint={openPrint} closeRequestRef={closeRequestRef} legacyBusy={legacyBusy} legacyGuardRef={legacyGuardRef}
   renderLegacy={paused=><details onToggle={event=>setShowLegacy(event.currentTarget.open)} className="mt-4 border-t border-zinc-500/30 pt-3 text-sm"><summary className="cursor-pointer font-medium">{text('legacyTitle')}</summary><PartnerPackingUpload bill={bill} readonly={readOnly||editorLocked(bill)} visible={showLegacy} onChanged={notifyLegacy} mutationPaused={paused} canMutate={()=>legacyGuardRef.current?.()===true} onActivity={changeLegacyBusy}/></details>}/>}
 </DetailModal>;
}
