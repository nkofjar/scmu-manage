import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const root=new URL('../frontend/',import.meta.url);
const read=name=>JSON.parse(readFileSync(new URL(name,root),'utf8'));
test('retired analytics chart library is absent from manifest and lock root',()=>{
 for(const pkg of [read('package.json'),read('package-lock.json').packages['']])assert.equal(pkg.dependencies.recharts,undefined,'Recharts belongs only to the removed analytics dashboard');
});
test('retained source does not import removed chart packages',()=>{
 const walk=url=>readdirSync(url,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(new URL(entry.name+'/',url)):[new URL(entry.name,url)]);
 for(const file of walk(new URL('src/',root)).filter(url=>/\.(?:jsx?|mjs)$/.test(url.pathname)))assert.doesNotMatch(readFileSync(file,'utf8'),/(?:from\s*|require\s*\()['"]recharts(?:\/|['"])/,file.pathname);
});
