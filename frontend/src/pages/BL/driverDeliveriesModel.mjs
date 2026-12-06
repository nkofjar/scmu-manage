export const blankGoods=()=>({owner:'',goodsTypeId:null,label:'',packaging:'',quantity:'',packageWeightKg:''});
export const blankDelivery=(billId='',containerNumber='')=>({billId,containerNumber,recipient:'',destination:'',routeId:null,items:[blankGoods()],receivedDate:'',evidenceFileIds:[]});
export function editDeliveries(work){
 if(Array.isArray(work.deliveries)&&work.deliveries.length)return structuredClone(work.deliveries).map(d=>({...d,items:(d.items?.length?d.items:[blankGoods()]).map(i=>({...i,label:i.label??i.goodsType??'',packaging:i.packaging??i.collyType??'',quantity:i.quantity??i.collyCount??'',packageWeightKg:i.packageWeightKg??''}))}));
 return [{...blankDelivery(work.billId||'',work.containerNumber||''),recipient:work.items?.[0]?.owner||'',destination:work.destination||'',receivedDate:work.receivedDate||'',evidenceFileIds:[...(work.evidenceFileIds||[])],items:work.items?.length?work.items.map(item=>({...item,goodsTypeId:item.goodsTypeId||null,label:item.label??item.goodsType??'',packaging:item.packaging??item.collyType??'',quantity:item.quantity??item.collyCount??'',packageWeightKg:item.packageWeightKg??''})):[blankGoods()]}];
}
const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
export function deliveryProgress(work){
 const deliveries=Array.isArray(work.deliveries)&&work.deliveries.length?work.deliveries:editDeliveries(work);
 const numbers=workContainerNumbers(work),today=deliveryToday();
 const complete=deliveries.filter(d=>deliveryIssues(d,{billId:work.billId,numbers:numbers.length?numbers:[d.containerNumber],today}).length===0);
 return {complete:complete.length,total:deliveries.length,receivedDate:complete.length===deliveries.length?complete.map(d=>d.receivedDate).sort().at(-1)||'':''};
}
export const workEvidenceIds=work=>[...new Set([...(work.evidenceFileIds||[]),...(work.deliveries||[]).flatMap(d=>d.evidenceFileIds||[])])];
export function scopedDeliveryFiles(files,billId,{selectedBillId,linked=[],allowJourney=false}={}){
 return files.flatMap(file=>{
  const ids=file.evidenceIds||[file.evidenceId||file.id],existing=ids.find(id=>linked.includes(id));
  const alias=file.evidenceAliases?.find(a=>['POD','DELIVERY_RECEIPT'].includes(a.category));
  const eligible=alias||['POD','DELIVERY_RECEIPT'].includes(file.category)||!file.category;
  return eligible||existing?[{...file,evidenceId:existing||alias?.id||file.evidenceId||file.id}]:[];
 }).filter(file=>{
  const ids=file.billIds||(file.billId?[file.billId]:selectedBillId&&file.source!=='JOURNEY'?[selectedBillId]:[]);
  return Boolean(billId)&&(ids.includes(billId)||allowJourney&&file.source==='JOURNEY');
 });
}
export const evidenceKey=file=>file.evidenceId||file.evidenceIds?.[0]||file.id;
export function appendDeliveryEvidence(form,index,id){return {...form,deliveries:(form.deliveries||editDeliveries(form)).map((d,i)=>i===index?{...d,evidenceFileIds:[...new Set([...(d.evidenceFileIds||[]),id])]}:d)};}
export const workContainerNumbers=work=>[...new Set((Array.isArray(work.containerNumbers)?work.containerNumbers:work.containers?.map(c=>typeof c==='string'?c:c.number)||[work.containerNumber]).filter(Boolean))];
export const blankDriverWork=(billId='',containerNumber='')=>({economicPurpose:'OPERATIONAL_EXPENSE',truckingType:'',recordingPolicy:'POST_DELIVERY',billId,containerNumber,containerNumbers:containerNumber?[containerNumber]:[],tripCount:1,driverName:'',vehicleNumber:'',driverId:null,vehicleId:null,taskDate:'',routeId:null,rateType:'RB',receivedDate:'',items:[],evidenceFileIds:[],deliveries:[blankDelivery(billId,containerNumber)],notes:''});

