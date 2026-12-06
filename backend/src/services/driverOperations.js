const {randomUUID}=require('node:crypto');

const {fail,text,integer,choice,money,audit}=require('./jpt');
const journeys=require('./journeys');
const {key}=require('./driverTariffs');
const {isTrashed}=require('./registerLifecycle');
const deliveries=require('./driverDeliveries');
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jayapura',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const stamp=()=>new Date().toISOString();
const number=prefix=>`${prefix}-${today().slice(0,4)}-${randomUUID().slice(0,8).toUpperCase()}`;
function date(value,label,optional=false){if(optional&&!value)return null;fail(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value,`Isi ${label} yang valid.`);return value;}
function state(row){return structuredClone({budgets:[],works:[],recaps:[],quotaRequests:[],...(row.data?.driverOperations||{})});}
const reserved=w=>['SUBMITTED','VERIFIED'].includes(w.status);
const bonrateIssued=w=>Boolean(w?.recordingPolicy==='POST_DELIVERY'&&(w.dispatches||[]).some(d=>d.documentType==='BONRATE'));
function payrollDeleteBlockedReason(ops,work){
 // Retain even voided payroll history: deleting its source would break a financial reference.
 return work.payrollId||(ops.recaps||[]).some(r=>(r.workIds||[]).includes(work.id)||(r.lines||[]).some(l=>l.workId===work.id))?'Pekerjaan terkait rekap upah/pembayaran dan tidak dapat dihapus.':null;
}
function usage(ops,containerKey,except){const works=ops.works.filter(w=>w.id!==except&&deliveries.numbers(w).some(n=>key(n)===containerKey)&&reserved(w));return {rb:works.filter(w=>w.rateType==='RB').length,rk:works.filter(w=>w.rateType==='RK').length};}
function legacy(row){return [...(row.data.driverBons||[]).map(b=>({...b,source:row.number})),...row.bills.filter(b=>!isTrashed(b)).flatMap(b=>(b.registerData?.driverBons||[]).map(w=>({...w,source:b.billNumber||b.id})))];}
const legacySignature=row=>require('./canonicalDigest').digest(legacy(row).filter(w=>w.status!=='CANCELLED').map(w=>({id:w.id,status:w.status,rb:w.rbCount,rk:w.rkCount,containers:w.containerNumbers})).sort((a,b)=>a.id.localeCompare(b.id)));

async function context(tx,id,version){const row=await journeys.get(tx,id);if(arguments.length>=3)integer(version,'Versi');journeys.mutable(row,version);return {row,ops:state(row)};}
// All counters and work/payroll links are updated on the same parent row inside
// jpt.transaction (Serializable). The expected version also prevents stale edits.
async function persist(tx,user,row,ops,action,metadata){if(action.startsWith('DRIVER_WORK_')&&ops.works.some(w=>w.id===metadata?.workId&&w.recordingPolicy==='POST_DELIVERY'))await require('./blOperationalCosts').syncWork(tx,user,row.id,metadata.workId,{journey:row,ops});await tx.shippingJourney.update({where:{id:row.id},data:{data:{...row.data,driverOperations:ops},version:{increment:1}}});await audit(tx,user,action,'ShippingJourney',row.id,metadata);}
function files(row){return [...row.files,...row.bills.filter(b=>!isTrashed(b)).flatMap(journeys.billDocumentFiles)].filter(f=>f.filename);}
function evidenceStatus(row,work){
 if(reserved(work)||work.payrollId)return 'IN_BON';
 const ids=Array.isArray(work.evidenceFileIds)?work.evidenceFileIds:[],available=new Set(files(row).map(f=>f.id));
 const fallback=ids.some(id=>available.has(id))?'UPLOADED':'MISSING';
 if(!['DRAFT','REJECTED'].includes(work.status))return fallback;
 if(!deliveries.hasChildren(work)&&fallback==='MISSING')return fallback;
 try{if(!deliveries.hasChildren(work))receiptProofIds(row,ids,ids,work.billId);ready(work);currentWorkContainer(row,work);return 'READY';}catch(error){if([422,409].includes(error.status))return fallback;throw error;}
}
function proofIds(row,ids=[],allowed=['DELIVERY_RECEIPT','POD','PAYMENT_PROOF','SUPPORTING'],previous=[]){const available=files(row);fail(Array.isArray(ids)&&ids.length<=50&&new Set(ids).size===ids.length&&ids.every(id=>available.some(f=>f.id===id&&(allowed.includes(f.category)||previous.includes(id)))),'Pilih bukti yang sesuai pada pengiriman ini.');return ids;}
const receiptProofIds=(row,ids=[],previous=[],billId=null)=>proofIds(billId?{...row,bills:row.bills.filter(b=>b.id===billId)}:row,ids,['DELIVERY_RECEIPT','POD'],previous);

