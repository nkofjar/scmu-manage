import test from 'node:test';
import assert from 'node:assert/strict';
const model=await import('./cargoMappingModel.mjs').catch(()=>({}));
const fields=()=>({carrierName:'TEMAS',containers:[{number:'C1',seal:'S1',containerType:'20FG'},{number:'C2',containerType:'20FG'}],cargoGroups:[{id:'g1',containerType:'20FG',containerCount:2,description:'AMDK',sourceWeight:'61250',sourceWeightUnit:'KG',mappingStatus:'SUGGESTED',containerNumbers:['OLD']}]});
test('matching candidates require TEMAS independent groups with exact unique known types and no direct cargo',()=>{
 assert.equal(typeof model.cargoMappingReview,'function');
 const f=fields(),review=model.cargoMappingReview(f);assert.equal(review.eligible,true);assert.deepEqual(review.groups[0].containerNumbers,['C1','C2']);
 for(const patch of [{carrierName:'TANTO'},{carrierName:'SPIL'},{cargoGroups:[f.cargoGroups[0],{...f.cargoGroups[0],id:'g2'}]},{containers:[f.containers[0]]},{containers:f.containers.map(c=>({...c,containerType:'UNKNOWN'})),cargoGroups:[{...f.cargoGroups[0],containerType:'UNKNOWN'}]},{containers:f.containers.map(c=>({...c,goodsDescription:'Existing cargo'}))},{containers:f.containers.map(c=>({...c,sourceWeight:'10'}))}])assert.equal(model.cargoMappingReview({...f,...patch}).eligible,false);
 assert.equal(f.cargoGroups[0].containerNumbers[0],'OLD','source never mutated');
});
test('identity/cargo corrections revoke pending or saved acceptance, unrelated edits preserve it',()=>{
 assert.equal(typeof model.updateCargoMappingFields,'function');
 const f={...fields(),cargoMappingAccepted:true,cargoMappingAcceptance:{basis:'server'}};
 for(const key of ['containers','cargoGroups','carrierName','billNumber']){const next=model.updateCargoMappingFields(f,key,key==='containers'?[f.containers[0]]:key==='cargoGroups'?[]:'Changed');assert.equal(next.cargoMappingAccepted,false);assert.equal(next.cargoMappingAcceptance,undefined);}
 assert.equal(model.updateCargoMappingFields(f,'notes','Administrative').cargoMappingAccepted,true);
});
test('explicit reread clears an earlier acceptance even if parser values look unchanged',()=>{
 assert.equal(typeof model.applyCargoMappingImport,'function');
 const f={...fields(),cargoMappingAccepted:true,cargoMappingAcceptance:{basis:'server'}};
 const next=model.applyCargoMappingImport(f,{importSessionId:'new-read',cargoGroups:fields().cargoGroups});
 assert.equal(next.cargoMappingAccepted,false);assert.equal(next.cargoMappingAcceptance,undefined);
 assert.equal(next.importSessionId,'new-read');assert.equal(f.cargoMappingAccepted,true);
});
test('trusted saved TEMAS parser provenance permits matching without a carrier label',()=>{
 const f=fields();delete f.carrierName;
 assert.equal(model.cargoMappingReview(f).eligible,false);
 assert.equal(model.cargoMappingReview({...f,blSourceData:{parser:'TEMAS_V1'}}).eligible,true);
 assert.equal(model.cargoMappingReview({...f,blSourceData:{parser:'SPIL'}}).eligible,false);
});
