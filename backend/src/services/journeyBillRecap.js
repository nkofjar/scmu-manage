const {Prisma}=require('@prisma/client');
const {fail,text}=require('./jpt');
const {isTrashed}=require('./registerLifecycle');
const key=value=>String(value||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const amount=value=>value==null?null:new Prisma.Decimal(value).toFixed(2);
function containerTotals(containers){
 const unique=new Map();for(const c of containers){const id=key(c.number);if(!id)continue;const old=unique.get(id);if(old&&old.size!==c.size)unique.set(id,{...c,size:null});else if(!old)unique.set(id,c);}
 const rows=[...unique.values()];return {twenty:rows.filter(c=>c.size==='20').length,forty:rows.filter(c=>c.size==='40').length,other:rows.filter(c=>!['20','40'].includes(c.size)).length,total:rows.length};
}
function compute(row,input,billId=null){
 if(billId!==null)fail(typeof billId==='string'&&billId.trim().length>0&&billId.length<=100,'Pilih B/L yang valid.');
 fail(row&&!row.deletedAt,'Pengiriman tidak ditemukan atau berada di Sampah.',404);
 const active=(row.bills||[]).filter(b=>!isTrashed(b)),source=billId?active.filter(b=>b.id===billId):active,jobs=new Map();
 if(billId)fail(source.length===1,'B/L tidak ditemukan pada pengiriman ini.',404);
 for(const b of source)if(b.jobId)jobs.set(b.jobId,b.job?.currency||null);
 if(!billId&&row.sharedJobId)jobs.set(row.sharedJobId,row.sharedJob?.currency||null);
 const bills=source.map(b=>{const normalized=require('./blRegister').normalize({},b);return {id:b.id,jobId:b.jobId,billNumber:b.billNumber||null,shipperName:b.shipperName||null,consigneeName:b.consigneeName||null,containers:normalized.containers.map(c=>({number:c.number,size:c.size})),counts:containerTotals(normalized.containers),cargo:normalized.register.cargoDescription||null,recordedAmount:amount(b.registerAmount),currency:jobs.get(b.jobId)};});
 const operational=require('./blOperationalCosts'),payroll=c=>Boolean(c.tariffSnapshot?.driverBonId||c.tariffSnapshot?.driverPayrollSnapshot),unallocated=c=>c.kind==='COST'&&!payroll(c)&&!c.tariffSnapshot?.billId;
 const unique=new Map();for(const c of input)if(jobs.has(c.jobId)&&!unique.has(c.id))unique.set(c.id,c);
 const present=c=>({id:c.id,jobId:c.jobId,billIds:c.tariffSnapshot?.billId?bills.filter(b=>b.id===c.tariffSnapshot.billId&&b.jobId===c.jobId).map(b=>b.id):unallocated(c)?[]:bills.filter(b=>b.jobId===c.jobId).map(b=>b.id),shared:unallocated(c)||c.jobId===row.sharedJobId,description:c.description,kind:c.kind,status:c.status,statusLabel:c.status==='APPROVED'?(c.tariffSnapshot?.approvalPolicy==='NONE'?'Tercatat':'Disetujui (riwayat)'):['PROPOSED','PENDING'].includes(c.status)?'Menunggu persetujuan lama':c.status,costSource:c.costSource||null,costCategory:c.costCategory||null,economicPurpose:c.tariffSnapshot?.economicPurpose||null,expenseComponent:c.tariffSnapshot?.expenseComponent||null,source:c.tariffSnapshot?.source||'MANUAL',rateType:c.tariffSnapshot?.rateType||null,operatingCostType:c.tariffSnapshot?.operatingCostType||null,vendor:c.vendor?.name||null,currency:jobs.get(c.jobId),actualAmount:amount(c.actualAmount),estimatedAmount:amount(c.estimatedAmount),counted:c.status==='APPROVED'&&c.actualAmount!=null});
 const records=[...unique.values()],legacySharedCosts=records.filter(c=>unallocated(c)&&operational.visibleCharge(c)).map(present);
 const charges=records.filter(c=>!billId||(!c.tariffSnapshot?.billId||c.tariffSnapshot.billId===billId)&&!unallocated(c)).map(present);
 // Reuse the B/L cost projection so vessel totals cannot drift from the source tables.
 const numeric=records.map(c=>({...c,estimatedAmount:new Prisma.Decimal(c.estimatedAmount??0),actualAmount:c.actualAmount==null?null:new Prisma.Decimal(c.actualAmount)})),works=row.data?.driverOperations?.works||[];
 const byBill=source.map(b=>{const data=operational.billRows(b,numeric,works).map(c=>({...c,estimatedAmount:unique.has(c.id)?amount(unique.get(c.id).estimatedAmount):null}));return {billId:b.id,billNumber:b.billNumber||null,data,...require('./journeys').costSummary(data)};});
 const data=byBill.flatMap(b=>b.data),operationalSummary={byBill,data,legacySharedCosts,...require('./journeys').costSummary(data,legacySharedCosts)};
 const incomeByBill=source.map(b=>{const data=operational.billRevenueRows(b,numeric,works);return {billId:b.id,billNumber:b.billNumber||null,data,...operational.revenueTotals(data)};}),incomeData=incomeByBill.flatMap(b=>b.data),revenue={byBill:incomeByBill,data:incomeData,...operational.revenueTotals(incomeData)};
 const currencies=[...new Set(jobs.values())];
 const financials=currencies.map(currency=>{
  const group=charges.filter(c=>c.currency===currency),scope=[...jobs].filter(([,v])=>v===currency).map(([id])=>id);
  const actual=kind=>group.filter(c=>currency&&c.counted&&c.kind===kind),total=kind=>actual(kind).length?actual(kind).reduce((sum,c)=>sum.plus(c.actualAmount),new Prisma.Decimal(0)):null;
  const income=total('REVENUE'),cost=total('COST');
  return {currency,income:income?.toFixed(2)??null,cost:cost?.toFixed(2)??null,difference:income&&cost?income.minus(cost).toFixed(2):null,profit:null,status:'PROVISIONAL',missingIncomeJobIds:scope.filter(id=>!actual('REVENUE').some(c=>c.jobId===id)),missingCostJobIds:scope.filter(id=>!actual('COST').some(c=>c.jobId===id)),pendingCount:group.filter(c=>c.status!=='REJECTED'&&!c.counted).length};
 });
 return {...(billId?{billId}:{}),revenue,workRevenues:revenue.data,revenueTotal:revenue.totalRevenue,unpricedRevenueCount:revenue.unpricedCount,journey:{id:row.id,number:row.number,vesselName:row.vesselName||null,voyageNumber:row.voyageNumber||null,period:row.period||null,destination:row.destination||null,archived:Boolean(row.archivedAt)},bills,charges,legacySharedCosts,operational:operationalSummary,financials,totals:{bills:bills.length,jobs:jobs.size,containers:containerTotals(bills.flatMap(b=>b.containers))},notes:[...(billId?['Rekap khusus B/L ini; biaya bersama pengiriman tidak dialokasikan otomatis. Transaksi job bersama B/L lain tidak boleh dijumlah ulang.']:[]),'Nominal buku B/L bukan pendapatan atau biaya aktual.','Biaya operasional baru Tercatat langsung tanpa persetujuan; catatan lama yang masih menunggu persetujuan tidak dihitung.','Total operasional adalah konsolidasi biaya B/L; biaya legacy belum dialokasikan dan payroll tidak termasuk.','Keuangan umum mempertahankan transaksi historis termasuk payroll dan biaya bersama pada rekap kapal; pendapatan job bersama bukan alokasi pendapatan B/L.','Biaya tercatat bukan pembayaran. Bonrate belum dihargai tetap bernilai tidak diketahui, bukan nol.','Selisih tercatat bersifat sementara, bukan laba final. Nilai yang belum dicatat tetap tidak diketahui.','Kontainer fisik dan transaksi bersama dihitung satu kali; rincian B/L tidak boleh dijumlah ulang.']};
}
async function get(tx,id,billId=null){
 const row=await tx.shippingJourney.findUnique({where:{id:text(id,'Pengiriman',100)},include:{sharedJob:{select:{currency:true}},bills:{include:{job:{select:{currency:true}}},orderBy:[{createdAt:'asc'},{id:'asc'}]}}});
 fail(row&&!row.deletedAt,'Pengiriman tidak ditemukan atau berada di Sampah.',404);
 const ids=[...new Set([row.sharedJobId,...row.bills.filter(b=>!isTrashed(b)).map(b=>b.jobId)].filter(Boolean))];
 const charges=ids.length?await tx.jobCharge.findMany({where:{jobId:{in:ids}},include:{vendor:{select:{name:true}}},orderBy:[{createdAt:'asc'},{id:'asc'}]}):[];
 return compute(row,charges,billId);
}
const componentLabels={STAFF_MEALS:'Makan staf',DRIVER_MEALS:'Makan sopir',KP3:'KP3',QUARANTINE:'Karantina',EXTERNAL_VEHICLE:'Kendaraan / kas eksternal',FORKLIFT:'Forklift / alat berat',ESCORT:'Pengawalan',OTHER:'Lainnya'};
const componentLabel=value=>componentLabels[value]||value;
const costType=c=>c.source==='BONRATE'?c.rateType||'Tidak diketahui':componentLabel(c.expenseComponent)||c.operatingCostType?.name||c.tariffSnapshot?.operatingCostType?.name||c.description||'Tidak diketahui';
const purposeLabel=value=>value==='OPERATIONAL_EXPENSE'?'Biaya operasional':value==='COMPANY_REVENUE'?'Pendapatan perusahaan (historis)':value||'Tidak ditandai (historis)';
function exportTables(recap){
 return [
  {name:'Ringkasan',headers:['Rincian','Nilai'],rows:[['Pengiriman',recap.journey.number],['Kapal',recap.journey.vesselName],['Voyage',recap.journey.voyageNumber],['Periode',recap.journey.period],['Tujuan',recap.journey.destination],['B/L',recap.totals.bills],['Biaya pekerjaan Bonrate',recap.operational.workCost],['Biaya tambahan',recap.operational.additionalCost],['Subtotal operasional tercatat (bukan dibayar)',recap.operational.totalCost],['Biaya bersama belum dialokasikan (di luar subtotal)',recap.operational.sharedCostTotal],['Bonrate belum dihargai',recap.operational.unpricedCount],['Kontainer fisik',recap.totals.containers.total],['20 ft',recap.totals.containers.twenty],['40 ft',recap.totals.containers.forty],['Lain / tidak diketahui',recap.totals.containers.other],...recap.notes.map(n=>['Catatan',n])]},
  {name:'Biaya operasional',headers:['ID','B/L','Sumber','Bonrate','Kontainer','Uraian','Komponen / jenis biaya','Tujuan ekonomi','Status','Alasan belum dihargai','Jumlah','Satuan','Harga satuan','Nominal tercatat'],rows:recap.operational.data.map(c=>[c.id,c.billNumber||c.billId,c.source,c.bonrateNumber,(c.containerNumbers||[c.containerNumber]).filter(Boolean).join(', '),c.description,costType(c),purposeLabel(c.economicPurpose),c.statusLabel,c.pricingReason,c.quantity,c.unit,c.unitPrice,c.totalAmount])},
  {name:'Operasional per B-L',headers:['B/L','Biaya pekerjaan Bonrate','Biaya tambahan','Subtotal tercatat (bukan dibayar)','Bonrate belum dihargai'],rows:recap.operational.byBill.map(b=>[b.billNumber||b.billId,b.workCost,b.additionalCost,b.totalCost,b.unpricedCount])},
  {name:'Biaya per jenis',headers:['Komponen / jenis biaya','Subtotal tercatat (bukan dibayar)','Jumlah entri','Belum dihargai'],rows:recap.operational.byType.map(t=>[componentLabel(t.type),t.totalCost,t.count,t.unpricedCount])},
  {name:'Jenis biaya per B-L',headers:['B/L','Komponen / jenis biaya','Subtotal tercatat (bukan dibayar)','Jumlah entri','Belum dihargai'],rows:recap.operational.byBill.flatMap(b=>b.byType.map(t=>[b.billNumber||b.billId,componentLabel(t.type),t.totalCost,t.count,t.unpricedCount]))},
  {name:'B-L',headers:['ID','B/L','Shipper','Consignee','20 ft','40 ft','Lain','Kontainer','Muatan','Nominal buku (bukan aktual)','Mata uang'],rows:recap.bills.map(b=>[b.id,b.billNumber,b.shipperName,b.consigneeName,b.counts.twenty,b.counts.forty,b.counts.other,b.containers.map(c=>c.number).join(', '),b.cargo,b.recordedAmount,b.currency])},
  {name:'Legacy belum dialokasikan',headers:['ID','Job','Uraian','Status','Mata uang','Aktual (bukan total operasional)','Estimasi'],rows:recap.legacySharedCosts.map(c=>[c.id,c.jobId,c.description,c.statusLabel,c.currency,c.actualAmount,c.estimatedAmount])},
  {name:'Pendapatan Bonrate historis',headers:['ID','B/L','Bonrate','Kontainer','Uraian','Status','Alasan belum dihargai','Jumlah','Satuan','Harga satuan','Pendapatan historis tercatat'],rows:recap.revenue.data.map(c=>[c.id,c.billNumber||c.billId,c.bonrateNumber,(c.containerNumbers||[c.containerNumber]).filter(Boolean).join(', '),c.description,c.statusLabel,c.pricingReason,c.quantity,c.unit,c.unitPrice,c.totalAmount])},
  {name:'Pendapatan per B-L historis',headers:['B/L','Pendapatan historis tercatat (bukan diterima)','Bonrate belum dihargai'],rows:recap.revenue.byBill.map(b=>[b.billNumber||b.billId,b.totalRevenue,b.unpricedCount])},
  {name:'Keuangan',title:'Keuangan historis / umum (bukan laporan akhir biaya operasional)',headers:['Mata uang','Pendapatan historis / umum','Biaya umum termasuk riwayat','Selisih tercatat sementara','Status','Job pendapatan belum tercatat','Job biaya belum tercatat','Usulan / nominal belum lengkap'],rows:recap.financials.map(f=>[f.currency||'Tidak diketahui',f.income,f.cost,f.difference,f.status,f.missingIncomeJobIds.join(', '),f.missingCostJobIds.join(', '),f.pendingCount])},
  {name:'Transaksi',title:'Transaksi historis / umum (terpisah dari subtotal operasional)',headers:['ID','Job','B/L','Lingkup','Uraian','Jenis','Status','Sumber biaya','Kategori umum','Komponen / jenis biaya','Tujuan ekonomi','Vendor','Mata uang','Aktual','Estimasi (bukan aktual)','Dihitung'],rows:recap.charges.map(c=>[c.id,c.jobId,c.billIds.map(id=>recap.bills.find(b=>b.id===id)?.billNumber||id).join(', '),c.shared?'Legacy / bersama':'Job B/L',c.description,c.kind,c.statusLabel,c.costSource,c.costCategory,costType(c),purposeLabel(c.economicPurpose),c.vendor,c.currency,c.actualAmount,c.estimatedAmount,c.counted?'Ya':'Tidak'])}
 ];
}
async function workbook(recap){
 const book=new(require('exceljs').Workbook)();book.creator='SCMU';
 for(const table of exportTables(recap)){const sheet=book.addWorksheet(table.name);sheet.addRow(table.headers);for(const row of table.rows)sheet.addRow(row.map(v=>v??null));sheet.getRow(1).font={bold:true};sheet.columns.forEach((c,i)=>{c.width=i===0?24:32;c.alignment={vertical:'top',wrapText:true};});sheet.views=[{state:'frozen',ySplit:1}];}
 return Buffer.from(await book.xlsx.writeBuffer());
}
function pdf(recap){
 return new Promise((resolve,reject)=>{
  const doc=new(require('pdfkit'))({size:'A4',margin:40,info:{Title:'Rekap biaya operasional B/L '+recap.journey.number}}),chunks=[];doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
  doc.fontSize(18).text('Rekap biaya operasional B/L');doc.fontSize(10).text('Rekapan B/L - biaya tercatat, bukan pembayaran');doc.moveDown();
  for(const table of exportTables(recap)){
   doc.font('Helvetica-Bold').fontSize(13).text(table.title||table.name);doc.moveDown(.3);doc.font('Helvetica').fontSize(9);
   for(const row of table.rows){
    const lines=row.map((v,i)=>v==null||v===''?null:table.headers[i]+': '+v).filter(Boolean);
    for(const line of lines)doc.text(line,{lineGap:2});doc.moveDown(.6);
   }
   doc.moveDown();
  }
  doc.end();
 });
}
module.exports={compute,get,pdf,workbook};
