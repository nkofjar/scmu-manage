import assert from 'node:assert/strict';
import test from 'node:test';

const module = await import('./deliveryDestinations.mjs').catch(()=>({}));
test('expense geography comes only from current operating-cost tariffs, never selling or wage rows',()=>{
 assert.equal(typeof module.expenseTariffRegions,'function');
 const rows=[{category:'OPERATING_COST',enabled:true,routeDestination:' Cost region '},{category:'OPERATING_COST',enabled:true,routeDestination:'cost region'},{category:'OPERATING_COST',enabled:true,routeDestination:null,description:'Not geography'},{category:'OTHER',enabled:true,routeDestination:'Selling region'},{category:'DRIVER_BON',enabled:true,routeDestination:'Payroll region'},{category:'OPERATING_COST',enabled:false,routeDestination:'Disabled'},{category:'OPERATING_COST',enabled:true,confirmationRequired:true,routeDestination:'Unconfirmed'},{category:'OPERATING_COST',enabled:true,effectiveTo:'2026-01-01',routeDestination:'Expired'},{category:'OPERATING_COST',enabled:true,routeDestination:'TRUCKING SCMU DALAM KOTA'}];
 assert.deepEqual(module.expenseTariffRegions(rows,new Date('2026-11-09T00:00:00Z')),['Cost region']);
});
test('tariff regions use explicit geography only, never operational descriptions or trucking aliases',()=>{
 const active={category:'OTHER',enabled:true};
 const rows=[
  {...active,routeDestination:' Semangga '},
  {...active,routeDestination:'semangga'},
  {...active,route:{name:'Sentani'}},
  {...active,routeId:'linked'},
  ...['BURUH / RET','TRUCKING LUAR DALAM KOTA','TRUCKING SCMU DALAM KOTA','Cleaning','Abepura'].map(description=>({...active,description})),
  ...['BURUH / RET','TRUCKING LUAR DALAM KOTA','TRUCKING SCMU DALAM KOTA','RET','BONGKAR MUAT'].map(routeDestination=>({...active,routeDestination})),
  {...active,routeDestination:'Disabled',enabled:false},
  {...active,routeDestination:'Unconfirmed',confirmationRequired:true},
  {...active,routeDestination:'Expired',effectiveTo:'2026-11-08'},
  {...active,routeDestination:'Payroll',category:'DRIVER_BON'},
 ];
 assert.equal(typeof module.tariffRegions,'function','tariff-specific geography helper exists');
 assert.deepEqual(module.tariffRegions(rows,[{id:'linked',name:'Abepura'}],new Date('2026-11-09T00:00:00Z')),['Abepura','Semangga','Sentani']);
 assert.equal(rows[6].description,'TRUCKING SCMU DALAM KOTA','reading geography does not rewrite historical rows');
});
test('legacy Route catalog is needed only for current shipping rows missing destination and embedded name',()=>{
 assert.equal(typeof module.needsDeliveryRouteFallback,'function');
 const active={category:'SERVICE',enabled:true};
 assert.equal(module.needsDeliveryRouteFallback([{...active,routeId:'r',description:'Legacy fallback'}]),true);
 assert.equal(module.needsDeliveryRouteFallback([{...active,routeId:'r',routeDestination:'Explicit'},{...active,routeId:'r',route:{name:'Embedded'}},{...active,routeId:'r',enabled:false},{...active,routeId:'r',category:'DRIVER_BON'}]),false);
});
test('shipping destination suggestions dedupe prices/cargo and use deterministic trimmed labels',()=>{
 assert.equal(typeof module.deliveryDestinations,'function','shipping destination helper exists');
 const rows=[
  {id:'rb',category:'SERVICE',enabled:true,routeDestination:' Abepura ',cargoType:'RB',unitPrice:'500'},
  {id:'ton',category:'SERVICE',enabled:true,routeDestination:'abepura',cargoType:'TONASE',unitPrice:'300'},
  {category:'SERVICE',enabled:true,routeDestination:'Sentani',description:'Not the destination'},
 ];
 const result=module.deliveryDestinations(rows,[],new Date('2026-11-09T00:00:00Z'));
 assert.deepEqual(result,['Abepura','Sentani']);
 assert.deepEqual(module.deliveryDestinations([...rows].reverse(),[],new Date('2026-11-09T00:00:00Z')),result);
});
test('only current confirmed shipping rows supply labels with shipping-page fallback precedence',()=>{
 const active={category:'SERVICE',enabled:true,confirmationRequired:false};
 const rows=[
  {...active,routeDestination:'Explicit',route:{name:'Ignored'},description:'Ignored'},
  {...active,route:{name:'Embedded route'},description:'Ignored'},
  {...active,routeId:'old-route',description:'Ignored'},
  {...active,description:'Description fallback'},
  {...active,routeDestination:'Wage',category:'DRIVER_BON'},
  {...active,routeDestination:'Cost',category:'OPERATING_COST'},
  {...active,routeDestination:'Disabled',enabled:false},
  {...active,routeDestination:'Unconfirmed',confirmationRequired:true},
  {...active,routeDestination:'Expired',effectiveTo:'2026-11-08T00:00:00.000Z'},
  {...active,routeDestination:'Future',effectiveFrom:'2026-11-10T00:00:00.000Z'},
  {...active,routeDestination:'Today',effectiveFrom:'2026-11-09T00:00:00.000Z',effectiveTo:'2026-11-09T00:00:00.000Z'},
  {...active,routeDestination:'  ',description:'  '},
 ];
 // UTC is still November 8; Jayapura is already November 9.
 assert.deepEqual(module.deliveryDestinations(rows,[{id:'old-route',name:'Linked route',isActive:false}],new Date('2026-11-08T16:00:00Z')),['Description fallback','Embedded route','Explicit','Linked route','Today']);
});
