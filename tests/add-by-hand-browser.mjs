// Live checks for transactions typed in by hand: from Transactions (Add transaction) with your category, and from the
// phone's Add sheet (Type it in) with no category, taking the payee's usual one from earlier payments. Then a
// statement import replaces the typed-in row with the bank's, keeping your title, category and note, and an asset on the
// tax pages linked to the typed-in row follows it to the statement row. On the tax pages, a transfer from abroad, an
// asset and an advance-tax payment your statement doesn't show yet each add their payment to Transactions, linked.
// Synthetic data on a disposable account.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.LEDGER_URL||'https://ledger.chirayupatel.dev';
const user={name:'Hand QA',email:`bank-qa-${randomUUID()}@example.test`,password:randomBytes(24).toString('base64url')};
function operator(script,input){return new Promise((resolve,reject)=>{const child=spawn('sudo',['-n','docker','compose','exec','-T','api',...script],{stdio:['pipe','ignore','ignore']});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Operator step failed')));child.stdin.end(JSON.stringify(input));});}
const remove=()=>operator(['node','--input-type=module','-e',`import {pool} from './apps/api/dist/apps/api/src/database.js';let s='';for await(const c of process.stdin)s+=c;const {email}=JSON.parse(s);if(!/^bank-qa-[a-f0-9-]+@example\\.test$/.test(email))throw Error('Unexpected email');await pool.query('DELETE FROM "user" WHERE email=$1',[email]);await pool.end();`],user);
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date()),ago=n=>new Date(Date.parse(today+'T00:00:00Z')-n*864e5).toISOString().slice(0,10),dmy=d=>d.split('-').reverse().join('/');
const swiggy=i=>`UPI-SWIGGY LIMITED-swiggy@axisbank-6285123456${String(i).padStart(2,'0')}`;
const tx=(id,day,description,amount,category)=>({id,statementId:'s',accountId:'h',account:'HDFC Savings',date:ago(day),description,amount,category,type:'Expense',review:false});
const ledger=()=>({schemaVersion:2,initialized:true,rules:[],accounts:[{id:'h',name:'HDFC Savings',bank:'HDFC Bank',type:'Savings',last4:'4821',currency:'INR',archived:false},{id:'w',name:'Cash',bank:'',type:'Wallet',last4:'',currency:'INR',archived:false}],
 statements:[{id:'s',accountId:'h',account:'HDFC Savings',name:'s.csv',count:2,created:ago(20)+'T00:00:00Z'}],
 transactions:[tx('w1',30,swiggy(1),-45000,'Food & dining'),tx('w2',25,swiggy(2),-46000,'Food & dining')]});
const browser=await chromium.launch({headless:true}),problems=[];let created=false;
try{
 await operator(['node','apps/api/dist/apps/api/src/create-account.js'],user);created=true;
 const context=await browser.newContext({viewport:{width:1400,height:1000}}),page=await context.newPage();
 const watch=p=>{p.on('pageerror',e=>problems.push('pageerror: '+e.message));p.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|Refused to/i.test(m.text()))problems.push('csp: '+m.text())});};watch(page);
 assert.equal((await context.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:user.email,password:user.password}})).status(),200);
 const get=async()=>(await context.request.get(base+'/api/ledger')).json(),put=async state=>{const data=await get();data.state=state;return context.request.put(base+'/api/ledger',{headers:{Origin:base},data});};
 assert.equal((await put(ledger())).status(),200);
 const toast=page.locator('#toast'),saved=p=>p.waitForResponse(r=>r.url()===base+'/api/ledger'&&r.request().method()==='PUT');

 // 1. Transactions → Add transaction: a payment with your category, settled, shown as added by hand.
 await page.goto(base+'/transactions');await page.locator('#transaction-results tr[data-transaction]').first().waitFor();
 await page.locator('[data-action="add-transaction"]').click();const form=page.locator('#capture-hand');await form.waitFor();
 assert.equal(await page.locator('#modal [data-capture-back]').count(),0,'opened straight from Transactions: nothing to go back to');
 await form.locator('[name=amount]').fill('89,990');await form.locator('[name=date]').fill(ago(3));await form.locator('[name=account]').selectOption('h');
 await form.locator('[name=payee]').fill('Croma laptop');await form.locator('[name=category]').selectOption('Shopping');await form.locator('[name=note]').fill('Work laptop');
 await Promise.all([saved(page),page.locator('#capture-save').click()]);await toast.getByText('Added Croma laptop, ₹89,990.00').waitFor();
 let state=(await get()).state,laptop=state.transactions.find(t=>t.displayName==='Croma laptop');
 assert.deepEqual([laptop.source,laptop.description,laptop.amount,laptop.date,laptop.accountId,laptop.category,laptop.type,laptop.review,laptop.note,laptop.statementId],['manual','Croma laptop',-8999000,ago(3),'h','Shopping','Expense',false,'Work laptop',undefined]);
 const row=page.locator(`tr[data-transaction="${laptop.id}"]`);await row.waitFor();assert.match(await row.innerText(),/Added by hand/);

 // 2. Phone: Add → Type it in, no category chosen: Swiggy's usual one (two earlier payments) is used, as an import would.
 const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),mobile=await phone.newPage();watch(mobile);
 assert.equal((await phone.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:user.email,password:user.password}})).status(),200);
 await mobile.goto(base+'/');await mobile.locator('nav .nav-add').click();
 await mobile.locator('[data-capture="hand"]').click();const hand=mobile.locator('#capture-hand');await hand.waitFor();
 await hand.locator('[name=amount]').fill('450');await hand.locator('[name=account]').selectOption('h');await hand.locator('[name=payee]').fill('Swiggy');
 await Promise.all([saved(mobile),mobile.locator('#capture-save').click()]);await mobile.locator('#toast').getByText('Added Swiggy, ₹450.00').waitFor();
 state=(await get()).state;const food=state.transactions.find(t=>t.displayName==='Swiggy');
 assert.deepEqual([food.source,food.amount,food.date,food.category,food.review],['manual',-45000,today,'Food & dining',false]);
 await phone.close();

 // 3. An asset on the tax pages bought with the typed-in laptop payment.
 state.assets=[{id:randomUUID(),name:'Laptop',block:'computers',costPaise:8999000,putToUseOn:ago(3),businessPct:100,transactionId:laptop.id}];assert.equal((await put(state)).status(),200);

 // 4. The statement arrives: its rows replace both typed-in payments (same account and amount, within three days),
 // keeping your title, category and note; the asset now points at the statement's row.
 await page.goto(base+'/transactions');await page.locator('[data-action="upload"]').first().click();await page.locator('#account-name').selectOption('h');
 await page.locator('#file-input').setInputFiles({name:'statement.csv',mimeType:'text/csv',buffer:Buffer.from(`Date,Description,Debit,Credit\n${dmy(ago(2))},"POS 4532XXXX4821 CROMA RETAIL MUMBAI",89990,\n${dmy(today)},"${swiggy(9)}",450,\n`)});
 await page.locator('#map-next').click();await page.locator('#commit-import').waitFor();
 await Promise.all([saved(page),page.locator('#commit-import').click()]);await toast.getByText(/2 transactions and the original statement saved/).waitFor();
 state=(await get()).state;
 assert.equal(state.transactions.filter(t=>t.source).length,0,'both typed-in rows were replaced');
 const croma=state.transactions.find(t=>/CROMA/.test(t.description)),swig=state.transactions.find(t=>t.description===swiggy(9));
 assert.deepEqual([croma.displayName,croma.category,croma.note,croma.review,!!croma.statementId],['Croma laptop','Shopping','Work laptop',false,true]);
 assert.equal(swig.displayName,'Swiggy');
 assert.equal(state.assets[0].transactionId,croma.id,'the asset follows its payment to the statement row');
 // 5. The tax pages, with nothing in the bank yet: each record adds its payment to Transactions and links to it.
 await page.goto(base+'/tax');const tax=name=>page.locator(`#tax-form [data-tax="${name}"]`);
 await tax('scenario.hoursPerMonth').fill('200');await tax('scenario.centsPerHour').fill('45');await tax('scenario.rateE4').fill('95');await tax('scenario.expensesPaise').fill('400000');
 await page.locator('#tax-results .metric-value').first().waitFor();
 const pay=page.locator('#tax-pay-form');await pay.locator('[name="paidOn"]').fill(ago(1));await pay.locator('[name="amount"]').fill('150000');await pay.locator('[name="addTo"]').selectOption('new:h');
 await Promise.all([saved(page),pay.locator('#tax-pay-save').click()]);await toast.getByText(/Recorded ₹1,50,000\.00 paid on .*, and added it to Transactions/).waitFor();
 await page.locator('#tax-view-receipts').click();await page.locator('#tax-remit-new').click();const remit=page.locator('#tax-remit-form');await remit.waitFor();
 await remit.locator('[name="creditedOn"]').fill(ago(1));await remit.locator('[name="usd"]').fill('1000');await remit.locator('[name="rate"]').fill('95');await remit.locator('[name="inr"]').fill('95000');
 assert.equal(await remit.locator('[name="transactionId"] option[value="new:h"]').count(),1);assert.equal(await remit.locator('[name="transactionId"] option[value^="new:"]').count(),2,'savings and cash; a credit never goes on a card');
 await remit.locator('[name="transactionId"]').selectOption('new:h');
 await Promise.all([saved(page),remit.locator('#tax-remit-save').click()]);await toast.getByText(/added to Transactions as business income/).waitFor();
 await page.locator('#tax-view-assets').click();await page.locator('#tax-asset-new').click();const af=page.locator('#tax-asset-form');await af.waitFor();
 await af.locator('[name="transactionId"]').selectOption('new:h');await af.locator('[name="name"]').fill('Dell monitor');await af.locator('[name="cost"]').fill('30000');await af.locator('[name="putToUseOn"]').fill(ago(1));
 await Promise.all([saved(page),af.locator('#tax-asset-save').click()]);await toast.getByText(/Dell monitor: .*, and the payment is in Transactions/).waitFor();
 state=(await get()).state;const byId=id=>state.transactions.find(t=>t.id===id);
 const taxRow=byId(state.taxPayments[0].transactionId),inRow=byId(state.remittances[0].transactionId),monitor=byId(state.assets.find(a=>a.name==='Dell monitor').transactionId);
 assert.deepEqual([taxRow.source,taxRow.amount,taxRow.date,taxRow.displayName,taxRow.category,taxRow.review],['manual',-15000000,ago(1),'Advance tax','Taxes',false]);
 assert.deepEqual([inRow.source,inRow.amount,inRow.date,inRow.type,inRow.category,inRow.taxTag,inRow.review],['manual',9500000,ago(1),'Income','Freelance & business','business',false],'a client payment: business income');
 assert.deepEqual([monitor.source,monitor.amount,monitor.displayName],['manual',-3000000,'Dell monitor']);
 assert.deepEqual(problems,[]);
 console.log('PASS: tax pages add a transfer from abroad, an asset and a tax payment to Transactions, linked; Add transaction from Transactions (your category, added by hand) and Type it in on the phone (the payee’s usual category); a statement import replaces both, keeping title, category and note; an asset linked to a typed-in payment follows it; no CSP violations.');
}finally{await browser.close();if(created)await remove().catch(()=>{});}
