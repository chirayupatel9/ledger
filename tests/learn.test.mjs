import test from 'node:test';
import assert from 'node:assert/strict';
import {payeeKeys,learnedCategories,suggestionFor,applyLearned,samePayee} from '../packages/domain/learn.js';
import {newFromPhone} from '../packages/domain/capture.js';

const tx=(id,description,amount,category,type,extra={})=>({id,accountId:'a',account:'HDFC',date:'2026-10-0'+(id.length%9+1),description,amount,category,type,review:false,...extra});
const swiggy=i=>`UPI-SWIGGY LIMITED-swiggy@axisbank-62851234567${i}`,ramesh=i=>`UPI-RAMESH KUMAR-ramesh.k@okhdfcbank-62853333444${i}-MILK`;
test('a payee is its UPI ID and its title, by direction; generic titles teach nothing',()=>{
 assert.deepEqual(payeeKeys(tx('x',swiggy(1),-100,'Food & dining','Expense')),['upi:swiggy@axisbank|out','title:swiggy|out']);
 assert.deepEqual(payeeKeys(tx('y',swiggy(1),100,'Refund','Refund')),['upi:swiggy@axisbank|in','title:swiggy|in']);
 assert.deepEqual(payeeKeys(tx('z','UPI/DR/628512345678',-100,'Uncategorized','Expense')),[]);
});
test('learned: the usual category of settled transactions, when clearly the usual one',()=>{
 const list=[tx('a1',ramesh(1),-6000,'Groceries','Expense'),tx('a2',ramesh(2),-6000,'Groceries','Expense'),tx('a3',ramesh(3),-6000,'Shopping','Expense'),
  tx('a4',ramesh(4),-6000,'Uncategorized','Expense',{review:true}),tx('b1',swiggy(1),-500,'Food & dining','Expense'),tx('b2',swiggy(2),-500,'Shopping','Expense')];
 const learned=learnedCategories(list);
 assert.deepEqual(learned.get('upi:ramesh.k@okhdfcbank|out'),{category:'Groceries',type:'Expense',count:2});
 assert.equal(learned.has('upi:swiggy@axisbank|out'),false,'one each: no clear habit');
 const s=suggestionFor(list[3],learned);assert.equal(s.category,'Groceries');assert.equal(s.payee,'Ramesh Kumar');
 assert.equal(suggestionFor(list[0],learned),null,'already in that category');
 assert.equal(suggestionFor(tx('r',ramesh(5),6000,'Uncategorized','Income',{review:true}),learned),null,'money in is a different habit');
});
test('new rows take the learned category; your own rules come first; one example keeps it in Needs review',()=>{
 const state={rules:[{keyword:'swiggy',category:'Entertainment'}],transactions:[tx('a1',ramesh(1),-6000,'Groceries','Expense'),tx('a2',ramesh(2),-6000,'Groceries','Expense'),tx('b1',swiggy(1),-500,'Food & dining','Expense'),tx('b2',swiggy(2),-500,'Food & dining','Expense'),tx('c1','UPI-ANITA SHARMA-anita@ybl-628512340001-TUITION',-3000,'Education','Expense')]};
 const rows=[tx('n1',ramesh(7),-6000,'Uncategorized','Expense',{review:true}),tx('n2',swiggy(7),-500,'Food & dining','Expense',{review:true}),tx('n3','UPI-ANITA SHARMA-anita@ybl-628512340009-TUITION',-3000,'Uncategorized','Expense',{review:true}),tx('n4','AMAZON PAY INDIA',-900,'Shopping','Expense')];
 const out=applyLearned(rows,state);assert.equal(out.count,2);
 assert.deepEqual([out.rows[0].category,out.rows[0].review],['Groceries',false],'seen twice: settled');
 assert.equal(out.rows[1].category,'Food & dining','a category rule of yours matches: untouched');
 assert.deepEqual([out.rows[2].category,out.rows[2].review],['Education',true],'seen once: suggested, still to review');
 assert.equal(out.rows[3],rows[3]);
});
test('a phone entry with the payee name gets the category from statement rows with that name',()=>{
 const state={accounts:[{id:'a',name:'HDFC',type:'Savings'}],rules:[],transactions:[tx('a1',ramesh(1),-6000,'Groceries','Expense'),tx('a2',ramesh(2),-6000,'Groceries','Expense')]};
 const t=newFromPhone(state,{accountId:'a',amount:-6000,date:'2026-10-20',payee:'Ramesh Kumar',ref:'628533334449',channel:'UPI',source:'message'});
 assert.deepEqual([t.category,t.review],['Groceries',true],'categorised, still waiting for its statement row');
});
test('the same payee’s other transactions, for “also put these in …”',()=>{
 const list=[tx('a1',ramesh(1),-6000,'Groceries','Expense'),tx('a2',ramesh(2),-6000,'Uncategorized','Expense'),tx('a3',ramesh(3),-6000,'Shopping','Expense'),tx('a4',ramesh(4),6000,'Uncategorized','Income'),tx('a5',ramesh(5),-6000,'Groceries','Expense',{transferId:'x'})];
 assert.deepEqual(samePayee(list,list[0]).map(t=>t.id),['a2','a3']);
});
import {payeeWords,similarPayees,closestPayee,matchFor} from '../packages/domain/learn.js';
const sbi=(name,id,i)=>`UPI/DR/62859999000${i}/${name}/YESB/${id}/Milk`;
test('the title you gave a payee travels with its category; a renamed row is still found by its narration',()=>{
 const rent=i=>`UPI-SURESH PATEL-suresh@ybl-62853333444${i}-RENT`,neft=i=>`IMPS/P2A/62851234567${i}/SURESH PATEL`;
 const list=[tx('a1',rent(1),-2500000,'Rent','Expense',{displayName:'Landlord'}),tx('a2',rent(2),-2500000,'Rent','Expense',{displayName:'Landlord'}),tx('a3',rent(3),-2500000,'Rent','Expense'),
  tx('b1',neft(1),-2500000,'Rent','Expense',{displayName:'Flat rent'})];
 assert.deepEqual(learnedCategories(list).get('upi:suresh@ybl|out'),{category:'Rent',type:'Expense',count:3,displayName:'Landlord'},'two of three named Landlord');
 assert.ok(payeeKeys(list[3]).includes('title:suresh patel|out'),'known by its narration’s title as well as yours');
 const out=applyLearned([tx('n1',rent(9),-2500000,'Uncategorized','Expense',{review:true}),tx('n2',neft(9),-2500000,'Uncategorized','Expense',{review:true})],{rules:[],transactions:list}).rows;
 assert.deepEqual([out[0].category,out[0].displayName,out[0].review],['Rent','Landlord',false]);
 assert.equal(out[1].category,'Rent','the NEFT row finds the renamed one by “Suresh Patel”');
});
test('similar payees: words of the narration’s title, without channels, numbers, UPI handles, company suffixes or cities',()=>{
 assert.deepEqual(payeeWords(tx('w',sbi('RAMESH KUM','ramesh@yb',1),-100,'Uncategorized','Expense')),['ramesh','kum']);
 assert.deepEqual(payeeWords(tx('w','IND*DECATHLON SPORTS INDIA P BENGALURU IN',-100,'Uncategorized','Expense')),['decathlon','sports']);
 assert.deepEqual(payeeWords(tx('w','UPI-9876543210@ybl-628599990007',-100,'Uncategorized','Expense')),[],'a phone-number UPI ID names no one');
 assert.deepEqual(payeeWords(tx('w','UPI/DR/628512345678/PAYMENT',-100,'Uncategorized','Expense')),[],'generic');
});
test('similar payees: a name cut short, a branch or city added; not a different person with the same first name',()=>{
 const list=[tx('a1',ramesh(1),-6000,'Groceries','Expense'),tx('d1','IND*DECATHLON SPORTS INDIA P BENGALURU IN',-349900,'Shopping','Expense'),
  tx('s1','UPI-SURESH PATEL-suresh@ybl-628533334442-RENT',-2500000,'Rent','Expense',{displayName:'Landlord'}),tx('k1','UPI-ANITA SHARMA-anita@ybl-628512340001-TUITION',-300000,'Education','Expense'),
  tx('p1','POS 412345XXXXXX1234 MEDPLUS PHARMACY KORAMANGALA',-125000,'Health','Expense')],index=similarPayees(list);
 const near=(d,amount=-6000)=>closestPayee(tx('n',d,amount,'Uncategorized',amount>0?'Income':'Expense',{review:true}),index);
 assert.deepEqual((({category,like,similar})=>({category,like,similar}))(near(sbi('RAMESH KUM','ramesh@yb',1))),{category:'Groceries',like:'Ramesh Kumar',similar:true},'SBI cuts the name short, another UPI ID');
 assert.equal(near('DECATHLON SPORTS INDIA PVT LTD BANGALORE').category,'Shopping','company suffix and city differ');
 assert.equal(near('POS 998877XXXXXX5678 MEDPLUS PHARMACY HSR LAYOUT').category,'Health','same first two words, another branch');
 const s=near(sbi('SURESH PAT','suresh.p@yb',2));assert.deepEqual([s.category,s.displayName],['Rent','Landlord'],'your title comes with it');
 assert.equal(near('UPI-ANITA S-anita.s@okaxis-628599990005').category,'Education','first name only: a name left incomplete');
 assert.equal(near('UPI-RAMESH SHARMA-rsharma@ybl-628599990001'),null,'Ramesh Sharma is not Ramesh Kumar');
 assert.equal(near('UPI-SURESH KUMAR-sk@ybl-628599990002'),null);
 assert.equal(near('UPI-ANITA SHARMA-anita.s@okaxis-628599990004',300000),null,'money in is a different habit');
 const two=similarPayees([...list,tx('r2','UPI-RAMESH SHARMA-rsharma@ybl-628599990001',-6000,'Health','Expense')]);
 assert.equal(closestPayee(tx('n','UPI-RAMESH-ramesh99@ybl-628599990003',-6000,'Uncategorized','Expense',{review:true}),two),null,'two Rameshes in different categories: no guess');
});
test('a similar payee fills in a row in Needs review and leaves it there to confirm; settled rows and exact payees as before',()=>{
 const state={rules:[],transactions:[tx('a1',ramesh(1),-6000,'Groceries','Expense'),tx('a2',ramesh(2),-6000,'Groceries','Expense'),tx('s1','UPI-SURESH PATEL-suresh@ybl-628533334442-RENT',-2500000,'Rent','Expense',{displayName:'Landlord'})]};
 const rows=[tx('n1',sbi('RAMESH KUM','ramesh@yb',1),-6000,'Uncategorized','Expense',{review:true}),tx('n2',sbi('SURESH PAT','suresh.p@yb',2),-2500000,'Uncategorized','Expense',{review:true}),
  tx('n3',sbi('RAMESH KUM','ramesh@yb',3),-6000,'Shopping','Expense'),tx('n4',ramesh(9),-6000,'Uncategorized','Expense',{review:true}),tx('n5','UPI-NEW SHOP-newshop@ybl-628512349999',-250,'Uncategorized','Expense',{review:true})];
 const out=applyLearned(rows,state);assert.deepEqual([out.count,out.similar],[1,2]);
 assert.deepEqual([out.rows[0].category,out.rows[0].review],['Groceries',true],'similar: filled in, still to confirm');
 assert.deepEqual([out.rows[1].category,out.rows[1].displayName,out.rows[1].review],['Rent','Landlord',true]);
 assert.equal(out.rows[2],rows[2],'the importer was already sure: untouched');
 assert.deepEqual([out.rows[3].category,out.rows[3].review],['Groceries',false],'exact payee seen twice: settled, as before');
 assert.equal(out.rows[4],rows[4],'nothing like it: Needs review');
 const learned=learnedCategories(state.transactions),index=similarPayees(state.transactions);
 assert.equal(suggestionFor(out.rows[0],learned,[],index),null,'already follows its match: nothing to suggest');
 assert.equal(matchFor(out.rows[0],learned,index).like,'Ramesh Kumar','but it is matched, for you to confirm');
 assert.equal(suggestionFor(rows[0],learned,[],index).category,'Groceries','an older row in Needs review gets the suggestion');
});
