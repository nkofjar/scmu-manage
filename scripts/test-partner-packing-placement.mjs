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
const assertEditorReload=text=>assertOpeningBinding(text,'JourneyPackingEditor','onChanged','reload');
test('parent refresh contract accepts an arrow callback before onChanged',()=>{
 assertEditorReload('<JourneyPackingEditor onReview={bill=>{review(bill);}} onChanged={reload}/>');
 assertEditorReload('<JourneyPackingEditor\n onChanged = { reload }\n onReview={bill=>review(bill)}/>');
});
test('parent refresh contract rejects absent or incorrect bindings without borrowing neighboring props',()=>{
 for(const text of [
  '<JourneyCosts onChanged={reload}/>',
  '<JourneyPackingEditor/>',
  '<JourneyPackingEditor onChanged={wrong}/>',
  '<JourneyPackingEditor onChanged={()=>reload()}/>',
  '<><JourneyPackingEditor/><JourneyCosts onChanged={reload}/></>',
  '<JourneyPackingEditor><Child onChanged={reload}/></JourneyPackingEditor>',
  '<JourneyPackingEditor onReview={()=>({onChanged:reload})}/>',
  '<JourneyPackingEditor hint="onChanged={reload}"/>',
  '<JourneyPackingEditorExtra onChanged={reload}/>',
  '<><JourneyPackingEditor onChanged={reload}/><JourneyPackingEditor onChanged={wrong}/></>',
 ])assert.throws(()=>assertEditorReload(text),assert.AssertionError,text);
});
const source=await readFile(new URL('../frontend/src/pages/Shipments/JourneyDetail.jsx',import.meta.url),'utf8');
const cell=source.slice(source.indexOf("{key:'packing',label:'Packing List'"),source.indexOf("{key:'deliveryOrder'"));
test('B/L table contains an editor entry, not legacy attachment controls',()=>{
 assert.match(cell,/<PackingListCell bill=\{b\} onOpen=\{onEditPacking\}/);
 assert.doesNotMatch(source,/PartnerPackingUpload|Upload PL mitra/);
 assertEditorReload(source);
 const editor=readFile(new URL('../frontend/src/pages/Shipments/JourneyPackingEditor.jsx',import.meta.url),'utf8');
 return editor.then(text=>{
  assert.match(text,/<PackingListEditor[\s\S]*renderLegacy=\{paused=><details[\s\S]*<PartnerPackingUpload/);
  assertOpeningBinding(text,'PartnerPackingUpload','onChanged','notifyLegacy');
 });
});
test('legacy selected-B/L manager remains available by its existing URL',()=>{
 assert.match(source,/packingAvailable&&<JourneyBillPacking/);
});
test('primary B/L packing editor and voyage correction share the selected B/L opening path',()=>{
 assert.match(source,/onOpen\(bill\.id\)/,'Editor must open the exact row, not the journey or sibling');
 assertOpeningBinding(source,'ShipmentPackingDialog','onEditBill','openPackingEditor');
 assertOpeningBinding(source,'JourneyPackingEditor','billId','editorBillId');
});
