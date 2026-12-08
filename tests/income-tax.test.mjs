import test from 'node:test';
import assert from 'node:assert/strict';
import {computeTax,businessProfit,thresholds,advanceTaxSchedule,rateOn,project,compareRegimes,slabTax} from '../packages/domain/income-tax.js';
import {taxRules,rulesFor,taxYears} from '../packages/domain/tax-rules.js';

// Rupees to paise, so expected figures read as they would on a computation sheet.
const r=rupees=>Math.round(rupees*100);
const total=(rupees,regime='new')=>computeTax({taxableIncome:r(rupees),regime}).total/100;

test('new regime, tax year 2026-27: slabs, the 87A rebate and its marginal relief',()=>{
 assert.equal(total(400000),0);
 assert.equal(slabTax(r(1200000),rulesFor(2026).regimes.new.slabs).tax,r(60000));
 const at12=computeTax({taxableIncome:r(1200000)});assert.deepEqual([at12.slabTax,at12.rebate,at12.total],[r(60000),r(60000),0],'₹12L: the full rebate');
 const above=computeTax({taxableIncome:r(1210000)});
 assert.deepEqual([above.slabTax,above.slabTax-above.rebate,above.cess,above.total],[r(61500),r(10000),r(400),r(10400)],'₹12.1L: tax is capped at the ₹10,000 above ₹12L');
 assert.equal(total(1300000),78000,'₹13L: ₹75,000 slab tax is below the ₹1L excess, so the full tax applies');
});

test('surcharge and its marginal relief at ₹50L and ₹1Cr, and cess',()=>{
 const t=computeTax({taxableIncome:r(5010000)});
 assert.deepEqual([t.slabTax,t.surchargePercent,t.surcharge,t.surchargeRelief,t.cess,t.total],[r(1083000),10,r(108300),r(101300),r(43600),r(1133600)]);
 assert.equal(total(5000000),1123200,'exactly ₹50L has no surcharge');
 const c=computeTax({taxableIncome:r(10100000)});
 assert.deepEqual([c.slabTax,c.surchargePercent,c.surcharge,c.surchargeRelief,c.total],[r(2610000),15,r(391500),r(63500),r(3055520)]);
 assert.equal(computeTax({taxableIncome:r(11100000)}).surchargeRelief,0,'far enough past ₹1Cr, no relief');
 // Tax never jumps by more than the income added across a threshold.
 for(const step of [1200000,5000000,10000000,20000000])assert.ok(total(step+10)-total(step)<=10+1,`no cliff at ₹${step}`);
});

test('the handoff’s three cases: ₹90L, ₹99L and ₹1.11Cr of profit',()=>{
 for(const [profit,tax,slab,surcharge,cess] of [[9000000,2608320,2280000,228000,100320],[9900000,2917200,2550000,255000,112200],[11100000,3480360,2910000,436500,133860]]){
  const t=computeTax({taxableIncome:r(profit)});assert.deepEqual([t.slabTax,t.surcharge,t.cess,t.total],[r(slab),r(surcharge),r(cess),r(tax)],`₹${profit}`);
 }
});

test('income and tax are rounded to the nearest ₹10',()=>{
 assert.equal(computeTax({taxableIncome:r(900004.99)}).taxableIncome,r(900000));
 assert.equal(computeTax({taxableIncome:r(900005)}).taxableIncome,r(900010));
 assert.equal(computeTax({taxableIncome:r(-5000)}).total,0,'a loss pays no tax');
 assert.equal(computeTax({taxableIncome:r(9005000)}).total,r(2610040),'₹26,10,036 rounds to ₹26,10,040');
});

test('old regime: slabs, the ₹12,500 rebate without marginal relief, and the comparison',()=>{
 assert.equal(total(500000,'old'),0);
 assert.equal(total(510000,'old'),15080,'₹14,500 + cess; no marginal relief in the old regime');
 const c=compareRegimes({income:r(9000000),deductions:{c80:r(200000),d80:r(25000),ccd1b80:r(50000)}});
 assert.deepEqual(c.old.deductions.map(d=>[d.label,d.allowed/100]),[['80C',150000],['80CCD(1B)',50000],['80D',25000]],'80C is capped at ₹1.5L');
 assert.deepEqual([c.old.taxableIncome,c.old.total,c.new.total,c.better,c.saving],[r(8775000),r(2797080),r(2608320),'new',r(188760)]);
 assert.equal(compareRegimes({income:r(1500000),deductions:{c80:r(150000),other:r(400000)}}).better,'old','large deductions can favour the old regime');
 assert.throws(()=>computeTax({taxableIncome:1,regime:'other'}),/Unknown regime/);
});

