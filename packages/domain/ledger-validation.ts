import {upgradeAccounts,accountKey,accountTypes} from './accounts.js';
import {categories,parseDate} from './core.js';
import {taxTagIds} from './tax.js';
import {normalizeTransfers} from './transfers.js';
import {defaultPreferences,dashboardCards,reportCards} from './preferences.js';
import {validTags} from './tags.js';
import {taxYears} from './tax-rules.js';
import {businessHeadIds} from './business.js';
import {assetBlockIds} from './depreciation.js';
export type LedgerState={schemaVersion:number;accounts:any[];transactions:any[];statements:any[];rules:any[];initialized:boolean;preferences:any;titleRules:any[];customCategories:any[];categoryOverrides:Record<string,any>;recurringDismissed:{key:string;payee:string;at:string}[];tagRules:{id:string;mode:string;keyword:string;tag:string}[];budgets:{category:string;amount:number}[];fundMatches:{scheme:string;code:number|null}[];receipts:any[];taxProfile?:any;taxPayments?:any[];rates?:any[];invoices?:any[];remittances?:any[];assets?:any[]};
export class InputError extends Error{status=400}
const fail=(m:string):never=>{throw new InputError(m)};
const string=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max;
const id=(v:unknown)=>typeof v==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(v);
const paise=(v:unknown)=>v===undefined||(Number.isSafeInteger(v)&&Math.abs(v as number)<=1e14);
const day=(v:unknown)=>v===undefined||(typeof v==='string'&&parseDate(v)===v);
// A receipt is a photo stored with POST /api/files; ledger.ts checks the file exists and belongs to this person.
const receipt=(r:any)=>r&&id(r.id)&&string(r.name,255)&&string(r.addedAt,40)&&Number.isFinite(Date.parse(r.addedAt));
const sources=['message','receipt','manual'];
const plain=(v:unknown)=>!!v&&typeof v==='object'&&!Array.isArray(v);
const whole=(v:unknown,max:number)=>Number.isSafeInteger(v)&&(v as number)>=0&&(v as number)<=max;
function cleanTaxProfile(p:any){
 if(p===undefined||p===null)return undefined;
 const bad='Invalid tax assumptions. Check the amounts, rates and months.';
 if(!plain(p))fail(bad);
 const year=p.year??null;if(year!==null&&!taxYears.includes(year))fail('There are no tax rules for that year.');
 if(p.regime!==undefined&&!['new','old'].includes(p.regime))fail(bad);
 if(p.method!==undefined&&!['actual','presumptive'].includes(p.method))fail(bad);
 const y=year??taxYears.at(-1),first=`${y}-04`,last=`${y+1}-03`;
 const out:any={...(year!==null?{year}:{}),...(p.regime?{regime:p.regime}:{}),...(p.method?{method:p.method}:{})};
 const pick=(o:any,rules:Record<string,(v:unknown)=>boolean>)=>{const r:any={};for(const [k,ok] of Object.entries(rules)){if(o[k]===undefined)continue;if(!ok(o[k]))fail(bad);r[k]=o[k];}return r;};
 if(p.scenario!==undefined){
  if(!plain(p.scenario))fail(bad);
  const s=p.scenario,money=(v:unknown)=>whole(v,1e14);
  const scenario=pick(s,{fromMonth:v=>typeof v==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(v)&&v>=first&&v<=last,hoursPerMonth:v=>whole(v,74400),centsPerHour:v=>whole(v,1e7),rateE4:v=>whole(v,1e7),expensesPaise:money,depreciationPaise:money,receiptsYtdPaise:money});
  if(s.raise!==undefined){if(!plain(s.raise)||!whole(s.raise.centsPerHour,1e7)||!s.raise.centsPerHour||!day(s.raise.from)||!s.raise.from||s.raise.from<`${y}-04-01`||s.raise.from>`${y+1}-03-31`)fail('Invalid raise. Enter the new rate and a date inside the tax year.');scenario.raise={centsPerHour:s.raise.centsPerHour,from:s.raise.from};}
  out.scenario=scenario;
 }
 // Bank debits you said are not tax payments, so they are no longer suggested.
 if(p.notPayments!==undefined){if(!Array.isArray(p.notPayments)||p.notPayments.length>500||!p.notPayments.every(id)||new Set(p.notPayments).size!==p.notPayments.length)fail(bad);if(p.notPayments.length)out.notPayments=[...p.notPayments];}
 // Each block's written-down value at the start of the year, from last year's return.
 if(p.openingWdv!==undefined){if(!plain(p.openingWdv))fail(bad);const w=pick(p.openingWdv,Object.fromEntries(assetBlockIds.map((k:string)=>[k,(v:unknown)=>whole(v,1e14)])));if(Object.keys(w).length)out.openingWdv=w;}
 // The letterhead for your invoice PDFs: your name and address, the client's, and your LUT acknowledgement number.
 // Never a PAN, so never a GSTIN (which contains one): that is typed each time a PDF is made.
 if(p.invoicing!==undefined){
  const ok=(v:unknown,max:number)=>v===undefined||(string(v,max)&&!/[A-Z]{5}[0-9]{4}[A-Z]/i.test(v as string));
  const i=p.invoicing;if(!plain(i)||!ok(i.fromName,120)||!ok(i.fromAddress,400)||!ok(i.clientName,120)||!ok(i.clientAddress,400)||!ok(i.lutArn,40))fail('Invalid invoice details. Use plain text, and never a PAN or GSTIN.');
  const w:any={};for(const k of ['fromName','fromAddress','clientName','clientAddress','lutArn'])if(typeof i[k]==='string'&&i[k].trim())w[k]=i[k].trim();if(Object.keys(w).length)out.invoicing=w;
 }
 // Payments you said are not business expenses, so they are no longer suggested.
 if(p.notBusiness!==undefined){if(!Array.isArray(p.notBusiness)||p.notBusiness.length>2000||!p.notBusiness.every(id)||new Set(p.notBusiness).size!==p.notBusiness.length)fail(bad);if(p.notBusiness.length)out.notBusiness=[...p.notBusiness];}
 // Bank credits you said are not money from abroad, so they are no longer listed as unmatched.
 if(p.notRemittances!==undefined){if(!Array.isArray(p.notRemittances)||p.notRemittances.length>500||!p.notRemittances.every(id)||new Set(p.notRemittances).size!==p.notRemittances.length)fail(bad);if(p.notRemittances.length)out.notRemittances=[...p.notRemittances];}
 if(p.oldRegime!==undefined){if(!plain(p.oldRegime))fail(bad);out.oldRegime=pick(p.oldRegime,{c80:v=>whole(v,1e14),ccd1b80:v=>whole(v,1e14),d80:v=>whole(v,1e14),other:v=>whole(v,1e14)});}
 return out;
}
export function validateLedger(input:any):LedgerState{
 if(!input||!Array.isArray(input.transactions)||!Array.isArray(input.statements)||!Array.isArray(input.rules))fail('Invalid ledger data.');
 if(input.transactions.length>25000||input.statements.length>2000||input.rules.length>500)fail('This ledger exceeds the supported limit (25,000 transactions, 2,000 statements, 500 rules).');
 if(input.accounts!==undefined&&!Array.isArray(input.accounts))fail('Invalid bank accounts.');
 if(input.accounts?.some((a:any)=>!a||typeof a!=='object'))fail('Invalid bank account.');
 if(input.statements.some((s:any)=>!s)||input.transactions.some((t:any)=>!t))fail('Invalid ledger records.');
 input=upgradeAccounts(input);
 if(input.accounts.length>200)fail('This ledger supports up to 200 bank accounts.');
 const aids=new Set<string>(),names=new Set<string>();
 const accounts=input.accounts.map((a:any)=>{
  if(!id(a.id)||aids.has(a.id)||!string(a.name,160)||!a.name.trim()||names.has(accountKey(a.name))||!string(a.bank,100)||!accountTypes.includes(a.type)||!string(a.last4,4)||!/^(?:[0-9]{4})?$/.test(a.last4)||a.currency!=='INR'||typeof a.archived!=='boolean')fail('Invalid bank account. Use a unique name, INR, and four digits or leave the ending blank.');
  aids.add(a.id);names.add(accountKey(a.name));return {id:a.id,name:a.name.trim(),bank:a.bank.trim(),type:a.type,last4:a.last4,currency:'INR',archived:a.archived};
 });
 const accountMap=new Map<string,any>(accounts.map((a:any)=>[a.id,a]));
 const sids=new Set<string>();
 const statements=input.statements.map((s:any)=>{if(!s||!id(s.id)||sids.has(s.id)||!string(s.name,255)||!string(s.account,160)||!s.account.trim()||!aids.has(s.accountId)||!Number.isInteger(s.count)||s.count<0||!string(s.created,40)||!Number.isFinite(Date.parse(s.created))||(s.fileId&&!id(s.fileId)))fail('Invalid statement metadata.');
  if(!day(s.from)||!day(s.to)||(s.from===undefined)!==(s.to===undefined)||(s.from&&s.from>s.to)||!paise(s.opening)||!paise(s.closing))fail('Invalid statement period or balance.');
  sids.add(s.id);return {id:s.id,name:s.name,account:accountMap.get(s.accountId).name,accountId:s.accountId,count:s.count,created:s.created,...(s.fileId?{fileId:s.fileId}:{}),...(s.migrated?{migrated:true}:{}),...(s.from?{from:s.from,to:s.to}:{}),...(s.opening!==undefined?{opening:s.opening}:{}),...(s.closing!==undefined?{closing:s.closing}:{})}});
 const statementMap=new Map<string,any>(statements.map((s:any)=>[s.id,s]));
 const tids=new Set<string>();const counts:Record<string,number>={};
 // Relabelled built-ins and your own categories. Every name and label shown must be unique (case-insensitive).
 if(input.categoryOverrides!==undefined&&(!input.categoryOverrides||typeof input.categoryOverrides!=='object'||Array.isArray(input.categoryOverrides)))fail('Invalid category settings.');
 if(input.customCategories!==undefined&&!Array.isArray(input.customCategories))fail('Invalid categories.');
 if(input.customCategories?.length>100)fail('Up to 100 custom categories are supported.');
 const hex=(v:unknown)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v),shown=new Set<string>(categories.map((c:string)=>c.toLowerCase())),cids=new Set<string>();
 const categoryOverrides:Record<string,any>={};
 for(const [name,o] of Object.entries(input.categoryOverrides||{}) as [string,any][]){
  if(!categories.includes(name)||!o||typeof o!=='object'||(o.label!==undefined&&(!string(o.label,40)||!o.label.trim()))||(o.color!==undefined&&!hex(o.color))||(o.hidden!==undefined&&typeof o.hidden!=='boolean')||(o.hidden&&['Uncategorized','Transfers'].includes(name)))fail('Invalid category settings.');
  const label=o.label?.trim().replace(/\s+/g,' ');
  if(label&&label!==name){if(shown.has(label.toLowerCase()))fail('Another category already uses that name.');shown.add(label.toLowerCase());}
  const clean={...(label&&label!==name?{label}:{}),...(o.color?{color:o.color.toLowerCase()}:{}),...(o.hidden?{hidden:true}:{})};if(Object.keys(clean).length)categoryOverrides[name]=clean;
 }
 const customCategories=(input.customCategories||[]).map((c:any)=>{
  if(!c||!id(c.id)||cids.has(c.id)||!string(c.name,40)||!c.name.trim()||!hex(c.color)||!['expense','income'].includes(c.kind)||(c.hidden!==undefined&&typeof c.hidden!=='boolean'))fail('Invalid custom category. Use a name up to 40 characters and a colour.');
  const name=c.name.trim().replace(/\s+/g,' ');if(shown.has(name.toLowerCase()))fail('Another category already uses that name.');
  shown.add(name.toLowerCase());cids.add(c.id);return {id:c.id,name,color:c.color.toLowerCase(),kind:c.kind,...(c.hidden?{hidden:true}:{})};
 });
 const allowed=new Set<string>([...categories,...customCategories.map((c:any)=>c.name)]);
 const transactions=input.transactions.map((t:any)=>{
  if(!t||!id(t.id)||tids.has(t.id)||!string(t.date,10)||parseDate(t.date)!==t.date||!string(t.description,4000)||!t.description.trim()||!string(t.account,160)||!t.account.trim()||!aids.has(t.accountId)||(t.source!==undefined&&(!sources.includes(t.source)||t.statementId!==undefined))||(t.source===undefined&&statementMap.get(t.statementId)?.accountId!==t.accountId)||!Number.isSafeInteger(t.amount)||t.amount===0||Math.abs(t.amount)>1e14||!allowed.has(t.category)||!['Income','Expense','Transfer','Refund'].includes(t.type)||(t.source===undefined&&!sids.has(t.statementId))||(t.receipts!==undefined&&(!Array.isArray(t.receipts)||t.receipts.length>5||!t.receipts.every(receipt)))||(t.note!==undefined&&!string(t.note,4000))||(t.displayName!==undefined&&!string(t.displayName,160))||!paise(t.balance)||(t.taxTag!==undefined&&t.taxTag!==''&&!taxTagIds.includes(t.taxTag))||(t.transferId!==undefined&&!id(t.transferId))||(t.ref!==undefined&&!(typeof t.ref==='string'&&/^[A-Za-z0-9-]{1,40}$/.test(t.ref))))fail('Invalid transaction. Check dates, amounts, categories, and statement references.');
  // The business share of a payment: a head, a whole percentage, how it was paid and whether there is a GST invoice.
  // Kept on payments only: a row edited into a credit loses it, as a link to a missing transaction is dropped.
  if(t.business!==undefined&&(!plain(t.business)||!businessHeadIds.includes(t.business.head)||!Number.isInteger(t.business.pct)||t.business.pct<1||t.business.pct>100||(t.business.method!==undefined&&!['bank','upi','card','cash'].includes(t.business.method))||(t.business.gst!==undefined&&typeof t.business.gst!=='boolean')))fail('Invalid business expense. Choose a head and a share from 1 to 100% on a payment.');
  if(t.tags!==undefined&&!validTags(t.tags))fail('Invalid transaction tags. Use up to 20 tags of up to 40 characters each, without commas.');
  if((t.type==='Expense'&&t.amount>0)||(['Income','Refund'].includes(t.type)&&t.amount<0))fail('Transaction type does not match its amount direction.');
  tids.add(t.id);if(t.statementId)counts[t.statementId]=(counts[t.statementId]||0)+1;return {id:t.id,date:t.date,description:t.description,amount:t.amount,account:accountMap.get(t.accountId).name,accountId:t.accountId,category:t.category,type:t.type,review:!!t.review,...(t.source?{source:t.source}:{statementId:t.statementId}),...(t.receipts?.length?{receipts:t.receipts.map((r:any)=>({id:r.id,name:r.name,addedAt:r.addedAt}))}:{}),...(t.note?{note:t.note}:{}),...(t.displayName?.trim()?{displayName:t.displayName.trim()}:{}),...(t.balance!==undefined?{balance:t.balance}:{}),...(t.taxTag?{taxTag:t.taxTag}:{}),...(t.transferId?{transferId:t.transferId}:{}),...(t.ref?{ref:t.ref}:{}),...(t.tags?.length?{tags:[...t.tags]}:{}),...(t.business&&t.amount<0?{business:{head:t.business.head,pct:t.business.pct,...(t.business.method?{method:t.business.method}:{}),...(t.business.gst?{gst:true}:{})}}:{})};
 });
 // A link survives only as two Transfer legs of equal and opposite amounts in different accounts.
 normalizeTransfers(transactions);
 for(const s of statements)s.count=counts[s.id]||0;
 const rules=input.rules.map((r:any)=>{if(!r||!string(r.keyword,200)||!r.keyword.trim()||!allowed.has(r.category))fail('Invalid category rule.');return {keyword:r.keyword.trim(),category:r.category}});
 if(input.preferences!==undefined&&(!input.preferences||typeof input.preferences!=='object'||Array.isArray(input.preferences)))fail('Invalid display preferences.');
 const preferences={...defaultPreferences,...input.preferences};
 if(Object.keys(preferences).some(k=>!Object.hasOwn(defaultPreferences,k))||!['light','dark','system'].includes(preferences.theme)||![14,16,18,20,22].includes(preferences.fontSize)||!['sans','system','serif'].includes(preferences.fontFamily)||!['comfortable','compact'].includes(preferences.density)||['showChart','showCategories','showRecent','showBalances','showLabelSource','expandNarration','showInsights','showNetWorth','showUpcoming','showCategoryTrend','showSavingsTrend','showTax','showTaxEstimate'].some(k=>typeof preferences[k]!=='boolean'))fail('Invalid display preferences.');
 // Card order and hidden Reports cards: known card ids, each once.
 const cardIds=(v:unknown,cards:{id:string}[])=>Array.isArray(v)&&v.length<=cards.length&&new Set(v).size===v.length&&v.every(id=>cards.some(c=>c.id===id));
 if(!cardIds(preferences.dashboardOrder,dashboardCards)||!cardIds(preferences.reportsOrder,reportCards)||!cardIds(preferences.reportsHidden,reportCards))fail('Invalid dashboard or report layout.');
 if(input.titleRules!==undefined&&!Array.isArray(input.titleRules))fail('Invalid title rules.');
 if(input.titleRules?.length>500)fail('Up to 500 title rules are supported.');
 const ruleIds=new Set(),matches=new Set();
 const titleRules=(input.titleRules||[]).map((r:any)=>{
  if(!r||!id(r.id)||ruleIds.has(r.id)||!['contains','exact','title'].includes(r.mode)||!string(r.keyword,200)||!r.keyword.trim()||!string(r.title,160)||!r.title.trim())fail('Invalid title rule. Use a match and a title up to 160 characters.');
  const keyword=r.keyword.trim().replace(/\s+/g,' '),key=r.mode+':'+keyword.toLowerCase();
  if(matches.has(key))fail('A title rule already uses that match. Edit the existing rule.');
  ruleIds.add(r.id);matches.add(key);return {id:r.id,mode:r.mode,keyword,title:r.title.trim()};
 });
 // Monthly budgets: one per spending category, and one for all spending (category '').
 if(input.budgets!==undefined&&(!Array.isArray(input.budgets)||input.budgets.length>100))fail('Up to 100 budgets are supported.');
 const budgetCategories=new Set<string>();
 const budgets=(input.budgets||[]).map((b:any)=>{if(!b||typeof b.category!=='string'||(b.category&&!allowed.has(b.category))||budgetCategories.has(b.category)||!Number.isSafeInteger(b.amount)||b.amount<=0||b.amount>1e14)fail('Invalid budget. Use one amount per category, above zero.');budgetCategories.add(b.category);return {category:b.category,amount:b.amount};});
 // Tag rules: a match (narration contains or is exactly, or title is) adds one tag.
 if(input.tagRules!==undefined&&(!Array.isArray(input.tagRules)||input.tagRules.length>200))fail('Up to 200 tag rules are supported.');
 const tagRuleIds=new Set(),tagRuleKeys=new Set();
 const tagRules=(input.tagRules||[]).map((r:any)=>{
  if(!r||!id(r.id)||tagRuleIds.has(r.id)||!['contains','exact','title'].includes(r.mode)||!string(r.keyword,200)||!r.keyword.trim()||!validTags([r.tag]))fail('Invalid tag rule. Use a match and one tag of up to 40 characters, without commas.');
  const keyword=r.keyword.trim().replace(/\s+/g,' '),key=[r.mode,keyword.toLowerCase(),r.tag.toLowerCase()].join(':');
  if(tagRuleKeys.has(key))fail('That tag rule already exists.');
  tagRuleIds.add(r.id);tagRuleKeys.add(key);return {id:r.id,mode:r.mode,keyword,tag:r.tag};
 });
 // Bill photos kept for later, until a transaction for them turns up.
 if(input.receipts!==undefined&&(!Array.isArray(input.receipts)||input.receipts.length>200))fail('Up to 200 receipts can wait to be matched.');
 const receipts=(input.receipts||[]).map((r:any)=>{if(!r||!id(r.id)||!id(r.fileId)||!string(r.name,255)||!string(r.addedAt,40)||(r.merchant!==undefined&&!string(r.merchant,120))||(r.total!==undefined&&!(Number.isSafeInteger(r.total)&&r.total>0&&r.total<=1e14))||!day(r.date))fail('Invalid receipt.');return {id:r.id,fileId:r.fileId,name:r.name,addedAt:r.addedAt,...(r.merchant?{merchant:r.merchant}:{}),...(r.total?{total:r.total}:{}),...(r.date?{date:r.date}:{})};});
 // The AMFI scheme you chose for a fund scheme in your reports (code null: do not match it). One choice per scheme name.
 if(input.fundMatches!==undefined&&!Array.isArray(input.fundMatches))fail('Invalid fund matches.');
 if(input.fundMatches?.length>500)fail('Up to 500 fund matches are supported.');
 const schemes=new Set<string>();
 const fundMatches=(input.fundMatches||[]).map((m:any)=>{
  if(!m||!string(m.scheme,300)||!m.scheme.trim()||(m.code!==null&&!(Number.isSafeInteger(m.code)&&m.code>0&&m.code<1e8)))fail('Invalid fund match. Choose a scheme from the list.');
  const scheme=m.scheme.trim().replace(/\s+/g,' ');if(schemes.has(scheme.toLowerCase()))fail('A fund is matched twice. Refresh and retry.');
  schemes.add(scheme.toLowerCase());return {scheme,code:m.code};
 });
 // Tax page assumptions (one optional object). Amounts are integer paise or cents, hours are × 100, rateE4 is rupees per
 // dollar × 10,000; months and the raise date stay inside the tax year. Unknown fields are dropped.
 const taxProfile=cleanTaxProfile(input.taxProfile);
 // Income tax you paid (advance or self-assessment), optionally linked to the bank debit it came from. A challan
 // reference is letters, digits and dashes, and never a PAN.
 if(input.taxPayments!==undefined&&(!Array.isArray(input.taxPayments)||input.taxPayments.length>200))fail('Up to 200 tax payments are supported.');
 const paymentIds=new Set<string>(),linked=new Set<string>(),txnById=new Map<string,any>(transactions.map((t:any)=>[t.id,t]));
 const taxPayments=(input.taxPayments||[]).map((p:any)=>{
  if(!p||!id(p.id)||paymentIds.has(p.id)||!string(p.paidOn,10)||!p.paidOn||!day(p.paidOn)||!Number.isSafeInteger(p.amountPaise)||p.amountPaise<=0||p.amountPaise>1e14||!['advance','self-assessment'].includes(p.kind))fail('Invalid tax payment. Enter the date, an amount above zero and whether it was advance or self-assessment tax.');
  if(p.challanRef!==undefined&&(typeof p.challanRef!=='string'||!/^[A-Za-z0-9-]{1,40}$/.test(p.challanRef)||/[A-Z]{5}[0-9]{4}[A-Z]/i.test(p.challanRef)))fail('Invalid challan reference. Use up to 40 letters, digits or dashes, and never a PAN.');
  if(p.transactionId!==undefined&&!id(p.transactionId))fail('Invalid tax payment link.');
  // Self-assessment tax names the tax year it is for: the year it was paid in, or the one before.
  const paidYear=Number(p.paidOn.slice(0,4))-(p.paidOn.slice(5,7)<'04'?1:0);
  if(p.forYear!==undefined&&(p.kind!=='self-assessment'||!Number.isSafeInteger(p.forYear)||(paidYear!==p.forYear&&paidYear!==p.forYear+1)))fail('Invalid tax payment year. Self-assessment tax is for the tax year it was paid in or the one before.');
  // Like transfer links: a link to a deleted or incoming transaction, or a second link to the same debit, is dropped.
  const link=p.transactionId&&txnById.get(p.transactionId)?.amount<0&&!linked.has(p.transactionId)?p.transactionId:undefined;
  paymentIds.add(p.id);if(link)linked.add(link);
  return {id:p.id,paidOn:p.paidOn,amountPaise:p.amountPaise,kind:p.kind,...(p.forYear!==undefined?{forYear:p.forYear}:{}),...(p.challanRef?{challanRef:p.challanRef}:{}),...(link?{transactionId:link}:{})};
 });
 // Your hourly rate over time (USD cents an hour), one per effective date, and the invoices you send. An invoice's
 // amount is always hours × rate, worked out here so it cannot drift from what the browser showed. Free text never
 // holds a PAN; a draft or sent invoice carries no payment.
 const noPan=(v:unknown)=>!/[A-Z]{5}[0-9]{4}[A-Z]/i.test(String(v));
 if(input.rates!==undefined&&(!Array.isArray(input.rates)||input.rates.length>100))fail('Up to 100 rates are supported.');
 const rateIds=new Set<string>(),rateDates=new Set<string>();
 const rates=(input.rates||[]).map((r:any)=>{
  if(!r||!id(r.id)||rateIds.has(r.id)||!r.effectiveFrom||!day(r.effectiveFrom)||!Number.isSafeInteger(r.centsPerHour)||r.centsPerHour<=0||r.centsPerHour>1e7||(r.note!==undefined&&(!string(r.note,120)||!noPan(r.note))))fail('Invalid rate. Enter the date it starts and an hourly rate above zero.');
  if(rateDates.has(r.effectiveFrom))fail('Two rates start on the same date. Keep one.');
  rateIds.add(r.id);rateDates.add(r.effectiveFrom);return {id:r.id,effectiveFrom:r.effectiveFrom,centsPerHour:r.centsPerHour,...(r.note?.trim()?{note:r.note.trim()}:{})};
 }).sort((a:any,b:any)=>a.effectiveFrom<b.effectiveFrom?-1:1);
 if(input.invoices!==undefined&&(!Array.isArray(input.invoices)||input.invoices.length>600))fail('Up to 600 invoices are supported.');
 const invoiceIds=new Set<string>(),numbers=new Set<string>();
 const invoices=(input.invoices||[]).map((v:any)=>{
  const bad='Invalid invoice. Check the number, month, hours, rate and dates.';
  if(!v||!id(v.id)||invoiceIds.has(v.id)||typeof v.number!=='string'||!/^[A-Za-z0-9/-]{1,30}$/.test(v.number)||typeof v.period!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v.period)||!v.issuedOn||!day(v.issuedOn)||!v.dueOn||!day(v.dueOn)||v.dueOn<v.issuedOn
   ||(v.pdfFileId!==undefined&&!id(v.pdfFileId))||!Number.isSafeInteger(v.hours)||v.hours<=0||v.hours>74400||!Number.isSafeInteger(v.centsPerHour)||v.centsPerHour<=0||v.centsPerHour>1e7||!['draft','sent','paid'].includes(v.status)||(v.services!==undefined&&(!string(v.services,2000)||!noPan(v.services))))fail(bad);
  if(numbers.has(v.number.toLowerCase()))fail(`Invoice number ${v.number} is used twice.`);
  if(v.status==='paid'&&(!v.paidOn||!day(v.paidOn)||v.paidOn<v.issuedOn||(v.paidCents!==undefined&&(!Number.isSafeInteger(v.paidCents)||v.paidCents<=0||v.paidCents>1e14))))fail('A paid invoice needs the date it was paid, on or after its issue date, and an amount above zero.');
  invoiceIds.add(v.id);numbers.add(v.number.toLowerCase());
  return {id:v.id,number:v.number,period:v.period,issuedOn:v.issuedOn,dueOn:v.dueOn,hours:v.hours,centsPerHour:v.centsPerHour,amountCents:Math.round(v.hours*v.centsPerHour/100),status:v.status,
   ...(v.status==='paid'?{paidOn:v.paidOn,...(v.paidCents!==undefined?{paidCents:v.paidCents}:{})}:{}),...(v.services?.trim()?{services:v.services.trim()}:{}),...(v.pdfFileId?{pdfFileId:v.pdfFileId}:{})};
 }).sort((a:any,b:any)=>a.period<b.period?-1:a.period>b.period?1:a.number<b.number?-1:1);
 // Transfers from abroad (Wise, Remitly…): a client payment or your own savings. The FIRC reference is letters, digits,
 // dashes and slashes, never a PAN; a FIRC copy is a stored file (ledger.ts checks it is yours). Links to invoices that
 // no longer exist, and a link to a bank credit that is gone, outgoing or already linked, are dropped like transfer links.
 if(input.remittances!==undefined&&(!Array.isArray(input.remittances)||input.remittances.length>1000))fail('Up to 1,000 transfers from abroad are supported.');
 const remitIds=new Set<string>(),credited=new Set<string>(),invoiceSet=new Set<string>(invoices.map((v:any)=>v.id));
 const remittances=(input.remittances||[]).map((r:any)=>{
  if(!r||!id(r.id)||remitIds.has(r.id)||!['client','own'].includes(r.kind)||!r.creditedOn||!day(r.creditedOn)||!day(r.sentOn)||(r.sentOn&&r.sentOn>r.creditedOn)
   ||!Number.isSafeInteger(r.usdCents)||r.usdCents<=0||r.usdCents>1e12||!Number.isSafeInteger(r.rateE4)||r.rateE4<=0||r.rateE4>1e7||!Number.isSafeInteger(r.inrPaise)||r.inrPaise<=0||r.inrPaise>1e14
   ||(r.feeAmount!==undefined&&(!Number.isSafeInteger(r.feeAmount)||r.feeAmount<0||r.feeAmount>1e12))||(r.feeCurrency!==undefined&&!['USD','INR'].includes(r.feeCurrency))||(r.feeCurrency==='USD'&&(r.feeAmount||0)>=r.usdCents))
   fail('Invalid transfer from abroad. Enter the dates, the dollars sent, the rate and the rupees credited.');
  if(r.fircRef!==undefined&&(typeof r.fircRef!=='string'||!/^[A-Za-z0-9/-]{1,60}$/.test(r.fircRef)||!noPan(r.fircRef)))fail('Invalid FIRC reference. Use up to 60 letters, digits, dashes or slashes, and never a PAN.');
  if((r.fircFileId!==undefined&&!id(r.fircFileId))||(r.transactionId!==undefined&&!id(r.transactionId))||(r.invoiceIds!==undefined&&(!Array.isArray(r.invoiceIds)||r.invoiceIds.length>24||!r.invoiceIds.every(id))))fail('Invalid transfer link.');
  const link=r.transactionId&&txnById.get(r.transactionId)?.amount>0&&!credited.has(r.transactionId)?r.transactionId:undefined,covers=r.kind==='client'?[...new Set<string>(r.invoiceIds||[])].filter(v=>invoiceSet.has(v)):[];
  remitIds.add(r.id);if(link)credited.add(link);
  return {id:r.id,kind:r.kind,...(r.sentOn?{sentOn:r.sentOn}:{}),creditedOn:r.creditedOn,usdCents:r.usdCents,...(r.feeAmount?{feeAmount:r.feeAmount,feeCurrency:r.feeCurrency==='INR'?'INR':'USD'}:{}),rateE4:r.rateE4,inrPaise:r.inrPaise,
   ...(covers.length?{invoiceIds:covers}:{}),...(r.fircRef?{fircRef:r.fircRef}:{}),...(r.fircFileId?{fircFileId:r.fircFileId}:{}),...(link?{transactionId:link}:{})};
 }).sort((a:any,b:any)=>a.creditedOn<b.creditedOn?-1:a.creditedOn>b.creditedOn?1:0);
 // What you bought for work, depreciated by block. Only its business share enters the block. A sale needs the date it
 // left your use, on or after the day it was put to use. A link to a missing or incoming transaction, or a second link
 // to the same payment, is dropped.
 if(input.assets!==undefined&&(!Array.isArray(input.assets)||input.assets.length>200))fail('Up to 200 assets are supported.');
 const assetIds=new Set<string>(),bought=new Set<string>();
 const assets=(input.assets||[]).map((a:any)=>{
  if(!a||!id(a.id)||assetIds.has(a.id)||!string(a.name,120)||!a.name.trim()||!noPan(a.name)||!assetBlockIds.includes(a.block)||!Number.isSafeInteger(a.costPaise)||a.costPaise<=0||a.costPaise>1e14||!a.putToUseOn||!day(a.putToUseOn)
   ||!Number.isInteger(a.businessPct)||a.businessPct<1||a.businessPct>100||!day(a.disposedOn)||(a.disposedOn&&a.disposedOn<a.putToUseOn)||(a.salePaise!==undefined&&(!a.disposedOn||!Number.isSafeInteger(a.salePaise)||a.salePaise<0||a.salePaise>1e14))||(a.transactionId!==undefined&&!id(a.transactionId)))
   fail('Invalid asset. Enter a name, its block, the cost, the date it was put to use and its business share; a sale needs its date.');
  const link=a.transactionId&&txnById.get(a.transactionId)?.amount<0&&!bought.has(a.transactionId)?a.transactionId:undefined;
  assetIds.add(a.id);if(link)bought.add(link);
  return {id:a.id,name:a.name.trim(),block:a.block,costPaise:a.costPaise,putToUseOn:a.putToUseOn,businessPct:a.businessPct,...(link?{transactionId:link}:{}),...(a.disposedOn?{disposedOn:a.disposedOn,...(a.salePaise!==undefined?{salePaise:a.salePaise}:{})}:{})};
 }).sort((a:any,b:any)=>a.putToUseOn<b.putToUseOn?-1:a.putToUseOn>b.putToUseOn?1:0);
 // Recurring payments you marked as not recurring, by their series key.
 if(input.recurringDismissed!==undefined&&(!Array.isArray(input.recurringDismissed)||input.recurringDismissed.length>500))fail('Up to 500 payments can be marked as not recurring.');
 const keys=new Set<string>(),recurringDismissed=(input.recurringDismissed||[]).map((d:any)=>{if(!d||!string(d.key,400)||!d.key||keys.has(d.key)||!string(d.payee,160)||!string(d.at,40)||!Number.isFinite(Date.parse(d.at)))fail('Invalid recurring payment mark.');keys.add(d.key);return {key:d.key,payee:d.payee,at:d.at};});
 return {schemaVersion:2,accounts,transactions,statements,rules,initialized:!!input.initialized,preferences,titleRules,customCategories,categoryOverrides,fundMatches,receipts,recurringDismissed,tagRules,budgets,...(taxProfile?{taxProfile}:{}),...(taxPayments.length?{taxPayments}:{}),...(rates.length?{rates}:{}),...(invoices.length?{invoices}:{}),...(remittances.length?{remittances}:{}),...(assets.length?{assets}:{})};
}
