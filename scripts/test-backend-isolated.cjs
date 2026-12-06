// Run registered unit/contract suites without environment files or a shared database.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
function testFiles(pkg){
 return [...new Set(['pretest','test','test:documents','test:partner-source','test:bl-review'].map(name=>String(pkg.scripts[name]||'')).join(' ').match(/test\/[A-Za-z0-9_.-]+\.test\.js/g)||[])];
}
function testEnvironment(source,scratch){
 const env={...source,TMPDIR:scratch,TEMP:scratch,TMP:scratch};
 for(const name of ['DATABASE_URL','DELIVERY_PRICE_CATALOG_TEST_URL','NODE_OPTIONS'])delete env[name];
 return env;
}
function main(){
 const root=path.resolve(__dirname,'..'),backend=path.join(root,'backend');
 const pkg=JSON.parse(fs.readFileSync(path.join(backend,'package.json'),'utf8'));
 const files=testFiles(pkg);
 if(!files.length)throw new Error('No registered backend tests found');
 for(const file of files)if(!fs.existsSync(path.join(backend,file)))throw new Error('Registered test is missing: '+file);
 const fallback=process.platform==='win32'?path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'hermes','cache','scratch'):path.join(os.homedir(),'.cache','scmu-tests');
 const scratch=process.env.SCMU_TEST_SCRATCH||process.env.TMPDIR||fallback;
 fs.mkdirSync(scratch,{recursive:true});
 console.log('Running '+files.length+' registered backend files with shared database and environment-file access blocked.');
 const result=spawnSync(process.execPath,['--require',path.join(__dirname,'helpers','isolated-backend-preload.cjs'),'--test','--test-concurrency=2',...files],{cwd:backend,env:testEnvironment(process.env,scratch),stdio:'inherit'});
 if(result.error)throw result.error;
 process.exitCode=result.status===null?1:result.status;
}
module.exports={testFiles,testEnvironment};
if(require.main===module)main();
