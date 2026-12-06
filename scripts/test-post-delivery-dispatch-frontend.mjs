import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const React=require('react'),{create,act}=require('react-test-renderer'),{MemoryRouter}=require('react-router-dom'),{createServer}=require('vite'),ReactDOM=require('react-dom');const portal=ReactDOM.createPortal;ReactDOM.createPortal=c=>c;
globalThis.document={body:{style:{}},documentElement:{},getElementById:()=>null,addEventListener(){},removeEventListener(){}};globalThis.localStorage={getItem:()=>null,setItem(){}};globalThis.window={localStorage,location:{href:'http://localhost'},addEventListener(){},removeEventListener(){}};
const server=await createServer({root:fileURLToPath(new URL('../frontend/',import.meta.url)),envFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false},appType:'custom'});let mounted;
const text=n=>typeof n==='string'?n:(n?.children||[]).map(text).join('');
try{
 const {LanguageProvider}=await server.ssrLoadModule('/src/i18n/LanguageContext.jsx'),{default:Dispatch}=await server.ssrLoadModule('/src/pages/BL/DriverDispatch.jsx'),{default:api}=await server.ssrLoadModule('/src/api/client.js');
 for(const scope of ['bill','journey'])for(const status of ['DRAFT','SUBMITTED','REJECTED','VERIFIED']){
  const base=scope==='bill'?'/bl-register/b/driver-operations/works/w':'/journeys/j/driver-operations/works/w',calls=[],saved=[];let fail=false,changed=0;
  api.get=async url=>{calls.push(['get',url]);if(url.endsWith('/pdf'))return {data:new Blob(['pdf'],{type:'application/pdf'})};if(fail){fail=false;throw Error('Read failed');}assert.equal(url,base+'/dispatches');return {data:{data:structuredClone(saved)}};};
  api.post=async(url,body,config)=>{calls.push(['post',url,body,config]);return {data:new Blob(['PDF '+body.paperColor],{type:'application/pdf'})};};
  const work={id:'w',recordingPolicy:'POST_DELIVERY',status,driverName:'Driver',vehicleNumber:'PA 123',containerNumber:'C1',number:'BON-1',rateType:scope==='bill'?'RB':'RK',receivedDate:'2026-01-01',deliveries:Array.from({length:10},(_,i)=>({billId:'b',containerNumber:'C1',recipient:'Recipient '+i,destination:'Depot',items:[{owner:'Owner '+i,goodsType:'Rice',collyType:'Sack',collyCount:1}],receivedDate:'2026-01-01',evidenceFileIds:[]}))};
  const props={...(scope==='bill'?{billId:'b'}:{journeyId:'j'}),version:4,work,onClose(){},onChanged:async()=>{changed++;throw Error('Parent refresh forbidden');}};
  const render=(extra={})=>React.createElement(LanguageProvider,{initialLanguage:'id'},React.createElement(MemoryRouter,null,React.createElement(Dispatch,{...props,...extra})));
  await act(async()=>{mounted=create(render());});
  const button=label=>mounted.root.findAllByType('button').find(n=>text(n).trim()===label);
  assert.equal(text(mounted.root.findByProps({role:'dialog'}).findByType('h2')),'Cetak Bonrate','print dialog is not a history dialog');
  assert(text(mounted.toJSON()).includes('SURAT JALAN MOBIL / BONRATE '+work.rateType));
  assert(text(mounted.toJSON()).includes('2026-01-01'));assert(!text(mounted.toJSON()).includes('Terverifikasi diperlukan'),'printing requires no approval');
  const previewContainers=()=>text(mounted.root.findAllByType('dt').find(n=>text(n)==='Kontainer').parent.findByType('dd'));
  assert.equal(previewContainers(),'C1','legacy singular container remains visible in dispatch preview');
  await act(async()=>mounted.update(render({work:{...work,containerNumbers:['C1','C2','C3']}})));
  assert.equal(previewContainers(),'C1, C2, C3','dispatch preview displays every selected container, not only the first');
  assert.equal(calls.filter(c=>c[0]==='post').length,0,'previewing selected containers does not issue a document');
  await act(async()=>mounted.update(render()));
  assert.equal(previewContainers(),'C1','returning to legacy work restores singular container fallback');
  const select=mounted.root.findAllByType('select').find(n=>n.props['aria-label']==='Jenis dokumen');assert.deepEqual(select.findAllByType('option').map(n=>n.props.value),['BONRATE']);
  const color=()=>mounted.root.findAllByType('select').find(n=>n.props['aria-label']==='Warna nota');
  assert(color(),'new Bonrate exposes paper color before issuing');
  assert.deepEqual(color().findAllByType('option').map(n=>[n.props.value,text(n)]),[['PINK','Merah muda'],['WHITE','Putih'],['LIGHT_BLUE','Biru muda']]);
  assert.equal(color().props.value,'PINK','photo pink is the default for new documents');
  await act(async()=>color().props.onChange({target:{value:scope==='bill'?'WHITE':'LIGHT_BLUE'}}));
  assert.equal(calls.filter(c=>c[0]==='post').length,0,'changing color alone never issues or rewrites a document');
  assert.equal(mounted.root.findAllByType('input').filter(n=>n.props.type==='checkbox').length,0,'direct BONRATE has no confirmation checkbox');
  for(const extra of [{readonly:true},{work:{...work,status:'CANCELLED'}},{work:{...work,driverName:' '}},{work:{...work,vehicleNumber:''}},{work:{...work,deliveries:work.deliveries.map((d,i)=>i===9?{...d,receivedDate:''}:d)}},{work:{...work,deliveries:work.deliveries.map((d,i)=>i===9?{...d,containerNumber:'FOREIGN'}:d)}}]){
   await act(async()=>mounted.update(render(extra)));const issue=button('Cetak Bonrate');assert(!issue||issue.props.disabled,'readonly/cancelled/issued/incomplete identities or handovers cannot print');if(issue)await act(async()=>issue.props.onClick());assert.equal(calls.filter(c=>c[0]==='post').length,0,'handler also guards invalid publication');
  }
  await act(async()=>mounted.update(render()));
  await act(async()=>mounted.update(render({work:{...work,bonrateIssued:true}})));
  const created=[],revoked=[],originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;
  URL.createObjectURL=blob=>{assert.equal(blob.type,'application/pdf');const url='blob:fixture-'+created.length;created.push(url);return url;};URL.revokeObjectURL=url=>revoked.push(url);
  try{
   for(const selected of ['PINK','WHITE','LIGHT_BLUE']){
    await act(async()=>color().props.onChange({target:{value:selected}}));
    assert.equal(button('Cetak Bonrate').props.disabled,false,'historically issued '+status+' work stays printable');
    await act(async()=>button('Cetak Bonrate').props.onClick());
    assert.deepEqual(calls.filter(c=>c[0]==='post').at(-1).slice(1),[base+'/print',{version:4,paperColor:selected},{responseType:'blob'}]);
    assert(color()&&!button('Cetak Bonrate').props.disabled,'each print keeps color and action available');
    assert(mounted.root.findAllByType('iframe').length,'raw response PDF preview visible');
    assert.equal(revoked.length,created.length-1,'only replaced preview URL is revoked');
   }
   assert.equal(changed,0,'print never refreshes or mutates parent version');assert.equal(props.version,4);
   assert.equal(calls.filter(c=>c[0]==='get').length,0,'normal printing never loads history or a second PDF');
   assert(!text(mounted.toJSON()).includes('Riwayat terbit'),'no history table in normal post-delivery printing');
   const previousUrl=mounted.root.findByType('iframe').props.src,post=api.post;
   api.post=async()=>{throw {message:'Request failed with status code 409',response:{data:new Blob([JSON.stringify({message:'Stale saved version'})],{type:'application/json'})}};};
   await act(async()=>button('Cetak Bonrate').props.onClick());
   assert(text(mounted.toJSON()).includes('Stale saved version'),'blob API errors show server message');
   assert.equal(mounted.root.findByType('iframe').props.src,previousUrl,'failed print retains previous preview');
   assert.equal(revoked.length,created.length-1,'failed print does not revoke visible PDF');
   for(const failure of [Error('Network unavailable'),{message:'Print failed',response:{data:new Blob(['unreadable gateway response'],{type:'text/plain'})}}]){
    api.post=async()=>{throw failure;};await act(async()=>button('Cetak Bonrate').props.onClick());
    assert(text(mounted.toJSON()).includes(failure.message),'network and malformed blob failures retain readable fallback');
    assert.equal(button('Cetak Bonrate').props.disabled,false,'failed readonly print is safely retryable');
   }
   let resolvePrint,pendingCalls=0;
   api.post=()=>{pendingCalls++;return new Promise(resolve=>{resolvePrint=resolve;});};
   const issue=button('Cetak Bonrate').props.onClick;
   await act(async()=>{void issue();void issue();});
   assert.equal(pendingCalls,1,'rapid duplicate print activation makes one request');
   assert(button('Cetak Bonrate').props.disabled&&color().props.disabled,'pending request locks submit and color');
   await act(async()=>mounted.unmount());mounted=null;assert.deepEqual(revoked,created,'all URLs cleaned up on replace and unmount');
   await act(async()=>resolvePrint({data:new Blob(['late PDF'],{type:'application/pdf'})}));
   assert.equal(created.length,3,'late response after unmount cannot create a leaked URL');api.post=post;
  }finally{URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;}
 }
 const {DataTable}=await server.ssrLoadModule('/src/components/jpt/Workspace.jsx');
 for(const scope of ['bill','journey'])for(const language of ['id','en']){
  const {default:Manager}=await server.ssrLoadModule(scope==='bill'?'/src/pages/BL/BillDriverOperations.jsx':'/src/pages/Shipments/DriverOperations.jsx');
  for(const [extra,blocked] of [[{},false],[{payrollId:'payroll'},true],[{status:'SUBMITTED'},false],[{status:'VERIFIED'},false],[{status:'CANCELLED'},true],[{readonly:true},true]]){
   const work={id:'historical',number:'OLD-BON',recordingPolicy:'POST_DELIVERY',bonrateIssued:true,status:'DRAFT',items:[],deliveries:[],...extra};
   const data={version:9,works:[work],containers:[],bills:[],files:[],legacy:[],readOnly:extra.readonly};
   api.get=async url=>({data:url==='/journeys/driver-options'?{drivers:[],vehicles:[]}:structuredClone(data)});
   await act(async()=>{mounted=create(React.createElement(LanguageProvider,{initialLanguage:language},React.createElement(MemoryRouter,null,React.createElement(Manager,scope==='bill'?{bill:{id:'b',archived:extra.readonly}}:{journey:{id:'j',bills:[],archived:extra.readonly}}))));});
   const table=mounted.root.findAllByType(DataTable).find(n=>n.props.rows?.some(w=>w.id==='historical'));
   const actions=table.props.columns.find(c=>c.key==='actions').items;
   assert.equal(actions.find(a=>a.key==='edit').disabled(work),blocked,'issued work remains editable except retained status/payroll/readonly guards');
   const print=mounted.root.findAllByType('button').find(n=>text(n).trim()===(language==='en'?'Print Bonrate':'Cetak Bonrate'));
   assert(print,'both scopes use translated Cetak Bonrate row label');
   if(!blocked){await act(async()=>actions.find(a=>a.key==='edit').onClick(work));assert(mounted.root.findAllByType('form').length,'issued work opens actual edit form');}
   await act(async()=>mounted.unmount());mounted=null;
  }
 }
 console.log('PASS repeatable current-state Bonrate print in both scopes and four statuses: historical issued flag, all colors, raw PDF, no history/version/reload mutations, URL cleanup and bilingual issued-work edit guards');
}finally{if(mounted)await act(async()=>mounted.unmount());await server.close();ReactDOM.createPortal=portal;}
