// Synthetic independent PL evidence, with real scratch bytes for verifySource.
// No parser, database, environment files, or imports of another test suite.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const test=require('node:test'),files=require('../../src/services/jobFiles');
const automatic=require('../../src/services/partnerPackingAuto');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'voyage-partner-fixture-'));
const originalPath=files.filePath;
files.filePath=name=>{if(!name||path.basename(name)!==name)throw new Error('Invalid synthetic document filename');return path.join(directory,name);};
test.after(()=>{files.filePath=originalPath;fs.rmSync(directory,{recursive:true,force:true});});
function attachPartner(bill,{groups,sourceHeader,status='READY',issues=[],fileId='pl',originalName='Original.xlsx'}={}){
 const filename='fixture-partner-'+randomUUID()+'.xlsx';
 const bytes=Buffer.from('Synthetic independent PL evidence '+filename);
 fs.writeFileSync(path.join(directory,filename),bytes);
 bill.files.push({id:fileId,filename,originalName,category:'PACKING_LIST'});
 const document={sourceFileId:fileId,sourceHash:createHash('sha256').update(bytes).digest('hex'),status,issues,
  groups:structuredClone(groups||[{id:'g1',containerNumber:'CONT1',sealNumber:'BL-SEAL',recipientName:'Shop A',recipientAddress:'Address A',recipientPhone:'123',notes:'Handle gently',items:[{id:'i1',description:'Rice',packages:7,packageUnit:'SAK',sourceSheet:'PL',sourceRow:4}]}]),
  containers:[],sourceHeader:sourceHeader||{senderName:bill.shipperName||'Sender'},headings:[],parser:'SYNTHETIC_TEST_DOCUMENT',warnings:[]};
 bill.registerData.partnerPackingDocument=document;
 document.detailsHash=automatic.basis(bill);return document;
}
function signDocument(bill){bill.registerData.partnerPackingDocument.detailsHash=automatic.basis(bill);}
module.exports={attachPartner,signDocument};
