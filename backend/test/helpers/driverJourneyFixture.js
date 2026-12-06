// Storage-only journey fixture retained from the retired monthly report tests.
// Importing this helper never loads a production service or registers tests.
function fixture(){
 const w={id:'w1',billId:'a',number:'BON1',containerNumber:'C1',containerKey:'C1',driverId:'d1',driverName:'Same Name',driverEmploymentType:'INTERNAL',vehicleNumber:'PA1',size:'20',rateType:'RB',receivedDate:'2026-10-02',status:'VERIFIED'};
 const a={id:'a',registerData:{},containers:[{number:'C1',size:'20'}]};
 const j={id:'j1',number:'J1',bills:[a],data:{driverOperations:{works:[w,{...w,id:'w2',rateType:'RK',payrollId:'p1'},{...w,id:'draft',status:'DRAFT'},{...w,id:'cancel',status:'CANCELLED'},{...w,id:'last-month',receivedDate:'2026-09-30'}]}}};
 const j2={id:'j2',number:'J2',archivedAt:new Date(),bills:[{...a,id:'b'}],data:{driverOperations:{works:[{...w,id:'w3',billId:'b',size:'40'},{...w,id:'different-driver',billId:'b',driverId:'d2',driverEmploymentType:'VENDOR',size:'40'},{...w,id:'old1',billId:'b',driverId:null},{...w,id:'old2',billId:'b',driverId:null},{...w,id:'odd-size',billId:'b',size:'21'}]}}};
 const trashed={...structuredClone(j),id:'trash',deletedAt:new Date()},trashedBill={...structuredClone(j),id:'bill-trash'};trashedBill.bills[0].registerData.trash={deletedAt:'2026-10-01'};
 const rows=[j,j2,trashed,trashedBill],tx={shippingJourney:{findMany:async()=>rows}};return {tx,rows};
}
module.exports={fixture};
