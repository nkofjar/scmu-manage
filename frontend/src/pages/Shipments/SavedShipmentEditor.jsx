import {useEffect,useId,useRef,useState} from 'react';
import api from '../../api/client';
import {Button} from '../../components/common';
import {DetailModal,Notice} from '../../components/jpt/Workspace';
import DocumentPreview from '../../components/jpt/DocumentPreview';
import {useBL} from '../../i18n/bl.mjs';
import {ManualPackingFields} from '../BL/ManualShipmentEntry';
import ShipmentBatchWorkspace from '../BL/ShipmentBatchWorkspace';
import {editorFiles,editorLocked,editorPaper,editableDraft,localFingerprint} from '../BL/packingListEditorModel.mjs';
import {emptyManualBill,manualJourneyFields} from '../BL/manualShipmentModel.mjs';
import {activePacking,applyBillSource,applyPackingSource,canAttachBillSource,changeActivePacking,changeBillPacking,detachBillSource,packingSourceEndpoint,stagedBillSource,stagedPackingSource,unifiedBillPacking} from '../BL/manualShipmentModel.mjs';
import {applyTemplatePackingSource,changeTemplateOperations,changeTemplatePacking,hydrateTemplate,matchesTemplateWrite,resetTemplatePacking,templateCommand,templateDeadlineFields,templateDirty,validTemplateEnvelope} from './savedShipmentModel.mjs';
import '../BL/shipmentBatchWorkspace.css';

