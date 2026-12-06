const {createHash}=require('node:crypto');
function canonical(value){
 value=JSON.parse(JSON.stringify(value));
 const sorted=node=>Array.isArray(node)?node.map(sorted):node&&typeof node==='object'?Object.fromEntries(Object.keys(node).sort().map(key=>[key,sorted(node[key])])):node;
 return JSON.stringify(sorted(value));
}
const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
module.exports={canonical,digest};
