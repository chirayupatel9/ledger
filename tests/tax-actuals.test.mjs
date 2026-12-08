import test from 'node:test';
import assert from 'node:assert/strict';
import {taxEstimate,yearActuals} from '../packages/domain/tax-profile.js';
import {cardLayout,defaultPreferences} from '../packages/domain/preferences.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

const r=n=>Math.round(n*100);
// The handoff case: 200 hours a month at $45 and ₹95 from May, ₹4L of expenses a year (₹26,10,040 with nothing recorded).
const profile={year:2026,regime:'new',method:'actual',scenario:{fromMonth:'2026-05',hoursPerMonth:20000,centsPerHour:4500,rateE4:950000,expensesPaise:r(400000)}};
// Recorded: May's invoice paid ($9,000 at ₹95, credited 5 June) and June's work ($9,000 at ₹95.50, credited 5 July, no
// invoice linked), a ₹10,000 software payment, and a ₹1,80,000 laptop from 15 October (half rate: ₹36,000).
const state={invoices:[{id:'i5',number:'2026-001',period:'2026-05',status:'paid',amountCents:900000}],
 remittances:[{id:'a',kind:'client',creditedOn:'2026-06-05',usdCents:900000,rateE4:950000,inrPaise:r(855000),invoiceIds:['i5']},{id:'b',kind:'client',creditedOn:'2026-07-05',usdCents:900000,rateE4:955000,inrPaise:r(859500)},
  {id:'c',kind:'own',creditedOn:'2026-07-20',usdCents:500000,rateE4:950000,inrPaise:r(475000)}],
 transactions:[{id:'t1',date:'2026-06-10',description:'GITHUB',amount:-r(10000),business:{head:'software',pct:100}}],
 assets:[{id:'l',name:'Laptop',block:'computers',costPaise:r(180000),putToUseOn:'2026-10-15',businessPct:100}]};

test('what the other tabs recorded for the year',()=>{
 assert.deepEqual(yearActuals(state,{year:2026}),{receipts:{amount:r(1714500),count:2,through:'2026-06'},expenses:{amount:r(10000),count:1},depreciation:{amount:r(36000),count:1}},'own money is not a receipt; the unlinked July credit paid for June');
 assert.deepEqual(yearActuals({},{year:2026}),{receipts:null,expenses:null,depreciation:null});
 assert.deepEqual(yearActuals({remittances:[{...state.remittances[1],creditedOn:'2027-04-02'}]},{year:2026}).receipts,null,'next year');
});

test('recorded figures replace the typed ones, and the projection covers the rest of the year',()=>{
 const plain=taxEstimate(profile,{today:'2026-12-08'});assert.equal(plain.tax,r(2610040),'nothing recorded: as before');
 const e=taxEstimate(profile,{today:'2026-12-08',actuals:yearActuals(state,{year:2026})});
 assert.equal(e.projection.months[0].month,'2026-07','after June, the last month paid for');
 assert.equal(e.projection.receiptsYtd,r(1714500));
 assert.equal(e.projection.receipts,r(1714500+9*855000),'₹17,14,500 + 9 months of ₹8,55,000');
 assert.equal(e.projection.expenses,r(10000+300000),'₹10,000 recorded + 9/12 of ₹4L');
 assert.equal(e.projection.depreciation,r(36000));
 assert.equal(e.projection.profit.profit,r(9063500));
 assert.equal(e.tax,r(2630110),'slabs ₹22,99,050, 10% surcharge, 4% cess, to ₹10');
 assert.deepEqual(e.sources,{receipts:'recorded',expenses:'recorded',depreciation:'recorded',monthsLeft:9});
 const later=taxEstimate({...profile,scenario:{...profile.scenario,fromMonth:'2026-09'}},{today:'2026-12-08',actuals:yearActuals(state,{year:2026})});
 assert.equal(later.projection.months[0].month,'2026-07','the typed start month goes with the typed receipts: recorded ones start the projection');
 const all=taxEstimate(profile,{today:'2027-03-20',actuals:{receipts:{amount:r(9000000),count:11,through:'2027-03'},expenses:null,depreciation:null}});
 assert.deepEqual([all.projection.projectedReceipts,all.sources.monthsLeft,all.projection.receipts],[0,0,r(9000000)],'every month paid for: nothing projected');
});

test('the Overview card and its preference',()=>{
 assert.equal(defaultPreferences.showTaxEstimate,true);
 assert.deepEqual(cardLayout('dashboard',defaultPreferences).slice(0,2).map(c=>c.id),['insights','taxEstimate']);
 assert.equal(cardLayout('dashboard',{...defaultPreferences,showTaxEstimate:false}).find(c=>c.id==='taxEstimate').visible,false);
 const ledger=preferences=>({schemaVersion:2,accounts:[],transactions:[],statements:[],rules:[],preferences});
 assert.equal(validateLedger(ledger({showTaxEstimate:false})).preferences.showTaxEstimate,false);
 assert.throws(()=>validateLedger(ledger({showTaxEstimate:'no'})),/display preferences/);
});
