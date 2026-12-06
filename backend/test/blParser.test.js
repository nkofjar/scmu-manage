const test=require('node:test');
const assert=require('node:assert/strict');
const {parse}=require('../src/services/blParser');

test('Temas full bill label reads the adjacent document number with source evidence',()=>{
 const rows=[
  {y:714,items:[{x:314,width:100,text:'BOOKING REFERENCE NO'}]},
  {y:698.9,items:[{x:313.75,width:67.94645,text:'BILL OF LADING NO'},{x:427.75,width:80.64,text:'SUB2926103100005'}]},
  {y:684.35,items:[{x:14.8,width:31.39,text:'SHIPPER'},{x:318.45,width:79.88,text:'VESSEL & VOYAGE No.'}]},
 ];
 const page={number:1,method:'PDF_TEXT',width:595,rows,text:rows.map(r=>r.items.map(i=>i.text).join(' ')).join('\n')};
 const result=parse({pages:[page]});
 assert.equal(result.fields.billNumber,'SUB2926103100005');
 assert.deepEqual(result.referenceBillNumbers,['SUB2926103100005']);
 assert.equal(result.documentType,'BILL_OF_LADING');
 assert.equal(result.evidence.billNumber.page,1);
 assert.equal(result.evidence.billNumber.method,'PDF_TEXT');
 assert.equal(result.evidence.billNumber.source,'SUB2926103100005');
 assert.ok(!result.warnings.some(w=>w.includes('Kolom billNumber belum terbaca')));
});

test('full English labels work inline and below the label in PDF and OCR',()=>{
 for(const label of ['BILL OF LADING NO','Bill of Lading No.','BILL OF LADING NUMBER']){
  for(const inline of [true,false]){
   const text=label+(inline?': ':'\n')+'SUB2926103100005';
   const result=parse({pages:[{number:1,method:'LOCAL_OCR',rows:[],text}]});
   assert.equal(result.fields.billNumber,'SUB2926103100005');
   assert.equal(result.evidence.billNumber.reviewRequired,true);
  }
 }
 const rows=[{y:700,items:[{x:314,width:100,text:'BILL OF LADING NO.'}]},{y:680,items:[{x:314,width:100,text:'SUB2926103100005'}]}];
 assert.equal(parse({pages:[{number:1,method:'PDF_TEXT',width:595,rows,text:rows.map(r=>r.items[0].text).join('\n')}]}).fields.billNumber,'SUB2926103100005');
});

// Synthetic text/geometry fixtures: no original Temas PDF was supplied.
const textDocument=(text,method='PDF_TEXT')=>({pages:[{number:1,method,width:595,rows:[],text}]});

test('Temas carrier signatures select an independent review-required parser without inventing a vessel',()=>{
 for(const signature of ['TEMAS LINE','TEMASLINE','PT. TEMAS TBK','PT. PELAYARAN TEMPURAN EMAS']){
  const result=parse(textDocument(signature+'\nBILL OF LADING NO: SUB2926103100005'));
  assert.equal(result.parser,'TEMAS_V1');
  assert.equal(result.documentType,'BILL_OF_LADING');
  assert.equal(result.fields.carrierName,'TEMAS');
  assert.equal(result.fields.vesselName,undefined);
  assert.equal(result.evidence.carrierName.source,signature);
  assert.equal(result.evidence.carrierName.reviewRequired,true);
  assert.equal(result.evidence.billNumber.reviewRequired,true);
  assert.ok(result.warnings.some(w=>/Temas.*periksa/i.test(w)));
  assert.ok(!result.warnings.some(w=>w.includes('belum dikenali sebagai SPIL')));
 }
 for(const text of ['BILL OF LADING\nVessel: TEMAS LINE','BILL OF LADING\nShipper: PT. TEMAS TBK','BILL OF LADING\nNotify Party: TEMAS LINE','BILL OF LADING\nVessel:\nTEMAS LINE','BILL OF LADING\nShipper\nPT. TEMAS TBK']){
  assert.equal(parse(textDocument(text)).parser,'GENERIC_REVIEW');
 }
});

test('Temas slash equipment codes preserve containerType and size instead of becoming seals',()=>{
 for(const method of ['PDF_TEXT','LOCAL_OCR']){
  for(const type of ['20FG','20FB','20GP','40HC']){
   const result=parse(textDocument('TEMAS LINE\nBILL OF LADING NO: SUB2926103100005\nTEGU3050134 / '+type,method));
   assert.deepEqual(result.fields.containers,[{number:'TEGU3050134',seal:null,size:type.slice(0,2),containerType:type}]);
   assert.equal(result.evidence.containers.reviewRequired,true);
   assert.ok(result.evidence.containers.source.includes(type));
  }
 }
});

