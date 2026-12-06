// Backend amounts are plain decimal strings. Display uses Indonesian separators
// in both languages. A lone dot with 1–2 trailing digits is accepted as a raw
// backend decimal (57.23); a three-digit group is Indonesian thousands (57.230).
export function parseRupiahInput(input){
 const source=String(input??'').trim();
 // A formatted input keeps its Rp prefix during ordinary typing/deletion.
 // Its dots remain grouping separators even while an edit disturbs grouping.
 const value=(/^Rp/i.test(source)?source.replaceAll('.',''):source).replace(/^Rp\s*/i,'').replace(/\s/g,'');
 if(!value)return '';
 let decimal;
 if(value.includes(',')){
  if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{0,2}$/.test(value))return null;
  decimal=value.replaceAll('.','').replace(',','.');
 }else if(/^\d{1,3}(?:\.\d{3})+$/.test(value))decimal=value.replaceAll('.','');
 else if(/^\d+(?:\.\d{0,2})?$/.test(value))decimal=value;
 else return null;
 return decimal.replace(/^0+(?=\d)/,'');
}
export function isRupiahAmount(value){return typeof value==='string'&&/^\d+(?:\.\d{0,2})?$/.test(value);}
export function formatRupiah(value){
 if(value===''||value==null)return '';
 const [whole,fraction]=String(value).split('.');
 return `Rp ${whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')}${fraction===undefined?'':','+fraction}`;
}
