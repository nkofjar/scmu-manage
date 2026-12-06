import {packingEscape,packingDate,packingMasthead,packingPhotoGroup,packingPhotoDocument} from './packingPhotoPrint.mjs';
const checklistStyle=`@page checklist{size:A4 landscape;margin:12mm}.checklist{page:checklist;break-before:page;font:12px Arial;color:#14263d;font-weight:400}.checklist h1{font:bold 17px Arial;background:none;text-align:left;margin:4px 0;padding:0}.checklist p{margin:8px 0}.checklist table{width:100%;border-collapse:collapse;table-layout:fixed}.checklist th,.checklist td{border:1px solid #9cacc1;padding:8px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}.checklist th,.checklist .recipient{background:#edf3fa}.checklist thead{display:table-header-group}.checklist tr{break-inside:avoid}.checklist .container{break-before:page}.checklist section:first-of-type{break-before:auto}.checklist .instruction{font-weight:bold;border:1px solid #a66a19;padding:6px}.checklist .note,.checklist small{font-size:10px}`;
function internalPhotoSummary(data){
 const groups=[];
 const sourceGroups=data.groups?.length?data.groups:(data.containers||[]).map(c=>({containerNumber:c.number,sealNumber:c.seal,recipientName:data.consigneeName,items:[]}));
 for(const source of sourceGroups){
  const recipient=source.recipientName||data.consigneeName||'';
  let group=groups[groups.length-1];
  if(!group||group.recipient!==recipient){group={sender:data.shipperName||'',recipient,billNumbers:[data.billNumber||''],demurrageDate:packingDate(data.demurrageFrom),rows:[]};groups.push(group);}
  const lines=[];
  if(source.dataLevel==='SUMMARY'){
   if(source.goodsSummary)lines.push({text:source.goodsSummary});
   lines.push({text:`${source.summaryPackages??'—'} ${source.packageUnit||'KOLI'}`});
  }else for(const item of source.items||[]){
   if(item.description)lines.push({text:item.description});
   lines.push({text:`${item.packages??'—'} ${item.packageUnit||'KOLI'}`});
   if(item.shop)lines.push({text:'Toko: '+item.shop,kind:'small'});
  }
  const keys=source.dataLevel==='SUMMARY'?[`group:${source.id}`]:(source.items||[]).map(item=>`item:${source.id}:${item.id}`);
  for(const key of keys){const saved=data.inspection?.rows?.find(row=>row.key===key);if(!saved)continue;
   const unit=source.dataLevel==='SUMMARY'?source.packageUnit:(source.items||[]).find(item=>key===`item:${source.id}:${item.id}`)?.packageUnit;
   for(const text of [saved.actualPackages==null?'':`Aktual: ${saved.actualPackages} ${unit||'KOLI'}`,saved.damagedPackages==null?'':`Rusak: ${saved.damagedPackages}`,saved.difference==null?'':`Selisih: ${saved.difference}`,saved.notes])if(text)lines.push({text,kind:'small'});
  }
  for(const text of [source.recipientAddress,source.recipientPhone,source.instructions,source.notes])if(text)lines.push({text,kind:'small'});
  group.rows.push({number:source.containerNumber,seal:source.sealNumber,printNumber:group.rows.length+1,lines});
 }
 const count=data.containers?.length??new Set(sourceGroups.map(g=>JSON.stringify([g.containerNumber,g.sealNumber||null]))).size;
 const head=packingMasthead({...data,title:'PACKING LIST KANTOR C',departureDate:packingDate(data.departureDate),arrivalDate:packingDate(data.arrivalDate),storageDate:packingDate(data.storageUntil),demurrageDate:packingDate(data.demurrageFrom),containerCount:count,reference:data.documentNumber});
 return head+groups.map(group=>packingPhotoGroup(group)).join('');
}
export function printableInternalPacking(data){
 if(data.outputMode)return printableFieldPacking(data);
 const legacy=legacyInternalPacking(data),details=legacy.slice(legacy.indexOf('<body>')+6,legacy.indexOf('</body>'));
 return packingPhotoDocument({title:data.documentNumber,body:internalPhotoSummary(data)+'<div class="checklist">'+details+'</div>',extraStyle:checklistStyle});
}
const h=value=>String(value??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function legacyInternalPacking(data){
 if(data.outputMode)return printableFieldPacking(data);
 const actual=data.sourceType==='RECEIVING_REPORT';
 return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${h(data.documentNumber)}</title><style>@page{size:A4 landscape;margin:12mm}body{font:11px Arial;color:#14263d}h1{font-size:19px}h2{font-size:13px;background:#e9f1fb;padding:8px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #aab8ca;padding:6px;text-align:left;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#eff5fb}thead{display:table-header-group}tr{break-inside:avoid}section{margin-bottom:20px}.total{font-weight:bold}.note{font-size:10px}</style></head><body><h1>PT SCMU — PACKING LIST INTERNAL</h1><p>${h(data.documentNumber)} | B/L ${h(data.billNumber)}<br>${h(data.vesselName)} / ${h(data.voyageNumber)} | ${h(data.portOfLoading)} → ${h(data.portOfDischarge)}</p><p>Dasar: ${data.sourceType==='MANUAL'?'Pencatatan operasional':actual?'Berita Acara — rincian aktual':'Packing List mitra'}<br>${data.sources.map(s=>h(s.number||s.name)+(s.date?' / '+h(s.date.slice(0,10)):'')).join('<br>')}${data.inspector?'<br>Petugas: '+h(data.inspector):''}</p>${data.groups.map(g=>`<section><h2>Kontainer ${h(g.containerNumber)} / Segel ${h(g.sealNumber)} | Penerima / mark: ${h(g.recipientName)}</h2><p>Alamat: ${h(g.recipientAddress)} | Telepon: ${h(g.recipientPhone)}</p><table><thead><tr>${['No.','Nama barang','Koli dokumen',actual?'Koli aktual':'Koli PL','Rusak','Selisih','P × L × T (cm)','CBM'].map(v=>`<th>${v}</th>`).join('')}</tr></thead><tbody>${g.items.map((i,n)=>`<tr><td>${n+1}</td><td>${h(i.description)}${i.shop?'<br>Toko: '+h(i.shop):''}</td><td>${h(i.expectedPackages)}</td><td>${h(i.packages)}</td><td>${h(i.damagedPackages)}</td><td>${actual&&i.expectedPackages!=null?i.packages-i.expectedPackages:'—'}</td><td>${h(i.lengthCm)} × ${h(i.widthCm)} × ${h(i.heightCm)}</td><td>${h(i.volumeCbm)}</td></tr>`).join('')}</tbody></table><p class="total">Subtotal koli: ${g.items.reduce((n,i)=>n+i.packages,0)}</p>${g.notes?'<p>Catatan: '+h(g.notes)+'</p>':''}</section>`).join('')}<p class="total">TOTAL KOLI: ${data.totals.packages} | CBM: ${h(data.totals.volumeCbm)}</p>${data.notes?'<p>Catatan berita acara: '+h(data.notes)+'</p>':''}${data.warnings.map(w=>'<p class="note">'+h(w)+'</p>').join('')}<p class="note">Dokumen internal SCMU. Rincian aktual tidak menggantikan dokumen pengirim. Referensi sumber disimpan pada B/L terkait.</p></body></html>`;
}
export function printableFieldPacking(data){
 const identity=`B/L ${h(data.billNumber)} · ${h(data.vesselName)} / ${h(data.voyageNumber)}`;
 const containers=data.containers||[...new Map(data.groups.map(g=>[g.containerNumber,{number:g.containerNumber,seal:g.sealNumber}])).values()];
 const instructions=g=>[g.instructions,g.notes].filter(Boolean).map(h).join(' · ');
 const quantities=groups=>{const totals={};for(const g of groups)for(const i of g.dataLevel==='SUMMARY'?[{packages:g.summaryPackages,packageUnit:g.packageUnit}]:g.items){const u=i.packageUnit||'KOLI';totals[u]=i.packages==null||totals[u]===null?null:(totals[u]||0)+i.packages;}return Object.entries(totals).map(([u,n])=>h(`${n??'Belum lengkap'} ${u}`)).join('<br>');};
 const summary=data.outputMode==='CHECKLIST'?'':internalPhotoSummary(data);
 const check=data.outputMode==='SUMMARY'?'':containers.map(c=>{const groups=data.groups.filter(g=>g.containerNumber===c.number&&(!data.identityBasis||(g.sealNumber||null)===(c.seal||null)));return `<section class="container"><table><thead><tr><th colspan="8"><h1>PACKING LIST SCMU — LEMBAR PEMERIKSAAN</h1><p>${identity}<br><b>Kontainer ${h(c.number)} / Segel ${h(c.seal)}</b></p></th></tr><tr><th>No.</th><th>Penerima / Barang</th><th>Satuan</th><th>Dokumen</th><th>Aktual</th><th>Rusak*</th><th>Selisih</th><th>Catatan / Cek</th></tr></thead><tbody>${groups.map(g=>{
 const rows=g.dataLevel==='SUMMARY'?[{id:null,description:g.goodsSummary,expectedPackages:g.summaryPackages,packageUnit:g.packageUnit,summary:true}]:g.items;
 return `<tr><td colspan="8" class="recipient"><b>${h(g.recipientName)}</b> · ${h(g.recipientAddress)} · ${h(g.recipientPhone)}${instructions(g)?'<p class="instruction">INSTRUKSI: '+instructions(g)+'</p>':''}</td></tr>`+rows.map((i,n)=>{const key=i.summary?`group:${g.id}`:`item:${g.id}:${i.id}`;const saved=data.inspection?.rows?.find(r=>r.key===key);return `<tr><td>${n+1}</td><td>${h(i.description)}${i.summary?'<small> (ringkasan)</small>':''}</td><td>${h(i.packageUnit||'KOLI')}</td><td>${h(i.expectedPackages)}</td><td>${saved?.actualPackages==null?'________':h(saved.actualPackages)}</td><td>${saved?.damagedPackages==null?'________':h(saved.damagedPackages)}</td><td>${saved?.difference==null?'________':h(saved.difference)}</td><td>${h(saved?.notes||'')}<br>${saved?.checked?'☑ Diperiksa':'☐ Diperiksa'}</td></tr>`;}).join('');
 }).join('')||'<tr><td colspan="8">Rincian barang belum tersedia. Lengkapi berdasarkan dokumen atau pemeriksaan lapangan.</td></tr>'}</tbody></table><p>Petugas: ${h(data.inspection?.inspector||'____________________')} · Waktu: ${h(data.inspection?.inspectedAt||'____________________')} · Tanda tangan: ____________________</p><p class="note">*Jumlah rusak termasuk dalam jumlah aktual. Isian kosong berarti belum diperiksa. Instruksi tetap berlaku sampai ditindaklanjuti.</p></section>`;}).join('');
 const provenance=`<p class="source">PT SCMU · ${h(data.documentNumber)}</p>${data.manual?'<p class="source">Dasar pencatatan: '+h(data.manual.basis)+'<br>Dicatat oleh: '+h(data.manual.recordedByName||data.manual.recordedById)+' / '+h(data.manual.recordedAt)+'</p>':''}${data.draft?'<p class="notice">'+h(data.draftReason||'DRAF PEMERIKSAAN KONTAINER — RINCIAN BARANG BELUM TERSEDIA')+'</p>':''}`;
 const references=(data.sources||[]).map(s=>h(s.number||s.name)+(s.date?' / '+h(s.date.slice(0,10)):'')).join('; ');
 const source=(references?'<p class="source">Referensi: '+references+'</p>':'')+(data.warnings||[]).map(w=>'<p class="foot">'+h(w)+'</p>').join('');
 const context=provenance+source+(data.notes?'<p class="source">CATATAN: '+h(data.notes)+'</p>':'');
 return packingPhotoDocument({title:data.documentNumber,body:data.outputMode==='CHECKLIST'?'<div class="checklist">'+context+check+'</div>':summary+context+(check?'<div class="checklist">'+check+'</div>':''),extraStyle:checklistStyle});
}
export function printInternalPacking(data){const frame=document.createElement('iframe');frame.style.cssText='position:fixed;left:-9999px;width:1px;height:1px';frame.onload=()=>{frame.contentWindow.onafterprint=()=>frame.remove();frame.contentWindow.focus();frame.contentWindow.print();};frame.srcdoc=printableInternalPacking(data);document.body.appendChild(frame);setTimeout(()=>frame.remove(),60000);}
