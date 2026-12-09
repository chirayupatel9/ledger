// Live checks for CA access: you add your CA in Settings with the last day; without two-step verification they can't
// open your ledger; with it they see it read-only with a banner and only the CA pages, change a category (saved under
// their name in your Change history, without an Undo of their own), can't change anything else (refused by the
// server), download a statement original, record a tax payment, and lose everything when you revoke. Synthetic data
// on two disposable accounts.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {spawn} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.LEDGER_URL||'https://ledger.chirayupatel.dev';
const owner={name:'Owner QA',email:`bank-qa-${randomUUID()}@example.test`,password:randomBytes(24).toString('base64url')};
const ca={name:'Priya CA',email:`bank-qa-${randomUUID()}@example.test`,password:randomBytes(24).toString('base64url')};
function operator(script,input){return new Promise((resolve,reject)=>{const child=spawn('sudo',['-n','docker','compose','exec','-T','api',...script],{stdio:['pipe','ignore','ignore']});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(Error('Operator step failed')));child.stdin.end(JSON.stringify(input));});}
const remove=u=>operator(['node','--input-type=module','-e',`import {pool} from './apps/api/dist/apps/api/src/database.js';let s='';for await(const c of process.stdin)s+=c;const {email}=JSON.parse(s);if(!/^bank-qa-[a-f0-9-]+@example\\.test$/.test(email))throw Error('Unexpected email');await pool.query('DELETE FROM "user" WHERE email=$1',[email]);await pool.end();`],u);
function totp(uri){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits='';for(const c of new URL(uri).searchParams.get('secret').replace(/=/g,''))bits+=alphabet.indexOf(c).toString(2).padStart(5,'0');const key=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac('sha1',key).update(counter).digest(),o=h[19]&15;return String((h.readUInt32BE(o)&0x7fffffff)%1e6).padStart(6,'0');}
const tx=(id,date,description,amount,category)=>({id,statementId:'s',accountId:'h',account:'HDFC Savings',date,description,amount,category,type:amount>0?'Income':'Expense',review:category==='Uncategorized'});
const browser=await chromium.launch({headless:true}),problems=[],created=[];
try{
 for(const u of [owner,ca]){await operator(['node','apps/api/dist/apps/api/src/create-account.js'],u);created.push(u);}
 const watch=p=>{p.on('pageerror',e=>problems.push('pageerror: '+e.message));p.on('console',m=>{if(m.type()==='error'&&/Content Security Policy|Refused to/i.test(m.text()))problems.push('csp: '+m.text())});};
 const session=async u=>{const ctx=await browser.newContext({viewport:{width:1400,height:1000}});assert.equal((await ctx.request.post(base+'/api/auth/sign-in/email',{headers:{Origin:base},data:{email:u.email,password:u.password}})).status(),200);const page=await ctx.newPage();watch(page);return {ctx,page};};
 const me=await session(owner),them=await session(ca);
 const get=async(ctx,path='/api/ledger')=>(await ctx.request.get(base+path)).json();
 // Your ledger: one account, a statement with its original file, two payments.
 const fileId=randomUUID();
 assert.equal((await me.ctx.request.post(base+'/api/files',{headers:{Origin:base},multipart:{id:fileId,file:{name:'hdfc-nov.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Description,Debit,Credit\n03/11/2026,AWS EMEA,1500,\n')}}})).status(),201);
 let data=await get(me.ctx);data.state={schemaVersion:2,initialized:true,rules:[],accounts:[{id:'h',name:'HDFC Savings',bank:'HDFC Bank',type:'Savings',last4:'4821',currency:'INR',archived:false}],
  statements:[{id:'s',accountId:'h',account:'HDFC Savings',name:'hdfc-nov.csv',fileId,count:2,created:'2026-12-01T00:00:00Z'}],
  transactions:[tx('aws','2026-11-03','AWS EMEA',-150000,'Uncategorized'),tx('rent','2026-11-05','UPI-SURESH PATEL-suresh@ybl-628544445501-RENT',-2500000,'Rent')]};
 assert.equal((await me.ctx.request.put(base+'/api/ledger',{headers:{Origin:base},data})).status(),200);
 const ownerId=(await (await me.ctx.request.get(base+'/api/auth/get-session')).json()).user.id;

 // 1. Settings → Your CA: add them by email; 31 July is offered as the last day.
 await me.page.goto(base+'/settings');const card=me.page.locator('#ca-access'),form=card.locator('#ca-form');await form.waitFor();
 assert.match(await form.locator('[name=until]').inputValue(),/^\d{4}-07-31$/);
 await form.locator('[name=email]').fill(owner.email);await form.getByRole('button',{name:'Add CA'}).click();await card.getByText('That’s your own email address').waitFor();
 await form.locator('[name=email]').fill(ca.email);await form.locator('[name=name]').fill('Priya CA');await form.getByRole('button',{name:'Add CA'}).click();
 await me.page.locator('#toast').getByText(/Priya CA can open your ledger until/).waitFor();
 const grantRow=card.locator('.ca-row',{hasText:'Priya CA'});await grantRow.getByText('Active').waitFor();assert.match(await grantRow.innerText(),/not opened yet/);

 // 2. Your CA, without two-step verification: listed on their Overview, but it doesn't open.
 let shared=await get(them.ctx,'/api/shared');assert.deepEqual([shared.ledgers.length,shared.ledgers[0].owner,shared.ledgers[0].name,shared.twoFactorEnabled],[1,ownerId,owner.name,false]);
 await them.page.goto(base+'/');await them.page.locator('#ca-shared').getByText(/Owner QA shared their ledger with you as their CA/).waitFor();
 assert.match(await them.page.locator('#ca-shared').innerText(),/Turn on two-step verification to open it/);
 assert.equal((await them.ctx.request.get(base+`/api/shared/${ownerId}/ledger`)).status(),403);
 await them.page.goto(base+`/?ledger=${ownerId}`);await them.page.getByText('This shared ledger can’t open').waitFor();
 assert.equal(await them.page.getByRole('link',{name:'Set up two-step verification'}).count(),1);
 assert.equal((await them.ctx.request.get(base+'/api/files/'+fileId)).status(),404,'no file without two-step verification');

 // 3. With two-step verification on: the ledger opens with a banner and only the CA pages; no Add, history or settings.
 const {totpURI}=await(await them.ctx.request.post(base+'/api/auth/two-factor/enable',{headers:{Origin:base},data:{password:ca.password}})).json();
 assert.equal((await them.ctx.request.post(base+'/api/auth/two-factor/verify-totp',{headers:{Origin:base},data:{code:totp(totpURI)}})).status(),200);
 await them.page.goto(base+'/');await them.page.locator('#ca-shared [data-ca-open]').click();await them.page.waitForURL(/\?ledger=/);
 const banner=them.page.locator('.ca-banner');await banner.waitFor();assert.match(await banner.innerText(),/Owner QA’s ledger · You’re their CA until/);
 assert.deepEqual(await them.page.locator('aside nav a[data-page]').evaluateAll(a=>a.map(x=>x.dataset.page)),['overview','transactions','statements','reports','tax']);
 for(const s of ['nav .nav-add','[data-action="upload"]','[data-action="history"]','[data-action="settings"]'])assert.equal(await them.page.locator(s).count(),0,s);
 await them.page.goto(base+`/settings?ledger=${ownerId}`);await banner.waitFor();assert.equal(new URL(them.page.url()).pathname,'/','Settings isn’t a CA page');

 // 4. A category change is saved under their name in your history, with no Undo for them.
 await them.page.goto(base+`/transactions?ledger=${ownerId}`);await them.page.locator('[data-edit="aws"]').click();
 await them.page.locator('#inline-transaction-form [name="category"]').selectOption('Bills & utilities');
 await Promise.all([them.page.waitForResponse(r=>r.url().includes(`/api/shared/${ownerId}/ledger`)&&r.request().method()==='PUT'&&r.status()===200),them.page.locator('#inline-transaction-form button[type="submit"]').click()]);
 await them.page.locator('#toast').waitFor();assert.equal(await them.page.locator('#toast button',{hasText:'Undo'}).count(),0);
 const mine=await get(me.ctx);assert.equal(mine.state.transactions.find(t=>t.id==='aws').category,'Bills & utilities');
 assert.match((await get(me.ctx,'/api/ledger/history')).changes[0].action,/^Priya CA \(CA\): /);

 // 5. Anything else is refused by the server, whatever the browser sends; a title change in the editor is undone.
 const put=state=>them.ctx.request.put(base+`/api/shared/${ownerId}/ledger`,{headers:{Origin:base},data:{state,revision:mine.revision,action:'Try'}});
 for(const change of [s=>{s.transactions[0].displayName='Cloud'},s=>{s.transactions[1].amount=-1},s=>{s.transactions.pop()},s=>{s.rules.push({keyword:'aws',category:'Shopping'})},s=>{delete s.statements[0].fileId}]){
  const s=structuredClone(mine.state);change(s);const r=await put(s);assert.equal(r.status(),403);assert.match((await r.json()).error,/As their CA you can/);}
 await them.page.locator('[data-edit="rent"]').click();await them.page.locator('#inline-transaction-form [name="displayName"]').fill('Landlord');await them.page.locator('#inline-transaction-form button[type="submit"]').click();
 await them.page.locator('#toast').getByText(/As their CA you can change categories/).waitFor();assert.equal((await get(me.ctx)).state.transactions.find(t=>t.id==='rent').displayName,undefined);
 const tax=structuredClone((await get(me.ctx)).state);tax.taxPayments=[{id:randomUUID(),paidOn:'2026-12-08',amountPaise:15000000,kind:'advance'}];
 const latest=(await get(me.ctx)).revision;assert.equal((await them.ctx.request.put(base+`/api/shared/${ownerId}/ledger`,{headers:{Origin:base},data:{state:tax,revision:latest,action:'Tax payment recorded'}})).status(),200,'the Tax page is theirs to fix');

 // 6. Statement originals download; your files are no one else's.
 const file=await them.ctx.request.get(base+'/api/files/'+fileId);assert.equal(file.status(),200);assert.match(await file.text(),/AWS EMEA/);
 const stranger={name:'Stranger QA',email:`bank-qa-${randomUUID()}@example.test`,password:randomBytes(24).toString('base64url')};await operator(['node','apps/api/dist/apps/api/src/create-account.js'],stranger);created.push(stranger);
 const other=await session(stranger);assert.equal((await other.ctx.request.get(base+'/api/files/'+fileId)).status(),404);assert.equal((await other.ctx.request.get(base+`/api/shared/${ownerId}/ledger`)).status(),403);

 // 7. You see when they last opened it, and revoking cuts them off at once.
 await me.page.reload();await grantRow.waitFor();assert.match(await grantRow.innerText(),/last opened /);
 me.page.once('dialog',d=>d.accept());await grantRow.getByRole('button',{name:'Revoke'}).click();await me.page.locator('#toast').getByText('Priya CA can no longer open your ledger').waitFor();
 await grantRow.locator('.pill',{hasText:'Revoked'}).waitFor();
 assert.equal((await them.ctx.request.get(base+`/api/shared/${ownerId}/ledger`)).status(),403);assert.equal((await them.ctx.request.get(base+'/api/files/'+fileId)).status(),404);
 assert.equal((await get(them.ctx,'/api/shared')).ledgers.length,0);
 assert.deepEqual(problems,[]);
 console.log('PASS: CA added in Settings (31 July offered, own email refused); no access without two-step verification; with it, banner and CA pages only, a category saved under their name without an Undo, other changes refused by the server, the Tax page editable, statement original downloads (not for others); last opened shown; revoking cuts access; no CSP violations.');
}finally{await browser.close();for(const u of created)await remove(u).catch(()=>{});}
