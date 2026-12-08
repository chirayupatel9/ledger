// Live checks for Excel import, reconciliation, books gaps, bulk edit, rules, tax summary, paging, 2FA and CSP.
// Uses disposable operator-provisioned accounts that are deleted afterwards; the owner's ledger is never touched.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import * as XLSX from '../apps/web/public/vendor/xlsx.mjs';
import {makePDF,hdfc as cardStatement} from './fixtures/card-statements.mjs';
import {fundReport,fundRows} from './fixtures/fund-report.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.LEDGER_URL||'https://ledger.chirayupatel.dev';
const users=[1,2].map(()=>({name:'Bookkeeping QA',email:`bank-qa-${randomUUID()}@example.test`,password:randomBytes(24).toString('base64url')}));
function operator(create,user){return new Promise((resolve,reject)=>{const args=create?['node','apps/api/dist/apps/api/src/create-account.js']:['node','--input-type=module','-e',`import {pool} from './apps/api/dist/apps/api/src/database.js';let s='';for await(const c of process.stdin)s+=c;const {email}=JSON.parse(s);if(!/^bank-qa-[a-f0-9-]+@example.test$/.test(email))throw Error('Unexpected email');await pool.query('DELETE FROM "user" WHERE email=$1',[email]);await pool.end();`];const child=spawn('sudo',['-n','docker','compose','exec','-T','api',...args],{stdio:['pipe','ignore','pipe']});child.stderr.on('data',()=>{});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Test account operation failed')));child.stdin.end(JSON.stringify(user));});}
function totp(secret,offset=0){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';for(const c of secret.replace(/\s|=/g,'').toUpperCase())bits+=alphabet.indexOf(c).toString(2).padStart(5,'0');const key=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)+offset));const h=createHmac('sha1',key).update(counter).digest(),o=h[19]&15;return String((h.readUInt32BE(o)&0x7fffffff)%1e6).padStart(6,'0');}
// HDFC-style workbook: bank preamble with the period, numeric date cells in a US format, running balance.
function octoberWorkbook(){
 const rows=[['HDFC BANK Ltd.'],['Statement From : 01/10/2026 To : 31/10/2026'],['Date','Narration','Chq./Ref.No.','Value Dt','Withdrawal Amt.','Deposit Amt.','Closing Balance'],['********'],
  [46296,'UPI-RAHUL SHARMA-rahul@okhdfcbank-PAYMENT','0001',46296,1250.5,'',8749.5],[46298,'SALARY ACME TECHNOLOGIES','0002',46298,'',50000,58749.5],
  [46300,'NACH-DR-LIC OF INDIA PREMIUM','0003',46300,12000,'',46749.5],[46326,'UPI-SWIGGY-swiggy@icici','0004',46326,500,'',46249.5],[],['STATEMENT SUMMARY :-']];
 const sheet=XLSX.utils.aoa_to_sheet(rows);for(const r of [4,5,6,7])for(const c of [0,3])sheet[XLSX.utils.encode_cell({r,c})].z='m/d/yy';
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Statement');return Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'}));
}
const browser=await chromium.launch({headless:true}),created=[],problems=[];
const watch=page=>{page.on('pageerror',e=>problems.push('pageerror: '+e.message));page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|Refused to/i.test(m.text()))problems.push('csp: '+m.text())});};
try{
 for(const user of users){await operator(true,user);created.push(user);}
 const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true}),page=await context.newPage();watch(page);
 assert.equal((await context.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:users[0].email,password:users[0].password}})).status(),200);
 const state=async(ctx=context)=>(await(await ctx.request.get(base+'/api/ledger')).json());
 const put=async(data,ctx=context)=>ctx.request.put(base+'/api/ledger',{headers:{Origin:base},data});
 let data=await state();data.state={schemaVersion:2,initialized:true,accounts:[{id:'hdfc',name:'HDFC Savings',bank:'HDFC Bank',type:'Savings',last4:'4821',currency:'INR',archived:false},{id:'card',name:'HDFC Credit Card',bank:'HDFC Bank',type:'Credit card',last4:'9876',currency:'INR',archived:false}],statements:[],transactions:[],rules:[]};
 assert.equal((await put(data)).status(),200);
 const importFile=async(file,account='hdfc',mapped=true)=>{await page.locator('[data-action="upload"]').first().click();await page.locator('#account-name').selectOption(account);await page.locator('#file-input').setInputFiles(file);await page.locator(mapped?'#map-next':'#commit-import').waitFor();};

 // 1. Excel import: period from the preamble, balance column mapped, reconciliation passes, values persist.
 await page.goto(base+'/statements');await page.locator('h1').waitFor();
 await importFile({name:'hdfc-oct.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:octoberWorkbook()});
 assert.notEqual(await page.locator('[data-map="balance"]').inputValue(),'-1');await page.locator('#map-next').click();
 assert.equal(await page.locator('#st-from').inputValue(),'2026-10-01');assert.equal(await page.locator('#st-to').inputValue(),'2026-10-31');
 assert.equal(await page.locator('#st-opening').inputValue(),'10000.00');assert.equal(await page.locator('#st-closing').inputValue(),'46249.50');
 await page.locator('#reconcile-result .notice.success').waitFor();
 await page.locator('#commit-import').click();await page.locator('#modal').waitFor({state:'hidden'});
 data=await state();const oct=data.state.statements[0];
 assert.deepEqual([oct.from,oct.to,oct.opening,oct.closing],['2026-10-01','2026-10-31',1000000,4624950]);
 assert.deepEqual(data.state.transactions.map(t=>[t.date,t.amount,t.balance]),[['2026-10-01',-125050,874950],['2026-10-03',5000000,5874950],['2026-10-05',-1200000,4674950],['2026-10-31',-50000,4624950]]);
 assert.equal(data.state.transactions.find(t=>t.description.startsWith('NACH')).category,'Insurance');
 // Re-importing the same workbook is recognised as duplicates via date, narration, amount and running balance.
 await importFile({name:'hdfc-oct-again.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:octoberWorkbook()});await page.locator('#map-next').click();
 assert.equal(await page.locator('[data-include]:checked').count(),0);assert.equal(await page.locator('#commit-import').isDisabled(),true);await page.getByRole('button',{name:'Close dialog'}).click();
 // An overlapping 15 Oct – 15 Nov statement from another export (the narration differs): the October row is still found
 // by its date, amount and running balance, and the statement is trimmed to the days not yet imported, with its opening
 // balance carried from its own figures to October's closing. (Closed unsaved: step 3 needs November to be missing.)
 await importFile({name:'hdfc-15oct-15nov.csv',mimeType:'text/csv',buffer:Buffer.from('Statement From : 15/10/26 To : 15/11/26\nDate,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance\n15/10/26,Opening Balance,,,,,"46,749.50"\n31/10/26,UPI/SWIGGY/swiggy@icici/Payment,0004,31/10/26,500.00,,"46,249.50"\n03/11/26,SALARY ACME TECHNOLOGIES,0005,03/11/26,,"50,000.00","96,249.50"\n10/11/26,UPI-ZOMATO-zomato@hdfc,0006,10/11/26,"2,000.00",,"94,249.50"\n')});
 await page.locator('#map-next').click();await page.locator('#commit-import').waitFor();
 assert.equal(await page.locator('[data-include]').count(),3);assert.equal(await page.locator('[data-include]:checked').count(),2,'the October row is a duplicate');
 assert.deepEqual([await page.locator('#st-from').inputValue(),await page.locator('#st-to').inputValue(),await page.locator('#st-opening').inputValue(),await page.locator('#st-closing').inputValue()],['2026-11-01','2026-11-15','46249.50','94249.50']);
 await page.locator('#modal .notice').filter({hasText:'overlaps hdfc-oct.xlsx'}).waitFor();await page.locator('#reconcile-result .notice.success').waitFor();
 await page.getByRole('button',{name:'Close dialog'}).click();

 // 2. A file with a missing row is caught before saving.
 await importFile({name:'broken.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Narration,Debit,Credit,Balance\n01/09/2026,Opening Balance,,,"1,000.00"\n02/09/2026,TEA STALL,100.00,,900.00\n04/09/2026,BOOKS,100.00,,700.00\n')});
 await page.locator('#map-next').click();await page.locator('#reconcile-result').getByText('don’t follow the running balance').waitFor();
 assert.match(await page.locator('#reconcile-result').innerText(),/unaccounted for/);await page.getByRole('button',{name:'Close dialog'}).click();

 // 3. December without November: books check reports the gap and the balance break; overview warns.
 await importFile({name:'hdfc-dec.csv',mimeType:'text/csv',buffer:Buffer.from('Statement period: 01/12/2026 to 31/12/2026\nDate,Narration,Debit,Credit,Balance\n02/12/2026,AMAZON PAY INDIA,"2,000.00",,"38,000.00"\n05/12/2026,PAYMENT TO MEENA TUITION CLASSES,"1,500.00",,"36,500.00"\n')});
 await page.locator('#map-next').click();await page.locator('#reconcile-result .notice.success').waitFor();await page.locator('#commit-import').click();await page.locator('#modal').waitFor({state:'hidden'});
 await page.locator('nav [data-page="statements"]').click();const books=page.locator('[data-books="hdfc"]');await books.waitFor();
 assert.match(await books.innerText(),/No statement for 01 Nov 2026 – 30 Nov 2026/);assert.match(await books.innerText(),/does not carry over/);
 assert.match(await books.innerText(),/Bank balance ₹36,500\.00 on 31 Dec 2026/);
 await page.locator('nav [data-page="overview"]').click();await page.locator('.books-strip').waitFor();
 await page.locator('nav [data-page="accounts"]').click();assert.match(await page.locator('.bank-card').filter({hasText:'HDFC Savings'}).innerText(),/Bank balance\s+₹36,500\.00/);

 // 4. Statement details can be corrected later.
 await page.locator('nav [data-page="statements"]').click();const decId=(await state()).state.statements.find(s=>s.name==='hdfc-dec.csv').id;
 await page.locator(`[data-statement-details="${decId}"]`).click();await page.locator('#statement-form [name="opening"]').fill('40,000.00');await page.getByRole('button',{name:'Save details'}).click();await page.locator('#modal').waitFor({state:'hidden'});
 assert.equal((await state()).state.statements.find(s=>s.id===decId).opening,4000000);

 // 5. Rule with back-fill updates matching transactions still in review.
 await page.locator('nav [data-page="categories"]').click();await page.locator('#rule-form [name="keyword"]').fill('MEENA');await page.locator('#rule-form [name="category"]').selectOption('Education');await page.getByRole('button',{name:'Add rule'}).click();
 await page.locator('.rule-row').filter({hasText:'MEENA'}).waitFor();
 let meena=(await state()).state.transactions.find(t=>t.description.includes('MEENA'));assert.equal(meena.category,'Education');assert.equal(meena.review,false);

 // 6. Bulk edit with tax tag and review.
 await page.locator('nav [data-page="transactions"]').click();await page.locator('#transaction-results tbody tr').first().waitFor();
 const ids=(await state()).state.transactions.filter(t=>/RAHUL|SWIGGY/.test(t.description)).map(t=>t.id);
 for(const id of ids)await page.locator(`[data-select="${id}"]`).check();
 await page.locator('#bulk-category').selectOption('Food & dining');await page.locator('#bulk-tax').selectOption('business-expense');await page.locator('#bulk-apply').click();await page.locator('#bulk-apply').waitFor({state:'detached'});
 for(const t of (await state()).state.transactions.filter(t=>ids.includes(t.id)))assert.deepEqual([t.category,t.taxTag,t.review],['Food & dining','business-expense',false]);
 // Selecting a credit and a debit, then choosing Expense, skips the credit instead of corrupting it.
 const salary=(await state()).state.transactions.find(t=>t.description.startsWith('SALARY'));
 await page.locator(`[data-select="${salary.id}"]`).check();await page.locator(`[data-select="${ids[0]}"]`).check();await page.locator('#bulk-type').selectOption('Expense');await page.locator('#bulk-apply').click();await page.locator('#toast').getByText('skipped').waitFor();
 assert.equal((await state()).state.transactions.find(t=>t.id===salary.id).type,'Income');

 // 7. Tax summary for FY 2026-27 and its CSV export.
 await page.goto(base+'/reports?period=fy-2026');const tax=page.locator('.tax-card');await tax.waitFor();
 assert.match(await tax.innerText(),/Tax year 2026–27/);assert.match(await tax.innerText(),/Salary · Salaries/);assert.match(await tax.innerText(),/80C · PPF, ELSS, life insurance, tuition/);
 const downloading=page.waitForEvent('download');await page.locator('[data-action="tax-export"]').click();const file=await downloading;let csv='';for await(const chunk of await file.createReadStream())csv+=chunk;
 assert.match(csv,/"Deduction \(old regime\)","80C"/);assert.match(csv,/"Income","Salaries","Salary","1","1","50000.00"/);
 mkdirSync('playwright-results',{recursive:true});await page.screenshot({path:'playwright-results/reports-tax.png',fullPage:true});
 await page.locator('nav [data-page="statements"]').click();await page.screenshot({path:'playwright-results/statements-books.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});for(const p of ['statements','transactions','reports']){const link=page.locator(`nav [data-page="${p}"]`);if(await link.isVisible())await link.click();else{await page.locator('nav .nav-more').click();await page.locator(`#modal [data-more-page="${p}"]`).click();}await page.waitForURL(new RegExp('/'+p));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,p+' fits mobile');}
 await page.screenshot({path:'playwright-results/reports-mobile.png',fullPage:true});

 // 8a. Credit card PDF: unsigned charges, Cr credits, amount due reconciles, balances shown as amounts due.
 await page.setViewportSize({width:1440,height:1000});const cardPDF={name:'hdfc-card-sep.pdf',mimeType:'application/pdf',buffer:makePDF(cardStatement)};
 await importFile(cardPDF,'hdfc',false);assert.match(await page.locator('#modal').innerText(),/looks like a credit card statement/);await page.getByRole('button',{name:'Cancel'}).click();
 await importFile(cardPDF,'card',false);assert.equal(await page.locator('#st-opening').inputValue(),'5000.00');assert.equal(await page.locator('#st-closing').inputValue(),'9974.90');
 await page.locator('#reconcile-result').getByText('This matches the total due').waitFor();await page.locator('#modal').screenshot({path:'playwright-results/card-import.png'});await page.locator('#commit-import').click();await page.locator('#modal').waitFor({state:'hidden'});
 data=await state();const card=data.state.statements.find(s=>s.accountId==='card'),cardRows=data.state.transactions.filter(t=>t.accountId==='card');
 assert.deepEqual([card.from,card.to,card.opening,card.closing],['2026-08-24','2026-09-23',-500000,-997490]);assert.equal(cardRows.length,7);
 assert.equal(cardRows.find(t=>t.description.startsWith('NETBANKING')).type,'Transfer');assert.equal(cardRows.find(t=>t.description.startsWith('SWIGGY')).amount,-45000);
 await page.locator('nav [data-page="statements"]').click();assert.match(await page.locator('[data-books="card"]').innerText(),/Outstanding\s+₹9,974\.90/);assert.match(await page.locator('.statement').filter({hasText:'hdfc-card-sep.pdf'}).innerText(),/Total due ₹9,974\.90/);
 await page.locator('nav [data-page="accounts"]').click();assert.match(await page.locator('.bank-card').filter({hasText:'HDFC Credit Card'}).innerText(),/Outstanding\s+₹9,974\.90/);
 await page.locator('nav [data-page="transactions"]').click();await page.locator('#search').fill('RELIANCE');assert.match(await page.locator('#transaction-results tbody tr').first().innerText(),/EMI 3 of 12/);await page.locator('#search').fill('');

 // 8b. Transfers: the bank debit for the card bill pairs with the card's payment, can be unlinked and relinked by hand.
 await importFile({name:'hdfc-aug.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Narration,Debit,Credit\n28/08/2026,CC 000XXXX9876 AUTOPAY HDFC CREDIT CARD,"5,000.00",\n')});await page.locator('#map-next').click();await page.locator('#commit-import').click();
 // Importing the second leg offers the link straight away; postponing it leaves a reminder on Overview.
 const pair=page.locator('.pair-row');await pair.first().waitFor();assert.match(await page.locator('#modal h2').innerText(),/Transfers found in this import/);
 assert.equal(await pair.count(),1);assert.match(await pair.innerText(),/HDFC Savings → HDFC Credit Card[\s\S]*Same day/);
 await page.getByRole('button',{name:'Cancel'}).click();const strip=page.locator('.transfer-strip');await strip.waitFor();assert.match(await strip.innerText(),/1 transfer between your accounts can be linked/);
 await strip.locator('[data-action="pair-transfers"]').click();await page.locator('#pair-confirm').click();await page.locator('#modal').waitFor({state:'hidden'});await strip.waitFor({state:'detached'});
 await page.locator('nav [data-page="transactions"]').click();await page.locator('#transaction-results tbody tr').first().waitFor();
 let tx=(await state()).state.transactions;const bankLeg=tx.find(t=>t.description.startsWith('CC 000XXXX9876')),cardLeg=tx.find(t=>t.description.startsWith('NETBANKING TRANSFER'));
 assert.ok(bankLeg.transferId&&bankLeg.transferId===cardLeg.transferId);assert.deepEqual([bankLeg.type,cardLeg.type,bankLeg.review,cardLeg.review],['Transfer','Transfer',false,false]);
 assert.match(await page.locator(`[data-transaction="${bankLeg.id}"]`).innerText(),/Transfer to HDFC Credit Card/);assert.match(await page.locator(`[data-transaction="${cardLeg.id}"]`).innerText(),/Transfer from HDFC Savings/);
 await page.locator(`[data-edit="${bankLeg.id}"]`).click();await page.getByLabel('Linked transfer').selectOption('');await page.getByRole('button',{name:'Save changes'}).click();await page.locator('#inline-transaction-form').waitFor({state:'detached'});
 tx=(await state()).state.transactions;assert.ok(!tx.find(t=>t.id===bankLeg.id).transferId&&!tx.find(t=>t.id===cardLeg.id).transferId,'unlinking clears both sides');
 await page.locator('#type-filter').selectOption('unlinked');assert.equal(await page.locator(`[data-transaction="${cardLeg.id}"]`).count(),1);
 await page.locator(`[data-edit="${cardLeg.id}"]`).click();await page.getByLabel('Linked transfer').selectOption(bankLeg.id);await page.getByRole('button',{name:'Save changes'}).click();await page.locator('#inline-transaction-form').waitFor({state:'detached'});
 tx=(await state()).state.transactions;assert.ok(tx.find(t=>t.id===bankLeg.id).transferId===tx.find(t=>t.id===cardLeg.id).transferId);
 await page.locator('#type-filter').selectOption('all');
 await page.goto(base+'/reports?period=fy-2026');const transfers=page.locator('.transfers-card');await transfers.waitFor();
 assert.match(await transfers.innerText(),/Linked transfers out · 1 pair\s+−₹5,000\.00[\s\S]*Linked transfers in\s+\+₹5,000\.00[\s\S]*Net\s+₹0\.00/);
 // 8b2. Two equally likely bank debits for one card payment: the dialog asks which one; an NSE Clearing debit is never offered.
 data=await state();const bankSt=data.state.statements.find(st=>st.name==='hdfc-aug.csv').id,cardSt=data.state.statements.find(st=>st.accountId==='card').id;
 data.state.transactions.push({id:'tie-card',statementId:cardSt,accountId:'card',account:'HDFC Credit Card',date:'2026-08-30',description:'PAYMENT RECEIVED 000ICC999',amount:700000,category:'Transfers',type:'Transfer',review:true},
  ...[['tie-a','Self BIL/INFT/AAA111/Self'],['tie-b','Self BIL/INFT/BBB222/Self'],['tie-nse','NACH trxn ACH/NSECLEARINGLTDNSEINV/X1']].map(([id,description])=>({id,statementId:bankSt,accountId:'hdfc',account:'HDFC Savings',date:'2026-08-30',description,amount:-700000,category:'Uncategorized',type:'Expense',review:true})));
 assert.equal((await put(data)).status(),200);await page.goto(base+'/transactions');await page.locator('[data-action="pair-transfers"]').first().click();
 const choice=page.locator('.pair-choice');await choice.waitFor();assert.equal(await choice.count(),1);assert.equal(await choice.locator('[data-choice]').count(),3,'two candidates plus Decide later');
 assert.doesNotMatch(await choice.innerText(),/NSECLEARING/);assert.equal(await page.locator('#pair-confirm').isDisabled(),true);
 await choice.locator('label').filter({hasText:'BBB222'}).locator('input').check();await page.locator('#pair-confirm').click();await page.locator('#modal').waitFor({state:'hidden'});
 tx=(await state()).state.transactions;const linked=id=>tx.find(t=>t.id===id).transferId;
 assert.ok(linked('tie-b')&&linked('tie-b')===linked('tie-card'));assert.ok(!linked('tie-a')&&!linked('tie-nse'));

 // 8c. Recurring payments: three monthly Netflix charges become a series that links to its transactions.
 data=await state();const octId=data.state.statements.find(st=>st.name==='hdfc-oct.xlsx').id;
 data.state.transactions.push(...['2026-08-06','2026-09-05','2026-10-06'].map((date,i)=>({id:'netflix-'+i,statementId:octId,accountId:'hdfc',account:'HDFC Savings',date,description:'NETFLIX.COM MUMBAI',amount:-64900,category:'Entertainment',type:'Expense',review:false})));
 assert.equal((await put(data)).status(),200);await page.goto(base+'/reports');const recurring=page.locator('.recurring-card');await recurring.waitFor();
 assert.match(await recurring.innerText(),/About ₹649\.00 a month[\s\S]*Netflix[\s\S]*monthly[\s\S]*No statement covers 06 Nov 2026/,'the November statement is deliberately missing in this test');
 await recurring.locator('[data-recurring="Netflix"]').click();assert.equal(await page.locator('#search').inputValue(),'Netflix');assert.equal(await page.locator('#transaction-results tbody tr').count(),3);
 await page.goto(base+'/');await page.locator('.security-strip').waitFor();

 // 8d. SIP report into an Investment account: stamp duty split out, report total checked, purchases linked to NSE Clearing debits.
 data=await state();data.state.accounts.push({id:'mf',name:'Mutual funds',bank:'Distributor',type:'Investment',last4:'',currency:'INR',archived:false});
 const augSt=data.state.statements.find(st=>st.name==='hdfc-aug.csv').id,nachDebit=(id,date,amount)=>({id,statementId:augSt,accountId:'hdfc',account:'HDFC Savings',date,description:`NACH trxn ACH/NSECLEARINGLTDNSEINV/ICIC0000/${id}`,amount,category:'Uncategorized',type:'Expense',review:true});
 data.state.transactions.push(nachDebit('sip1','2026-07-10',-2500000),nachDebit('sip2','2026-07-10',-2500000),nachDebit('sip3','2026-07-10',-2500000),nachDebit('sip4','2026-07-20',-2000000));
 assert.equal((await put(data)).status(),200);await page.goto(base+'/statements');await page.locator('h1').waitFor();
 await importFile({name:'sip-report.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:fundReport(fundRows.slice(0,4))},'mf');
 assert.notEqual(await page.locator('[data-map="charges"]').inputValue(),'-1');await page.locator('#map-next').click();
 await page.locator('#reconcile-result').getByText('add up to the report’s total').waitFor();assert.equal(await page.locator('[data-include]').count(),8,'4 purchases and 4 stamp duty charges');
 await page.locator('#commit-import').click();const sipPairs=page.locator('.pair-row');await sipPairs.first().waitFor();assert.equal(await sipPairs.count(),4);
 await page.locator('#pair-confirm').click();await page.locator('#modal').waitFor({state:'hidden'});
 tx=(await state()).state.transactions;const sipLinked=tx.filter(t=>/^sip\d$/.test(t.id));
 assert.ok(sipLinked.every(t=>t.transferId&&t.category==='Investments'&&t.type==='Transfer'));assert.equal(new Set(sipLinked.map(t=>t.transferId)).size,4);
 assert.equal(tx.filter(t=>t.accountId==='mf'&&/^Stamp duty/.test(t.description)).reduce((v,t)=>v+t.amount,0),-475);
 // An Investment account has no opening or closing balance: coverage only, no prompt for balances, no balance fields.
 await page.goto(base+'/statements?account=mf');const mfBooks=page.locator('[data-books="mf"]');await mfBooks.waitFor();
 assert.equal((await mfBooks.locator('.table-toolbar > .pill').innerText()).trim(),'No gaps');assert.match(await mfBooks.innerText(),/no opening or closing balance/);
 const mfStatement=page.locator('.statement',{hasText:'sip-report.xlsx'});assert.doesNotMatch(await mfStatement.innerText(),/No balances|Opening|Closing/);
 await mfStatement.getByRole('button',{name:'Details'}).click();await page.locator('#statement-form').waitFor();
 assert.equal(await page.locator('#statement-form [name="opening"], #statement-form [name="closing"]').count(),0,'no balance fields for an investment statement');
 await page.locator('#modal [data-action="close"]').first().click();await page.locator('#modal').waitFor({state:'hidden'});
 await page.goto(base+'/accounts');const mfCard=page.locator('.bank-card',{hasText:'Mutual funds'});await mfCard.waitFor();
 assert.doesNotMatch(await mfCard.innerText(),/balances to verify/);assert.match(await mfCard.innerText(),/Covers /);

 // 8. Paging: a large ledger renders 200 rows at a time.
 const other=await browser.newContext();assert.equal((await other.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:users[1].email,password:users[1].password}})).status(),200);
 // A full statement period can contain no activity after the last recurring payment.
 const regression=await state(other);regression.state={schemaVersion:2,initialized:true,accounts:[{id:'a',name:'Coverage test',bank:'',type:'Savings',last4:'',currency:'INR',archived:false}],statements:[{id:'coverage',accountId:'a',account:'Coverage test',name:'jan-april.csv',count:3,created:'2026-04-30T00:00:00Z',from:'2026-01-01',to:'2026-04-30'}],rules:[],transactions:['2026-01-05','2026-02-05','2026-03-05'].map((date,i)=>({id:'coverage-'+i,statementId:'coverage',accountId:'a',account:'Coverage test',date,description:'NETFLIX',amount:-64900,category:'Entertainment',type:'Expense',review:false}))};
 assert.equal((await put(regression,other)).status(),200);const coveragePage=await other.newPage();watch(coveragePage);await coveragePage.goto(base+'/reports');await coveragePage.locator('.recurring-card').waitFor();assert.match(await coveragePage.locator('.recurring-card .recurring-missing').innerText(),/Expected around .* but not in that statement/);await coveragePage.close();
 data=await state(other);data.state={schemaVersion:2,initialized:true,accounts:[{id:'a',name:'Bulk',bank:'',type:'Savings',last4:'',currency:'INR',archived:false}],statements:[{id:'s',accountId:'a',account:'Bulk',name:'bulk.csv',count:450,created:'2026-10-16T00:00:00Z'}],rules:[],transactions:Array.from({length:450},(_,i)=>({id:'t'+i,statementId:'s',accountId:'a',account:'Bulk',date:'2026-09-'+String(1+i%28).padStart(2,'0'),description:'UPI/DR/'+(100000+i)+'/SHOP',amount:-(100+i),category:'Shopping',type:'Expense',review:true}))};
 assert.equal((await put(data,other)).status(),200);
 const p2=await other.newPage();watch(p2);await p2.goto(base+'/transactions');await p2.locator('#transaction-results tbody tr').first().waitFor();
 assert.equal(await p2.locator('#transaction-results tbody tr').count(),200);await p2.locator('[data-action="more"]').click();assert.equal(await p2.locator('#transaction-results tbody tr').count(),400);await p2.locator('[data-action="more"]').click();assert.equal(await p2.locator('#transaction-results tbody tr').count(),450);
 await p2.locator('[data-select-all]').check();assert.match(await p2.locator('.bulk-bar').innerText(),/450 selected/);
 // 8e. Find and fix: a row counted twice by two overlapping imports (different narration, same running balance), and a
 // card purchase made before the cut-off but printed on the next statement, and a row the ledger never got (the running
 // balance jumps). Each is fixed from the books check.
 {const acc=(id,name,type)=>({id,name,bank:'',type,last4:'',currency:'INR',archived:false}),st=(id,accountId,account,name,from,to,opening,closing,created)=>({id,accountId,account,name,count:1,created,from,to,opening,closing});
  const tx=(id,accountId,account,statementId,date,amount,description,balance)=>({id,accountId,account,statementId,date,amount,description,category:'Uncategorized',type:amount>0?'Income':'Expense',review:false,...(balance===undefined?{}:{balance})});
  data=await state(other);data.state={schemaVersion:2,initialized:true,rules:[],accounts:[acc('b','Fix bank','Savings'),acc('c','Fix card','Credit card'),acc('g','Gap bank','Savings')],
   statements:[st('oct','b','Fix bank','oct.pdf','2026-10-01','2026-10-31',100000,50000,'2026-11-01T00:00:00Z'),st('nov','b','Fix bank','nov.xls','2026-10-15','2026-11-15',100000,30000,'2026-11-16T00:00:00Z'),
    st('card1','c','Fix card','card-1.pdf','2026-05-13','2026-06-12',0,-60000,'2026-06-20T00:00:00Z'),st('card2','c','Fix card','card-2.pdf','2026-06-13','2026-07-12',-60000,-112400,'2026-07-20T00:00:00Z'),
    st('gap','g','Gap bank','gap.pdf','2026-09-01','2026-09-30',100000,50000,'2026-10-01T00:00:00Z')],
   transactions:[tx('r1','b','Fix bank','oct','2026-10-20',-50000,'UPI-RENT',50000),tx('r2','b','Fix bank','nov','2026-10-20',-50000,'UPI/RENT/LANDLORD',50000),tx('r3','b','Fix bank','nov','2026-11-03',-20000,'UPI/GROCER',30000),
    tx('p1','c','Fix card','card1','2026-05-20',-60000,'AMAZON PAY'),tx('late','c','Fix card','card2','2026-06-11',-52400,'BOOKMYSHOW'),
    tx('g1','g','Gap bank','gap','2026-09-05',-20000,'UPI/CAFE',80000),tx('g2','g','Gap bank','gap','2026-09-20',-10000,'UPI/FUEL',50000)]};
  assert.equal((await put(data,other)).status(),200);
  const fix=await other.newPage();watch(fix);await fix.goto(base+'/statements');const dup=fix.locator('.books-issues li',{hasText:'oct.pdf'});await dup.waitFor();
  assert.equal(await fix.locator('.books-issues li').count(),5,'both bank statements, both card statements and the gap statement are off');
  await dup.locator('[data-fix-statement]').click();const found=fix.locator('#modal .fix-item').first();await found.waitFor();assert.match(await found.innerText(),/Counted twice/);
  await found.locator('.fix-row',{has:fix.locator('.pill',{hasText:'Extra'})}).locator('[data-fix-delete]').click();
  await fix.locator('#modal .notice.success').waitFor();await fix.locator('#modal [data-action="close"]').first().click();await fix.locator('#modal').waitFor({state:'hidden'});
  await fix.locator('.books-issues li',{hasText:'card-1.pdf'}).locator('[data-fix-statement]').click();
  assert.match(await fix.locator('#modal .fix-item').first().innerText(),/statement cut-off/);await fix.locator('#modal [data-fix-redate]').click();
  await fix.locator('#modal .notice.success').waitFor();await fix.locator('#modal [data-action="close"]').first().click();await fix.locator('#modal').waitFor({state:'hidden'});
  await fix.locator('.books-issues li',{hasText:'gap.pdf'}).locator('[data-fix-statement]').click();
  assert.match(await fix.locator('#modal .fix-item').first().innerText(),/running balance stops matching/);
  const opener=fix.locator('#modal [data-fix-add-open]'),addForm=fix.locator('#fix-add-form');assert.equal(await addForm.isVisible(),false,'the add form waits for its button');
  await opener.click();await addForm.waitFor();assert.equal(await opener.isVisible(),false,'the button gives way to the form');
  assert.equal(await addForm.locator('[name=date]').inputValue(),'2026-09-20');assert.equal(await addForm.locator('[name=amount]').inputValue(),'-200.00');
  await addForm.locator('[name=date]').fill('2026-09-12');await addForm.locator('[name=description]').fill('UPI/PHARMACY');await addForm.getByRole('button',{name:'Add row'}).click();
  await fix.locator('#modal .notice.success').waitFor();await fix.locator('#modal [data-action="close"]').first().click();await fix.locator('#modal').waitFor({state:'hidden'});
  assert.equal(await fix.locator('.books-issues li').count(),0,'every statement reconciles');
  const fixed=(await state(other)).state,added=fixed.transactions.filter(t=>!['late','p1','r1','r3','g1','g2'].includes(t.id));
  assert.deepEqual(fixed.transactions.map(t=>t.id).filter(id=>id!==added[0]?.id).sort(),['g1','g2','late','p1','r1','r3']);assert.equal(fixed.transactions.find(t=>t.id==='late').date,'2026-06-13');
  assert.equal(added.length,1);assert.deepEqual([added[0].date,added[0].amount,added[0].description,added[0].statementId,added[0].accountId],['2026-09-12',-20000,'UPI/PHARMACY','gap','g']);
  assert.equal(fixed.transactions.indexOf(added[0])+1,fixed.transactions.findIndex(t=>t.id==='g2'),'added in the statement’s row order, before the row whose balance jumped');
  assert.equal(fixed.statements.find(s=>s.id==='gap').count,3);}
 await other.close();

 // 9. Two-step verification: enable with an authenticator code, then sign in through the UI with a code.
 await page.setViewportSize({width:1440,height:1000});await page.goto(base+'/security');await page.getByLabel('Current password').fill(users[0].password);await page.getByRole('button',{name:'Set up two-step verification'}).click();
 const secret=(await page.locator('.secret-key code').innerText()).replace(/\s/g,'');assert.equal(await page.locator('.backup-codes li').count()>=8,true);
 const enableCode=totp(secret);await page.getByLabel('Authentication code').fill(enableCode);await page.getByRole('button',{name:'Turn on two-step verification'}).click();await page.getByText('Two-step verification is on.').waitFor();
 const fresh=await browser.newContext(),login=await fresh.newPage();watch(login);
 const apiLogin=await fresh.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:users[0].email,password:users[0].password}});assert.equal((await apiLogin.json()).twoFactorRedirect,true);
 assert.equal((await fresh.request.get(base+'/api/ledger')).status(),401,'Password alone must not open the ledger');
 await fresh.clearCookies();await login.goto(base+'/login?next=%2Freports');await login.getByLabel('Email address').fill(users[0].email);await login.getByLabel('Password').fill(users[0].password);await login.getByRole('button',{name:'Sign in'}).click();
 await login.getByLabel('Authentication code').fill('000000');await login.getByRole('button',{name:'Verify and sign in'}).click();await login.locator('.auth-error').waitFor();
 let code=totp(secret);if(code===enableCode){await sleep(30000-Date.now()%30000+500);code=totp(secret);}
 await login.getByLabel('Authentication code').fill(code);await login.getByRole('button',{name:'Verify and sign in'}).click();await login.waitForURL(u=>new URL(u).pathname==='/reports');
 assert.equal((await fresh.request.get(base+'/api/ledger')).status(),200);await fresh.close();
 await page.goto(base+'/');await page.locator('.metrics').waitFor();assert.equal(await page.locator('.security-strip').count(),0,'reminder disappears once two-step verification is on');

 assert.deepEqual(problems,[]);
 console.log('PASS: SIP report import with stamp duty and total check, SIP purchases linked to NSE Clearing debits, picking between equal transfer matches, investments not offered, transfer prompt after import, Overview transfer strip, Reports transfers net to zero, recurring payments, two-step reminder, transfer pairing (find, confirm, unlink, relink, unlinked filter), credit card PDF import (signs, amount due, card account warning, outstanding balance, EMI labels), Excel import with period/balances, duplicate re-import, unreadable-row detection, missing-period and balance-break detection, statement details, rule back-fill, bulk edit with type safety, tax summary and export, mobile layout, 200-row paging, two-step verification, no CSP violations.');
}finally{await browser.close();for(const user of created)await operator(false,user);}
