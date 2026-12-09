// Live checks for the Tax page: its address and nav entry, the estimate as you type the handoff case, a raise that
// applies only from its date, a tab per regime with its own deductions, saving and reloading, tax payments (recorded from
// a bank debit, dismissed, added, edited and removed by hand) with the shortfall they leave, a save from an older tab that
// does not know about either, and the phone layout. The tax year is fixed at 2026-27, so the checks do not depend on today. Synthetic ledger on a disposable account.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {insightsLedger} from './fixtures/insights-ledger.mjs';
import {advanceTaxSchedule} from '../packages/domain/income-tax.js';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.LEDGER_URL||'https://ledger.chirayupatel.dev';
const user={name:'Tax QA',email:`bank-qa-${randomUUID()}@example.test`,password:randomBytes(24).toString('base64url')};
function operator(script,input){return new Promise((resolve,reject)=>{const child=spawn('sudo',['-n','docker','compose','exec','-T','api',...script],{stdio:['pipe','ignore','ignore']});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Operator step failed')));child.stdin.end(JSON.stringify(input));});}
const remove=()=>operator(['node','--input-type=module','-e',`import {pool} from './apps/api/dist/apps/api/src/database.js';let s='';for await(const c of process.stdin)s+=c;const {email}=JSON.parse(s);if(!/^bank-qa-[a-f0-9-]+@example\\.test$/.test(email))throw Error('Unexpected email');await pool.query('DELETE FROM "user" WHERE email=$1',[email]);await pool.end();`],user);
const browser=await chromium.launch({headless:true}),problems=[];let created=false;
try{
 await operator(['node','apps/api/dist/apps/api/src/create-account.js'],user);created=true;
 const context=await browser.newContext({viewport:{width:1400,height:1000}}),page=await context.newPage();
 page.on('pageerror',e=>problems.push('pageerror: '+e.message));page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|Refused to/i.test(m.text()))problems.push('csp: '+m.text())});
 page.on('dialog',d=>d.accept());
 assert.equal((await context.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:user.email,password:user.password}})).status(),200);
 const get=async()=>(await context.request.get(base+'/api/ledger')).json();
 // Two income tax debits from the bank, added from messages: the June and September challans.
 const challan=(id,date,rupees)=>({id,date,description:'ITNS 280 ADVANCE TAX CHALLAN',amount:-rupees*100,account:'HDFC Savings',accountId:'h',category:'Taxes',type:'Expense',review:false,source:'message'});
 // And two credits from abroad: a client payment through Wise and your own savings through Remitly.
 const credit=(id,date,description,paise)=>({id,date,description,amount:paise,account:'HDFC Savings',accountId:'h',category:'Other income',type:'Income',review:true,source:'message'});
 let data=await get();const fixture=insightsLedger();data.state={...fixture,transactions:[...fixture.transactions,challan('tax-jun','2026-06-10',330000),challan('tax-sep','2026-09-15',600000),credit('cr-wise','2026-11-05','NEFT CR WISE PAYMENTS LIMITED',85539717),credit('cr-remitly','2026-12-01','INWARD REMITTANCE REMITLY INC',18885000)],taxProfile:{year:2026}};assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),200);
 const results=page.locator('#tax-results'),field=name=>page.locator(`#tax-form [data-tax="${name}"]`),toast=page.locator('#toast');

 // 1. The sidebar links to the Tax page, which asks for what it needs.
 await page.goto(base+'/');await page.locator('aside a[data-page="tax"]').click();await page.waitForURL(base+'/tax');
 await results.getByText(/Enter your hours a month, hourly rate, exchange rate/).waitFor();
 assert.match(await page.locator('.tax-disclaimer').innerText(),/Estimates, not tax advice[\s\S]*Unverified rules/);

 // 2. The handoff case, typed in: 200 hours at $45 and ₹95 from May, ₹4L of expenses.
 await field('scenario.hoursPerMonth').fill('200');await field('scenario.centsPerHour').fill('45');await field('scenario.rateE4').fill('95');
 await field('scenario.fromMonth').fill('2026-05');await field('scenario.expensesPaise').fill('400000');
 await results.locator('.metric-value',{hasText:'₹26,10,040'}).waitFor();
 assert.match(await results.locator('.metrics').innerText(),/₹94,05,000[\s\S]*₹90,05,000[\s\S]*₹26,10,040/);
 assert.match(await results.innerText(),/Tax audit: receipts[\s\S]*Presumptive limit: receipts/,'both warnings, in words');
 assert.equal(await field('scenario.expensesPaise').evaluate(el=>el===document.activeElement),true,'typing keeps the field focused');

 // 3. A raise to $55 from 1 January: only January to March change.
 await field('scenario.raise.centsPerHour').fill('55');await field('scenario.raise.from').fill('2027-01-01');
 await results.locator('.metric-value',{hasText:'₹28,05,660'}).waitFor();
 await page.locator('.tax-months summary').click();
 const rates=await page.locator('.tax-months tbody tr').evaluateAll(rows=>rows.map(r=>r.cells[1].textContent));
 assert.deepEqual(rates,[...Array(8).fill('$45/hr'),...Array(3).fill('$55/hr')]);
 await field('scenario.hoursPerMonth').fill('abc');await page.waitForTimeout(150);
 assert.equal(await field('scenario.hoursPerMonth').getAttribute('aria-invalid'),'true');await results.locator('.metric-value',{hasText:'₹28,05,660'}).waitFor();
 await field('scenario.hoursPerMonth').fill('200');

 // 4. The old regime has its own tab, with its deductions; the new regime stays the one you file under.
 await page.locator('#tax-tab-old').click();await results.locator('[data-tax="oldRegime.c80"]').fill('200000');
 await results.locator('#tax-panel').getByText('capped at ₹1,50,000').waitFor();
 assert.match(await results.locator('#tax-panel').innerText(),/Total tax[\s\S]*₹30,20,160/);
 await page.locator('#tax-tab-old').press('ArrowLeft');assert.equal(await page.locator('#tax-tab-new').getAttribute('aria-selected'),'true','arrow keys move between tabs');

 // 5. Save, reload: the assumptions are kept.
 await page.locator('#tax-save').click();await toast.getByText('Tax assumptions saved').waitFor();
 const saved=(await get()).state.taxProfile;
 assert.deepEqual(saved.scenario,{fromMonth:'2026-05',hoursPerMonth:20000,centsPerHour:4500,rateE4:950000,expensesPaise:40000000,raise:{centsPerHour:5500,from:'2027-01-01'}});
 assert.deepEqual([saved.year,saved.oldRegime],[2026,{c80:20000000}]);
 await page.reload();await results.locator('.metric-value',{hasText:'₹28,05,660'}).waitFor();

 // 6. Tax payments, with the $55 raise saved (tax ₹28,05,660): record the June challan the bank shows, say the September
 // debit is not one, add it by hand instead (a PAN is refused as a challan reference), edit it, then remove it.
 const payments=page.locator('#tax-payments'),row=date=>page.locator('.tax-schedule tbody tr',{hasText:date});
 assert.equal(await payments.locator('.tax-found').count(),2,'both challans are suggested');
 await payments.locator('.tax-found',{hasText:'10 Jun 2026'}).getByRole('button',{name:'Record'}).click();await toast.getByText(/Recorded ₹3,30,000\.00 paid on/).waitFor();
 await row('15 Jun 2026').getByText('Short ₹90,849').waitFor();
 await payments.locator('.tax-found',{hasText:'15 Sept 2026'}).getByRole('button',{name:'Not this'}).click();await toast.getByText('No longer suggested as a tax payment').waitFor();
 assert.equal(await payments.locator('.tax-found').count(),0);
 const form=page.locator('#tax-pay-form');
 await form.locator('[name="paidOn"]').fill('2026-09-15');await form.locator('[name="amount"]').fill('600000');await form.locator('[name="challanRef"]').fill('ABCDE1234F');
 await form.locator('#tax-pay-save').click();await toast.getByText(/never your PAN/).waitFor();assert.equal(await form.locator('[name="challanRef"]').getAttribute('aria-invalid'),'true');
 await form.locator('[name="challanRef"]').fill('0510308-15092026-00007');await form.locator('#tax-pay-save').click();await toast.getByText(/Recorded ₹6,00,000\.00 paid on/).waitFor();
 await row('15 Sept 2026').getByText('Short ₹3,32,547').waitFor();
 // The interest so far depends on which dates have passed (₹12,699 before 15 Dec 2026), so work it out for today in India.
 const istToday=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}),interest=advanceTaxSchedule({tax:280566000,year:2026,today:istToday,payments:[{date:'2026-06-10',amount:33000000},{date:'2026-09-15',amount:60000000}]}).interest;
 assert.match(await page.locator('.tax-schedule').innerText(),new RegExp(`Deferral interest so far: ₹${(Math.round(interest/100)).toLocaleString('en-IN')}\\b`));
 await payments.locator('.report-line',{hasText:'challan 0510308-15092026-00007'}).getByRole('button',{name:'Edit'}).click();
 await form.locator('[name="amount"]').fill('700000');await form.locator('#tax-pay-save').click();await toast.getByText('Payment updated').waitFor();
 await row('15 Sept 2026').getByText('Short ₹2,32,547').waitFor();
 await payments.getByRole('button',{name:'Remove the 15 Sept 2026 payment'}).click();await toast.getByText(/Payment removed/).waitFor();
 await row('15 Sept 2026').getByText('Short ₹9,32,547').waitFor();
 let state=(await get()).state;
 assert.deepEqual(state.taxPayments.map(p=>[p.paidOn,p.amountPaise,p.kind,p.transactionId]),[['2026-06-10',33000000,'advance','tax-jun']]);
 assert.deepEqual(state.taxProfile.notPayments,['tax-sep']);assert.equal(state.taxProfile.scenario.raise.centsPerHour,5500,'the assumptions are untouched');

 // 7. Income: the rate history. The first rate you add brings over the $45 and the $55 raise from the assumptions, so
 // the estimate does not move; a $60 rate from 1 March changes only March (₹28,38,260); removing it puts it back.
 await page.locator('#tax-view-income').click();const rateCard=page.locator('#tax-rates'),rateForm=page.locator('#tax-rate-form');
 await rateCard.getByText(/Your assumptions use \$45\/hr, then \$55\/hr from 01 Jan 2027/).waitFor();
 await rateForm.locator('[name="effectiveFrom"]').fill('2027-01-01');await rateForm.locator('[name="rate"]').fill('55');await rateForm.locator('[name="note"]').fill('Raise agreed');
 await rateForm.locator('#tax-rate-save').click();await toast.getByText('$55/hr from 01 Jan 2027').waitFor();
 state=(await get()).state;
 assert.deepEqual(state.rates.map(r=>[r.effectiveFrom,r.centsPerHour,r.note]),[['2026-04-01',4500,'From your assumptions'],['2027-01-01',5500,'Raise agreed']]);
 assert.equal('centsPerHour' in state.taxProfile.scenario||'raise' in state.taxProfile.scenario,false,'the assumptions’ rate moved to the history');
 await rateForm.locator('[name="effectiveFrom"]').fill('2027-01-01');await rateForm.locator('[name="rate"]').fill('50');await rateForm.locator('#tax-rate-save').click();await toast.getByText(/already starts on 01 Jan 2027/).waitFor();
 await rateForm.locator('[name="effectiveFrom"]').fill('2027-03-01');await rateForm.locator('[name="rate"]').fill('60');await rateForm.locator('#tax-rate-save').click();await toast.getByText('$60/hr from 01 Mar 2027').waitFor();
 await page.locator('#tax-view-estimate').click();await results.locator('.metric-value',{hasText:'₹28,38,260'}).waitFor();
 assert.match(await page.locator('#tax-form').innerText(),/from your rate history \(3 rates\)/);
 await page.locator('#tax-view-estimate').press('ArrowRight');await rateCard.waitFor();
 await rateCard.getByRole('button',{name:'Remove the rate from 01 Mar 2027'}).click();await toast.getByText(/Rate removed/).waitFor();
 await page.locator('#tax-view-estimate').click();await results.locator('.metric-value',{hasText:'₹28,05,660'}).waitFor();

 // 8. Income: a January invoice, pre-filled at the $55 rate in force on 1 January and due 30 days after issue; a used
 // number is refused; it is sent, paid with $10 lost to bank fees, then edited to 172.5 hours ($9,487.50).
 await page.locator('#tax-view-income').click();const invoices=page.locator('#tax-invoices'),inv=page.locator('#tax-inv-form'),invRow=()=>invoices.locator('tbody tr',{hasText:'2026-001'});
 await page.locator('#tax-inv-new').click();await inv.waitFor();
 await inv.locator('[name="period"]').fill('2027-01');await inv.locator('[name="number"]').fill('2026-001');await inv.locator('[name="hours"]').fill('200');
 assert.equal(await inv.locator('[name="rate"]').inputValue(),'55','the rate in force on 1 January');
 await inv.locator('[name="issuedOn"]').fill('2027-01-31');assert.equal(await inv.locator('[name="dueOn"]').inputValue(),'2027-03-02','due 30 days later');
 await inv.locator('#tax-inv-amount').getByText('$11,000.00').waitFor();
 await inv.locator('#tax-inv-save').click();await toast.getByText('Invoice 2026-001 added').waitFor();await invRow().getByText('Draft').waitFor();
 await page.locator('#tax-inv-new').click();await inv.locator('[name="number"]').fill('2026-001');await inv.locator('#tax-inv-save').click();await toast.getByText('Invoice number 2026-001 is already used.').waitFor();
 await page.locator('#tax-inv-cancel').click();
 await invRow().getByRole('button',{name:'Mark sent'}).click();await toast.getByText('Invoice 2026-001 marked as sent').waitFor();await invRow().getByText(/^(Sent|Overdue)$/).waitFor();
 await invRow().getByRole('button',{name:'Mark paid'}).click();assert.equal(await inv.locator('[name="paid"]').inputValue(),'11000','the full amount by default');
 await inv.locator('[name="paidOn"]').fill('2027-02-20');await inv.locator('[name="paid"]').fill('10990');await inv.locator('#tax-inv-save').click();await toast.getByText('Invoice 2026-001 saved').waitFor();
 await invRow().getByText('Paid 20 Feb 2027').waitFor();
 assert.match(await page.locator('.tax-page .metrics').innerText(),/Billed this year[\s\S]*?\$11,000\.00[\s\S]*Received[\s\S]*?\$10,990\.00[\s\S]*?\$10\.00 less than billed/);
 await invRow().getByRole('button',{name:'Edit'}).click();await inv.locator('[name="hours"]').fill('172.5');await inv.locator('#tax-inv-amount').getByText('$9,487.50').waitFor();
 await inv.locator('#tax-inv-save').click();await toast.getByText('Invoice 2026-001 saved').waitFor();
 state=(await get()).state;
 assert.deepEqual(state.invoices.map(v=>[v.number,v.period,v.hours,v.centsPerHour,v.amountCents,v.status,v.paidOn,v.paidCents,v.dueOn]),[['2026-001','2027-01',17250,5500,948750,'paid','2027-02-20',1099000,'2027-03-02']]);

 // 9. A save from an older tab that knows none of the tax data keeps all of it; then the invoice is removed.
 data=await get();const {taxProfile,taxPayments,rates:keptRates,invoices:keptInvoices,...older}=data.state;
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data:{state:older,revision:data.revision,action:'Older tab'}})).status(),200);
 state=(await get()).state;assert.deepEqual([state.taxProfile,state.taxPayments,state.rates,state.invoices],[taxProfile,taxPayments,keptRates,keptInvoices]);
 await page.reload();await page.locator('#tax-view-income').click();await invRow().getByRole('button',{name:'Remove invoice 2026-001'}).click();await toast.getByText(/Invoice 2026-001 removed/).waitFor();
 await invoices.getByText('No invoices yet for this year.').waitFor();

 // 10. Receipts: two paid invoices wait abroad until transfers bring them home. The Wise credit is matched as a client
 // payment ($9,000 at ₹95.1234 less a $7.50 fee, with its FIRC reference and a FIRC copy, stored encrypted); a PAN is
 // refused as the reference. The Remitly credit is your own money: it becomes a transfer and is not income.
 data=await get();const paidInvoice=(id,number,period)=>({id,number,period,issuedOn:`${period}-28`,dueOn:'2026-12-31',hours:20000,centsPerHour:4500,status:'paid',paidOn:'2026-12-02'});
 data.state.invoices=[paidInvoice('inv-oct','2026-005','2026-10'),paidInvoice('inv-nov','2026-006','2026-11')];assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),200);
 await page.reload();await page.locator('#tax-view-receipts').click();const unmatched=page.locator('#tax-unmatched'),remit=page.locator('#tax-remit-form'),metricsText=()=>page.locator('.tax-page .metrics').innerText();
 await unmatched.locator('.tax-found').first().waitFor();assert.equal(await unmatched.locator('.tax-found').count(),2,'both credits wait to be matched');
 assert.match(await metricsText(),/Held abroad[\s\S]*?\$18,000\.00[\s\S]*?2026-005, 2026-006/);
 await unmatched.locator('.tax-found',{hasText:'05 Nov 2026'}).getByRole('button',{name:'Client payment'}).click();await remit.waitFor();
 assert.deepEqual(await Promise.all(['creditedOn','inr','rate','transactionId'].map(n=>remit.locator(`[name="${n}"]`).inputValue())),['2026-11-05','855397.17','95','cr-wise'],'filled from the credit and your assumptions');
 await remit.locator('[name="usd"]').fill('9000');await remit.locator('[name="rate"]').fill('95.1234');await remit.locator('[name="fee"]').fill('7.50');
 await remit.locator('#tax-remit-check').getByText(/about ₹8,55,397\.17 expected\.\s+The credit matches\./).waitFor();
 await remit.getByLabel(/2026-005/).check();await remit.locator('[name="fircRef"]').fill('ABCDE1234F');await remit.locator('#tax-remit-save').click();await toast.getByText(/never your PAN/).waitFor();
 await remit.locator('[name="fircRef"]').fill('FIRC/2026/0419');
 await remit.locator('[name="firc"]').setInputFiles({name:'firc-nov.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n% Synthetic FIRC\n%%EOF\n')});
 await remit.locator('#tax-remit-save').click();await toast.getByText('Recorded: $9,000.00 → ₹8,55,397.17, and the bank credit is now business income').waitFor();
 await unmatched.locator('.tax-found',{hasText:'01 Dec 2026'}).getByRole('button',{name:'My own money'}).click();await remit.waitFor();
 assert.equal(await remit.locator('.tax-remit-invoices').isHidden(),true,'own money covers no invoices');
 await remit.locator('[name="usd"]').fill('2000');await remit.locator('[name="rate"]').fill('94.5');await remit.locator('[name="fee"]').fill('150');await remit.locator('[name="feeCurrency"]').selectOption('INR');
 await remit.locator('#tax-remit-check').getByText(/The credit matches/).waitFor();
 await remit.locator('#tax-remit-save').click();await toast.getByText('Recorded: $2,000.00 → ₹1,88,850.00, and the bank credit is now a transfer').waitFor();
 await unmatched.waitFor({state:'detached'});
 assert.match(await metricsText(),/Received from clients[\s\S]*?₹8,56,111[\s\S]*?Transfer fees[\s\S]*?₹713[\s\S]*?Your own money moved[\s\S]*?₹1,88,850[\s\S]*?Held abroad[\s\S]*?\$9,000\.00[\s\S]*?2026-006/);
 state=(await get()).state;
 assert.deepEqual(state.remittances.map(r=>[r.kind,r.creditedOn,r.usdCents,r.feeAmount,r.feeCurrency,r.rateE4,r.inrPaise,r.invoiceIds,r.fircRef,!!r.fircFileId,r.transactionId]),
  [['client','2026-11-05',900000,750,'USD',951234,85539717,['inv-oct'],'FIRC/2026/0419',true,'cr-wise'],['own','2026-12-01',200000,15000,'INR',945000,18885000,undefined,undefined,false,'cr-remitly']]);
 const credits=Object.fromEntries(state.transactions.filter(t=>t.id.startsWith('cr-')).map(t=>[t.id,[t.type,t.category,t.taxTag,t.review]]));
 assert.deepEqual(credits,{'cr-wise':['Income','Freelance & business','business',false],'cr-remitly':['Transfer','Transfers',undefined,false]});
 const firc=await context.request.get(base+'/api/files/'+state.remittances[0].fircFileId);assert.equal((await firc.body()).subarray(0,8).toString(),'%PDF-1.4','the FIRC copy downloads as uploaded');
 // A FIRC copy must be a file you stored: another id is refused, so a transfer can't point at someone else's file.
 data=await get();data.state.remittances=data.state.remittances.map(r=>r.kind==='own'?{...r,fircFileId:randomUUID()}:r);
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),400);
 // A typo in the rupees is caught by the rate check; cancelling leaves the transfer as it was.
 await page.locator('#tax-remits tbody tr',{hasText:'05 Nov 2026'}).getByRole('button',{name:'Edit',exact:true}).click();await remit.locator('[name="inr"]').fill('845397.17');
 await remit.locator('#tax-remit-check').getByText(/\s+The credit is ₹10,000\.00 less; check the rate and fee\./).waitFor();await page.locator('#tax-remit-cancel').click();
 // An older tab keeps the transfers; removing one leaves its bank credit as it is.
 data=await get();const {remittances:keptRemits,...olderTab}=data.state;
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data:{state:olderTab,revision:data.revision,action:'Older tab'}})).status(),200);
 assert.deepEqual((await get()).state.remittances,keptRemits);
 await page.reload();await page.locator('#tax-view-receipts').click();
 await page.getByRole('button',{name:'Remove the transfer credited on 01 Dec 2026'}).click();await toast.getByText(/Transfer removed/).waitFor();
 state=(await get()).state;assert.deepEqual([state.remittances.length,state.transactions.find(t=>t.id==='cr-remitly').type],[1,'Transfer']);

 // 11. Expenses: two payments tagged "Business expense" in Transactions are suggested (broadband at half, GitHub in
 // full); broadband is changed to 60% with a GST invoice, GitHub accepted. Two cash payments to one electrician on one
 // day (₹11,000) are added from search: they are flagged and allowed as nil. The ₹713.43 Wise fee joins bank fees.
 data=await get();const debit=(id,date,description,rupees,extra={})=>({id,date,description,amount:-rupees*100,account:'HDFC Savings',accountId:'h',category:'Bills & utilities',type:'Expense',review:false,source:'message',...extra});
 data.state.transactions=[...data.state.transactions,debit('ex-act','2026-05-05','UPI/ACT FIBERNET/actfibernet@icici',1179,{taxTag:'business-expense'}),debit('ex-gh','2026-06-10','GITHUB INC',1700,{taxTag:'business-expense',account:'ICICI Card',accountId:'c',category:'Shopping'}),
  debit('ex-c1','2026-07-01','CASH PAID TO RAJU ELECTRICIAN',6000),debit('ex-c2','2026-07-01','CASH PAID TO RAJU ELECTRICIAN',5000)];
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),200);
 await page.reload();await page.locator('#tax-view-expenses').click();const found=page.locator('#tax-exp-found'),exp=page.locator('#tax-exp-form');
 await found.locator('.tax-found',{hasText:'05 May 2026'}).getByText('Internet · 50%').waitFor();await found.locator('.tax-found',{hasText:'10 Jun 2026'}).getByText('Software and cloud services · 100%').waitFor();
 await found.locator('.tax-found',{hasText:'05 May 2026'}).getByRole('button',{name:'Change'}).click();await exp.waitFor();
 assert.deepEqual([await exp.locator('[name="head"]').inputValue(),await exp.locator('[name="method"]').inputValue()],['internet','upi']);
 await exp.locator('[name="pct"]').fill('0');await exp.locator('#tax-exp-save').click();await toast.getByText(/whole number from 1 to 100/).waitFor();
 await exp.locator('[name="pct"]').fill('60');await exp.locator('#tax-exp-amount').getByText('₹707.40').waitFor();await exp.locator('[name="gst"]').check();
 await exp.locator('#tax-exp-save').click();await toast.getByText('Internet: 60% of ₹1,179.00').waitFor();
 await found.getByRole('button',{name:'Accept',exact:true}).click();await toast.getByText('Software and cloud services: 100% of ₹1,700.00').waitFor();await found.waitFor({state:'detached'});
 for(const n of ['1','2']){await page.locator('#tax-exp-q').pressSequentially('raju');const add=page.locator('#tax-exp-matches .tax-found').first();await add.waitFor();assert.equal(await page.locator('#tax-exp-matches .tax-found').count(),n==='1'?2:1);
  await add.getByRole('button',{name:'Add'}).click();await exp.waitFor();assert.equal(await exp.locator('[name="method"]').inputValue(),'cash','an ATM or cash narration is cash');
  await exp.locator('[name="pct"]').fill('100');await exp.locator('#tax-exp-save').click();await toast.getByText(/of ₹(6|5),000\.00/).waitFor();}
 await page.locator('.tax-warning',{hasText:'Cash over ₹10,000 to one payee in a day is not allowed'}).waitFor();
 assert.match(await metricsText(),/Allowable this year[\s\S]*?₹3,121[\s\S]*?Cash over the limit[\s\S]*?1[\s\S]*?₹11,000 not allowed/,'₹707.40 + ₹1,700 + the ₹713.43 fee; the cash is nil');
 assert.match(await page.locator('.tax-exp-heads').innerText(),/Bank and transfer fees\s+transfer fees from Receipts\s+₹713\.43/);
 state=(await get()).state;const biz=id=>{const t=state.transactions.find(x=>x.id===id);return [t.business,t.taxTag];};
 assert.deepEqual([biz('ex-act'),biz('ex-gh'),biz('ex-c1')],[[{head:'internet',pct:60,method:'upi',gst:true},'business-expense'],[{head:'software',pct:100,method:'card'},'business-expense'],[{head:'home-office',pct:100,method:'cash'},'business-expense']]);
 await page.getByRole('button',{name:'Not a business expense: GITHUB INC on 10 Jun 2026'}).click();await toast.getByText(/No longer a business expense/).waitFor();
 state=(await get()).state;assert.deepEqual(biz('ex-gh'),[undefined,undefined],'the share and the tag it brought go together');

 // 12. Assets: ₹50,000 of computers carried in, a ₹1,80,000 laptop paid from the bank on 15 Oct (168 days: half rate)
 // and a ₹24,000 chair from May. Depreciation ₹20,000 + ₹36,000 + ₹2,400. The laptop's payment, tagged "Business
 // expense", is never suggested as an expense. Saving the assumptions keeps the opening values.
 data=await get();data.state.transactions=[...data.state.transactions,debit('ex-mac','2026-10-15','APPLE INDIA MACBOOK PRO',180000,{taxTag:'business-expense',category:'Shopping'})];
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),200);
 await page.reload();await page.locator('#tax-view-assets').click();const wdv=page.locator('#tax-wdv-form'),af=page.locator('#tax-asset-form'),dep=page.locator('#tax-depreciation');
 await dep.getByText('No assets or opening values yet.').waitFor();
 await wdv.locator('[name="computers"]').fill('50000');await wdv.locator('#tax-wdv-save').click();await toast.getByText('Opening values saved').waitFor();
 await dep.locator('.report-line.subtotal',{hasText:'₹20,000.00'}).waitFor();
 await page.locator('#tax-asset-new').click();await af.locator('[name="transactionId"]').selectOption('ex-mac');
 assert.deepEqual([await af.locator('[name="cost"]').inputValue(),await af.locator('[name="putToUseOn"]').inputValue()],['180000','2026-10-15'],'filled from the payment');
 await af.locator('[name="name"]').fill('MacBook Pro 14');await af.locator('[name="pct"]').fill('0');await af.locator('#tax-asset-save').click();await toast.getByText(/whole number from 1 to 100/).waitFor();
 await af.locator('[name="pct"]').fill('100');await af.locator('#tax-asset-save').click();await toast.getByText('MacBook Pro 14: ₹1,80,000.00 in Computers and software').waitFor();
 await page.locator('#tax-assets tbody tr',{hasText:'MacBook Pro 14'}).getByText('Half rate this year').waitFor();
 await page.locator('#tax-asset-new').click();await af.locator('[name="name"]').fill('Desk chair');await af.locator('[name="block"]').selectOption('furniture');await af.locator('[name="cost"]').fill('24000');await af.locator('[name="putToUseOn"]').fill('2026-05-10');
 await af.locator('#tax-asset-save').click();await toast.getByText('Desk chair: ₹24,000.00 in Furniture and fittings').waitFor();
 assert.match(await metricsText(),/Depreciation this year[\s\S]*?₹58,400[\s\S]*?Closing WDV[\s\S]*?₹1,95,600[\s\S]*?At half rate[\s\S]*?1[\s\S]*?MacBook Pro 14/,'₹2,54,000 in the blocks less ₹58,400');
 await page.locator('#tax-view-expenses').click();await page.locator('#tax-expenses').waitFor();assert.equal(await page.locator('#tax-exp-found',{hasText:'15 Oct 2026'}).count(),0,'the laptop is not an expense');
 await page.locator('#tax-view-estimate').click();await field('scenario.expensesPaise').fill('450000');await page.locator('#tax-save').click();await toast.getByText('Tax assumptions saved').waitFor();
 state=(await get()).state;assert.deepEqual([state.taxProfile.openingWdv,state.taxProfile.scenario.expensesPaise],[{computers:5000000},45000000],'saving the assumptions keeps the opening values');
 assert.deepEqual(state.assets.map(a=>[a.name,a.block,a.costPaise,a.putToUseOn,a.businessPct,a.transactionId]),[['Desk chair','furniture',2400000,'2026-05-10',100,undefined],['MacBook Pro 14','computers',18000000,'2026-10-15',100,'ex-mac']]);
 data=await get();const {assets:keptAssets,...olderAssets}=data.state;
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data:{state:olderAssets,revision:data.revision,action:'Older tab'}})).status(),200);
 assert.deepEqual((await get()).state.assets,keptAssets,'an older tab keeps the assets');
 await page.reload();await page.locator('#tax-view-assets').click();await page.getByRole('button',{name:'Remove Desk chair'}).click();await toast.getByText(/Desk chair removed/).waitFor();

 // 13. The estimate now uses what the tabs recorded: the Wise transfer (October's work) replaces "received so far", so the
 // projection starts in November; depreciation comes from the assets (₹20,000 + ₹36,000). The Overview shows a tax card,
 // and the old-regime Tax-saving progress card is gone because you file under the new regime.
 await page.locator('#tax-view-estimate').click();const taxForm=page.locator('#tax-form');
 await taxForm.getByText(/₹8,56,111 from 1 client transfer, for work through Oct 2026\./).waitFor();await taxForm.getByText(/₹56,000 from your 1 asset and opening values\./).waitFor();
 assert.equal(await field('scenario.receiptsYtdPaise').count(),0,'no typed figure when one is recorded');
 assert.match(await taxForm.innerText(),/recorded; this covers the months left/);
 await page.locator('.tax-months summary').click();assert.equal(await page.locator('.tax-months tbody tr').first().locator('td').first().innerText(),'Nov 2026');
 assert.match(await page.locator('#tax-results .metrics').innerText(),/Projected receipts[\s\S]*?₹8,56,111 so far \+ 5 months from Nov 2026/);
 await page.locator('aside a[data-page="overview"]').click();const ov=page.locator('.tax-overview');await ov.waitFor();
 assert.match(await ov.innerText(),/Tax estimate · 2026–27[\s\S]*Estimated tax[\s\S]*(?:Next advance tax|Advance tax)[\s\S]*Received so far[\s\S]*₹8,56,111[\s\S]*From 1 transfer recorded/);
 assert.equal(await page.locator('[data-card="tax"]').count(),0,'no old-regime card under the new regime');
 await ov.getByRole('button',{name:/Tax page/}).click();await page.waitForURL(base+'/tax');

 // 14. For your CA: the transfers file downloads with the Wise transfer in it (gross ₹8,56,110.60, the FIRC reference).
 await page.locator('#tax-exports').waitFor();const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-tax-export="receipts"]').click()]);
 assert.equal(file.suggestedFilename(),'ledger-ca-2026-27-receipts.csv');
 const csv=await (await import('node:fs/promises')).readFile(await file.path(),'utf8');
 assert.match(csv,/^\uFEFF"Credited on","Sent on","What it is","USD"/);assert.match(csv,/"2026-11-05","","Client payment",9000\.00,"95\.1234",856110\.60,7\.50,"USD",713\.43,855397\.17,"FIRC\/2026\/0419","Yes","2026-005"/);

 // 15. Invoice PDF: the letterhead is kept, a PAN-shaped GSTIN typo is refused, the GSTIN is printed but never saved,
 // and a copy of the PDF as sent is kept with the invoice (encrypted) and downloads byte for byte.
 await page.locator('#tax-view-income').click();const pf=page.locator('#tax-pdf-form');await page.getByRole('button',{name:'PDF of invoice 2026-005'}).click();await pf.waitFor();
 await pf.locator('[name="fromName"]').fill('Tax QA');await pf.locator('[name="fromAddress"]').fill('12 MG Road\nBengaluru 560001');await pf.locator('[name="clientName"]').fill('Example Labs Inc.');
 await pf.locator('[name="clientAddress"]').fill('500 Market Street\nSan Francisco, CA 94105');await pf.locator('[name="lutArn"]').fill('AD290426000123X');
 await pf.locator('[name="gstin"]').fill('29ABCDE1234F1X5');await pf.locator('#tax-pdf-save').click();await toast.getByText(/A GSTIN is 15 characters/).waitFor();
 await pf.locator('[name="gstin"]').fill('29abcde1234f1z5');assert.equal(await pf.locator('[name="keep"]').isChecked(),true,'a sent invoice keeps a copy when files are encrypted');
 const [pdfFile]=await Promise.all([page.waitForEvent('download'),pf.locator('#tax-pdf-save').click()]);await toast.getByText('invoice-2026-005.pdf downloaded; a copy is kept with the invoice').waitFor();
 const pdfBytes=await (await import('node:fs/promises')).readFile(await pdfFile.path());assert.equal(pdfFile.suggestedFilename(),'invoice-2026-005.pdf');
 assert.equal(pdfBytes.subarray(0,8).toString(),'%PDF-1.4');assert.match(pdfBytes.toString('latin1'),/\(GSTIN 29ABCDE1234F1Z5\) Tj[\s\S]*\(Example Labs Inc\.\) Tj[\s\S]*\(LUT ARN: AD290426000123X\) Tj/);
 state=(await get()).state;assert.deepEqual(state.taxProfile.invoicing,{fromName:'Tax QA',fromAddress:'12 MG Road\nBengaluru 560001',clientName:'Example Labs Inc.',clientAddress:'500 Market Street\nSan Francisco, CA 94105',lutArn:'AD290426000123X'});
 assert.equal(JSON.stringify(state).includes('29ABCDE1234F1Z5'),false,'the GSTIN is never saved');
 const kept=state.invoices.find(v=>v.number==='2026-005').pdfFileId;assert.ok(kept);
 assert.deepEqual(Buffer.from(await (await context.request.get(base+'/api/files/'+kept)).body()),pdfBytes,'the stored copy is the PDF as sent');
 await page.getByRole('link',{name:'Stored PDF of invoice 2026-005'}).waitFor();
 await page.locator('#tax-invoices tbody tr',{hasText:'2026-005'}).getByRole('button',{name:'Edit',exact:true}).click();await page.locator('#tax-inv-save').click();await toast.getByText('Invoice 2026-005 saved').waitFor();
 assert.equal((await get()).state.invoices.find(v=>v.number==='2026-005').pdfFileId,kept,'editing keeps the copy');

 // 16. Old or new: both computations side by side with the verdict and the deductions the old regime would need; the
 // fixture's tagged 80C payments (₹18,000) can be copied into the Old regime tab, unsaved until Save (discarded here).
 await page.locator('#tax-view-estimate').click();const cmp=page.locator('#tax-compare');await cmp.waitFor();
 assert.match(await cmp.innerText(),/The new regime costs ₹[\d,]+ less\.[\s\S]*would need about ₹[\d,]+ more in deductions[\s\S]*Total tax[\s\S]*Of taxable income/);
 assert.match(await cmp.locator('.tax-found-deductions').innerText(),/80C ₹18,000[\s\S]*already has at least these/,'the ₹2L you typed for 80C is higher, so nothing to copy');
 await page.locator('#tax-tab-old').click();await page.locator('[data-tax="oldRegime.c80"]').fill('');await page.locator('#tax-tab-new').click();
 await cmp.getByRole('button',{name:'Use these in the Old regime tab'}).click();await toast.getByText('Deductions copied to the Old regime tab. Save to keep them.').waitFor();
 assert.equal(await page.locator('#tax-tab-old').getAttribute('aria-selected'),'true');assert.equal(await page.locator('[data-tax="oldRegime.c80"]').inputValue(),'18000');
 assert.equal(await page.locator('#tax-save').isEnabled(),true,'unsaved until Save');await page.locator('#tax-discard').click();

 // 18. After the year: self-assessment tax paid in July 2027 is recorded for 2026-27 and named as paid after the year;
 // before April the page says what default interest would add each month; a camera bought and sold inside the year
 // empties its block, which ceases with a short-term loss instead of depreciation. With the clock at 25 July 2027, the
 // page says the year has ended (no rules for 2027-28 yet, so it stays) and shows default interest for April to July.
 await page.locator('#tax-view-estimate').click();const sa=page.locator('#tax-pay-form');
 assert.match(await page.locator('#tax-default-interest').innerText(),/If advance tax by 31 March stays under 90% of the tax, default interest of about ₹[\d,]+ a month runs from April/);
 await sa.locator('[name="kind"]').selectOption('self-assessment');await sa.locator('[name="paidOn"]').fill('2028-04-01');await sa.locator('[name="amount"]').fill('200000');
 await sa.locator('#tax-pay-save').click();await toast.getByText('Enter a date between 1 April 2026 and 31 March 2028.').waitFor();
 await sa.locator('[name="paidOn"]').fill('2027-07-20');await sa.locator('#tax-pay-save').click();await toast.getByText(/Recorded ₹2,00,000\.00 paid on/).waitFor();
 await payments.locator('.report-line',{hasText:'20 Jul 2027'}).getByText('after the year ended').waitFor();
 assert.match(await payments.locator('.report-line.total').innerText(),/Paid for this year[\s\S]*₹3,30,000\.00 advance · ₹2,00,000\.00 self-assessment[\s\S]*₹5,30,000\.00/);
 assert.deepEqual((await get()).state.taxPayments.filter(x=>x.kind==='self-assessment').map(x=>[x.paidOn,x.forYear]),[['2027-07-20',2026]]);
 await page.locator('#tax-view-assets').click();await page.locator('#tax-asset-new').click();
 await af.locator('[name="name"]').fill('Camera');await af.locator('[name="block"]').selectOption('plant');await af.locator('[name="cost"]').fill('40000');await af.locator('[name="putToUseOn"]').fill('2026-06-01');
 await af.locator('[name="disposedOn"]').fill('2027-01-10');await af.locator('[name="sale"]').fill('30000');await af.locator('#tax-asset-save').click();await toast.getByText(/Camera: ₹40,000\.00/).waitFor();
 assert.match(await page.locator('[data-block-ceased="plant"]').innerText(),/block ceases: no depreciation, and the ₹10,000\.00 left is a short-term capital loss/);
 assert.equal(await page.locator('[data-block-ceased="computers"]').count(),0,'the laptop is still in use');
 const july=await browser.newContext({viewport:{width:1400,height:1000},storageState:await context.storageState()});await july.clock.install({time:new Date('2027-07-25T10:00:00+05:30')});
 const jp=await july.newPage();jp.on('pageerror',e=>problems.push('july pageerror: '+e.message));await jp.goto(base+'/tax');
 assert.match(await jp.locator('#tax-turn').innerText(),/Tax year 2026-27 ended on 31 March 2027\.[\s\S]*does not have the rules for 2027-28 yet, so this page stays on 2026-27/);
 assert.equal(await jp.locator('#tax-start-year').count(),0,'nothing to start without the rules');
 assert.match(await jp.locator('#tax-default-interest').innerText(),/Default interest so far: ₹[\d,]+ for 4 months\. It adds about ₹[\d,]+ a month until the ₹[\d,]+ still unpaid is paid as self-assessment tax/);
 await july.close();

 // 17. Phone: the page fits, the tabs work by touch, and the payments card and Income tab fit.
 const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,storageState:await context.storageState()}),p=await phone.newPage();
 p.on('pageerror',e=>problems.push('phone pageerror: '+e.message));
 await p.goto(base+'/tax');await p.locator('#tax-results .metrics').waitFor();await p.locator('#tax-tab-old').tap();await p.locator('#tax-tab-old[aria-selected="true"]').waitFor();await p.locator('#tax-payments').scrollIntoViewIfNeeded();
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'the estimate fits a phone');
 await p.locator('#tax-view-income').tap();await p.locator('#tax-rates').waitFor();
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'fits a phone');
 await p.locator('#tax-view-receipts').tap();await p.locator('#tax-remits .tax-inv-item').first().waitFor();await p.locator('#tax-remit-new').tap();await p.locator('#tax-remit-form').waitFor();
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Receipts fits a phone');
 await p.locator('#tax-view-expenses').tap();await p.locator('#tax-expenses .tax-inv-item').first().waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Expenses fits a phone');
 await p.locator('#tax-view-assets').tap();await p.locator('#tax-assets .tax-inv-item').first().waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Assets fits a phone');
 await p.goto(base+'/');await p.locator('.tax-overview').waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'the Overview card fits a phone');
 assert.deepEqual(problems,[]);
 console.log('PASS: tax page (nav, empty prompt, handoff case ₹26,10,040, warnings, focus kept, $55 raise from January only, bad number refused, old-regime tab with capped 80C, keyboard tabs, save and reload, tax payments recorded from the bank, dismissed, added with a PAN refused, edited and removed, shortfalls and interest, rate history (assumptions’ rate brought over, same-date rate refused, a later rate changes only its months, removed), invoices (pre-filled rate and due date, used number refused, sent, paid after fees, edited, removed), transfers from abroad (a client payment with its FIRC copy, a PAN refused, own money as a transfer, the rate check, held abroad), business expenses (suggested from tags, changed, accepted, found by search, cash over ₹10,000 flagged, transfer fees, removed), assets (opening WDV, a bank purchase at half rate, a chair, never also an expense, kept by the assumptions and older tabs, removed), recorded figures in the estimate and the Overview card, a CSV for your CA, an invoice PDF with a kept copy and the GSTIN never saved, old versus new with deductions from tagged payments, older-tab save keeps all tax data, self-assessment after the year, default interest, an emptied block, the year-ended notice), phone layout, no CSP violations.');
}finally{await browser.close();if(created)await remove().catch(()=>{});}