function aggregateFiles(row,docs){const result=docs.map(f=>({...f,evidenceId:f.source==='BILL'?f.id.slice(f.id.indexOf(':')+1):f.id}));for(const bill of deliveries.activeBills(row))for(const file of journeys.billDocumentFiles(bill)){if(!file.filename||result.some(f=>f.evidenceId===file.id))continue;const base=docs.find(f=>f.evidenceIds?.includes(file.id));result.push({...require('./shipmentDocuments').publicFile(file),...(base||{}),id:bill.id+':'+file.id,evidenceId:file.id,billIds:[bill.id],source:'BILL',endpoint:`/bl-register/${bill.id}/files/${file.id}`});}return result;}
async function list(tx,id){const row=await journeys.get(tx,id),ops=state(row),docs=await journeys.documents(tx,id),charges=ops.recaps.length?await tx.jobCharge.findMany({where:{id:{in:ops.recaps.map(r=>r.chargeId)}},include:{payments:true}}):[];
 const recaps=ops.recaps.map(r=>{const c=charges.find(c=>c.id===r.chargeId),paid=(c?.payments||[]).reduce((n,p)=>n.plus(p.amount),money(0));return {...r,status:r.voidedAt?'VOID':!c?'MISSING':c.status==='APPROVED'?(paid.eq(c.actualAmount)?'PAID':paid.gt(0)?'PART_PAID':'APPROVED'):c.status,paidAmount:paid.toFixed(2),outstanding:money(c?.actualAmount||r.amount).minus(paid).toFixed(2),jobId:c?.jobId,payments:c?.payments||[]};});
 const requests=structuredClone(ops.quotaRequests);
 return {bills:deliveries.activeBills(row).map(b=>({id:b.id,billNumber:b.billNumber||null,containers:deliveries.billContainers(b)})),version:row.version,budgets:ops.budgets.map(b=>({...b,used:usage(ops,b.containerKey),locked:ops.works.some(w=>deliveries.numbers(w).some(n=>key(n)===b.containerKey)&&reserved(w)&&['RB','RK'].includes(w.rateType))||Boolean(b.lockedAt)})),works:ops.works.map(w=>({...w,bonrateIssued:bonrateIssued(w),billIds:deliveries.billIds(w).length?deliveries.billIds(w):journeys.summary(row).containers.find(c=>key(c.number)===w.containerKey)?.billIds||[],evidenceStatus:evidenceStatus(row,w)})),recaps,quotaRequests:requests,containers:journeys.summary(row).containers,files:aggregateFiles(row,docs.data),legacy:legacy(row),legacyReviewed:!legacy(row).some(w=>w.status!=='CANCELLED')||ops.legacyReview?.signature===legacySignature(row)};
}

