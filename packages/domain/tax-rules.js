// Indian income-tax rules for an individual, by tax year (the key is the year it starts: 2026 = 1 April 2026 to
// 31 March 2027). This is the one place to correct a rate, limit, date or label; income-tax.js only reads it.
// Amounts are whole rupees and rates are whole percentages, so the table reads like the Act. The engine converts them.
// verified:false until a CA confirms the year: the app shows these figures as unverified estimates.
const L=100000; // one lakh
const deepFreeze=o=>{for(const v of Object.values(o))if(v&&typeof v==='object')deepFreeze(v);return Object.freeze(o);};
export const taxRules=deepFreeze({
 2026:{
  act:'Income-tax Act, 2025',yearLabel:'Tax year 2026-27',verified:false,
  // Section numbers in the 1961 Act and the 2025 Act. The 2025 numbers are unconfirmed.
  sections:{
   newRegime:{label:'New tax regime',old:'115BAC',new:'202',verified:false},
   rebate:{label:'Rebate',old:'87A',new:'156',verified:false},
   presumptive:{label:'Presumptive taxation for professionals',old:'44ADA',new:'58',verified:false},
   audit:{label:'Tax audit',old:'44AB',new:'63',verified:false},
   depreciation:{label:'Depreciation',old:'32',new:'33',verified:false},
   advanceTaxInterest:{label:'Interest for deferred advance tax',old:'234C',new:'425',verified:false},
   advanceTaxDefault:{label:'Interest for default in advance tax',old:'234B',new:'424',verified:false},
  },
  regimes:{
   // Slabs: [upper limit, rate %]; the last limit is open. Surcharge: [income above, rate %].
   new:{label:'New regime',
    slabs:[[4*L,0],[8*L,5],[12*L,10],[16*L,15],[20*L,20],[24*L,25],[null,30]],
    rebate:{maxIncome:12*L,maxRebate:60000,marginalRelief:true},
    surcharge:[[50*L,10],[100*L,15],[200*L,25]],
    deductions:{}},
   old:{label:'Old regime',
    slabs:[[2.5*L,0],[5*L,5],[10*L,20],[null,30]],
    rebate:{maxIncome:5*L,maxRebate:12500,marginalRelief:false},
    surcharge:[[50*L,10],[100*L,15],[200*L,25],[500*L,37]],
    // Caps on the old-regime deductions the comparison accepts (self, under 60). Anything else is taken as entered.
    deductions:{c80:{label:'80C',limit:1.5*L},ccd1b80:{label:'80CCD(1B)',limit:50000},d80:{label:'80D',limit:25000},other:{label:'Other deductions',limit:null}}},
  },
  cessPercent:4,
  roundTo:10, // taxable income and tax are rounded to the nearest ₹10
  // Receipts up to ₹75L when cash receipts are at most 5% of them; otherwise up to ₹50L.
  presumptive:{sharePercent:50,receiptsLimit:75*L,cashSharePercentMax:5,receiptsLimitWithCash:50*L},
  auditReceipts:50*L,
  advanceTax:{
   minLiability:10000,
   // [month-day, cumulative % of the year's tax]; March falls in the next calendar year.
   schedule:[['06-15',15],['09-15',45],['12-15',75],['03-15',100]],
   // Deferral interest (1961 Act 234C): 1% a month, 3 months per instalment and 1 for the last, on the shortfall rounded
   // down to ₹100. No interest on the first two when at least 12% and 36% were paid. An estimate only.
   interest:{percentPerMonth:1,months:[3,3,3,1],safeHarbourPercent:[12,36,null,null],roundDownTo:100},
   // Default interest (1961 Act 234B): when advance tax paid by 31 March is under 90% of the tax, 1% a month (a part
   // month counts as a month) from 1 April on the tax still unpaid, rounded down to ₹100. Self-assessment tax reduces
   // it from the month after it is paid. An estimate only.
   defaultInterest:{percentPerMonth:1,paidUnderPercent:90,roundDownTo:100},
  },
  depreciation:{computers:40,furniture:10,plant:15,halfRateUnderDays:180},
  cashLimitPerPayeePerDay:10000,
 },
});
export const taxYears=Object.keys(taxRules).map(Number);
export function rulesFor(year){const r=taxRules[year];if(!r)throw Error(`No tax rules for the year starting April ${year}.`);return r;}
