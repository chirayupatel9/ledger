import test from 'node:test';
import assert from 'node:assert/strict';
import {taxEstimate,scenarioRates,startMonth,profileYear,taxYearOf} from '../packages/domain/tax-profile.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

const r=rupees=>Math.round(rupees*100);
// The handoff case: 200 hours a month at $45 and ₹95 per dollar from May, ₹4L of expenses.
const handoff=(extra={})=>({year:2026,regime:'new',method:'actual',...extra,scenario:{fromMonth:'2026-05',hoursPerMonth:20000,centsPerHour:4500,rateE4:950000,expensesPaise:r(400000),...extra.scenario}});
const today='2026-12-08';

test('the estimate for the handoff case: tax, the next instalment and the warnings',()=>{
 const e=taxEstimate(handoff(),{today});
 assert.equal(e.ready,true);
 assert.deepEqual([e.projection.receipts,e.regimes.new.taxableIncome,e.tax],[r(9405000),r(9005000),r(2610040)]);
 assert.deepEqual(e.schedule.next,{date:'2026-12-15',percent:75,due:r(1957530),paid:0,toPay:r(1957530),daysLeft:7});
 assert.deepEqual(e.thresholds.map(t=>t.level),['approaching','approaching']);
});

test('a raise applies from its date, never before',()=>{
 const e=taxEstimate(handoff({scenario:{raise:{centsPerHour:5500,from:'2027-01-01'}}}),{today});
 assert.deepEqual(e.projection.months.slice(6,9).map(m=>[m.month,m.centsPerHour]),[['2026-11',4500],['2026-12',4500],['2027-01',5500]]);
 assert.deepEqual([e.projection.receipts,e.regimes.new.taxableIncome,e.tax],[r(9975000),r(9575000),r(2805660)],'8 months at $45 and 3 at $55');
 assert.deepEqual(scenarioRates({centsPerHour:4500,raise:{centsPerHour:5500}}),[{effectiveFrom:'0000-01-01',centsPerHour:4500}],'a raise without a date is ignored');
});

test('old regime: deductions are capped, and the filing regime decides the tax and instalments',()=>{
 const e=taxEstimate(handoff({regime:'old',oldRegime:{c80:r(200000)}}),{today});
 assert.deepEqual([e.regimes.old.taxableIncome,e.regimes.old.total,e.regimes.new.total],[r(8855000),r(2824540),r(2610040)]);
 assert.equal(e.tax,r(2824540));assert.equal(e.schedule.instalments[3].due,r(2824540));
});

test('presumptive above ₹75L falls back to actual profit and says why',()=>{
 const e=taxEstimate(handoff({method:'presumptive'}),{today});
 assert.equal(e.method,'actual');assert.match(e.fallback,/presumptive limit/);assert.equal(e.tax,r(2610040));
 const small=taxEstimate(handoff({method:'presumptive',scenario:{hoursPerMonth:5000}}),{today});
 assert.deepEqual([small.method,small.fallback,small.regimes.new.taxableIncome],['presumptive',null,r(1175630)],'₹23,51,250 of receipts: half, ₹11,75,625, is taxed after rounding to ₹10');
});

test('missing inputs, the default month and the year',()=>{
 assert.deepEqual(taxEstimate({},{today}),{ready:false,year:2026,missing:['hours a month','hourly rate','exchange rate']});
 assert.deepEqual(taxEstimate({year:2025},{today}),{ready:false,year:null,missing:[]});
 assert.equal(startMonth({},2026,today),'2026-12','this month when it is inside the year');
 assert.equal(startMonth({},2026,'2027-05-01'),'2026-04');
 assert.deepEqual([taxYearOf('2027-03-31'),taxYearOf('2027-04-01'),profileYear(null,'2027-04-01')],[2026,2027,null]);
});

const ledger=taxProfile=>({schemaVersion:2,accounts:[],transactions:[],statements:[],rules:[],...(taxProfile!==undefined?{taxProfile}:{})});
test('server validation keeps known tax assumptions and drops anything else',()=>{
 assert.equal('taxProfile' in validateLedger(ledger()),false);
 const p=handoff({regime:'old',oldRegime:{c80:r(150000),pan:'ABCDE1234F'},pan:'ABCDE1234F',scenario:{raise:{centsPerHour:5500,from:'2027-01-01',note:'x'},bank:'1234'}});
 assert.deepEqual(validateLedger(ledger(p)).taxProfile,{year:2026,regime:'old',method:'actual',scenario:{fromMonth:'2026-05',hoursPerMonth:20000,centsPerHour:4500,rateE4:950000,expensesPaise:r(400000),raise:{centsPerHour:5500,from:'2027-01-01'}},oldRegime:{c80:r(150000)}},'unknown fields such as a PAN are never stored');
 for(const bad of [{regime:'flat'},{method:'guess'},{year:2025},{scenario:{fromMonth:'2027-04'}},{scenario:{fromMonth:'2026-13'}},{scenario:{hoursPerMonth:-1}},{scenario:{centsPerHour:45.5}},{scenario:{rateE4:'95'}},
  {scenario:{raise:{centsPerHour:5500,from:'2027-04-01'}}},{scenario:{raise:{centsPerHour:0,from:'2027-01-01'}}},{scenario:[]},{oldRegime:{c80:-5}},'new',[]])
  assert.throws(()=>validateLedger(ledger(bad)),/Invalid|no tax rules/,JSON.stringify(bad));
});