function normalizeWork(input,row,before){fail(!before||!payrollDeleteBlockedReason(state(row),before),'Pekerjaan sudah dikunci dalam rekap upah.',409);fail(input&&typeof input==='object','Isi pekerjaan angkut.');const children=input.deliveries===undefined?before?.deliveries:input.deliveries;const normalizedChildren=children===undefined?null:deliveries.normalize(children,row,before);const receivedDate=normalizedChildren?deliveries.completionDate(normalizedChildren):date(input.receivedDate,'tanggal diterima',true);fail(!receivedDate||receivedDate<=today(),'Tanggal diterima tidak boleh di masa depan.');
 deliveries.assertMutableSources(row,before||{});deliveries.assertMutableSources(row,{billId:input.billId===undefined?before?.billId:input.billId,deliveries:children});
 const postDelivery=!before||before.recordingPolicy==='POST_DELIVERY';
 if(before?.containerNumbers)deliveries.validateSelection(row,before);
 const selectedNumbers=postDelivery||input.containerNumbers!==undefined||before?.containerNumbers?deliveries.selection(input,before):null;
 const containerKey=key(selectedNumbers?.[0]??input.containerNumber);const container=journeys.summary(row).containers.find(c=>key(c.number)===containerKey);fail(!containerKey||container,'Kontainer tidak tercatat pada B/L pengiriman ini.');
 const selectedBillId=input.billId===undefined?before?.billId:input.billId;const billId=selectedBillId?text(selectedBillId,'B/L',100):null;fail(!billId||container?.billIds.includes(billId),'B/L harus memuat kontainer yang dipilih.');const containers=selectedNumbers?.map(n=>{const {selected}=deliveries.container(row,billId,n);return {number:selected.number,size:String(selected.size||''),seal:selected.seal||null};});if(normalizedChildren&&containerKey){fail(billId,'Pilih B/L utama untuk kontainer pekerjaan.');deliveries.container(row,billId,container.number);}
 if(!before||before.recordingPolicy==='POST_DELIVERY'){
  fail(normalizedChildren?.length&&normalizedChildren.every(deliveries.complete),'Bonrate baru hanya dapat dicatat setelah semua pengantaran selesai dengan rincian lengkap.');
  fail(containerKey&&billId&&normalizedChildren.every(d=>selectedNumbers.some(n=>key(n)===d.containerKey)),'Semua pengantaran bonrate harus menggunakan kontainer terpilih.');
 }
 if(normalizedChildren)input={...input,items:normalizedChildren.flatMap(d=>d.items)};
 fail(Array.isArray(input.items)&&input.items.length<=200*100,'Maksimal 200 rincian barang per pengantaran.');
 if(!normalizedChildren&&billId)receiptProofIds(row,input.evidenceFileIds===undefined?before?.evidenceFileIds||[]:input.evidenceFileIds,before?.billId===billId?before.evidenceFileIds||[]:[],billId);
 const items=input.items.map(i=>({owner:text(i.owner,'Merek / pemilik',250,true),collyCount:i.collyCount===''||i.collyCount==null?null:integer(i.collyCount,'Banyak colly',1,1000000),collyType:text(i.collyType,'Jenis colly',100,true),goodsType:text(i.goodsType,'Jenis barang',500,true)}));
 const economicPurpose=before?before.economicPurpose:'OPERATIONAL_EXPENSE';
 // Financial references are server-owned and must survive administrative edits.
 const financialLinks=Object.fromEntries(['revenue','operationalCost'].filter(name=>before?.[name]!==undefined).map(name=>[name,structuredClone(before[name])]));
 return {...require('./bonratePricing').fields(input,before),...financialLinks,...(economicPurpose?{economicPurpose}:{}),id:before?.id||randomUUID(),number:before?.number||number('BON-SCMU'),status:before?.status||'DRAFT',recordingPolicy:before?before.recordingPolicy||null:'POST_DELIVERY',identityPolicy:before?.identityPolicy||null,...(containers?{containerNumbers:containers.map(c=>c.number),containers}:{}),containerKey,containerNumber:container?.number||null,size:container?.size||null,billId,routeId:(input.routeId===undefined?before?.routeId:input.routeId)||null,routeSnapshot:structuredClone((input.routeSnapshot===undefined?before?.routeSnapshot:input.routeSnapshot)||null),driverName:text(input.driverName,'Nama sopir',200,true),vehicleNumber:text(input.vehicleNumber,'Nomor plat',80,true)?.toUpperCase()||null,origin:text(input.origin===undefined?before?.origin:input.origin,'Lokasi pengambilan',300,true),destination:text(input.destination===undefined?before?.destination:input.destination,'Tujuan pengantaran',300,true),rateType:choice((input.rateType===undefined?before?.rateType:input.rateType)||'RB',['RB','RK','TONASE','RBS'],'Jenis angkutan'),taskDate:date(input.taskDate===undefined?before?.taskDate:input.taskDate,'tanggal tugas',true),instructions:text(input.instructions===undefined?before?.instructions:input.instructions,'Instruksi',2000,true),dispatches:structuredClone(before?.dispatches||[]),compliance:structuredClone(input.compliance||before?.compliance||{}),...Object.fromEntries(['driverId','vehicleId','driverEmploymentType','vehicleOwnershipType','driverCompanyId','vehicleCompanyId','driverCompanyName','vehicleCompanyName'].map(k=>[k,input[k]??null])),receivedDate,receiptReference:text(input.receiptReference===undefined?before?.receiptReference:input.receiptReference,'Nomor bukti serah terima',150,true),items,evidenceFileIds:normalizedChildren?[]:receiptProofIds(row,input.evidenceFileIds===undefined?before?.evidenceFileIds||[]:input.evidenceFileIds,before?.evidenceFileIds||[]),notes:text(input.notes,'Catatan',2000,true),vesselName:row.vesselName||null,voyageNumber:row.voyageNumber||null,createdAt:before?.createdAt||stamp(),createdById:before?.createdById||null,updatedAt:stamp(),...(normalizedChildren?{deliveries:normalizedChildren,receivedDate,items:normalizedChildren.flatMap(d=>d.items),evidenceFileIds:[...new Set(normalizedChildren.flatMap(d=>d.evidenceFileIds))]}:{})};
}
async function saveWork(tx,user,id,workId,body){const {row,ops}=await context(tx,id,body.version),before=workId?ops.works.find(w=>w.id===workId):null;fail(!workId||before,'Bonrate tidak ditemukan.',404);fail(!before||['DRAFT','REJECTED','SUBMITTED','VERIFIED'].includes(before.status),'Pekerjaan dibatalkan atau berstatus tidak dikenal tidak dapat diubah.',409);fail(!before?.payrollId,'Pekerjaan sudah dikunci dalam rekap upah.',409);fail(before||ops.works.length<1000,'Maksimal 1000 pekerjaan per pengiriman.');fail(!before?.dispatches?.length||body.work?.billId===undefined||body.work.billId===before.billId,'B/L pekerjaan dengan surat tugas tersimpan tidak dapat dialihkan.',409);const assigned=await deliveries.resolveCatalogs(tx,await require('./driverIdentity').resolve(tx,body.work,before,{allowUnclassified:!before||before.recordingPolicy==='POST_DELIVERY'}),before);const saved={...normalizeWork(assigned,row,before),identityPolicy:before?.identityPolicy==='MASTER_IDS'?null:before?.identityPolicy||null,status:before?.status||'DRAFT',createdById:before?.createdById||user.id};if(saved.recordingPolicy==='POST_DELIVERY')ready(saved);
 if(saved.recordingPolicy==='POST_DELIVERY'||before?.expenseSnapshot||before?.wageSnapshot||before?.revenueSnapshot||body.work?.tariffRegion!=null){const snapshot=await require('./bonratePricing').snapshot(tx,saved,before);saved[saved.economicPurpose==='OPERATIONAL_EXPENSE'?'expenseSnapshot':saved.economicPurpose==='COMPANY_REVENUE'?'revenueSnapshot':'wageSnapshot']=snapshot;}
 ops.works=ops.works.filter(w=>w.id!==workId).concat(saved);await persist(tx,user,row,ops,'DRIVER_WORK_SAVED',{workId:saved.id,number:saved.number});return saved;}
