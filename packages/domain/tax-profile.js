// The Tax page's estimate: your assumptions (taxProfile in the ledger) run through the engine in income-tax.js.
// Pure: amounts are integer paise (INR) or cents (USD), hours are stored × 100, rateE4 is rupees per dollar × 10,000,
// and today is passed in. Every figure is an estimate, not tax advice.
import {project,compareRegimes,advanceTaxSchedule,rateOn} from './income-tax.js';
import {taxYears} from './tax-rules.js';
import {taxTagFor,taxSummary} from './tax.js';
import {remittanceSummary,yearRemittances} from './remittances.js';
import {businessExpenses} from './business.js';
import {depreciationSchedule} from './depreciation.js';

// The tax year a date falls in, by the year it starts (1 April).
export const taxYearOf=date=>Number(date.slice(0,4))-(date.slice(5,7)<'04'?1:0);
// The year the page works on: the one saved, else the current one, else (after a year ends and before Ledger has the
// next year's rules) the latest year it has rules for. Null when a saved year has no rules.
export function profileYear(profile,today,years=taxYears){
 if(profile?.year!==undefined&&profile?.year!==null)return years.includes(profile.year)?profile.year:null;
 const now=taxYearOf(today);return years.includes(now)?now:years.filter(y=>y<now).at(-1)??null;
}
// When the year on the page has ended: the year it was, and the next year if Ledger has its rules (else null).
export function yearTurn(year,today,years=taxYears){
 if(year===null||today<=`${year+1}-03-31`)return null;
 const next=years.find(y=>y>year&&y<=taxYearOf(today))??null;return {ended:year,next};
}
// A profile moved on to the next year: hours, rate (the raised one, if there was a raise), exchange rate, method and
// regime carry over; what belongs to the old year (start month, receipts so far, old-regime deductions) does not.
// Opening WDV is the old year's closing.
export function nextYearProfile(profile,{year,closing}){
 const {fromMonth,receiptsYtdPaise,raise,...scenario}=profile?.scenario||{},{oldRegime,openingWdv,...rest}=profile||{};
 if(raise?.centsPerHour)scenario.centsPerHour=raise.centsPerHour;
 const wdv=Object.fromEntries(Object.entries(closing||{}).filter(([,v])=>v>0));
 return {...rest,year,...(Object.keys(scenario).length?{scenario}:{}),...(Object.keys(wdv).length?{openingWdv:wdv}:{})};
}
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

// The tax year a payment counts for. Advance tax: the year it was paid in. Self-assessment tax is usually paid after
// 31 March, so it carries the year it is for (forYear); one recorded without it counts for the year it was paid in.
export const paymentYear=p=>p.kind==='self-assessment'&&Number.isSafeInteger(p.forYear)?p.forYear:taxYearOf(p.paidOn);
// Recorded payments for the tax year, oldest first. Only advance tax counts towards the instalments.
export const yearPayments=(payments,year)=>(payments||[]).filter(p=>paymentYear(p)===year).sort((a,b)=>a.paidOn<b.paidOn?-1:a.paidOn>b.paidOn?1:0);

const shiftMonth=(m,by)=>{const d=new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7)-1+by,1));return d.toISOString().slice(0,7);};
const monthsFrom=(from,last)=>from>last?0:(+last.slice(0,4)-+from.slice(0,4))*12+(+last.slice(5,7))-(+from.slice(5,7))+1;
// What the rest of the page has recorded for the year, each null until there is something: client transfers from
// abroad (gross, and the last month of work they paid for: the invoices they cover, else the month before the credit),
// business expenses with transfer fees, and depreciation from the assets.
export function yearActuals(state,{year}){
 const s=state||{},rem=remittanceSummary(s,{year}),client=yearRemittances(s.remittances,year).filter(r=>r.kind==='client'),periods=new Map((s.invoices||[]).map(v=>[v.id,v.period]));
 const worked=client.flatMap(r=>r.invoiceIds?.length?r.invoiceIds.map(id=>periods.get(id)).filter(Boolean):[shiftMonth(r.creditedOn.slice(0,7),-1)]).sort();
 const exp=businessExpenses(s,{year,fees:rem.fees}),dep=depreciationSchedule(s,{year});
 return {receipts:client.length?{amount:rem.receipts,count:client.length,through:worked.at(-1)}:null,expenses:exp.heads.length?{amount:exp.total,count:exp.rows.length}:null,depreciation:dep.blocks.length?{amount:dep.total,count:(s.assets||[]).length}:null};
}

