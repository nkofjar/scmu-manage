const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
test('retained Bonrate services do not load the retired director subsystem for hashes',()=>{
 for(const name of ['driverOperations','blOperationalCosts'])assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../src/services',name+'.js'),'utf8'),/require\(['"]\.\/director['"]\)/);
});
test('canonical digest preserves historical nested, array and JSON omission semantics',()=>{
 const {canonical,digest}=require('../src/services/canonicalDigest');
 const value={z:[{b:2,a:1},null],a:{y:undefined,x:'text'},missing:undefined};
 const expected='{"a":{"x":"text"},"z":[{"a":1,"b":2},null]}';
 assert.equal(canonical(value),expected);assert.equal(digest(value),crypto.createHash('sha256').update(expected).digest('hex'));
 assert.equal(digest({b:2,a:1}),digest({a:1,b:2}));assert.notEqual(digest([1,2]),digest([2,1]));
});
