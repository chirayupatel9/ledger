import test from 'node:test';
import assert from 'node:assert/strict';
import {csvText,amount,receiptsRows,expenseRows,depreciationRows,advanceTaxRows,estimateRows,monthlyRows,caFiles} from '../packages/domain/ca-export.js';

const r=n=>Math.round(n*100);
const account={id:'h',name:'HDFC Savings',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false};
const txn=(id,date,description,rupees,extra={})=>({id,date,description,amount:r(rupees),account:'HDFC Savings',accountId:'h',category:rupees>0?'Freelance & business':'Bills & utilities',type:rupees>0?'Income':'Expense',source:'message',...extra});
// October's invoice paid through Wise ($9,000 at ₹95.1234 less $7.50), $2,000 of own money, broadband at 60%, cash over
// the limit, a laptop at half rate, ₹50,000 carried in, and a June advance-tax payment.
const state={accounts:[account],
 invoices:[{id:'i1',number:'2026-007',period:'2026-10',status:'paid',amountCents:900000}],
 remittances:[{id:'A',kind:'client',sentOn:'2026-11-03',creditedOn:'2026-11-05',usdCents:900000,feeAmount:750,feeCurrency:'USD',rateE4:951234,inrPaise:85539717,invoiceIds:['i1'],fircRef:'FIRC/2026/0419',fircFileId:'f1',transactionId:'t1'},
  {id:'B',kind:'own',creditedOn:'2026-12-01',usdCents:200000,feeAmount:15000,feeCurrency:'INR',rateE4:945000,inrPaise:18885000}],
 transactions:[txn('t1','2026-11-05','NEFT CR WISE PAYMENTS',855397.17),txn('b1','2026-05-05','=HYPERLINK("http://x")',-1179,{business:{head:'internet',pct:60,method:'upi',gst:true}}),
  txn('c1','2026-07-01','CASH PAID TO RAJU',-6000,{business:{head:'home-office',pct:100,method:'cash'}}),txn('c2','2026-07-01','CASH PAID TO RAJU',-5000,{business:{head:'home-office',pct:100,method:'cash'}})],
 assets:[{id:'a2',name:'Next monitor',block:'computers',costPaise:r(30000),putToUseOn:'2027-04-02',businessPct:100},{id:'a1',name:'MacBook Pro',block:'computers',costPaise:r(180000),putToUseOn:'2026-10-15',businessPct:100},{id:'a0',name:'Old ThinkPad',block:'computers',costPaise:r(90000),putToUseOn:'2023-06-01',businessPct:100,disposedOn:'2026-12-01',salePaise:r(20000)}],
 taxPayments:[{id:'p1',paidOn:'2026-06-10',amountPaise:r(330000),kind:'advance',challanRef:'0510308-1'}],
 rates:[{id:'r',effectiveFrom:'2026-04-01',centsPerHour:4500}],
 taxProfile:{year:2026,regime:'new',method:'actual',scenario:{fromMonth:'2026-05',hoursPerMonth:20000,rateE4:950000,expensesPaise:r(400000)},openingWdv:{computers:r(50000)}}};

test('CSV cells: amounts with two decimals, text quoted, formulas escaped',()=>{
 assert.equal(csvText([['a','=SUM(A1)','-5',amount(-12345),amount(5),7,'say "hi"']]),'﻿"a","\'=SUM(A1)","\'-5",-123.45,0.05,"7","say ""hi"""');
 assert.equal(csvText([['x'],['y']]).split('\r\n').length,2);
});

test('receipts: gross at the transfer rate, the fee in rupees, FIRC and invoices',()=>{
 const rows=receiptsRows(state,{year:2026});
 assert.equal(csvText(rows.slice(1,2)),'﻿"2026-11-05","2026-11-03","Client payment",9000.00,"95.1234",856110.60,7.50,"USD",713.43,855397.17,"FIRC/2026/0419","Yes","2026-007","2026-11-05 HDFC Savings: NEFT CR WISE PAYMENTS"');
 assert.deepEqual(rows[2].slice(0,3),['2026-12-01','','Own money (not income)']);
});

