import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {parse}=require('@babel/parser');
function assertJourneyBillTableReload(text){
 // Inspect actual JSX attributes, not arrows, strings, children or sibling tags.
 const tables=[];
 function walk(node){
  if(!node||typeof node!=='object')return;
  if(node.type==='JSXOpeningElement'&&node.name.type==='JSXIdentifier'&&node.name.name==='JourneyBillTable')tables.push(node);
  for(const value of Object.values(node)){
   if(Array.isArray(value))value.forEach(walk);
   else if(value&&typeof value==='object')walk(value);
  }
 }
 walk(parse(text,{sourceType:'module',plugins:['jsx']}));
 assert(tables.length>0,'JourneyBillTable must be mounted');
 for(const table of tables){
  const callbacks=table.attributes.filter(attribute=>attribute.type==='JSXAttribute'&&attribute.name.name==='onChanged');
  assert.equal(callbacks.length,1,'JourneyBillTable must bind exactly one onChanged');
  assert.equal(callbacks[0].value?.type,'JSXExpressionContainer','onChanged must be an expression');
  assert.equal(callbacks[0].value.expression.type,'Identifier','onChanged must bind reload directly');
  assert.equal(callbacks[0].value.expression.name,'reload','JourneyBillTable must refresh its parent with reload');
 }
}
test('parent refresh contract accepts an arrow callback before onChanged',()=>{
 assertJourneyBillTableReload('<JourneyBillTable onReview={bill=>{review(bill);}} onChanged={reload}/>');
 assertJourneyBillTableReload('<JourneyBillTable\n onChanged = { reload }\n onReview={bill=>review(bill)}/>');
});
test('parent refresh contract rejects absent or incorrect bindings without borrowing neighboring props',()=>{
 for(const text of [
  '<JourneyCosts onChanged={reload}/>',
  '<JourneyBillTable/>',
  '<JourneyBillTable onChanged={wrong}/>',
  '<JourneyBillTable onChanged={()=>reload()}/>',
  '<><JourneyBillTable/><JourneyCosts onChanged={reload}/></>',
  '<JourneyBillTable><Child onChanged={reload}/></JourneyBillTable>',
  '<JourneyBillTable onReview={()=>({onChanged:reload})}/>',
  '<JourneyBillTable hint="onChanged={reload}"/>',
  '<JourneyBillTableExtra onChanged={reload}/>',
  '<><JourneyBillTable onChanged={reload}/><JourneyBillTable onChanged={wrong}/></>',
 ])assert.throws(()=>assertJourneyBillTableReload(text),assert.AssertionError,text);
});
const source=await readFile(new URL('../frontend/src/pages/Shipments/JourneyDetail.jsx',import.meta.url),'utf8');
const cell=source.slice(source.indexOf("{key:'packing',label:'Packing List'"),source.indexOf("{key:'deliveryOrder'"));
test('B/L table delegates upload-only partner PL cell with parent refresh and readonly',()=>{
 assert.match(cell,/<PartnerPackingUpload bill=\{b\} readonly=\{readonly\} onChanged=\{onChanged\}/);
 assert.doesNotMatch(cell,/Kelola PL|Belum diperiksa|onPacking/);
 assertJourneyBillTableReload(source);
});
test('legacy selected-B/L manager stays available without a primary table manage action',()=>{
 assert.match(source,/packingAvailable&&<JourneyBillPacking/);
 assert.match(source,/import PartnerPackingUpload from '.\/PartnerPackingUpload'/);
});
