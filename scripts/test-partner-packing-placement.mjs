import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {parse}=require('@babel/parser');
function assertOpeningBinding(text,component,prop,identifier){
 // Inspect actual JSX attributes, not arrows, strings, children or sibling tags.
 const tables=[];
 function walk(node){
  if(!node||typeof node!=='object')return;
  if(node.type==='JSXOpeningElement'&&node.name.type==='JSXIdentifier'&&node.name.name===component)tables.push(node);
  for(const value of Object.values(node)){
   if(Array.isArray(value))value.forEach(walk);
   else if(value&&typeof value==='object')walk(value);
  }
 }
 walk(parse(text,{sourceType:'module',plugins:['jsx']}));
 assert(tables.length>0,`${component} must be mounted`);
 for(const table of tables){
  const callbacks=table.attributes.filter(attribute=>attribute.type==='JSXAttribute'&&attribute.name.name===prop);
  assert.equal(callbacks.length,1,`${component} must bind exactly one ${prop}`);
  assert.equal(callbacks[0].value?.type,'JSXExpressionContainer',`${prop} must be an expression`);
  assert.equal(callbacks[0].value.expression.type,'Identifier',`${prop} must bind ${identifier} directly`);
  assert.equal(callbacks[0].value.expression.name,identifier);
 }
}
const assertEditorReload=text=>assertOpeningBinding(text,'SavedShipmentEditor','onSaved','reload');
test('parent refresh contract accepts an arrow callback before onSaved',()=>{
 assertEditorReload('<SavedShipmentEditor onReview={bill=>{review(bill);}} onSaved={reload}/>');
 assertEditorReload('<SavedShipmentEditor\n onSaved = { reload }\n onReview={bill=>review(bill)}/>');
});
test('parent refresh contract rejects absent or incorrect bindings without borrowing neighboring props',()=>{
 for(const text of [
  '<JourneyCosts onSaved={reload}/>',
  '<SavedShipmentEditor/>',
  '<SavedShipmentEditor onSaved={wrong}/>',
  '<SavedShipmentEditor onSaved={()=>reload()}/>',
  '<><SavedShipmentEditor/><JourneyCosts onSaved={reload}/></>',
  '<SavedShipmentEditor><Child onSaved={reload}/></SavedShipmentEditor>',
  '<SavedShipmentEditor onReview={()=>({onSaved:reload})}/>',
  '<SavedShipmentEditor hint="onSaved={reload}"/>',
  '<SavedShipmentEditorExtra onSaved={reload}/>',
  '<><SavedShipmentEditor onSaved={reload}/><SavedShipmentEditor onSaved={wrong}/></>',
 ])assert.throws(()=>assertEditorReload(text),assert.AssertionError,text);
});
const source=await readFile(new URL('../frontend/src/pages/Shipments/JourneyDetail.jsx',import.meta.url),'utf8');
test('journey B/L table has no Packing List column or legacy source controls',()=>{
 assert.doesNotMatch(source,/key:'packing',label:'Packing List'|PackingListCell|PartnerPackingUpload|Upload PL mitra/);
 assertEditorReload(source);
});
test('legacy selected-B/L URL resolves only through active scoped saved editor',()=>{
 assert.match(source,/packingAvailable=!!packingBill&&!readonly&&activeBills.some\(b=>b.id===packingBill\)/);
 assert.match(source,/shownEditor=editor\|\|\(packingAvailable\?\{billId:packingBill\}:null\)/);
 assert.doesNotMatch(source,/<JourneyBillPacking/);
});
test('voyage correction and exact row both use saved shipment template',()=>{
 assert.match(source,/onReview=\{bill=>openEditor\(bill.id\)\}/);
 assertOpeningBinding(source,'ShipmentPackingDialog','onEditBill','openPackingEditor');
 assert.match(source,/<SavedShipmentEditor[^>]*journeyId=\{id\}[^>]*billId=\{shownEditor.billId\}/);
});