// Recorded payments for the engine: advance tax for the instalments, self-assessment tax against default interest.
const paid=list=>{const as=kind=>list.filter(x=>x.kind===kind).map(x=>({date:x.paidOn,amount:x.amountPaise}));return {payments:as('advance'),selfAssessment:as('self-assessment')};};
// rates: your rate history (state.rates). Without one, the rate and raise in the assumptions are used.
// actuals (yearActuals): when present, receipts recorded so far replace "received so far" and the projection starts
// right after the last month they paid for (the typed start month goes with the typed receipts); recorded expenses plus the typed yearly figure for the months still to come
// replace the typed figure; the assets' depreciation replaces the typed one.
export function taxEstimate(profile,{today,payments=[],rates=[],actuals=null}){
 const p=profile||{},year=profileYear(p,today);if(year===null)return {ready:false,year:null,missing:[]};
 const s=p.scenario||{},history=rates?.length?rates:scenarioRates(s),method=p.method||'actual',regime=p.regime||'new',last=`${year+1}-03`,a=actuals||{};
 // Recorded receipts replace the typed ones, and with them the month the typed figure ran to: the projection starts
 // right after the last month they paid for (April if that was last year's work).
 let fromMonth=a.receipts?.through?(shiftMonth(a.receipts.through,1)>`${year}-04`?shiftMonth(a.receipts.through,1):`${year}-04`):startMonth(s,year,today);
 // Every month already paid for: nothing left to project (March is projected at no hours).
 const done=fromMonth>last;if(done)fromMonth=last;
 // Every projected month needs a rate: a history that starts later than the first one is asked to start earlier.
 const noRate=!history.length?'hourly rate':!done&&rateOn(history,fromMonth+'-01')===null?`hourly rate for ${new Date(fromMonth+'-15T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',month:'long',year:'numeric'})}`:null;
 const missing=[['hoursPerMonth','hours a month',!s.hoursPerMonth],['centsPerHour',noRate,!!noRate],['rateE4','exchange rate',!s.rateE4]].filter(([,,gone])=>gone).map(([,label])=>label);
 if(missing.length)return {ready:false,year,missing};
 const left=done?0:monthsFrom(fromMonth,last),expenses=a.expenses?a.expenses.amount+Math.round((s.expensesPaise||0)*left/12):s.expensesPaise||0;
 const base={year,fromMonth,hoursPerMonth:done?0:s.hoursPerMonth/100,rates:history,rateE4:s.rateE4,receiptsYtd:a.receipts?a.receipts.amount:s.receiptsYtdPaise||0,expenses,depreciation:a.depreciation?a.depreciation.amount:s.depreciationPaise||0};
 const sources={receipts:a.receipts?'recorded':'typed',expenses:a.expenses?'recorded':'typed',depreciation:a.depreciation?'recorded':'typed',monthsLeft:left};
 let projection=project({...base,method}),fallback=null;
 // Presumptive taxation is not available above its limits: say why and use actual profit instead.
 if(!projection.profit.eligible){fallback=projection.profit.reason;projection=project({...base,method:'actual'});}
 const regimes=compareRegimes({income:projection.profit.profit,deductions:p.oldRegime||{},year}),tax=regimes[regime].total;
 return {ready:true,year,method:fallback?'actual':method,fallback,regime,projection,regimes,tax,sources,actuals:a,schedule:advanceTaxSchedule({tax,today,year,...paid(yearPayments(payments,year))}),thresholds:projection.thresholds};
}

// Income tax paid from your bank for the year that is not recorded yet: debits tagged (or suggested as) tax paid, not
// linked to a payment and not marked "Not this". Self-assessment when the narration says so, else advance tax.
// Debits inside the year are suggested for it. Self-assessment tax paid from April to December after the year is
// suggested for it too (it is usually paid then, before the return); recording it from this year's page ties it here.
export function paymentSuggestions(state,{year}){
 const linked=new Set((state.taxPayments||[]).map(p=>p.transactionId).filter(Boolean)),skip=new Set(state.taxProfile?.notPayments||[]);
 return (state.transactions||[]).filter(t=>t.amount<0&&t.date>=`${year}-04-01`&&t.date<=`${year+1}-12-31`&&!linked.has(t.id)&&!skip.has(t.id)&&taxTagFor(t)?.id==='tax-paid')
  .map(t=>({transaction:t,paidOn:t.date,amountPaise:-t.amount,kind:/self[- ]?assess/i.test(t.description)?'self-assessment':'advance'}))
  .filter(f=>f.paidOn<=`${year+1}-03-31`||f.kind==='self-assessment')
  .map(f=>f.kind==='self-assessment'?{...f,forYear:year}:f)
  .sort((a,b)=>a.paidOn<b.paidOn?-1:a.paidOn>b.paidOn?1:0);
}

// Old-regime deductions your tagged payments point to this year (80C, 80CCD(1B), 80D), uncapped: the comparison caps them.
const deductionKeys={'80c':'c80','80ccd1b':'ccd1b80','80d':'d80'};
export function deductionSuggestions(state,{year}){
 const rows=(state.transactions||[]).filter(t=>t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`),out={};
 for(const l of taxSummary(rows).deductions)if(deductionKeys[l.id])out[deductionKeys[l.id]]=(out[deductionKeys[l.id]]||0)+l.amount;
 return out;
}
// How much more the old regime would need in deductions (in paise, to the rupee) for its tax to be no more than the new
// regime's; 0 when it already is, null when no amount would do. Tax only falls as deductions grow, so halve the range.
export function breakEven({income,deductions={},year}){
 const at=extra=>compareRegimes({income,deductions:{...deductions,other:(deductions.other||0)+extra*100},year});
 if(at(0).old.total<=at(0).new.total)return 0;
 let lo=0,hi=Math.ceil(income/100);if(at(hi).old.total>at(hi).new.total)return null;
 while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(at(mid).old.total<=at(mid).new.total)hi=mid;else lo=mid;}
 return hi*100;
}