function ready(work){require('./driverIdentity').assertTrucking(work);if(work.receivedDate)deliveries.actualDate(work.receivedDate);if(deliveries.hasChildren(work)){fail(work.billId&&work.containerKey&&work.size&&work.driverName&&work.vehicleNumber,'Lengkapi B/L utama, kontainer, sopir dan kendaraan.');deliveries.ready(work);return;}fail(work.containerKey&&work.size&&work.driverName&&work.vehicleNumber&&work.destination&&work.receivedDate,'Lengkapi kontainer, sopir, plat, tujuan dan tanggal diterima.');fail(Array.isArray(work.items)&&work.items.length&&work.items.every(i=>i?.owner&&i.collyCount&&i.collyType&&i.goodsType),'Lengkapi merek/pemilik, banyak colly, jenis colly, dan jenis barang.');fail(Array.isArray(work.evidenceFileIds)&&work.evidenceFileIds.length,'Unggah atau pilih bukti serah terima terlebih dahulu.');}
function currentWorkContainer(row,work){deliveries.validateSelection(row,work);const current=journeys.summary(row).containers.find(c=>key(c.number)===work.containerKey);fail(current&&String(current.size)===String(work.size),'Identitas atau ukuran kontainer pada B/L berubah. Periksa pekerjaan.',409);fail(!work.billId||current.billIds.includes(work.billId),'B/L yang dipilih tidak lagi memuat kontainer pekerjaan ini.',409);if(deliveries.hasChildren(work))deliveries.validate(row,work);return current;}
async function assertCancellationFinance(tx,row,ops,work){
 const payrollReason=payrollDeleteBlockedReason(ops,work);fail(!payrollReason,payrollReason,409);
 const ids=[...new Set([work.revenue?.chargeId,work.operationalCost?.chargeId].filter(Boolean))];
 const charges=await tx.jobCharge.findMany({where:{OR:[{tariffKey:'OPS_WORK:'+work.id},...ids.map(id=>({id})),{tariffSnapshot:{path:['workId'],equals:work.id}},{tariffSnapshot:{path:['driverPayrollSnapshot','workIds'],array_contains:[work.id]}}]},include:{payments:true,invoiceItem:true}});
 fail(ids.every(id=>typeof id==='string'&&charges.some(c=>c.id===id)),'Referensi transaksi bonrate tidak tersedia; periksa keterkaitan sebelum membatalkan.',409);
 for(const c of charges){
  const s=c.tariffSnapshot,bill=row.bills.find(b=>b.id===s?.billId),revenue=work.economicPurpose==='COMPANY_REVENUE';
  fail(bill&&deliveries.billIds(work).includes(bill.id)&&c.jobId===bill.jobId&&c.kind===(revenue?'REVENUE':'COST')&&s?.type===(revenue?'BONRATE_REVENUE':'OPERATIONAL_COST')&&(!revenue||s.economicPurpose==='COMPANY_REVENUE')&&(work.economicPurpose!=='OPERATIONAL_EXPENSE'||s.economicPurpose==='OPERATIONAL_EXPENSE')&&s.source==='BONRATE'&&s.journeyId===row.id&&s.workId===work.id&&!s.driverPayrollSnapshot&&!s.driverBonId&&(c.tariffKey==null||c.tariffKey==='OPS_WORK:'+work.id),'Referensi transaksi bonrate tidak sesuai atau terkait rekap upah.',409);
  fail(!(c.payments||[]).length&&!c.invoiceItem,'Transaksi bonrate terkait pembayaran/invoice dan tidak dapat dibatalkan.',409);
  deliveries.assertMutableSources(row,{billId:bill.id});await require('./jpt').mutableJob(tx,c.jobId);
 }
}
async function transition(tx,user,id,workId,body){
 fail(body.status==='CANCELLED','Alur pengajuan/verifikasi pekerjaan telah dinonaktifkan.',410);
 const {row,ops}=await context(tx,id,body.version),work=ops.works.find(w=>w.id===workId);
 fail(work,'Bonrate tidak ditemukan.',404);
 await assertCancellationFinance(tx,row,ops,work);
 fail(work.status!=='CANCELLED','Bonrate sudah dibatalkan.',409);
 fail(!work.payrollId,'Pekerjaan sudah masuk rekap upah dan dikunci.',409);
 deliveries.assertMutableSources(row,work);
 const reason=text(body.reason,'Alasan',2000);
 Object.assign(work,{status:'CANCELLED',updatedAt:stamp(),statusById:user.id,reason});
 await persist(tx,user,row,ops,'DRIVER_WORK_CANCELLED',{workId,number:work.number,reason});return work;
}
function references(ops,fileId){return (ops.archivedDispatches||[]).some(d=>deliveries.evidenceIds(d).includes(fileId))||ops.works.some(w=>deliveries.evidenceIds(w).includes(fileId)||(w.dispatches||[]).some(d=>deliveries.evidenceIds(d).includes(fileId)))||ops.quotaRequests.some(r=>r.evidenceFileIds.includes(fileId))||(ops.paymentRequests||[]).some(r=>r.evidenceFileIds.includes(fileId));}
async function assertBillChange(tx,bill,containers){if(!bill.journeyId||!tx.shippingJourney)return;const parent=await tx.shippingJourney.findUnique({where:{id:bill.journeyId}});if(!parent)return;const ops=state(parent),before=require('./blRegister').normalize({},bill).containers;for(const old of before){const k=key(old.number);if(!ops.works.some(w=>(reserved(w)||bonrateIssued(w)||(w.recordingPolicy==='POST_DELIVERY'&&w.status!=='CANCELLED'&&w.status!=='REJECTED'&&deliveries.hasChildren(w)))&&(deliveries.numbers(w).some(n=>key(n)===k)||(w.deliveries||[]).some(d=>d.billId===bill.id&&key(d.containerNumber)===k))))continue;const next=containers.find(c=>key(c.number)===k);fail(next&&(!old.size||String(next.size||old.size)===String(old.size))&&key(next.seal)===key(old.seal),'Kontainer sudah dipakai pada pekerjaan sopir. Identitas, ukuran, atau segel tidak dapat diubah sebelum keterkaitannya ditinjau.',409);}await tx.shippingJourney.update({where:{id:parent.id},data:{version:{increment:1}}});}
module.exports={payrollDeleteBlockedReason,bonrateIssued,list,saveWork,transition,state,usage,normalizeWork,ready,references,assertBillChange};
