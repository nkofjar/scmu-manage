
const {fail}=require('./jpt');
const register=require('./blRegister');

function rows(bill){return Array.isArray(bill.registerData?.driverBons)?bill.registerData.driverBons:[];}

async function list(tx,id){const bill=await register.get(tx,id);return {version:bill.version,data:rows(bill)};}
async function save(){
 fail(false,'Catatan bon lama hanya dapat dibaca. Gunakan Bonrate setelah pengantaran.',410);
}

// Read-only bill projection; wages, payroll and parent payment totals stay at journey scope.
async function operations(tx,id){
 const bill=await register.get(tx,id),result={journeyId:bill.journeyId||null,works:[],mappingRequired:false,readOnly:true};
 if(!bill.journeyId)return result;
 const parent=await require('./journeys').get(tx,bill.journeyId);
 const active=parent.bills.filter(b=>!require('./registerLifecycle').isTrashed(b));
 const key=require('./driverTariffs').key,ownNumbers=new Set(register.normalize({},bill).containers.map(c=>key(c.number)));
 const allowedEvidence=new Set((bill.files||[]).filter(f=>f.filename).map(f=>f.id));
 for(const work of parent.data?.driverOperations?.works||[]){
  if(require('./driverDeliveries').hasChildren(work)){if(require('./driverDeliveries').billIds(work).includes(id))result.works.push(require('./billDriverOperations').projectWork(bill,parent,work));continue;}
  const containerKey=key(work.containerNumber||work.containerKey);
  const owners=active.filter(b=>register.normalize({},b).containers.some(c=>key(c.number)===containerKey));
  const owns=work.billId?work.billId===id:owners.length===1&&owners[0].id===id;
  if(!work.billId&&ownNumbers.has(containerKey)&&owners.length>1)result.mappingRequired=true;
  if(!owns)continue;
  const fields=['economicPurpose','expenseSnapshot','revenueSnapshot','wageSnapshot','id','number','status','containerNumber','containerKey','size','driverName','vehicleNumber','origin','destination','rateType','receivedDate','receiptReference','items','notes','createdAt','updatedAt','verifiedAt'];
  result.works.push({...Object.fromEntries(fields.filter(k=>work[k]!==undefined).map(k=>[k,work[k]])),billId:id,evidenceFileIds:(work.evidenceFileIds||[]).filter(fileId=>allowedEvidence.has(fileId))});
 }
 return result;
}
module.exports={rows,list,save,operations};
