// Shared presentation only: callers retain their original source/config contracts.
export const packingEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function packingDate(value){
 if(!value)return '';
 const parsed=new Date(value);
 return Number.isNaN(parsed.getTime())?String(value):new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jayapura',dateStyle:'long'}).format(parsed);
}
export const packingPhotoStyle=`@page{size:A4 portrait;margin:10mm}
html,body{margin:0;background:white;color:#000}*{box-sizing:border-box}
.photo-packing{font:700 12px/1.22 "Times New Roman",Times,serif;color:#000}
.photo-packing h1{font:bold 28px/1.1 "Times New Roman",Times,serif;text-align:center;background:#ffb3da;margin:0 0 10px;padding:5px 3px;overflow-wrap:anywhere}
.photo-packing dl{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;margin:8px 0 10px}
.photo-packing dl div{display:flex;gap:5px;min-width:0}.photo-packing dt{min-width:120px}.photo-packing dd{margin:0;overflow-wrap:anywhere}
.photo-packing .deadline,.photo-packing .seal,.photo-packing .group-demurrage{color:#c00000}
.photo-packing .packing-columns{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 10px}
.photo-packing th{text-align:left;font-weight:700}.photo-packing td,.photo-packing th{border:0;vertical-align:top;overflow-wrap:anywhere;white-space:normal}
.photo-packing .masthead{padding:0 0 5px}.photo-packing .sender,.photo-packing .recipient{padding:3px 4px}
.photo-packing .sender{background:#ff8fda}.photo-packing .recipient{background:#ffff00}
.photo-packing .refs{padding:3px 4px}.photo-packing .group-demurrage{font-style:italic;text-decoration:underline;padding:3px 4px 6px}
.photo-packing .no{width:3.5%;padding:5px 2px}.photo-packing .identity{width:18%;padding:5px 2px}
.photo-packing .colon{width:2%;padding:5px 1px}.photo-packing .cargo{width:25%;padding:5px 3px}
.photo-packing .spacer{width:3%;padding:0}.photo-packing .seal{display:block;border-top:1px solid #000;margin-top:2px;padding-top:2px;min-height:14px}
.photo-packing p{margin:0 0 3px;white-space:pre-wrap;overflow-wrap:anywhere}
.photo-packing .small{font-size:10px;font-weight:400}.photo-packing .emphasis{font-weight:bold}
.photo-packing .source,.photo-packing .foot{font-size:10px;font-weight:400;margin:5px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.photo-packing .foot{break-before:avoid;page-break-before:avoid}
.photo-packing .notice{margin:6px 0;font-size:11px}.photo-packing thead{display:table-header-group}
.photo-packing tr{break-inside:avoid;page-break-inside:avoid}.photo-packing .total{margin:8px 0}
.photo-packing,.photo-packing *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
`;
export function packingMasthead(data){
 const h=packingEscape;
 const field=(label,value,red=false)=>`<div><dt${red?' class="deadline"':''}>${label}</dt><dd>: ${h(value)}</dd></div>`;
 return `<h1>${h(data.title||'PACKING LIST KANTOR C')}</h1><dl>${field('KAPAL',data.vesselName)}${field('VOY',data.voyageNumber)}${field('BERANGKAT',data.departureDate)}${field('TIBA',data.arrivalDate)}${field('ETA TGL STORAGE',data.storageDate,true)}${field('TGL DEMORAGE',data.demurrageDate,true)}${field('JML CONT.',data.containerCount==null?'':data.containerCount+' CONT.')}</dl>${data.reference?'<p class="source">'+h(data.reference)+'</p>':''}`;
}
// A bounded fragment can fit beneath compact repeated group identity on a page.
// Split every text field, not just recipient arrays: one long note can exceed A4.
function fragments(row){
 const pieces=[];
 for(const line of row.lines||[]){
  const value=String(line.text??'');if(!value)continue;
  for(const paragraph of value.split(/\r?\n/)){
   let rest=paragraph;
   while(rest.length>180){let cut=rest.lastIndexOf(' ',180);if(cut<90)cut=180;pieces.push({...line,text:rest.slice(0,cut)});rest=rest.slice(cut);}
   if(rest)pieces.push({...line,text:rest});
  }
 }
 const result=[];let current=[],height=0;
 for(const piece of pieces){const size=Math.max(1,Math.ceil(piece.text.length/27));if(current.length&&height+size>12){result.push(current);current=[];height=0;}current.push(piece);height+=size;}
 if(current.length||!result.length)result.push(current);
 return result.map((lines,index)=>({...row,lines,continued:index>0}));
}
export function packingPhotoGroup(group){
 const h=packingEscape,rows=group.rows.flatMap(fragments),chunks=[];
 for(let offset=0;offset<Math.max(1,rows.length);offset+=24)chunks.push(rows.slice(offset,offset+24));
 return chunks.map((part,chunk)=>{
  const half=Math.ceil(part.length/2);
  const cells=row=>row?`<td class="no">${h(row.printNumber)}${row.continued?'<br><small>lanj.</small>':''}</td><td class="identity"><b>${h(row.number)}</b><strong class="seal">${h(row.seal)}</strong></td><td class="colon">:</td><td class="cargo">${row.lines.map(line=>'<p'+(line.kind?' class="'+h(line.kind)+'"':'')+'>'+h(line.text)+'</p>').join('')}</td>`:'<td></td><td></td><td></td><td></td>';
  return `<table class="packing-columns"><colgroup><col class="no"><col class="identity"><col class="colon"><col class="cargo"><col class="spacer"><col class="no"><col class="identity"><col class="colon"><col class="cargo"></colgroup><thead><tr><th colspan="9" class="sender">PENGIRIM: ${h(group.sender)}${group.continued||chunk?' (lanjutan)':''}</th></tr><tr><th colspan="9" class="recipient">PENERIMA: ${h(group.recipient)}</th></tr><tr><th colspan="9" class="refs">NO. BL: ${(group.billNumbers||[]).map(h).join(', ')}</th></tr></thead><tbody>${Array.from({length:half},(_,index)=>'<tr>'+cells(part[index])+'<td class="spacer"></td>'+cells(part[index+half])+'</tr>').join('')}</tbody></table>`;
 }).join('');
}
export function packingPhotoDocument({title,body,extraStyle=''}){
 return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${packingEscape(title)}</title><style>${packingPhotoStyle}${extraStyle}</style></head><body><main class="photo-packing">${body}</main></body></html>`;
}