const errorText=error=>error?.response?.data?.message||error?.message;
const fields={billNumber:['Nomor B/L','B/L number'],shipperName:['Pengirim pada dokumen','Document sender'],consigneeName:['Penerima pada dokumen','Document recipient']};
const deadlineLabels={storageUntil:['Batas storage','Storage deadline'],demurrageFrom:['Mulai demurrage','Demurrage starts'],emptyReturnDue:['Batas kembali kosong','Empty return deadline']};
export default function SavedShipmentEditor(props){return <TemplateSession key={JSON.stringify([props.journeyId,props.billId??null])} {...props}/>;}
function TemplateSession({journeyId,billId=null,onClose,onSaved,readOnly=false}){
  const {t,language}=useBL(),label=(id,en)=>language==='en'?en:id,formId=useId();
  const [state,setState]=useState({envelope:null,draft:null,selected:null,busy:true,error:'',recovery:false,prompt:false,sourceBusy:false});
  const live=useRef(state),mounted=useRef(false),generation=useRef(0),props=useRef(null),preview=useRef(null),pending=useRef(null);
  live.current=state;props.current={onClose,onSaved,readOnly};
  const update=change=>{const next=typeof change==='function'?change(live.current):{...live.current,...change};live.current=next;setState(next);};
  const endpoint=`/journeys/${encodeURIComponent(journeyId)}/template-editor`;
  const read=async()=>{
    const response=await api.get(endpoint,{params:billId?{billId}:undefined});
    if(!validTemplateEnvelope(response.data,journeyId,billId))throw Error(label('Data pengiriman tidak dapat diverifikasi. Muat ulang.','Shipment data could not be verified. Reload.'));
    return response.data;
  };
  useEffect(()=>{
    mounted.current=true;const token=++generation.current;
    read().then(envelope=>{if(mounted.current&&token===generation.current)update({envelope,draft:hydrateTemplate(envelope),selected:envelope.bills[0]?.id??null,busy:false,error:'',recovery:false,prompt:false,sourceBusy:false});})
      .catch(error=>{if(mounted.current&&token===generation.current)update({busy:false,error:errorText(error)});});
    return()=>{mounted.current=false;generation.current++;};
  },[journeyId,billId]);
  const locked=()=>!mounted.current||props.current.readOnly||live.current.busy||live.current.recovery||live.current.sourceBusy||live.current.prompt||
    !live.current.envelope||live.current.envelope.bills.some(editorLocked);
  const edit=change=>{if(locked())return;update(current=>({...current,draft:change(current.draft),error:''}));};
  const setRow=change=>{
    if(live.current.selected!==state.selected||live.current.draft?.bills.find(row=>row.key===state.selected)!==state.draft?.bills.find(row=>row.key===state.selected))return;
    edit(draft=>({...draft,bills:draft.bills.map(row=>row.key===state.selected?change(row):row)}));
  };
  const close=()=>{if(!mounted.current||live.current.busy||live.current.sourceBusy||live.current.prompt)return;if(live.current.draft&&templateDirty(live.current.envelope,live.current.draft)&&!live.current.recovery)update({prompt:{}});else props.current.onClose();};
  const reload=async()=>{
    if(!mounted.current||live.current.busy)return;
    const token=++generation.current;update({busy:true,error:''});
    try{const envelope=await read();if(!mounted.current||token!==generation.current)return;
      await props.current.onSaved?.();if(!mounted.current||token!==generation.current)return;
      const job=pending.current;
      if(job&&!matchesTemplateWrite(envelope,job.base,job.command,job.draft))throw Error(label('Hasil simpan belum dapat dipastikan. Isian Anda tetap ada; jangan simpan ulang.','The save result is still uncertain. Your entries are retained; do not save again.'));
      pending.current=null;
      update({envelope,draft:hydrateTemplate(envelope),selected:envelope.bills.some(row=>row.id===live.current.selected)?live.current.selected:envelope.bills[0]?.id??null,busy:false,recovery:false,prompt:false});
    }catch(error){if(mounted.current&&token===generation.current)update({busy:false,recovery:true,error:errorText(error)});}
  };
  const submit=async event=>{
    event.preventDefault();if(locked())return;
    const before=live.current;let command;
    try{command=templateCommand(before.envelope,before.draft);}catch(error){update({error:error.message});return;}
    pending.current={base:before.envelope,command,draft:before.draft};
    const token=++generation.current;update({busy:true,error:'',recovery:true});
    let acknowledged=false;
    try{
      const {data:receipt}=await api.put(endpoint,command);
      acknowledged=true;
      if(!mounted.current||token!==generation.current)return;
      if(!matchesTemplateWrite(receipt,before.envelope,command,before.draft))throw Error(label('Hasil simpan belum dapat diverifikasi.','The save result could not be verified.'));
      const envelope=await read();if(!mounted.current||token!==generation.current)return;
      if(!matchesTemplateWrite(envelope,before.envelope,command,before.draft)||envelope.journey.version<receipt.journey.version||receipt.bills.some(row=>!envelope.bills.some(fresh=>fresh.id===row.id&&fresh.version>=row.version)))throw Error(label('Hasil simpan belum dapat diverifikasi.','The save result could not be verified.'));
      await props.current.onSaved?.();if(!mounted.current||token!==generation.current)return;
      pending.current=null;update({envelope,draft:hydrateTemplate(envelope),busy:false,recovery:false});props.current.onClose();
    }catch(error){
      if(mounted.current&&token===generation.current){
        const rejected=!acknowledged&&error.response?.data?.templateEditorRejected===true;
        if(rejected)pending.current=null;
        update({busy:false,recovery:!rejected,error:errorText(error)||label('Periksa hasil simpan sebelum melanjutkan.','Check the save result before continuing.')});
      }
    }
  };
  const upload=async(event,mode)=>{
    const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(!file||locked())return;
    if(live.current.selected!==state.selected||live.current.draft?.bills.find(item=>item.key===state.selected)!==state.draft?.bills.find(item=>item.key===state.selected))return;
    const snapshot=live.current,row=snapshot.draft.bills.find(item=>item.key===snapshot.selected);
    if(!row)return;
    if(!(mode==='PDF'?/\.pdf$/i:/\.xlsx$/i).test(file.name)||file.size>5*1024*1024||!file.size){update({error:label('Gunakan PDF atau Excel .xlsx hingga 5 MB.','Use a PDF or Excel .xlsx file up to 5 MB.')});return;}
    if(!row.base&&(mode==='PDF'?row.blSource:row.packingSource))return;
    if(row.base&&row.independent&&!window.confirm(label('Ganti sumber dan rincian Packing List pada B/L ini?','Replace the Packing List source and details for this B/L?')))return;
    const token=++generation.current;update({sourceBusy:true,error:''});
    try{
      const body=new FormData();body.append('file',file);
      if(row.base){body.append('mode',mode);body.append('version',row.base.version);}
      const sourceEndpoint=row.base?`/bl-register/${encodeURIComponent(row.base.id)}/packing-editor/source`:mode==='PDF'?'/journeys/manual-entry/pdf-source':packingSourceEndpoint;
      const [{data:result},hash]=await Promise.all([api.post(sourceEndpoint,body),localFingerprint(file)]);
      if(!mounted.current||token!==generation.current)return;
      if(props.current.readOnly||live.current.envelope?.bills.some(editorLocked)){
        update({sourceBusy:false});return;
      }
      if(!row.base){
        const source=mode==='PDF'?stagedBillSource(result):stagedPackingSource(result);
        if(!source||(mode==='PDF'?source.originalName:source.name)!==file.name||mode==='EXCEL'&&hash!==source.sourceHash)throw Error(label('Hasil pembacaan file tidak dapat diverifikasi.','File extraction could not be verified.'));
        let next=mode==='PDF'?applyBillSource(row,{...source,sourceHash:hash}):applyPackingSource(row,{...source,file});
        if(mode==='PDF'&&!canAttachBillSource(next))next={...next,blError:label('PDF tidak dapat dilampirkan pada B/L ini. Isian tetap dapat disimpan.','This PDF cannot be attached to this B/L. Your entries can still be saved.')};
        update(current=>({...current,sourceBusy:false,draft:{...current.draft,bills:current.draft.bills.map(item=>item===row?next:item)}}));return;
      }
      const next=applyTemplatePackingSource(row,result,{mode,file,sourceHash:hash});
      update(current=>({...current,sourceBusy:false,draft:{...current.draft,bills:current.draft.bills.map(item=>item===row?next:item)}}));
    }catch(error){if(mounted.current&&token===generation.current)update({sourceBusy:false,error:errorText(error)});}
  };
  const {envelope,draft}=state,row=draft?.bills.find(item=>item.key===state.selected),disabled=state.busy||state.recovery||state.sourceBusy||readOnly||Boolean(envelope?.bills.some(editorLocked));
  const packing=row&&(row.base?row.packing:activePacking(row));
  const textField=(name,spec,value,onChange,readOnlyField=false)=>{const [title,maxLength=200,type='text']=spec;return <label key={name} className="shipment-manual__field"><span>{t(title)}</span><input name={name} aria-label={t(title)} type={type} className="input-field" maxLength={maxLength} value={value??''} readOnly={readOnlyField} onChange={event=>onChange(event.target.value)}/></label>;};
  const selectedFiles=row?.base?editorFiles(row.base):[];
  const openOriginal=file=>{if(!mounted.current)return;preview.current=file;update({filePreview:{row:row.key,file}});};
  return <DetailModal title={billId?'Ubah B/L':'Buka Packing List'} actionsEnd onClose={close} actions={<>
    {draft&&<strong className="text-sm mr-auto">{draft.bills.length} B/L</strong>}
    {state.recovery&&<Button type="button" variant="secondary" disabled={state.busy} data-template-reload onClick={reload}>{label('Muat ulang data','Reload data')}</Button>}
    <Button type="submit" form={formId} disabled={disabled||!draft}>{state.busy?label('Menyimpan…','Saving…'):label('Simpan perubahan','Save changes')}</Button>
  </>}>
    <Notice message={state.error}/>
    {state.recovery&&!state.busy&&<p role="status" className="text-sm mb-3">{label('Periksa hasil simpan dengan Muat ulang data. Permintaan tidak dikirim ulang.','Check the save result with Reload data. The request is not resubmitted.')}</p>}
    {!draft&&state.busy&&<p>{label('Memuat pengiriman…','Loading shipment…')}</p>}
    {!draft&&!state.busy&&<Button variant="secondary" data-template-reload onClick={reload}>{label('Muat ulang data','Reload data')}</Button>}
    {draft&&<ShipmentBatchWorkspace owner={row} source={null} paper={<iframe data-packing-editor-paper className="shipment-manual__paper" title="Packing List KANTOR C" sandbox="" tabIndex={-1} srcDoc={editorPaper({billNumber:row?.fields.billNumber,journey:{...draft.journey,deadlines:draft.deadlines}},packing||editableDraft(),'PRATINJAU · DRAF')}/>}>
      {()=> <form id={formId} onSubmit={submit} className="shipment-manual" data-saved-shipment-template>
        <fieldset disabled={disabled||state.prompt} className="shipment-manual">
          <section className="shipment-manual__box"><h4>{t('Data perjalanan')}</h4>
            {billId&&<span className="text-sm">{label('Mengikuti jadwal pengiriman kapal','Follows the vessel shipment schedule')}</span>}
            <div className="shipment-manual__grid">{Object.entries(manualJourneyFields).map(([key,spec])=>textField(key,spec,draft.journey[key],value=>edit(current=>({...current,journey:{...current.journey,[key]:value}})),Boolean(billId)))}
              {templateDeadlineFields.map(key=>textField(key,[label(...deadlineLabels[key]),10,'date'],draft.deadlines[key],value=>edit(current=>({...current,deadlines:{...current.deadlines,[key]:value}})),Boolean(billId)))}
            </div>
          </section>
          <section className="shipment-manual__box"><div className="shipment-manual__header"><h4>{t('B/L & Data Barang')}</h4>{!billId&&<Button type="button" variant="secondary" data-template-add disabled={draft.bills.length>=20} onClick={()=>{const created=emptyManualBill(crypto.randomUUID());edit(current=>({...current,bills:[...current.bills,created]}));update({selected:created.key});}}>{t('Tambah B/L')}</Button>}</div>
            {!billId&&<div className="shipment-batch__choices" role="group" aria-label="B/L">{draft.bills.map((item,index)=><button type="button" data-template-bill={item.key} key={item.key} aria-pressed={row===item} onClick={()=>{if(!locked())update({selected:item.key});}}>{item.fields.billNumber||`B/L ${index+1}`}</button>)}</div>}
            {row&&<div className="shipment-manual" key={row.key}>
              <div className="shipment-manual__grid">{Object.entries(fields).map(([key,names])=>textField(key,[label(...names),key==='billNumber'?100:200],row.fields[key],value=>setRow(item=>({...item,fields:{...item.fields,[key]:value}}))))}</div>
              {row.base&&<label className="shipment-manual__field"><span>{label('Alasan revisi B/L','B/L revision reason')}</span><textarea name="revisionNote" aria-label={label('Alasan revisi B/L','B/L revision reason')} className="input-field" maxLength={2000} value={row.revisionNote} onChange={event=>{const value=event.target.value;setRow(item=>({...item,revisionNote:value}));}}/><span className="text-sm">{label('Wajib untuk perubahan material B/L yang sudah disetujui, termasuk koreksi identitas perjalanan.','Required for material changes to an approved B/L, including journey identity corrections.')}</span></label>}
              <div className="shipment-manual__sources">
                {selectedFiles.map(file=><div key={file.id} className="flex flex-wrap items-center gap-2 text-sm"><span className="break-all">{file.originalName}</span><Button type="button" variant="secondary" size="sm" onClick={()=>openOriginal(file)}>{label('Lihat file','View file')}</Button></div>)}
                {!row.base&&row.blSource&&<span className="break-all">{row.blSource.originalName}</span>}
                {!row.base&&row.blSource&&<Button type="button" variant="secondary" size="sm" onClick={()=>setRow(detachBillSource)}>{label('Lepas file B/L','Detach B/L file')}</Button>}
                {!row.base&&row.packingSource&&<span className="break-all">{row.packingSource.name}</span>}
                {!row.base&&row.packingSource&&<Button type="button" variant="secondary" size="sm" onClick={()=>setRow(item=>({...item,packingSource:null}))}>{label('Lepas file Excel','Detach Excel file')}</Button>}
                <div className="shipment-manual__grid">{[['PDF','Unggah PDF B/L','Upload B/L PDF'],['EXCEL','Impor Excel PL mitra','Import partner PL Excel']].map(([mode,id,en])=><label key={mode} className="shipment-manual__field"><span>{label(id,en)}</span><input type="file" accept={mode==='PDF'?'.pdf':'.xlsx'} disabled={!row.base&&Boolean(mode==='PDF'?row.blSource:row.packingSource)} onChange={event=>upload(event,mode)}/></label>)}</div>
              </div>
              {row.blError&&<p role="alert">{row.blError}</p>}
              {state.sourceBusy&&<p role="status">{label('Membaca file…','Reading file…')}</p>}
              {!!row.sourceIssues?.length&&<p role="status">{label('Ada bagian belum terbaca. Periksa rincian barang.','Some content could not be read. Check the cargo details.')}</p>}
              <section className="shipment-manual__cargo"><h5>{t('Kontainer & rincian barang')}</h5>
                {row.packingInvalid&&<p role="alert">{label('Metadata Packing List tidak valid. Unggah sumber atau mulai ulang rincian.','Packing List metadata is invalid. Upload a source or reset the details.')}</p>}
                {row.packingInvalid&&<Button type="button" variant="secondary" onClick={()=>{if(!locked()&&window.confirm(label('Ganti rincian PL yang tidak valid dengan isian B/L/manual? Sumber asli tetap disimpan.','Replace invalid PL details with B/L/manual entries? Original sources are retained.')))setRow(resetTemplatePacking);}}>{label('Mulai ulang rincian PL','Reset PL details')}</Button>}
                {row.legacy&&<p role="status">{label('Unggah sumber untuk mengubah rincian PL lama.','Upload a source to edit legacy PL details.')}</p>}
                <fieldset disabled={Boolean(row.legacy||row.packingInvalid)} data-template-packing-invalid={Boolean(row.packingInvalid)}>
                <ManualPackingFields draft={packing} operational={row.base?!row.independent:!row.excelPacking} t={t} onChange={next=>setRow(item=>item.base?(item.legacy||item.packingInvalid?item:item.independent?changeTemplatePacking(item,next):changeTemplateOperations(item,next)):changeActivePacking(item,next))}/>
                </fieldset>
                {row.base&&row.independent&&<details><summary>{label('Kontainer B/L / manual','B/L / manual containers')}</summary><ManualPackingFields draft={row.operations} operational t={t} onChange={next=>setRow(item=>changeTemplateOperations(item,next))}/></details>}
                {!row.base&&row.excelPacking&&<details><summary>{label('Kontainer B/L / manual','B/L / manual containers')}</summary><ManualPackingFields draft={unifiedBillPacking(row)} operational t={t} onChange={next=>setRow(item=>changeBillPacking(item,next))}/></details>}
              </section>
            </div>}
          </section>
        </fieldset>
      </form>}
    </ShipmentBatchWorkspace>}
    {state.prompt&&<DetailModal title="Perubahan belum disimpan" onClose={()=>{if(live.current.prompt===state.prompt)update({prompt:false});}} actions={<><Button variant="secondary" onClick={()=>{if(live.current.prompt===state.prompt)update({prompt:false});}}>{label('Tetap di sini','Keep editing')}</Button><Button variant="danger" onClick={()=>{if(mounted.current&&live.current.prompt===state.prompt)props.current.onClose();}}>{label('Buang perubahan','Discard changes')}</Button></>}/>}
    {state.filePreview&&row?.key===state.filePreview.row&&<DetailModal title="Dokumen asli" onClose={()=>update({filePreview:null})}><DocumentPreview endpoint={`/bl-register/${encodeURIComponent(row.base.id)}/files/${encodeURIComponent(state.filePreview.file.id)}`} name={state.filePreview.file.originalName} mimeType={state.filePreview.file.mimeType}/></DetailModal>}
  </DetailModal>;
}
