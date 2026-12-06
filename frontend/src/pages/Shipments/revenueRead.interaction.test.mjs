import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../../../package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
const ReactDOM=require('react-dom'),portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({esbuild:{jsx:'automatic'},configFile:false,envFile:false,root:fileURLToPath(new URL('../../../',import.meta.url)),server:{middlewareMode:true,hmr:false},appType:'custom'});
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
let mounted;
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {default:Table}=await server.ssrLoadModule('/src/pages/BL/OperationalCostTable.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 const revenue={id:'rev',source:'BONRATE',economicPurpose:'COMPANY_REVENUE',description:'Company service only',bonrateNumber:'RB-REVENUE',containerNumber:'CONT-A',containerNumbers:['CONT-A','CONT-B'],rateType:'RB',quantity:'1',unit:'RIT',unitPrice:'900',totalAmount:'900',pricingStatus:'PRICED'};
 // Retired tax/payroll metadata must not create columns, controls or recalculate stored totals.
 Object.assign(revenue,{vatIncluded:true,vatRate:'11',vatAmount:'99',pph23Applicable:true,pph23Amount:'18',payrollId:'retired-payroll'});
 const assertRetiredControlsAbsent=root=>{
  const headers=root.findAllByType('th').map(text).join(' ');
  assert(!/VAT|PPN|PPh|pajak|tax|payroll|upah|jatah|quota/i.test(headers),'Retired tax/payroll columns remain absent');
  assert.equal(root.findAllByType('form').length,0,'Read-only cost tables expose no edit forms');
  const controls=root.findAll(n=>['input','select','textarea','button'].includes(n.type));
  assert(!controls.some(n=>/VAT|PPN|PPh|pajak|tax|payroll|upah|jatah|quota/i.test([n.props.name,n.props['aria-label'],text(n)].filter(Boolean).join(' '))),'No retired tax/payroll controls; ordinary pagination remains available');
 };
 const pending={...revenue,id:'pending',description:'Unpriced service only',bonrateNumber:'RB-UNKNOWN',totalAmount:null,unitPrice:null,pricingStatus:'UNPRICED',pricingReason:'MISSING_PRICE'};
 const cost={id:'old',source:'BONRATE',description:'Historical driver cost',bonrateNumber:'RB-LEGACY',totalAmount:'125',pricingStatus:'PRICED'};
 const mount=async(Component,props,language='id')=>act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,{future:{v7_startTransition:true,v7_relativeSplatPath:true}},React.createElement(Component,props))));});
 const unmount=async()=>{await act(async()=>mounted.unmount());mounted=null;};
 for(const language of ['id','en']){
  await mount(Table,{rows:[{id:'missing-actual',source:'MANUAL',description:'Historical unknown amount',pricingStatus:'UNPRICED',pricingReason:'MISSING_ACTUAL_AMOUNT',actualAmount:null,totalAmount:null,estimatedAmount:'88888'}]},language);
  const row=mounted.root.findAllByType('tr').find(n=>text(n).includes('Historical unknown amount'));assert(row);assert(text(row).includes(language==='id'?'Nominal aktual belum tersedia':'Actual amount is not available'));assert(!text(row).includes('88888'));assert(text(row).includes('—'));await unmount();
 }
 for(const language of ['id','en']){
  await mount(Table,{rows:[revenue,pending],purpose:'REVENUE'},language);
  const body=text(mounted.toJSON());
  assertRetiredControlsAbsent(mounted.root);
  const storedRevenue=mounted.root.findAllByType('tr').find(n=>text(n).includes('RB-REVENUE'));
  assert(storedRevenue);assert(text(storedRevenue).includes('900'),'Stored amount remains authoritative despite tax metadata');
  assert(!text(storedRevenue).includes('999'));assert(!text(storedRevenue).includes('882'));assert(!text(storedRevenue).includes('981'));
  assert(body.includes(language==='id'?'Total pendapatan':'Total revenue'),'revenue table must not label the company amount as a cost');
  assert(!body.includes(language==='id'?'Total biaya':'Total cost'));
  assert(body.includes('CONT-B'),'all selected containers remain visible');
  assert(body.includes(language==='id'?'Harga layanan belum ditetapkan':'Service price is not set'),'unpriced revenue must not be described as missing wages');
  const unknown=mounted.root.findAllByType('tr').find(n=>text(n).includes('RB-UNKNOWN'));
  assert(unknown);assert(text(unknown).includes('—'));assert(!text(unknown).includes('900'));
  await unmount();
 }
 console.log('PASS bilingual revenue row labels, selected containers and unknown service pricing');
 const {OperationalCosts}=await server.ssrLoadModule('/src/pages/BL/BLWorkspacePanels.jsx');
 const {formatMoney}=await server.ssrLoadModule('/src/utils/format.mjs');
 const reads=[],writes=[];
 api.get=async url=>{reads.push(url);return {data:url.includes('/workspace')?{costs:[cost],totalCost:'125',unpricedCount:0,revenues:[revenue,pending],totalRevenue:'900',unpricedRevenueCount:1}:{data:[]}};};
 api.post=async(...args)=>{writes.push(args);throw Error('Read UI must not write');};
 for(const language of ['id','en']){
  await mount(OperationalCosts,{bill:{id:'bill-1',version:3,files:[]}},language);
  const income=mounted.root.findByProps({'data-operational-revenue':true}),expenses=mounted.root.findByProps({'data-operational-expenses':true});
  const incomeText=text(income),expenseText=text(expenses),locale=language==='id'?'id-ID':'en-US';
  assert(incomeText.includes('Company service only'));assert(!incomeText.includes('Historical driver cost'));
  assert(incomeText.includes(formatMoney('900','IDR',locale)));assert(incomeText.includes(language==='id'?'Pendapatan tanpa tarif tidak termasuk total.':'Unpriced revenue is excluded from the total.'));
  assert(expenseText.includes('Historical driver cost'));assert(!expenseText.includes('Company service only'));
  assert(expenseText.includes(formatMoney('125','IDR',locale)));assert(!expenseText.includes(formatMoney('1025','IDR',locale)));
  assert.equal(mounted.root.findAllByType('form').length,0);await unmount();
 }
 assert(reads.includes('/bl-register/bill-1/workspace'));assert.equal(writes.length,0);
 console.log('PASS B/L workspace forwards separate authoritative revenue and historical cost totals without writes');
 const {default:JourneyCosts}=await server.ssrLoadModule('/src/pages/Shipments/JourneyCosts.jsx');
 api.get=async url=>{reads.push(url);return {data:{byBill:[{billId:'bill-1',billNumber:'BL-ONE',revenueTotal:'900',unpricedRevenueCount:1,bonrateCost:'125',manualCost:'0',totalCost:'125',unpricedCount:0}],data:[cost],workRevenues:[revenue,pending],revenueTotal:'900',unpricedRevenueCount:1,totalCost:'125',legacySharedCosts:[{id:'shared',description:'Historical unallocated expense',estimatedAmount:'777',status:'PROPOSED'}]}};};
 for(const language of ['id','en']){
  await mount(JourneyCosts,{journey:{id:'voyage-1'}},language);
  assertRetiredControlsAbsent(mounted.root);
  const income=text(mounted.root.findByProps({'data-journey-revenue':true})),expenses=text(mounted.root.findByProps({'data-journey-expenses':true}));
  assert(income.includes('Company service only'));assert(!income.includes('Historical driver cost'));
  assert(expenses.includes('Historical driver cost'));assert(!expenses.includes('Company service only'));
  const billRow=mounted.root.findAllByType('tr').find(n=>text(n).includes('BL-ONE'));
  assert(billRow);assert(!text(billRow).includes('900'),'Historical revenue is not a dominant B/L expense column');assert(text(billRow).includes('125'));assert(!text(billRow).includes('1.025'));
  const history=mounted.root.findByProps({'data-journey-revenue':true});assert.equal(history.type,'details');assert(!history.props.open,'Revenue history is collapsed by default');
  assert(text(mounted.toJSON()).includes(language==='id'?'Rekap Biaya Operasional':'Operational Expense Recap'));
  assert(mounted.root.findByProps({'data-expense-summary':true}),'Work, additional and total expense summary');
  assert(mounted.root.findAllByType('a').some(n=>n.props.href==='/bl-register/bill-1?tab=costs'));
  assert(text(mounted.root.findByProps({'data-legacy-shared-costs':true})).includes('Historical unallocated expense'));
  assert.equal(mounted.root.findAllByType('form').length,0);await unmount();
 }
 assert(reads.includes('/journeys/voyage-1/costs'));assert.equal(writes.length,0);
 console.log('PASS journey revenue/cost consolidation and separate rows preserve historical unallocated expenses');
 const {default:JourneyBillRecap}=await server.ssrLoadModule('/src/pages/Shipments/JourneyBillRecap.jsx');
 const recap={journey:{id:'voyage-1',number:'VOY-ONE'},totals:{bills:1,containers:{total:1,twenty:1,forty:0,other:0}},bills:[{id:'bill-1',billNumber:'BL-ONE',counts:{twenty:1,forty:0,other:0},containers:[{number:'CONT-A'}]}],revenue:{data:[revenue,pending],byBill:[{billId:'bill-1',billNumber:'BL-ONE',totalRevenue:'900',unpricedCount:1}],totalRevenue:'900',unpricedCount:1},operational:{data:[cost],totalCost:'125',unpricedCount:0},financials:[],charges:[],notes:[]};
 const downloads=[];api.get=async(url,options)=>{reads.push(url);if(options?.responseType==='blob'){downloads.push(url);throw Error('Fixture download rejected');}return {data:recap};};
 for(const language of ['id','en']){
  await mount(JourneyBillRecap,{journeyId:'voyage-1',billId:'bill-1',onClose(){}},language);
  const income=text(mounted.root.findByProps({'data-recap-revenue':true})),expenses=text(mounted.root.findByProps({'data-recap-expenses':true}));
  assert(income.includes('Company service only'));assert(!income.includes('Historical driver cost'));
  assert(expenses.includes('Historical driver cost'));assert(!expenses.includes('Company service only'));
  assert(income.includes('900'));assert(expenses.includes('125'));
  const expenseSummary=mounted.root.findByProps({'data-expense-summary':true});
  assert(expenseSummary);assert(!text(expenseSummary).includes('1025'));
  const history=mounted.root.findByProps({'data-recap-revenue':true});assert.equal(history.type,'details');assert(!history.props.open);
  assert(income.includes(language==='id'?'Pendapatan tercatat belum berarti diterima.':'Recorded revenue does not mean received.'));
  const buttons=mounted.root.findAllByType('button');
  await act(async()=>buttons.find(n=>text(n).includes('PDF')).props.onClick());
  await act(async()=>buttons.find(n=>text(n).includes('Excel')).props.onClick());
  await unmount();
 }
 assert(reads.includes('/journeys/voyage-1/bill-recap?billId=bill-1'));
 assert.deepEqual(downloads,['/journeys/voyage-1/bill-recap.pdf?billId=bill-1','/journeys/voyage-1/bill-recap.xlsx?billId=bill-1','/journeys/voyage-1/bill-recap.pdf?billId=bill-1','/journeys/voyage-1/bill-recap.xlsx?billId=bill-1']);
 assert.equal(writes.length,0);
 // Legacy responses without revenue stay readable and must never infer income from costs.
 api.get=async()=>({data:{...recap,revenue:undefined,operational:{data:[cost],totalCost:'125',unpricedCount:0}}});
 await mount(JourneyBillRecap,{journeyId:'voyage-1',onClose(){}});
 assert(!text(mounted.toJSON()).includes('Company service only'));assert(text(mounted.toJSON()).includes('Historical driver cost'));await unmount();
 console.log('PASS recap separate revenue/cost detail totals, historical response compatibility, scoped read/PDF/Excel endpoints');
 // Empty history must not create a revenue panel; unknown costs stay unknown, not wages/zero.
 for(const language of ['id','en']){
  const pendingExpense={id:'expense-missing',billId:'bill-1',billNumber:'BL-ONE',source:'BONRATE',economicPurpose:'OPERATIONAL_EXPENSE',rateType:'RK',description:'Unknown expense',pricingStatus:'UNPRICED',pricingReason:'MISSING_PRICE',totalAmount:null};
  const meal={id:'meal',billId:'bill-1',billNumber:'BL-ONE',source:'MANUAL',expenseComponent:'STAFF_MEALS',description:'Explicit meal expense',totalAmount:'25',pricingStatus:'PRICED'};
  api.get=async()=>({data:{byBill:[{billId:'bill-1',billNumber:'BL-ONE',bonrateCost:'125',manualCost:'25',totalCost:'150',unpricedCount:1}],data:[{...cost,billId:'bill-1',rateType:'RB'},pendingExpense,meal],bonrateCost:'125',manualCost:'25',totalCost:'150',byType:[{type:'RB',totalCost:'125',count:1,unpricedCount:0},{type:'RK',totalCost:null,count:1,unpricedCount:1},{type:'STAFF_MEALS',totalCost:'25',count:1,unpricedCount:0}],legacySharedCosts:[{id:'shared',description:'Unallocated only',estimatedAmount:'777'}],sharedCostTotal:'777',workRevenues:[],unpricedRevenueCount:0}});
  await mount(JourneyCosts,{journey:{id:'voyage-1'}},language);
  assert.equal(mounted.root.findAllByProps({'data-journey-revenue':true}).length,0,'No empty history');
  const summary=text(mounted.root.findByProps({'data-expense-summary':true}));assert(summary.includes(formatMoney('150','IDR',language==='id'?'id-ID':'en-US')));assert(!summary.includes('777'));assert(!summary.includes('927'));
  const grouped=mounted.root.findByProps({'data-expense-groups':true});assert(text(grouped).includes('RK'));assert(text(grouped).includes(language==='id'?'Uang makan staf':'Staff meals'));
  assert(mounted.root.findByProps({'data-shared-cost-total':true}),'Shared total shown separately');
  const row=mounted.root.findAllByType('tr').find(n=>text(n).includes('Unknown expense'));assert(row);assert(text(row).includes('—'));assert(text(row).includes(language==='id'?'Harga biaya belum ditetapkan':'Expense price is not set'));assert(!/upah|wage/i.test(text(row)));
  assert(!mounted.root.findAllByType('th').some(n=>/pendapatan|revenue/i.test(text(n))));await unmount();
  api.get=async()=>({data:{costs:[],totalCost:'0',revenues:[],unpricedRevenueCount:0}});await mount(OperationalCosts,{bill:{id:'bill-1',version:1,files:[]}},language);assert.equal(mounted.root.findAllByProps({'data-operational-revenue':true}).length,0);await unmount();
  api.get=async()=>({data:{...recap,revenue:{data:[],unpricedCount:0,totalRevenue:'0'},operational:{data:[cost],bonrateCost:'125',manualCost:'0',totalCost:'125',legacySharedCosts:[{id:'shared-recap',description:'Recap shared unallocated',estimatedAmount:'777'}],sharedCostTotal:'777'}}});await mount(JourneyBillRecap,{journeyId:'voyage-1',onClose(){}},language);assert.equal(mounted.root.findAllByProps({'data-recap-revenue':true}).length,0);assert(text(mounted.root.findByProps({'data-legacy-shared-costs':true})).includes('Recap shared unallocated'));assert(!text(mounted.root.findByProps({'data-expense-summary':true})).includes('777'));await unmount();
 }
 console.log('PASS expense-first bilingual grouping, derived split totals, absent empty/collapsed history, unknown expense pricing and excluded shared costs');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
