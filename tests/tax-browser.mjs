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
 let data=await get();const fixture=insightsLedger();data.state={...fixture,transactions:[...fixture.transactions,challan('tax-jun','2026-06-10',330000),challan('tax-sep','2026-09-15',600000)],taxProfile:{year:2026}};assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),200);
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

 // 7. A save from an older tab that has neither taxProfile nor taxPayments keeps both.
 data=await get();const {taxProfile,taxPayments,...older}=data.state;
 assert.equal((await context.request.put(base+'/api/ledger',{headers:{Origin:base},data:{state:older,revision:data.revision,action:'Older tab'}})).status(),200);
 state=(await get()).state;assert.deepEqual([state.taxProfile,state.taxPayments],[taxProfile,taxPayments]);

 // 8. Phone: the page fits, the tabs work by touch and the payments card fits.
 const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,storageState:await context.storageState()}),p=await phone.newPage();
 p.on('pageerror',e=>problems.push('phone pageerror: '+e.message));
 await p.goto(base+'/tax');await p.locator('#tax-results .metrics').waitFor();await p.locator('#tax-tab-old').tap();await p.locator('#tax-tab-old[aria-selected="true"]').waitFor();await p.locator('#tax-payments').scrollIntoViewIfNeeded();
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'fits a phone');
 assert.deepEqual(problems,[]);
 console.log('PASS: tax page (nav, empty prompt, handoff case ₹26,10,040, warnings, focus kept, $55 raise from January only, bad number refused, old-regime tab with capped 80C, keyboard tabs, save and reload, tax payments recorded from the bank, dismissed, added with a PAN refused, edited and removed, shortfalls and interest, older-tab save keeps assumptions and payments), phone layout, no CSP violations.');
}finally{await browser.close();if(created)await remove().catch(()=>{});}
