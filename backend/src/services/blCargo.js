const {fail,text}=require('./jpt');
const typeKey=value=>String(value||'').trim().toUpperCase().replace(/\s+/g,' ');
// Candidate identities are suggestions only, never allocations or per-container cargo.
function normalize(groups,containers){
 fail(Array.isArray(groups)&&groups.length<=100,'Enter up to 100 valid cargo groups');
 const ids=new Set();
 const clean=groups.map(group=>{
  fail(group&&typeof group==='object'&&!Array.isArray(group),'Cargo group must be an object');
  const id=text(group.id,'Cargo group ID',100);fail(/^[A-Za-z0-9_.-]+$/.test(id)&&!ids.has(id),'Cargo group IDs must be valid and distinct');ids.add(id);
  const containerType=group.containerType==null?null:text(group.containerType,'Cargo container type',50);
  fail(containerType===null||/^[A-Za-z0-9][A-Za-z0-9 '()./-]*$/.test(containerType),'Cargo container type is invalid');
  fail(Number.isInteger(group.containerCount)&&group.containerCount>0&&group.containerCount<=100,'Cargo container count must be an integer from 1 to 100');
  const description=text(group.description,'Cargo description',2000,true);
  const sourceWeight=group.sourceWeight==null?null:String(group.sourceWeight);
  fail(sourceWeight===null||(typeof group.sourceWeight==='string'||typeof group.sourceWeight==='number')&&/^\d{1,13}(?:\.\d{1,10})?$/.test(sourceWeight)&&Number(sourceWeight)<=1e12,'Cargo source weight must be a bounded nonnegative decimal');
  fail(group.sourceWeightUnit===null||group.sourceWeightUnit==='KG','Cargo source weight unit must be KG or null');
  fail(['SUGGESTED','UNRESOLVED'].includes(group.mappingStatus),'Cargo mapping must remain suggested or unresolved');
  fail(Array.isArray(group.containerNumbers)&&group.containerNumbers.length<=100,'Cargo candidate container numbers must be an array');
  const containerNumbers=group.containerNumbers.map(number=>text(number,'Cargo candidate container number',50).toUpperCase());
  fail(new Set(containerNumbers).size===containerNumbers.length,'Cargo candidate container numbers must be distinct');
  return {id,containerType,containerCount:group.containerCount,description,sourceWeight,sourceWeightUnit:group.sourceWeightUnit,containerNumbers,mappingStatus:group.mappingStatus};
 });
 return clean.map(group=>{
  const type=typeKey(group.containerType),sameType=clean.filter(g=>typeKey(g.containerType)===type),candidates=containers.filter(c=>typeKey(c.containerType||c.sourceType)===type);
  const ready=/^(?:20|40)\s*(?:FG|FB|GP|DC|HC|ST)$/.test(type)&&sameType.length===1&&candidates.length===group.containerCount;
  return {...group,containerNumbers:ready?candidates.map(c=>c.number):[],mappingStatus:ready?'SUGGESTED':'UNRESOLVED'};
 });
}
// Acceptance is a command at a mutation boundary, never input group metadata.
function acceptance(body,before,data,user){
 fail(body.cargoMappingAccepted===undefined||typeof body.cargoMappingAccepted==='boolean','Cargo mapping acceptance must be a boolean command');
 const groups=data.cargoGroups||[],containers=data.containers||[];
 const carrierName=body.carrierName===undefined?before.carrierName:body.carrierName;
 const carrier=typeKey(carrierName)==='TEMAS'||before.registerData?.blSourceData?.parser==='TEMAS_V1';
 const eligible=carrier&&groups.length>0&&groups.every(g=>g.mappingStatus==='SUGGESTED')&&!containers.some(c=>String(c.goodsDescription||'').trim()||c.sourceWeight!=null);
 const basis=require('./canonicalDigest').digest({groups,containers:containers.map(c=>({number:c.number,containerType:c.containerType??null,sourceType:c.sourceType??null,seal:c.seal??null})),carrierName:typeKey(carrierName)});
 const prior=before.registerData?.cargoMappingAcceptance;
 if(body.cargoMappingAccepted===false)return null;
 if(body.cargoMappingAccepted===true&&user){
  fail(eligible,'Cargo mapping acceptance requires unambiguous TEMAS groups without direct container cargo or weight');
  return {basis,acceptedById:user.id,acceptedAt:new Date().toISOString()};
 }
 return eligible&&prior?.basis===basis&&typeof prior.acceptedById==='string'&&prior.acceptedById&&typeof prior.acceptedAt==='string'&&Number.isFinite(Date.parse(prior.acceptedAt))?prior:null;
}
module.exports={normalize,acceptance};
