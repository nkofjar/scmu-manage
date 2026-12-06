// Explicit persisted-history fixture; never invokes a retired issuance service.
const {createHash}=require('node:crypto');
function archive(work,parent,{bytes=Buffer.from('%PDF-1.4\nSynthetic persisted historical document\n%%EOF'),...metadata}={}){
 const snapshot={...structuredClone(work),id:'historical-'+(work.dispatches||[]).length,number:'SJ-HISTORICAL',documentType:'BONRATE',journeyId:parent.id,workId:work.id,billId:work.billId,billIds:[...new Set([work.billId,...(work.deliveries||[]).map(d=>d.billId)].filter(Boolean))],...metadata,pdfBase64:bytes.toString('base64'),pdfSha256:createHash('sha256').update(bytes).digest('hex'),pdfSize:bytes.length};
 delete snapshot.dispatches;work.dispatches=[...(work.dispatches||[]),snapshot];return structuredClone(snapshot);
}
async function archiveCurrent(dispatch,tx,user,parent,billId,workId,{paperColor='PINK'}={}){
 const printed=await dispatch.printJourney(tx,user,parent.id,workId,{version:parent.version,paperColor});
 const work=parent.data.driverOperations.works.find(w=>w.id===workId);
 return archive(work,parent,{...printed.snapshot,bytes:printed.bytes});
}
module.exports={archive,archiveCurrent};
