import test from 'node:test';
import assert from 'node:assert/strict';
import {toInr,feeInr,fxCheck,linkedCredit,unmatchedCredits,remittanceSummary,yearRemittances} from '../packages/domain/remittances.js';
import {taxSummary} from '../packages/domain/tax.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

// Synthetic transfers. A: a client payment of $9,000 with a $7.50 fee at ₹95.1234. B: your own $2,000 with a ₹150 fee
// at ₹94.50. C: a client payment of $5,000 at ₹95 whose credit is ₹5,000 short (a typo in the rate or amount).
const A={id:'A',kind:'client',sentOn:'2026-11-03',creditedOn:'2026-11-05',usdCents:900000,feeAmount:750,feeCurrency:'USD',rateE4:951234,inrPaise:85539717,invoiceIds:['a'],fircRef:'FIRC/2026/0419',transactionId:'t1'};
const B={id:'B',kind:'own',creditedOn:'2026-12-01',usdCents:200000,feeAmount:15000,feeCurrency:'INR',rateE4:945000,inrPaise:18885000};
const C={id:'C',kind:'client',creditedOn:'2027-01-10',usdCents:500000,rateE4:950000,inrPaise:47000000};
const D={id:'D',kind:'client',creditedOn:'2027-04-02',usdCents:100000,rateE4:950000,inrPaise:9500000};

test('dollars become rupees at the transfer’s rate, to the paisa',()=>{
 assert.equal(toInr(900000,951234),85611060,'$9,000 × ₹95.1234 = ₹8,56,110.60');
 assert.equal(feeInr(A),71343,'a $7.50 fee is ₹713.43 at the same rate');
 assert.equal(feeInr(B),15000,'a rupee fee stays as it is');
 assert.equal(feeInr(C),0);
});

test('the rate check compares the credit with dollars × rate less the fee',()=>{
 assert.deepEqual(fxCheck(A),{expected:85539717,diff:0,ok:true},'$8,992.50 × ₹95.1234 = ₹8,55,397.17');
 assert.deepEqual(fxCheck(B),{expected:18885000,diff:0,ok:true},'₹1,89,000 less ₹150');
 assert.deepEqual(fxCheck(C),{expected:47500000,diff:-500000,ok:false},'₹5,000 short of ₹4,75,000');
 assert.equal(fxCheck({...C,inrPaise:47452500}).ok,true,'within 0.1% (₹475)');
 assert.equal(fxCheck({...C,inrPaise:47452499}).ok,false,'just past 0.1%');
 const small={...B,usdCents:20000,feeAmount:0,inrPaise:1890000+5000};
 assert.equal(fxCheck(small).ok,true,'a ₹50 gap is fine on a $200 transfer');
 assert.equal(fxCheck({...small,inrPaise:1890000+5001}).ok,false);
 assert.equal(fxCheck({...A,inrPaise:85444594}).ok,false,'$10 too few dollars (₹951 short) is caught');
});

const invoices=[{id:'a',number:'2026-001',period:'2026-10',status:'paid',amountCents:900000,paidOn:'2026-11-02'},{id:'b',number:'2026-002',period:'2026-11',status:'paid',amountCents:900000,paidCents:899000,paidOn:'2026-12-02'},
 {id:'c',number:'2026-003',period:'2026-12',status:'sent',amountCents:900000},{id:'d',number:'2025-009',period:'2025-12',status:'paid',amountCents:800000,paidOn:'2026-01-05'}];

test('the year’s totals: gross client receipts, fees, own money apart, and dollars still abroad',()=>{
 const s=remittanceSummary({remittances:[D,C,B,A],invoices},{year:2026});
 assert.deepEqual(yearRemittances([D,C,B,A],2026).map(r=>r.id),['A','B','C'],'by credit date, inside the tax year');
 assert.equal(s.count,3);
 assert.equal(s.receipts,85611060+47500000,'₹8,56,110.60 + ₹4,75,000: gross, before the fee; own money is not income');
 assert.equal(s.usd,1400000);
 assert.equal(s.fees,71343);
 assert.equal(s.credited,85539717+47000000);
 assert.deepEqual([s.own,s.ownCount],[18885000,1]);
 assert.equal(s.heldAbroad,899000,'invoice 2026-002 is paid ($8,990 after a fee) but no transfer covers it; 2026-001 is covered, 2026-003 is unpaid, 2025-009 is last year');
 assert.deepEqual(s.heldInvoices.map(v=>v.number),['2026-002']);
 assert.equal(s.noFirc,1,'C has no FIRC');
 assert.deepEqual(s.mismatched.map(r=>r.id),['C']);
 assert.equal(remittanceSummary({},{year:2026}).receipts,0);
});

