import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite');
globalThis.document={body:{style:{}},documentElement:{},getElementById(){return null;},addEventListener(){},removeEventListener(){}};
globalThis.localStorage={getItem:key=>key==='scmu_user'?JSON.stringify({role:'ADMIN'}):null,setItem(){},removeItem(){}};
globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
process.chdir(fileURLToPath(new URL('../frontend/',import.meta.url)));
const server=await createServer({root:process.cwd(),envFile:false,server:{middlewareMode:true,hmr:false},appType:'custom'});
let mounted;
const text=n=>typeof n==='string'?n:(Array.isArray(n)?n:n?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx');
 const {AuthProvider}=await server.ssrLoadModule('/src/context/AuthContext.jsx');
 const {default:api}=await server.ssrLoadModule('/src/api/client.js');
 for(const method of ['post','put','patch','delete'])api[method]=async()=>assert.fail(`Read-only table regression attempted ${method.toUpperCase()}`);
 const workspace=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 assert.equal(typeof workspace.TableToolbar,'function','shared table toolbar keeps filters left and primary action right');
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,null,React.createElement(workspace.TableToolbar,{action:React.createElement('button',null,'Add')},React.createElement('input',{'aria-label':'Search'}))));});
 const toolbar=mounted.root.findByProps({'data-table-controls':true});
 assert.equal(toolbar.findByProps({'data-table-filters':true}).findByType('input').props['aria-label'],'Search');
 assert.equal(text(toolbar.findByProps({'data-table-add':true})),'Add');
 assert.match(toolbar.findByProps({'data-table-add':true}).props.className,/sm:ml-auto/);
 await act(async()=>mounted.unmount());mounted=null;
 const {default:Master}=await server.ssrLoadModule('/src/pages/Masters/OperatingCosts.jsx');
 const reads=[],types=Array.from({length:215},(_,i)=>({id:'type-'+i,name:'Cost '+String(i).padStart(3,'0')}));
 api.get=async url=>{reads.push(url);if(url.startsWith('/jpt-tariffs'))return {data:{data:[]}};const query=new URL(url,'http://fixture').searchParams,page=Number(query.get('page')||1),limit=Number(query.get('limit')||200);return {data:{data:types.slice((page-1)*limit,page*limit),page,limit,total:types.length}};};
 for(const language of ['id','en']){
  await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,React.createElement(Master)))));});
  const controls=mounted.root.findByProps({'data-table-controls':true});
  assert.equal(controls.findByProps({'data-table-add':true}).findAllByType('button').length,1,'one primary Add');
  assert(controls.findByProps({'data-table-filters':true}).findAllByType('input').length);
  const paging=mounted.root.findByProps({'data-pagination':true});assert(text(paging).includes('215'),'all catalog pages contribute to total');
  assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number']).length,10);
  await act(async()=>paging.findAllByType('button').at(-1).props.onClick());
  assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number'])[0].props['data-row-number'],11);
  await act(async()=>paging.findByType('select').props.onChange({target:{value:'25'}}));
  assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number']).length,25);
  await act(async()=>controls.findByType('input').props.onChange({target:{value:'Cost 214'}}));
  assert(text(mounted.toJSON()).includes('Cost 214'),'search reaches records beyond first backend page');
  assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number']).length,1);
  await act(async()=>mounted.unmount());mounted=null;
 }
 assert(reads.some(url=>new URL(url,'http://fixture').searchParams.get('page')==='2'),'second backend catalog page read');
 const {default:Catalog}=await server.ssrLoadModule('/src/pages/Masters/DeliveryRoutes.jsx');
 reads.length=0;
 api.get=async url=>{reads.push(url);const query=new URL(url,'http://fixture').searchParams,page=Number(query.get('page')||1),limit=Number(query.get('limit')||10);return {data:{data:types.slice((page-1)*limit,page*limit),total:types.length,page,limit}};};
 for(const language of ['id','en']){
 await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,React.createElement(Catalog)))));});
 await act(async()=>mounted.root.findByProps({'data-pagination':true}).findAllByType('button').at(-1).props.onClick());
 assert.equal(new URL(reads.at(-1),'http://fixture').searchParams.get('page'),'2');
 await act(async()=>mounted.root.findByProps({'data-table-filters':true}).findByType('input').props.onChange({target:{value:'Cost 214'}}));
 await act(async()=>new Promise(resolve=>setTimeout(resolve,350)));
 assert.equal(new URL(reads.at(-1),'http://fixture').searchParams.get('page'),'1','filter change resets server page');
 assert.equal(new URL(reads.at(-1),'http://fixture').searchParams.get('search'),'Cost 214');
 await act(async()=>mounted.unmount());mounted=null;
 }
 // Exercise the mounted replacements, including both fleet tabs and server-backed shipment/packing lists.
 const mountPage=async(Component,language,props={})=>act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(AuthProvider,null,React.createElement(Component,props)))));});
 const unmount=async()=>{await act(async()=>mounted.unmount());mounted=null;};
 const {default:FleetDrivers}=await server.ssrLoadModule('/src/pages/Fleet/FleetDrivers.jsx');
 for(const language of ['id','en']){
  const fleetReads=[];
  api.get=async url=>{fleetReads.push(url);const query=new URL(url,'http://fixture'),page=Number(query.searchParams.get('page')||1),limit=Number(query.searchParams.get('limit')||10);assert(['/fleet','/drivers','/companies'].includes(query.pathname),`Unexpected fleet fixture request ${url}`);return {data:{data:query.pathname==='/companies'?[]:Array.from({length:limit},(_,i)=>({id:'master-'+((page-1)*limit+i),registrationNo:'PLATE-'+i,name:'Driver '+i,isActive:true})),total:query.pathname==='/companies'?0:215,page,limit}};};
  await mountPage(FleetDrivers,language);
  const tabs=mounted.root.findAll(n=>n.type==='button'&&['Kendaraan','Vehicles','Sopir','Drivers'].includes(text(n)));
  assert.equal(tabs.length,2,'combined fleet page retains both mounted master tabs');
  for(const [index,base] of [[0,'/fleet'],[1,'/drivers']]){
   if(index)await act(async()=>tabs[index].props.onClick());
   assert(fleetReads.some(url=>new URL(url,'http://fixture').pathname===base),`${base} tab reads its actual endpoint`);
   assert.equal(mounted.root.findByProps({'data-table-add':true}).findAllByType('button').length,1);
   const paging=mounted.root.findByProps({'data-pagination':true});
   assert(text(paging).includes('215'),'fleet tab retains backend total');
   await act(async()=>paging.findAllByType('button').at(-1).props.onClick());
   const row=mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number'])[0];assert.equal(row.props['data-row-number'],11);
   await act(async()=>paging.findByType('select').props.onChange({target:{value:'25'}}));
   assert.equal(new URL(fleetReads.at(-1),'http://fixture').searchParams.get('limit'),'25');
   await act(async()=>mounted.root.findByProps({'data-table-filters':true}).findAllByType('input').find(n=>n.props.type!=='checkbox').props.onChange({target:{value:'selected master'}}));
   await act(async()=>new Promise(resolve=>setTimeout(resolve,350)));
   const latest=new URL(fleetReads.at(-1),'http://fixture');assert.equal(latest.searchParams.get('search'),'selected master');assert.equal(latest.searchParams.get('page'),'1');
  }
  await unmount();
 }
 for(const module of ['/src/pages/Shipments/Journeys.jsx','/src/pages/Shipments/JourneyPackingOverview.jsx']){
  const {default:Page}=await server.ssrLoadModule(module);
  for(const language of ['id','en']){
   const journeyReads=[];
   api.get=async url=>{journeyReads.push(url);const query=new URL(url,'http://fixture');assert.equal(query.pathname,'/journeys');const page=Number(query.searchParams.get('page')||1),limit=Number(query.searchParams.get('limit')||10);return {data:{data:Array.from({length:limit},(_,i)=>({id:'journey-'+((page-1)*limit+i),label:'Vessel '+i,number:'VOY-'+i,origins:[],packing:{},data:{}})),total:215,page,limit}};};
   await mountPage(Page,language);
   const paging=mounted.root.findByProps({'data-pagination':true});assert(text(paging).includes('215'));
   await act(async()=>paging.findAllByType('button').at(-1).props.onClick());
   assert.equal(new URL(journeyReads.at(-1),'http://fixture').searchParams.get('page'),'2');
   assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number'])[0].props['data-row-number'],11);
   const search=mounted.root.findAllByType('input').find(n=>n.props['aria-label']?.includes(language==='en'?'Search vessel':'Cari kapal'));
   await act(async()=>search.props.onChange({target:{value:'selected B/L'}}));
   await act(async()=>new Promise(resolve=>setTimeout(resolve,350)));
   const latest=new URL(journeyReads.at(-1),'http://fixture');assert.equal(latest.searchParams.get('search'),'selected B/L');assert.equal(latest.searchParams.get('page'),'1');
   assert(mounted.root.findAll(n=>n.type==='a'&&n.props.href?.startsWith('/shipments/')).length,'rows link to active shipment detail');
   await unmount();
  }
 }
 const {BillDriverWorkTable}=await server.ssrLoadModule('/src/pages/BL/BillDriverOperations.jsx');
 for(const language of ['id','en']){
  const works=Array.from({length:25},(_,i)=>({id:'work-'+i,number:'BON-'+i,containerNumbers:['CONT-'+i],deliveries:[],items:[],economicPurpose:'COMPANY_REVENUE'}));
  await mountPage(BillDriverWorkTable,language,{works});
  const paging=mounted.root.findByProps({'data-pagination':true});assert(text(paging).includes('25'));
  assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number']).length,10);
  await act(async()=>paging.findAllByType('button').at(-1).props.onClick());
  assert.equal(mounted.root.findAll(n=>n.type==='tr'&&n.props['data-row-number'])[0].props['data-row-number'],11);
  assert(text(mounted.toJSON()).includes('BON-10'),'Bonrate table next page contains the exact retained record');
  await unmount();
 }
 const {readFile}=await import('node:fs/promises');
 for(const path of ['Fleet/FleetDrivers','Shipments/Journeys','Users/UserManagement','Masters/TransportCatalog','Masters/OperatingCosts','BL/BillDriverOperations','Shipments/DriverOperations','BL/BLRegister']){
  const source=await readFile(new URL(`../frontend/src/pages/${path}.jsx`,import.meta.url),'utf8');
  assert(source.includes('<TableToolbar'),`${path} places the primary create action in a shared table toolbar`);
 }
 for(const path of ['Shipments/JourneyBillRecap','Shipments/DriverOperations']){
  const source=await readFile(new URL(`../frontend/src/pages/${path}.jsx`,import.meta.url),'utf8');
  assert(!source.includes('pagination={false}'),`${path} actual record lists retain shared pagination`);
 }
 const packingSource=await readFile(new URL('../frontend/src/pages/Shipments/JourneyPackingOverview.jsx',import.meta.url),'utf8');
 assert(packingSource.includes("usePagedResource('/journeys'")&&packingSource.includes('rows={resource.rows} pagination={resource.pagination}'),'mounted packing overview keeps server totals, not current-page-only pagination');
 const voyageSource=await readFile(new URL('../frontend/src/pages/BL/VoyagePacking.jsx',import.meta.url),'utf8');
 assert(!voyageSource.includes('pagination={false}'),'voyage selection uses shared footer with true server total');
 assert(voyageSource.includes('server:true')&&voyageSource.includes('onLimitChange'),'voyage selection supports backend page sizes');
 const dashboardSource=await readFile(new URL('../frontend/src/pages/Dashboard.jsx',import.meta.url),'utf8');
 assert(dashboardSource.includes('usePagedResource(\'/journeys\''),'recent journey list reads actual server pages, not dashboard subset');
 console.log('PASS shared toolbar adoption; bilingual cost/delivery-route, fleet/driver, shipment/packing and Bonrate lists; complete 215-record catalog; true totals, numbering, next/size/search reset');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();}
