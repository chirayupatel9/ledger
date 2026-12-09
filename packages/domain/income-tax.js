// Income tax for an Indian resident individual with professional income, read from the rules in tax-rules.js.
// Pure: amounts in and out are integer paise, dates are YYYY-MM-DD, and "today" is always passed in. Everything here is
// an estimate for planning, not tax advice; a CA should confirm the rules before anyone relies on a figure.
import {rulesFor} from './tax-rules.js';
const P=100; // paise per rupee
const DAY=86400000,days=(a,b)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/DAY);
const pct=(amount,percent)=>Math.round(amount*percent/100);
// Taxable income and tax are rounded to the nearest ₹10 (₹5 rounds up).
const roundRupees=(paise,rupees)=>Math.round(paise/(rupees*P))*rupees*P;

// Tax on income by slab, with the tax in each band.
export function slabTax(income,slabs){
 let tax=0,from=0;const bands=[];
 for(const [limit,rate] of slabs){
  const to=limit===null?Infinity:limit*P;if(income<=from)break;
  const part=Math.min(income,to)-from,amount=pct(part,rate);bands.push({from,to:limit===null?null:to,rate,amount});tax+=amount;from=to;
 }
 return {tax,bands};
}
// Slab tax less the rebate. With marginal relief, income just over the rebate limit pays no more tax than the excess.
function afterRebate(income,regime){
 const slab=slabTax(income,regime.slabs),r=regime.rebate,limit=r.maxIncome*P;
 const rebate=income<=limit?Math.min(slab.tax,r.maxRebate*P):r.marginalRelief?Math.max(0,slab.tax-(income-limit)):0;
 return {...slab,rebate,tax:slab.tax-rebate};
}
const surchargeAt=(income,regime)=>{let rate=0,threshold=0;for(const [above,r] of regime.surcharge)if(income>above*P){rate=r;threshold=above*P;}return {rate,threshold};};

// Tax on taxable income (paise) under one regime. Surcharge has marginal relief: past each threshold, tax plus
// surcharge rises by no more than the income above the threshold. Cess is charged on tax plus surcharge.
export function computeTax({taxableIncome,regime='new',year=2026}){
 const rules=rulesFor(year),reg=rules.regimes[regime];if(!reg)throw Error(`Unknown regime “${regime}”.`);
 const income=Math.max(0,roundRupees(taxableIncome||0,rules.roundTo));
 const base=afterRebate(income,reg),{rate,threshold}=surchargeAt(income,reg),surcharge=pct(base.tax,rate);
 let relief=0;
 if(rate){const atThreshold=afterRebate(threshold,reg).tax,cap=atThreshold+pct(atThreshold,surchargeAt(threshold,reg).rate)+(income-threshold);relief=Math.min(surcharge,Math.max(0,base.tax+surcharge-cap));}
 const beforeCess=base.tax+surcharge-relief,cess=pct(beforeCess,rules.cessPercent),total=roundRupees(beforeCess+cess,rules.roundTo);
 return {year,regime,taxableIncome:income,bands:base.bands,slabTax:base.tax+base.rebate,rebate:base.rebate,surchargePercent:rate,surcharge,surchargeRelief:relief,cess,total,
  effectivePercent:income?Math.round(total/income*10000)/100:0};
}

// Profit from the profession. Actual method: receipts less allowable expenses and depreciation (a loss stays negative).
// Presumptive method: a share of receipts, only while receipts stay within the limit: the higher one when cash receipts
// are a small share of them, else the lower one.
export function businessProfit({receipts,expenses=0,depreciation=0,method='actual',cashReceipts=0,year=2026}){
 const rules=rulesFor(year),p=rules.presumptive;
 if(method==='actual')return {method,eligible:true,profit:receipts-expenses-depreciation};
 if(method!=='presumptive')throw Error(`Unknown method “${method}”.`);
 const cash=receipts>0&&cashReceipts*100>receipts*p.cashSharePercentMax,limit=cash?p.receiptsLimitWithCash:p.receiptsLimit;
 if(receipts>limit*P)return {method,eligible:false,profit:null,reason:`Receipts are above ₹${limit.toLocaleString('en-IN')}, the presumptive limit${cash?` when cash is over ${p.cashSharePercentMax}% of receipts`:''}. Use actual profit.`};
 return {method,eligible:true,profit:pct(receipts,p.sharePercent)};
}

// Receipts against the audit threshold and the presumptive limit. approaching: projected to cross, or 80% used.
export function thresholds({receiptsYtd,projectedReceipts=receiptsYtd,year=2026}){
 const rules=rulesFor(year);
 return [['audit','Tax audit',rules.auditReceipts,rules.sections.audit],['presumptive','Presumptive limit',rules.presumptive.receiptsLimit,rules.sections.presumptive]].map(([id,label,limit,section])=>{
  limit*=P;const level=receiptsYtd>limit?'crossed':projectedReceipts>limit||receiptsYtd*5>=limit*4?'approaching':'ok';
  return {id,label,section,limit,receiptsYtd,projectedReceipts,remaining:Math.max(0,limit-receiptsYtd),level};
 });
}