test('Temas combined vessel and voyage labels split the actual value and preserve slash voyage',()=>{
 for(const value of ['KM. MERATUS TEST / 37/26','MERATUS TEST 37/26']){
  for(const inline of [true,false]){
   const result=parse(textDocument('TEMAS LINE\nBILL OF LADING NO: SUB2926103100005\nVESSEL & VOYAGE No.'+(inline?': ':'\n')+value,'LOCAL_OCR'));
   assert.equal(result.fields.vesselName,value.startsWith('KM.')?'KM. MERATUS TEST':'MERATUS TEST');
   assert.equal(result.fields.voyageNumber,'37/26');
   assert.ok(result.evidence.vesselName.source.includes(value));
   assert.equal(result.evidence.voyageNumber.reviewRequired,true);
  }
 }
 const rows=[
  {y:720,items:[{x:15,width:100,text:'TEMAS LINE'}]},
  {y:700,items:[{x:15,width:100,text:'SHIPPER'},{x:318,width:160,text:'VESSEL & VOYAGE No.'}]},
  {y:680,items:[{x:15,width:120,text:'PT. TEST SHIPPER'},{x:318,width:150,text:'KM. MERATUS TEST / 37/26'}]},
 ];
 const result=parse({pages:[{number:1,method:'PDF_TEXT',width:595,rows,text:rows.map(r=>r.items.map(i=>i.text).join(' ')).join('\n')}]});
 assert.equal(result.fields.vesselName,'KM. MERATUS TEST');
 assert.equal(result.fields.voyageNumber,'37/26');
 assert.equal(result.evidence.voyageNumber.page,1);
 assert.equal(result.evidence.voyageNumber.method,'PDF_TEXT');
 const missing=parse(textDocument('TEMAS LINE\nBILL OF LADING NO: SUB2926103100005\nVESSEL & VOYAGE No.\nPORT OF LOADING: SURABAYA'));
 assert.equal(missing.fields.vesselName,undefined);
 assert.equal(missing.fields.voyageNumber,undefined);
});

test('Temas seals require explicit labels and equipment never substitutes for seal evidence',()=>{
 const result=parse(textDocument('TEMAS LINE\nBILL OF LADING NO: SUB2926103100005\nTEGU3050134 / 20FG SEAL: S000123\nTEGU2893999 / 20GP\nABCD1234567 / UNKNOWN\nEFGH1234567 SEAL: 20FB\nIJKL1234567 SEGEL: 000789'));
 assert.deepEqual(result.fields.containers,[
  {number:'TEGU3050134',seal:'S000123',size:'20',containerType:'20FG'},
  {number:'TEGU2893999',seal:null,size:'20',containerType:'20GP'},
  {number:'ABCD1234567',seal:null,size:null},
  {number:'EFGH1234567',seal:null,size:null},
  {number:'IJKL1234567',seal:'000789',size:null},
 ]);
 const generic=parse(textDocument('BILL OF LADING\nABCD1234567 / S000123 20GP'));
 assert.equal(generic.fields.containers[0].seal,'S000123');
 assert.equal(generic.parser,'GENERIC_REVIEW');
});

test('Temas spatial vessel values beside a combined label are not discarded',()=>{
 const rows=[
  {y:720,items:[{x:15,width:100,text:'TEMAS LINE'}]},
  {y:700,items:[{x:15,width:150,text:'VESSEL & VOYAGE No.'},{x:190,width:180,text:'KM. TEMAS TEST / 37/26'}]},
 ];
 const result=parse({pages:[{number:1,method:'PDF_TEXT',width:595,rows,text:rows.map(r=>r.items.map(i=>i.text).join(' ')).join('\n')}]});
 assert.equal(result.fields.vesselName,'KM. TEMAS TEST');
 assert.equal(result.fields.voyageNumber,'37/26');
 assert.equal(result.evidence.vesselName.source,'KM. TEMAS TEST / 37/26');
});

test('Temas rows cannot borrow the next containers type or seal',()=>{
 const result=parse(textDocument('TEMAS LINE\nBILL OF LADING NO: SUB2926103100005\nTEGU3050134 / 20FG TEGU2893999 / 20GP SEAL: S002'));
 assert.deepEqual(result.fields.containers,[
  {number:'TEGU3050134',seal:null,size:'20',containerType:'20FG'},
  {number:'TEGU2893999',seal:'S002',size:'20',containerType:'20GP'},
 ]);
});

test('a title or booking reference never becomes a bill number',()=>{
 const text='BOOKING REFERENCE NO: 2640\nBILL OF LADING\nShipper: TEST CARGO';
 const result=parse({pages:[{number:1,method:'LOCAL_OCR',rows:[],text}],filename:'Bill of Lading - (26-40).pdf'});
 assert.equal(result.fields.billNumber,undefined);
 assert.deepEqual(result.referenceBillNumbers,[]);
});
