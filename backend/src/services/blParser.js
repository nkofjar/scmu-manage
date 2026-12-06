const {Prisma}=require('@prisma/client');
const dateOf=value=>{const months={januari:'01',februari:'02',maret:'03',april:'04',mei:'05',juni:'06',juli:'07',agustus:'08',september:'09',oktober:'10',november:'11',desember:'12'};const normalized=String(value).replace(/\b(\d{1,2})[-\s]+([A-Za-z]+)[-\s]+(\d{4})\b/g,(all,day,month,year)=>months[month.toLowerCase()]?day.padStart(2,'0')+'-'+months[month.toLowerCase()]+'-'+year:all);const m=normalized.match(/\b(\d{2})[-/](\d{2})[-/](\d{4})\b/);if(!m)return null;const d=new Date(m[3]+'-'+m[2]+'-'+m[1]+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.getUTCDate()===+m[1]&&d.getUTCMonth()+1===+m[2]?d.toISOString():null;};
const labels={billNumber:/^(?:(?:NO\.?\s*)?B\s*\/\s*L\b|BILL\s+OF\s+LADING\s+(?:NO\b\.?|NUMBER\b))/i,shipperName:/^(?:Pengirim|Shipper)\b/i,consigneeName:/^(?:Penerima|Consignee)\b/i,notifyPartyName:/^(?:Pihak yang Memberitahu|Notify Party)\b/i,vesselName:/^(?:Kapal Laut|Nama Kapal|Vessel)\b/i,voyageNumber:/^(?:No\.? Pelayaran|Voyage|Voy\.?\s*No\.?)\b/i,portOfLoading:/^(?:Pelabuhan Muat|Port of Loading)\b/i,portOfDischarge:/^(?:Pelabuhan Bongkar|Port of Discharge)\b/i,issueDate:/^Tempat dan tanggal diterbitkan/i,onBoardDate:/^Tanggal Dimuat di atas kapal/i};
function parse(document){
 if(require('./tantoParser').known(document))return require('./tantoParser').parse(document);
 const fields={};const evidence={};const warnings=[];const containers=new Map();const cargoGroups=[];const cargoSources=[];let weights=[];
 // Require a carrier signature, never an arbitrary mention in a vessel/party value.
 const temasSignature=/^\s*(?:CARRIER\s*:\s*)?(TEMAS\s*LINE|TEMAS\s+SHIPPING|(?:PT\.?\s+)?TEMAS\s+TBK\.?|(?:PT\.?\s+)?(?:PELAYARAN\s+)?TEMPURAN\s+EMAS(?:\s+TBK\.?)?)\s*$/im;
 const carrierSource=page=>{const lines=page.text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);const signature=lines.find((line,index)=>temasSignature.test(line)&&!Object.values(labels).some(label=>label.test(lines[index-1]||'')))?.match(temasSignature)?.[1];return signature||lines.find(line=>/\bagent of carrier\s*\(PT\.?\s+Tempuran Emas\)/i.test(line));};
 const full=document.pages.map(p=>p.text).join('\n');const temas=document.pages.some(page=>carrierSource(page));const spil=!temas&&/SALAM\s+PACIFIC\s+INDONESIA\s+LINES|\bSPIL\b/i.test(full);
 const put=(key,value,page,source)=>{if(value==null||value==='')return;const text=typeof value==='string'?value.trim():value;if(fields[key]!==undefined&&fields[key]!==text){warnings.push('Nilai '+key+' berbeda antar halaman; periksa dokumen sumber.');return;}fields[key]=text;evidence[key]={page:page.number,method:page.method,source:String(source).slice(0,500),reviewRequired:temas||page.method==='LOCAL_OCR'};};
 for(const page of document.pages){
  if(page.method==='LOCAL_OCR')warnings.push('Hasil OCR perlu diperiksa, terutama nomor B/L, kontainer, segel, dan tanggal.');
  const lines=page.text.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  const combinedVessel=/^VESSEL\s*(?:&|AND|\/)\s*VOYAGE\s*(?:NO\.?)?/i;
  for(const [key,baseLabel]of Object.entries(labels)){
   const label=temas&&key==='vesselName'?/^(?:VESSEL\s*(?:&|AND|\/)\s*VOYAGE\s*(?:NO\.?)?|Kapal Laut\b|Nama Kapal\b|Vessel\b)/i:temas&&key==='issueDate'?/^(?:Tempat dan tanggal diterbitkan|Place and Date of Issue)\b/i:temas&&key==='onBoardDate'?/^(?:Tanggal Dimuat di atas kapal|Shipped On Board)\b/i:baseLabel;
   let value;let source;
   if(page.rows.length){
    for(let r=0;r<page.rows.length&&!value;r++){
     const row=page.rows[r];const anchor=row.items.find(i=>label.test(i.text));if(!anchor)continue;
     const tail=anchor.text.replace(label,'').replace(/^[\s:.-]+/,'').trim();
     const leftParty=['shipperName','consigneeName','notifyPartyName'].includes(key);let min=0,max=page.width;
     const spatialLabels=Object.values(labels).concat([/^(?:VESSEL\s*(?:&|AND|\/)\s*VOYAGE|PLACE OF RECEIPT|PLACE OF DELIVERY|PRE-CARRIAGE BY|No\. of Originals|Signed By|Freight Collect)/i]);
     if(temas){
      const peers=row.items.filter(i=>i===anchor||spatialLabels.some(l=>l.test(i.text))).sort((a,b)=>a.x-b.x);const index=peers.indexOf(anchor);min=anchor.x-25;max=index<peers.length-1?peers[index+1].x-5:leftParty?page.width*.5:page.width;
     }else if(leftParty){max=page.width*.57;}
     else if(['vesselName','voyageNumber','portOfLoading','portOfDischarge'].includes(key)&&spil){
      const peers=row.items.filter(i=>Object.values(labels).some(l=>l.test(i.text))||/^(Tempat Pengiriman|Tempat Penerimaan|Tujuan akhir)/i.test(i.text)).sort((a,b)=>a.x-b.x);const index=peers.indexOf(anchor);min=index>0?(peers[index-1].x+anchor.x)/2:0;max=index<peers.length-1?(anchor.x+peers[index+1].x)/2:page.width*.57;
     }else{min=anchor.x-15;}
     const same=row.items.filter(i=>i!==anchor&&i.x>anchor.x+(anchor.width||20)&&i.x<max).map(i=>i.text).join(' ');
     if(key==='billNumber'){value=(tail||same).match(/\b[A-Z0-9][A-Z0-9/-]{4,40}\b/i)?.[0];source=tail||same;}
     else if(key==='onBoardDate'){value=dateOf(tail||same);source=tail||same;}
     else if(tail&&!Object.values(labels).some(l=>l.test(tail))){value=key==='issueDate'?dateOf(tail):tail;source=tail;}
     else if(temas&&key==='vesselName'&&combinedVessel.test(anchor.text)&&same&&!Object.values(labels).some(l=>l.test(same))){value=same;source=same;}
     if(temas&&key==='issueDate'&&!value){for(let next=r+1;next<page.rows.length&&row.y-page.rows[next].y<=65;next++){const text=page.rows[next].items.filter(i=>i.x>=min&&i.x<max).map(i=>i.text).join(' ');const date=dateOf(text);if(date){value=date;source=text;break;}}}
     for(let next=r+1;!value&&next<Math.min(page.rows.length,r+6);next++){
      const candidate=page.rows[next];if(row.y-candidate.y>65)break;
      const text=candidate.items.filter(i=>i.x>=min&&i.x<max).map(i=>i.text).join(' ').trim();if(!text)continue;
      if(Object.values(labels).some(l=>l.test(text)))break;if(text==='-'||text==='"')continue;
      value=key==='issueDate'||key==='onBoardDate'?dateOf(text):text;source=text;
     }
    }
   }else{
    // OCR is a suggested transcription, never spatially trusted.
    const exact=new RegExp(label.source.replace(/\$$/,'')+'[\\s:.-]*(.*)','i');const index=lines.findIndex(line=>label.test(line));
    if(index>=0){const tail=lines[index].match(exact)?.[1]?.trim();value=tail||lines[index+1];source=lines[index]+' '+(value||'');if(Object.values(labels).some(l=>l.test(value||'')))value=null;}
   }
   if(temas&&key==='vesselName'&&(lines.some(line=>combinedVessel.test(line))||page.rows.some(row=>row.items.some(item=>combinedVessel.test(item.text))))){
    const combined=String(value||'').match(/^(.+?)\s*(?:\/\s*|\s+)(\d{1,4}\/\d{2,4})\s*$/);
    if(combined){put('voyageNumber',combined[2],page,source||value);value=combined[1].trim();}
   }
   if(!value)continue;
   if(key==='issueDate'||key==='onBoardDate')value=dateOf(value)||(/^\d{4}-\d{2}-\d{2}T/.test(value)?value:null);
   else if(key==='billNumber')value=value.match(/\b[A-Z0-9][A-Z0-9/-]{4,40}\b/i)?.[0];
   else if(key==='voyageNumber')value=value.match(/\b\d{1,4}(?:[./-]\d{2,4})?\b/)?.[0];
   else if(key==='portOfLoading'||key==='portOfDischarge')value=value.replace(/,?\s*INDONESIA\s*$/i,'').trim();
   if(typeof value==='string'&&!['issueDate','onBoardDate','billNumber'].includes(key))value=value.slice(0,200);
   put(key,value,page,source||value);
  }
  if(temas&&carrierSource(page))put('carrierName','TEMAS',page,carrierSource(page));
  if(spil)put('carrierName','SPIL',page,'PT. SALAM PACIFIC INDONESIA LINES');
  const weightHeader=page.rows.flatMap(r=>r.items).find(i=>/Berat Kotor|Gross Weight/i.test(i.text));
  for(const line of lines){
   const regex=/\b([A-Z]{4})[ .-]*(\d{3})[ .-]*(\d{3})[ .-]*(\d)\b/g;for(const m of line.matchAll(regex)){
    const number=m[1]+m[2]+m[3]+m[4];const rest=line.slice(m.index+m[0].length);const nextContainer=temas?rest.search(/\b[A-Z]{4}[ .-]*\d{3}[ .-]*\d{3}[ .-]*\d\b/):-1;const tail=nextContainer<0?rest:rest.slice(0,nextContainer);
    const containerType=temas?tail.match(/^\s*\/\s*((?:20|40)(?:FG|FB|GP|DC|HC|ST))\b/i)?.[1]||null:null;
    const sealCandidate=temas?tail.match(/^\s*\/\s*(?:20|40)(?:FG|FB|GP|DC|HC|ST)\s*\/\s*([A-Z0-9-]{3,25})(?=\s|$)/i)?.[1]||tail.match(/\b(?:SEAL(?:\s+NO\.?)?|SEGEL)\s*:?\s*([A-Z0-9-]{3,25})\b/i)?.[1]:tail.match(/^\s*(?:\/|SEAL\s*:?|SEGEL\s*:?)\s*([A-Z0-9-]{3,25})/i)?.[1];
    const seal=sealCandidate&&!(temas&&/^(?:20|40)(?:FG|FB|GP|DC|HC|ST)$/i.test(sealCandidate))?sealCandidate:null;
    const size=containerType?containerType.slice(0,2):tail.match(/\b(20|40)\s*(?:DC|HC|ST|GP|FT|FEET|['′])/i)?.[1]||null;
    const prior=containers.get(number);if(prior&&prior.seal!==seal)warnings.push('Nomor segel berbeda untuk '+number+'. Periksa sumber.');
    if(!prior)containers.set(number,{number,seal,size,...(containerType?{containerType}:{})});
   }
  }
  if(temas){
   const header=page.rows.find(r=>r.items.some(i=>/Description of Goods/i.test(i.text))&&r.items.some(i=>/Gross Weight/i.test(i.text)));
   if(header){
    const descriptionHeader=header.items.find(i=>/Description of Goods/i.test(i.text)),grossHeader=header.items.find(i=>/Gross Weight/i.test(i.text));
    const descriptionEnd=Math.min(...header.items.filter(i=>i.x>descriptionHeader.x).map(i=>i.x));
    for(const row of page.rows){
     if(row.y>=header.y)continue;
     const description=row.items.filter(i=>i.x>=descriptionHeader.x-7&&i.x<descriptionEnd-7).map(i=>i.text).join(' ').trim();
     const group=description.match(/^(\d+)\s+UNIT\s+CONT\.?\s+(\S+)\s+S\.T\.C\.?\s+(.+)$/i);if(!group)continue;
     const weightCell=row.items.filter(i=>i.x>=grossHeader.x-7).map(i=>i.text).join(' ').trim();
     const weight=weightCell.match(/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(KGS?)?$/i);
     cargoGroups.push({id:'cargo-'+(cargoGroups.length+1),containerType:group[2],containerCount:Number(group[1]),description:group[3].trim(),sourceWeight:weight?weight[1].replaceAll(',',''):null,sourceWeightUnit:weight&&(weight[2]||/\bKGS?\b/i.test(grossHeader.text))?'KG':null});
     cargoSources.push({page:page.number,method:page.method,source:description+' / '+weightCell});
    }
   }
  }
  if(spil){
   const items=page.rows.flatMap(r=>r.items),typeHeader=items.find(i=>/^Tipe$/i.test(i.text)),goodsHeader=items.find(i=>/^Keterangan barang yang dimuat$/i.test(i.text)),measurementHeader=items.find(i=>/^Ukuran$/i.test(i.text));
   const typeEnd=typeHeader?typeHeader.x+(typeHeader.width||15)+10:null;
   const weightEnd=measurementHeader?measurementHeader.x-5:weightHeader?weightHeader.x+65:page.width;
   const weightHeaderRow=weightHeader&&page.rows.find(r=>r.items.includes(weightHeader));
   const explicitKg=weightHeaderRow&&page.rows.some(r=>Math.abs(r.y-weightHeaderRow.y)<=25&&r.items.some(i=>i.x>=weightHeader.x-10&&i.x<weightEnd&&/\bKGS?\b/i.test(i.text)));
   for(const row of page.rows){
    if(!row.items.some(i=>/[A-Z]{4}[ .-]*\d/.test(i.text)))continue;
    const number=row.items.map(i=>i.text).join(' ').match(/\b([A-Z]{4})[ .-]*(\d{3})[ .-]*(\d{3})[ .-]*(\d)\b/);const container=number&&containers.get(number.slice(1).join(''));if(!container)continue;
    if(typeHeader&&goodsHeader){
     const type=row.items.filter(i=>i.x>=typeHeader.x-25&&i.x<typeEnd).map(i=>i.text).join(' ').trim();
     if(/^(?:20|40)\s*(?:DC|HC|ST|GP)$/i.test(type))container.containerType=type;
     const goods=row.items.filter(i=>i.x>=typeEnd&&i.x<(weightHeader?weightHeader.x-10:page.width)).map(i=>i.text).join(' ').replace(/^\d+\s+Unit\s+Cnt\s*-\s*/i,'').trim();if(goods)container.goodsDescription=goods;
    }
    if(weightHeader&&explicitKg){const value=row.items.filter(i=>i.x>=weightHeader.x-10&&i.x<weightEnd).map(i=>i.text).join('');if(/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(value)){container.sourceWeight=value.replaceAll(',','');container.sourceWeightUnit='KG';container.sourceWeightBasis='GROSS';weights.push(container.sourceWeight);}}
   }
  }
 }
 if(containers.size){fields.containers=[...containers.values()];evidence.containers={source:fields.containers.map(c=>c.number+' / '+(c.seal||'—')+(c.containerType?' / '+c.containerType:'')).join('\n'),reviewRequired:true};}
 if(cargoGroups.length){
  fields.cargoGroups=cargoGroups.map(group=>{const candidates=[...containers.values()].filter(c=>c.containerType===group.containerType).map(c=>c.number);const matches=group.containerCount>0&&candidates.length===group.containerCount&&cargoGroups.filter(g=>g.containerType===group.containerType).length===1;return {...group,containerNumbers:matches?candidates:[],mappingStatus:matches?'SUGGESTED':'UNRESOLVED'};});
  evidence.cargoGroups={...cargoSources[0],source:cargoSources.map(s=>s.source).join('\n'),reviewRequired:true};
  warnings.push('Kelompok muatan Temas terpisah dari daftar kontainer. Kandidat berdasarkan tipe dan jumlah hanya saran, bukan penetapan muatan atau berat per kontainer.');
 }
 if(weights.length===containers.size&&weights.length)fields.grossWeightKg=weights.reduce((sum,n)=>sum.plus(n),new Prisma.Decimal(0)).toFixed(3);
 if(temas)warnings.push('Format Temas dikenali; periksa semua hasil pembacaan dengan dokumen asli sebelum konfirmasi.');
 else if(!spil)warnings.push('Format belum dikenali sebagai SPIL. Periksa hasil pembacaan dan lengkapi kolom secara manual.');
 for(const key of ['billNumber','vesselName','voyageNumber','portOfLoading','portOfDischarge'])if(!fields[key])warnings.push('Kolom '+key+' belum terbaca. Lengkapi secara manual.');
 warnings.push('Tanggal penerbitan dan tanggal muat di kapal tidak digunakan otomatis sebagai tanggal keberangkatan atau tiba.');
 return {parser:temas?'TEMAS_V1':spil?'SPIL_V1':'GENERIC_REVIEW',documentType:spil||/BILL\s+OF\s+LADING|KONOSEMEN/i.test(full)?'BILL_OF_LADING':/DELIVERY\s+ORDER/i.test(full)?'DELIVERY_ORDER':/SURAT\s+KUASA/i.test(full)?'POWER_OF_ATTORNEY':'UNKNOWN',referenceBillNumbers:fields.billNumber?[fields.billNumber]:[],fields,evidence,warnings:[...new Set(warnings)],pages:document.pages.map(p=>({number:p.number,method:p.method,confidence:p.confidence??null})),text:full.slice(0,150000)};
}
module.exports={parse,dateOf};