test('profit: actual method, and the presumptive limits',()=>{
 assert.deepEqual(businessProfit({receipts:r(9400000),expenses:r(400000),depreciation:r(50000)}),{method:'actual',eligible:true,profit:r(8950000)});
 assert.equal(businessProfit({receipts:r(100000),expenses:r(150000)}).profit,r(-50000),'a loss stays negative');
 assert.deepEqual(businessProfit({receipts:r(7000000),method:'presumptive'}),{method:'presumptive',eligible:true,profit:r(3500000)});
 assert.equal(businessProfit({receipts:r(7500000),method:'presumptive'}).eligible,true,'₹75L exactly is within the limit');
 const over=businessProfit({receipts:r(7500100),method:'presumptive'});assert.equal(over.eligible,false);assert.match(over.reason,/75,00,000/);
 assert.deepEqual(businessProfit({receipts:r(1000000),cashReceipts:r(60000),method:'presumptive'}),{method:'presumptive',eligible:true,profit:r(500000)},'more than 5% in cash: still presumptive up to ₹50L');
 const cash=businessProfit({receipts:r(6000000),cashReceipts:r(600000),method:'presumptive'});
 assert.equal(cash.eligible,false,'₹60L with 10% in cash is above the ₹50L limit');assert.match(cash.reason,/₹50,00,000, the presumptive limit when cash is over 5%/);
 assert.equal(businessProfit({receipts:r(6000000),cashReceipts:r(300000),method:'presumptive'}).eligible,true,'₹60L with 5% in cash: the ₹75L limit');
});

test('threshold warnings at ₹50L (audit) and ₹75L (presumptive)',()=>{
 const level=(ytd,projected)=>thresholds({receiptsYtd:r(ytd),projectedReceipts:r(projected)}).map(t=>t.level);
 assert.deepEqual(level(2000000,3000000),['ok','ok']);
 assert.deepEqual(level(4000000,4000000),['approaching','ok'],'80% of ₹50L used');
 assert.deepEqual(level(3000000,9400000),['approaching','approaching'],'projected to cross both');
 assert.deepEqual(level(6000000,9400000),['crossed','approaching']);
 assert.deepEqual(level(9400000,9400000),['crossed','crossed']);
 assert.equal(thresholds({receiptsYtd:r(6000000)})[1].remaining,r(1500000));
});

test('advance tax: 15/45/75/100% by 15 Jun, Sep, Dec and Mar, the shortfall, and deferral interest',()=>{
 const tax=r(2608320),s=advanceTaxSchedule({tax,today:'2026-12-08'});
 assert.deepEqual(s.instalments.map(i=>[i.date,i.due/100,i.status]),[['2026-06-15',391248,'short'],['2026-09-15',1173744,'short'],['2026-12-15',1956240,'upcoming'],['2027-03-15',2608320,'upcoming']]);
 assert.deepEqual(s.next,{date:'2026-12-15',percent:75,due:r(1956240),paid:0,toPay:r(1956240),daysLeft:7});
 assert.equal(s.interest,r(11736+35211),'1% × 3 months on ₹3,91,200 and on ₹11,73,700');
 const paid=advanceTaxSchedule({tax,today:'2026-12-08',payments:[{date:'2026-06-10',amount:r(330000)},{date:'2026-09-15',amount:r(600000)},{date:'2027-04-02',amount:r(1)}]});
 assert.deepEqual(paid.instalments.slice(0,2).map(i=>[i.paid/100,i.shortfall/100,i.interest/100]),[[330000,61248,0],[930000,243744,7311]],'≥12% by June is safe; September is short of 36% too, so interest on ₹2,43,700');
 assert.equal(paid.next.toPay,r(1956240-930000),'a payment after the year ends does not count');
 assert.equal(advanceTaxSchedule({tax:r(2608320),payments:[{date:'2026-06-01',amount:r(2608320)}],today:'2027-03-20'}).instalments.every(i=>i.status==='paid'),true);
 const small=advanceTaxSchedule({tax:r(9990),today:'2026-05-01'});assert.equal(small.required,false);assert.equal(small.next,null);
 assert.equal(advanceTaxSchedule({tax:r(50000),tds:r(45000),today:'2026-05-01'}).required,false,'TDS brings it under ₹10,000');
});

