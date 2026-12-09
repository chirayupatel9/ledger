import test from 'node:test';
import assert from 'node:assert/strict';
import {taxEstimate,scenarioRates,startMonth,profileYear,taxYearOf,paymentSuggestions,yearPayments,paymentYear,yearTurn,nextYearProfile} from '../packages/domain/tax-profile.js';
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
 assert.deepEqual([taxYearOf('2027-03-31'),taxYearOf('2027-04-01'),profileYear(null,'2027-04-01')],[2026,2027,2026],'after March, with no rules for 2027-28 yet, the page stays on 2026-27');
});

test('a year that has ended: the page says so, and offers the next year once Ledger has its rules',()=>{
 const two=[2026,2027];
 assert.equal(yearTurn(2026,'2027-03-31'),null,'31 March is still the year');
 assert.deepEqual(yearTurn(2026,'2027-04-01'),{ended:2026,next:null},'no rules for 2027-28 yet');
 assert.deepEqual(yearTurn(2026,'2027-04-01',two),{ended:2026,next:2027});
 assert.deepEqual([profileYear({year:2026},'2027-06-01',two),profileYear({},'2027-06-01',two),profileYear({year:2025},'2027-06-01',two)],[2026,2027,null],'a saved year stays until you move on');
 assert.equal(yearTurn(2027,'2027-06-01',two),null);
 const old={year:2026,regime:'new',method:'actual',notPayments:['t3'],oldRegime:{c80:r(150000)},openingWdv:{computers:r(50000)},
  scenario:{fromMonth:'2026-05',hoursPerMonth:20000,centsPerHour:4500,rateE4:950000,expensesPaise:r(400000),receiptsYtdPaise:r(100000),raise:{centsPerHour:5500,from:'2027-01-01'}}};
 assert.deepEqual(nextYearProfile(old,{year:2027,closing:{computers:r(174000),furniture:0}}),{regime:'new',method:'actual',notPayments:['t3'],year:2027,
  scenario:{hoursPerMonth:20000,centsPerHour:5500,rateE4:950000,expensesPaise:r(400000)},openingWdv:{computers:r(174000)}},'the raised $55 becomes the rate; the start month, receipts so far and deductions stay with 2026-27');
 assert.deepEqual(nextYearProfile({year:2026},{year:2027,closing:{}}),{year:2027});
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

// Tax paid from the bank: synthetic debits added from a phone message (no statement needed).
const account={id:'a',name:'HDFC Savings',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false};
const debit=(id,date,description,rupees,category='Taxes')=>({id,date,description,amount:r(-rupees),account:account.name,accountId:'a',category,type:rupees<0?'Income':'Expense',source:'message'});
const bank=[debit('t1','2026-06-10','ITNS 280 ADVANCE TAX CHALLAN 0510308',330000),debit('t2','2026-09-15','TIN NSDL INCOME TAX ADVANCE',600000),debit('t3','2026-11-20','SELF ASSESSMENT TAX ITNS 280',100000),
 debit('t4','2026-10-05','GST PAYMENT CBIC',18000),debit('t5','2026-03-10','ADVANCE TAX FY 25-26',50000),debit('t6','2026-12-01','PROPERTY TAX',9000),{...debit('t7','2026-08-01','INCOME TAX REFUND',-12000),category:'Other income',type:'Income'}];

test('payment suggestions: income tax debits this year, not yet recorded and not dismissed',()=>{
 const state={transactions:bank,taxPayments:[{id:'p1',paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance',transactionId:'t1'}],taxProfile:{notPayments:['t3']}};
 assert.deepEqual(paymentSuggestions(state,{year:2026}).map(f=>[f.transaction.id,f.paidOn,f.amountPaise,f.kind]),[['t2','2026-09-15',r(600000),'advance']],'GST, property tax, a refund, last year and linked or dismissed debits are left out');
 assert.deepEqual(paymentSuggestions({transactions:bank},{year:2026}).map(f=>[f.transaction.id,f.kind]),[['t1','advance'],['t2','advance'],['t3','self-assessment']]);
});

test('recorded advance tax gives paid, shortfall, interest and what is left for the next date',()=>{
 const payments=[{id:'p2',paidOn:'2026-09-15',amountPaise:r(600000),kind:'advance'},{id:'p1',paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance'},{id:'p3',paidOn:'2026-11-20',amountPaise:r(100000),kind:'self-assessment'},{id:'p4',paidOn:'2027-04-02',amountPaise:r(1),kind:'advance'}];
 assert.deepEqual(yearPayments(payments,2026).map(p=>p.id),['p1','p2','p3'],'oldest first, inside the year');
 const s=taxEstimate(handoff(),{today,payments}).schedule;
 assert.deepEqual(s.instalments.slice(0,2).map(i=>[i.paid/100,i.shortfall/100,i.status,i.interest/100]),[[330000,61506,'short',0],[930000,244518,'short',7335]],'June is above the 12% safe harbour; September is below 36%');
 assert.deepEqual(s.next,{date:'2026-12-15',percent:75,due:r(1957530),paid:r(930000),toPay:r(1027530),daysLeft:7},'self-assessment tax does not count towards the instalments');
});

test('self-assessment tax paid after 31 March counts for the year it is for',()=>{
 const july=debit('t8','2027-07-20','SELF ASSESSMENT TAX ITNS 280 AY 27-28',200000),april=debit('t9','2027-04-10','ADVANCE TAX FY 27-28',50000),late=debit('t10','2028-01-05','SELF ASSESSMENT TAX',1000);
 const found=paymentSuggestions({transactions:[...bank,july,april,late]},{year:2026});
 assert.deepEqual(found.map(f=>[f.transaction.id,f.kind,f.forYear]),[['t1','advance',undefined],['t2','advance',undefined],['t3','self-assessment',2026],['t8','self-assessment',2026]],'next year’s advance tax and self-assessment after December are left out');
 const payments=[{id:'s1',paidOn:'2027-07-20',amountPaise:r(200000),kind:'self-assessment',forYear:2026},{id:'s2',paidOn:'2027-07-21',amountPaise:r(1000),kind:'self-assessment'},{id:'a1',paidOn:'2026-09-15',amountPaise:r(600000),kind:'advance'}];
 assert.deepEqual(yearPayments(payments,2026).map(p=>p.id),['a1','s1'],'s2 has no year of its own, so it counts for 2027-28');
 assert.deepEqual(payments.map(paymentYear),[2026,2027,2026]);
 assert.equal(taxEstimate(handoff(),{today:'2027-07-25',payments}).schedule.paid,r(600000),'self-assessment tax never counts as advance tax');
 const v=validateLedger(withPayments([pay('s1',{paidOn:'2027-07-20',kind:'self-assessment',forYear:2026}),pay('s2',{paidOn:'2026-11-20',kind:'self-assessment',forYear:2026})]));
 assert.deepEqual(v.taxPayments.map(p=>p.forYear),[2026,2026]);
 for(const bad of [pay('x',{forYear:2026}),pay('x',{kind:'self-assessment',paidOn:'2028-04-01',forYear:2026}),pay('x',{kind:'self-assessment',paidOn:'2026-03-31',forYear:2026}),pay('x',{kind:'self-assessment',forYear:'2026'})])
  assert.throws(()=>validateLedger(withPayments([bad])),/tax payment year/,JSON.stringify(bad));
});

test('default interest (234B): 1% a month from April while advance tax is under 90%, less self-assessment as paid',()=>{
 // Tax ₹26,10,040; ₹9,30,000 of advance tax (36%), so ₹16,80,040 is unpaid: 1% of ₹16,80,000 is ₹16,800 a month.
 const advance=[{id:'p1',paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance'},{id:'p2',paidOn:'2026-09-15',amountPaise:r(600000),kind:'advance'}];
 const d=(on,extra=[])=>taxEstimate(handoff(),{today:on,payments:[...advance,...extra]}).schedule.defaultInterest;
 assert.deepEqual(d('2026-12-08'),{applies:true,unpaid:r(1680040),perMonth:r(16800),months:0,amount:0},'before April: nothing yet, ₹16,800 a month if it stays unpaid');
 assert.deepEqual(d('2027-07-25'),{applies:true,unpaid:r(1680040),perMonth:r(16800),months:4,amount:r(67200)},'April to July');
 const self=amount=>({id:'s1',paidOn:'2027-07-20',amountPaise:r(amount),kind:'self-assessment',forYear:2026});
 assert.deepEqual([d('2027-07-25',[self(200000)]).amount,d('2027-08-10',[self(200000)]).amount,d('2027-08-10',[self(200000)]).perMonth],[r(67200),r(82000),r(14800)],'July still on the full amount; August on ₹14,80,000');
 const all={...self(1680040),paidOn:'2027-05-10'};
 assert.deepEqual(d('2027-09-01',[all]),{applies:true,unpaid:0,perMonth:0,months:2,amount:r(33600)},'paid in full in May: April and May only');
 assert.deepEqual(d('2027-07-25',[{id:'p3',paidOn:'2027-03-10',amountPaise:r(1420000),kind:'advance'}]),{applies:false,unpaid:0,perMonth:0,months:0,amount:0},'₹23,50,000 by March is over 90%: no default interest');
});

const withPayments=(taxPayments,extra={})=>({...ledger(),accounts:[account],transactions:bank,taxPayments,...extra});
const pay=(id,extra={})=>({id,paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance',...extra});
test('server validation of tax payments: fields, challan references, links and dismissals',()=>{
 const v=validateLedger(withPayments([pay('p1',{challanRef:'0510308-10062026-00042',transactionId:'t1',note:'x'}),pay('p2',{transactionId:'t1'}),pay('p3',{transactionId:'gone'}),pay('p4',{transactionId:'t7'})]));
 assert.deepEqual(v.taxPayments,[{id:'p1',paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance',challanRef:'0510308-10062026-00042',transactionId:'t1'},...['p2','p3','p4'].map(id=>({id,paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance'}))],'unknown fields dropped; a second link to the same debit, a deleted one and a credit lose their link');
 assert.equal('taxPayments' in validateLedger(withPayments([])),false);
 for(const bad of [[pay('p1',{kind:'refund'})],[pay('p1',{amountPaise:0})],[pay('p1',{amountPaise:1.5})],[pay('p1',{paidOn:'2026-02-30'})],[pay('p1'),pay('p1')],[pay('p1',{challanRef:'ABCDE1234F'})],[pay('p1',{challanRef:'ref abcde1234f'})],[pay('p1',{challanRef:'has space'})],[pay('p1',{transactionId:'bad id!'})],Array.from({length:201},(_,i)=>pay('p'+i))])
  assert.throws(()=>validateLedger(withPayments(bad)),/tax payment|challan|200/i,JSON.stringify(bad[0]));
 assert.deepEqual(validateLedger(withPayments(undefined,{taxProfile:{notPayments:['t3']}})).taxProfile,{notPayments:['t3']});
 for(const notPayments of [['t3','t3'],['bad id!'],'t3'])assert.throws(()=>validateLedger(withPayments(undefined,{taxProfile:{notPayments}})),/Invalid tax assumptions/);
});
