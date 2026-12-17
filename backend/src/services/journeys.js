const {randomUUID}=require('node:crypto');
const {fail,text,integer,audit,money}=require('./jpt');
const {notTrashed,isTrashed}=require('./registerLifecycle');
const {vesselKey,voyageKey}=require('./vessels');
const {calendarDate}=require('./registerFields');
const keyText=v=>String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const keyOf=r=>r.vesselName&&r.voyageNumber&&r.period&&r.destination?[vesselKey(r.vesselName),voyageKey(r.voyageNumber),r.period,keyText(r.destination)].join('|'):null;
const childInclude=()=>{
 const base=require('./blRegister').include,allocations=base.allocations,packingList=allocations.include.packingList;
 return {...base,history:false,allocations:{...allocations,include:{...allocations.include,packingList:{...packingList,select:{...packingList.select,document:true}}}}};
};
const include=()=>({files:true,bills:{include:childInclude(),orderBy:[{createdAt:'asc'},{id:'asc'}]}});
async function packingSources(tx,row){
 if(!row.data?.voyagePacking?.sourceSignature)return row;
 return {...row,bills:await Promise.all((row.bills||[]).map(bill=>require('./documentScope').annotate(tx,bill)))};
}
async function get(tx,id){const row=await tx.shippingJourney.findUnique({where:{id:text(id,'Pengiriman',100)},include:include()});fail(row,'Pengiriman tidak ditemukan.',404);return packingSources(tx,row);}
function mutable(row,version){fail(!row.deletedAt&&!row.archivedAt,'Pengiriman di arsip/Sampah hanya dapat dibaca.',409);if(version!==undefined)fail(integer(version,'Versi')===row.version,'Data pengiriman berubah. Muat ulang sebelum menyimpan.',409);}
const DEADLINE_KEYS=['etaDate','storageUntil','demurrageFrom','emptyReturnDue'];
const deadlinesConfigured=row=>Boolean(row.data?.deadlines&&typeof row.data.deadlines==='object'&&!Array.isArray(row.data.deadlines));
function deadlineDates(row){
 const saved=deadlinesConfigured(row)?row.data.deadlines:{};
 return Object.fromEntries(DEADLINE_KEYS.map(k=>[k,k==='etaDate'?(row.arrivalDate?new Date(row.arrivalDate).toISOString():null):saved[k]||null]));
}
function legacyDeadlineEvidence(row){return visibleBills(row).filter(b=>b.registerData?.operational?.deadlines).map(b=>({billId:b.id,billNumber:b.billNumber||null,deadlines:JSON.parse(JSON.stringify(b.registerData.operational.deadlines))}));}
function deadlineEnvelope(row){return {version:row.version,deadlines:deadlineDates(row),legacyDeadlines:legacyDeadlineEvidence(row)};}
async function deadlines(tx,id){return deadlineEnvelope(await get(tx,id));}
async function saveDeadlines(tx,user,id,body){
 const before=await get(tx,id);fail(body.version!==undefined,'Versi wajib diisi.');mutable(before,body.version);
 fail(body.deadlines&&typeof body.deadlines==='object'&&!Array.isArray(body.deadlines),'Batas waktu harus berupa objek.');
 const values=Object.fromEntries(DEADLINE_KEYS.map(k=>[k,calendarDate(body.deadlines[k],k)]));
 fail(!values.storageUntil||!values.demurrageFrom||values.demurrageFrom>=values.storageUntil,'Demurrage date must not precede the storage deadline');
 fail(!before.departureDate||!values.etaDate||new Date(values.etaDate)>=new Date(before.departureDate),'Tanggal tiba harus sesudah tanggal berangkat.');
 const result=await tx.shippingJourney.updateMany({where:{id:before.id,version:before.version,archivedAt:null,deletedAt:null},data:{data:{...(before.data||{}),deadlines:values},arrivalDate:values.etaDate,version:{increment:1}}});
 fail(result.count===1,'Data pengiriman berubah. Muat ulang sebelum menyimpan.',409);
 await audit(tx,user,'JOURNEY_DEADLINES_UPDATED','ShippingJourney',before.id,{before:deadlineDates(before),deadlines:values});
 return deadlines(tx,id);
}
function normalize(body,before={}){
 const value={};for(const k of ['vesselName','voyageNumber','destination','notes'])value[k]=body[k]===undefined?before[k]||null:text(body[k],k,k==='notes'?2000:200,true);
 value.period=body.period===undefined?before.period||null:text(body.period,'Periode',7,true);fail(!value.period||/^[12]\d{3}(?:-(?:0[1-9]|1[0-2]))?$/.test(value.period),'Periode harus berupa tahun atau tahun-bulan.');
 for(const k of ['departureDate','arrivalDate'])value[k]=body[k]===undefined?before[k]||null:calendarDate(body[k],k);
 fail(!value.departureDate||!value.arrivalDate||new Date(value.departureDate)<=new Date(value.arrivalDate),'Tanggal tiba harus sesudah tanggal berangkat.');
 for(const k of ['vesselId','voyageId'])value[k]=body[k]===undefined?before[k]||null:text(body[k],k,100,true);
 return value;
}
function compatible(j,b){return (!j.vesselName||!b.vesselName||vesselKey(j.vesselName)===vesselKey(b.vesselName))&&(!j.voyageNumber||!b.voyageNumber||voyageKey(j.voyageNumber)===voyageKey(b.voyageNumber))&&(!j.destination||!b.portOfDischarge||keyText(j.destination)===keyText(b.portOfDischarge))&&(!j.voyageId||!b.voyageId||j.voyageId===b.voyageId);}
function duplicateJourney(existingJourneyId){return Object.assign(new Error('Pengiriman kapal/voyage/periode/tujuan ini sudah ada. Buka pengiriman tersebut untuk menambahkan B/L.'),{status:409,existingJourneyId});}
const originOf=row=>typeof row?.data?.origin==='string'?row.data.origin.trim()||null:null;
async function save(tx,user,id,body,{origin}={}){
 const before=id?await get(tx,id):null;if(before)mutable(before,body.version);
 const originInput=body.origin===undefined?origin:body.origin;
 const originChange=originInput===undefined?{}:{origin:text(typeof originInput==='string'?originInput.trim():originInput,'Pelabuhan asal',200,true)};
 const fields=normalize(body,before||{});fail(!fields.voyageId||fields.vesselId,'Pilih kapal untuk voyage tersebut.');if(fields.vesselId)await require('./vessels').links(tx,{...fields,portOfDischarge:fields.destination},before||{});
 if(fields.voyageId){const v=await tx.voyage.findUnique({where:{id:fields.voyageId}});fail(!fields.period||fields.period===v.period,'Periode harus sesuai dengan master voyage.');fields.period=v.period;}
 if(before)fail(before.bills.filter(b=>!isTrashed(b)).every(b=>compatible(fields,b)),'Kapal, voyage, atau tujuan berbeda dengan B/L yang terhubung. Periksa B/L sebelum mengubah identitas perjalanan.',409);
 const activeKey=keyOf(fields);if(activeKey){const other=await tx.shippingJourney.findFirst({where:{activeKey,...(id?{id:{not:id}}:{})}});if(other)throw duplicateJourney(other.id);}
 const data={...fields,activeKey,data:{...(before?.data||{}),...originChange,periodConfirmed:Boolean(fields.period),...(before&&deadlinesConfigured(before)?{deadlines:{...before.data.deadlines,etaDate:fields.arrivalDate?new Date(fields.arrivalDate).toISOString():null}}:{})}};
 const row=before?await tx.shippingJourney.update({where:{id},data:{...data,version:{increment:1}}}):await tx.shippingJourney.create({data:{...data,number:'PGR-'+randomUUID().slice(0,12).toUpperCase(),createdById:user.id}});
 await audit(tx,user,before?'JOURNEY_UPDATED':'JOURNEY_CREATED','ShippingJourney',row.id,{fields:{...fields,...originChange}});return present(await get(tx,row.id));
}
async function forBill(tx,user,body){
 if(!tx.shippingJourney)return null;
 if(body.journeyId){const row=await get(tx,body.journeyId);mutable(row);fail(compatible(row,body),'Kapal, voyage, atau tujuan B/L berbeda dengan pengiriman yang dipilih.',409);
  const fields=normalize({vesselName:row.vesselName||body.vesselName,voyageNumber:row.voyageNumber||body.voyageNumber,destination:row.destination||body.portOfDischarge,period:row.period||String(new Date(body.issueDate||body.onBoardDate||Date.now()).getUTCFullYear())},row);
  const key=keyOf(fields);if(key){const other=await tx.shippingJourney.findFirst({where:{activeKey:key,id:{not:row.id}}});fail(!other,'Perjalanan ini sudah memiliki pengiriman. Buka pengiriman tersebut.',409);}
  if(['vesselName','voyageNumber','destination','period'].some(k=>!row[k]&&fields[k]))return tx.shippingJourney.update({where:{id:row.id},data:{...fields,activeKey:key,version:{increment:1}}});return row;}
 const fields=normalize({vesselId:body.vesselId,voyageId:body.voyageId,vesselName:body.vesselName,voyageNumber:body.voyageNumber,destination:body.portOfDischarge,period:body.issueDate?.slice?.(0,4)||body.onBoardDate?.slice?.(0,4)||String(new Date().getUTCFullYear())});
 if(fields.voyageId){const voyage=await tx.voyage.findUnique({where:{id:fields.voyageId}});if(voyage)fields.period=voyage.period;}
 const key=keyOf(fields);let row=key?await tx.shippingJourney.findUnique({where:{activeKey:key}}):null;
 if(row){mutable(row);return row;}
 row=await tx.shippingJourney.create({data:{...fields,activeKey:key,number:'PGR-'+randomUUID().slice(0,12).toUpperCase(),createdById:user.id,data:{periodConfirmed:Boolean(fields.voyageId),autoCreated:true}}});
 await audit(tx,user,'JOURNEY_CREATED','ShippingJourney',row.id,{fromBill:true});return row;
}
const visibleBills=row=>(row.bills||[]).filter(b=>!isTrashed(b)||row.deletedAt&&row.data?.trash?.billIds?.includes(b.id));
function summary(row){
 const origin=originOf(row),bills=visibleBills(row),containers=new Map(),origins=new Set(origin?[origin]:[]),files=new Set((row.files||[]).map(f=>f.filename));
 for(const b of bills){if(b.portOfLoading)origins.add(b.portOfLoading);for(const c of require('./blRegister').normalize({},b).containers){const key=keyText(c.number);if(key&&!containers.has(key))containers.set(key,{...c,billIds:[b.id]});else if(key)containers.get(key).billIds.push(b.id);}for(const f of b.files||[])if(f.filename)files.add(f.filename);}
 return {billCount:bills.filter(b=>b.billNumber).length,detailCount:bills.length,draftCount:bills.filter(b=>!b.billNumber).length,containerCount:containers.size,documentCount:files.size,origin,origins:[...origins],containers:[...containers.values()],missingBL:bills.filter(b=>!require('./blRegister').availability(b).billOfLading).length};
}
function present(row,detail=true){
 const {bills,files,...data}=row;const counts=summary(row);
 const children=visibleBills(row),references=[],voyageFilenames=new Set();
 // Resolve physical ownership before publicFile hides filenames; keep raw aliases
 // in billDocumentFiles for document/evidence operations, not in the B/L list.
 if(detail)for(const b of children)for(const f of billDocumentFiles(b)){
  references.push({filename:f.filename,bill:{id:b.id,billNumber:b.billNumber}});
  for(const [index,id]of (f.scope?.billIds||[]).entries())references.push({filename:f.filename,bill:{id,billNumber:f.scope.billNumbers?.[index]}});
  if(f.scope?.type==='VOYAGE'||require('./documentScope').metadata(b,f).scope.type==='VOYAGE')voyageFilenames.add(f.filename);
 };
 const publicBillFiles=b=>{
  const seen=new Set();
  return require('./shipmentDocuments').linkedFiles(b).filter(f=>{const key=f.filename||f.id;if(seen.has(key))return false;seen.add(key);return true;}).map(f=>{
   const scope=require('./documentScope'),annotated=scope.metadata({...b,journeyId:row.id},f,references,voyageFilenames.has(f.filename)?new Set([f.id]):new Set());
   if(annotated.scope.type==='BL'&&f.filename&&(files||[]).some(common=>common.filename===f.filename)){
    annotated.scope={...annotated.scope,type:'SHARED'};
    annotated.mappingWarning=f.category==='PACKING_LIST'?scope.MAPPING_WARNING:null;
   }
   return require('./shipmentDocuments').publicFile(annotated);
  });
 };
 return {...data,...counts,deadlines:deadlineDates(row),deadlinesConfigured:deadlinesConfigured(row),legacyDeadlines:legacyDeadlineEvidence(row),packing:require('./journeyOverview').facts(row),label:row.vesselName?[row.vesselName,row.voyageNumber?'Voyage '+row.voyageNumber:null].filter(Boolean).join(' — '):row.number,deleted:Boolean(row.deletedAt),archived:Boolean(row.archivedAt),...(detail?{commonFiles:(files||[]).map(f=>({...require('./shipmentDocuments').publicFile(f),endpoint:`/journeys/${row.id}/files/${f.id}`})),bills:visibleBills(row).map(b=>{const p=require('./blRegister').present(b);return {...p,packingStatus:require('./journeyOverview').packingBill(b),files:publicBillFiles(b),journeyId:row.id};})}:{})};
}
async function list(tx,query={}){
 const state=query.archived||'active';fail(['active','archived','all','trash'].includes(state),'Status daftar tidak valid.');const where=state==='trash'?{deletedAt:{not:null}}:{deletedAt:null,...(state==='active'?{archivedAt:null}:state==='archived'?{archivedAt:{not:null}}:{})};
 const and=[];for(const [q,k]of [['vessel','vesselName'],['vesselExact','vesselName'],['voyage','voyageNumber'],['voyageExact','voyageNumber'],['destination','destination'],['period','period']])if(query[q])and.push({[k]:{[q.endsWith('Exact')?'equals':'contains']:text(query[q],q,200),mode:'insensitive'}});
 for(const k of ['vesselId','voyageId'])if(query[k])and.push({[k]:text(query[k],k,100)});
 if(query.search){const search=text(query.search,'Pencarian',200);and.push({OR:['number','vesselName','voyageNumber','period','destination'].map(k=>({[k]:{contains:search,mode:'insensitive'}})).concat([{bills:{some:{AND:[notTrashed],billNumber:{contains:search,mode:'insensitive'}}}}])});}if(and.length)where.AND=and;
 const {pageMeta,pageOptions}=require('./pagination');pageOptions(query);if(query.task)require('./jpt').choice(query.task,require('./journeyOverview').TASKS,'Pekerjaan');
 let facts=await tx.shippingJourney.findMany({where,include:include(),orderBy:[{createdAt:'desc'},{id:'desc'}]});facts=await Promise.all(facts.map(row=>packingSources(tx,row)));if(query.task)facts=facts.filter(r=>require('./journeyOverview').matches(r,query.task));
 const total=facts.length,meta=pageMeta(total,query),rows=facts.slice((meta.page-1)*meta.limit,meta.page*meta.limit),counts=facts.map(r=>serviceCounts(r));
 return {...meta,data:rows.map(r=>present(r,false)),summary:{totalJourneys:total,totalBills:counts.reduce((n,r)=>n+r.billCount,0),totalContainers:counts.reduce((n,r)=>n+r.containerCount,0)}};
}
const serviceCounts=row=>summary(row);
function billDocumentFiles(bill){
 const rows=require('./shipmentDocuments').linkedFiles(bill);
 // linkedFiles hides filename aliases for presentation; operations still store their raw IDs.
 for(const f of [bill.document&&{...bill.document,category:'FINAL'},...(bill.allocations||[]).map(a=>a.packingList?.document&&{...a.packingList.document,category:'PACKING_LIST'})])if(f?.filename&&!rows.some(r=>r.id===f.id))rows.push(f);
 return rows.filter(f=>f.filename);
}
async function documents(tx,id,privateNames=false){const row=await get(tx,id),map=new Map();
 const add=(f,b)=>{let item=map.get(f.filename);if(!item){item={...require('./shipmentDocuments').publicFile(f),filename:f.filename,source:b?'BILL':'JOURNEY',ref:b?b.id+':'+f.id:f.id,evidenceIds:[],evidenceAliases:[],billIds:[],billNumbers:[],endpoint:b?`/bl-register/${b.id}/files/${f.id}`:`/journeys/${id}/files/${f.id}`};map.set(f.filename,item);}if(!item.evidenceIds.includes(f.id))item.evidenceIds.push(f.id);if(!item.evidenceAliases.some(alias=>alias.id===f.id&&alias.category===f.category))item.evidenceAliases.push({id:f.id,category:f.category});if(b&&!item.billIds.includes(b.id)){item.billIds.push(b.id);item.billNumbers.push(b.billNumber||'Draf');}};
 for(const f of row.files)if(f.filename)add(f);
 for(const b of visibleBills(row))for(const f of billDocumentFiles(b))add(f,b);
 return {version:row.version,data:[...map.values()].map(f=>{const {filename,...publicData}=f;return {...publicData,id:f.ref,...(privateNames?{filename}:{})};})};
}
async function linkFile(tx,user,id,fileId,body){const row=await get(tx,id);mutable(row,body.version);const f=row.files.find(f=>f.id===fileId);fail(f&&['PACKING_LIST','RECEIVING_REPORT','SUPPORTING'].includes(f.category),'Pilih sumber PL, berita acara, atau dokumen pendukung.');fail(Array.isArray(body.billIds)&&body.billIds.length>0&&body.billIds.length<=100,'Pilih rincian B/L yang dicakup.');for(const bid of new Set(body.billIds)){const b=row.bills.find(b=>b.id===bid&&!isTrashed(b));fail(b,'B/L bukan bagian dari pengiriman ini.');if(b.files.some(file=>file.filename===f.filename&&file.category===f.category))continue;await require('./seaBills').attach(tx,user,b.jobId,b.id,{version:b.version,category:f.category,externalNumber:f.id,documentDate:f.createdAt,note:'Sumber bersama pengiriman '+row.number},{filename:f.filename,originalname:f.originalName,mimetype:f.mimeType,size:f.size});}await tx.shippingJourney.update({where:{id},data:{version:{increment:1}}});await audit(tx,user,'JOURNEY_FILE_LINKED','ShippingJourney',id,{fileId,billIds:body.billIds});return {linked:true};}
const SUPPORTING_DOCUMENT_CATEGORIES=['SUPPORTING','RECEIVING_REPORT','PAYMENT_PROOF','DELIVERY_ORDER','INVOICE','MANIFEST','WAYBILL','TAX_INVOICE','PPH23_CERTIFICATE','RELEASE'];
const DRIVER_EVIDENCE_CATEGORIES=['DELIVERY_RECEIPT','PAYMENT_PROOF'];
const PACKING_DOCUMENT_CATEGORIES=['PACKING_LIST'];
// Display historical/unknown supporting categories, but whitelist all new uploads.
function isSupportingDocumentCategory(category){return !['DRAFT','FINAL','LEGACY','BILL_OF_LADING','PACKING_LIST','INTERNAL_PACKING_LIST','INTERNAL_PACKING_RECAP','PACKING_HEADER','DELIVERY_RECEIPT','POD','DRIVER_BON'].includes(category);}
async function attachWithPolicy(tx,user,id,body,file,policy){
 const row=await get(tx,id);mutable(row,body.version);const category=text(body.category||'SUPPORTING','Kategori',80);
 fail(policy.includes(category),policy===SUPPORTING_DOCUMENT_CATEGORIES?'Kategori ini dikelola pada tab masing-masing.':policy===PACKING_DOCUMENT_CATEGORIES?'Pilih dokumen sumber Packing List.':'Pilih bukti untuk pekerjaan Bonrate Sopir.');
 await require('./jobFiles').validateAttachment(file);
 const f=await tx.journeyFile.create({data:{journeyId:id,category,filename:file.filename,originalName:text(file.originalname,'Nama file',255),mimeType:file.mimetype,size:file.size,note:text(body.note,'Catatan',2000,true),uploadedById:user.id}});
 await tx.shippingJourney.update({where:{id},data:{version:{increment:1}}});await audit(tx,user,policy===SUPPORTING_DOCUMENT_CATEGORIES?'JOURNEY_SUPPORTING_FILE_UPLOADED':policy===PACKING_DOCUMENT_CATEGORIES?'JOURNEY_PACKING_FILE_UPLOADED':'DRIVER_EVIDENCE_UPLOADED','ShippingJourney',id,{fileId:f.id,category});return {id:f.id};
}
async function attach(tx,user,id,body,file){return attachWithPolicy(tx,user,id,body,file,SUPPORTING_DOCUMENT_CATEGORIES);}
async function attachDriverEvidence(tx,user,id,body,file){return attachWithPolicy(tx,user,id,body,file,DRIVER_EVIDENCE_CATEGORIES);}
async function attachPacking(tx,user,id,body,file){return attachWithPolicy(tx,user,id,body,file,PACKING_DOCUMENT_CATEGORIES);}

