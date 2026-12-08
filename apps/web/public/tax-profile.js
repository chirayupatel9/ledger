// The Tax page's estimate: your assumptions (taxProfile in the ledger) run through the engine in income-tax.js.
// Pure: amounts are integer paise (INR) or cents (USD), hours are stored × 100, rateE4 is rupees per dollar × 10,000,
// and today is passed in. Every figure is an estimate, not tax advice.
import {project,compareRegimes,advanceTaxSchedule,rateOn} from './income-tax.js';
import {taxRules} from './tax-rules.js';
import {taxTagFor} from './tax.js';

// The tax year a date falls in, by the year it starts (1 April).
export const taxYearOf=date=>Number(date.slice(0,4))-(date.slice(5,7)<'04'?1:0);
// The year the page works on: the one saved, else the current one. Null when the rules table has no such year.
export function profileYear(profile,today){const y=profile?.year??taxYearOf(today);return taxRules[y]?y:null;}
// Rates for project(): the base rate from the start of time, and a raise only from its effective date.
export function scenarioRates(scenario){
 const s=scenario||{};if(!s.centsPerHour)return [];
 return [{effectiveFrom:'0000-01-01',centsPerHour:s.centsPerHour},...(s.raise?.centsPerHour&&s.raise.from?[{effectiveFrom:s.raise.from,centsPerHour:s.raise.centsPerHour}]:[])];
}
// The first month to project: the one chosen, else this month (inside the year), else April.
export function startMonth(scenario,year,today){
 const first=`${year}-04`,last=`${year+1}-03`,now=today.slice(0,7);
 return scenario?.fromMonth||(now>=first&&now<=last?now:first);
}

// Recorded payments in the tax year, oldest first. Only advance tax counts towards the instalments.
export const yearPayments=(payments,year)=>(payments||[]).filter(p=>p.paidOn>=`${year}-04-01`&&p.paidOn<=`${year+1}-03-31`).sort((a,b)=>a.paidOn<b.paidOn?-1:a.paidOn>b.paidOn?1:0);

// rates: your rate history (state.rates). Without one, the rate and raise in the assumptions are used.
export function taxEstimate(profile,{today,payments=[],rates=[]}){
 const p=profile||{},year=profileYear(p,today);if(year===null)return {ready:false,year:null,missing:[]};
 const s=p.scenario||{},history=rates?.length?rates:scenarioRates(s),fromMonth=startMonth(s,year,today);
 // Every projected month needs a rate: a history that starts later than the first one is asked to start earlier.
 const noRate=!history.length?'hourly rate':rateOn(history,fromMonth+'-01')===null?`hourly rate for ${new Date(fromMonth+'-15T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',month:'long',year:'numeric'})}`:null;
 const missing=[['hoursPerMonth','hours a month',!s.hoursPerMonth],['centsPerHour',noRate,!!noRate],['rateE4','exchange rate',!s.rateE4]].filter(([,,gone])=>gone).map(([,label])=>label);
 if(missing.length)return {ready:false,year,missing};
 const method=p.method||'actual',regime=p.regime||'new';
 const base={year,fromMonth,hoursPerMonth:s.hoursPerMonth/100,rates:history,rateE4:s.rateE4,receiptsYtd:s.receiptsYtdPaise||0,expenses:s.expensesPaise||0,depreciation:s.depreciationPaise||0};
 let projection=project({...base,method}),fallback=null;
 // Presumptive taxation is not available above its limits: say why and use actual profit instead.
 if(!projection.profit.eligible){fallback=projection.profit.reason;projection=project({...base,method:'actual'});}
 const regimes=compareRegimes({income:projection.profit.profit,deductions:p.oldRegime||{},year}),tax=regimes[regime].total;
 return {ready:true,year,method:fallback?'actual':method,fallback,regime,projection,regimes,tax,schedule:advanceTaxSchedule({tax,today,year,payments:yearPayments(payments,year).filter(x=>x.kind==='advance').map(x=>({date:x.paidOn,amount:x.amountPaise}))}),thresholds:projection.thresholds};
}

// Income tax paid from your bank this year that is not recorded yet: debits tagged (or suggested as) tax paid, not
// linked to a payment and not marked "Not this". Self-assessment when the narration says so, else advance tax.
export function paymentSuggestions(state,{year}){
 const linked=new Set((state.taxPayments||[]).map(p=>p.transactionId).filter(Boolean)),skip=new Set(state.taxProfile?.notPayments||[]);
 return (state.transactions||[]).filter(t=>t.amount<0&&t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`&&!linked.has(t.id)&&!skip.has(t.id)&&taxTagFor(t)?.id==='tax-paid')
  .sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0)
  .map(t=>({transaction:t,paidOn:t.date,amountPaise:-t.amount,kind:/self[- ]?assess/i.test(t.description)?'self-assessment':'advance'}));
}
