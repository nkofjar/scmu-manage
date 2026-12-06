const test=require('node:test');
const assert=require('node:assert/strict');
const {parse}=require('../src/services/blParser');

// Synthetic identities and observed table geometry, never private PDF bytes.
const cell=(x,text,width=40)=>({x,text,width});
const row=(y,...items)=>({y,items});
const documentOf=rows=>({pages:[{number:1,method:'PDF_TEXT',width:612,rows,text:rows.map(r=>r.items.map(i=>i.text).join(' ')).join('\n')}]});
const spilDocument=()=>documentOf([
 row(760,cell(363,'PT. SALAM PACIFIC INDONESIA LINES')),
 row(491,cell(43,'No. Kontainer/ No. Segel',85),cell(172.5,'Tipe',15),cell(488.8,'Berat Kotor',40),cell(543.4,'Ukuran',25)),
 row(487,cell(288.6,'Keterangan barang yang dimuat',112)),
 row(483,cell(55,'Tanda dan Nomor'),cell(162.9,'Kontainer'),cell(498.6,'(KGS)'),cell(545.2,'(CBM)')),
 row(473,cell(15.8,'ABCD1234567 / 00012345',87),cell(156.8,'20 DC',21),cell(203.8,'1 Unit Cnt -MAKANAN',73),cell(509.8,'20,000',23),cell(550,'99')),
 row(462,cell(15.8,'DESTINATION, INDONESIA'),cell(213.4,'1 Unit / 0 Collies'),cell(268.8,'Collies')),
 row(440,cell(62.8,'Shipper load and count')),
]);

const temasDocument=()=>documentOf([
 row(740,cell(15,'TEMAS SHIPPING')),
 row(475,cell(14.5,'Marks & No; Container No',84),cell(188.4,'Number and kind of Packages; Description of Goods',167),cell(442,'Measurement (M3)',60),cell(521.8,'Gross Weight (Kg)',59)),
 row(458,cell(14.5,"Shipper's Load, Count and Sealed, Container(s) Contents According to the Packing List Enclosed",310)),
 row(430,cell(24,'1.'),cell(36.2,'ABCD1234567/20FB/0000111',121),cell(197.1,'1 UNIT CONT. 20GP S.T.C BATA RINGAN',158),cell(450,'12.0000'),cell(529,'22,650.0000',50),cell(583.7,'KGS',14)),
 row(418.4,cell(24,'2.'),cell(36.2,'EFGH1234567/20FG/S-000222',131),cell(197.1,'1 UNIT CONT. 20FB S.T.C AMDK',126),cell(529,'20,840.0000',50),cell(583.7,'KGS',14)),
 row(406.8,cell(24,'3.'),cell(36.2,'IJKL1234567/20FG/0000333',121),cell(197.1,'3 UNIT CONT. 20FG S.T.C AMDK',126),cell(529,'61,250.0000',50),cell(583.7,'KGS',14)),
 row(395.3,cell(24,'4.'),cell(36.2,'MNOP1234567/20FG/0000444',121)),
 row(383.7,cell(24,'5.'),cell(36.2,'QRST1234567/20GP/0000555',121)),
]);

test('Temas independent cargo groups suggest exact-type candidates without row-aligned assignments',()=>{
 const result=parse(temasDocument());
 assert.deepEqual(result.fields.cargoGroups,[
  {id:'cargo-1',containerType:'20GP',containerCount:1,description:'BATA RINGAN',sourceWeight:'22650.0000',sourceWeightUnit:'KG',containerNumbers:['QRST1234567'],mappingStatus:'SUGGESTED'},
  {id:'cargo-2',containerType:'20FB',containerCount:1,description:'AMDK',sourceWeight:'20840.0000',sourceWeightUnit:'KG',containerNumbers:['ABCD1234567'],mappingStatus:'SUGGESTED'},
  {id:'cargo-3',containerType:'20FG',containerCount:3,description:'AMDK',sourceWeight:'61250.0000',sourceWeightUnit:'KG',containerNumbers:['EFGH1234567','IJKL1234567','MNOP1234567'],mappingStatus:'SUGGESTED'},
 ]);
 assert.deepEqual(result.fields.containers,[
  {number:'ABCD1234567',seal:'0000111',size:'20',containerType:'20FB'},
  {number:'EFGH1234567',seal:'S-000222',size:'20',containerType:'20FG'},
  {number:'IJKL1234567',seal:'0000333',size:'20',containerType:'20FG'},
  {number:'MNOP1234567',seal:'0000444',size:'20',containerType:'20FG'},
  {number:'QRST1234567',seal:'0000555',size:'20',containerType:'20GP'},
 ]);
 assert.equal(result.fields.grossWeightKg,undefined);
 assert.equal(result.evidence.cargoGroups.reviewRequired,true);
 assert.ok(result.evidence.cargoGroups.source.includes('BATA RINGAN'));
});