test('expenses: each payment’s share, the cash flagged at nil, transfer fees, totals by head',()=>{
 const rows=expenseRows(state,{year:2026,fees:71343}),text=csvText(rows);
 assert.match(text,/"2026-05-05",".*?","'=HYPERLINK\(""http:\/\/x""\)","HDFC Savings","Internet",1179\.00,"60",707\.40,"UPI","Yes","No"/,'the narration is escaped');
 assert.match(text,/"2026-07-01","[^"]*","CASH PAID TO RAJU","HDFC Savings","Home office \(rent, electricity share\)",6000\.00,"100",0\.00,"Cash","No","Yes"/);
 assert.match(text,/"Transfer fees \(Receipts\)","","","Bank and transfer fees",713\.43,"100",713\.43/);
 assert.match(text,/"Total","",12892\.43,1420\.83,""/,'₹1,179 + ₹11,000 + ₹713.43 paid; ₹707.40 + ₹713.43 allowable');
});

test('depreciation: the block schedule and the asset register',()=>{
 const text=csvText(depreciationRows(state,{year:2026}));
 assert.match(text,/"Computers and software","40",50000\.00,0\.00,180000\.00,20000\.00,48000\.00,162000\.00,0\.00,0\.00/,'40% of ₹30,000 + 20% of ₹1,80,000');
 assert.match(csvText(depreciationRows({...state,assets:state.assets.filter(a=>a.disposedOn)},{year:2026})),/"Computers and software","40",50000\.00,0\.00,0\.00,20000\.00,0\.00,0\.00,0\.00,30000\.00/,'the old laptop sold and nothing else: the block ceases with a ₹30,000 loss');
 assert.match(text,/"MacBook Pro","Computers and software","2026-10-15","168",180000\.00,"100",180000\.00,"Yes","",""/);
 assert.match(text,/"Next monitor","Computers and software","2027-04-02","",30000\.00,"100",30000\.00,"Next year"/);
 assert.match(text,/"Old ThinkPad","Computers and software","2023-06-01","",90000\.00,"100",90000\.00,"In opening WDV","2026-12-01",20000\.00/);
});

test('advance tax, the estimate and the month-by-month summary',()=>{
 const adv=advanceTaxRows(state,{year:2026,today:'2026-12-08'});
 assert.deepEqual(adv[1].slice(0,2),['2026-06-15',15]);assert.equal(adv[1][3].minor,r(330000));
 assert.deepEqual(adv.at(-1),['2026-06-10','Advance tax',amount(r(330000)),'0510308-1']);
 const late=advanceTaxRows(state,{year:2026,today:'2027-06-10'}),at=late.findIndex(x=>x[0]==='Default interest (234B) estimate'),row=late[at+1];
 assert.equal(row[1],3,'April, May and June');assert.equal(row[2].minor,row[4].minor*3,'the same unpaid tax each month');
 assert.equal(advanceTaxRows(state,{year:2026,today:'2026-12-08'}).some(x=>x[0]==='Default interest (234B) estimate'),true,'shown before April too, as what a month would add');
 const est=estimateRows(state,{year:2026,today:'2026-12-08'});
 assert.deepEqual(est[1],['Receipts so far',amount(85611060),'Recorded in Ledger']);
 assert.equal(est.find(x=>x[0]==='Depreciation')[1].minor,r(48000));
 assert.match(est.at(-1)[0],/^Estimate made in Ledger on 2026-12-08\. Not tax advice/);
 const m=monthlyRows(state,{year:2026});
 assert.deepEqual(m.map(x=>x[0]).slice(1,13),['2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12','2027-01','2027-02','2027-03']);
 assert.deepEqual(m[8].slice(1).map(x=>x.minor),[900000,85611060,71343,0,0,0],'November: the Wise transfer');
 assert.deepEqual(m[9].slice(1).map(x=>x.minor),[0,0,0,18885000,0,0],'December: own money');
 assert.deepEqual(m[2].slice(1).map(x=>x.minor),[0,0,0,0,70740,0]);assert.deepEqual(m[4].slice(1).map(x=>x.minor),[0,0,0,0,0,0],'July’s cash is nil');
 assert.equal(m.at(-1)[6].minor,r(330000));
 assert.deepEqual(caFiles(state,{year:2026,today:'2026-12-08'}).map(f=>f.name),['ledger-ca-2026-27-monthly.csv','ledger-ca-2026-27-receipts.csv','ledger-ca-2026-27-expenses.csv','ledger-ca-2026-27-depreciation.csv','ledger-ca-2026-27-advance-tax.csv','ledger-ca-2026-27-estimate.csv']);
 assert.match(csvText(advanceTaxRows({},{year:2026,today:'2026-12-08'})),/needs your hours/);
});
