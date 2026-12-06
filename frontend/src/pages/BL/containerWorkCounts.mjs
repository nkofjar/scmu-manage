const containerKey=value=>String(value||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
// Only persisted work/child identities count. Files, dispatch snapshots and reprints do not.
export function containerWorkCounts(bill,works){
 const legacy=works===undefined&&!bill.journeyId;
 const records=works??(legacy?bill.registerData?.driverBons||[]:[]);
 const totals=new Map();
 const bucket=value=>{const key=containerKey(value);if(!totals.has(key))totals.set(key,{works:new Set(),handovers:new Set()});return totals.get(key);};
 for(const work of records){
  if(!work.id||work.status==='CANCELLED')continue;
  if(Array.isArray(work.containerNumbers)&&work.billId===bill.id){
   for(const number of work.containerNumbers)if(containerKey(number))bucket(number).works.add(work.id);
  }
  if(!work.deliveries?.length){
   if(work.billId&&work.billId!==bill.id)continue;
   const numbers=Array.isArray(work.containerNumbers)?work.containerNumbers:[work.containerNumber||work.containerKey];
   for(const number of numbers)if(containerKey(number))bucket(number).works.add(work.id);
  }
  for(const child of work.deliveries||[]){
   if(!child.id||child.billId!==bill.id||child.status==='CANCELLED'||!containerKey(child.containerNumber||child.containerKey))continue;
   const total=bucket(child.containerNumber||child.containerKey);
   total.works.add(work.id);total.handovers.add(JSON.stringify([work.id,child.id]));
  }
 }
 return (bill.containers||[]).map(row=>{const total=totals.get(containerKey(row.number));return {...row,bonrateCount:total?.works.size||0,handoverCount:total?.handovers.size||0};});
}
