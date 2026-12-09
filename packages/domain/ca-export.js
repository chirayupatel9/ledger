// Files for your CA: the year's receipts, business expenses, depreciation, advance tax, the estimate and a month-by-month
// summary, as CSV. Pure: each builder takes the ledger state and returns rows; csvText turns rows into a file. Amounts
// are written in rupees (or dollars) with two decimals; text that a spreadsheet would run as a formula is escaped as in
// core.js csvExport. Every figure is an estimate, not tax advice.
import {toInr,feeInr,yearRemittances} from './remittances.js';
import {businessExpenses,headLabel,methodOf,allowable,paymentMethods} from './business.js';
import {depreciationSchedule,assetBlocks,daysInUse,businessCost} from './depreciation.js';
import {taxEstimate,yearActuals,yearPayments} from './tax-profile.js';
import {rulesFor} from './tax-rules.js';
import {transactionLabel} from './transaction-labels.js';
// An amount cell: integer paise (or cents), written with two decimals and never escaped.
export const amount=minor=>({minor});
const cell=v=>{if(v&&typeof v==='object'&&'minor' in v)return Number.isSafeInteger(v.minor)?(v.minor/100).toFixed(2):'';let s=String(v??'');if(typeof v!=='number'&&/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
export const csvText=rows=>'﻿'+rows.map(r=>r.map(cell).join(',')).join('\r\n');
const yes=v=>v?'Yes':'No',inYear=(d,y)=>!!d&&d>=`${y}-04-01`&&d<=`${y+1}-03-31`;
const blockName=Object.fromEntries(assetBlocks.map(b=>[b.id,b.label])),methodName=Object.fromEntries(paymentMethods.map(m=>[m.id,m.label]));

export function receiptsRows(state,{year}){
 const invoices=new Map((state.invoices||[]).map(v=>[v.id,v.number])),txns=new Map((state.transactions||[]).map(t=>[t.id,t]));
 return [['Credited on','Sent on','What it is','USD','Rupees per USD','Gross INR','Fee','Fee currency','Fee INR','INR credited','FIRC reference','FIRC copy stored','Invoices covered','Bank credit'],
  ...yearRemittances(state.remittances,year).map(r=>{const t=txns.get(r.transactionId);return [r.creditedOn,r.sentOn||'',r.kind==='client'?'Client payment':'Own money (not income)',amount(r.usdCents),(r.rateE4/10000).toFixed(4),amount(toInr(r.usdCents,r.rateE4)),
   r.feeAmount?amount(r.feeAmount):'',r.feeAmount?r.feeCurrency:'',amount(feeInr(r)),amount(r.inrPaise),r.fircRef||'',yes(r.fircFileId),(r.invoiceIds||[]).map(id=>invoices.get(id)).filter(Boolean).join(' '),t?`${t.date} ${t.account}: ${t.description}`:''];})];
}
export function expenseRows(state,{year,fees=0}){
 const e=businessExpenses(state,{year,fees}),blocked=new Set(e.flags.flatMap(g=>g.transactions.map(t=>t.id)));
 return [['Date','Payee','Bank narration','Account','Head','Paid INR','Business %','Allowable INR','Paid by','GST invoice','Cash over the limit'],
  ...e.rows.map(t=>[t.date,transactionLabel(t,state.titleRules||[]).title,t.description,t.account,headLabel(t.business.head),amount(-t.amount),t.business.pct,amount(blocked.has(t.id)?0:allowable(t)),methodName[methodOf(t,state.accounts)],yes(t.business.gst),yes(blocked.has(t.id))]),
  ...(fees?[['','Transfer fees (Receipts)','','',headLabel('bank-fx'),amount(fees),100,amount(fees),'','No','No']]:[]),
  [],['Head','Payments','Paid INR','Allowable INR','With GST invoice'],...e.heads.map(h=>[h.label,h.count,amount(h.paid),amount(h.allowable),h.gst]),['Total','',amount(e.paid),amount(e.total),'']];
}
export function depreciationRows(state,{year}){
 const d=depreciationSchedule(state,{year}),r=rulesFor(year).depreciation;
 return [['Block','Rate %','Opening WDV','Added at full rate','Added at half rate','Sale proceeds','Depreciation','Closing WDV','Short-term gain','Short-term loss (block ceased)'],
  ...d.blocks.map(b=>[b.label,b.rate,amount(b.opening),amount(b.additions-b.halfAdditions),amount(b.halfAdditions),amount(b.sales),amount(b.depreciation),amount(b.closing),amount(b.gain),amount(b.loss)]),
  ['Total','','','','','',amount(d.total),amount(d.closing),amount(d.gain),amount(d.loss)],[],
  ['Asset','Block','Put to use on','Days in use this year','Cost INR','Business %','Business cost INR','Half rate','Sold on','Sale price INR'],
  ...[...(state.assets||[])].sort((a,b)=>a.putToUseOn<b.putToUseOn?-1:1).map(a=>{const now=inYear(a.putToUseOn,year);return [a.name,blockName[a.block],a.putToUseOn,now?daysInUse(a.putToUseOn,year):'',amount(a.costPaise),a.businessPct,amount(businessCost(a)),now?yes(daysInUse(a.putToUseOn,year)<r.halfRateUnderDays):a.putToUseOn<`${year}-04-01`?'In opening WDV':'Next year',a.disposedOn||'',a.salePaise!==undefined?amount(a.salePaise):''];})];
}
const estimateOf=(state,{year,today})=>taxEstimate({...(state.taxProfile||{}),year},{today,payments:state.taxPayments,rates:state.rates,actuals:yearActuals(state,{year})});
export function advanceTaxRows(state,{year,today}){
 const e=estimateOf(state,{year,today});if(!e.ready)return [['The estimate needs your hours, rate and exchange rate first.']];
 return [['Pay by','Share %','Due by then INR','Paid by then INR','Shortfall INR','Status','Interest estimate INR'],
  ...e.schedule.instalments.map(i=>[i.date,i.percent,amount(i.due),amount(i.paid),amount(i.shortfall),i.status,amount(i.interest)]),
  ...(e.schedule.defaultInterest?.applies?[[],['Default interest (234B) estimate','Months so far','Interest so far INR','Unpaid tax INR','Per further month INR'],['From 1 April after the year',e.schedule.defaultInterest.months,amount(e.schedule.defaultInterest.amount),amount(e.schedule.defaultInterest.unpaid),amount(e.schedule.defaultInterest.perMonth)]]:[]),[],
  ['Paid on','Kind','Amount INR','Challan reference'],...yearPayments(state.taxPayments,year).map(p=>[p.paidOn,p.kind==='advance'?'Advance tax':'Self-assessment tax',amount(p.amountPaise),p.challanRef||''])];
}
export function estimateRows(state,{year,today}){
 const e=estimateOf(state,{year,today}),rules=rulesFor(year);if(!e.ready)return [['The estimate needs your hours, rate and exchange rate first.']];
 const p=e.projection,t=e.regimes[e.regime],src=k=>e.sources[k]==='recorded'?'Recorded in Ledger':'Typed assumption';
 return [['Item','Amount INR','Note'],['Receipts so far',amount(p.receiptsYtd),src('receipts')],['Receipts projected',amount(p.projectedReceipts),`${e.sources.monthsLeft} months from ${p.months[0].month}`],['Receipts for the year',amount(p.receipts),''],
  ['Business expenses',amount(p.expenses),src('expenses')],['Depreciation',amount(p.depreciation),src('depreciation')],['Taxable profit',amount(t.taxableIncome),e.method==='presumptive'?'Presumptive, 50% of receipts':'Actual profit'],
  ['Tax on slabs',amount(t.slabTax),`${e.regime==='new'?'New':'Old'} regime`],['Rebate',amount(t.rebate),`Section ${rules.sections.rebate.old} / ${rules.sections.rebate.new}`],['Surcharge',amount(t.surcharge),t.surchargePercent?`${t.surchargePercent}%`:''],
  ['Marginal relief',amount(t.surchargeRelief),''],['Health and education cess',amount(t.cess),`${rules.cessPercent}%`],['Total tax',amount(t.total),'Rounded to ₹10'],
  ['Under the other regime',amount(e.regimes[e.regime==='new'?'old':'new'].total),''],[],[`Estimate made in Ledger on ${today}. Not tax advice: the rules are not yet confirmed by a CA (${rules.act}).`]];
}
// Month by month (April to March): client receipts by the month credited, own money, fees, allowable business
// expenses by the month paid, and advance tax paid.
export function monthlyRows(state,{year}){
 const months=Array.from({length:12},(_,i)=>{const d=new Date(Date.UTC(year,3+i,1));return d.toISOString().slice(0,7);}),sum=(xs,f)=>xs.reduce((v,x)=>v+f(x),0);
 const rem=yearRemittances(state.remittances,year),b=businessExpenses(state,{year}),exp=b.rows,blocked=new Set(b.flags.flatMap(g=>g.transactions.map(t=>t.id))),pay=yearPayments(state.taxPayments,year);
 const rows=months.map(m=>{const r=rem.filter(x=>x.creditedOn.startsWith(m)),c=r.filter(x=>x.kind==='client'),o=r.filter(x=>x.kind==='own');
  return [m,amount(sum(c,x=>x.usdCents)),amount(sum(c,x=>toInr(x.usdCents,x.rateE4))),amount(sum(c,feeInr)),amount(sum(o,x=>x.inrPaise)),amount(sum(exp.filter(t=>t.date.startsWith(m)&&!blocked.has(t.id)),allowable)),amount(sum(pay.filter(x=>x.paidOn.startsWith(m)&&x.kind==='advance'),x=>x.amountPaise))];});
 const total=i=>amount(rows.reduce((v,r)=>v+r[i].minor,0));
 return [['Month','Client USD','Client receipts INR (gross)','Transfer fees INR','Own money INR (not income)','Business expenses INR (allowable)','Advance tax paid INR'],...rows,['Total',total(1),total(2),total(3),total(4),total(5),total(6)]];
}
// The files, named for the tax year: ledger-ca-2026-27-receipts.csv and so on.
export function caFiles(state,{year,today}){
 const y=`${year}-${String(year+1).slice(-2)}`;
 const remFees=yearRemittances(state.remittances,year).filter(r=>r.kind==='client').reduce((v,r)=>v+feeInr(r),0);
 return [['monthly','Month by month',monthlyRows(state,{year})],['receipts','Transfers from abroad',receiptsRows(state,{year})],['expenses','Business expenses',expenseRows(state,{year,fees:remFees})],
  ['depreciation','Depreciation and assets',depreciationRows(state,{year})],['advance-tax','Advance tax',advanceTaxRows(state,{year,today})],['estimate','Tax estimate',estimateRows(state,{year,today})]]
  .map(([id,label,rows])=>({id,label,name:`ledger-ca-${y}-${id}.csv`,rows}));
}
