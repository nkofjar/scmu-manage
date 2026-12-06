const ExcelJS=require('exceljs');
const {rowsOf}=require('./packingFieldChecks');
const {Prisma}=require('@prisma/client');
function summaryRows(data){return (data.containers||[...new Map(data.groups.map(g=>[g.containerNumber,{number:g.containerNumber,seal:g.sealNumber}])).values()]).map(c=>{
 const groups=data.groups.filter(g=>g.containerNumber===c.number&&(!data.identityBasis||(g.sealNumber||null)===(c.seal||null)));const totals={};for(const g of groups)for(const i of g.dataLevel==='SUMMARY'?[{packages:g.summaryPackages,packageUnit:g.packageUnit}]:g.items){const u=i.packageUnit||'KOLI';totals[u]=i.packages==null||totals[u]===null?null:(totals[u]||0)+i.packages;}
 return {number:c.number,seal:c.seal,recipients:[...new Set(groups.map(g=>g.recipientName).filter(Boolean))],description:groups.map(g=>g.dataLevel==='SUMMARY'?g.goodsSummary:[...new Set(g.items.map(i=>i.description))].join('; ')).filter(Boolean).join('; '),quantities:Object.entries(totals).map(([unit,n])=>`${n??'Belum lengkap'} ${unit}`).join('; '),instructions:[...new Set(groups.flatMap(g=>[g.instructions,g.notes]).filter(Boolean))].join('; ')};
});}
// Presentation only: source snapshots and persisted document bytes are never rewritten.
function photoSheet(book,name,data,groups,source=data){
 const s=book.addWorksheet(name,{views:[{showGridLines:false}],pageSetup:{paperSize:9,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0,showGridLines:false,margins:{left:.25,right:.25,top:.3,bottom:.3,header:.1,footer:.1}}});
 s.columns=[4,20,2,14,9,3,4,20,2,14,9].map(width=>({width}));
 const font={name:'Times New Roman',bold:true,size:11},red={...font,color:{argb:'FFFF0000'}};
 const merged=(row,left,right,value,fill,extra={})=>{s.mergeCells(row,left,row,right);const c=s.getCell(row,left);c.value=value;c.font={...font,...extra};if(fill)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:fill}};return c;};
 const band=(value,fill,extra={})=>{const lines=String(value).split(/\r?\n/).flatMap(v=>v.length?Array.from({length:Math.ceil(v.length/90)},(_,i)=>v.slice(i*90,(i+1)*90)):['']);let row;for(let offset=0;offset<lines.length;offset+=24){row=s.addRow([]);const part=lines.slice(offset,offset+24);row.height=Math.max(22,part.length*14+8);merged(row.number,1,11,(offset&&String(value).startsWith('PENERIMA:')?'PENERIMA: (lanjutan)\n':'')+part.join('\n'),fill,extra);}return row;};
 band(data.title||'PACKING LIST KANTOR C','FFFF99CC',{size:18});
 band(`KAPAL: ${data.vesselName||''} | VOY: ${data.voyageNumber||''}`);
 band(`BERANGKAT: ${data.departureDate||''} | TIBA: ${data.arrivalDate||''}`);
 band(`ETA TGL STORAGE: ${data.storageUntil||''} | TGL DEMORAGE: ${data.demurrageFrom||''}`,null,{color:red.color});
 band(`JML CONT: ${data.containerCount??groups.reduce((n,g)=>n+g.rows.length,0)} | ${data.number||data.documentNumber||''}`);s.pageSetup.printTitlesRow='2:5';
 const lines=value=>String(value||'').split(/\r?\n/).flatMap(v=>v.length?Array.from({length:Math.ceil(v.length/26)},(_,i)=>v.slice(i*26,(i+1)*26)):['']);
 for(const group of groups){
  const entries=group.rows.flatMap((c,index)=>{const wrapped=lines(c.cargo);return Array.from({length:Math.max(1,Math.ceil(wrapped.length/10))},(_,part)=>({...c,printNumber:`${index+1}${part?' (lanjutan)':''}`,cargo:wrapped.slice(part*10,(part+1)*10).join('\n')}));});
  for(let offset=0;offset<Math.max(1,entries.length);offset+=12){
   if(offset)s.getRow(s.rowCount).addPageBreak();
   band(`PENGIRIM: ${group.sender||''}${offset?' (lanjutan)':''}`,'FFFF00FF');band(`PENERIMA: ${group.recipient||''}`,'FFFFFF00');band('NO.BL: '+(group.billNumbers||[]).filter(Boolean).join(', '));band('TGL DEMORAGE: '+(data.demurrageFrom||''),null,{color:red.color,italic:true,underline:true});
   const batch=entries.slice(offset,offset+12),half=Math.ceil(batch.length/2);let used=0;
   for(let n=0;n<half;n++){
    const pair=[batch[n],batch[n+half]],height=Math.max(42,...pair.map(c=>c?c.cargo.split('\n').length*14+12:0));
    if(used+height>540&&used){s.getRow(s.rowCount).addPageBreak();band(`PENGIRIM: ${group.sender||''} (lanjutan)`,'FFFF00FF');band(`PENERIMA: ${group.recipient||''}`,'FFFFFF00');band('NO.BL: '+(group.billNumbers||[]).filter(Boolean).join(', '));band('TGL DEMORAGE: '+(data.demurrageFrom||''),null,{color:red.color,italic:true,underline:true});used=0;}
    const start=s.rowCount+1;for(let i=0;i<3;i++)s.addRow([]).height=height/3;
    pair.forEach((c,index)=>{if(!c)return;const col=index?7:1;s.mergeCells(start,col,start+2,col);s.getCell(start,col).value=c.printNumber;s.mergeCells(start,col+1,start+1,col+1);const identity=s.getCell(start,col+1);identity.value=c.number||'';identity.border={bottom:{style:'thin',color:{argb:'FF000000'}}};s.getCell(start+2,col+1).value=c.seal||'';s.getCell(start+2,col+1).font=red;s.mergeCells(start,col+2,start+2,col+2);s.getCell(start,col+2).value=':';s.mergeCells(start,col+3,start+2,col+4);s.getCell(start,col+3).value=c.cargo;});used+=height;
   }
   s.addRow([]).height=10;
  }
 }
 for(const note of data.printNotes||[])if(note)band(note);
 s.eachRow(r=>r.eachCell(c=>{c.font={...font,...c.font};c.alignment={vertical:'top',wrapText:true};if(typeof c.value==='string')c.numFmt='@';}));s.getCell('A1').alignment={horizontal:'center',vertical:'middle'};s.pageSetup.printArea=`A1:K${s.rowCount}`;s.headerFooter.oddFooter='&LPT SCMU&C&P / &N';
 const snapshot=book.addWorksheet('Snapshot sumber');snapshot.columns=[{header:'Snapshot sumber lengkap (JSON berurutan)',width:100}];const raw=JSON.stringify(source);for(let offset=0;offset<raw.length;offset+=30000)snapshot.addRow([raw.slice(offset,offset+30000)]);return s;
}
async function workbook(data){
 const book=new ExcelJS.Workbook();book.creator='PT SCMU';book.created=new Date(data.generatedAt);const rows=rowsOf(data);
 const setup=(name,widths)=>{const s=book.addWorksheet(name,{pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}});s.columns=widths.map(width=>({width}));return s;};
 const band=(s,value)=>{const r=s.addRow([value]);s.mergeCells(r.number,1,r.number,s.columns.length);r.height=Math.max(26,Math.ceil(value.length/120)*15);r.font={bold:true};r.getCell(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFEAF1FA'}};return r;};
 const header=s=>{band(s,'PT SCMU — PACKING LIST');band(s,`${data.documentNumber} | B/L ${data.billNumber||'Belum tersedia'}`);band(s,`${data.vesselName||'—'} / ${data.voyageNumber||'—'} | ${data.portOfLoading||'—'} → ${data.portOfDischarge||'—'}`);band(s,data.draft?data.draftReason||'DRAF PEMERIKSAAN KONTTAINER — RINCIAN BARANG BELUM TERSEDIA':data.manual?`Input manual | Dasar: ${data.manual.basis} | Dicatat oleh: ${data.manual.recordedByName||data.manual.recordedById||'—'} | ${data.manual.recordedAt||'—'}`:'Sumber: '+data.sources.map(s=>s.number||s.name).join('; '));};
 if(data.outputMode!=='CHECKLIST'){
  const grouped=new Map();for(const r of summaryRows(data)){const recipient=r.recipients.join('; '),key=recipient;if(!grouped.has(key))grouped.set(key,{sender:data.shipperName,recipient,billNumbers:[data.billNumber],rows:[]});grouped.get(key).rows.push({...r,cargo:[r.description,r.quantities,r.instructions].filter(Boolean).join('\n')});}
  const provenance=data.manual?`Input manual | Dasar: ${data.manual.basis} | Dicatat oleh: ${data.manual.recordedByName||data.manual.recordedById||'—'} | ${data.manual.recordedAt||'—'}`:'Sumber: '+data.sources.map(s=>s.number||s.name).join('; ');
  photoSheet(book,'Ringkasan kontainer',{...data,containerCount:summaryRows(data).length,printNotes:[data.draft?data.draftReason||'DRAF PEMERIKSAAN KONTAINER':null,provenance,...data.warnings]},[...grouped.values()],data);
 }
 if(data.outputMode!=='SUMMARY'){
  const sheet=setup('Pemeriksaan lapangan',[6,24,25,40,38,13,14,14,13,13,13,45]);header(sheet);sheet.pageSetup.printTitlesRow='1:4';
  for(const c of summaryRows(data)){
   band(sheet,`Kontainer ${c.number} / Segel ${c.seal||'—'} | B/L ${data.billNumber||'Belum tersedia'}`);if(c.instructions)band(sheet,'INSTRUKSI: '+c.instructions);
   sheet.addRow(['No.','Kontainer','Segel','Penerima / Mark','Barang','Satuan','Dokumen','Aktual','Rusak','Selisih','Diperiksa','Catatan']).font={bold:true};
   rows.filter(r=>r.containerNumber===c.number&&(!data.identityBasis||(r.seal||null)===(c.seal||null))).forEach((r,n)=>{const saved=data.inspection?.rows.find(i=>i.key===r.key);const row=sheet.addRow([n+1,c.number,c.seal,r.recipient,r.description,r.unit,r.expectedPackages,saved?.actualPackages??null,saved?.damagedPackages??null,saved?.difference??null,saved?.checked?'Ya':null,saved?.notes||r.instructions||null]);row.height=48;});
   if(!rows.some(r=>r.containerNumber===c.number&&(!data.identityBasis||(r.seal||null)===(c.seal||null))))band(sheet,'Belum ada rincian barang. Lengkapi berdasarkan dokumen atau hasil pemeriksaan.');
   band(sheet,`Petugas: ${data.inspection?.inspector||'____________________'} | Waktu pemeriksaan: ${data.inspection?.inspectedAt||'____________________'} | Tanda tangan: ____________________`);
  }
 }
 const detail=setup('Rincian dan sumber',[25,35,45,15,15,15,14,20,40,25,22,22,12]);detail.addRow(['Kontainer','Penerima','Barang','Dokumen','Sumber aktual BA','Satuan','CBM','ID sumber','Nama sumber','Nomor sumber','Tanggal sumber','Sheet','Baris']).font={bold:true};
 for(const g of data.groups)for(const i of g.items){const source=data.sources.find(s=>s.id===g.sourceFileId);detail.addRow([g.containerNumber,g.recipientName,i.description,i.expectedPackages,data.sourceType==='RECEIVING_REPORT'?i.packages:null,i.packageUnit||'KOLI',i.volumeCbm==null?null:Number(i.volumeCbm),source?.id,source?.name,source?.number,source?.date?.slice(0,10),i.sourceSheet,i.sourceRow]);}
 if(data.sources.length)for(const source of data.sources)band(detail,`SUMBER: ${source.name} | ${source.number||'—'} | ${source.date?.slice(0,10)||'—'}`);
 if(data.totals.byUnit)for(const [unit,total]of Object.entries(data.totals.byUnit))band(detail,`TOTAL ${unit}: ${total==null?'Belum lengkap':total}`);
 for(const warning of data.warnings)band(detail,warning);
 for(const s of book.worksheets){if(s.name==='Ringkasan kontainer')continue;s.eachRow(r=>r.eachCell(c=>{c.alignment={vertical:'top',wrapText:true};c.border={bottom:{style:'hair',color:{argb:'FFCBD5E1'}}};}));s.headerFooter.oddFooter=`&LPT SCMU | ${data.billNumber||'Belum tersedia'}&C&P / &N`;s.pageSetup.printArea=`A1:${s.getColumn(s.columns.length).letter}${s.rowCount}`;}
 return book;
}
module.exports={summaryRows,photoSheet,workbook};
