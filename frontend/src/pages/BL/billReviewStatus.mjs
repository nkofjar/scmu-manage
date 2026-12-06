import {isRegisterArchived} from './registerModel.mjs';
const filled=value=>typeof value==='string'&&value.trim().length>0;
// A presentation hint only, never publication or physical verification authority.
export function billReviewStatus(bill={}){
 if(isRegisterArchived(bill))return {label:'Hanya baca'};
 if(!filled(bill.billNumber))return {label:'Draf'};
 const complete=filled(bill.shipperName)&&filled(bill.consigneeName)&&Array.isArray(bill.containers)&&bill.containers.length>0&&bill.containers.every(c=>filled(c.number)&&filled(c.size));
 return {label:complete?'Isian dasar lengkap':'Perlu dilengkapi'};
}