test('rate history is not retroactive, and the projection uses each month’s rate',()=>{
 const rates=[{effectiveFrom:'2025-11-01',centsPerHour:4500},{effectiveFrom:'2027-01-15',centsPerHour:5500}];
 assert.equal(rateOn(rates,'2026-12-31'),4500);assert.equal(rateOn(rates,'2027-01-15'),5500);assert.equal(rateOn(rates,'2025-10-31'),null);
 const p=project({fromMonth:'2026-05',hoursPerMonth:200,rates,rateE4:950000,expenses:r(400000)});
 assert.equal(p.months.length,11);
 assert.deepEqual(p.months.slice(7,10).map(m=>[m.month,m.centsPerHour]),[['2026-12',4500],['2027-01',4500],['2027-02',5500]],'a raise from 15 Jan starts with February’s hours');
 const flat=project({fromMonth:'2026-05',hoursPerMonth:200,centsPerHour:4500,rateE4:950000,expenses:r(400000)});
 assert.deepEqual([flat.months[0].usd,flat.months[0].inr,flat.receipts,flat.profit.profit,flat.tax.total],[900000,r(855000),r(9405000),r(9005000),r(2610040)],'$9,000 a month at ₹95: the handoff’s ≈₹94L and ≈₹26L');
 assert.deepEqual(flat.thresholds.map(t=>t.level),['approaching','approaching']);
 for(const fromMonth of [undefined,'2026-4','2027-04','2026-03'])assert.throws(()=>project({fromMonth,hoursPerMonth:200,centsPerHour:4500,rateE4:950000}),/inside the tax year/,String(fromMonth));
 const raised=project({fromMonth:'2026-05',hoursPerMonth:200,centsPerHour:5500,rateE4:950000,expenses:r(400000)});
 assert.deepEqual([raised.receipts,raised.tax.total],[r(11495000),r(3478570)],'all 11 months at $55: ≈₹1.15Cr receipts and ≈₹35L tax');
 const later=project({fromMonth:'2026-12',hoursPerMonth:200,centsPerHour:4500,rateE4:950000,receiptsYtd:r(5985000)});
 assert.deepEqual([later.projectedReceipts,later.receipts],[r(3420000),r(9405000)],'receipts so far plus four projected months');
 assert.equal(project({fromMonth:'2026-05',hoursPerMonth:200,centsPerHour:4500,rateE4:950000,method:'presumptive'}).tax,null,'over ₹75L: presumptive is not available');
 assert.throws(()=>project({fromMonth:'2027-04',hoursPerMonth:1,centsPerHour:1,rateE4:1}),/inside the tax year/);
 assert.throws(()=>project({fromMonth:'2026-05',hoursPerMonth:1,rates:[{effectiveFrom:'2026-06-01',centsPerHour:1}],rateE4:1}),/No hourly rate for 2026-05/);
});

test('the rules table is frozen, complete and marked unverified',()=>{
 assert.deepEqual(taxYears,[2026]);
 const y=taxRules[2026];assert.ok(Object.isFrozen(y)&&Object.isFrozen(y.regimes.new.slabs[0]));
 assert.throws(()=>{y.cessPercent=5;});assert.throws(()=>rulesFor(2025),/No tax rules/);
 assert.equal(y.verified,false);assert.ok(Object.values(y.sections).every(s=>s.old&&s.new&&s.verified===false));
 for(const reg of Object.values(y.regimes)){assert.equal(reg.slabs.at(-1)[0],null);assert.ok(reg.slabs.slice(0,-1).every(([l],i,a)=>!i||l>a[i-1][0]));}
 assert.deepEqual(y.advanceTax.schedule.map(s=>s[1]),[15,45,75,100]);
});
