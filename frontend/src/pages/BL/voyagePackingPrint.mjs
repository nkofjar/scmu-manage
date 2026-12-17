import {packingRecipientName} from './packingRecipientDisplay.mjs';
import {packingEscape as h,packingDate,packingMasthead,packingPhotoGroup,packingPhotoDocument} from './packingPhotoPrint.mjs';
export function voyagePages(data){return data.groups.flatMap(g=>Array.from({length:Math.max(1,Math.ceil(g.rows.length/24))},(_,i)=>({...g,cargoGroups:i===Math.max(1,Math.ceil(g.rows.length/24))-1?g.cargoGroups:[],rows:g.rows.slice(i*24,(i+1)*24).map(row=>({...row,headerRecipient:g.recipient})),continued:i>0,offset:i*24})));}
const weightText=row=>row.sourceWeight==null?'':`${row.sourceWeightBasis==='GROSS'?'Berat kotor':'Berat sumber'}: ${row.sourceWeight}${row.sourceWeightUnit==='KG'?' kg':' (satuan tidak tercantum)'}`;

export function printableVoyagePacking(data){
 const number=data.number||'';
 const head=packingMasthead({...data,departureDate:packingDate(data.departureDate),arrivalDate:packingDate(data.arrivalDate),storageDate:packingDate(data.storageUntil),demurrageDate:packingDate(data.demurrageFrom),reference:`JUMLAH KONT.: ${data.containerCount}${number?' | '+number:''}`});
 const body=(data.draft?'<p class="small deadline">DRAF — RINCIAN PL BELUM LENGKAP</p>':'')+head+voyagePages(data).map(group=>packingPhotoGroup({...group,rows:group.rows.map((row,index)=>{
  const lines=[...(row.containerType?[{text:'Tipe: '+row.containerType,kind:'small'}]:[]),{text:row.description},...(row.quantity==null?[]:[{text:`${row.quantity} ${row.unit||''}`.trim()}])];
  if(row.sourceType!=='PARTNER_PL'&&weightText(row))lines.push({text:weightText(row),kind:'small'});
  for(const recipient of row.recipients||[]){
   const name=packingRecipientName(row,recipient,group.recipient);
   for(const text of [name,recipient.quantity==null?'':`${recipient.quantity} ${recipient.unit||''}`.trim(),recipient.address,recipient.phone,recipient.notes,recipient.instructions])if(text)lines.push({text,kind:'small'});
  }

  if(row.notes)lines.push({text:row.notes,kind:'small'});
  return {number:row.number,seal:row.seal,printNumber:group.offset+index+1,lines};
 })})).join('');
 // Suppress only the two routine source-choice explanations. Global identity,
 // mapping and other actionable warnings remain visible once for operations.
 const warnings=(data.warnings||[]).filter(w=>!/(?:PL mitra belum dikonfirmasi; gunakan B\/L \/ manual sampai sumber diperiksa\.|PL mitra tersedia; B\/L \/ manual dipilih secara eksplisit, bukan tambahan ke total PL\.)$/.test(w));
 return packingPhotoDocument({title:data.number,body:body+warnings.map(w=>'<p class="small deadline">PERHATIAN: '+h(w)+'</p>').join('')+(data.notes?'<p class="small">CATATAN: '+h(data.notes)+'</p>':'')});
}
export function printVoyagePacking(data,{isCurrent=()=>true,onDone=()=>{}}={}){
 const frame=document.createElement('iframe');
 frame.style.cssText='position:fixed;left:-9999px;width:1px;height:1px';
 let finished=false;
 const done=()=>{if(finished)return;finished=true;clearTimeout(timeout);frame.onload=null;frame.remove();onDone();};
 const timeout=setTimeout(done,60000);
 try{
  frame.onload=()=>{
   frame.onload=null;
   if(!isCurrent()){done();return;}
   const view=frame.contentWindow;
   try{view.onafterprint=done;view.focus();view.print();}catch{done();}
  };
  frame.srcdoc=printableVoyagePacking(data);document.body.appendChild(frame);
 }catch(error){done();throw error;}
 return done;
}
export const voyageConfig=data=>({number:data.number,title:data.title,vesselName:data.vesselName,voyageNumber:data.voyageNumber,departureDate:data.departureDate,arrivalDate:data.arrivalDate,storageUntil:data.storageUntil,demurrageFrom:data.demurrageFrom,notes:data.notes,records:data.records.filter(r=>!r.editorRevision).map(r=>({billId:r.billId,sender:r.sender,recipient:r.recipient,order:r.order})),rows:data.records.filter(r=>!r.editorRevision).flatMap(r=>r.rows.map(c=>({key:c.key,sourceType:c.sourceType,description:c.description,quantity:c.quantity,unit:c.unit,notes:c.notes,order:c.order})))});
