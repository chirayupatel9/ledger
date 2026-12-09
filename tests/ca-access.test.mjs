import test from 'node:test';
import assert from 'node:assert/strict';
import {same,caChangeProblem,caLimit,defaultUntil,untilProblem,latestUntil,accessStatus} from '../packages/domain/ca-access.js';
const tx=(id,extra={})=>({id,accountId:'h',account:'HDFC',statementId:'s',date:'2026-10-01',description:'UPI-AWS',amount:-150000,category:'Uncategorized',type:'Expense',review:true,...extra});
const ledger=()=>({schemaVersion:2,initialized:true,rules:[],accounts:[{id:'h',name:'HDFC'}],statements:[{id:'s',accountId:'h',fileId:'file-s'}],
 transactions:[tx('a',{receipts:[{id:'file-r',name:'r.jpg'}]}),tx('b',{amount:9500000,type:'Income',description:'NEFT CR WISE'})],
 remittances:[{id:'m',kind:'client',creditedOn:'2026-10-02',usdCents:100000,rateE4:950000,inrPaise:9500000,transactionId:'b',fircFileId:'file-f'}],assets:[],taxPayments:[],
 taxProfile:{scenario:{hoursPerMonth:200},invoicing:{fromName:'Owner',lutArn:'AD1'}},invoices:[{id:'i',number:'2026-001',pdfFileId:'file-i'}],preferences:{theme:'dark'}});
const change=f=>{const s=structuredClone(ledger());f(s);return caChangeProblem(ledger(),s);};
test('same: deep equality where a missing property equals undefined',()=>{
 assert.ok(same({a:1,b:[1,{c:2}]},{b:[1,{c:2}],a:1}));assert.ok(same({a:1,b:undefined},{a:1}));
 assert.ok(!same({a:[1,2]},{a:[2,1]}));assert.ok(!same({a:null},{a:{}}));assert.ok(!same([],{}));
});
test('a CA may change tax details: categories, tax tags, business shares and the Tax page',()=>{
 assert.equal(change(()=>{}),null);
 assert.equal(change(s=>Object.assign(s.transactions[0],{category:'Bills & utilities',taxTag:'business-expense',business:{head:'software',pct:100},review:false})),null);
 assert.equal(change(s=>{s.assets.push({id:'x',name:'Monitor',block:'computers',costPaise:3000000,putToUseOn:'2026-10-05',businessPct:100,transactionId:'a'});s.taxPayments.push({id:'p',paidOn:'2026-12-08',amountPaise:15000000,kind:'advance'});}),null);
 assert.equal(change(s=>{s.remittances[0].rateE4=951234;s.taxProfile.scenario.hoursPerMonth=180;s.taxProfile.openingWdv={computers:5000000};}),null);
});
test('a CA may not change anything else',()=>{
 for(const [why,f] of [['a title',s=>{s.transactions[0].displayName='AWS'}],['an amount',s=>{s.transactions[0].amount=-1}],['a note',s=>{s.transactions[1].note='x'}],
  ['a statement',s=>{s.statements[0].opening=1}],['settings',s=>{s.preferences.theme='light'}],['rules',s=>{s.rules.push({keyword:'aws',category:'Bills & utilities'})}],
  ['an invoice',s=>{s.invoices[0].number='2026-009'}],['a new key',s=>{s.budgets=[{category:'Rent',amount:1}]}]])assert.equal(change(f),caLimit,why);
 assert.match(change(s=>{s.transactions.pop()}),/add, remove or reorder/);
 assert.match(change(s=>{s.transactions.push(tx('c'))}),/add, remove or reorder/);
 assert.match(change(s=>{s.transactions.reverse()}),/add, remove or reorder/);
 assert.match(change(s=>{s.taxProfile.invoicing.lutArn='AD2'}),/Invoicing details/);
 assert.match(change(s=>{delete s.remittances[0].fircFileId}),/stored files/,'dropping a FIRC copy would delete it');
 assert.match(change(s=>{s.remittances[0].fircFileId='file-other'}),/stored files/);
 assert.match(change(s=>{s.remittances=[]}),/stored files/,'removing a transfer that holds a FIRC copy');
});
test('access dates: until the next 31 July by default, any day from today to two years ahead',()=>{
 assert.deepEqual(['2026-12-09','2027-07-31','2027-08-01','2027-01-01'].map(defaultUntil),['2027-07-31','2027-07-31','2028-07-31','2027-07-31']);
 assert.equal(latestUntil('2026-12-09'),'2028-12-08');
 assert.equal(untilProblem('2027-07-31','2026-12-09'),null);assert.equal(untilProblem('2026-12-09','2026-12-09'),null,'today counts');
 assert.match(untilProblem('2026-12-08','2026-12-09'),/today or a later/);assert.match(untilProblem('2029-01-01','2026-12-09'),/two years/);
 for(const bad of ['2027-02-30','31/07/2027','',undefined,20270731])assert.match(untilProblem(bad,'2026-12-09'),/last day/);
});
test('status: invited until they have a login, active, ended after the day, or revoked',()=>{
 const g=(x={})=>({expiresOn:'2027-07-31',hasAccount:true,revokedAt:null,...x});
 assert.deepEqual([g(),g({hasAccount:false}),g({expiresOn:'2026-12-08'}),g({revokedAt:'2026-12-09T10:00:00Z'})].map(x=>accessStatus(x,'2026-12-09')),['active','invited','ended','revoked']);
});
