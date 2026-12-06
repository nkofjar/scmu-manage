const {money}=require('./jpt');
const visible=require('./blOperationalCosts').visibleCharge;
const amount=value=>value==null||value===''?null:money(value).toFixed(2);
function compute(journey,charges){
 const jobs=new Map((journey.bills||[]).filter(b=>!require('./registerLifecycle').isTrashed(b)).filter(b=>b.jobId).map(b=>[b.jobId,b.job?.currency||null]));if(journey.sharedJobId)jobs.set(journey.sharedJobId,journey.sharedJob?.currency||null);
 const rows=[...new Map(charges.filter(c=>jobs.has(c.jobId)&&visible(c)&&!c.tariffSnapshot?.billId).map(c=>[c.id,c])).values()].map(c=>({id:c.id,description:c.description||'—',status:c.status,actualAmount:amount(c.actualAmount),estimatedAmount:amount(c.estimatedAmount),currency:jobs.get(c.jobId)||null}));
 const currencies=[...new Set(rows.map(r=>r.currency))],totals=currencies.map(currency=>({currency,total:currency?rows.filter(r=>r.currency===currency&&r.status==='APPROVED'&&r.actualAmount!=null).reduce((sum,r)=>sum.plus(r.actualAmount),money(0)).toFixed(2):null}));
 return {journey:Object.fromEntries(['id','number','vesselName','voyageNumber','period','destination'].map(k=>[k,journey[k]??null])),rows,totals,total:totals.length===1&&totals[0].currency?totals[0].total:null,unknownCount:rows.filter(r=>r.status==='APPROVED'&&r.actualAmount==null).length};
}
async function read(tx,id){
 const {text,fail}=require('./jpt');
 const journey=await tx.shippingJourney.findUnique({where:{id:text(id,'Pengiriman',100)},include:{sharedJob:{select:{currency:true}},bills:{include:{job:{select:{currency:true}}},orderBy:[{createdAt:'asc'},{id:'asc'}]}}});
 fail(journey&&!journey.deletedAt,'Pengiriman tidak ditemukan.',404);
 const ids=[...new Set([journey.sharedJobId,...(journey.bills||[]).filter(b=>!require('./registerLifecycle').isTrashed(b)).map(b=>b.jobId)].filter(Boolean))];
 const charges=ids.length?await tx.jobCharge.findMany({where:{jobId:{in:ids},kind:'COST'},orderBy:{createdAt:'desc'}}):[];
 return compute(journey,charges);
}
async function pdf(data){
 const PDFDocument=require('pdfkit'),doc=new PDFDocument({size:'A4',margin:45}),chunks=[];
 const done=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 const line=(text,size=10)=>{doc.fontSize(size);const width=doc.page.width-doc.page.margins.left-doc.page.margins.right,h=doc.heightOfString(String(text),{width}),bottom=doc.page.height-doc.page.margins.bottom,capacity=bottom-doc.page.margins.top;if(h<=capacity&&doc.y+h>bottom)doc.addPage();doc.text(String(text),{width});doc.moveDown(.35);};
 line('REKAPAN BIAYA BERSAMA',16);line([data.journey.vesselName,data.journey.voyageNumber].filter(Boolean).join(' / '),12);line([data.journey.number,data.journey.period,data.journey.destination].filter(Boolean).join(' | '));line('Hanya biaya bersama. Bukan bukti pembayaran. Estimasi tidak termasuk subtotal aktual.');
 const closing=data.totals.map(t=>[`Subtotal aktual ${t.currency||'(mata uang belum tersedia)'}: ${t.total??'Belum tersedia'}`,12]);
 if(data.unknownCount)closing.push([`Nominal aktual belum tersedia: ${data.unknownCount} entri. Subtotal belum lengkap.`,10]);
 const keepTogether=lines=>{
  const width=doc.page.width-doc.page.margins.left-doc.page.margins.right,bottom=doc.page.height-doc.page.margins.bottom;
  const height=lines.reduce((sum,[text,size])=>{doc.fontSize(size);return sum+doc.heightOfString(text,{width})+doc.currentLineHeight(true)*.35;},0);
  if(height<=bottom-doc.page.margins.top&&doc.y+height>bottom)doc.addPage();
 };
 for(const [i,row] of data.rows.entries()){
  const lines=[[`${i+1}. ${row.description}`,10],[`Status: ${row.status} | ${row.currency||'Mata uang belum tersedia'} | Aktual: ${row.status==='APPROVED'?(row.actualAmount??'Belum tersedia'):'Belum tercatat'} | Estimasi: ${row.estimatedAmount??'Belum tersedia'}`,10]];
  keepTogether(i===data.rows.length-1?[...lines,...closing]:lines);
  for(const args of lines)line(...args);
 }
 if(!data.rows.length)line('Belum ada biaya bersama.');
 for(const args of closing)line(...args);
 doc.end();return done;
}
module.exports={compute,read,pdf};
