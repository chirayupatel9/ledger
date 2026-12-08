// The Tax page's estimate: your assumptions (taxProfile in the ledger) run through the engine in income-tax.js.
// Pure: amounts are integer paise (INR) or cents (USD), hours are stored × 100, rateE4 is rupees per dollar × 10,000,
// and today is passed in. Every figure is an estimate, not tax advice.
import {project,compareRegimes,advanceTaxSchedule} from './income-tax.js';
import {taxRules} from './tax-rules.js';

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

export function taxEstimate(profile,{today}){
 const p=profile||{},year=profileYear(p,today);if(year===null)return {ready:false,year:null,missing:[]};
 const s=p.scenario||{},missing=[['hoursPerMonth','hours a month'],['centsPerHour','hourly rate'],['rateE4','exchange rate']].filter(([k])=>!s[k]).map(([,label])=>label);
 if(missing.length)return {ready:false,year,missing};
 const method=p.method||'actual',regime=p.regime||'new',fromMonth=startMonth(s,year,today);
 const base={year,fromMonth,hoursPerMonth:s.hoursPerMonth/100,rates:scenarioRates(s),rateE4:s.rateE4,receiptsYtd:s.receiptsYtdPaise||0,expenses:s.expensesPaise||0,depreciation:s.depreciationPaise||0};
 let projection=project({...base,method}),fallback=null;
 // Presumptive taxation is not available above its limits: say why and use actual profit instead.
 if(!projection.profit.eligible){fallback=projection.profit.reason;projection=project({...base,method:'actual'});}
 const regimes=compareRegimes({income:projection.profit.profit,deductions:p.oldRegime||{},year}),tax=regimes[regime].total;
 return {ready:true,year,method:fallback?'actual':method,fallback,regime,projection,regimes,tax,schedule:advanceTaxSchedule({tax,today,year}),thresholds:projection.thresholds};
}