const account={id:'acct',name:'HDFC Savings',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false};
const txn=(id,date,description,rupees,extra={})=>({id,date,description,amount:Math.round(rupees*100),account:account.name,accountId:'acct',category:rupees>0?'Other income':'Fees & charges',type:rupees>0?'Income':'Expense',review:rupees>0,source:'message',...extra});
const bank=[txn('t1','2026-11-05','NEFT CR WISE PAYMENTS LIMITED',855397.17),txn('t2','2026-12-01','INWARD REMITTANCE REMITLY INC',188850),txn('t3','2026-12-01','SALARY DEC',1000,{category:'Salary'}),
 txn('t4','2026-10-20','UPI CR CONSULTING',25000,{category:'Freelance & business'}),txn('t5','2026-10-21','WISE CARD',-100),txn('t6','2026-10-22','WISE REFUND',500),txn('t7','2027-04-05','WISE PAYMENTS',9000),
 txn('t8','2026-10-23','WISE',250,{type:'Refund',category:'Shopping'})];

test('credits that look like money from abroad, and business receipts, wait to be matched',()=>{
 const st={transactions:bank,remittances:[A],taxProfile:{notRemittances:['t6']}};
 assert.deepEqual(unmatchedCredits(st,{year:2026}).map(t=>t.id),['t4','t2'],'not t1 (linked), t3 (salary), t5 (a debit), t6 (Not this), t7 (next year) or t8 (a refund)');
});

test('linking a credit says what it is, and the tax summary follows',()=>{
 const client=linkedCredit(bank[0],'client'),own=linkedCredit({...bank[1],taxTag:'other-income'},'own');
 assert.deepEqual([client.type,client.category,client.taxTag,client.review],['Income','Freelance & business','business',false]);
 assert.deepEqual([own.type,own.category,own.taxTag,own.review],['Transfer','Transfers',undefined,false]);
 const s=taxSummary([client,own]);
 assert.deepEqual(s.income.map(l=>[l.id,l.amount]),[['business',85539717]],'business receipts in Reports; your own money is no longer income');
 assert.equal(s.untagged.count,0);
 const v=validateLedger(ledger({transactions:[client,own,...bank.slice(2)],remittances:[A,B]}));
 assert.deepEqual(v.transactions.slice(0,2).map(t=>[t.type,t.category]),[['Income','Freelance & business'],['Transfer','Transfers']],'both still save');
});

const ledger=extra=>({schemaVersion:2,accounts:[account],transactions:bank,statements:[],rules:[],...extra});
test('server validation of transfers from abroad',()=>{
 const inv=[{id:'a',number:'2026-001',period:'2026-10',issuedOn:'2026-10-31',dueOn:'2026-11-30',hours:20000,centsPerHour:4500,status:'paid',paidOn:'2026-11-02'}];
 const v=validateLedger(ledger({invoices:inv,remittances:[C,{...B,invoiceIds:['a'],note:'ABCDE1234F',pan:'x'},{...A,invoiceIds:['a','a','gone'],transactionId:'t1'},{id:'E',kind:'client',creditedOn:'2026-12-20',usdCents:1000,rateE4:950000,inrPaise:95000,transactionId:'t1',feeAmount:0,feeCurrency:'USD'}],taxProfile:{notRemittances:['t6']}}));
 assert.deepEqual(v.remittances.map(r=>r.id),['A','B','E','C'],'sorted by credit date');
 assert.deepEqual(v.remittances[0],A,'kept as entered; repeated and missing invoices dropped');
 assert.deepEqual(v.remittances[1],B,'own money covers no invoices; unknown fields are dropped');
 assert.deepEqual(v.remittances[2],{id:'E',kind:'client',creditedOn:'2026-12-20',usdCents:1000,rateE4:950000,inrPaise:95000},'a second link to t1 and a zero fee are dropped');
 assert.deepEqual(v.taxProfile.notRemittances,['t6']);
 assert.equal('remittances' in validateLedger(ledger({remittances:[]})),false);
 assert.equal(validateLedger(ledger({remittances:[{...A,transactionId:'t5'}]})).remittances[0].transactionId,undefined,'a debit is never the credit');
 assert.equal(validateLedger(ledger({remittances:[{...A,transactionId:'nope'}]})).remittances[0].transactionId,undefined,'a deleted credit unlinks');
 const bad=[{...A,kind:'gift'},{...A,creditedOn:'2026-02-30'},{...A,sentOn:'2026-11-06'},{...A,usdCents:0},{...A,usdCents:12.5},{...A,rateE4:0},{...A,inrPaise:-1},{...A,feeAmount:-1},{...A,feeCurrency:'EUR'},
  {...A,feeAmount:900000},{...A,fircRef:'ABCDE1234F'},{...A,fircRef:'has space'},{...A,fircRef:'x'.repeat(61)},{...A,fircFileId:'../x'},{...A,invoiceIds:'a'},{...A,transactionId:5},{...A,id:'bad id'}];
 for(const r of bad)assert.throws(()=>validateLedger(ledger({remittances:[r]})),/transfer|FIRC/,JSON.stringify(r).slice(0,120));
 assert.throws(()=>validateLedger(ledger({remittances:[A,{...A}]})),/transfer/,'ids are unique');
 assert.throws(()=>validateLedger(ledger({remittances:Array.from({length:1001},(_,i)=>({...C,id:'r'+i}))})),/1,000/);
 assert.throws(()=>validateLedger(ledger({taxProfile:{notRemittances:['t6','t6']}})),/Invalid tax/);
});
