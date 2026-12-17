import {useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DataTable,DetailModal,Notice} from '../../components/jpt/Workspace';
import {useBL} from '../../i18n/bl.mjs';
import {printVoyagePacking,voyageConfig} from './voyagePackingPrint.mjs';
import VoyagePackingSource,{PackingRecipients} from './VoyagePackingSource';
import {isRegisterArchived} from './registerModel.mjs';
import {MAX_BILLS} from '../../../../shared/voyagePackingLimits.json';
export default function VoyagePacking(props){
 const identity=JSON.stringify([props.expectedJourneyId??null,props.outputScope??'VOYAGE',props.initialIds??[],props.lockSelection??false,props.expectedEditor??null,props.downloadOnly??false]);
 return <ScopedVoyagePacking key={identity} {...props}/>;
}
const savedManual=row=>row.sourceType==='BL_MANUAL'&&row.sources?.some(source=>source.category==='MANUAL');
const cargoLocked=(record,row)=>!!record.sourceDocument||row.sourceType==='PARTNER_PL'||savedManual(row);
function ScopedVoyagePacking({initialIds=[],filters={},onClose,onSaved,savedResults,autoPreview=true,lockSelection=false,expectedJourneyId,outputScope='VOYAGE',onEditBill,expectedEditor,downloadOnly=false}){
 const mounted=useRef(true),epoch=useRef(null),writing=useRef(false),printing=useRef(null);
 const identity=JSON.stringify([expectedJourneyId??null,outputScope,initialIds,lockSelection]);
 if(epoch.current?.identity!==identity)epoch.current={identity};
 const context=epoch.current,active=()=>mounted.current&&epoch.current===context;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;printing.current?.stop?.();};},[]);
 const editorChanged=()=>Error(language==='en'?'The saved Packing List revision changed. Return to the editor and review the latest revision.':'Revisi Packing List tersimpan berubah. Kembali ke editor dan periksa revisi terbaru.');
 const readBill=async id=>{const {data:bill}=await api.get('/bl-register/'+id);if(expectedEditor&&(bill?.id!==expectedEditor.id||bill.journeyId!==expectedJourneyId||bill.version!==expectedEditor.version||bill.registerData?.packingEditor?.revision!==expectedEditor.revision))throw editorChanged();return bill;};
 const validate=result=>{
  if(!result||result.documentScope!==outputScope||(expectedJourneyId!=null&&result.journeyId!==expectedJourneyId)||(lockSelection&&(!Array.isArray(result.selection)||result.selection.length!==initialIds.length||new Set(result.selection.map(r=>r.id)).size!==initialIds.length||initialIds.some(id=>!result.selection.some(r=>r.id===id)))))throw Error(language==='en'?'Packing List scope changed. Reload data.':'Lingkup Packing List berubah. Muat ulang data.');
  if(expectedEditor&&(result.selection?.[0]?.version!==expectedEditor.version||result.records?.[0]?.billId!==expectedEditor.id||result.records[0].editorRevision!==expectedEditor.revision))throw editorChanged();
  return result;
 };
 const requestPreview=async body=>validate((await api.post('/operations/voyage-packing/preview',{...body,outputScope,allowDraft:true})).data);
 const {t,language}=useBL(),[rows,setRows]=useState([]),[selected,setSelected]=useState(initialIds),[data,setData]=useState(null),[stage,setStage]=useState('SELECT'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[needsReload,setNeedsReload]=useState(false),[search,setSearch]=useState(''),[page,setPage]=useState(1),[total,setTotal]=useState(0),[limit,setLimit]=useState(10);
 const cache=useRef(new Map()),blob=useRef(null),scope=JSON.stringify(filters),previewGeneration=useRef(0),latest=useRef(null);
 latest.current={data,stage,busy,needsReload};
 const generation=previewGeneration.current;
 const invalidate=()=>{previewGeneration.current++;blob.current=null;printing.current?.stop?.();};
 const setWorking=value=>{latest.current.busy=value;setBusy(value);};
 const applyPreview=result=>{invalidate();latest.current.data=result;latest.current.stage='PREVIEW';setData(result);setStage('PREVIEW');};
 const currentPreview=()=>active()&&previewGeneration.current===generation&&latest.current.data===data;
 const oversized=initialIds.length>MAX_BILLS||selected.length>MAX_BILLS,limitMessage=language==='en'?`Select no more than ${MAX_BILLS} B/L. The entire selection is blocked; no subset has been selected.`:`Pilih maksimal ${MAX_BILLS} B/L. Seluruh pilihan diblokir; tidak ada bagian pilihan yang diambil.`;
 useEffect(()=>{let alive=true;if(initialIds.length>MAX_BILLS){setSelected(initialIds);setRows([]);setData(null);setStage('SELECT');invalidate();setWorking(false);return;}setWorking(true);setError('');const load=initialIds.length?Promise.all(initialIds.map(readBill)):api.get('/bl-register',{params:{...JSON.parse(scope),search,limit,page,archived:'active'}}).then(r=>{if(alive)setTotal(r.data.total||0);return r.data.data;});load.then(async values=>{if(!alive)return;values.forEach(r=>cache.current.set(r.id,r));setRows(values);if(initialIds.length&&autoPreview){const result=await requestPreview({selection:values.map(r=>({id:r.id,version:r.version}))});if(alive)applyPreview(result);}}).catch(e=>{if(alive)setError(e.response?.data?.message||e.message);}).finally(()=>{if(alive)setWorking(false);});return()=>{alive=false;};},[scope,search,page,limit,initialIds.join(','),autoPreview,outputScope,expectedJourneyId]);
 const requireReload=()=>{invalidate();latest.current.needsReload=true;setNeedsReload(true);};
 const errorMessage=async e=>{let message=e.response?.data?.message||e.message;if(e.response?.data instanceof Blob)try{message=JSON.parse(await e.response.data.text()).message||message;}catch{}return message;};
 const handleError=async e=>{if(!active())return;if(data&&e.response?.status===409)requireReload();const message=await errorMessage(e);if(active())setError(message);};
 const choose=async()=>{if(!currentPreview()||writing.current||latest.current.busy||latest.current.stage!=='SELECT'||oversized||!selected.length)return;setWorking(true);setError('');try{const values=await Promise.all((lockSelection?initialIds:selected).map(readBill));if(!active())return;values.forEach(r=>cache.current.set(r.id,r));const result=await requestPreview({selection:values.map(r=>({id:r.id,version:r.version}))});if(active())applyPreview(result);}catch(e){await handleError(e);}finally{if(active())setWorking(false);}};
 const change=patch=>{if(downloadOnly||!active()||writing.current||latest.current.busy||latest.current.stage!=='EDIT')return;invalidate();setData(old=>({...old,...(typeof patch==='function'?patch(old):patch)}));};
 const record=(id,patch)=>change(old=>({records:old.records.map(r=>r.billId===id?{...r,...Object.fromEntries(Object.entries(patch).filter(([key])=>!r.sourceDocument||key==='order'))}:r)}));
 const row=(id,key,patch)=>change(old=>({records:old.records.map(r=>r.billId===id?{...r,rows:r.rows.map(c=>c.key===key?{...c,...Object.fromEntries(Object.entries(patch).filter(([field])=>!cargoLocked(r,c)||field==='notes'||field==='order'))}:c)}:r)}));
 const source=async(key,sourceType)=>{if(downloadOnly||!currentPreview()||writing.current||latest.current.busy||latest.current.stage!=='EDIT'||latest.current.needsReload||!data.records.some(r=>!r.sourceDocument&&r.rows.some(c=>c.key===key&&!savedManual(c))))return;invalidate();setWorking(true);setError('');try{const config=voyageConfig(data);config.rows=config.rows.map(r=>r.key===key?{key,sourceType,notes:r.notes}:r);const next=await requestPreview({selection:data.selection,config});if(active())setData(next);}catch(e){await handleError(e);}finally{if(active())setWorking(false);}};
 const preview=async()=>{if(!currentPreview()||writing.current||latest.current.busy||latest.current.stage!=='EDIT'||latest.current.needsReload)return;setWorking(true);setError('');try{const next=await requestPreview({selection:data.selection,config:voyageConfig(data)});if(active())applyPreview(next);}catch(e){await handleError(e);}finally{if(active())setWorking(false);}};
 const editAgain=async()=>{if(downloadOnly||!currentPreview()||writing.current||latest.current.busy||latest.current.needsReload||!['PREVIEW','RESULT'].includes(latest.current.stage))return;setWorking(true);setError('');try{if(stage==='RESULT'){const current=await Promise.all(data.selection.map(r=>readBill(r.id)));if(!active())return;setData(old=>({...old,selection:current.map(r=>({id:r.id,version:r.version}))}));}invalidate();latest.current.stage='EDIT';setStage('EDIT');}catch(e){await handleError(e);}finally{if(active())setWorking(false);}};
 const reload=async()=>{if(!currentPreview()||writing.current||latest.current.busy||!latest.current.needsReload)return;invalidate();setWorking(true);setError('');try{
  const current=await Promise.all(data.selection.map(r=>readBill(r.id))),selection=current.map(r=>({id:r.id,version:r.version}));
  if(!active())return;
  current.forEach(r=>cache.current.set(r.id,r));
  const fresh=await requestPreview({selection}),config=voyageConfig(data),freshRecords=new Map(fresh.records.map(r=>[r.billId,r])),freshRows=new Map(fresh.records.flatMap(r=>r.rows.map(c=>[c.key,{record:r,row:c}])));
  if(!active())return;
  config.records=config.records.filter(r=>freshRecords.has(r.billId)).map(r=>freshRecords.get(r.billId).sourceDocument?{billId:r.billId,order:r.order}:r);
  config.rows=config.rows.flatMap(r=>{
   const next=freshRows.get(r.key);if(!next)return [];
   return [cargoLocked(next.record,next.row)||['PARTNER_PL','PACKING_EDITOR'].includes(r.sourceType)?{key:r.key,sourceType:next.row.sourceType,notes:r.notes,order:r.order}:r];
  });
  const next=await requestPreview({selection,config});
  if(!active())return;
  applyPreview(next);latest.current.needsReload=false;setNeedsReload(false);
  }catch(e){await handleError(e);}finally{if(active())setWorking(false);}};
  const download=(workbook,draft=false)=>{
   const url=URL.createObjectURL(workbook),a=document.createElement('a'),number=(data.number||'PL').replace(/[^a-zA-Z0-9_-]/g,'_');
   a.href=url;a.download=(draft?'DRAF-':'')+number+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const print=()=>{
  const job={};printing.current=job;
  const onDone=()=>{if(printing.current===job)printing.current=null;};
  try{job.stop=printVoyagePacking(data,{isCurrent:currentPreview,onDone});}catch(error){onDone();throw error;}
 };
 const output=async format=>{
   const current=latest.current;
   if(!data||!currentPreview()||writing.current||current.busy||current.needsReload||format==='PDF'&&printing.current||!['PREVIEW','RESULT'].includes(current.stage))return;
   writing.current=true;setWorking(true);setError('');
   try{
    validate(data);
    if(downloadOnly||data.draft){
     if(format==='PDF')print();
     else{
      const response=await api.post('/operations/voyage-packing/draft-export',{selection:data.selection,outputScope,config:voyageConfig(data),fingerprint:data.fingerprint},{responseType:'blob'});
      if(currentPreview())download(response.data,!!data.draft);
     }
     return;
    }
    if(!blob.current){
     const response=await api.post('/operations/voyage-packing',{selection:data.selection,outputScope,config:voyageConfig(data),fingerprint:data.fingerprint,confirmed:true},{responseType:'blob'});
     if(!currentPreview())return;
     blob.current=response.data;latest.current.stage='RESULT';setStage('RESULT');
     await onSaved?.();
     if(!currentPreview())return;
    }
    if(format==='PDF')print();else download(blob.current);
   }catch(e){
    if(!currentPreview())return;
    if(!blob.current&&e.response?.status===409)requireReload();
    const message=await errorMessage(e);
    if(active())setError(blob.current?t('Rekap sudah tersimpan. Unduh hasil tanpa menerbitkan ulang.')+' '+message:message);
   }finally{writing.current=false;if(active())setWorking(false);}
  };
 const input=(label,key,type='text')=><label className="block text-sm">{t(label)}<input className="input-field" aria-label={t(label)} type={type} value={type==='date'?data[key]?.slice(0,10)||'':data[key]||''} maxLength={key==='notes'?2000:200} onChange={e=>change({[key]:e.target.value})}/></label>;
 const blockingIds=new Set(data?.blockingBillIds??(data?.draft?data.records.map(record=>record.billId):[]));
 const outputDisabled=busy||needsReload||!data;
 return <DetailModal title="Packing List Pengiriman" onClose={()=>{if(active()&&!latest.current.busy)onClose();}} actions={stage==='SELECT'?<Button disabled={busy||oversized||!selected.length} onClick={choose}>{t('Siapkan rekap')} ({selected.length})</Button>:stage==='EDIT'?<><Button variant="secondary" disabled={busy||needsReload} onClick={preview}>{t('Kembali')}</Button><Button disabled={busy||needsReload} onClick={preview}>{t('Pratinjau rekap')}</Button></>:<>{!downloadOnly&&data?.records.some(r=>!r.sourceDocument)&&<Button variant="secondary" disabled={outputDisabled} onClick={editAgain}>{t('Ubah rincian')}</Button>}<Button disabled={outputDisabled} onClick={()=>output('PDF')}>{t('Cetak / Simpan PDF')}</Button><Button variant="secondary" disabled={outputDisabled} onClick={()=>output('EXCEL')}>{t('Unduh Excel')}</Button></>}><div className="space-y-4" data-voyage-packing data-stage={stage}><Notice message={oversized?limitMessage:error}/>{data?.draft&&<p role="status" className="text-xs text-amber-700"><strong>DRAF</strong> · {language==='en'?'Incomplete data. PDF and Excel are not saved as a final Packing List.':'Data belum lengkap. PDF dan Excel tidak disimpan sebagai Packing List final.'}</p>}{needsReload&&<Button variant="secondary" disabled={busy} onClick={reload}>{t('Muat ulang dan tinjau')}</Button>}{(data?.warnings||[]).map(w=><p key={w} className="text-sm text-amber-600">{w}</p>)}

 {stage==='SELECT'&&<><input className="input-field" aria-label={t('Cari B/L untuk rekap')} placeholder={t('Cari B/L untuk rekap')} value={search} disabled={initialIds.length>0} onChange={e=>{setSearch(e.target.value);setPage(1);}}/><DataTable pagination={initialIds.length?undefined:{page,limit,total,onPageChange:setPage,onLimitChange:value=>{setLimit(value);setPage(1);},server:true,loading:busy}} mobileCards rows={rows} columns={[{key:'select',label:'Pilih',width:50,render:r=><input aria-label={`${t('Pilih')} ${r.billNumber||r.id}`} type="checkbox" disabled={lockSelection||busy||isRegisterArchived(r)||selected.length>=MAX_BILLS&&!selected.includes(r.id)} checked={selected.includes(r.id)} onChange={e=>{if(!active()||lockSelection||latest.current.busy||latest.current.stage!=='SELECT'||isRegisterArchived(r))return;const checked=e.target.checked;setSelected(old=>checked?(old.includes(r.id)||old.length>=MAX_BILLS?old:[...old,r.id]):old.filter(id=>id!==r.id));}}/>},{key:'billNumber',label:'Nomor B/L',primary:true},{key:'vesselName',label:'Kapal'},{key:'voyageNumber',label:'Voyage'},{key:'containers',label:'Kontainer',render:r=>r.containers?.length??0}]}/></>}
 {stage==='EDIT'&&data&&<fieldset disabled={busy} className="space-y-4"><div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">{input('Judul cetak','title')}{input('Nomor rekap','number')}{input('Kapal cetak','vesselName')}{input('Voyage cetak','voyageNumber')}{!data.journeyId&&<>{input('Tanggal berangkat','departureDate','date')}{input('Tanggal tiba','arrivalDate','date')}{input('Batas storage','storageUntil','date')}{input('Mulai demurrage','demurrageFrom','date')}</>}{input('Catatan rekap','notes')}</div>
 {data.journeyId&&<section data-packing-journey-dates className="rounded-lg border border-brand-500/20 p-3 text-sm space-y-2"><Link className="text-brand-500 underline" to={'/shipments/'+data.journeyId}>{t('Mengikuti jadwal pengiriman kapal')}</Link><dl className="grid sm:grid-cols-2 gap-2">{[['departureDate','Tanggal berangkat'],['arrivalDate','Tanggal tiba'],['storageUntil','Batas storage'],['demurrageFrom','Mulai demurrage']].map(([key,label])=><div key={key}><dt>{t(label)}</dt><dd>{data[key]?.slice(0,10)||'—'}</dd></div>)}</dl></section>}

 {data.records.map(r=><details key={r.billId} className="rounded-xl border border-zinc-700 p-4" open><summary className="font-semibold cursor-pointer">{r.billNumber} · {r.rows.length} {t('Kontainer')}</summary><div className="grid sm:grid-cols-3 gap-3 my-3">{[['sender','Pengirim cetak'],['recipient','Penerima / tujuan lapangan'],['order','Urutan B/L']].map(([key,label])=><label className="block text-sm" key={key}>{t(label)}<input aria-label={`${t(label)} ${r.billNumber}`} className="input-field" disabled={!!r.sourceDocument&&key!=='order'} type={key==='order'?'number':'text'} min="0" max={key==='order'?1000:undefined} maxLength={250} value={r[key]??''} onChange={e=>record(r.billId,{[key]:e.target.value})}/></label>)}</div><p className="text-xs text-zinc-500 mb-3">{t('Nama asli dokumen')}: {r.sourceSender||'—'} → {r.sourceRecipient||'—'}</p>
 {r.rows.map(c=><div key={c.key} className="rounded-lg bg-brand-500/5 p-3 mb-2"><p className="font-medium text-sm">{c.number} / {c.seal||'—'}</p><VoyagePackingSource row={c} busy={busy||!!r.sourceDocument||savedManual(c)} onChange={type=>source(c.key,type)}/>{savedManual(c)&&<p className="text-xs text-zinc-500">{language==='en'?'Cargo follows the saved manual source. Edit the manual source before creating the Packing List.':'Muatan mengikuti sumber manual tersimpan. Ubah sumber manual sebelum membuat Packing List.'}</p>}<div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-2 mt-2">{[['description','Uraian cetak'],['quantity','Jumlah kemasan'],['unit','Satuan'],['notes','Catatan kontainer']].map(([key,label])=><label className="block text-xs" key={key}>{t(label)}<input className="input-field" aria-label={`${t(label)} ${c.number}`} disabled={cargoLocked(r,c)&&key!=='notes'} type={key==='quantity'?'number':'text'} min="0" step="1" maxLength={key==='unit'?30:500} value={c[key]??''} onChange={e=>row(r.billId,c.key,{[key]:e.target.value})}/></label>)}</div></div>)}</details>)}
 </fieldset>}
 {(stage==='PREVIEW'||stage==='RESULT')&&data&&<><div className="rounded-lg bg-brand-500/5 p-3 text-sm"><strong>{data.title} · {data.vesselName} / {data.voyageNumber}</strong><p>{data.records.length} B/L · {data.containerCount} {t('Kontainer')} · {data.groups.length} {t('Kelompok cetak')}</p></div>{data.groups.map(g=><section key={g.key} className="border border-zinc-700 rounded-lg p-4 space-y-2"><p><strong>{t('Pengirim cetak')}:</strong> {g.sender||''}</p><p><strong>{t('Penerima / tujuan lapangan')}:</strong> {g.recipient||''}</p><p className="text-xs break-all">B/L: {g.billNumbers.join(', ')}</p><DataTable mobileCards rows={g.rows} columns={[{key:'number',label:'Kontainer / Segel',primary:true,render:c=><>{c.number}<small className="block text-zinc-500">{c.seal||''}</small></>},{key:'description',label:'Uraian cetak',render:c=>c.description||''},{key:'quantity',label:'Jumlah kemasan',render:c=>c.quantity==null?'':`${c.quantity} ${c.unit||''}`},{key:'recipients',label:'Rincian penerima',render:c=><PackingRecipients row={c} headerRecipient={g.recipient}/>},{key:'notes',label:'Catatan',render:c=>c.notes||''}]}/></section>)}{stage==='RESULT'&&<p role="status" className="text-sm text-emerald-500">{t('Rekap tersimpan pada setiap B/L terpilih. PDF dan Excel memakai data yang sama.')}</p>}</>}
 {lockSelection&&outputScope==='VOYAGE'&&data&&['PREVIEW','RESULT'].includes(stage)&&<section data-voyage-packing-bills className="rounded-lg border border-current/15 p-3 text-sm">
  <h3 className="font-semibold">{language==='en'?'Included B/L':'B/L yang ikut dalam Packing List'}</h3>
  <ul className="mt-2 max-h-56 divide-y divide-current/10 overflow-auto">{data.records.map(record=><li key={record.billId} data-voyage-included-bill data-bill-id={record.billId} className="flex flex-wrap items-center justify-between gap-2 py-2">
   <span className="min-w-0 break-words">{record.billNumber||record.billId}</span>
   {blockingIds.has(record.billId)&&onEditBill&&<button type="button" data-voyage-fix-bill className="btn-secondary" disabled={busy} onClick={()=>{if(active()&&!latest.current.busy&&latest.current.data===data)onEditBill(record.billId);}}>{language==='en'?'Complete PL':'Lengkapi PL'}</button>}
  </li>)}</ul>
 </section>}
 {savedResults&&<div className="space-y-3 border-t pt-3">{savedResults}</div>}
 </div></DetailModal>;
}