// Instalments of advance tax for the year: what is due by each date, what was paid by then, any shortfall, and an
// estimate of deferral interest on instalments already past. tax is the year's estimated tax; tds is tax deducted.
// payments are advance tax; selfAssessment is self-assessment tax for the year, which only reduces default interest.
export function advanceTaxSchedule({tax,tds=0,payments=[],selfAssessment=[],today,year=2026}){
 const rules=rulesFor(year),a=rules.advanceTax,net=Math.max(0,tax-tds),required=net>=a.minLiability*P;
 const start=`${year}-04-01`,end=`${year+1}-03-31`,inYear=payments.filter(p=>p.date>=start&&p.date<=end);
 const paidBy=date=>inYear.filter(p=>p.date<=date).reduce((v,p)=>v+p.amount,0);
 const instalments=a.schedule.map(([md,percent],i)=>{
  const date=`${md<'04'?year+1:year}-${md}`,due=required?pct(net,percent):0,paid=paidBy(date),shortfall=Math.max(0,due-paid),past=today>date;
  const harbour=a.interest.safeHarbourPercent[i],safe=harbour!==null&&paid*100>=net*harbour;
  const interest=past&&shortfall&&!safe?pct(Math.floor(shortfall/(a.interest.roundDownTo*P))*a.interest.roundDownTo*P,a.interest.percentPerMonth*a.interest.months[i]):0;
  return {date,percent,due,paid,shortfall,status:past?(shortfall?'short':'paid'):'upcoming',interest};
 });
 const upcoming=instalments.find(i=>i.date>=today),paidSoFar=paidBy(today);
 return {year,required,tax:net,paid:paidSoFar,instalments,interest:instalments.reduce((v,i)=>v+i.interest,0),defaultInterest:defaultInterest({net,required,advance:paidBy(end),selfAssessment,today,year,rule:a.defaultInterest}),
  next:upcoming&&required?{date:upcoming.date,percent:upcoming.percent,due:upcoming.due,paid:paidSoFar,toPay:Math.max(0,upcoming.due-paidSoFar),daysLeft:days(today,upcoming.date)}:null};
}

// Default interest: whether it applies (advance tax by 31 March under 90% of the tax), the tax still unpaid, what a
// month adds now, and the months and amount from April to today. Self-assessment paid in a month counts from the next.
function defaultInterest({net,required,advance,selfAssessment,today,year,rule}){
 const applies=required&&advance*100<net*rule.paidUnderPercent,unpaid=Math.max(0,net-advance),round=v=>Math.floor(v/(rule.roundDownTo*P))*rule.roundDownTo*P;
 const paidBefore=date=>selfAssessment.filter(p=>p.date<date).reduce((v,p)=>v+p.amount,0),month=m=>pct(round(Math.max(0,unpaid-paidBefore(m+'-01'))),rule.percentPerMonth);
 let months=0,amount=0;
 if(applies)for(let m=`${year+1}-04`;m<=today.slice(0,7);m=nextMonthOf(m)){const v=month(m);if(!v)break;months++;amount+=v;}
 const now=applies?month(today.slice(0,7)>`${year+1}-03`?nextMonthOf(today.slice(0,7)):`${year+1}-04`):0;
 return {applies,unpaid:applies?Math.max(0,unpaid-paidBefore('9999-12-31')):0,perMonth:now,months,amount};
}
const nextMonthOf=m=>{const y=+m.slice(0,4),n=+m.slice(5,7);return n===12?`${y+1}-01`:`${y}-${String(n+1).padStart(2,'0')}`;};

// The hourly rate in force on a date: the latest rate whose effective date is on or before it. A raise never reaches back.
export function rateOn(rates,date){return [...(rates||[])].filter(r=>r.effectiveFrom<=date).sort((a,b)=>a.effectiveFrom<b.effectiveFrom?-1:1).at(-1)?.centsPerHour??null;}
const nextMonth=m=>{const y=+m.slice(0,4),n=+m.slice(5,7);return n===12?`${y+1}-01`:`${y}-${String(n+1).padStart(2,'0')}`;};

// The rest of the year from fromMonth to March: hours × the rate in force on the 1st of each month (from rates, else
// centsPerHour) × the exchange rate (rateE4 = rupees per dollar × 10,000), added to receipts so far, then taxed.
export function project({year=2026,fromMonth,hoursPerMonth,rates=[],centsPerHour=null,rateE4,receiptsYtd=0,expenses=0,depreciation=0,method='actual',regime='new'}){
 const months=[],last=`${year+1}-03`;
 if(typeof fromMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(fromMonth)||fromMonth<`${year}-04`||fromMonth>last)throw Error('Choose a month inside the tax year.');
 for(let m=fromMonth;m<=last;m=nextMonth(m)){
  const rate=rateOn(rates,m+'-01')??centsPerHour;if(rate===null)throw Error(`No hourly rate for ${m}.`);
  const usd=Math.round(hoursPerMonth*rate);months.push({month:m,centsPerHour:rate,usd,inr:Math.round(usd*rateE4/10000)});
 }
 const projectedReceipts=months.reduce((v,m)=>v+m.inr,0),receipts=receiptsYtd+projectedReceipts,profit=businessProfit({receipts,expenses,depreciation,method,year});
 return {year,months,receiptsYtd,projectedReceipts,receipts,expenses,depreciation,profit,tax:profit.eligible?computeTax({taxableIncome:profit.profit,regime,year}):null,thresholds:thresholds({receiptsYtd,projectedReceipts:receipts,year})};
}

// The same income under both regimes. Old-regime deductions are capped by the table; the new regime allows none here.
export function compareRegimes({income,deductions={},year=2026}){
 const caps=rulesFor(year).regimes.old.deductions;
 const lines=Object.entries(caps).map(([key,c])=>{const claimed=Math.max(0,deductions[key]||0),allowed=c.limit===null?claimed:Math.min(claimed,c.limit*P);return {key,label:c.label,claimed,allowed};}).filter(l=>l.claimed);
 const allowed=lines.reduce((v,l)=>v+l.allowed,0);
 const fresh=computeTax({taxableIncome:income,regime:'new',year}),old={...computeTax({taxableIncome:Math.max(0,income-allowed),regime:'old',year}),deductions:lines,allowed};
 return {new:fresh,old,better:old.total<fresh.total?'old':'new',saving:Math.abs(old.total-fresh.total)};
}
