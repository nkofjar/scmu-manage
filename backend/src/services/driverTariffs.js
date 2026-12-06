const key=v=>String(v||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
const onDate=(row,date)=>row.enabled&&!row.confirmationRequired&&(!row.effectiveFrom||new Date(row.effectiveFrom).toISOString().slice(0,10)<=date)&&(!row.effectiveTo||new Date(row.effectiveTo).toISOString().slice(0,10)>=date);
function score(row,input){
 if(row.size&&row.size!==input.size)return -1;
 for(const [column,value]of [['routeOrigin',input.origin],['routeDestination',input.destination],['vehicleNumber',input.vehicleNumber]])if(row[column]&&key(row[column])!==key(value))return -1;
 return (row.size?1:0)+(row.routeOrigin?2:0)+(row.routeDestination?2:0)+(row.vehicleNumber?4:0);
}
module.exports={key,onDate,score};
