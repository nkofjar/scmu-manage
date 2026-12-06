import test from 'node:test';import assert from 'node:assert/strict';
import {packingEscape,packingDate,packingMasthead,packingPhotoGroup,packingPhotoDocument} from './packingPhotoPrint.mjs';
test('shared photo formatter escapes content and retains uncertain date text rather than inventing dates',()=>{
 assert.equal(packingEscape('<>&"\''),'&lt;&gt;&amp;&quot;&#39;');assert.equal(packingEscape(null),'');assert.equal(packingDate(null),'');assert.equal(packingDate('tanggal belum pasti'),'tanggal belum pasti');assert.match(packingDate('2026-11-11'),/11 November 2026/);
 const html=packingPhotoDocument({title:'<img>',body:packingMasthead({vesselName:'A&B',containerCount:0})});assert.match(html,/<title>&lt;img&gt;<\/title>/);assert.match(html,/A&amp;B/);assert.match(html,/0 CONT\./);assert.match(html,/print-color-adjust:exact/);assert.doesNotMatch(html,/overflow:hidden|height:\d+mm/);
});
test('oversized descriptions, notes and recipient lines are bounded continuations with no repeated quantities',()=>{
 const text='x'.repeat(5000)+'END';const html=packingPhotoGroup({sender:'<sender>',recipient:'R',billNumbers:['A','B'],demurrageDate:'D',rows:[{number:'C',seal:'S',printNumber:1,lines:[{text:'98 KOLI'},{text},{text:'NOTES-END',kind:'small'}]}]});
 assert.match(html,/&lt;sender&gt;/);assert.match(html,/NO\. BL: A, B/);assert.match(html,/lanj\./);assert.equal((html.match(/98 KOLI/g)||[]).length,1);assert(html.includes('END'));assert(html.includes('NOTES-END'));assert.equal((html.match(/x/g)||[]).length,5000);assert.doesNotMatch(html,/<p[^>]*>x{181}/);
});
test('continuation tables repeat only compact group identity, never document metadata',()=>{
 const group={sender:'SENDER',recipient:'RECIPIENT',billNumbers:['BL-A'],demurrageDate:'DOCUMENT DATE',rows:Array.from({length:30},(_,i)=>({number:'CONT-'+i,seal:'SEAL-'+i,printNumber:i+1,lines:[{text:'Cargo '+i}]}))};
 const html=packingPhotoGroup(group),headers=[...html.matchAll(/<thead>([\s\S]*?)<\/thead>/g)].map(m=>m[1]);
 assert.equal(headers.length,2);assert.match(headers[1],/lanjutan/);
 for(const header of headers){for(const value of ['PENGIRIM: SENDER','PENERIMA: RECIPIENT','NO. BL: BL-A'])assert(header.includes(value),value);assert.doesNotMatch(header,/<h1|<dl|masthead|DEMORAGE|DOCUMENT DATE/);}
 for(let i=0;i<30;i++)assert.equal((html.match(new RegExp('<b>CONT-'+i+'</b>','g'))||[]).length,1);
});
test('column order reads down the first block then second, and group numbering belongs to the caller',()=>{
 const html=packingPhotoGroup({rows:Array.from({length:4},(_,i)=>({number:'C'+i,printNumber:i+1,lines:[]}))});
 assert(html.indexOf('<b>C0</b>')<html.indexOf('<b>C2</b>'));assert(html.indexOf('<b>C2</b>')<html.indexOf('<b>C1</b>'));assert.match(html,/class="no">4</);
});
