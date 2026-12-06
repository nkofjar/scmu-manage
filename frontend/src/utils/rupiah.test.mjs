import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formatRupiah,parseRupiahInput,isRupiahAmount} from './rupiah.mjs';

test('IDR formatting and parsing preserve exact decimal strings without Number',()=>{
 for(const [raw,display] of [['1500000','Rp 1.500.000'],['57.23','Rp 57,23'],['0','Rp 0'],['9007199254740993.12','Rp 9.007.199.254.740.993,12'],['125.50','Rp 125,50'],['57.','Rp 57,'],['','']])assert.equal(formatRupiah(raw),display);
 for(const [input,raw] of [['Rp 1.500.0000','15000000'],['Rp 1.50.000','150000'],['1500000','1500000'],['57.23','57.23'],['1.500.000','1500000'],['Rp 1.500.000,25','1500000.25'],['1.500,20','1500.20'],['0,05','0.05'],['Rp 57,','57.'],['Rp ',''],['00057,23','57.23'],['9007199254740993.12','9007199254740993.12']])assert.equal(parseRupiahInput(input),raw,input);
 for(const input of ['-1','1e3','foo','1,234','12.3456','1,2,3','1.23.456'])assert.equal(parseRupiahInput(input),null,input);
 for(const raw of ['0','57.23','9007199254740993.12','57.'])assert(isRupiahAmount(raw));
 for(const raw of ['',null,'-1','NaN','1.234'])assert(!isRupiahAmount(raw));
});
