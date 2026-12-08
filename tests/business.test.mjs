import test from 'node:test';
import assert from 'node:assert/strict';
import {allowable,suggestBusiness,businessSuggestions,cashFlags,businessExpenses,methodOf,businessHeadIds} from '../packages/domain/business.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

const account={id:'acct',name:'HDFC Savings',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false},card={id:'cc',name:'ICICI Card',bank:'ICICI',type:'Credit card',last4:'',currency:'INR',archived:false};
const pay=(id,date,description,rupees,extra={})=>({id,date,description,amount:-Math.round(rupees*100),account:account.name,accountId:'acct',category:'Bills & utilities',type:'Expense',review:false,source:'message',...extra});
const accounts=[account,card];

test('the allowable amount is the payment × its business share',()=>{
 assert.equal(allowable(pay('a','2026-05-05','ACT FIBERNET',1179,{business:{head:'internet',pct:50}})),58950,'half of ₹1,179 is ₹589.50');
 assert.equal(allowable(pay('a','2026-05-05','X',333.33,{business:{head:'other',pct:33}})),11000,'₹110.00 to the paisa');
 assert.equal(allowable(pay('a','2026-05-05','X',100)),0,'not a business expense');
});

test('a first guess from the payee you set before, else from the category and narration',()=>{
 const st={accounts,transactions:[pay('old','2026-04-05','UPI/ACT FIBERNET/actfibernet@icici',1179,{business:{head:'internet',pct:60,gst:true}})]};
 assert.deepEqual(suggestBusiness(pay('new','2026-05-05','UPI/ACT FIBERNET/actfibernet@icici',1179),st),{head:'internet',pct:60,method:'upi',gst:true,from:'payee'});
 assert.deepEqual(suggestBusiness(pay('b','2026-05-06','AIRTEL BROADBAND BILL',999),st),{head:'internet',pct:50,method:'bank',from:'category'});
 assert.deepEqual(suggestBusiness(pay('c','2026-05-07','GITHUB INC',1700,{accountId:'cc',account:'ICICI Card',category:'Shopping'}),st),{head:'software',pct:100,method:'card',from:'category'});
 assert.equal(suggestBusiness(pay('d','2026-05-08','VI POSTPAID',599),st).head,'phone');
 assert.equal(suggestBusiness(pay('e','2026-05-09','SBI CHARGES',59,{category:'Fees & charges'}),st).head,'bank-fx');
 assert.equal(suggestBusiness(pay('f','2026-05-10','UDEMY',499,{category:'Education'}),st).head,'learning');
 assert.equal(suggestBusiness(pay('g','2026-05-11','HOUSE RENT',30000,{category:'Rent'}),st).pct,50,'home office defaults to half');
 assert.equal(methodOf(pay('h','2026-05-12','ATM WDL',2000),accounts),'cash');
 assert.equal(methodOf(pay('h','2026-05-12','ATM WDL',2000,{business:{head:'other',pct:100,method:'card'}}),accounts),'card','what you chose wins');
});

test('payments tagged “Business expense” wait for a head and share, unless dismissed',()=>{
 const st={accounts,taxProfile:{notBusiness:['t3']},transactions:[pay('t1','2026-06-01','ZOOM',1300,{taxTag:'business-expense'}),pay('t2','2026-05-01','ADOBE',1675,{taxTag:'business-expense'}),pay('t3','2026-05-02','X',10,{taxTag:'business-expense'}),
  pay('t4','2026-05-03','Y',10,{taxTag:'business-expense',business:{head:'other',pct:100}}),pay('t5','2027-04-01','Z',10,{taxTag:'business-expense'}),pay('t6','2026-05-04','W',10)]};
 assert.deepEqual(businessSuggestions(st,{year:2026}).map(f=>[f.transaction.id,f.head,f.pct]),[['t2','software',100],['t1','software',100]],'not dismissed, already set, next year or untagged');
});

