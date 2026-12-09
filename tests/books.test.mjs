import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseCSV,guessMapping,mapRows,findPeriod,classify,categories,colors} from '../packages/domain/core.js';
import {statementBalances,accountBooks,addDays,statementOverlap,statementDiagnosis} from '../packages/domain/books.js';
import {taxTagFor,taxSummary,financialYear} from '../packages/domain/tax.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';
import {readSpreadsheet} from '../apps/web/public/spreadsheet.js';
import * as XLSX from '../apps/web/public/vendor/xlsx.mjs';

const headers={
 hdfc:['Date','Narration','Chq./Ref.No.','Value Dt','Withdrawal Amt.','Deposit Amt.','Closing Balance'],
 icici:['S No.','Value Date','Transaction Date','Cheque Number','Transaction Remarks','Withdrawal Amount (INR )','Deposit Amount (INR )','Balance (INR )'],
 sbi:['Txn Date','Value Date','Description','Ref No./Cheque No.','Debit','Credit','Balance'],
 axis:['Tran Date','CHQNO','PARTICULARS','DR','CR','BAL','SOL'],
 kotak:['Sl. No.','Transaction Date','Value Date','Description','Chq / Ref No.','Amount','Dr / Cr','Balance'],
};
test('column detection covers SBI, HDFC, ICICI, Axis and Kotak exports',()=>{
 assert.deepEqual(guessMapping(headers.hdfc),{date:0,description:1,amount:-1,debit:4,credit:5,direction:-1,balance:6,charges:-1});
 assert.deepEqual(guessMapping(headers.icici),{date:2,description:4,amount:-1,debit:5,credit:6,direction:-1,balance:7,charges:-1});
 assert.deepEqual(guessMapping(headers.sbi),{date:0,description:2,amount:-1,debit:4,credit:5,direction:-1,balance:6,charges:-1});
 assert.deepEqual(guessMapping(headers.axis),{date:0,description:2,amount:-1,debit:3,credit:4,direction:-1,balance:5,charges:-1});
 assert.deepEqual(guessMapping(headers.kotak),{date:1,description:3,amount:5,debit:-1,credit:-1,direction:6,balance:7,charges:-1});
});
test('bank preamble period, separators, footers, continuation lines and running balances',()=>{
 const csv=['Statement From : 01/10/26 To : 31/10/26','Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance','********,********,********,********,********,********,********',
  '01/10/26,Opening Balance,,,,,"10,000.00"','01/10/26,UPI-SWIGGY-swiggy@icici,0000123,01/10/26,450.00,,"9,550.00"',',PAYMENT FOR ORDER,,,,,','02/10/26,SALARY ACME,,02/10/26,,"50,000.00","59,550.00"',
  ',,,,,,','STATEMENT SUMMARY :-,,,,,,','Total,,,,450.00,"50,000.00",'].join('\n');
 const data=parseCSV(csv);assert.deepEqual(data.period,{from:'2026-10-01',to:'2026-10-31'});
 const r=mapRows(data,guessMapping(data.headers),'HDFC');
 assert.equal(r.transactions.length,2);assert.equal(r.invalid.length,0);assert.ok(r.skipped>=3);assert.equal(r.openingHint,1000000);
 assert.equal(r.transactions[0].description,'UPI-SWIGGY-swiggy@icici PAYMENT FOR ORDER');assert.equal(r.transactions[0].balance,955000);
 assert.equal(r.transactions[1].category,'Salary');
 assert.deepEqual(findPeriod('Account Statement  Start Date : 1 Apr 2026 ... End Date : 30 Jun 2026'),{from:'2026-04-01',to:'2026-06-30'});
});
test('running balance reconciles oldest-first and newest-first statements and pinpoints a missing row',()=>{
 const asc=[{date:'2026-10-01',amount:-45000,balance:955000},{date:'2026-10-02',amount:5000000,balance:5955000},{date:'2026-10-03',amount:-5000,balance:5950000}];
 assert.deepEqual(statementBalances(asc),{opening:1000000,closing:5950000,ascending:true,mismatches:[],checked:3});
 assert.deepEqual(statementBalances([...asc].reverse()),{opening:1000000,closing:5950000,ascending:false,mismatches:[],checked:3});
 const missing=[asc[0],asc[2]];assert.deepEqual(statementBalances(missing).mismatches,[1]);
 assert.equal(statementBalances([{date:'2026-10-01',amount:-100}]),null);
});
test('books check finds missing periods, balance breaks and statement differences',()=>{
 const account={id:'a',name:'HDFC',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false};
 const t=(id,statementId,date,amount)=>({id,statementId,date,amount,accountId:'a',account:'HDFC',description:'x',category:'Uncategorized',type:amount>0?'Income':'Expense',review:true});
 const state={accounts:[account],statements:[
  {id:'apr',accountId:'a',from:'2026-04-01',to:'2026-04-30',opening:100000,closing:150000},
  {id:'may',accountId:'a',from:'2026-05-01',to:'2026-05-31',opening:150000,closing:120000},
  {id:'jul',accountId:'a',from:'2026-07-01',to:'2026-07-31',opening:90000,closing:95000}],
  transactions:[t('1','apr','2026-04-10',50000),t('2','may','2026-05-10',-30000),t('3','jul','2026-07-05',5000)]};
 let b=accountBooks(state,'a');
 assert.deepEqual(b.gaps,[{from:'2026-06-01',to:'2026-06-30'}]);assert.equal(b.breaks[0].difference,-30000);
 assert.deepEqual(b.checks,{apr:0,may:0,jul:0});assert.equal(b.status,'attention');assert.deepEqual(b.balance,{amount:95000,date:'2026-07-31'});
 state.statements.push({id:'jun',accountId:'a',from:'2026-06-01',to:'2026-06-30',opening:120000,closing:90000});state.transactions.push(t('4','jun','2026-06-20',-30000));
 b=accountBooks(state,'a');assert.equal(b.status,'balanced');assert.equal(b.issues,0);assert.equal(b.overall,0);
 state.transactions=state.transactions.filter(x=>x.id!=='4');b=accountBooks(state,'a');assert.equal(b.checks.jun,-30000);assert.equal(b.status,'attention');
 assert.equal(addDays('2026-02-28',1),'2026-03-01');
});
test('statements without confirmed periods only report long gaps',()=>{
 const tx=(id,s,date)=>({id,statementId:s,date,amount:-100,accountId:'a'});
 const state={statements:[{id:'s1',accountId:'a'},{id:'s2',accountId:'a'},{id:'s3',accountId:'a'}],transactions:[tx('1','s1','2026-04-03'),tx('2','s1','2026-04-28'),tx('3','s2','2026-05-02'),tx('4','s2','2026-05-29'),tx('5','s3','2026-07-02')]};
 const b=accountBooks(state,'a');assert.deepEqual(b.gaps,[{from:'2026-05-30',to:'2026-07-01'}]);assert.equal(b.status,'attention');
});
test('an overlapping statement finds rows already imported and is trimmed to the days not yet covered',()=>{
 const tx=(id,date,amount,balance,description='x',statementId='oct')=>({id,statementId,date,amount,balance,description,accountId:'a'});
 // October is imported: opening 10,000.00, closing 38,050.00.
 const state={accounts:[{id:'a',name:'HDFC',type:'Savings'}],statements:[{id:'oct',accountId:'a',name:'oct.csv',from:'2026-10-01',to:'2026-10-31',opening:1000000,closing:3805000}],
  transactions:[tx('1','2026-10-03',5000000,6000000),tx('2','2026-10-10',-45000,5955000),tx('3','2026-10-20',-2000000,3955000,'NEFT-RENT LANDLORD'),tx('4','2026-10-28',-150000,3805000,'BILLPAY ELECTRICITY')]};
 // 15 Oct – 15 Nov from another export: the October rows read differently but carry the same running balances.
 const row=(date,amount,balance,description='y')=>({date,amount,balance,description});
 const nov=[row('2026-10-20',-2000000,3955000,'NEFT-RENT LANDLORD REF 88123'),row('2026-10-28',-150000,3805000,'BILLPAY ELECTRICITY BESCOM'),row('2026-11-03',5000000,8805000),row('2026-11-08',-80000,8725000)];
 let o=statementOverlap(state,'a',nov,{from:'2026-10-15',to:'2026-11-15',opening:5955000,closing:8725000});
 assert.deepEqual(o.matched,[true,true,false,false]);assert.deepEqual(o.overlaps.map(s=>s.id),['oct']);
 // Starts the day after October ends, with October's closing balance carried from the file's own figures.
 assert.deepEqual(o.trim,{from:'2026-11-01',to:'2026-11-15',opening:3805000,closing:8725000});
 // Only the closing balance known: the opening is worked back from it.
 assert.equal(statementOverlap(state,'a',nov,{from:'2026-10-15',to:'2026-11-15',closing:8725000}).trim.opening,3805000);
 // Overlapping October's start: trimmed to end the day before, closing balance carried forward to that day.
 const sep=[row('2026-09-20',-10000,1010000),row('2026-10-03',5000000,6000000)];
 o=statementOverlap(state,'a',sep,{from:'2026-09-15',to:'2026-10-15',opening:1020000,closing:5955000});
 assert.deepEqual(o.matched,[false,true]);assert.deepEqual(o.trim,{from:'2026-09-15',to:'2026-09-30',opening:1020000,closing:1010000});
 // Spanning across October (new days on both sides): duplicates still found, but the statement keeps its period.
 o=statementOverlap(state,'a',[...sep,...nov],{from:'2026-09-15',to:'2026-11-15',opening:1020000,closing:8725000});
 assert.equal(o.trim,null);assert.deepEqual(o.matched,[false,true,true,true,false,false]);
 // Entirely inside October: nothing to trim to.
 assert.equal(statementOverlap(state,'a',nov.slice(0,2),{from:'2026-10-15',to:'2026-10-31'}).trim,null);
 // No balance column: on a covered day the same date and amount is the same row, but not on a day nothing covers yet.
 const bare=[row('2026-10-20',-2000000,undefined,'RENT'),row('2026-11-03',5000000,undefined)];
 state.transactions.push(tx('5','2026-11-03',5000000,undefined,'SALARY','phone'));
 assert.deepEqual(statementOverlap(state,'a',bare,{}).matched,[true,false]);
 // Same day and amount but a different running balance is a different transaction; each existing row matches once.
 assert.deepEqual(statementOverlap(state,'a',[row('2026-10-20',-2000000,1234500)],{}).matched,[false]);
 assert.deepEqual(statementOverlap(state,'a',[row('2026-10-20',-2000000),row('2026-10-20',-2000000)],{}).matched,[true,false]);
});
test('investment accounts have no opening or closing balance: only coverage is checked',()=>{
 const mf={id:'mf',name:'Mutual funds',bank:'',type:'Investment',last4:'',currency:'INR',archived:false};
 const t=(id,statementId,date,amount)=>({id,statementId,date,amount,accountId:'mf'});
 // A balance typed in earlier (meaningless for a fund) must not produce a balance, a break, a check or a prompt.
 const state={accounts:[mf],statements:[
  {id:'q1',accountId:'mf',from:'2026-04-01',to:'2026-06-30',opening:0,closing:999},
  {id:'q2',accountId:'mf',from:'2026-07-01',to:'2026-09-30'}],
  transactions:[t('1','q1','2026-04-05',500000),t('2','q2','2026-07-05',500000)]};
 let b=accountBooks(state,'mf');
 assert.equal(b.investment,true);assert.equal(b.status,'covered');assert.equal(b.balance,null);assert.equal(b.issues,0);
 assert.deepEqual(b.breaks,[]);assert.deepEqual(b.checks,{q1:null,q2:null});assert.equal(b.overall,null);
 assert.deepEqual([b.statements[0].opening,b.statements[0].closing],[null,null]);
 // A missing quarter is still a gap to close.
 state.statements.push({id:'q4',accountId:'mf',from:'2027-01-01',to:'2027-03-31'});
 b=accountBooks(state,'mf');assert.deepEqual(b.gaps,[{from:'2026-10-01',to:'2026-12-31'}]);assert.equal(b.status,'attention');
 // A bank account without balances still asks for them.
 const bank={...mf,id:'b',type:'Savings'};
 b=accountBooks({accounts:[bank],statements:[{id:'s',accountId:'b',from:'2026-04-01',to:'2026-04-30'}],transactions:[]},'b');
 assert.equal(b.investment,false);assert.equal(b.status,'unverified');
});
test('find and fix explains why a statement does not reconcile',()=>{
 const tx=(id,statementId,date,amount,balance,extra={})=>({id,statementId,date,amount,...(balance===undefined?{}:{balance}),description:id,accountId:'a',...extra});
 // 1. Card cut-off: a purchase on 11 Jun printed on the statement that starts 13 Jun. Each statement is off by the
 // opposite amount; dating the row inside the statement it was printed on fixes both.
 const card={accounts:[{id:'a',name:'Card',type:'Credit card'}],statements:[
  {id:'c1',accountId:'a',name:'(1).pdf',from:'2026-05-13',to:'2026-06-12',opening:0,closing:-60000,created:'2026-06-20T00:00:00Z'},
  {id:'c2',accountId:'a',name:'(2).pdf',from:'2026-06-13',to:'2026-07-12',opening:-60000,closing:-112400,created:'2026-07-20T00:00:00Z'}],
  transactions:[tx('p1','c1','2026-05-20',-60000),tx('p2','c2','2026-06-11',-52400)]};
 assert.deepEqual(accountBooks(card,'a').checks,{c1:52400,c2:-52400});
 for(const id of ['c1','c2']){const d=statementDiagnosis(card,id);assert.equal(d.cutoff.length,1);assert.equal(d.cutoff[0].row.id,'p2');assert.equal(d.cutoff[0].statement.id,'c2');assert.equal(d.cutoff[0].date,'2026-06-13');}
 card.transactions[1].date='2026-06-13';assert.deepEqual(accountBooks(card,'a').checks,{c1:0,c2:0});
 // 2. Counted twice: an overlapping export imported before duplicates were matched across narrations.
 const bank={accounts:[{id:'a',name:'Bank',type:'Savings'}],statements:[
  {id:'oct',accountId:'a',name:'oct.pdf',from:'2026-10-01',to:'2026-10-31',opening:100000,closing:50000,created:'2026-11-01T00:00:00Z'},
  {id:'nov',accountId:'a',name:'nov.xls',from:'2026-10-15',to:'2026-11-15',opening:100000,closing:30000,created:'2026-11-16T00:00:00Z'}],
  transactions:[tx('r1','oct','2026-10-20',-50000,50000),tx('r2','nov','2026-10-20',-50000,50000),tx('r3','nov','2026-11-03',-20000,30000)]};
 assert.deepEqual(accountBooks(bank,'a').checks,{oct:50000,nov:50000});
 let d=statementDiagnosis(bank,'oct');
 assert.equal(d.difference,50000);assert.equal(d.duplicates.length,1);assert.equal(d.duplicates[0].certain,true);assert.equal(d.duplicates[0].extra,'r2','keep the row from the statement being checked');
 assert.deepEqual(d.exact.map(t=>t.id),['r1','r2']);assert.equal(d.runningBreak,null);
 assert.equal(statementDiagnosis(bank,'nov').duplicates[0].extra,'r1');
 // Same day and amount with different running balances: two real payments, not a duplicate.
 bank.transactions.push(tx('r4','oct','2026-10-20',-50000,0));assert.equal(statementDiagnosis(bank,'oct').duplicates.length,1);
 // A row with a receipt is never the one suggested for deletion (its file would go with it).
 bank.transactions[1].receipts=[{id:'f1',name:'bill.jpg',addedAt:'2026-11-17T00:00:00Z'}];bank.transactions.pop();
 assert.equal(statementDiagnosis(bank,'oct').duplicates[0].extra,'r1');
 // 3. A row the parser missed: the running balance pinpoints where.
 const gap={accounts:[{id:'a',name:'Bank',type:'Savings'}],statements:[{id:'s',accountId:'a',name:'s.pdf',from:'2026-11-01',to:'2026-11-30',opening:100000,closing:70000,created:'2026-12-01T00:00:00Z'}],
  transactions:[tx('m1','s','2026-11-02',-10000,90000),tx('m2','s','2026-11-10',-10000,70000)]};
 d=statementDiagnosis(gap,'s');
 assert.equal(d.difference,-10000);assert.deepEqual({after:d.runningBreak.after.id,row:d.runningBreak.row.id,expected:d.runningBreak.expected,printed:d.runningBreak.printed,delta:d.runningBreak.delta},{after:'m1',row:'m2',expected:80000,printed:70000,delta:-10000});
 // Newest-first files are walked the other way.
 gap.transactions.reverse();d=statementDiagnosis(gap,'s');assert.deepEqual([d.runningBreak.after.id,d.runningBreak.row.id,d.runningBreak.delta],['m2','m1',10000]);
 // A phone entry duplicating a statement row (no balance on the phone side) is likely, and the phone row is the extra.
 gap.transactions.push({id:'ph',source:'message',date:'2026-11-10',amount:-10000,description:'UPI',accountId:'a'});
 d=statementDiagnosis(gap,'s');assert.equal(d.duplicates.length,1);assert.equal(d.duplicates[0].certain,false);assert.equal(d.duplicates[0].extra,'ph');
 // Two identical rows from the same import without balances can be two real payments: not flagged.
 assert.equal(statementDiagnosis({...gap,transactions:[tx('x1','s','2026-11-05',-500),tx('x2','s','2026-11-05',-500)]},'s').duplicates.length,0);
 assert.equal(statementDiagnosis(gap,'missing'),null);
 // Add the missing row: the break's amount, dated between its neighbours, inserted before the later row in file order.
 for(const newestFirst of [false,true]){
  const m={accounts:[{id:'a',name:'Bank',type:'Savings'}],statements:[{id:'s',accountId:'a',name:'s.pdf',from:'2026-11-01',to:'2026-11-30',opening:100000,closing:70000,created:'2026-12-01T00:00:00Z'}],
   transactions:[tx('m1','s','2026-11-02',-10000,90000),tx('m2','s','2026-11-10',-10000,70000)]};
  if(newestFirst)m.transactions.reverse();
  const g=statementDiagnosis(m,'s').missing;assert.deepEqual(g,{amount:-10000,before:newestFirst?'m1':'m2',from:'2026-11-02',to:'2026-11-10'});
  m.transactions.splice(m.transactions.findIndex(t=>t.id===g.before),0,tx('new','s','2026-11-05',g.amount));
  const after=statementDiagnosis(m,'s');assert.equal(after.difference,0);assert.equal(after.runningBreak,null);assert.equal(after.missing,null);
 }
 // No running balance and nothing counted twice: the whole difference, anywhere in the period.
 const flat={accounts:[{id:'a',name:'Card',type:'Credit card'}],statements:[{id:'s',accountId:'a',name:'s.pdf',from:'2026-10-12',to:'2026-11-11',opening:0,closing:-500000,created:'2026-11-12T00:00:00Z'}],
  transactions:[tx('c1','s','2026-10-20',-287850)]};
 assert.deepEqual(statementDiagnosis(flat,'s').missing,{amount:-212150,before:null,from:'2026-10-12',to:'2026-11-11'});
 // When rows were counted twice, deleting is the fix, not adding.
 assert.equal(statementDiagnosis(bank,'oct').missing,null);
});
test('Indian narrations map to bookkeeping categories by direction',()=>{
 assert.equal(categories.length,colors.length);
 const c=(d,a)=>classify(d,a).category;
 assert.equal(c('ATW-512345XXXXXX1234-S1ANMU12-MUMBAI',-500000),'Cash withdrawal');
 assert.equal(c('NACH-DR-LIC OF INDIA-123',-1200000),'Insurance');
 assert.equal(c('ACH D- BAJAJ FINANCE LTD-EMI',-850000),'Loan EMI');
 assert.equal(c('ITNS 280 ADVANCE TAX',-2500000),'Taxes');
 assert.equal(c('SMS CHRGS FOR QTR',-1770),'Fees & charges');
 assert.equal(c('ACH C- INFOSYS LTD DIV',150000),'Dividends');
 assert.equal(c('INT.PD:01-07-2026 TO 30-09-2026',23400),'Interest');
 assert.equal(c('BIL/ONL/0012/TATA POWER',-180000),'Bills & utilities');
 assert.equal(c('UPI/DR/1234/SWIGGY INSTAMART/YESB',-50000),'Groceries');
 assert.equal(c('RENT FOR OCT',-2500000),'Rent');assert.equal(c('RENT FROM TENANT',2500000),'Rental income');
 assert.equal(classify('CASH DEP CDM MUMBAI',1000000).type,'Transfer');
});
test('tax tags suggest ITR heads and deductions, and explicit tags win',()=>{
 const t=(description,amount,category,extra={})=>({description,amount,category,type:amount>0?'Income':'Expense',...extra});
 assert.equal(taxTagFor(t('SALARY ACME',10000000,'Salary')).id,'salary');
 assert.equal(taxTagFor(t('FD INT CR',50000,'Interest')).id,'interest-deposit');
 assert.equal(taxTagFor(t('SB INT',5000,'Interest')).id,'interest-savings');
 assert.equal(taxTagFor(t('STAR HEALTH PREMIUM',-2500000,'Insurance')).id,'80d');
 assert.equal(taxTagFor(t('ICICI LOMBARD MOTOR',-900000,'Insurance')),null);
 assert.equal(taxTagFor(t('PPF DEPOSIT',-15000000,'Investments')).id,'80c');
 assert.equal(taxTagFor(t('HOME LOAN EMI HDFC',-4500000,'Loan EMI')).id,'24b');
 assert.equal(taxTagFor(t('SALARY ACME',10000000,'Salary',{taxTag:'none'})),null);
 assert.equal(taxTagFor(t('Client',500000,'Uncategorized',{taxTag:'business'})).source,'Your tag');
 const s=taxSummary([t('SALARY',10000000,'Salary'),t('UPI FROM FRIEND',200000,'Uncategorized'),t('PPF',-15000000,'Investments'),t('LIC',-1000000,'Insurance')]);
 assert.equal(s.income[0].amount,10000000);assert.deepEqual(s.untagged,{amount:200000,count:1});assert.equal(s.deductions[0].id,'80c');assert.equal(s.deductions[0].amount,16000000);assert.equal(s.deductions[0].suggested,2);
 assert.equal(financialYear('2026-03-31'),2025);assert.equal(financialYear('2026-04-01'),2026);
});
const ledger=()=>({schemaVersion:2,initialized:true,rules:[],accounts:[{id:'a',name:'HDFC',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false}],
 statements:[{id:'s',accountId:'a',account:'HDFC',name:'s.xlsx',count:1,created:'2026-10-16T00:00:00Z',from:'2026-10-01',to:'2026-10-31',opening:-50000,closing:100000}],
 transactions:[{id:'t',statementId:'s',accountId:'a',account:'HDFC',date:'2026-10-02',description:'PPF',amount:-10000,balance:90000,category:'Investments',type:'Transfer',review:false,taxTag:'80c'}]});