test('Temas unknown types and count mismatches remain unresolved without candidate substitution',()=>{
 for(const replacement of ['2 UNIT CONT. 20GP S.T.C BATA RINGAN','1 UNIT CONT. UNKNOWN S.T.C BATA RINGAN']){
  const doc=temasDocument();doc.pages[0].rows[3].items.find(i=>i.text.includes('S.T.C')).text=replacement;
  const result=parse(doc);
  assert.equal(result.fields.cargoGroups[0].mappingStatus,'UNRESOLVED');
  assert.deepEqual(result.fields.cargoGroups[0].containerNumbers,[]);
  assert.equal(result.fields.cargoGroups[0].sourceWeight,'22650.0000');
  assert.ok(result.fields.containers.every(c=>c.sourceWeight===undefined&&c.goodsDescription===undefined));
 }
});

test('Temas repeated same-type groups cannot suggest the same candidate twice',()=>{
 const doc=temasDocument();doc.pages[0].rows[4].items.find(i=>i.text.includes('S.T.C')).text='1 UNIT CONT. 20GP S.T.C AMDK';
 const result=parse(doc);
 for(const group of result.fields.cargoGroups.slice(0,2)){
  assert.equal(group.mappingStatus,'UNRESOLVED');
  assert.deepEqual(group.containerNumbers,[]);
 }
});

const tantoDocument=()=>documentOf([
 row(740,cell(15,'PT. TANTO INTIM LINE')),
 row(720,cell(15,'KONOSEMEN')),
 row(705,cell(15,'B/L No. SBY2600000000001')),
 row(570,cell(49,'Kontainer'),cell(141,'Tipe'),cell(186,'Segel'),cell(236,'Muatan'),cell(544,'Berat')),
 row(550,cell(49,'ABCD 123456-7'),cell(141,"20' ST"),cell(186,'R000123'),cell(236,'BERAS (SEAL : 000456)'),cell(544,'27.9')),
]);

test('Tanto preserves source type and unitless weight while warning about conflicting cargo seal',()=>{
 const result=parse(tantoDocument());
 assert.equal(result.parser,'TANTO_V1');
 assert.deepEqual(result.fields.containers,[{number:'ABCD1234567',seal:'R000123',size:'20',containerType:"20' ST",sourceType:"20' ST",goodsDescription:'BERAS (SEAL : 000456)',sourceWeight:'27.9',sourceWeightUnit:null}]);
 assert.equal(result.fields.grossWeightKg,undefined);
 assert.ok(result.warnings.some(w=>w.includes('ABCD1234567')&&w.includes('R000123')&&w.includes('000456')&&/segel.*berbeda/i.test(w)));
});

test('Tanto OCR retains the printed source type without guessing the weight unit',()=>{
 const text="PT. TANTO INTIM LINE\nKONOSEMEN\n1. ABCD 123456-7 20' ST R000123 BERAS 27.9";
 const result=parse({pages:[{number:1,method:'LOCAL_OCR',width:612,rows:[],text}]});
 assert.equal(result.fields.containers[0].sourceType,"20' ST");
 assert.equal(result.fields.containers[0].containerType,"20' ST");
 assert.equal(result.fields.containers[0].sourceWeight,'27.9');
 assert.equal(result.fields.containers[0].sourceWeightUnit,null);
});

test('Tanto matching seals produce no conflict warning and do not change source evidence',()=>{
 const doc=tantoDocument();doc.pages[0].rows[4].items.find(i=>i.text.includes('BERAS')).text='BERAS (SEAL : R000123)';
 const result=parse(doc);
 assert.equal(result.fields.containers[0].goodsDescription,'BERAS (SEAL : R000123)');
 assert.ok(!result.warnings.some(w=>/Nomor segel berbeda/.test(w)));
});

test('SPIL requires kg evidence at the gross-weight column, not elsewhere on the page',()=>{
 const doc=spilDocument();doc.pages[0].rows[3].items.find(i=>i.text==='(KGS)').text='';
 doc.pages[0].text+='\nUnrelated 100 KGS';
 const result=parse(doc);
 assert.equal(result.fields.containers[0].sourceWeight,undefined);
 assert.equal(result.fields.containers[0].sourceWeightUnit,undefined);
 assert.equal(result.fields.grossWeightKg,undefined);
 assert.equal(result.fields.containers[0].goodsDescription,'MAKANAN');
});

test('Temas unbounded text does not assign group weights by container line alignment',()=>{
 const doc=temasDocument();doc.pages[0].rows=[];doc.pages[0].method='LOCAL_OCR';
 const result=parse(doc);
 assert.equal(result.fields.cargoGroups,undefined);
 assert.ok(result.fields.containers.every(c=>c.goodsDescription===undefined&&c.sourceWeight===undefined));
});

test('SPIL bounded cargo columns preserve exact equipment, goods and explicit gross kg evidence',()=>{
 const result=parse(spilDocument());
 assert.equal(result.parser,'SPIL_V1');
 assert.deepEqual(result.fields.containers,[{
  number:'ABCD1234567',seal:'00012345',size:'20',containerType:'20 DC',goodsDescription:'MAKANAN',
  sourceWeight:'20000',sourceWeightUnit:'KG',sourceWeightBasis:'GROSS',
 }]);
 assert.equal(result.fields.grossWeightKg,'20000.000');
 assert.equal(result.fields.packages,undefined);
});
