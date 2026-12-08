// Business expenses: the share of a payment that is a cost of your profession (t.business = {head, pct, method, gst}).
// Amounts are integer paise. The allowable amount is the payment × its business share, to the nearest paisa.
// Equipment and furniture are assets, depreciated over years (the Assets tab), so they are not expense heads here.
import {payeeKey} from './learn.js';
import {paymentMethod} from './insights.js';
import {taxTagFor} from './tax.js';
import {rulesFor} from './tax-rules.js';
import {assetPayments} from './depreciation.js';
export const businessHeads=[
 {id:'software',label:'Software and cloud services'},{id:'internet',label:'Internet'},{id:'phone',label:'Phone'},
 {id:'home-office',label:'Home office (rent, electricity share)'},{id:'coworking',label:'Co-working'},{id:'professional',label:'Professional fees (CA, legal)'},
 {id:'bank-fx',label:'Bank and transfer fees'},{id:'learning',label:'Courses, books, conferences'},{id:'travel',label:'Business travel'},
 {id:'taxes-reg',label:'Registrations and licences'},{id:'other',label:'Other business costs'},
];
export const businessHeadIds=businessHeads.map(h=>h.id);
export const paymentMethods=[{id:'bank',label:'Bank transfer'},{id:'upi',label:'UPI'},{id:'card',label:'Card'},{id:'cash',label:'Cash'}];
const labelOf=Object.fromEntries(businessHeads.map(h=>[h.id,h.label]));
export const headLabel=id=>labelOf[id]||id;
// The way a payment was made, from the account and narration (a credit card, a UPI or NEFT reference, an ATM).
export function methodOf(t,accounts){return t.business?.method||({Card:'card',UPI:'upi','Bank transfer':'bank','Auto-debit':'bank',Cheque:'bank',Cash:'cash'}[paymentMethod(t,accounts)]||'bank');}
export const allowable=t=>t.business?Math.round(-t.amount*t.business.pct/100):0;
const inYear=(t,year)=>t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`;
// A first guess at the head and share for a payment: what you chose for the same payee before, else from its category
// and narration. Internet, phone and home office default to half, the rest to all of it; change them to your real use.
export function suggestBusiness(t,state){
 const key=payeeKey(t,state.titleRules||[]),prior=key&&(state.transactions||[]).filter(x=>x.business&&x.id!==t.id&&payeeKey(x,state.titleRules||[])===key).sort((a,b)=>a.date<b.date?1:-1)[0];
 if(prior)return {head:prior.business.head,pct:prior.business.pct,method:methodOf(t,state.accounts),...(prior.business.gst?{gst:true}:{}),from:'payee'};
 const d=t.description||'',c=t.category;
 const head=/broadband|fiber|fibre|act ?fibernet|airtel xstream|jiofiber|internet/i.test(d)?'internet':/postpaid|prepaid|mobile|recharge|vodafone|\bvi\b|airtel|jio/i.test(d)?'phone'
  :/aws|amazon web|google ?(cloud|workspace)|github|gitlab|adobe|figma|notion|jetbrains|openai|anthropic|microsoft|slack|zoom|digitalocean|vercel|heroku|dropbox/i.test(d)?'software'
  :/cowork|wework|91springboard|awfis/i.test(d)?'coworking':/\bca\b|chartered|audit|legal|advocate/i.test(d)?'professional'
  :c==='Fees & charges'?'bank-fx':c==='Education'?'learning':c==='Travel & transport'?'travel':c==='Rent'||c==='Bills & utilities'?'home-office':'other';
 return {head,pct:['internet','phone','home-office'].includes(head)?50:100,method:methodOf(t,state.accounts),from:'category'};
}
// Payments in the year you tagged as a business expense (Transactions → tax tag) that have no head and share yet.
export function businessSuggestions(state,{year}){
 const skip=new Set([...(state.taxProfile?.notBusiness||[]),...assetPayments(state)]);
 return (state.transactions||[]).filter(t=>t.amount<0&&inYear(t,year)&&!t.business&&!skip.has(t.id)&&taxTagFor(t)?.id==='business-expense')
  .sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0).map(t=>({transaction:t,...suggestBusiness(t,state)}));
}
// Cash paid to one payee on one day above the limit (₹10,000) is not allowed as an expense under section 40A(3) of the
// 1961 Act (its 2025-Act number is not confirmed). Flags each such group; its payments count as nil.
export function cashFlags(rows,{year,titleRules=[],accounts=[]}){
 const limit=rulesFor(year).cashLimitPerPayeePerDay*100,groups=new Map();
 for(const t of rows)if(t.business&&methodOf(t,accounts)==='cash'){const k=`${t.date}|${payeeKey(t,titleRules)||t.description}`;groups.set(k,[...(groups.get(k)||[]),t]);}
 return [...groups.values()].map(ts=>({date:ts[0].date,transactions:ts,amount:ts.reduce((v,t)=>v-t.amount,0)})).filter(g=>g.amount>limit).sort((a,b)=>a.date<b.date?-1:1);
}
// The year's business expenses: each payment's allowable share, by head, with cash over the limit left out. Transfer
// fees from your Receipts tab are added to bank and transfer fees (they are not in your bank as a payment). A payment
// that bought an asset is depreciated instead, so it is left out here.
export function businessExpenses(state,{year,fees=0}){
 const assets=assetPayments(state),rows=(state.transactions||[]).filter(t=>t.business&&t.amount<0&&inYear(t,year)&&!assets.has(t.id)).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
 const flags=cashFlags(rows,{year,titleRules:state.titleRules||[],accounts:state.accounts||[]}),blocked=new Set(flags.flatMap(g=>g.transactions.map(t=>t.id)));
 const heads=new Map();
 for(const t of rows){const h=heads.get(t.business.head)||{id:t.business.head,label:headLabel(t.business.head),paid:0,allowable:0,count:0,gst:0};
  h.paid-=t.amount;h.count++;if(!blocked.has(t.id))h.allowable+=allowable(t);if(t.business.gst)h.gst++;heads.set(h.id,h);}
 if(fees){const h=heads.get('bank-fx')||{id:'bank-fx',label:headLabel('bank-fx'),paid:0,allowable:0,count:0,gst:0};h.paid+=fees;h.allowable+=fees;h.transferFees=fees;heads.set('bank-fx',h);}
 const list=businessHeadIds.map(id=>heads.get(id)).filter(Boolean);
 return {rows,heads:list,total:list.reduce((v,h)=>v+h.allowable,0),paid:list.reduce((v,h)=>v+h.paid,0),flags,blocked:flags.reduce((v,g)=>v+g.transactions.reduce((w,t)=>w+allowable(t),0),0)};
}
