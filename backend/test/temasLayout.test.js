const test=require('node:test');
const assert=require('node:assert/strict');
const {parse}=require('../src/services/blParser');
const documentOf=rows=>({pages:[{number:1,method:'PDF_TEXT',width:612,rows,text:rows.map(r=>r.items.map(i=>i.text).join(' ')).join('\n')}]});
// Synthetic identities with observed PDF geometry; no original PDF committed.
test('Temas contract signature and split PDF columns read independently',()=>{
 const cell=(x,text,width=80)=>({x,text,width});
 const rows=[
  {y:699,items:[cell(314,'BILL OF LADING NO'),cell(428,'SYNTHETIC-BL-001')]},
  {y:684,items:[cell(15,'SHIPPER',31),cell(318,'VESSEL & VOYAGE No.')]},
  {y:674,items:[cell(27,'SYNTHETIC CARGO')]},
  {y:669,items:[cell(331,'Synthetic',40),cell(376,'Vessel',15),cell(396,'37/26',25)]},
  {y:665,items:[cell(27,'PT SYNTHETIC FORWARDER')]},
  {y:656,items:[cell(27,'ORIGIN CITY')]},
  {y:653,items:[cell(318,'PRE-CARRIAGE BY')]},
  {y:629,items:[cell(15,'CONSIGNEE'),cell(318,'PLACE OF RECEIPT'),cell(460,'PORT OF DISCHARGE')]},
  {y:618,items:[cell(27,'SYNTHETIC RECEIVER'),cell(331,'ORIGIN CITY'),cell(473,'DESTINATION CITY')]},
  {y:609,items:[cell(27,'DESTINATION CITY')]},
  {y:571,items:[cell(15,'NOTIFY PARTY'),cell(318,'PORT OF LOADING'),cell(460,'PLACE OF DELIVERY')]},
  {y:561,items:[cell(27,'SYNTHETIC NOTIFY'),cell(331,'ORIGIN CITY'),cell(473,'DESTINATION CITY')]},
  {y:430,items:[cell(36,'ABCD1234567/20FB/0000556')]},
  {y:418,items:[cell(36,'EFGH1234567/20FG/S-0005324')]},
  {y:206,items:[cell(15,'Shipped On Board',59),cell(94,'30-Oktober-2026')]},
  {y:161,items:[cell(9,'this Bill of Lading) by the agent of carrier (PT. Tempuran Emas). In the condition where more than one Bill of Lading issued')]},
  {y:97,items:[cell(55,'No. of Originals'),cell(259,'Place and Date of Issue',86),cell(509,'Signed By')]},
  {y:47,items:[cell(62,'1 (ONE)'),cell(239,'ORIGIN CITY,',45),cell(290,'30-Oktober-2026'),cell(472,'[ Computer Generated ]')]},
 ];
 const result=parse(documentOf(rows));
 assert.equal(result.parser,'TEMAS_V1');
 assert.equal(result.fields.carrierName,'TEMAS');
 assert.equal(result.fields.vesselName,'Synthetic Vessel');
 assert.equal(result.fields.voyageNumber,'37/26');
 assert.equal(result.fields.shipperName,'SYNTHETIC CARGO');
 assert.equal(result.fields.consigneeName,'SYNTHETIC RECEIVER');
 assert.equal(result.fields.notifyPartyName,'SYNTHETIC NOTIFY');
 assert.equal(result.fields.portOfLoading,'ORIGIN CITY');
 assert.equal(result.fields.portOfDischarge,'DESTINATION CITY');
 assert.equal(result.fields.issueDate,'2026-10-30T00:00:00.000Z');
 assert.equal(result.fields.onBoardDate,'2026-10-30T00:00:00.000Z');
 assert.deepEqual(result.fields.containers,[{number:'ABCD1234567',seal:'0000556',size:'20',containerType:'20FB'},{number:'EFGH1234567',seal:'S-0005324',size:'20',containerType:'20FG'}]);
 assert.equal(result.evidence.voyageNumber.reviewRequired,true);
 assert.ok(result.evidence.carrierName.source.includes('agent of carrier'));
});
test('Temas Shipping text signatures and slash seals remain conservative',()=>{
 const doc=text=>({pages:[{number:1,method:'LOCAL_OCR',width:612,rows:[],text}]});
 for(const signature of ['TEMAS SHIPPING','PT. TEMPURAN EMAS']){
  const result=parse(doc(signature+'\nBILL OF LADING NO: SYNTHETIC-001\nABCD1234567/20FG/0000123\nEFGH1234567/20GP/20FB'));
  assert.equal(result.parser,'TEMAS_V1');
  assert.equal(result.fields.containers[0].seal,'0000123');
  assert.equal(result.fields.containers[1].seal,null);
 }
 assert.equal(parse(doc('BILL OF LADING\nShipper: PT. TEMPURAN EMAS')).parser,'GENERIC_REVIEW');
 assert.equal(parse(doc('BILL OF LADING\nA customer mentioned PT. Tempuran Emas in a note.')).parser,'GENERIC_REVIEW');
});

test('Indonesian source dates keep calendar validity and do not become operational dates',()=>{
 const {dateOf}=require('../src/services/blParser');
 assert.equal(dateOf('SURABAYA, 30-Oktober-2026'),'2026-10-30T00:00:00.000Z');
 assert.equal(dateOf('29 Februari 2024'),'2024-02-29T00:00:00.000Z');
 assert.equal(dateOf('29-Februari-2026'),null);
 assert.equal(dateOf('31-April-2026'),null);
 assert.equal(dateOf('30-Unknown-2026'),null);
 const result=parse({pages:[{number:1,method:'LOCAL_OCR',rows:[],text:'TEMAS SHIPPING\nShipped On Board: 30-Oktober-2026\nPlace and Date of Issue: SURABAYA, 30-Oktober-2026'}]});
 assert.equal(result.fields.onBoardDate,'2026-10-30T00:00:00.000Z');
 assert.equal(result.fields.issueDate,'2026-10-30T00:00:00.000Z');
 assert.equal(result.fields.departureDate,undefined);
 assert.equal(result.fields.arrivalDate,undefined);
});
