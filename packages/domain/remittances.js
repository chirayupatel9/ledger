// Money from abroad: each Wise or Remitly transfer that reached your Indian bank (state.remittances). A transfer is
// either a client payment (business receipts) or your own savings moved home (not income). Amounts are integers: USD
// in cents, INR in paise, the fee in the minor unit of its currency, and rateE4 is rupees per dollar × 10,000.
// Receipts are counted gross, at the transfer's rate; the fee is a cost on its own (confirm both with your CA).
import {taxTagFor} from './tax.js';
// Dollars at a rate, in paise: $9,000.00 at ₹95.1234 is ₹8,56,110.60.
export const toInr=(usdCents,rateE4)=>Math.round(usdCents*rateE4/10000);
// The fee in rupees: a dollar fee at the transfer's rate, a rupee fee as it is.
export const feeInr=r=>r.feeCurrency==='USD'?toInr(r.feeAmount||0,r.rateE4):(r.feeAmount||0);
// What should have reached your bank, and how far the credit is from it. A gap above ₹50 or 0.1% (whichever is larger)
// usually means a wrong rate, fee or amount; a rate quoted to fewer decimals stays well inside it.
export function fxCheck(r){
 const expected=r.feeCurrency==='USD'?toInr(r.usdCents-(r.feeAmount||0),r.rateE4):toInr(r.usdCents,r.rateE4)-(r.feeAmount||0);
 const diff=r.inrPaise-expected;return {expected,diff,ok:Math.abs(diff)<=Math.max(5000,Math.round(expected*0.001))};
}
const inYear=(date,year)=>!!date&&date>=`${year}-04-01`&&date<=`${year+1}-03-31`;
export const yearRemittances=(list,year)=>(list||[]).filter(r=>inYear(r.creditedOn,year)).sort((a,b)=>a.creditedOn<b.creditedOn?-1:a.creditedOn>b.creditedOn?1:0);
// What linking a bank credit to a transfer does to it: a client payment becomes business income; your own money becomes
// a transfer, so it no longer counts as income anywhere in Ledger.
export function linkedCredit(t,kind){
 const {taxTag,...rest}=t;
 return kind==='client'?{...rest,type:'Income',category:'Freelance & business',taxTag:'business',review:false}:{...rest,type:'Transfer',category:'Transfers',review:false};
}
// Narrations of the usual remittance services and inward-remittance credits.
const fromAbroad=/\bwise\b|transferwise|remitly|inward remit|\bfirc\b|\bira\b|foreign (?:inward|remit)|\bswift\b/i;
// Credits in the year that look like money from abroad (or that you tagged as business receipts) with no transfer
// recorded for them yet, unless you said "Not this".
export function unmatchedCredits(state,{year}){
 const linked=new Set((state.remittances||[]).map(r=>r.transactionId).filter(Boolean)),skip=new Set(state.taxProfile?.notRemittances||[]);
 return (state.transactions||[]).filter(t=>t.amount>0&&t.type!=='Refund'&&inYear(t.date,year)&&!linked.has(t.id)&&!skip.has(t.id)&&(fromAbroad.test(t.description||'')||taxTagFor(t)?.id==='business'))
  .sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
}
// The year's totals. Held abroad: invoices marked paid that no client transfer covers yet, so the dollars are still in
// your US account (left out of receipts until your CA says how to treat them).
export function remittanceSummary(state,{year}){
 const list=yearRemittances(state.remittances,year),client=list.filter(r=>r.kind==='client'),own=list.filter(r=>r.kind==='own'),sum=(xs,f)=>xs.reduce((v,x)=>v+f(x),0);
 const covered=new Set((state.remittances||[]).filter(r=>r.kind==='client').flatMap(r=>r.invoiceIds||[]));
 const held=(state.invoices||[]).filter(v=>v.status==='paid'&&v.period>=`${year}-04`&&v.period<=`${year+1}-03`&&!covered.has(v.id));
 return {count:list.length,receipts:sum(client,r=>toInr(r.usdCents,r.rateE4)),usd:sum(client,r=>r.usdCents),fees:sum(client,feeInr),credited:sum(client,r=>r.inrPaise),
  own:sum(own,r=>r.inrPaise),ownCount:own.length,heldAbroad:sum(held,v=>v.paidCents??v.amountCents),heldInvoices:held,noFirc:client.filter(r=>!r.fircRef&&!r.fircFileId).length,mismatched:list.filter(r=>!fxCheck(r).ok)};
}
