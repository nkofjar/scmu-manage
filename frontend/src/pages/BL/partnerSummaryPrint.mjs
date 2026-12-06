import {partnerRecipientName} from '../../../../shared/partnerRecipientName.mjs';
import {packingEscape,packingMasthead,packingPhotoGroup,packingPhotoDocument} from './packingPhotoPrint.mjs';
const h=value=>packingEscape(value??'—');
const quantity=rows=>rows.map(q=>`${h(q.quantity)} ${h(q.unit)}`).join('<br>')||'—';
export function summaryTotals(rows){const counts={};for(const row of rows)for(const q of row.quantities){const unit=q.unit?.trim().toUpperCase();if(!unit)continue;const value=q.quantity==null||String(q.quantity).trim()===''?null:Number(q.quantity);counts[unit]=counts[unit]===null||value==null||!Number.isFinite(value)?null:(counts[unit]||0)+value;}return Object.entries(counts).map(([unit,quantity])=>({unit,quantity}));}
export function printablePartnerSummary(data){
 const header=data.header||{},groups=[];
 // The source-summary schema has no sender or goods description. Do not infer
 // either from partnerName, a recipient, a filename or a row note.
 for(const row of data.rows){
  const names=row.recipients.map(partnerRecipientName),recipient=names.join(', ')||'—';
  let group=groups[groups.length-1];
  if(!group||group.recipientKey!==recipient){group={sender:'—',recipientKey:recipient,recipient:recipient.length>200?'Sesuai rincian penerima di bawah':recipient,billNumbers:header.billNumber?[header.billNumber]:['—'],demurrageDate:header.demurrageDate||'—',rows:[]};groups.push(group);}
  group.rows.push({number:row.containerNumber||'—',seal:row.sealNumber||'—',printNumber:group.rows.length+1,lines:[...names.map(text=>({text})),...row.quantities.map(q=>({text:`${q.quantity??'—'} ${q.unit??'—'}`})),...(row.notes?[{text:row.notes,kind:'small'}]:[])]});
 }
 const head=packingMasthead({...header,title:'PACKING LIST KANTOR C',containerCount:new Set(data.rows.map(r=>r.containerNumber).filter(Boolean)).size,reference:'RINGKASAN PACKING LIST MITRA'});
 const body=head+groups.map(group=>packingPhotoGroup(group)).join('');
 const foot=[['Sumber',data.sourceName],['Mitra',header.partnerName],['Judul sumber',data.sourceHeading],['Pemetaan',data.mappingWarning],...((data.warnings||[]).map(w=>['PERHATIAN',w]))].filter(([,value])=>value!=null&&value!=='').map(([label,value])=>'<p class="source">'+label+': '+h(value)+'</p>').join('');
 return packingPhotoDocument({title:'Ringkasan Packing List Mitra',body:body+'<div class="notice">'+h(data.notice)+'</div>'+foot+'<p class="total">Total per satuan: '+quantity(data.totals)+'</p><p class="foot">Diperiksa: '+h(data.reviewedByName)+' · '+h(data.reviewedAt)+'</p><p class="foot">Tanda — berarti belum diketahui. Ringkasan ini mempertahankan informasi sumber dan tidak menyatakan hasil pemeriksaan fisik barang.</p>'});
}
export function printPartnerSummary(data){const frame=document.createElement('iframe');frame.style.cssText='position:fixed;left:-9999px;width:1px;height:1px';frame.onload=()=>{frame.contentWindow.onafterprint=()=>frame.remove();frame.contentWindow.focus();frame.contentWindow.print();};frame.srcdoc=printablePartnerSummary(data);document.body.appendChild(frame);setTimeout(()=>frame.remove(),60000);}