function costSummary(data,shared=[]){
 const sum=rows=>rows.reduce((n,c)=>n.plus(c.pricingStatus==='PRICED'&&c.totalAmount!=null?c.totalAmount:0),money(0)).toFixed(2);
 const bonrateCost=sum(data.filter(c=>c.source==='BONRATE')),manualCost=sum(data.filter(c=>c.source!=='BONRATE')),types=new Map();
 for(const c of data){
  const type=c.source==='BONRATE'?c.rateType||'UNKNOWN':c.expenseComponent||c.tariffSnapshot?.expenseComponent||c.tariffSnapshot?.operatingCostType?.name||c.operatingCostType?.name||c.description||'UNKNOWN';
  if(!types.has(type))types.set(type,[]);types.get(type).push(c);
 }
 return {...require('./blOperationalCosts').totals(data),workCost:bonrateCost,bonrateCost,additionalCost:manualCost,manualCost,sharedCostTotal:shared.reduce((n,c)=>n.plus(c.status==='APPROVED'&&c.actualAmount!=null?c.actualAmount:0),money(0)).toFixed(2),byType:[...types].map(([type,rows])=>({type,totalCost:sum(rows),count:rows.length,unpricedCount:rows.filter(c=>c.pricingStatus==='UNPRICED').length}))};
}
async function costs(tx,id){
 const row=await get(tx,id),bills=row.bills.filter(b=>!isTrashed(b)),jobs=[...new Set([...bills.map(b=>b.jobId),row.sharedJobId].filter(Boolean))];
 const found=await tx.jobCharge.findMany({where:{jobId:{in:jobs},kind:{in:['COST','REVENUE']}},include:{vendor:{select:{id:true,name:true}}},orderBy:{createdAt:'desc'}}),rows=[...new Map(found.map(c=>[c.id,c])).values()],service=require('./blOperationalCosts'),works=row.data?.driverOperations?.works||[];
 const byBill=bills.map(b=>{const data=service.billRows(b,rows,works);return {billId:b.id,billNumber:b.billNumber||null,...costSummary(data),data};});
 const data=byBill.flatMap(b=>b.data),legacySharedCosts=rows.filter(c=>service.visibleCharge(c)&&!c.tariffSnapshot?.billId).map(c=>({...require('./blWorkspace').presentCost(c),scope:'Legacy / belum dialokasikan'}));
 for(const entry of byBill){const bill=bills.find(b=>b.id===entry.billId),income=service.billRevenueRows(bill,rows,works),summary=service.revenueTotals(income);Object.assign(entry,{workRevenues:income,revenueTotal:summary.totalRevenue,unpricedRevenueCount:summary.unpricedCount});}
 const workRevenues=byBill.flatMap(b=>b.workRevenues),income=service.revenueTotals(workRevenues);
 return {data,byBill,legacySharedCosts,...costSummary(data,legacySharedCosts),approvedCost:service.totals(data).totalCost,workRevenues,revenueTotal:income.totalRevenue,unpricedRevenueCount:income.unpricedCount};
}

function virtualBill(row){return {id:row.id,version:row.version,billNumber:row.number,portOfDischarge:row.destination,containers:summary(row).containers,files:[...row.files,...row.bills.filter(b=>!isTrashed(b)).flatMap(b=>b.files)],registerData:row.data,archivedAt:row.archivedAt,deleted:Boolean(row.deletedAt)};}
module.exports={costSummary,deadlineDates,deadlines,saveDeadlines,include,get,packingSources,mutable,normalize,keyOf,compatible,originOf,save,forBill,summary,present,list,documents,billDocumentFiles,attach,attachDriverEvidence,attachPacking,isSupportingDocumentCategory,linkFile,setFileLinks:require('./journeyDocuments').setLinks,removeFile:require('./journeyDocuments').remove,costs,virtualBill};
