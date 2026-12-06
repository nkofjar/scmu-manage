import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import path from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url)),require=createRequire(new URL('../frontend/package.json',import.meta.url)),{parse}=require('@babel/parser');
const src=path.join(root,'frontend/src'),output=path.join(process.env.TMPDIR,'table-coverage.json');

const exceptions={
 'pages/BL/RateSnapshot.jsx':'Fixed historical RB/RK rate-snapshot calculation matrix retained by mounted legacy bonrate history, not a record list.',
 'pages/BL/PartnerPackingSummary.jsx':'Source transcription/review matrix paired with editor and printable summary.',
 'pages/BL/PackingHeaderCreator.jsx':'Print/export document review matrix; full document must remain visible.',
 'pages/BL/PackingImport.jsx':'Import mapping/review matrix, not an application list.',
 'pages/BL/DocumentBatch.jsx':'Upload batch review matrix, not an application record list.',
 'pages/BL/InternalPackingCreator.jsx':'Packing output/inspection review matrix.',
 'pages/BL/PackingRecapCreator.jsx':'Packing print/export review matrix.',
};
const serverFiles=new Set(['pages/Fleet/FleetDrivers.jsx','pages/Users/UserManagement.jsx','pages/Shipments/Journeys.jsx','pages/Shipments/JourneyPackingOverview.jsx','pages/BL/BLRegister.jsx','pages/BL/BLWorkspace.jsx','pages/Masters/TransportCatalog.jsx']);
const graph=new Map();
const walkAST=(node,visit)=>{if(!node||typeof node!=='object')return;visit(node);for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(child=>walkAST(child,visit));else if(value&&typeof value==='object'&&typeof value.type==='string')walkAST(value,visit);}};
async function trace(full){
 if(graph.has(full))return;
 const source=await readFile(full,'utf8'),ast=parse(source,{sourceType:'module',plugins:['jsx']});graph.set(full,{source,ast});
 const imports=[];walkAST(ast,node=>{if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source)imports.push(node.source.value);if(node.type==='CallExpression'&&node.callee?.type==='Import'&&node.arguments[0]?.type==='StringLiteral')imports.push(node.arguments[0].value);});
 for(const specifier of imports){
  if(!specifier.startsWith('.'))continue;
  const target=path.resolve(path.dirname(full),specifier);
  if(path.extname(target)&&!['.jsx','.js','.mjs'].includes(path.extname(target)))continue;
  let resolved;
  for(const candidate of [target,...['.jsx','.js','.mjs','/index.jsx','/index.js','/index.mjs'].map(ext=>target+ext)]){try{if((await stat(candidate)).isFile()){resolved=candidate;break;}}catch(error){if(error.code!=='ENOENT'&&error.code!=='ENOTDIR')throw error;}}
  assert(resolved,`${path.relative(src,full)} has an unresolved active import: ${specifier}`);
  await trace(resolved);
 }
}
await trace(path.join(src,'main.jsx'));
for(const file of ['App.jsx','pages/Shipments/Journeys.jsx','pages/Fleet/FleetDrivers.jsx','pages/Masters/DeliveryRoutes.jsx','pages/BL/BillDriverOperations.jsx','pages/BL/JPTTariffs.jsx'])assert(graph.has(path.join(src,file)),`${file} must remain reachable from main.jsx`);
const rows=[],printTemplates=[];
function scan(){for(const [full,{source,ast}] of graph){if(!full.endsWith('.jsx'))continue;
 const file=path.relative(src,full).replaceAll('\\','/');
 const walk=node=>{if(!node||typeof node!=='object')return;
  if(node.type==='TemplateElement'&&node.value.raw.includes('<table'))printTemplates.push({file,line:node.loc.start.line,classification:'print-template',reason:'HTML output inside template string, outside application DOM.'});
  if(node.type==='JSXOpeningElement'&&['table','DataTable'].includes(node.name?.name)){
   const native=node.name.name==='table',attrs=Object.fromEntries(node.attributes.filter(a=>a.type==='JSXAttribute').map(a=>[a.name.name,a.value?source.slice(a.value.start,a.value.end):true])),at=node.loc.start.line;
   let classification=native?'native-list':'shared-local-complete',reason=native?'Existing shared Pagination footer.':'Complete detail/aggregate response or stored array; DataTable supplies shared Pagination.';
   if(file==='components/jpt/Workspace.jsx'){classification='shared-renderer';reason='Reusable native table plus shared Pagination, local complete or explicit server policy.';}
   else if(file==='pages/BL/JPTTariffs.jsx'){classification='complete-catalog';reason='Full unbounded /jpt-tariffs response; default shared pagination, search reset and right-aligned create toolbar verified bilingually at desktop/mobile.';}
   else if(exceptions[file]){classification='review-or-calculation-exception';reason=exceptions[file];}
   else if(file==='pages/BL/VoyagePacking.jsx'){
    if(String(attrs.rows).includes('g.rows')){classification='review-or-calculation-exception';reason='Final grouped print document preview.';}else {classification='server';reason='Server total, page, limit 10/25/50 and selection preserved across pages.';}
   }else if(file==='pages/Dashboard.jsx'){
    if(String(attrs.rows).includes('recent.rows')){classification='server';reason='Dedicated paged /journeys endpoint, not dashboard recent subset.';}
    else if(String(attrs.rows).includes('recentRegisters')){classification='bounded-preview-exception';reason='Legacy unused overview receives only five newest B/L preview rows; full register linked above. Not advertised as all records.';}
   }else if(file==='pages/Masters/OperatingCosts.jsx'){classification='complete-catalog';reason='Unbounded /jpt-tariffs plus every operating-cost-type server page read before joining/searching/local pagination.';}
   else if(attrs.pagination&&String(attrs.pagination)!=='{false}'){classification='server';reason='Explicit server pagination object preserves backend total; no second local slice.';}
   else if(serverFiles.has(file)&&attrs.paginationKey){classification='shared-local-complete';reason='Full job/detail arrays, local shared Pagination with URL scope.';}
   if(classification==='native-list')assert(source.includes('<Pagination '),`${file}:${at} lacks shared native-table footer`);
   rows.push({file,line:at,kind:native?'native':'DataTable',classification,reason,rows:attrs.rows||null,pagination:attrs.pagination||'default',toolbar:source.includes('<TableToolbar')});
   if(!exceptions[file])assert(attrs.pagination!=='{false}',`${file}:${at} disables list pagination`);
  }
  for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object'&&typeof value.type==='string')walk(value);}
 };walk(ast);
}}
scan();
const byClass=Object.fromEntries([...new Set(rows.map(r=>r.classification))].sort().map(key=>[key,rows.filter(r=>r.classification===key).length]));
const report={scope:'All JSX DOM tables reachable through the actual main.jsx → App import graph; template-string print tables classified separately. Unresolved active imports fail closed. No env files, live API or database access.',entrypoint:'main.jsx',reachableModules:graph.size,counts:{jsxTables:rows.length,native:rows.filter(r=>r.kind==='native').length,DataTable:rows.filter(r=>r.kind==='DataTable').length,printTemplateSegments:printTemplates.length,byClass},policy:{toolbar:'TableToolbar: search/filter children left, existing primary create action in action prop right; wraps on mobile. Never add write actions to read-only summaries.',pagination:'Server lists use usePagedResource or explicit server:true and backend total. Complete nested arrays use default DataTable Pagination. Joins may opt into useResource(url,true) complete read before local pagination. Print/review/calculation matrices are exceptions.',sizes:[10,25,50]},tables:rows,printTemplates};
await mkdir(path.dirname(output),{recursive:true});await writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify({output,counts:report.counts},null,2));
