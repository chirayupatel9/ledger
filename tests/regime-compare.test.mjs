import test from 'node:test';
import assert from 'node:assert/strict';
import {deductionSuggestions,breakEven} from '../packages/domain/tax-profile.js';
import {compareRegimes} from '../packages/domain/income-tax.js';

const r=n=>Math.round(n*100);
const pay=(id,date,description,rupees,extra={})=>({id,date,description,amount:-r(rupees),account:'A',accountId:'a',category:'Investments',type:'Expense',source:'message',...extra});

test('old-regime deductions from tagged payments in the year',()=>{
 const state={transactions:[pay('a','2026-06-01','PPF DEPOSIT',100000),pay('b','2026-09-01','ELSS SIP',80000),pay('c','2026-07-01','NPS NSDL CRA',50000),pay('d','2026-08-01','NIVA BUPA HEALTH',22000,{category:'Insurance'}),
  pay('e','2026-03-01','PPF DEPOSIT',50000),pay('f','2026-10-01','SCHOOL FEES',40000,{category:'Education',taxTag:'none'})]};
 assert.deepEqual(deductionSuggestions(state,{year:2026}),{c80:r(180000),ccd1b80:r(50000),d80:r(22000)},'uncapped (the comparison caps 80C at ₹1.5L); last year’s and untagged payments left out');
 assert.deepEqual(deductionSuggestions({},{year:2026}),{});
});

test('how much more the old regime needs in deductions to match the new',()=>{
 const income=r(9005000),deductions={c80:r(150000),d80:r(25000),ccd1b80:r(50000)};
 const base=compareRegimes({income,deductions,year:2026});
 assert.deepEqual([base.new.total,base.old.total],[r(2610040),r(2798800)],'₹87,80,000 taxable under the old regime: ₹24,46,500 on slabs, 10% surcharge, 4% cess');
 const need=breakEven({income,deductions,year:2026});
 assert.equal(need,r(549976));
 const at=extra=>compareRegimes({income,deductions:{...deductions,other:extra},year:2026});
 assert.ok(at(need).old.total<=at(need).new.total,'enough');assert.ok(at(need-100).old.total>at(need-100).new.total,'a rupee less is not');
 assert.equal(breakEven({income:r(500000),deductions:{c80:r(150000)},year:2026}),0,'₹3.5L taxable: nil under both');
 assert.equal(breakEven({income:r(1300000),year:2026}),r(487476),'₹13L: new ₹78,000; old reaches ₹78,000 at about ₹8,12,500 taxable (₹12,500 + 20% of ₹3,12,500, plus cess), and the ₹10 rounding of income and tax lets ₹8,12,524 through');
});