test('cash over ₹10,000 to one payee in a day is flagged and counts as nil',()=>{
 const cash=(id,date,rupees,who='CASH PAID TO RAJU ELECTRICIAN')=>pay(id,date,who,rupees,{category:'Other',business:{head:'home-office',pct:100,method:'cash'}});
 const rows=[cash('c1','2026-07-01',6000),cash('c2','2026-07-01',5000),cash('c3','2026-07-02',10000),cash('c4','2026-07-03',9000),cash('c5','2026-07-03',9000,'CASH PAID TO SHARMA CARPENTER'),
  pay('u1','2026-07-01','CASH PAID TO RAJU ELECTRICIAN',20000,{business:{head:'home-office',pct:100,method:'upi'}})];
 assert.deepEqual(cashFlags(rows,{year:2026}).map(g=>[g.date,g.amount,g.transactions.map(t=>t.id)]),[['2026-07-01',1100000,['c1','c2']]],'₹11,000 in two payments; ₹10,000 exactly is fine; two payees on one day are separate; UPI is not cash');
 const e=businessExpenses({accounts,transactions:rows},{year:2026});
 assert.equal(e.total,1000000+900000+900000+2000000,'the flagged ₹11,000 is left out');
 assert.equal(e.blocked,1100000);
 const noMethod=rows.slice(0,2).map(t=>({...t,description:'ATM CASH PAID TO RAJU',business:{head:'home-office',pct:100}}));
 assert.equal(cashFlags(noMethod,{year:2026,accounts}).length,1,'a share saved without a method is still cash when the narration says so');
});

test('the year’s expenses by head, with transfer fees from Receipts',()=>{
 const st={accounts,transactions:[pay('a','2026-05-05','ACT FIBERNET',1179,{business:{head:'internet',pct:50,gst:true}}),pay('b','2026-06-05','ACT FIBERNET',1179,{business:{head:'internet',pct:50}}),
  pay('c','2026-06-10','GITHUB',1700,{business:{head:'software',pct:100}}),pay('d','2026-03-31','OLD',500,{business:{head:'software',pct:100}}),pay('e','2026-06-11','SBI CHARGES',59,{business:{head:'bank-fx',pct:100}})]};
 const e=businessExpenses(st,{year:2026,fees:71343});
 assert.deepEqual(e.heads.map(h=>[h.id,h.count,h.paid,h.allowable,h.gst]),[['software',1,170000,170000,0],['internet',2,235800,117900,1],['bank-fx',1,5900+71343,5900+71343,0]],'in the heads’ order; last year’s payment left out');
 assert.equal(e.total,170000+117900+77243,'₹3,651.43');
 assert.equal(e.heads[2].transferFees,71343);
 assert.equal(businessExpenses({transactions:[]},{year:2026,fees:0}).heads.length,0);
});

test('server validation of business shares',()=>{
 const ledger=transactions=>({schemaVersion:2,accounts:[account],transactions,statements:[],rules:[]});
 const v=validateLedger({...ledger([pay('a','2026-05-05','ACT',1179,{business:{head:'internet',pct:50,method:'upi',gst:true,note:'x'}}),pay('b','2026-05-05','ACT',1179,{business:{head:'internet',pct:100,gst:false}}),
  {...pay('c','2026-05-05','REFUND',100,{business:{head:'other',pct:100}}),amount:10000,type:'Income',category:'Other income'}]),taxProfile:{notBusiness:['a']}});
 assert.deepEqual(v.transactions.map(t=>t.business),[{head:'internet',pct:50,method:'upi',gst:true},{head:'internet',pct:100},undefined],'unknown fields dropped; a credit keeps no business share');
 assert.deepEqual(v.taxProfile.notBusiness,['a']);
 for(const b of [{head:'equipment',pct:100},{head:'internet',pct:0},{head:'internet',pct:101},{head:'internet',pct:50.5},{head:'internet',pct:50,method:'cheque'},{head:'internet',pct:50,gst:'yes'},[],'internet'])
  assert.throws(()=>validateLedger(ledger([pay('a','2026-05-05','ACT',1179,{business:b})])),/business expense/,JSON.stringify(b));
 assert.equal(businessHeadIds.includes('equipment'),false,'equipment is an asset');
});
