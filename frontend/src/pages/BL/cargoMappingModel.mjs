const typeKey=value=>String(value||'').trim().toUpperCase().replace(/\s+/g,' ');
export function cargoMappingReview(fields={}){
 const containers=fields.containers||[],source=fields.cargoGroups||[];
 const groups=source.map(group=>{
  const type=typeKey(group.containerType),candidates=containers.filter(c=>typeKey(c.containerType||c.sourceType)===type);
  const numbers=candidates.map(c=>String(c.number||'').trim().toUpperCase());
  const ready=/^(?:20|40)\s*(?:FG|FB|GP|DC|HC|ST)$/.test(type)&&source.filter(g=>typeKey(g.containerType)===type).length===1&&candidates.length===group.containerCount&&numbers.every(Boolean)&&new Set(numbers).size===numbers.length;
  return {...group,mappingStatus:ready?'SUGGESTED':'UNRESOLVED',containerNumbers:ready?numbers:[]};
 });
 const carrier=typeKey(fields.carrierName)==='TEMAS'||fields.blSourceData?.parser==='TEMAS_V1';
 const direct=containers.some(c=>c.goodsDescription?.trim()||c.sourceWeight!=null);
 return {groups,eligible:carrier&&!direct&&groups.length>0&&groups.every(g=>g.mappingStatus==='SUGGESTED')};
}
export function updateCargoMappingFields(fields,key,value){
 const next={...fields,[key]:value};
 if(['containers','cargoGroups','carrierName','billNumber'].includes(key)){
  if(fields.cargoMappingAccepted!==undefined||fields.cargoMappingAcceptance)next.cargoMappingAccepted=false;
  delete next.cargoMappingAcceptance;
  if(next.cargoGroups)next.cargoGroups=cargoMappingReview(next).groups;
 }
 return next;
}
export function applyCargoMappingImport(fields,patch){
 const next={...fields,...patch};
 if(fields.cargoMappingAccepted!==undefined||fields.cargoMappingAcceptance)next.cargoMappingAccepted=false;
 delete next.cargoMappingAcceptance;
 return next;
}
