// Contracting: your hourly rates over time and the invoices you send. USD amounts are integer cents, hours are stored
// × 100 (172.5 hours = 17250) and dates are YYYY-MM-DD. A rate applies from its effective date only, never before it.
import {rateOn} from './income-tax.js';
import {scenarioRates,taxYearOf} from './tax-profile.js';
const DAY=86400000;
export const paymentTermDays=30;
export const addDays=(date,days)=>new Date(Date.parse(date+'T00:00:00Z')+days*DAY).toISOString().slice(0,10);
const lastDay=month=>new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)).toISOString().slice(0,10);
// Hours × rate, to the nearest cent: 200 h at $45 is $9,000.00; 172.5 h at $55 is $9,487.50.
export const invoiceAmount=(hours,centsPerHour)=>Math.round(hours*centsPerHour/100);
// Your rate history, or until you keep one, the rate (and raise) in your tax assumptions.
export function effectiveRates(state){return state?.rates?.length?state.rates:scenarioRates(state?.taxProfile?.scenario);}
// One series per tax year, as Indian invoices usually are: 2026-001, 2026-002… The next number follows the highest.
export function nextInvoiceNumber(invoices,year){
 const re=new RegExp(`^${year}-(\\d+)$`),used=(invoices||[]).map(i=>i.number.match(re)?.[1]).filter(Boolean).map(Number);
 return `${year}-${String((used.length?Math.max(...used):0)+1).padStart(3,'0')}`;
}
// A new invoice for a month: your usual hours, the rate in force on the 1st, issued at the month's end (or today, when
// the month has started but not ended) and due 30 days later.
export function invoiceDraft(state,{period,today}){
 const end=lastDay(period),issuedOn=end>today&&today>=period+'-01'?today:end,centsPerHour=rateOn(effectiveRates(state),period+'-01')??0,hours=state?.taxProfile?.scenario?.hoursPerMonth??0;
 return {number:nextInvoiceNumber(state?.invoices,taxYearOf(period+'-01')),period,hours,centsPerHour,amountCents:invoiceAmount(hours,centsPerHour),issuedOn,dueOn:addDays(issuedOn,paymentTermDays),status:'draft'};
}
// The tax year's invoices: billed (sent or paid), received, still outstanding, overdue (sent and past due) and drafts.
// Received can be less than billed when the bank takes a fee on the way.
export function invoiceSummary(invoices,{year,today}){
 const list=(invoices||[]).filter(i=>i.period>=`${year}-04`&&i.period<=`${year+1}-03`),sum=(xs,f)=>xs.reduce((v,i)=>v+f(i),0);
 const sent=list.filter(i=>i.status==='sent'),paid=list.filter(i=>i.status==='paid');
 return {count:list.length,billed:sum([...sent,...paid],i=>i.amountCents),received:sum(paid,i=>i.paidCents??i.amountCents),outstanding:sum(sent,i=>i.amountCents),
  overdue:sent.filter(i=>i.dueOn<today).sort((a,b)=>a.dueOn<b.dueOn?-1:1),drafts:list.filter(i=>i.status==='draft').length,fees:sum(paid,i=>i.amountCents-(i.paidCents??i.amountCents))};
}
