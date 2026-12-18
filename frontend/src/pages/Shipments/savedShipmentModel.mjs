import {cleanDraft,editableDraft,editorRevision,initialEditor,invalidQuantity,legacyPackingOnly,savedReceipt,validExtraction,writeSource} from '../BL/packingListEditorModel.mjs';
import {isShipmentUuid,manualJourneyFields,manualShipmentPayload} from '../BL/manualShipmentModel.mjs';
import {journeyIdentity,identityPatch} from '../../../../shared/shipmentIdentity.mjs';

const list=value=>Array.isArray(value)?value:[];
const string=value=>value==null?'':String(value);
const day=value=>string(value).slice(0,10);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const nullable=value=>string(value).trim()||null;
export const templateDeadlineFields=['storageUntil','demurrageFrom','emptyReturnDue'];
const containerFields=['number','seal','size','status','containerType','goodsDescription','destinationAddress','vehicleNumber','driverName','vendorName','notes','plannedDeliveryAt','gateOutAt','strippedAt','emptyReturnedAt','freeTimeUntil'];
const persistedContainer=row=>Object.fromEntries(containerFields.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
export function validTemplateEnvelope(value,journeyId,billId=null){
  return value?.journey?.id===journeyId&&Number.isSafeInteger(value.journey.version)&&value.journey.version>0&&
    (value.scope?.billId??null)===(billId??null)&&Array.isArray(value.bills)&&
    (!billId||value.bills.length===1&&value.bills[0]?.id===billId)&&
    new Set(value.bills.map(row=>row.id)).size===value.bills.length&&
    value.bills.every(row=>typeof row.id==='string'&&row.journeyId===journeyId&&Number.isSafeInteger(row.version)&&row.version>0)&&
    value.deadlines&&['etaDate',...templateDeadlineFields].every(key=>Object.hasOwn(value.deadlines,key))&&Array.isArray(value.legacyDeadlines);
}
const ownPacking=bill=>Object.hasOwn(bill.registerData||{},'packingEditor');
const independentFor=bill=>bill.registerData?.packingEditor?.source?.mode==='EXCEL'||
  bill.registerData?.templatePackingWorkingSet==='INDEPENDENT'||
  (ownPacking(bill)&&bill.registerData?.templatePackingWorkingSet!=='BILL')||legacyPackingOnly(bill);
const operationsFor=bill=>{
  // Reuse the shared legacy projection, but never let a PL choose operations.
  const draft=initialEditor({...bill,registerData:{},files:[]}).draft;
  draft.groups=draft.groups.map((group,index)=>bill.containers?.[index]?{...group,size:string(bill.containers[index].size),_operationKey:`${bill.id}:${index}`} : group);
  // Only server-owned BILL provenance authorizes reusing this saved cargo as
  // operational details. A newly uploaded packing-only PDF is never bound here.
  const retained=(!independentFor(bill)&&savedReceipt(bill)?bill.registerData.packingEditor:null)??bill.registerData?.detachedBlPackingDraft??bill.registerData?.blSourceData?.packingDraft;
  if(retained?.groups){
    const details=editableDraft(retained),used=new Set();
    draft.sender=details.sender;
    draft.groups=draft.groups.map(group=>{
      const candidates=details.groups.flatMap((item,index)=>item.containerNumber.trim().toUpperCase()===group.containerNumber.trim().toUpperCase()?[index]:[]);
      const unique=draft.groups.filter(item=>item.containerNumber.trim().toUpperCase()===group.containerNumber.trim().toUpperCase()).length===1;
      if(!unique||candidates.length!==1)return group;
      const index=candidates[0];used.add(index);
      return {...group,recipient:details.groups[index].recipient,items:details.groups[index].items};
    });
    draft.groups.push(...details.groups.filter((_,index)=>!used.has(index)).map(group=>({...group,_unboundOriginal:group.containerNumber})));
  }
  return draft;
};
export function hydrateTemplate(value){
  return {journey:Object.fromEntries(Object.keys(manualJourneyFields).map(key=>[key,key.endsWith('Date')?day(value.journey[key]):string(value.journey[key])])),
    deadlines:Object.fromEntries(templateDeadlineFields.map(key=>[key,day(value.deadlines[key])])),
    bills:value.bills.map(bill=>{
      const initial=initialEditor(bill),independent=independentFor(bill),packingInvalid=ownPacking(bill)&&!savedReceipt(bill);
      const operations=operationsFor(bill);
      return {key:bill.id,base:bill,revisionNote:'',fields:Object.fromEntries(['billNumber','shipperName','consigneeName'].map(key=>[key,string(bill[key])])),
        operations,packing:independent?initial.draft:operations,source:initial.saved?initial.source:{mode:'MANUAL'},independent,
        legacy:legacyPackingOnly(bill),packingInvalid,packingReplacement:false,packingTouched:false,operationsTouched:false,sourceIssues:[]};
    })};
}
export const changeTemplatePacking=(row,packing)=>({...row,packing,packingTouched:true});
export const resetTemplatePacking=row=>({...row,packing:row.operations,source:{mode:'MANUAL'},sourceHash:null,independent:Boolean(row.base&&savedReceipt(row.base)&&independentFor(row.base)),legacy:false,packingInvalid:false,packingReplacement:true,packingTouched:true,sourceIssues:[]});
// This endpoint supplies packing rows only, not authoritative B/L containers.
// Even an identically numbered PDF/Excel must not acquire operational bindings.
export function applyTemplatePackingSource(row,result,{mode,file,sourceFileId,sourceHash}={}){
  if(!row.base||!['PDF','EXCEL'].includes(mode)||!validExtraction(result,row.base,mode,file,sourceFileId)||
    file&&result.source.name!==file.name||!file&&!sourceFileId||!(/^[a-f0-9]{64}$/).test(sourceHash||result.source.previewHash||''))throw Error('Sumber Packing List tidak dapat diverifikasi.');
  return {...row,packing:editableDraft(result.draft),source:result.source,sourceHash:sourceHash||result.source.previewHash,
    independent:true,legacy:false,packingInvalid:false,packingReplacement:true,packingTouched:true,sourceIssues:result.issues};
}
export const changeTemplateOperations=(row,operations)=>({...row,operations,operationsTouched:true,...(!row.independent?{packing:operations,packingTouched:true}:{})});
const validatePacking=draft=>{if(draft.groups.some(group=>group.items.some(item=>invalidQuantity(item.quantity))))throw Error('Jumlah barang harus berupa angka nonnegatif.');};
function containersOf(row){
  const numbers=new Set();
  return row.operations.groups.flatMap(group=>{
    const number=nullable(group.containerNumber);
    const previous=list(row.base.containers).find((_,index)=>group._operationKey===`${row.base.id}:${index}`);
    if(Object.hasOwn(group,'_unboundOriginal')&&group._unboundOriginal===group.containerNumber)return [];
    if(!number&&!previous)return [];
    if(!number||numbers.has(number.toUpperCase()))throw Error('Nomor kontainer B/L harus diisi dan tidak boleh sama.');
    numbers.add(number.toUpperCase());
    return [{...(previous?persistedContainer(previous):{}),number,seal:nullable(group.seal),size:nullable(group.size),containerType:nullable(group.containerType)}];
  });
}
export function templateCommand(envelope,draft){
  const billId=envelope.scope.billId;
  if(draft.bills.filter(row=>row.base).length!==envelope.bills.length||envelope.bills.some(bill=>!draft.bills.some(row=>row.base?.id===bill.id)))throw Error('Daftar B/L berubah. Muat ulang data.');
  const bills=draft.bills.filter(row=>row.base).map(row=>{
    const original=envelope.bills.find(bill=>bill.id===row.base.id);
    if(!original||original.version!==row.base.version||billId&&original.id!==billId)throw Error('B/L tidak tersedia pada pengiriman ini.');
    const patch=Object.fromEntries(Object.entries(row.fields).filter(([key,value])=>nullable(value)!==(original[key]??null)).map(([key,value])=>[key,nullable(value)]));
    if(row.operationsTouched){const containers=containersOf(row);if(!containersMatch(original.containers,containers))patch.containers=containers;}
    const identity=!billId?identityPatch(journeyIdentity(draft.journey,envelope.journey),original):{};

    const result={id:original.id,version:original.version,...(Object.keys(patch).length?{bill:patch}:{})};
    // Detaching a BILL working set must retain its current cargo even when the
    // upload did not edit any operational container identities.
    const detachingBillPacking=row.packingTouched&&row.independent&&!independentFor(original);
    if(row.independent&&(row.operationsTouched||detachingBillPacking)){validatePacking(row.operations);const details=cleanDraft(row.operations);if(!same(details,original.registerData?.detachedBlPackingDraft))result.blPackingDraft=details;}
    if(nullable(row.revisionNote)&&(Object.keys(patch).length||Object.keys(identity).length||result.blPackingDraft)){
      if(nullable(row.revisionNote).length>2000)throw Error('Alasan revisi maksimal 2000 karakter.');
      result.bill={...patch,revisionNote:nullable(row.revisionNote)};
    }
    if(row.packingTouched){
      if(ownPacking(original)&&!savedReceipt(original)&&!row.packingReplacement)throw Error('Metadata Packing List tidak valid. Unggah sumber atau reset secara eksplisit.');
      validatePacking(row.packing);
      result.packing={draft:cleanDraft(row.packing),source:writeSource(row.source),baseRevision:editorRevision(original),workingSet:row.source.mode==='EXCEL'||row.independent?'INDEPENDENT':'BILL',...(row.packingInvalid===false&&row.packingReplacement&&ownPacking(original)&&!savedReceipt(original)?{replaceInvalid:true}:{})};
    }
    return result;
  });
  const newRows=draft.bills.filter(row=>!row.base);
  if(billId&&newRows.length)throw Error('Editor ini hanya untuk B/L yang dipilih.');
  const payload={version:envelope.journey.version,...(billId?{billId}:{}),bills};
  if(!billId){
    const journey=Object.fromEntries(Object.keys(manualJourneyFields).map(key=>[key,nullable(draft.journey[key])]));
    if(journey.departureDate&&journey.arrivalDate&&journey.departureDate>journey.arrivalDate)throw Error('Tanggal tiba harus sesudah tanggal berangkat.');
    payload.journey=journey;
    payload.deadlines=Object.fromEntries(templateDeadlineFields.map(key=>[key,nullable(draft.deadlines[key])]));
    if(newRows.length){
      const keys=newRows.map(row=>row.key);
      if(keys.some(key=>!isShipmentUuid(key))||new Set(keys).size!==keys.length||
        envelope.bills.some(row=>keys.includes(row.registerData?.templateEntryKey)))throw Error('Kunci identitas B/L baru tidak valid atau berulang.');
      // Correlation belongs only to the saved-template API, not manual entry.
      payload.newBills=manualShipmentPayload({journey:draft.journey,bills:newRows},crypto.randomUUID()).bills
        .map((entry,index)=>({...entry,clientKey:newRows[index].key}));
    }
  }
  return payload;
}
export const templateDirty=(envelope,draft)=>!same(hydrateTemplate(envelope),draft);

const equalText=(a,b)=>nullable(a)===nullable(b);
const graphIdentityFields=['jobId','shipmentId','documentId'];
const retainedGraph=(fresh,old)=>graphIdentityFields.every(key=>old[key]==null||fresh[key]===old[key]);
function validAdditionGraph(additions,allBills){
  if(additions.some(row=>!isShipmentUuid(row.id)||!isShipmentUuid(row.jobId)||
    graphIdentityFields.some(key=>row[key]!=null&&!isShipmentUuid(row[key]))))return false;
  return graphIdentityFields.every(key=>{
    const identities=allBills.flatMap(row=>row[key]==null?[]:[row[key]]);
    return new Set(identities).size===identities.length;
  });
}
const containerIdentity=row=>nullable(row?.number)?.toUpperCase();
function containersMatch(actual,wanted){
  if(!Array.isArray(actual)||actual.length!==wanted.length)return false;
  const keys=wanted.map(containerIdentity);
  if(keys.some(key=>!key)||new Set(keys).size!==keys.length||new Set(actual.map(containerIdentity)).size!==actual.length)return false;
  return wanted.every(container=>{
    const fresh=actual.find(row=>containerIdentity(row)===containerIdentity(container));
    // seaBills.metadata trims and uppercases only the operational number.
    return fresh&&Object.entries(container).every(([field,item])=>field==='number'?containerIdentity(fresh)===containerIdentity(container):equalText(fresh[field],item));
  });
}
function packingMatches(fresh,request,local,old){
  const saved=fresh.registerData?.packingEditor;
  if(!savedReceipt(fresh)||old&&saved.revision===editorRevision(old)||!same(cleanDraft(editableDraft(saved)),request.draft)||saved.source.mode!==request.source.mode)return false;
  if(request.workingSet&&fresh.registerData?.templatePackingWorkingSet!==request.workingSet)return false;
  if(request.source.sessionId){
    return Boolean(local?.sourceHash&&saved.source.hash===local.sourceHash&&saved.source.name===local.source?.name&&
      saved.source.fileId&&saved.source.fileId!==old?.registerData?.packingEditor?.source?.fileId);
  }
  if(saved.source.fileId!==request.source.fileId)return false;
  if(request.source.previewHash&&saved.source.hash!==request.source.previewHash)return false;
  if(local?.source?.name&&saved.source.name!==local.source.name)return false;
  const previous=local?.source?.hash||(old?.registerData?.packingEditor?.source?.mode===request.source.mode?old.registerData.packingEditor.source.hash:null);
  return !previous||saved.source.hash===previous;
}
function additionMatches(fresh,entry,local){
  if(!fresh.jobId)return false;
  for(const [key,wanted] of Object.entries(entry.bill)){
    if(key==='containers'){if(!containersMatch(fresh.containers,wanted))return false;}
    else if(key==='register'){
      if(Object.entries(wanted).some(([field,item])=>!equalText(fresh.registerData?.register?.[field],item)))return false;
    }else if(!equalText(fresh[key],wanted))return false;
  }
  if(!Object.hasOwn(entry.bill,'containers')&&list(fresh.containers).length)return false;
  if(entry.blPackingDraft&&!same(cleanDraft(editableDraft(fresh.registerData?.detachedBlPackingDraft)),entry.blPackingDraft))return false;
  if(entry.blSourceSessionId){
    const source=local?.blSource,proof=fresh.registerData?.blSourceData;
    const file=list(fresh.files).find(row=>row.id===proof?.fileId);
    if(!source||source.id!==entry.blSourceSessionId||!(/^[a-f0-9]{64}$/).test(source.sourceHash||'')||
      proof?.sessionId!==entry.blSourceSessionId||proof.hash!==source.sourceHash||!file||
      file.billId&&file.billId!==fresh.id||file.source&&file.source!=='ATTACHMENT'||
      file.scope&&(file.scope.type!=='BL'||file.scope.billIds?.length!==1||file.scope.billIds[0]!==fresh.id)||
      !file.filename||file.mimeType!=='application/pdf'||file.originalName!==source.originalName)return false;
  }
  if(entry.packingList){
    // New-entry B/L PDFs are attachments; their manually editable cargo is a
    // MANUAL editor. Only the independent Excel is a packing editor source.
    const source=entry.packingSourceSessionId?local?.packingSource:null,mode=source?'EXCEL':'MANUAL';
    if(entry.packingSourceSessionId&&(!source||source.sessionId!==entry.packingSourceSessionId||!source.sourceHash))return false;
    if(!packingMatches(fresh,{draft:entry.packingList,workingSet:entry.packingSourceSessionId?'INDEPENDENT':'BILL',
      source:{mode,...(source?{sessionId:source.sessionId}:{})}},
      source?{sourceHash:source.sourceHash,source:{name:source.name}}:null))return false;
  }else if(ownPacking(fresh))return false;
  return true;
}

// An unrelated version advance is not proof that this exact edit committed.
export function matchesTemplateWrite(value,base,command,submitted){
  if(!validTemplateEnvelope(value,base.journey.id,command.billId)||value.journey.version<base.journey.version)return false;
  if(command.bills.length!==base.bills.length||new Set(command.bills.map(row=>row.id)).size!==base.bills.length||
    base.bills.some(old=>!command.bills.some(row=>row.id===old.id)||!value.bills.some(row=>row.id===old.id&&retainedGraph(row,old))))return false;
  if(command.journey&&Object.entries(command.journey).some(([key,wanted])=>!equalText(key.endsWith('Date')?day(value.journey[key]):value.journey[key],wanted)))return false;
  if(command.deadlines&&Object.entries(command.deadlines).some(([key,wanted])=>!equalText(day(value.deadlines[key]),wanted)))return false;
  for(const entry of command.bills){
    const fresh=value.bills.find(row=>row.id===entry.id),old=base.bills.find(row=>row.id===entry.id);
    if(!fresh||!old||fresh.jobId!==old.jobId||fresh.version<entry.version)return false;
    if(command.journey){
      const target=journeyIdentity(command.journey,base.journey),changes=identityPatch(target,old);
      if(Object.entries(target).some(([key,wanted])=>(fresh[key]??null)!==wanted)||Object.keys(changes).length&&fresh.version<=old.version)return false;
    }
    if((entry.bill||entry.packing||entry.blPackingDraft)&&fresh.version<=entry.version)return false;
    for(const [key,wanted] of Object.entries(entry.bill||{})){
      if(key==='containers'){
        if(!containersMatch(fresh.containers,wanted))return false;
      }else if(key==='revisionNote'){
        if(!list(fresh.history).some(revision=>revision.version>old.version&&revision.note===wanted))return false;
      }else if(!equalText(fresh[key],wanted))return false;
    }
    if(entry.packing){
      const local=submitted?.bills.find(row=>row.base?.id===entry.id);
      if(!packingMatches(fresh,entry.packing,local,old))return false;
    }
    if(entry.blPackingDraft&&!same(cleanDraft(editableDraft(fresh.registerData?.detachedBlPackingDraft)),entry.blPackingDraft))return false;
  }
  const additions=value.bills.filter(row=>!base.bills.some(old=>old.id===row.id));
  if(additions.length!==(command.newBills?.length??0))return false;
  const entries=command.newBills||[],keys=entries.map(entry=>entry.clientKey);
  if(!entries.length)return true;
  if(keys.some(key=>!isShipmentUuid(key))||new Set(keys).size!==keys.length||
    base.bills.some(row=>keys.includes(row.registerData?.templateEntryKey))||!validAdditionGraph(additions,value.bills))return false;
  // The backend persists each exact key transactionally on the newly created
  // bill. Both PUT and ordinary GET readback expose this durable correlation.
  // Header text and array order are content, never proof of record identity.
  return entries.every(entry=>{
    const candidates=additions.filter(row=>row.registerData?.templateEntryKey===entry.clientKey);
    if(candidates.length!==1||value.bills.filter(row=>row.registerData?.templateEntryKey===entry.clientKey).length!==1)return false;
    const locals=list(submitted?.bills).filter(row=>!row.base&&row.key===entry.clientKey);
    if(locals.length>1||submitted&&locals.length!==1)return false;
    return additionMatches(candidates[0],entry,locals[0]);
  });
}
