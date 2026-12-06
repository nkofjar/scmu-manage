// Test-only boundary: fixture methods are writable; shared database calls fail closed.
const path=require('node:path');
const Module=require('node:module');
const fs=require('node:fs');
const key=require.resolve(path.resolve(__dirname,'../../backend/src/prisma.js'));
const blocked=()=>{throw new Error('Shared database access is forbidden during isolated tests');};
const prisma=new Proxy({$disconnect:async()=>{},$transaction:blocked},{get:(target,name)=>{
 if(!(name in target))target[name]=new Proxy({},{get:(model,method)=>method in model?model[method]:blocked});
 return target[name];
}});
require.cache[key]={id:key,filename:key,loaded:true,exports:prisma};
const environmentFile=file=>{
 let name=file;if(file instanceof URL)name=require('node:url').fileURLToPath(file);
 if(Buffer.isBuffer(name))name=name.toString();
 return typeof name==='string'&&/(?:^|[\\/])\.env(?:[.\\/]|$)/i.test(name);
};
for(const api of [fs,fs.promises])for(const name of ['readFile','readFileSync','open','openSync']){
 if(typeof api[name]!=='function')continue;
 const original=api[name];api[name]=function(file,...args){if(environmentFile(file))throw new Error('Environment file reads are forbidden');return original.call(this,file,...args);};
}