const automaticUnit=rateType=>rateType==='TONASE'?'TON':'RIT';
// Retain original historical units/quantities until the user changes the cargo type.
export const editDriverWork=work=>({...structuredClone(work),...(work.deliveries?.length?{deliveries:editDeliveries(work)}:{}),_originalRateType:work.id?work.rateType:undefined});
export const bonratePricingUnit=form=>!form.id?automaticUnit(form.rateType):form.wageUnit||automaticUnit(form.rateType);
const weightError=()=>new Error('Berat total harus berupa angka desimal positif.');
const decimal=value=>{const raw=String(value??'').replace(',','.');if(!/^\d+(\.\d+)?$/.test(raw)||!/[1-9]/.test(raw))throw weightError();return raw;};
const shiftDecimal=(value,places)=>{const [whole,fraction='']=decimal(value).split('.'),digits=whole+fraction,point=whole.length+places,padded=point<=0?'0.'+'0'.repeat(-point)+digits:point>=digits.length?digits+'0'.repeat(point-digits.length):digits.slice(0,point)+'.'+digits.slice(point);const [a,b='']=padded.split('.');return (a.replace(/^0+(?=\d)/,'')||'0')+(b.replace(/0+$/,'')?'.'+b.replace(/0+$/,''):'');};
export const tonToKg=value=>shiftDecimal(value,3);
export const kgToTon=value=>value==null||value===''?'':shiftDecimal(value,-3);
export function changeDriverWork(form,key,value){
 const next={...form,[key]:value};
 // A sole explicit parent choice is unambiguous; multiple choices need per-row provenance.
 if(key==='containerNumbers'&&value.length===1)next.deliveries=(form.deliveries||[]).map(d=>({...d,containerNumber:value[0]}));
 if(key==='rateType'&&value!==form.rateType){
  Object.assign(next,{wageUnit:automaticUnit(value),tripCount:1});
  if(automaticUnit(value)!=='TON')delete next._actualWeightTon;
 }
 if(key==='truckingType'&&value!==form.truckingType){
  // A new explicit scope requires an explicit identity choice, not a stale master snapshot.
  Object.assign(next,{driverId:null,driverName:'',driverEmploymentType:null,driverCompanyId:null,driverCompanyName:null,vehicleId:null,vehicleNumber:'',vehicleOwnershipType:null,vehicleCompanyId:null,vehicleCompanyName:null,compliance:{driver:null,vehicle:null}});
 }
 if(key==='actualWeightTon'){
  delete next.actualWeightTon;next._actualWeightTon=value;
  try{next.actualWeightKg=tonToKg(value);}catch{next.actualWeightKg='';}
 }
 return next;
}
export const isPostDelivery=work=>!work.id||work.recordingPolicy==='POST_DELIVERY';
const deliveryToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jayapura',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function deliveryIssues(d,{billId,numbers,today}){
 const issues=[],filled=value=>typeof value==='string'&&Boolean(value.trim()),add=field=>issues.push({field});
 if(!d.billId||billId&&d.billId!==billId)add('B/L serah terima');
 if(!d.containerNumber||!numbers.includes(d.containerNumber))add('Kontainer serah terima');
 if(!filled(d.recipient))add('Penerima');
 if(!validDate(d.receivedDate)||d.receivedDate>today)add('Tanggal diterima');
 if(!d.items?.length)add('Rincian barang');
 (d.items||[]).forEach((row,item)=>{
  for(const [field,valid] of [['Merek / pemilik',filled(row.owner)],['Jenis barang',filled(row.label??row.goodsType)],['Jenis colli',filled(row.packaging??row.collyType)],['Banyak colli',Number.isInteger(Number(row.quantity??row.collyCount))&&Number(row.quantity??row.collyCount)>0&&Number(row.quantity??row.collyCount)<=1000000]])if(!valid)issues.push({item,field});
 });
 return issues;
}
export function driverDeliveryIssues(form){
 const issues=[],numbers=workContainerNumbers(form),today=deliveryToday();
 if(!numbers.length)issues.push({field:'Kontainer'});
 if(!form.deliveries?.length)return [...issues,{field:'Daftar Serah Terima Barang'}];
 form.deliveries.forEach((d,delivery)=>issues.push(...deliveryIssues(d,{billId:form.billId,numbers,today}).map(issue=>({delivery,...issue}))));
 return issues;
}
export function completedDriverWork(form){
 const validTrips=(form.wageUnit||(form.rateType==='TONASE'?'TON':'RIT'))!=='RIT'||form.tripCount==null||Number.isInteger(Number(form.tripCount))&&Number(form.tripCount)>0;
 return validTrips&&driverDeliveryIssues(form).length===0;
}
export function driverWorkPayload(form){
 const {expenseSnapshot,wageSnapshot,revenueSnapshot,_originalRateType,_actualWeightTon,...input}=form;
 const post=isPostDelivery(form);
 if(bonratePricingUnit(form)==='RIT'&&form.tripCount!=null&&(!Number.isInteger(Number(form.tripCount))||Number(form.tripCount)<=0))throw new Error('Jumlah rit harus bilangan bulat positif.');
 const numbers=workContainerNumbers(form);
 if(post&&!completedDriverWork(form)){
  const issue=driverDeliveryIssues(form)[0];
  throw new Error((issue.delivery===undefined?'':'Serah terima '+(issue.delivery+1)+' · ')+(issue.item===undefined?'':'Barang '+(issue.item+1)+' · ')+issue.field+' wajib diisi.');
 }
 if(!form.id&&!['INTERNAL','EXTERNAL'].includes(form.truckingType)||form.truckingType&&!['INTERNAL','EXTERNAL'].includes(form.truckingType))throw new Error('Pilih jenis trucking.');
 if(form.truckingType==='INTERNAL'&&(!form.driverId||form.driverEmploymentType&&form.driverEmploymentType!=='INTERNAL'))throw new Error('Pilih sopir master internal aktif.');
 if(form.truckingType==='INTERNAL'&&(!form.vehicleId||form.vehicleOwnershipType&&form.vehicleOwnershipType!=='OWN'))throw new Error('Pilih kendaraan master milik sendiri yang aktif.');
 if(form.truckingType==='EXTERNAL'&&form.driverEmploymentType==='INTERNAL')throw new Error('Trucking luar tidak dapat menggunakan sopir internal.');
 if(!form.id)Object.assign(input,{wageUnit:automaticUnit(form.rateType),tripCount:1});
 if(_actualWeightTon!==undefined)input.actualWeightKg=tonToKg(_actualWeightTon);
 else if(bonratePricingUnit(form)==='TON'&&input.actualWeightKg!=null&&input.actualWeightKg!=='')decimal(input.actualWeightKg);
 return {...input,...(numbers.length?{containerNumbers:numbers,containerNumber:numbers[0]}:{}),...(form.tariffArea==='CITY'?{tariffRegion:'Dalam kota'}:{}),...(post?{recordingPolicy:'POST_DELIVERY',receivedDate:deliveryProgress(form).receivedDate}:{}),items:[],evidenceFileIds:[],deliveries:(form.deliveries||[]).map(d=>({...d,items:(d.items||[]).map(i=>({owner:i.owner||(post?'':d.recipient)||'',goodsType:i.label??i.goodsType??'',...(i.goodsTypeId?{goodsTypeId:i.goodsTypeId}:{}),collyType:i.packaging??i.collyType??'',collyCount:i.quantity??i.collyCount??'',packageWeightKg:i.packageWeightKg===''||i.packageWeightKg==null?null:i.packageWeightKg}))}))};}