test('server keeps statement periods, balances and tax tags, and rejects malformed values',()=>{
 const v=validateLedger(ledger());assert.deepEqual([v.statements[0].from,v.statements[0].to,v.statements[0].opening,v.statements[0].closing],['2026-10-01','2026-10-31',-50000,100000]);
 assert.equal(v.transactions[0].balance,90000);assert.equal(v.transactions[0].taxTag,'80c');
 const blank=ledger();blank.transactions[0].taxTag='';assert.equal(validateLedger(blank).transactions[0].taxTag,undefined);
 for(const change of [s=>{s.statements[0].from='2026-11-01'},s=>{delete s.statements[0].to},s=>{s.statements[0].opening=1.5},s=>{s.transactions[0].balance='90000'},s=>{s.transactions[0].taxTag='80Z'}]){const s=ledger();change(s);assert.throws(()=>validateLedger(s));}
});
test('Excel statements: XLSX date cells and legacy XLS text rows import with balances',async()=>{
 const rows=[['HDFC BANK Ltd.'],['Statement From : 01/10/2026 To : 31/10/2026'],headers.hdfc,['**','**'],[{t:'n',v:46296,z:'m/d/yy'},'UPI-RAHUL SHARMA-rahul@okhdfcbank','0000123',{t:'n',v:46296,z:'m/d/yy'},1250.5,'',8749.5],[{t:'n',v:46298,z:'m/d/yy'},'NEFT CR-ACME PRIVATE LTD','N123',{t:'n',v:46298,z:'m/d/yy'},'',50000,58749.5]];
 const sheet=XLSX.utils.aoa_to_sheet(rows.map(r=>r.map(c=>typeof c==='object'?null:c)));
 for(const [r,c] of [[4,0],[4,3],[5,0],[5,3]])sheet[XLSX.utils.encode_cell({r,c})]={t:'n',v:rows[r][c].v,z:'m/d/yy'};
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Statement');
 for(const bookType of ['xlsx','biff8']){
  const data=await readSpreadsheet(XLSX.write(book,{type:'array',bookType}));
  assert.deepEqual(data.period,{from:'2026-10-01',to:'2026-10-31'});
  const r=mapRows(data,guessMapping(data.headers),'HDFC');
  assert.deepEqual(r.transactions.map(t=>[t.date,t.amount,t.balance]),[['2026-10-01',-125050,874950],['2026-10-03',5000000,5874950]],bookType);
  assert.deepEqual(statementBalances(r.transactions).mismatches,[]);
 }
 await assert.rejects(readSpreadsheet(new TextEncoder().encode('not a workbook at all').buffer));
});
test('browser copies of shared domain modules are identical',()=>{
 for(const file of ['books.js','tax.js','accounts.js','transfers.js','recurring.js','preferences.js','categories.js','investments.js','capture.js','insights.js','tags.js','learn.js','budgets.js','tax-rules.js','income-tax.js','tax-profile.js','contracting.js','remittances.js','business.js','depreciation.js','ca-export.js','pdf-writer.js','invoice-document.js','ca-access.js'])assert.equal(readFileSync(new URL('../packages/domain/'+file,import.meta.url),'utf8'),readFileSync(new URL('../apps/web/public/'+file,import.meta.url),'utf8'),file);
});
test('review fixes: unreadable rows with figures are reported, footers stop parsing, period ignores narrations',()=>{
 const data=parseCSV(['Date,Narration,Debit,Credit,Balance','2026.10.01,COFFEE,"1.234,56",,','01/10/2026,RENT FROM 01/09/2026 TO 30/09/2026,,500.00,500.00','STATEMENT SUMMARY,,,,','01/10/2026,Should not import,1.00,,'].join('\n'));
 assert.equal(data.period,null);
 const r=mapRows(data,guessMapping(data.headers),'HDFC');assert.deepEqual(r.invalid,[2]);assert.equal(r.transactions.length,1);
 const s=taxSummary([{description:'GIFT FROM PARENT',amount:500000,category:'Uncategorized',type:'Income',taxTag:'none'}]);assert.deepEqual(s.untagged,{amount:0,count:0});
});
