// Normalize the target, not historical B/L values: trimming a persisted approved
// value is itself an audited correction. Shared by the editor and its service.
const mapping={vesselName:'vesselName',voyageNumber:'voyageNumber',destination:'portOfDischarge',vesselId:'vesselId',voyageId:'voyageId'};
export function journeyIdentity(input,before={}){
 return Object.fromEntries(Object.entries(mapping).flatMap(([parent,child])=>{
  const value=input[parent]===undefined?before[parent]??null:typeof input[parent]==='string'?input[parent].trim()||null:input[parent]??null;
  // An unchanged blank parent is not authority to erase historical child data.
  return value==null&&(before[parent]??null)==null?[]:[[child,value]];
 }));
}
export function identityPatch(target,bill){
 return Object.fromEntries(Object.entries(target).filter(([key,value])=>value!==(bill[key]??null)));
}
