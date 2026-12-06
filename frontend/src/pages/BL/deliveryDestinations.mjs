const text=value=>typeof value==='string'?value.trim():'';
const jayapuraDay=now=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jayapura',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const currentRows=(tariffs,now)=>{
 const day=jayapuraDay(now);
 return tariffs.filter(row=>!['DRIVER_BON','OPERATING_COST'].includes(row.category)&&row.enabled===true&&!row.confirmationRequired&&(!row.effectiveFrom||row.effectiveFrom.slice(0,10)<=day)&&(!row.effectiveTo||row.effectiveTo.slice(0,10)>=day));
};
export function needsDeliveryRouteFallback(tariffs=[],now=new Date()){
 return currentRows(tariffs,now).some(row=>row.routeId&&!text(row.routeDestination)&&!text(row.route?.name));
}
// Tariff geography is stricter than legacy handover suggestions: descriptions
// describe services, not places. Never migrate old labels while reading them.
const operationalLabel=value=>/\b(?:BURUH|RET|TRUCKING|BONGKAR|MUAT|CLEANING|LOADING|UNLOADING|STEVEDORING)\b/i.test(value);
// Expense options are optional constraints, not a dependency on selling routes.
export function expenseTariffRegions(tariffs=[],now=new Date()){
 const day=jayapuraDay(now),labels=tariffs.filter(row=>row.category==='OPERATING_COST'&&row.enabled===true&&!row.confirmationRequired&&(!row.effectiveFrom||row.effectiveFrom.slice(0,10)<=day)&&(!row.effectiveTo||row.effectiveTo.slice(0,10)>=day)).map(row=>text(row.routeDestination)).filter(label=>label&&!operationalLabel(label)).sort();
 const unique=new Map();for(const label of labels)if(!unique.has(label.toLowerCase()))unique.set(label.toLowerCase(),label);return [...unique.values()];
}
export function tariffRegions(tariffs=[],routes=[],now=new Date()){
 const routeNames=new Map(routes.map(route=>[route.id,route.name]));
 const labels=currentRows(tariffs,now).map(row=>text(row.routeDestination)||text(row.route?.name)||text(routeNames.get(row.routeId))).filter(label=>label&&!operationalLabel(label)).sort();
 const unique=new Map();
 for(const label of labels)if(!unique.has(label.toLowerCase()))unique.set(label.toLowerCase(),label);
 return [...unique.values()];
}
// Legacy handover suggestions retain their existing fallback for compatibility.
export function deliveryDestinations(tariffs=[],routes=[],now=new Date()){
 const routeNames=new Map(routes.map(route=>[route.id,route.name]));
 const labels=currentRows(tariffs,now).map(row=>text(row.routeDestination)||text(row.route?.name)||text(routeNames.get(row.routeId))||text(row.description)).filter(Boolean).sort();
 const unique=new Map();
 for(const label of labels)if(!unique.has(label.toLowerCase()))unique.set(label.toLowerCase(),label);
 return [...unique.values()];
}
