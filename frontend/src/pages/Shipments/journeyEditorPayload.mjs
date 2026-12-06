const trimmed=value=>typeof value==='string'?value.trim():'';

// Compare final values, not keystrokes: reverting an edit retains historical links.
export function journeyEditorPayload(initial,form){
 const payload={...form};
 if(trimmed(form.vesselName)!==trimmed(initial.vesselName)){
  payload.vesselId=null;
  payload.voyageId=null;
 }else if(['voyageNumber','period'].some(key=>trimmed(form[key])!==trimmed(initial[key]))){
  payload.voyageId=null;
 }
 return payload;
}
