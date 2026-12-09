import {taxEstimate,profileYear,startMonth,taxYearOf,yearPayments,paymentSuggestions,yearActuals,deductionSuggestions,breakEven,yearTurn,nextYearProfile} from './tax-profile.js';
import {transactionLabel} from './transaction-labels.js';
import {rulesFor,taxYears} from './tax-rules.js';
import {rateOn} from './income-tax.js';
import {effectiveRates,invoiceDraft,invoiceSummary,invoiceAmount,addDays,paymentTermDays} from './contracting.js';
import {toInr,feeInr,fxCheck,yearRemittances,linkedCredit,unmatchedCredits,remittanceSummary} from './remittances.js';
import {businessHeads,paymentMethods,headLabel,allowable,suggestBusiness,businessSuggestions,businessExpenses,methodOf} from './business.js';
import {assetBlocks,depreciationSchedule,daysInUse,businessCost,assetPayments} from './depreciation.js';
import {caFiles,csvText} from './ca-export.js';
import {invoicePdf,invoiceFileName,gstinPattern} from './invoice-document.js';
import {fmtDate,istDate} from './format.js';
import {newByHand} from './capture.js';
import {btn,field,input,select,options} from './ui.js';
// The Tax page: your assumptions for the year (hours, rate, a raise, the exchange rate, expenses and receipts so far),
// saved in the ledger as taxProfile, and the estimate tax-profile.js makes from them: tax under each regime in its own
// tab, the advance-tax dates and the audit and presumptive warnings. Results follow your typing; Save keeps them.
// The Income tab keeps your hourly rate over time and the invoices you send; the Receipts tab, the transfers that
// brought the money to India.
export function createTaxViews({getState,money,esc,icon,save=null,render=()=>{},toast=()=>{},api=null,download=null}){
 let draft=null,tab=null,busy=false,exportYear=null; // exportYear: an earlier year chosen for the CA files
 const saved=()=>getState().taxProfile||{};
 const profile=()=>draft||saved();
 // "Not this" on a suggested payment is saved at once, so it never makes the assumptions dirty.
 // Lists of suggestions you dismissed are saved at once, so they never make the assumptions dirty.
 const dismissed=['notPayments','notRemittances','notBusiness','openingWdv','invoicing']; // and the opening WDV, saved from the Assets tab
 const assumed=p=>JSON.stringify({...p,...Object.fromEntries(dismissed.map(k=>[k,undefined]))});
 const dirty=()=>!!draft&&assumed(draft)!==assumed(saved());
 let editing=null; // the id of the tax payment being edited
 let view='estimate',invoiceForm=null; // the page tab, and the invoice being added or edited ({id?, values})
 let expenseForm=null,expenseQuery=''; // the payment whose business share is being set ({id, values}), and the search for one to add
 let pdfForm=null; // the invoice whose PDF is being made ({id})
 let assetForm=null; // the asset being added or edited ({id?, values})
 let remitForm=null,fileStatus=null; // the transfer being added or edited ({id?, values}), and whether stored files are encrypted
 const today=()=>istDate();
 const $=s=>document.querySelector(s);
 const plain=v=>v===undefined||v===null?'':String(v);
 // Stored integers shown as typed numbers: paise and cents as rupees and dollars, hours × 100 as hours.
 const show=(v,scale,digits=2)=>v===undefined?'':(v/scale).toLocaleString('en-US',{useGrouping:false,maximumFractionDigits:digits});
 // Typed numbers back to integers; '' clears the field, anything else that is not a number is refused.
 const parse=(raw,scale)=>{const s=String(raw).trim().replace(/[,\s₹$]/g,'');if(!s)return undefined;if(!/^\d+(?:\.\d{0,4})?$/.test(s))return null;return Math.round(Number(s)*scale);};
 const lakh=r=>'₹'+(r>=1e7?(r/1e7).toLocaleString('en-IN',{maximumFractionDigits:2})+'Cr':r>=1e5?(r/1e5).toLocaleString('en-IN',{maximumFractionDigits:2})+'L':r.toLocaleString('en-IN'));
 const monthName=m=>new Date(m+'-15T00:00:00Z').toLocaleDateString('en-IN',{timeZone:'UTC',month:'short',year:'numeric'});
 const metric=(label,value,i,note,highlight=false)=>`<div class="metric ${highlight?'highlight':''}"><div class="metric-label">${label}<div class="metric-icon">${icon(i,15)}</div></div><div class="metric-value">${value}</div><div class="metric-foot">${note}</div></div>`;
 const usd=c=>'$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
 const rateLabel=c=>'$'+(c/100).toLocaleString('en-US',{maximumFractionDigits:2})+'/hr';
 const hoursLabel=h=>(h/100).toLocaleString('en-US',{maximumFractionDigits:2});
 const line=(label,value,cls='')=>`<div class="report-line ${cls}"><span>${label}</span><span>${value}</span></div>`;

 // Assumptions: data-tax names the field (scenario.hoursPerMonth…), data-scale converts the typed number.
 function assumptions(p,year){
  const s=p.scenario||{},r=s.raise||{},first=`${year}-04`,last=`${year+1}-03`;
  const num=(label,path,value,scale,hint,extra={})=>field(`<span>${label}${hint?` <small class="sub">${hint}</small>`:''}</span>`,input({type:'text',inputmode:'decimal',autocomplete:'off','data-tax':path,'data-scale':scale,value:show(value,scale,4),...extra}));
  const st=getState(),history=st.rates||[],now=rateOn(history,today()),a=yearActuals(st,{year});
  // Recorded receipts move the projection past the months they paid for.
  const next=a.receipts?.through&&nextMonth(a.receipts.through),after=next?(next>first?next:first):null;
  const recorded=(label,text,tab)=>field(label,`<p class="tax-rate-note">${text} ${btn('Open',{type:'button',data:{'tax-view':tab}})}</p>`);
  const rateFields=history.length?field('Hourly rate',`<p class="tax-rate-note">${now?`<b>${rateLabel(now)}</b> today, `:''}from your rate history (${history.length} rate${history.length===1?'':'s'}). ${btn('Edit rates',{type:'button',data:{'tax-view':'income'}})}</p>`)
   :`${num('Hourly rate ($)','scenario.centsPerHour',s.centsPerHour,100,'',{placeholder:'45'})}${num('New rate from a date ($)','scenario.raise.centsPerHour',r.centsPerHour,100,'optional',{placeholder:'55'})}${field('<span>Raise starts <small class="sub">not retroactive</small></span>',input({type:'date','data-tax':'scenario.raise.from',value:plain(r.from),min:`${year}-04-01`,max:`${year+1}-03-31`}))}`;
  return `<form class="card tax-assumptions" id="tax-form" novalidate><div class="card-head"><div><h2>Your assumptions</h2><p class="sub">${esc(rulesFor(year).yearLabel)} · 1 April ${year} to 31 March ${year+1}</p></div></div><div class="settings-body">
   <div class="form-grid">${num('Hours a month','scenario.hoursPerMonth',s.hoursPerMonth,100,'',{placeholder:'200'})}${rateFields}
   ${num('Rupees per dollar','scenario.rateE4',s.rateE4,10000,'',{placeholder:'95'})}${field(after?`<span>Project from <small class="sub">${after>last?'every month is paid for':`${monthName(after)} on, after the transfers`}</small></span>`:'Project from',input({type:'month','data-tax':'scenario.fromMonth',value:startMonth(s,year,today()),min:first,max:last}))}
   ${a.receipts?recorded('Received so far this year',`<b>${money(a.receipts.amount,true)}</b> from ${a.receipts.count} client transfer${a.receipts.count===1?'':'s'}${a.receipts.through?`, for work through ${monthName(a.receipts.through)}`:''}. Later months are projected.`,'receipts'):num('Received so far this year (₹)','scenario.receiptsYtdPaise',s.receiptsYtdPaise,100,'before that month')}
   ${num('Expenses for the year (₹)','scenario.expensesPaise',s.expensesPaise,100,a.expenses?`${money(a.expenses.amount,true)} recorded; this covers the months left`:'allowable',{placeholder:'400000'})}
   ${a.depreciation?recorded('Depreciation',`<b>${money(a.depreciation.amount,true)}</b> from your ${a.depreciation.count} asset${a.depreciation.count===1?'':'s'} and opening values.`,'assets'):num('Depreciation (₹)','scenario.depreciationPaise',s.depreciationPaise,100,'equipment, furniture')}${field('Profit method',select({'data-tax':'method'},options([{value:'actual',label:'Actual profit (books of account)'},{value:'presumptive',label:'Presumptive (50% of receipts)'}],p.method||'actual')))}</div>
   <div class="tax-actions">${btn('Save assumptions',{variant:'primary',type:'submit',id:'tax-save',disabled:!dirty()})}${btn('Discard changes',{action:'tax-discard',id:'tax-discard',disabled:!dirty()})}<span class="sub" id="tax-status" role="status">${dirty()?'Unsaved changes':''}</span></div>
  </div></form>`;
 }

 function warnings(e){
  const list=[];
  if(e.fallback)list.push(`<b>Presumptive taxation is not available.</b><p>${esc(e.fallback)} The estimate uses actual profit.</p>`);
  for(const t of e.thresholds.filter(t=>t.level!=='ok')){
   const s=t.section,where=`section ${s.old} of the 1961 Act, ${s.new} of the 2025 Act (unconfirmed)`;
   list.push(t.id==='audit'?`<b>Tax audit: receipts ${t.level==='crossed'?'are above':'are projected to pass'} ${lakh(t.limit/100)}.</b><p>Professional receipts above this need audited books (${where}).</p>`
    :`<b>Presumptive limit: receipts ${t.level==='crossed'?'are above':'are projected to pass'} ${lakh(t.limit/100)}.</b><p>Above it the 50% presumptive scheme is not available, so keep books and declare actual profit (${where}).</p>`);
  }
  return list.map(w=>`<div class="review-strip tax-warning">${icon('alert',18)}<div>${w}</div></div>`).join('');
 }

 function metrics(e){
  const p=e.projection,t=e.regimes[e.regime],n=e.schedule.next,months=p.months.length;
  return `<div class="metrics">${metric('Projected receipts',money(p.receipts,true),'arrow',`${p.receiptsYtd?`${money(p.receiptsYtd,true)} so far + `:''}${months} month${months===1?'':'s'} from ${monthName(p.months[0].month)}`)}
   ${metric('Taxable profit',money(t.taxableIncome,true),'wallet',`${e.method==='presumptive'?'50% of receipts (presumptive)':'Receipts less expenses and depreciation'}`)}
   ${metric('Estimated tax',money(e.tax,true),'leaf',`${e.regime==='new'?'New':'Old'} regime · ${t.effectivePercent.toLocaleString('en-IN')}% of profit`)}
   ${n?metric('Next advance tax',fmtDate(n.date),'calendar',`${n.paid?`${money(n.toPay,true)} still to pay · ${n.percent}% of the year is ${money(n.due,true)}`:`${money(n.due,true)} by then (${n.percent}% of the year)`} · ${n.daysLeft===0?'due today':n.daysLeft===1?'1 day left':`${n.daysLeft} days left`}`,true)
    :metric('Advance tax',e.schedule.required?'All dates passed':'Not due','calendar',e.schedule.required?'Pay any balance as self-assessment tax':'Estimated tax is under ₹10,000',true)}</div>`;
 }

 // One regime's computation, band by band.
 function computation(e,regime){
  const t=e.regimes[regime],other=regime==='new'?'old':'new',o=e.regimes[other],diff=o.total-t.total;
  const bands=t.bands.map(b=>line(`${lakh(b.from/100)}${b.to===null?' and above':` – ${lakh(b.to/100)}`} <small class="sub">at ${b.rate}%</small>`,money(b.amount))).join('');
  return `${regime==='old'&&t.deductions.length?line('Profit',money(e.regimes.new.taxableIncome))+t.deductions.map(d=>line(`Less ${esc(d.label)}${d.allowed<d.claimed?` <small class="sub">capped at ${money(d.allowed,true)}</small>`:''}`,'−'+money(d.allowed))).join(''):''}
   ${line('<b>Taxable income</b>',`<b>${money(t.taxableIncome)}</b>`)}${bands}${line('Tax on slabs',money(t.slabTax),'subtotal')}
   ${t.rebate?line(`Rebate <small class="sub">section ${esc(rulesFor(e.year).sections.rebate.old)} / ${esc(rulesFor(e.year).sections.rebate.new)}</small>`,'−'+money(t.rebate)):''}
   ${t.surchargePercent?line(`Surcharge <small class="sub">${t.surchargePercent}% above ${lakh(rulesFor(e.year).regimes[regime].surcharge.find(([,r])=>r===t.surchargePercent)[0])}</small>`,money(t.surcharge)):''}
   ${t.surchargeRelief?line('Marginal relief <small class="sub">tax rises by no more than income above the threshold</small>','−'+money(t.surchargeRelief)):''}
   ${line(`Health and education cess <small class="sub">${rulesFor(e.year).cessPercent}%</small>`,money(t.cess))}
   ${line(`<b>Total tax</b> <small class="sub">rounded to ₹10 · ${t.effectivePercent.toLocaleString('en-IN')}% of taxable income</small>`,`<b>${money(t.total)}</b>`,'total')}
   <p class="tax-compare sub">Under the ${other} regime: <b>${money(o.total)}</b>, ${diff===0?'the same':`${money(Math.abs(diff))} ${diff>0?'more':'less'}`}.</p>`;
 }
 function deductionInputs(p,year){
  const caps=rulesFor(year).regimes.old.deductions,d=p.oldRegime||{};
  return `<div class="tax-deductions"><p class="sub">Old-regime deductions you expect to claim this year. The new regime allows none of these.</p><div class="form-grid">${Object.entries(caps).map(([k,c])=>field(`<span>${esc(c.label)}${c.limit?` <small class="sub">up to ${lakh(c.limit)}</small>`:''}</span>`,input({type:'text',inputmode:'decimal',autocomplete:'off','data-tax':'oldRegime.'+k,'data-scale':100,value:show(d[k],100)}))).join('')}</div></div>`;
 }
 function regimeCard(e,p){
  const current=tab||e.regime,label={new:'New regime',old:'Old regime'};
  return `<div class="card tax-regimes"><div class="card-head"><div><h2>Tax by regime</h2><p class="sub">Each regime on its own tab. You choose one when you file.</p></div></div>
   <div class="tax-tabs" role="tablist" aria-label="Tax regime">${['new','old'].map(r=>`<button type="button" role="tab" id="tax-tab-${r}" aria-controls="tax-panel" aria-selected="${r===current}" tabindex="${r===current?0:-1}" data-tax-tab="${r}">${label[r]}${r===e.regime?' <span class="pill ok">You file under this</span>':''}</button>`).join('')}</div>
   <div class="tax-panel" id="tax-panel" role="tabpanel" aria-labelledby="tax-tab-${current}">${current==='old'?deductionInputs(p,e.year):''}<div id="tax-lines">${computation(e,current)}</div>
   ${current!==e.regime?`<div class="tax-actions">${btn(`File under the ${current} regime`,{data:{'tax-file':current}})}</div>`:''}</div></div>`;
 }
 // Old or new: both computations side by side, which costs less, how much more in deductions the old regime would need,
 // and the deductions your tagged payments point to (copied into the Old regime tab on request, then saved with Save).
 function compareCard(e,p){
  const n=e.regimes.new,o=e.regimes.old,rows=[['Taxable income','taxableIncome'],['Tax on slabs','slabTax'],['Rebate','rebate',true],['Surcharge','surcharge'],['Marginal relief','surchargeRelief',true],['Health and education cess','cess']];
  const cell=(t,k,minus)=>t[k]?`${minus?'−':''}${money(t[k])}`:'—',diff=Math.abs(o.total-n.total),cheaper=o.total<n.total?'old':o.total>n.total?'new':null;
  const need=cheaper==='new'?breakEven({income:n.taxableIncome,deductions:p.oldRegime||{},year:e.year}):0,found=deductionSuggestions(getState(),{year:e.year}),caps=rulesFor(e.year).regimes.old.deductions;
  // Only ever raises a deduction: an amount you typed that is already higher is kept.
  const foundList=Object.entries(found).filter(([,v])=>v>0),more=foundList.filter(([k,v])=>v>((p.oldRegime||{})[k]||0));
  return `<div class="card tax-compare-card" id="tax-compare"><div class="card-head"><div><h2>Old or new regime</h2><p class="sub">The same profit under each regime. You choose one when you file; the comparison is an estimate.</p></div></div>
   <div class="tax-verdict ${cheaper?'':'even'}" role="status">${icon(cheaper?'check':'alert',18)}<div><b>${cheaper?`The ${cheaper} regime costs ${money(diff,true)} less.`:'Both regimes come to the same tax.'}</b><p>${cheaper==='new'?need===null?'No amount of old-regime deductions would make it cheaper.':`The old regime would need about ${money(need,true)} more in deductions to match it.`:cheaper==='old'?`With ${money(o.allowed,true)} of deductions it is cheaper. You file under the ${e.regime} regime.`:''}</p></div></div>
   <div class="table-wrap"><table><thead><tr><th></th><th class="amount">New regime${e.regime==='new'?' <span class="pill ok">You file</span>':''}</th><th class="amount">Old regime${e.regime==='old'?' <span class="pill ok">You file</span>':''}</th></tr></thead><tbody>
    ${o.deductions.length?`<tr><td>Deductions</td><td class="amount">—</td><td class="amount">−${money(o.allowed)}</td></tr>`:''}${rows.map(([label,k,minus])=>`<tr><td>${label}</td><td class="amount">${cell(n,k,minus)}</td><td class="amount">${cell(o,k,minus)}</td></tr>`).join('')}
    <tr class="tax-compare-total"><td><b>Total tax</b></td><td class="amount"><b>${money(n.total)}</b></td><td class="amount"><b>${money(o.total)}</b></td></tr><tr><td>Of taxable income</td><td class="amount">${n.effectivePercent.toLocaleString('en-IN')}%</td><td class="amount">${o.effectivePercent.toLocaleString('en-IN')}%</td></tr></tbody></table></div>
   ${foundList.length?`<div class="settings-body tax-found-deductions"><p class="sub">Your tagged payments this year point to ${foundList.map(([k,v])=>`${esc(caps[k].label)} ${money(v,true)}${caps[k].limit&&v>caps[k].limit*100?` (capped at ${money(caps[k].limit*100,true)})`:''}`).join(', ')}.</p>${more.length?btn('Use these in the Old regime tab',{id:'tax-use-deductions',type:'button'}):'<p class="sub">The Old regime tab already has at least these.</p>'}</div>`:''}</div>`;
 }
 // Default interest (234B): before April, what it would add each month if advance tax stays under 90%; after March, the
 // estimate so far and what each further month adds until the rest is paid as self-assessment tax.
 function defaultNote(e){
  const d=e.schedule.defaultInterest,sec=esc(rulesFor(e.year).sections.advanceTaxDefault.old),ended=today()>`${e.year+1}-03-31`;
  if(!d?.applies)return '';
  const rule=`An estimate using the 1961 Act rule (section ${sec}): 1% a month from April on the tax still unpaid, while advance tax paid by 31 March is under 90% of the tax. Confirm with your CA.`;
  return `<p class="insight" id="tax-default-interest">${icon('alert',12)} ${ended?`Default interest so far: <b>${money(d.amount,true)}</b> for ${d.months} month${d.months===1?'':'s'}.${d.unpaid?` It adds about <b>${money(d.perMonth,true)}</b> a month until the ${money(d.unpaid,true)} still unpaid is paid as self-assessment tax.`:' The rest is paid, so it stops there.'}`
   :`If advance tax by 31 March stays under 90% of the tax, default interest of about <b>${money(d.perMonth,true)}</b> a month runs from April until the rest is paid.`} ${rule}</p>`;
 }
 function scheduleCard(e){
  const s=e.schedule,days=n=>`${n} day${n===1?'':'s'}`;
  const status=i=>i.status==='short'?`<span class="tax-short">${icon('alert',12)} Short ${money(i.shortfall,true)}</span>`:i.status==='paid'?`<span class="tax-paid">${icon('check',12)} Paid</span>`
   :s.next?.date===i.date?`<b>Next</b> · ${days(s.next.daysLeft)}${s.next.toPay?` · ${money(s.next.toPay,true)} to pay`:' · paid'}`:'Upcoming';
  return `<div class="card tax-schedule"><div class="card-head"><div><h2>Advance tax</h2><p class="sub">How much of the year’s estimated tax to have paid by each date, against the advance tax you recorded below.</p></div></div>
   ${s.required?`<div class="table-wrap"><table><thead><tr><th>Pay by</th><th class="tax-share">Share</th><th class="amount">Due by then</th><th class="amount">Paid by then</th><th>Status</th></tr></thead><tbody>${s.instalments.map(i=>`<tr><td>${fmtDate(i.date)}</td><td class="tax-share">${i.percent}%</td><td class="amount">${money(i.due,true)}</td><td class="amount">${money(i.paid,true)}</td><td class="tax-status">${status(i)}</td></tr>`).join('')}</tbody></table></div>
    ${s.interest?`<p class="insight">Deferral interest so far: <b>${money(s.interest,true)}</b>. An estimate using the 1961 Act rule (section ${esc(rulesFor(e.year).sections.advanceTaxInterest.old)}): 1% a month on each shortfall. Confirm with your CA.</p>`:''}
    ${defaultNote(e)}`
    :'<p class="insight">No advance tax is due: the estimated tax is under ₹10,000.</p>'}</div>`;
 }
 // Payments: what you recorded, what your bank shows that is not recorded yet, and a form to add or edit one.
 function paymentsCard(year){
  const st=getState(),list=yearPayments(st.taxPayments,year),found=paymentSuggestions(st,{year}),kinds={advance:'Advance tax','self-assessment':'Self-assessment tax'};
  const e=editing&&list.find(p=>p.id===editing),label=t=>esc(transactionLabel(t,st.titleRules||[]).title);
  const advance=list.filter(p=>p.kind==='advance').reduce((v,p)=>v+p.amountPaise,0),self=list.filter(p=>p.kind!=='advance').reduce((v,p)=>v+p.amountPaise,0);
  return `<div class="card tax-payments" id="tax-payments"><div class="card-head"><div><h2>Tax payments</h2><p class="sub">Income tax you paid for this year. Advance tax counts towards the dates above; self-assessment tax, often paid after 31 March, does not.</p></div></div>
   ${found.length?`<div class="report-label">Found in your transactions</div>${found.map(f=>`<div class="report-line tax-found"><span>${fmtDate(f.paidOn)} · ${label(f.transaction)} <small class="sub">${kinds[f.kind]} · ${esc(f.transaction.account)}</small></span><span class="tax-line-actions"><b>${money(f.amountPaise)}</b>${btn('Record',{variant:'primary',data:{'pay-record':f.transaction.id}})}${btn('Not this',{data:{'pay-skip':f.transaction.id}})}</span></div>`).join('')}`:''}
   <div class="report-label">Recorded</div>
   ${list.length?list.map(p=>`<div class="report-line"><span>${fmtDate(p.paidOn)} · ${kinds[p.kind]}${p.paidOn>`${year+1}-03-31`?` <small class="sub">after the year ended</small>`:''}${p.challanRef?` <small class="sub">challan ${esc(p.challanRef)}</small>`:''}${p.transactionId?' <small class="sub">· from your bank</small>':''}</span><span class="tax-line-actions"><b>${money(p.amountPaise)}</b>${btn('Edit',{data:{'pay-edit':p.id}})}${btn(icon('trash',13),{data:{'pay-remove':p.id},attrs:{'aria-label':`Remove the ${fmtDate(p.paidOn)} payment`}})}</span></div>`).join('')
    +`<div class="report-line total"><span>Paid for this year${self?` <small class="sub">${money(advance)} advance · ${money(self)} self-assessment</small>`:''}</span><span>${money(advance+self)}</span></div>`
    :'<p class="insight">No payments recorded yet for this year.</p>'}
   <form class="settings-body tax-pay-form" id="tax-pay-form" novalidate><h3>${e?'Edit payment':'Add a payment'}</h3><div class="form-grid">
    ${field('Paid on',input({type:'date',name:'paidOn',required:true,value:e?.paidOn||'',min:`${Math.min(year,...taxYears)}-04-01`,max:`${year+2}-03-31`}))}${field('Amount (₹)',input({type:'text',name:'amount',inputmode:'decimal',autocomplete:'off',required:true,value:e?show(e.amountPaise,100):''}))}
    ${field('Kind',select({name:'kind'},options([{value:'advance',label:'Advance tax'},{value:'self-assessment',label:'Self-assessment tax'}],e?.kind||'advance')))}${taxYears.filter(y=>y<=year).length>1?field('<span>For <small class="sub">self-assessment tax</small></span>',select({name:'forYear'},options(taxYears.filter(y=>y<=year).map(y=>({value:String(y),label:rulesFor(y).yearLabel})),String(e?.forYear??year)))):''}${field('<span>Challan reference <small class="sub">optional, never your PAN</small></span>',input({type:'text',name:'challanRef',autocomplete:'off',maxlength:40,value:e?.challanRef||''}))}
    ${e?.transactionId?'':field('In Transactions',select({name:'addTo'},options([{value:'',label:'Don’t add it'},...addTo(st)],'')))}</div>
    <div class="tax-actions">${btn(e?'Save payment':'Add payment',{variant:'primary',type:'submit',id:'tax-pay-save'})}${e?btn('Cancel',{id:'tax-pay-cancel',type:'button'}):''}</div></form></div>`;
 }
 function monthsCard(e){
  const ms=e.projection.months;
  return `<details class="card tax-months"><summary><b>Month by month</b> <span class="sub">${ms.length} months projected · hours × the rate in force on the 1st × rupees per dollar</span></summary><div class="table-wrap"><table><thead><tr><th>Month</th><th class="amount">Rate</th><th class="amount">Billed (USD)</th><th class="amount">Receipts (₹)</th></tr></thead><tbody>
   ${ms.map(m=>`<tr><td>${monthName(m.month)}</td><td class="amount">$${(m.centsPerHour/100).toLocaleString('en-US')}/hr</td><td class="amount">$${(m.usd/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td class="amount">${money(m.inr)}</td></tr>`).join('')}</tbody></table></div></details>`;
 }
 // The estimate from your assumptions and whatever the other tabs have recorded for the year.
 function estimate(p){const st=getState(),year=profileYear(p,today());return taxEstimate(p,{today:today(),payments:st.taxPayments,rates:st.rates,actuals:year===null?null:yearActuals(st,{year})});}
 function results(){
  const p=profile(),e=estimate(p);
  if(e.year===null)return `<div class="card"><p class="insight">There are no tax rules for ${taxYearOf(today())}–${String(taxYearOf(today())+1).slice(-2)} yet.</p></div>`;
  if(!e.ready)return `<div class="card tax-empty"><p class="insight">Enter your ${e.missing.join(', ')} to see the year’s estimate.</p></div>`;
  return `<div id="tax-warnings">${warnings(e)}</div>${metrics(e)}${regimeCard(e,p)}${compareCard(e,p)}${scheduleCard(e)}`;
 }
 // The month-by-month table sits below the payments card, so payments stay next to the dates they count towards.
 function monthsBlock(){const e=estimate(profile());return e.ready?monthsCard(e):'';}

 // Income: your rate over time, and the invoices you send (draft → sent → paid).
 function ratesCard(year){
  const st=getState(),list=[...(st.rates||[])].sort((a,b)=>a.effectiveFrom<b.effectiveFrom?1:-1),current=list.find(r=>r.effectiveFrom<=today()),s=st.taxProfile?.scenario||{};
  const fallback=!list.length&&s.centsPerHour?`<p class="insight">Your assumptions use ${rateLabel(s.centsPerHour)}${s.raise?.centsPerHour&&s.raise.from?`, then ${rateLabel(s.raise.centsPerHour)} from ${fmtDate(s.raise.from)}`:''}. Add a rate to keep a history; ${s.raise?.centsPerHour?'both move':'it moves'} here when you do.</p>`:'';
  return `<div class="card tax-rates" id="tax-rates"><div class="card-head"><div><h2>Hourly rate</h2><p class="sub">Each rate applies from its start date only. Months before it keep the rate they had.</p></div></div>
   ${fallback}${list.length?list.map(r=>line(`From ${fmtDate(r.effectiveFrom)}${r===current?' <span class="pill ok">In force today</span>':''}${r.note?` <small class="sub">${esc(r.note)}</small>`:''}`,`<span class="tax-line-actions"><b>${rateLabel(r.centsPerHour)}</b>${btn(icon('trash',13),{data:{'rate-remove':r.id},attrs:{'aria-label':`Remove the rate from ${fmtDate(r.effectiveFrom)}`}})}</span>`)).join(''):fallback?'':'<p class="insight">No rates yet.</p>'}
   <form class="settings-body tax-pay-form" id="tax-rate-form" novalidate><h3>Add a rate</h3><div class="form-grid">${field('Starts on',input({type:'date',name:'effectiveFrom',required:true}))}${field('Rate ($ an hour)',input({type:'text',name:'rate',inputmode:'decimal',autocomplete:'off',required:true}))}${field('<span>Note <small class="sub">optional</small></span>',input({type:'text',name:'note',maxlength:120,autocomplete:'off'}))}</div>
   <div class="tax-actions">${btn('Add rate',{variant:'primary',type:'submit',id:'tax-rate-save'})}</div></form></div>`;
 }
 function invoiceStatus(v){
  if(v.status==='paid')return `<span class="pill ok">${icon('check',11)} Paid ${fmtDate(v.paidOn)}</span>`;
  if(v.status==='sent')return v.dueOn<today()?`<span class="pill review">${icon('alert',11)} Overdue</span>`:'<span class="pill">Sent</span>';
  return '<span class="pill">Draft</span>';
 }
 function invoiceFormHtml(){
  const v=invoiceForm.values,paid=v.status==='paid';
  return `<form class="settings-body tax-pay-form" id="tax-inv-form" novalidate><h3>${invoiceForm.id?`Edit invoice ${esc(v.number)}`:'New invoice'}</h3><div class="form-grid">
   ${field('Month',input({type:'month',name:'period',required:true,value:v.period}))}${field('Invoice number',input({type:'text',name:'number',required:true,maxlength:30,autocomplete:'off',value:v.number}))}
   ${field('Hours',input({type:'text',name:'hours',inputmode:'decimal',autocomplete:'off',required:true,value:show(v.hours,100)}))}${field('<span>Rate ($ an hour) <small class="sub">from your history</small></span>',input({type:'text',name:'rate',inputmode:'decimal',autocomplete:'off',required:true,value:show(v.centsPerHour,100)}))}
   ${field('Issued on',input({type:'date',name:'issuedOn',required:true,value:v.issuedOn}))}${field(`<span>Due on <small class="sub">${paymentTermDays} days</small></span>`,input({type:'date',name:'dueOn',required:true,value:v.dueOn}))}
   ${field('Status',select({name:'status'},options([{value:'draft',label:'Draft'},{value:'sent',label:'Sent'},{value:'paid',label:'Paid'}],v.status)))}
   <div class="tax-inv-paid"${paid?'':' hidden'}>${field('Paid on',input({type:'date',name:'paidOn',value:v.paidOn||''}))}</div><div class="tax-inv-paid"${paid?'':' hidden'}>${field('<span>Amount received ($) <small class="sub">after bank fees</small></span>',input({type:'text',name:'paid',inputmode:'decimal',autocomplete:'off',value:v.paidCents!==undefined?show(v.paidCents,100):''}))}</div></div>
   ${field('<span>Services <small class="sub">optional, for the PDF later</small></span>',`<textarea class="input" name="services" rows="2" maxlength="2000">${esc(v.services||'')}</textarea>`)}
   <p class="tax-inv-amount" id="tax-inv-amount" role="status">Amount: <b>${usd(invoiceAmount(v.hours||0,v.centsPerHour||0))}</b></p>
   <div class="tax-actions">${btn(invoiceForm.id?'Save invoice':'Add invoice',{variant:'primary',type:'submit',id:'tax-inv-save'})}${btn('Cancel',{type:'button',id:'tax-inv-cancel'})}</div></form>`;
 }
 function invoicesCard(year){
  const st=getState(),sum=invoiceSummary(st.invoices,{year,today:today()}),list=(st.invoices||[]).filter(v=>v.period>=`${year}-04`&&v.period<=`${year+1}-03`).sort((a,b)=>a.period<b.period?1:a.period>b.period?-1:0);
  const actions=v=>`<span class="tax-line-actions">${v.status==='draft'?btn('Mark sent',{data:{'inv-sent':v.id}}):v.status==='sent'?btn('Mark paid',{data:{'inv-paid':v.id}}):''}${v.pdfFileId?`<a class="btn" href="/api/files/${encodeURIComponent(v.pdfFileId)}" download aria-label="Stored PDF of invoice ${esc(v.number)}">${icon('download',12)} Sent PDF</a>`:''}${btn(`${icon('download',12)} PDF`,{data:{'inv-pdf':v.id},attrs:{'aria-label':`PDF of invoice ${v.number}`}})}${btn('Edit',{data:{'inv-edit':v.id}})}${btn(icon('trash',13),{data:{'inv-remove':v.id},attrs:{'aria-label':`Remove invoice ${v.number}`}})}</span>`;
  const rows=list.map(v=>`<tr><td>${monthName(v.period)}</td><td>${esc(v.number)}</td><td class="amount tax-sec">${hoursLabel(v.hours)}</td><td class="amount tax-sec">${rateLabel(v.centsPerHour)}</td><td class="amount">${usd(v.amountCents)}</td><td>${invoiceStatus(v)}</td><td class="tax-sec">${fmtDate(v.dueOn)}</td><td>${actions(v)}</td></tr>`).join('');
  // On a phone each invoice is a short stack instead of a table row (shown or hidden by the stylesheet).
  const items=list.map(v=>`<div class="tax-inv-item"><div class="tax-inv-top"><span><b>${monthName(v.period)}</b> <small class="sub">${esc(v.number)}</small></span><b>${usd(v.amountCents)}</b></div><div class="tax-inv-meta">${invoiceStatus(v)}<small class="sub">${hoursLabel(v.hours)} h at ${rateLabel(v.centsPerHour)} · due ${fmtDate(v.dueOn)}</small></div>${actions(v)}</div>`).join('');
  return `<div class="metrics">${metric('Billed this year',usd(sum.billed),'arrow',`${sum.count} invoice${sum.count===1?'':'s'}${sum.drafts?` · ${sum.drafts} draft${sum.drafts===1?'':'s'}`:''}`)}${metric('Received',usd(sum.received),'wallet',sum.fees?`${usd(sum.fees)} less than billed, in bank fees`:'On paid invoices')}
    ${metric('Outstanding',usd(sum.outstanding),'calendar','Sent, not yet paid')}${metric('Overdue',String(sum.overdue.length),'alert',sum.overdue.length?sum.overdue.map(v=>esc(v.number)).join(', '):`Payable within ${paymentTermDays} days`,sum.overdue.length>0)}</div>
   <div class="card tax-invoices" id="tax-invoices"><div class="table-toolbar"><div><h2>Invoices</h2><p class="sub">${esc(rulesFor(year).yearLabel)}. In USD; they count as receipts once the money reaches India (see Receipts).</p></div>${invoiceForm?'':btn(`${icon('plus',13)} New invoice`,{variant:'primary',id:'tax-inv-new'})}</div>
   ${list.length?`<div class="table-wrap"><table><thead><tr><th>Month</th><th>Number</th><th class="amount tax-sec">Hours</th><th class="amount tax-sec">Rate</th><th class="amount">Amount</th><th>Status</th><th class="tax-sec">Due</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="tax-inv-list">${items}</div>`:'<p class="insight">No invoices yet for this year.</p>'}
   ${invoiceForm?invoiceFormHtml():pdfForm?pdfFormHtml():''}</div>`;
 }
 // Files for your CA, built from everything on this page.
 // The files are for the year on the page, or an earlier year you pick once you have moved on to a new one.
 const filesYear=year=>exportYear!==null&&exportYear<year&&taxYears.includes(exportYear)?exportYear:year;
 function exportsCard(pageYear){
  // Data rows only: not the first header, nor the header that follows a blank line before a second table.
  const year=filesYear(pageYear),earlier=taxYears.filter(y=>y<=pageYear),files=caFiles(getState(),{year,today:today()}),rows=f=>f.rows.filter((r,i)=>i>0&&r.length>1&&f.rows[i-1].length>0).length;
  const pick=earlier.length>1?field('Tax year',select({id:'tax-export-year'},options(earlier.map(y=>({value:String(y),label:rulesFor(y).yearLabel})),String(year)))):'';
  return `<div class="card tax-exports" id="tax-exports"><div class="table-toolbar"><div><h2>For your CA</h2><p class="sub">${esc(rulesFor(year).yearLabel)} as CSV files: amounts in rupees (dollars where marked), two decimals, one file each. Estimates, not tax advice.</p></div>${btn(`${icon('download',13)} Download all`,{variant:'primary',id:'tax-export-all'})}</div>${pick}
   ${files.map(f=>line(`${esc(f.label)} <small class="sub">${esc(f.name)} · ${rows(f)} row${rows(f)===1?'':'s'}</small>`,btn(`${icon('download',12)} CSV`,{data:{'tax-export':f.id},attrs:{'aria-label':`Download ${f.label} as CSV`}}))).join('')}</div>`;
 }
 // The PDF of an invoice: your letterhead and the client's (kept for next time), and the GSTIN, typed each time and never
 // stored. A copy can be kept with the invoice, encrypted, once it is sent.
 function pdfFormHtml(){
  const v=(getState().invoices||[]).find(x=>x.id===pdfForm.id);if(!v)return '';const p=getState().taxProfile?.invoicing||{},keep=fileStatus?.keyConfigured&&v.status!=='draft';
  const area=(name,label,value)=>field(label,`<textarea class="input" name="${name}" rows="3" maxlength="400">${esc(value||'')}</textarea>`);
  return `<form class="settings-body tax-pay-form" id="tax-pdf-form" novalidate><h3>PDF of invoice ${esc(v.number)} <small class="sub">${monthName(v.period)} · ${usd(v.amountCents)}</small></h3><div class="form-grid">
   ${field('Your name',input({type:'text',name:'fromName',maxlength:120,autocomplete:'name',value:p.fromName||''}))}${field('Client',input({type:'text',name:'clientName',maxlength:120,autocomplete:'off',value:p.clientName||''}))}
   ${area('fromAddress','Your address',p.fromAddress)}${area('clientAddress','Client’s billing address',p.clientAddress)}
   ${field('<span>LUT ARN <small class="sub">optional; adds the export wording</small></span>',input({type:'text',name:'lutArn',maxlength:40,autocomplete:'off',value:p.lutArn||''}))}
   ${field('<span>GSTIN <small class="sub">optional; printed on this PDF only, never saved</small></span>',input({type:'text',name:'gstin',maxlength:15,autocomplete:'off',spellcheck:'false'}))}</div>
   ${keep?`<label class="check tax-check"><input type="checkbox" name="keep"${v.pdfFileId?'':' checked'}> ${v.pdfFileId?'Replace the copy kept with the invoice with this one':'Keep a copy with the invoice, as sent (stored encrypted)'}</label>`:''}
   <p class="sub">No bank details are printed: payment follows your contract. Your letterhead and the client’s are kept for next time.</p>
   <div class="tax-actions">${btn(`${icon('download',13)} Download PDF`,{variant:'primary',type:'submit',id:'tax-pdf-save'})}${btn('Cancel',{type:'button',id:'tax-pdf-cancel'})}</div></form>`;
 }
 function incomeView(year){return `${invoicesCard(year)}${ratesCard(year)}`;}

 // Receipts: each transfer from abroad, what it counts as, and the bank credits still to match.
 const kindLabel={client:'Client payment',own:'Your own money'};
 const rateShow=e4=>'₹'+(e4/10000).toLocaleString('en-IN',{maximumFractionDigits:4});
 const feeShow=r=>r.feeAmount?(r.feeCurrency==='USD'?usd(r.feeAmount):money(r.feeAmount)):'—';
 function remitMetrics(year){
  const st=getState(),s=remittanceSummary(st,{year});
  return `<div class="metrics">${metric('Received from clients',money(s.receipts,true),'arrow',s.usd?`${usd(s.usd)} at your transfer rates`:'No client transfers yet')}${metric('Transfer fees',money(s.fees,true),'wallet','A business cost, kept apart from receipts')}
   ${metric('Your own money moved',money(s.own,true),'leaf',`Not income · ${s.ownCount} transfer${s.ownCount===1?'':'s'}`)}${metric('Held abroad',usd(s.heldAbroad),'calendar',s.heldInvoices.length?`Paid, not yet in India: ${s.heldInvoices.map(v=>esc(v.number)).join(', ')}`:'Every paid invoice has reached India',s.heldAbroad>0)}</div>`;
 }
 function unmatchedCard(year){
  const st=getState(),list=unmatchedCredits(st,{year}),label=t=>esc(transactionLabel(t,st.titleRules||[]).title);if(!list.length)return '';
  return `<div class="card tax-unmatched" id="tax-unmatched"><div class="card-head"><div><h2>Credits to match</h2><p class="sub">Money in your bank that looks like it came from abroad, with no transfer recorded for it. Say what each one is.</p></div></div>
   ${list.map(t=>`<div class="report-line tax-found"><span>${fmtDate(t.date)} · ${label(t)} <small class="sub">${esc(t.account)}${t.type==='Income'?` · ${esc(t.category)}`:''}</small></span><span class="tax-line-actions"><b>${money(t.amount)}</b>${btn('Client payment',{variant:'primary',data:{'remit-match':t.id,'remit-kind':'client'}})}${btn('My own money',{data:{'remit-match':t.id,'remit-kind':'own'}})}${btn('Not this',{data:{'remit-skip':t.id}})}</span></div>`).join('')}</div>`;
 }
 function fircCell(r){return r.fircFileId?`<a href="/api/files/${encodeURIComponent(r.fircFileId)}" download>${icon('download',12)} ${r.fircRef?esc(r.fircRef):'FIRC'}</a>`:r.fircRef?esc(r.fircRef):'<span class="sub">—</span>';}
 function remitCheck(r){const c=fxCheck(r);return c.ok?'':`<span class="tax-short" title="Expected about ${money(c.expected)} from the rate and fee">${icon('alert',12)} Check the rate</span>`;}
 // Accounts a record on these pages can add its payment to, when your statement doesn't show it yet: "new:<account id>".
 // The row is a typed-in payment (capture.js), replaced by the statement's own row on import; the link follows it.
 const addTo=(st,{credit=false}={})=>(st.accounts||[]).filter(a=>!a.archived&&a.type!=='Investment'&&!(credit&&a.type==='Credit card')).map(a=>({value:'new:'+a.id,label:`Add it to Transactions · ${a.name}`}));
 const newIn=value=>String(value||'').startsWith('new:')?String(value).slice(4):'';
 function remitFormHtml(year){
  const v=remitForm.values,st=getState(),client=v.kind!=='own';
  // The year's paid invoices no other client transfer covers yet, and those this one covers.
  const coveredElsewhere=new Set((st.remittances||[]).filter(r=>r.kind==='client'&&r.id!==remitForm.id).flatMap(r=>r.invoiceIds||[]));
  const paid=(st.invoices||[]).filter(i=>(v.invoiceIds||[]).includes(i.id)||(i.status==='paid'&&i.period>=`${year}-04`&&i.period<=`${year+1}-03`&&!coveredElsewhere.has(i.id)));
  const taken=new Set((st.remittances||[]).filter(r=>r.id!==remitForm.id).map(r=>r.transactionId).filter(Boolean));
  const open=new Set(unmatchedCredits(st,{year}).map(t=>t.id)),credits=(st.transactions||[]).filter(t=>t.amount>0&&t.type!=='Refund'&&t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`&&!taken.has(t.id)&&(t.id===v.transactionId||open.has(t.id)));
  const label=t=>`${fmtDate(t.date)} · ${transactionLabel(t,st.titleRules||[]).title} · ${money(t.amount)}`;
  const keyed=fileStatus?.keyConfigured;
  return `<form class="settings-body tax-pay-form" id="tax-remit-form" novalidate><h3>${remitForm.id?'Edit transfer':'Record a transfer'}</h3><div class="form-grid">
   ${field('What it is',select({name:'kind'},options([{value:'client',label:'Client payment (business receipts)'},{value:'own',label:'Your own money (not income)'}],v.kind||'client')))}
   ${field('<span>Sent on <small class="sub">optional</small></span>',input({type:'date',name:'sentOn',value:v.sentOn||''}))}${field('Credited in India on',input({type:'date',name:'creditedOn',required:true,value:v.creditedOn||'',min:`${year}-04-01`,max:`${year+1}-03-31`}))}
   ${field('Dollars sent ($)',input({type:'text',name:'usd',inputmode:'decimal',autocomplete:'off',required:true,value:show(v.usdCents,100)}))}${field('Rupees per dollar',input({type:'text',name:'rate',inputmode:'decimal',autocomplete:'off',required:true,value:show(v.rateE4,10000,4)}))}
   ${field('<span>Fee <small class="sub">optional</small></span>',input({type:'text',name:'fee',inputmode:'decimal',autocomplete:'off',value:v.feeAmount?show(v.feeAmount,100):''}))}${field('Fee in',select({name:'feeCurrency'},options([{value:'USD',label:'Dollars'},{value:'INR',label:'Rupees'}],v.feeCurrency||'USD')))}
   ${field('Rupees credited (₹)',input({type:'text',name:'inr',inputmode:'decimal',autocomplete:'off',required:true,value:show(v.inrPaise,100)}))}
   ${field('Bank credit',select({name:'transactionId'},options([{value:'',label:'Not linked'},...credits.map(t=>({value:t.id,label:label(t)})),...addTo(st,{credit:true})],v.transactionId||'')))}
   ${field('<span>FIRC reference <small class="sub">optional, never your PAN</small></span>',input({type:'text',name:'fircRef',autocomplete:'off',maxlength:60,value:v.fircRef||''}))}
   ${keyed?field(`<span>FIRC copy <small class="sub">PDF or photo, stored encrypted${v.fircFileId?' · one is attached':''}</small></span>`,`<input class="input" type="file" name="firc" accept=".pdf,.jpg,.jpeg,.png,.webp">`):''}</div>
   ${keyed?'':`<p class="sub tax-firc-note">${icon('shield',12)} FIRC copies can be attached once stored files are encrypted on your server. Until then, keep the reference only.</p>`}
   <fieldset class="tax-remit-invoices"${client?'':' hidden'}><legend>Invoices this payment covers</legend>${paid.length?paid.map(i=>`<label class="check"><input type="checkbox" name="invoiceIds" value="${esc(i.id)}"${(v.invoiceIds||[]).includes(i.id)?' checked':''}> ${esc(i.number)} <small class="sub">${monthName(i.period)} · ${usd(i.paidCents??i.amountCents)}</small></label>`).join(''):'<p class="sub">No invoices are marked paid yet.</p>'}</fieldset>
   <p class="tax-inv-amount" id="tax-remit-check" role="status">${remitCheckLine(v)}</p>
   <div class="tax-actions">${btn(remitForm.id?'Save transfer':'Record transfer',{variant:'primary',type:'submit',id:'tax-remit-save'})}${btn('Cancel',{type:'button',id:'tax-remit-cancel'})}</div></form>`;
 }
 function remitCheckLine(v){
  if(!v.usdCents||!v.rateE4)return 'Enter the dollars and the rate to check the credit.';
  const gross=toInr(v.usdCents,v.rateE4);if(!v.inrPaise)return `Gross ${money(gross)} at this rate.`;
  const c=fxCheck({...v,feeAmount:v.feeAmount||0});return `Gross ${money(gross)}${v.feeAmount?` less the fee`:''}: about <b>${money(c.expected)}</b> expected. ${c.ok?`${icon('check',12)} The credit matches.`:`${icon('alert',12)} The credit is ${money(Math.abs(c.diff))} ${c.diff>0?'more':'less'}; check the rate and fee.`}`;
 }
 function remitCard(year){
  const st=getState(),list=yearRemittances(st.remittances,year).reverse(),s=remittanceSummary(st,{year});
  const actions=r=>`<span class="tax-line-actions">${btn('Edit',{data:{'remit-edit':r.id}})}${btn(icon('trash',13),{data:{'remit-remove':r.id},attrs:{'aria-label':`Remove the transfer credited on ${fmtDate(r.creditedOn)}`}})}</span>`;
  const kind=r=>r.kind==='client'?`<span class="pill ok">${kindLabel.client}</span>`:`<span class="pill">${kindLabel.own}</span>`;
  const rows=list.map(r=>`<tr><td>${fmtDate(r.creditedOn)}</td><td>${kind(r)}</td><td class="amount">${usd(r.usdCents)}</td><td class="amount tax-sec">${rateShow(r.rateE4)}</td><td class="amount tax-sec">${feeShow(r)}</td><td class="amount">${money(r.inrPaise)}${remitCheck(r)?`<br>${remitCheck(r)}`:''}</td><td class="tax-sec">${fircCell(r)}</td><td>${actions(r)}</td></tr>`).join('');
  const items=list.map(r=>`<div class="tax-inv-item"><div class="tax-inv-top"><span><b>${fmtDate(r.creditedOn)}</b> <small class="sub">${usd(r.usdCents)} at ${rateShow(r.rateE4)}</small></span><b>${money(r.inrPaise)}</b></div><div class="tax-inv-meta">${kind(r)}${remitCheck(r)}<small class="sub">Fee ${feeShow(r)} · FIRC ${fircCell(r)}</small></div>${actions(r)}</div>`).join('');
  return `<div class="card tax-invoices tax-remits" id="tax-remits"><div class="table-toolbar"><div><h2>Transfers from abroad</h2><p class="sub">Wise, Remitly or your bank. Client payments count as receipts, gross at the transfer’s rate; your own money does not.${s.noFirc?` ${s.noFirc} client transfer${s.noFirc===1?' has':'s have'} no FIRC yet.`:''}</p></div>${remitForm?'':btn(`${icon('plus',13)} Record a transfer`,{variant:'primary',id:'tax-remit-new'})}</div>
   ${list.length?`<div class="table-wrap"><table><thead><tr><th>Credited</th><th>What it is</th><th class="amount">Dollars</th><th class="amount tax-sec">Rate</th><th class="amount tax-sec">Fee</th><th class="amount">Rupees credited</th><th class="tax-sec">FIRC</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="tax-inv-list">${items}</div>`:'<p class="insight">No transfers recorded for this year.</p>'}
   ${remitForm?remitFormHtml(year):''}</div>`;
 }
 // Expenses: the business share of your payments, by head, from what you tagged in Transactions or add here.
 const methodLabel=Object.fromEntries(paymentMethods.map(m=>[m.id,m.label]));
 const pct=v=>`${v}%`;
 function expenseFormHtml(){
  const v=expenseForm.values,t=getState().transactions.find(x=>x.id===expenseForm.id);if(!t)return '';
  return `<form class="settings-body tax-pay-form" id="tax-exp-form" novalidate><h3>Business share of ${esc(transactionLabel(t,getState().titleRules||[]).title)} <small class="sub">${fmtDate(t.date)} · ${money(-t.amount)}</small></h3><div class="form-grid">
   ${field('Head',select({name:'head'},options(businessHeads.map(h=>({value:h.id,label:h.label})),v.head)))}${field('<span>Business share (%) <small class="sub">your real use</small></span>',input({type:'text',name:'pct',inputmode:'numeric',autocomplete:'off',required:true,value:String(v.pct)}))}
   ${field('Paid by',select({name:'method'},options(paymentMethods.map(m=>({value:m.id,label:m.label})),v.method)))}${field('GST invoice',`<label class="check tax-check"><input type="checkbox" name="gst"${v.gst?' checked':''}> The bill has your GSTIN or is a tax invoice</label>`)}</div>
   <p class="tax-inv-amount" id="tax-exp-amount" role="status">Allowable: <b>${money(Math.round(-t.amount*(v.pct||0)/100))}</b>${v.from==='payee'?' <small class="sub">· as you set for this payee before</small>':''}</p>
   <div class="tax-actions">${btn('Save',{variant:'primary',type:'submit',id:'tax-exp-save'})}${btn('Cancel',{type:'button',id:'tax-exp-cancel'})}</div></form>`;
 }
 // Up to eight of the year's payments matching the search, without a business share yet.
 function expenseMatches(year){
  const st=getState(),q=expenseQuery.trim().toLowerCase(),label=t=>esc(transactionLabel(t,st.titleRules||[]).title);if(q.length<2)return '';
  const matches=st.transactions.filter(t=>t.amount<0&&!t.business&&t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`&&`${t.description} ${t.category}`.toLowerCase().includes(q)||(t.amount<0&&!t.business&&t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`&&transactionLabel(t,st.titleRules||[]).title.toLowerCase().includes(q))).sort((a,b)=>a.date<b.date?1:-1).slice(0,8);
  return matches.length?matches.map(t=>`<div class="report-line tax-found"><span>${fmtDate(t.date)} · ${label(t)} <small class="sub">${esc(t.category)}</small></span><span class="tax-line-actions"><b>${money(-t.amount)}</b>${btn('Add',{data:{'exp-edit':t.id}})}</span></div>`).join(''):'<p class="sub">No payments match.</p>';
 }
 function expensesView(year){
  const st=getState(),fees=remittanceSummary(st,{year}).fees,e=businessExpenses(st,{year,fees}),found=businessSuggestions(st,{year}),label=t=>esc(transactionLabel(t,st.titleRules||[]).title),limit=rulesFor(year).cashLimitPerPayeePerDay;
  const flagged=new Set(e.flags.flatMap(g=>g.transactions.map(t=>t.id)));
  const actions=t=>`<span class="tax-line-actions">${btn('Edit',{data:{'exp-edit':t.id}})}${btn(icon('trash',13),{data:{'exp-remove':t.id},attrs:{'aria-label':`Not a business expense: ${transactionLabel(t,st.titleRules||[]).title} on ${fmtDate(t.date)}`}})}</span>`;
  const cash=t=>flagged.has(t.id)?`<span class="tax-short">${icon('alert',12)} Cash over ₹${limit.toLocaleString('en-IN')}</span>`:'';
  const rows=e.rows.map(t=>`<tr><td>${fmtDate(t.date)}</td><td>${label(t)}<br><small class="sub">${esc(headLabel(t.business.head))}</small>${cash(t)?`<br>${cash(t)}`:''}</td><td class="amount tax-sec">${money(-t.amount)}</td><td class="amount">${pct(t.business.pct)}</td><td class="tax-sec">${methodLabel[methodOf(t,st.accounts)]}${t.business.gst?' · GST':''}</td><td class="amount">${flagged.has(t.id)?money(0):money(allowable(t))}</td><td>${actions(t)}</td></tr>`).join('');
  const items=e.rows.map(t=>`<div class="tax-inv-item"><div class="tax-inv-top"><span><b>${label(t)}</b> <small class="sub">${fmtDate(t.date)}</small></span><b>${flagged.has(t.id)?money(0):money(allowable(t))}</b></div><div class="tax-inv-meta">${cash(t)}<small class="sub">${esc(headLabel(t.business.head))} · ${pct(t.business.pct)} of ${money(-t.amount)} · ${methodLabel[methodOf(t,st.accounts)]}${t.business.gst?' · GST':''}</small></div>${actions(t)}</div>`).join('');
  return `<div class="metrics">${metric('Allowable this year',money(e.total,true),'wallet',`${e.rows.length} payment${e.rows.length===1?'':'s'}${fees?' and transfer fees':''}`)}${metric('Paid in total',money(e.paid,true),'arrow','Before the business share')}
    ${metric('Heads',String(e.heads.length),'folder',e.heads.slice(0,3).map(h=>esc(h.label.split(' (')[0])).join(', ')||'None yet')}${metric('Cash over the limit',String(e.flags.length),'alert',e.flags.length?`${money(e.blocked,true)} not allowed`:`No cash over ₹${limit.toLocaleString('en-IN')} to one payee in a day`,e.flags.length>0)}</div>
   ${e.flags.length?`<div class="review-strip tax-warning">${icon('alert',18)}<div><b>Cash over ₹${limit.toLocaleString('en-IN')} to one payee in a day is not allowed as an expense.</b><p>${e.flags.map(g=>`${fmtDate(g.date)}: ${money(g.amount)} to ${label(g.transactions[0])}`).join('; ')}. Section 40A(3) of the 1961 Act; confirm the 2025-Act rule with your CA. Pay by bank, UPI or card instead.</p></div></div>`:''}
   ${found.length?`<div class="card tax-found-card" id="tax-exp-found"><div class="table-toolbar"><div><h2>Tagged as business expenses</h2><p class="sub">Payments you tagged “Business expense” in Transactions. Accept the suggested head and share, change them, or say it’s not one.</p></div>${btn(`Accept all ${found.length}`,{variant:'primary',id:'tax-exp-accept-all'})}</div>
    ${found.map(f=>`<div class="report-line tax-found"><span>${fmtDate(f.transaction.date)} · ${label(f.transaction)} <small class="sub">${esc(headLabel(f.head))} · ${pct(f.pct)}${f.from==='payee'?' · as before for this payee':''}</small></span><span class="tax-line-actions"><b>${money(-f.transaction.amount)}</b>${btn('Accept',{variant:'primary',data:{'exp-accept':f.transaction.id}})}${btn('Change',{data:{'exp-edit':f.transaction.id}})}${btn('Not this',{data:{'exp-skip':f.transaction.id}})}</span></div>`).join('')}</div>`:''}
   <div class="card tax-invoices tax-expenses" id="tax-expenses"><div class="table-toolbar"><div><h2>Business expenses</h2><p class="sub">${esc(rulesFor(year).yearLabel)}. The share of each payment that is a cost of your work. Laptops and furniture are assets, depreciated instead.</p></div></div>
    ${e.heads.length?`<div class="tax-exp-heads">${e.heads.map(h=>line(`${esc(h.label)} <small class="sub">${h.transferFees?`transfer fees from Receipts${h.count?` + ${h.count} payment${h.count===1?'':'s'}`:''}`:`${h.count} payment${h.count===1?'':'s'}`}${h.gst?` · ${h.gst} with GST invoice`:''}</small>`,money(h.allowable))).join('')}${line('<b>Allowable</b>',`<b>${money(e.total)}</b>`,'total')}</div>`:''}
    ${e.rows.length?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Payee and head</th><th class="amount tax-sec">Paid</th><th class="amount">Share</th><th class="tax-sec">Paid by</th><th class="amount">Allowable</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="tax-inv-list">${items}</div>`:'<p class="insight">No business expenses yet for this year. Tag payments “Business expense” in Transactions, or find one below.</p>'}
    ${expenseForm?expenseFormHtml():`<div class="settings-body tax-exp-search"><h3>Add a payment</h3>${field('Search this year’s payments',input({type:'search',id:'tax-exp-q',autocomplete:'off',placeholder:'e.g. broadband, github, ca fees',value:expenseQuery}))}
     <div id="tax-exp-matches">${expenseMatches(year)}</div></div>`}</div>`;
 }
 // Assets: what you bought for work, depreciated by block on the written-down value.
 const blockLabel=Object.fromEntries(assetBlocks.map(b=>[b.id,b.label]));
 function assetFormHtml(year){
  const v=assetForm.values,st=getState(),taken=assetPayments(st);taken.delete(v.transactionId);
  const buys=st.transactions.filter(t=>t.amount<=-500000&&t.date>=`${year}-04-01`&&t.date<=`${year+1}-03-31`&&!taken.has(t.id)).sort((a,b)=>a.amount-b.amount).slice(0,60);
  return `<form class="settings-body tax-pay-form" id="tax-asset-form" novalidate><h3>${assetForm.id?`Edit ${esc(v.name||'asset')}`:'Add an asset'}</h3><div class="form-grid">
   ${field('Bought with',select({name:'transactionId'},options([{value:'',label:'Not from your bank'},...buys.map(t=>({value:t.id,label:`${fmtDate(t.date)} · ${transactionLabel(t,st.titleRules||[]).title} · ${money(-t.amount)}`})),...addTo(st)],v.transactionId||'')))}
   ${field('What it is',input({type:'text',name:'name',maxlength:120,autocomplete:'off',required:true,value:v.name||'',placeholder:'e.g. MacBook Pro 14'}))}
   ${field('Block',select({name:'block'},options(assetBlocks.map(b=>({value:b.id,label:`${b.label} · ${rulesFor(year).depreciation[b.id]}%`})),v.block||'computers')))}
   ${field('Cost (₹)',input({type:'text',name:'cost',inputmode:'decimal',autocomplete:'off',required:true,value:show(v.costPaise,100)}))}${field('<span>Put to use on <small class="sub">half rate if under 180 days</small></span>',input({type:'date',name:'putToUseOn',required:true,value:v.putToUseOn||''}))}
   ${field('<span>Business share (%) <small class="sub">your real use</small></span>',input({type:'text',name:'pct',inputmode:'numeric',autocomplete:'off',required:true,value:String(v.businessPct??100)}))}
   ${field('<span>Sold or given away on <small class="sub">optional</small></span>',input({type:'date',name:'disposedOn',value:v.disposedOn||''}))}${field('<span>Sale price (₹) <small class="sub">optional</small></span>',input({type:'text',name:'sale',inputmode:'decimal',autocomplete:'off',value:show(v.salePaise,100)}))}</div>
   <div class="tax-actions">${btn(assetForm.id?'Save asset':'Add asset',{variant:'primary',type:'submit',id:'tax-asset-save'})}${btn('Cancel',{type:'button',id:'tax-asset-cancel'})}</div></form>`;
 }
 function assetsView(year){
  const st=getState(),d=depreciationSchedule(st,{year}),r=rulesFor(year),w=st.taxProfile?.openingWdv||{},list=[...(st.assets||[])].sort((a,b)=>a.putToUseOn<b.putToUseOn?1:-1);
  const half=list.filter(a=>a.putToUseOn>=`${year}-04-01`&&a.putToUseOn<=`${year+1}-03-31`&&daysInUse(a.putToUseOn,year)<r.depreciation.halfRateUnderDays);
  const status=a=>a.disposedOn?`<span class="pill">Sold ${fmtDate(a.disposedOn)}</span>`:a.putToUseOn<`${year}-04-01`?'<span class="pill">In opening WDV</span>':half.includes(a)?`<span class="pill review">${icon('alert',11)} Half rate this year</span>`:'<span class="pill ok">Full rate</span>';
  const actions=a=>`<span class="tax-line-actions">${btn('Edit',{data:{'asset-edit':a.id}})}${btn(icon('trash',13),{data:{'asset-remove':a.id},attrs:{'aria-label':`Remove ${a.name}`}})}</span>`;
  const rows=list.map(a=>`<tr><td>${esc(a.name)}<br><small class="sub">${esc(blockLabel[a.block])}</small></td><td class="tax-sec">${fmtDate(a.putToUseOn)}</td><td class="amount tax-sec">${money(a.costPaise)}</td><td class="amount">${a.businessPct}%</td><td>${status(a)}</td><td>${actions(a)}</td></tr>`).join('');
  const items=list.map(a=>`<div class="tax-inv-item"><div class="tax-inv-top"><span><b>${esc(a.name)}</b> <small class="sub">${fmtDate(a.putToUseOn)}</small></span><b>${money(businessCost(a))}</b></div><div class="tax-inv-meta">${status(a)}<small class="sub">${esc(blockLabel[a.block])} · ${a.businessPct}% of ${money(a.costPaise)}</small></div>${actions(a)}</div>`).join('');
  const block=b=>`<div class="tax-block"><div class="report-label">${esc(b.label)} · ${b.rate}%</div>${line('Opening WDV',money(b.opening))}${b.additions?line(`Added this year${b.halfAdditions?` <small class="sub">${money(b.halfAdditions)} at half rate (under ${r.depreciation.halfRateUnderDays} days)</small>`:''}`,money(b.additions)):''}
   ${b.sales?line('Less sale proceeds','−'+money(b.sales)):''}${line(`<b>Depreciation</b> <small class="sub">${b.rate}%${b.halfAdditions?` and ${b.rate/2}%`:''}</small>`,`<b>${money(b.depreciation)}</b>`,'subtotal')}${line('Closing WDV <small class="sub">next year’s opening</small>',money(b.closing))}
   ${b.gain?`<p class="insight">${icon('alert',12)} Sales exceed the block by ${money(b.gain)}: a short-term capital gain, not depreciation. Ask your CA.</p>`:''}
   ${b.ceased?`<p class="insight" data-block-ceased="${b.id}">${icon('alert',12)} Every asset in this block was sold by 31 March, so the block ceases: no depreciation${b.loss?`, and the ${money(b.loss)} left is a short-term capital loss`:''}. This assumes the opening WDV was only the assets listed here. Ask your CA.</p>`:''}</div>`;
  return `<div class="metrics">${metric('Depreciation this year',money(d.total,true),'leaf',`Section ${esc(r.sections.depreciation.old)} / ${esc(r.sections.depreciation.new)} (unconfirmed)`)}${metric('Assets',String(list.length),'folder',`${list.filter(a=>!a.disposedOn).length} in use`)}
    ${metric('Closing WDV',money(d.closing,true),'wallet','Carried to next year')}${metric('At half rate',String(half.length),'calendar',half.length?half.map(a=>esc(a.name)).join(', '):`Put to use ${r.depreciation.halfRateUnderDays}+ days before 31 March`,half.length>0)}</div>
   <div class="card tax-depreciation" id="tax-depreciation"><div class="card-head"><div><h2>Depreciation by block</h2><p class="sub">${esc(r.yearLabel)}. Written-down value: each block’s opening value plus this year’s business share of purchases, less sales.</p></div></div>
    ${d.blocks.length?d.blocks.map(block).join(''):'<p class="insight">No assets or opening values yet.</p>'}
    <form class="settings-body tax-pay-form" id="tax-wdv-form" novalidate><h3>Opening WDV on 1 April ${year} <small class="sub">from last year’s return or your CA</small></h3><div class="form-grid">${assetBlocks.map(b=>field(`${esc(b.label)} (₹)`,input({type:'text',name:b.id,inputmode:'decimal',autocomplete:'off',value:show(w[b.id],100)}))).join('')}</div>
    <div class="tax-actions">${btn('Save opening values',{variant:'primary',type:'submit',id:'tax-wdv-save'})}</div></form></div>
   <div class="card tax-invoices tax-assets" id="tax-assets"><div class="table-toolbar"><div><h2>Assets</h2><p class="sub">Laptops, monitors, furniture and other things that last. A purchase linked here is depreciated, never also counted as an expense.</p></div>${assetForm?'':btn(`${icon('plus',13)} Add an asset`,{variant:'primary',id:'tax-asset-new'})}</div>
    ${list.length?`<div class="table-wrap"><table><thead><tr><th>Asset</th><th class="tax-sec">Put to use</th><th class="amount tax-sec">Cost</th><th class="amount">Business</th><th>This year</th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="tax-inv-list">${items}</div>`:'<p class="insight">No assets yet.</p>'}
    ${assetForm?assetFormHtml(year):''}</div>`;
 }
 function receiptsView(year){return `${remitMetrics(year)}${unmatchedCard(year)}${remitCard(year)}`;}
 function pageTabs(){return `<div class="tax-tabs tax-page-tabs" role="tablist" aria-label="Tax page">${[['estimate','Estimate'],['income','Income'],['receipts','Receipts'],['expenses','Expenses'],['assets','Assets']].map(([k,label])=>`<button type="button" role="tab" id="tax-view-${k}" aria-selected="${view===k}" tabindex="${view===k?0:-1}" data-tax-view="${k}">${label}</button>`).join('')}</div>`;}
 // After 31 March: the year on the page has ended. Offer the next one when Ledger has its rules; until then, stay.
 function turnBanner(year){
  const t=yearTurn(year,today());if(!t)return '';
  const label=y=>`${y}-${String(y+1).slice(2)}`,ended=`Tax year ${label(t.ended)} ended on 31 March ${t.ended+1}.`,due=`Pay any tax still due for it as self-assessment tax and record it below, then send your CA the files on this page.`;
  return `<div class="review-strip tax-turn" id="tax-turn">${icon('calendar',18)}<div><b>${ended}</b><p>${t.next?`${due} When you are ready, start ${label(t.next)}: your hours, rate and exchange rate carry over, and assets start from this year’s closing values.`
   :`Ledger does not have the rules for ${label(t.ended+1)} yet, so this page stays on ${label(t.ended)}. ${due}`}</p>${t.next?`<div class="tax-actions">${btn(`Start ${label(t.next)}`,{variant:'primary',id:'tax-start-year',data:{year:String(t.next)}})}</div>`:''}</div></div>`;
 }
 function page(){
  const p=profile(),year=profileYear(p,today());
  return `<div class="tax-page"><div class="review-strip tax-disclaimer">${icon('alert',18)}<div><b>Estimates, not tax advice.</b><p>These figures follow ${esc(year?rulesFor(year).act:'the Income-tax Act')} as entered in Ledger. A CA has not confirmed them yet, so check with your CA before you pay or file. <span class="pill review">Unverified rules</span></p></div></div>
   ${turnBanner(year)}${year===null?'':pageTabs()}${year!==null&&view==='income'?incomeView(year):year!==null&&view==='receipts'?receiptsView(year):year!==null&&view==='expenses'?expensesView(year):year!==null&&view==='assets'?assetsView(year):`${year===null?'':assumptions(p,year)}<div id="tax-results">${results()}</div>${year===null?'':paymentsCard(year)}<div id="tax-months-wrap">${year===null?'':monthsBlock()}</div>${year===null?'':exportsCard(year)}`}</div>`;
 }
 // Typing refreshes the results without redrawing the form, so the field keeps focus.
 function refresh(){const r=$('#tax-results');if(!r)return;const focus=document.activeElement?.dataset?.tax,at=document.activeElement?.selectionStart;r.innerHTML=results();bindResults();const m=$('#tax-months-wrap');if(m)m.innerHTML=monthsBlock();
  if(focus){const el=r.querySelector(`[data-tax="${focus}"]`);if(el){el.focus();try{el.setSelectionRange(at,at)}catch{}}}
  const d=dirty();for(const id of ['#tax-save','#tax-discard'])if($(id))$(id).disabled=!d||busy;if($('#tax-status'))$('#tax-status').textContent=d?'Unsaved changes':'';}
 function set(path,value){
  const next=structuredClone(profile()),keys=path.split('.');let o=next;
  for(const k of keys.slice(0,-1))o=o[k]??={};
  if(value===undefined)delete o[keys.at(-1)];else o[keys.at(-1)]=value;
  if(next.scenario?.raise&&!Object.keys(next.scenario.raise).length)delete next.scenario.raise;
  draft=next;
 }
 function onInput(el){
  const path=el.dataset.tax;let value;
  if(el.dataset.scale){value=parse(el.value,Number(el.dataset.scale));const bad=value===null;el.setAttribute('aria-invalid',String(bad));if(bad)return;}
  else value=el.value||undefined;
  set(path,value);refresh();
 }
 function bindInputs(root){root.querySelectorAll('[data-tax]').forEach(el=>{el.oninput=()=>onInput(el);if(el.tagName==='SELECT'||el.type==='date'||el.type==='month')el.onchange=()=>onInput(el);});}
 function bindResults(){
  const r=$('#tax-results');if(!r)return;bindInputs(r);
  const tabs=[...r.querySelectorAll('[data-tax-tab]')];
  tabs.forEach((el,i)=>{el.onclick=()=>{tab=el.dataset.taxTab;refresh();$(`#tax-tab-${tab}`)?.focus();};
   el.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const j=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tab=tabs[j].dataset.taxTab;refresh();$(`#tax-tab-${tab}`)?.focus();};});
  r.querySelectorAll('[data-tax-file]').forEach(el=>el.onclick=()=>{set('regime',el.dataset.taxFile);refresh();});
  // Copies the tagged amounts into the old-regime deductions (unsaved until Save) and shows that tab.
  r.querySelector('#tax-use-deductions')?.addEventListener('click',()=>{const year=profileYear(profile(),today()),found=deductionSuggestions(getState(),{year}),now=profile().oldRegime||{};for(const [k,v] of Object.entries(found))if(v>(now[k]||0))set('oldRegime.'+k,v);tab='old';refresh();$('#tax-tab-old')?.focus();toast('Deductions copied to the Old regime tab. Save to keep them.');});
 }
 async function submit(e){
  e?.preventDefault();if(!dirty()||busy||!save)return;busy=true;
  const s=getState(),before=s.taxProfile,year=profileYear(profile(),today());
  s.taxProfile={...structuredClone(draft),...(year?{year}:{})};for(const k of dismissed){delete s.taxProfile[k];if(before?.[k]!==undefined)s.taxProfile[k]=before[k];}
  try{if(await save('Tax assumptions updated')){draft=null;render();toast('Tax assumptions saved');}else if(getState().taxProfile===s.taxProfile){if(before===undefined)delete getState().taxProfile;else getState().taxProfile=before;}}
  finally{busy=false;refresh();}
 }
 // Payments are saved as soon as you record, edit or remove one. A failed save puts the ledger back (see save()).
 async function store(change,action,message,onSaved){
  if(busy||!save)return;busy=true;
  try{change(getState());if(await save(action)){editing=null;invoiceForm=null;remitForm=null;expenseForm=null;assetForm=null;pdfForm=null;onSaved?.();toast(message);}render();}finally{busy=false;}
 }
 function bindPayments(){
  const card=$('#tax-payments');if(!card)return;const year=profileYear(profile(),today());
  const redraw=()=>{card.outerHTML=paymentsCard(year);bindPayments();};
  card.querySelectorAll('[data-pay-record]').forEach(el=>el.onclick=()=>{const f=paymentSuggestions(getState(),{year}).find(x=>x.transaction.id===el.dataset.payRecord);if(!f)return;
   store(st=>{st.taxPayments=[...(st.taxPayments||[]),{id:crypto.randomUUID(),paidOn:f.paidOn,amountPaise:f.amountPaise,kind:f.kind,...(f.forYear!==undefined?{forYear:f.forYear}:{}),transactionId:f.transaction.id}];},'Tax payment recorded',`Recorded ${money(f.amountPaise)} paid on ${fmtDate(f.paidOn)}`);});
  card.querySelectorAll('[data-pay-skip]').forEach(el=>el.onclick=()=>store(st=>{const p=st.taxProfile||{};st.taxProfile={...p,notPayments:[...(p.notPayments||[]),el.dataset.paySkip]};},'Not a tax payment','No longer suggested as a tax payment'));
  card.querySelectorAll('[data-pay-remove]').forEach(el=>el.onclick=()=>store(st=>{st.taxPayments=(st.taxPayments||[]).filter(p=>p.id!==el.dataset.payRemove);},'Tax payment removed','Payment removed. Undo with Ctrl+Z.'));
  card.querySelectorAll('[data-pay-edit]').forEach(el=>el.onclick=()=>{editing=el.dataset.payEdit;redraw();$('#tax-pay-form [name="paidOn"]')?.focus();});
  const cancel=$('#tax-pay-cancel');if(cancel)cancel.onclick=()=>{editing=null;redraw();};
  const form=$('#tax-pay-form');if(!form)return;
  form.onsubmit=e=>{
   e.preventDefault();const v=Object.fromEntries(new FormData(form)),bad=(name,message)=>{const el=form.querySelector(`[name="${name}"]`);el.setAttribute('aria-invalid','true');el.focus();toast(message);};
   form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
   // Advance tax is paid inside the year; self-assessment tax for a year can be paid up to a year after it ends.
   const self=v.kind==='self-assessment',forYear=self&&v.forYear?Number(v.forYear):year;
   if(!v.paidOn||v.paidOn<`${forYear}-04-01`||v.paidOn>(self?`${forYear+2}-03-31`:`${year+1}-03-31`))return bad('paidOn',self?`Enter a date between 1 April ${forYear} and 31 March ${forYear+2}.`:`Enter a date between 1 April ${year} and 31 March ${year+1}. Self-assessment tax can be paid later.`);
   const amount=parse(v.amount,100);if(!amount)return bad('amount','Enter the amount paid, above zero.');
   const ref=String(v.challanRef||'').trim();if(ref&&(!/^[A-Za-z0-9-]{1,40}$/.test(ref)||/[A-Z]{5}[0-9]{4}[A-Z]/i.test(ref)))return bad('challanRef','Use up to 40 letters, digits or dashes for the challan reference, and never your PAN.');
   const old=editing&&(getState().taxPayments||[]).find(p=>p.id===editing);
   // Not in your bank yet: the payment becomes a typed-in one (category Taxes), linked to this record.
   const account=!old?.transactionId&&newIn(v.addTo),added=account?newByHand(getState(),{accountId:account,amount:-amount,date:v.paidOn,payee:self?'Self-assessment tax':'Advance tax',category:'Taxes',kind:'expense',...(ref?{note:`Challan ${ref}`}:{})}):null;
   const payment={id:old?.id||crypto.randomUUID(),paidOn:v.paidOn,amountPaise:amount,kind:self?'self-assessment':'advance',...(self?{forYear}:{}),...(ref?{challanRef:ref}:{}),...(added?{transactionId:added.id}:old?.transactionId?{transactionId:old.transactionId}:{})};
   store(st=>{st.taxPayments=[...(st.taxPayments||[]).filter(p=>p.id!==payment.id),payment];if(added)st.transactions.push(added);},old?'Tax payment updated':'Tax payment recorded',old?'Payment updated':`Recorded ${money(amount)} paid on ${fmtDate(v.paidOn)}${added?', and added it to Transactions':''}`);
  };
 }
 function bindView(){
  document.querySelectorAll('[data-tax-view]').forEach(el=>el.onclick=async()=>{if(view===el.dataset.taxView)return;
   // Whether a FIRC copy can be stored depends on the server's file encryption; ask once, before the tab is drawn.
   if(el.dataset.taxView==='receipts'&&fileStatus===null&&api)fileStatus=await api('/api/files/status').catch(()=>({keyConfigured:false}));
   view=el.dataset.taxView;invoiceForm=null;remitForm=null;expenseForm=null;assetForm=null;pdfForm=null;render();$(`#tax-view-${view}`)?.focus();});
  const tabs=[...document.querySelectorAll('.tax-page-tabs [data-tax-view]')];
  tabs.forEach((el,i)=>el.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();tabs[e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length].click();});
 }
 const isDay=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')&&!Number.isNaN(Date.parse(v+'T00:00:00Z'));
 const nextMonth=m=>{const y=+m.slice(0,4),n=+m.slice(5,7);return n===12?`${y+1}-01`:`${y}-${String(n+1).padStart(2,'0')}`;};
 function refuse(form,name,message){const el=form.querySelector(`[name="${name}"]`);el?.setAttribute('aria-invalid','true');el?.focus();toast(message);}
 function bindIncome(){
  const year=profileYear(profile(),today()),st=()=>getState();
  document.querySelectorAll('[data-rate-remove]').forEach(el=>el.onclick=()=>store(s=>{s.rates=(s.rates||[]).filter(r=>r.id!==el.dataset.rateRemove);},'Hourly rate removed','Rate removed. Undo with Ctrl+Z.'));
  const rateForm=$('#tax-rate-form');
  if(rateForm)rateForm.onsubmit=e=>{
   e.preventDefault();rateForm.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));const v=Object.fromEntries(new FormData(rateForm));
   if(!isDay(v.effectiveFrom))return refuse(rateForm,'effectiveFrom','Enter the date the rate starts.');
   const cents=parse(v.rate,100);if(!cents||cents>1e7)return refuse(rateForm,'rate','Enter the hourly rate in dollars, above zero.');
   const note=String(v.note||'').trim();if(/[A-Z]{5}[0-9]{4}[A-Z]/i.test(note))return refuse(rateForm,'note','A note can’t hold a PAN.');
   if((st().rates||[]).some(r=>r.effectiveFrom===v.effectiveFrom))return refuse(rateForm,'effectiveFrom',`A rate already starts on ${fmtDate(v.effectiveFrom)}. Remove it first.`);
   const rate={id:crypto.randomUUID(),effectiveFrom:v.effectiveFrom,centsPerHour:cents,...(note?{note}:{})};let moved=false;
   store(s=>{
    // The first rate you add brings over the rate (and raise) from your assumptions, so nothing is lost.
    if(!s.rates?.length){const sc=s.taxProfile?.scenario||{},from=[];if(sc.centsPerHour)from.push({id:crypto.randomUUID(),effectiveFrom:`${year}-04-01`,centsPerHour:sc.centsPerHour,note:'From your assumptions'});
     if(sc.raise?.centsPerHour&&sc.raise.from)from.push({id:crypto.randomUUID(),effectiveFrom:sc.raise.from,centsPerHour:sc.raise.centsPerHour,note:'From your assumptions'});
     s.rates=from.filter(r=>r.effectiveFrom!==rate.effectiveFrom);if(sc.centsPerHour||sc.raise){const {centsPerHour,raise,...rest}=sc;s.taxProfile={...s.taxProfile,scenario:rest};moved=true;}}
    s.rates=[...(s.rates||[]),rate];
   },'Hourly rate added',`${rateLabel(cents)} from ${fmtDate(v.effectiveFrom)}`,()=>{if(moved&&draft?.scenario){delete draft.scenario.centsPerHour;delete draft.scenario.raise;}});
  };
  const find=id=>(st().invoices||[]).find(v=>v.id===id);
  const open=values=>{invoiceForm=values;pdfForm=null;render();$('#tax-inv-form [name="period"]')?.focus();};
  $('#tax-inv-new')?.addEventListener('click',()=>{pdfForm=null;const last=[...(st().invoices||[])].sort((a,b)=>a.period<b.period?1:-1)[0];open({values:invoiceDraft(st(),{period:last?nextMonth(last.period):today().slice(0,7),today:today()})});});
  document.querySelectorAll('[data-inv-edit]').forEach(el=>el.onclick=()=>{pdfForm=null;const v=find(el.dataset.invEdit);if(v)open({id:v.id,values:{...v}});});
  document.querySelectorAll('[data-inv-paid]').forEach(el=>el.onclick=()=>{const v=find(el.dataset.invPaid);if(v)open({id:v.id,values:{...v,status:'paid',paidOn:today()>v.issuedOn?today():v.issuedOn,paidCents:v.amountCents}});});
  document.querySelectorAll('[data-inv-sent]').forEach(el=>el.onclick=()=>{const v=find(el.dataset.invSent);if(v)store(s=>{s.invoices=s.invoices.map(x=>x.id===v.id?{...x,status:'sent'}:x);},'Invoice sent',`Invoice ${v.number} marked as sent`);});
  document.querySelectorAll('[data-inv-remove]').forEach(el=>el.onclick=()=>{const v=find(el.dataset.invRemove);if(v)store(s=>{s.invoices=s.invoices.filter(x=>x.id!==v.id);},'Invoice removed',`Invoice ${v.number} removed. Undo with Ctrl+Z.`);});
  document.querySelectorAll('[data-inv-pdf]').forEach(el=>el.onclick=async()=>{if(fileStatus===null&&api)fileStatus=await api('/api/files/status').catch(()=>({keyConfigured:false}));invoiceForm=null;pdfForm={id:el.dataset.invPdf};render();$('#tax-pdf-form [name="fromName"]')?.focus();});
  const pdf=$('#tax-pdf-form');
  if(pdf){
   $('#tax-pdf-cancel').onclick=()=>{pdfForm=null;render();};
   pdf.onsubmit=async e=>{e.preventDefault();if(busy)return;pdf.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
    const v=find(pdfForm.id),d=Object.fromEntries(new FormData(pdf)),gstin=String(d.gstin||'').trim().toUpperCase();if(!v)return;
    if(gstin&&!gstinPattern.test(gstin))return refuse(pdf,'gstin','A GSTIN is 15 characters, like 29ABCDE1234F1Z5. Leave it empty to leave it off.');
    const invoicing={};for(const k of ['fromName','fromAddress','clientName','clientAddress','lutArn']){const t=String(d[k]||'').trim();if(/[A-Z]{5}[0-9]{4}[A-Z]/i.test(t))return refuse(pdf,k,'Keep PAN and GSTIN out of these: type the GSTIN in its own field.');if(t)invoicing[k]=t;}
    const bytes=invoicePdf(v,{profile:invoicing,gstin}),name=invoiceFileName(v);download?.(bytes,name,'application/pdf');
    // A copy uploaded for a save that then failed is reused when the PDF is the same, so a retry stores nothing twice.
    const same=pdfForm.uploaded&&pdfForm.uploaded.bytes.length===bytes.length&&pdfForm.uploaded.bytes.every((b,i)=>b===bytes[i]);
    let fileId;if(d.keep){busy=true;try{fileId=same?pdfForm.uploaded.id:crypto.randomUUID();const body=new FormData();body.append('file',new File([bytes],name,{type:'application/pdf'}));body.append('id',fileId);await api('/api/files',{method:'POST',body});pdfForm.uploaded={id:fileId,bytes};}
     catch(err){fileId=undefined;toast(err.message||'The copy could not be stored.');}finally{busy=false;}}
    store(s=>{const t=s.taxProfile||{};s.taxProfile={...t};if(Object.keys(invoicing).length)s.taxProfile.invoicing=invoicing;else delete s.taxProfile.invoicing;if(fileId)s.invoices=s.invoices.map(x=>x.id===v.id?{...x,pdfFileId:fileId}:x);},
     fileId?'Invoice PDF kept':'Invoice details saved',fileId?`${name} downloaded; a copy is kept with the invoice`:`${name} downloaded`);};
  }
  const form=$('#tax-inv-form');if(!form)return;
  const f=name=>form.querySelector(`[name="${name}"]`),amount=()=>{const h=parse(f('hours').value,100),r=parse(f('rate').value,100);$('#tax-inv-amount').innerHTML=`Amount: <b>${h&&r?usd(invoiceAmount(h,r)):'—'}</b>`;};
  f('rate').addEventListener('input',()=>{form.dataset.rateEdited='1';amount();});f('hours').addEventListener('input',amount);f('dueOn').addEventListener('input',()=>{form.dataset.dueEdited='1';});
  // A new month takes the rate in force on its 1st, unless you typed a rate yourself.
  const both=(el,fn)=>{el.addEventListener('input',fn);el.addEventListener('change',fn);};
  both(f('period'),()=>{if(form.dataset.rateEdited||!/^\d{4}-\d{2}$/.test(f('period').value))return;const r=rateOn(effectiveRates(st()),f('period').value+'-01');if(r){f('rate').value=show(r,100);amount();}});
  both(f('issuedOn'),()=>{if(!form.dataset.dueEdited&&isDay(f('issuedOn').value))f('dueOn').value=addDays(f('issuedOn').value,paymentTermDays);});
  both(f('status'),()=>{const paid=f('status').value==='paid';form.querySelectorAll('.tax-inv-paid').forEach(el=>el.hidden=!paid);if(paid&&!f('paidOn').value)f('paidOn').value=today();});
  $('#tax-inv-cancel').onclick=()=>{invoiceForm=null;render();};
  form.onsubmit=e=>{
   e.preventDefault();form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));const v=Object.fromEntries(new FormData(form)),id=invoiceForm.id||crypto.randomUUID();
   if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(v.period||''))return refuse(form,'period','Choose the month the invoice is for.');
   const number=String(v.number||'').trim();if(!/^[A-Za-z0-9/-]{1,30}$/.test(number))return refuse(form,'number','Use up to 30 letters, digits, dashes or slashes for the invoice number.');
   if((st().invoices||[]).some(x=>x.id!==id&&x.number.toLowerCase()===number.toLowerCase()))return refuse(form,'number',`Invoice number ${number} is already used.`);
   const hours=parse(v.hours,100);if(!hours||hours>74400)return refuse(form,'hours','Enter the hours worked, above zero.');
   const rate=parse(v.rate,100);if(!rate||rate>1e7)return refuse(form,'rate','Enter the hourly rate in dollars, above zero.');
   if(!isDay(v.issuedOn))return refuse(form,'issuedOn','Enter the date the invoice was issued.');
   if(!isDay(v.dueOn)||v.dueOn<v.issuedOn)return refuse(form,'dueOn','The due date can’t be before the issue date.');
   const paid=v.status==='paid',received=paid?parse(v.paid,100):undefined;
   if(paid&&(!isDay(v.paidOn)||v.paidOn<v.issuedOn))return refuse(form,'paidOn','Enter the date it was paid, on or after the issue date.');
   if(paid&&received===null)return refuse(form,'paid','Enter the amount received in dollars, or leave it empty for the full amount.');
   const services=String(v.services||'').trim();if(/[A-Z]{5}[0-9]{4}[A-Z]/i.test(services))return refuse(form,'services','Services can’t hold a PAN.');
   const invoice={id,number,period:v.period,hours,centsPerHour:rate,amountCents:invoiceAmount(hours,rate),issuedOn:v.issuedOn,dueOn:v.dueOn,status:['draft','sent','paid'].includes(v.status)?v.status:'draft',
    ...(paid?{paidOn:v.paidOn,...(received?{paidCents:received}:{})}:{}),...(services?{services}:{}),...(find(id)?.pdfFileId?{pdfFileId:find(id).pdfFileId}:{})};
   store(s=>{s.invoices=[...(s.invoices||[]).filter(x=>x.id!==id),invoice];},invoiceForm.id?'Invoice updated':'Invoice added',invoiceForm.id?`Invoice ${number} saved`:`Invoice ${number} added`);
  };
 }
 function bindReceipts(){
  const year=profileYear(profile(),today()),st=()=>getState(),find=id=>(st().remittances||[]).find(r=>r.id===id);
  const open=values=>{remitForm=values;render();$('#tax-remit-form [name="kind"]')?.focus();};
  $('#tax-remit-new')?.addEventListener('click',()=>open({values:{kind:'client',creditedOn:today()<`${year+1}-03-31`?today():`${year+1}-03-31`,rateE4:st().taxProfile?.scenario?.rateE4}}));
  document.querySelectorAll('[data-remit-match]').forEach(el=>el.onclick=()=>{const t=st().transactions.find(x=>x.id===el.dataset.remitMatch);if(t)open({values:{kind:el.dataset.remitKind,creditedOn:t.date,inrPaise:t.amount,transactionId:t.id,rateE4:st().taxProfile?.scenario?.rateE4}});});
  document.querySelectorAll('[data-remit-skip]').forEach(el=>el.onclick=()=>store(s=>{const p=s.taxProfile||{};s.taxProfile={...p,notRemittances:[...(p.notRemittances||[]),el.dataset.remitSkip]};},'Not a transfer from abroad','No longer listed as a credit to match'));
  document.querySelectorAll('[data-remit-edit]').forEach(el=>el.onclick=()=>{const r=find(el.dataset.remitEdit);if(r)open({id:r.id,values:structuredClone(r)});});
  document.querySelectorAll('[data-remit-remove]').forEach(el=>el.onclick=()=>store(s=>{s.remittances=(s.remittances||[]).filter(r=>r.id!==el.dataset.remitRemove);},'Transfer from abroad removed','Transfer removed. Undo with Ctrl+Z.'));
  const form=$('#tax-remit-form');if(!form)return;
  const f=name=>form.querySelector(`[name="${name}"]`);
  // Read the form as stored integers, for the live rate check and for saving.
  const values=()=>{const v=Object.fromEntries(new FormData(form));return {kind:v.kind==='own'?'own':'client',sentOn:v.sentOn||undefined,creditedOn:v.creditedOn,usdCents:parse(v.usd,100),rateE4:parse(v.rate,10000),feeAmount:parse(v.fee||'',100)??undefined,feeCurrency:v.feeCurrency==='INR'?'INR':'USD',inrPaise:parse(v.inr,100),transactionId:v.transactionId||undefined,fircRef:String(v.fircRef||'').trim()||undefined,invoiceIds:new FormData(form).getAll('invoiceIds')};};
  const check=()=>{const v=values();$('#tax-remit-check').innerHTML=remitCheckLine({...v,usdCents:v.usdCents||0,rateE4:v.rateE4||0,inrPaise:v.inrPaise||0});};
  form.addEventListener('input',check);form.addEventListener('change',check);
  f('kind').addEventListener('change',()=>{form.querySelector('.tax-remit-invoices').hidden=f('kind').value==='own';});
  // Choosing a bank credit fills in the rupees credited and its date, unless you typed them.
  f('transactionId').addEventListener('change',()=>{const t=st().transactions.find(x=>x.id===f('transactionId').value);if(!t)return;if(!f('inr').value)f('inr').value=show(t.amount,100);if(!f('creditedOn').value)f('creditedOn').value=t.date;check();});
  $('#tax-remit-cancel').onclick=()=>{remitForm=null;render();};
  form.onsubmit=async e=>{
   e.preventDefault();if(busy)return;form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));const v=values(),id=remitForm.id||crypto.randomUUID(),old=remitForm.id&&find(remitForm.id);
   if(!isDay(v.creditedOn)||v.creditedOn<`${year}-04-01`||v.creditedOn>`${year+1}-03-31`)return refuse(form,'creditedOn',`Enter the date it reached your bank, between 1 April ${year} and 31 March ${year+1}.`);
   if(v.sentOn&&(!isDay(v.sentOn)||v.sentOn>v.creditedOn))return refuse(form,'sentOn','The date sent can’t be after the date credited.');
   if(!v.usdCents||v.usdCents>1e12)return refuse(form,'usd','Enter the dollars sent, above zero.');
   if(!v.rateE4||v.rateE4>1e7)return refuse(form,'rate','Enter the rupees you got per dollar, for example 95.12.');
   if(v.feeAmount===null||(v.feeCurrency==='USD'&&(v.feeAmount||0)>=v.usdCents))return refuse(form,'fee','Enter the fee as a number, less than the dollars sent, or leave it empty.');
   if(!v.inrPaise)return refuse(form,'inr','Enter the rupees credited to your bank, above zero.');
   if(v.fircRef&&(!/^[A-Za-z0-9/-]{1,60}$/.test(v.fircRef)||/[A-Z]{5}[0-9]{4}[A-Z]/i.test(v.fircRef)))return refuse(form,'fircRef','Use up to 60 letters, digits, dashes or slashes for the FIRC reference, and never your PAN.');
   // A copy uploaded for a save that then failed stays on the form (below), so a retry reuses it instead of storing another.
   const upload=f('firc')?.files?.[0];let fircFileId=remitForm.values.fircFileId;
   if(upload){
    if(!/\.(pdf|jpe?g|png|webp)$/i.test(upload.name))return refuse(form,'firc','Attach the FIRC as a PDF or a photo (JPG, PNG or WebP).');
    busy=true;try{const fileId=crypto.randomUUID(),body=new FormData();body.append('file',upload,upload.name);body.append('id',fileId);await api('/api/files',{method:'POST',body});fircFileId=fileId;}
    catch(err){toast(err.message||'The FIRC copy could not be stored.');return;}finally{busy=false;}
   }
   const remittance={id,kind:v.kind,...(v.sentOn?{sentOn:v.sentOn}:{}),creditedOn:v.creditedOn,usdCents:v.usdCents,...(v.feeAmount?{feeAmount:v.feeAmount,feeCurrency:v.feeCurrency}:{}),rateE4:v.rateE4,inrPaise:v.inrPaise,
    ...(v.kind==='client'&&v.invoiceIds.length?{invoiceIds:v.invoiceIds}:{}),...(v.fircRef?{fircRef:v.fircRef}:{}),...(fircFileId?{fircFileId}:{}),...(v.transactionId?{transactionId:v.transactionId}:{})};
   remitForm.values=structuredClone(remittance); // what the form shows again if the save fails
   // No bank credit yet: the rupees credited become a typed-in credit in that account, linked to this transfer.
   const account=newIn(v.transactionId),added=account?newByHand(st(),{accountId:account,amount:v.inrPaise,date:v.creditedOn,payee:v.kind==='client'?'Client payment from abroad':'Own money from abroad'}):null;
   if(added)remittance.transactionId=added.id;
   const linked=added||(v.transactionId&&st().transactions.find(t=>t.id===v.transactionId));
   store(s=>{s.remittances=[...(s.remittances||[]).filter(r=>r.id!==id),remittance];
    if(added)s.transactions.push(added);
    // The bank credit now says what it is: business income, or a transfer of your own money.
    if(linked)s.transactions=s.transactions.map(t=>t.id===linked.id?linkedCredit(t,v.kind):t);},
    old?'Transfer from abroad updated':'Transfer from abroad recorded',`${old?'Saved':'Recorded'}: ${usd(v.usdCents)} → ${money(v.inrPaise)}${added?`, added to Transactions as ${v.kind==='client'?'business income':'a transfer'}`:linked?`, and the bank credit is now ${v.kind==='client'?'business income':'a transfer'}`:''}`);
  };
 }
 function bindExpenses(){
  const year=profileYear(profile(),today()),st=()=>getState(),find=id=>st().transactions.find(t=>t.id===id);
  // Setting a business share also tags the payment as a business expense, unless you gave it another tax tag.
  const apply=(t,b)=>({...t,business:b,...(t.taxTag?{}:{taxTag:'business-expense'})});
  const clean=b=>({head:b.head,pct:b.pct,...(b.method?{method:b.method}:{}),...(b.gst?{gst:true}:{})});
  const open=id=>{const t=find(id);if(!t)return;expenseForm={id,values:t.business?{...t.business,method:methodOf(t,st().accounts)}:suggestBusiness(t,st())};render();$('#tax-exp-form [name="head"]')?.focus();};
  document.querySelectorAll('[data-exp-edit]').forEach(el=>el.onclick=()=>open(el.dataset.expEdit));
  document.querySelectorAll('[data-exp-accept]').forEach(el=>el.onclick=()=>{const f=businessSuggestions(st(),{year}).find(x=>x.transaction.id===el.dataset.expAccept);if(!f)return;
   store(s=>{s.transactions=s.transactions.map(t=>t.id===f.transaction.id?apply(t,clean(f)):t);},'Business expense added',`${headLabel(f.head)}: ${f.pct}% of ${money(-f.transaction.amount)}`);});
  $('#tax-exp-accept-all')?.addEventListener('click',()=>{const all=new Map(businessSuggestions(st(),{year}).map(f=>[f.transaction.id,clean(f)]));if(!all.size)return;
   store(s=>{s.transactions=s.transactions.map(t=>all.has(t.id)?apply(t,all.get(t.id)):t);},'Business expenses added',`${all.size} business expense${all.size===1?'':'s'} added`);});
  document.querySelectorAll('[data-exp-skip]').forEach(el=>el.onclick=()=>store(s=>{const p=s.taxProfile||{};s.taxProfile={...p,notBusiness:[...(p.notBusiness||[]),el.dataset.expSkip]};},'Not a business expense','No longer suggested as a business expense'));
  document.querySelectorAll('[data-exp-remove]').forEach(el=>el.onclick=()=>store(s=>{s.transactions=s.transactions.map(t=>{if(t.id!==el.dataset.expRemove)return t;const {business,...rest}=t;return rest.taxTag==='business-expense'?(({taxTag,...r})=>r)(rest):rest;});},'Business expense removed','No longer a business expense. Undo with Ctrl+Z.'));
  // Searching redraws only the matches, so the field keeps focus and nothing else is rebuilt as you type.
  const q=$('#tax-exp-q'),box=$('#tax-exp-matches');
  if(q&&box){let timer=0;q.oninput=()=>{expenseQuery=q.value;clearTimeout(timer);timer=setTimeout(()=>{box.innerHTML=expenseMatches(year);box.querySelectorAll('[data-exp-edit]').forEach(el=>el.onclick=()=>open(el.dataset.expEdit));},120);};}
  const form=$('#tax-exp-form');if(!form)return;
  const f=name=>form.querySelector(`[name="${name}"]`),t=find(expenseForm.id);
  const share=()=>{const n=Number(f('pct').value);return /^\d{1,3}$/.test(f('pct').value.trim())&&n>=1&&n<=100?n:null;};
  f('pct').addEventListener('input',()=>{const n=share();$('#tax-exp-amount').innerHTML=`Allowable: <b>${n?money(Math.round(-t.amount*n/100)):'—'}</b>`;});
  $('#tax-exp-cancel').onclick=()=>{expenseForm=null;render();};
  form.onsubmit=e=>{e.preventDefault();form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
   const n=share();if(!n)return refuse(form,'pct','Enter the business share as a whole number from 1 to 100.');
   const b=clean({head:f('head').value,pct:n,method:f('method').value,gst:f('gst').checked});
   store(s=>{s.transactions=s.transactions.map(x=>x.id===t.id?apply(x,b):x);},'Business expense saved',`${headLabel(b.head)}: ${n}% of ${money(-t.amount)}`,()=>{expenseQuery='';});};
 }
 function bindAssets(){
  const year=profileYear(profile(),today()),st=()=>getState(),find=id=>(st().assets||[]).find(a=>a.id===id);
  const open=values=>{assetForm=values;render();$('#tax-asset-form [name="transactionId"]')?.focus();};
  $('#tax-asset-new')?.addEventListener('click',()=>open({values:{block:'computers',businessPct:100}}));
  document.querySelectorAll('[data-asset-edit]').forEach(el=>el.onclick=()=>{const a=find(el.dataset.assetEdit);if(a)open({id:a.id,values:{...a}});});
  document.querySelectorAll('[data-asset-remove]').forEach(el=>el.onclick=()=>{const a=find(el.dataset.assetRemove);if(a)store(s=>{s.assets=s.assets.filter(x=>x.id!==a.id);},'Asset removed',`${a.name} removed. Undo with Ctrl+Z.`);});
  const wdv=$('#tax-wdv-form');
  if(wdv)wdv.onsubmit=e=>{e.preventDefault();wdv.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));const out={};
   for(const b of assetBlocks){const v=parse(wdv.querySelector(`[name="${b.id}"]`).value,100);if(v===null)return refuse(wdv,b.id,'Enter the opening value in rupees, or leave it empty.');if(v)out[b.id]=v;}
   store(s=>{const p={...(s.taxProfile||{})};if(Object.keys(out).length)p.openingWdv=out;else delete p.openingWdv;s.taxProfile=p;},'Opening WDV saved','Opening values saved');};
  const form=$('#tax-asset-form');if(!form)return;
  const f=name=>form.querySelector(`[name="${name}"]`);
  // Choosing the payment fills in what you paid and when, unless you typed them.
  f('transactionId').addEventListener('change',()=>{const t=st().transactions.find(x=>x.id===f('transactionId').value);if(!t)return;if(!f('cost').value)f('cost').value=show(-t.amount,100);if(!f('putToUseOn').value)f('putToUseOn').value=t.date;if(!f('name').value)f('name').value=transactionLabel(t,st().titleRules||[]).title.slice(0,120);});
  $('#tax-asset-cancel').onclick=()=>{assetForm=null;render();};
  form.onsubmit=e=>{e.preventDefault();form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));const v=Object.fromEntries(new FormData(form)),id=assetForm.id||crypto.randomUUID();
   const name=String(v.name||'').trim();if(!name)return refuse(form,'name','Say what the asset is.');if(/[A-Z]{5}[0-9]{4}[A-Z]/i.test(name))return refuse(form,'name','The name can’t hold a PAN.');
   const cost=parse(v.cost,100);if(!cost)return refuse(form,'cost','Enter what it cost, above zero.');
   if(!isDay(v.putToUseOn))return refuse(form,'putToUseOn','Enter the date you started using it.');
   const pct=/^\d{1,3}$/.test(String(v.pct).trim())?Number(v.pct):0;if(pct<1||pct>100)return refuse(form,'pct','Enter the business share as a whole number from 1 to 100.');
   if(v.disposedOn&&(!isDay(v.disposedOn)||v.disposedOn<v.putToUseOn))return refuse(form,'disposedOn','The sale date can’t be before it was put to use.');
   const sale=v.disposedOn?parse(v.sale||'',100):undefined;if(sale===null)return refuse(form,'sale','Enter the sale price in rupees, or leave it empty.');if(!v.disposedOn&&String(v.sale||'').trim())return refuse(form,'disposedOn','Enter the date it was sold.');
   // Not in your bank yet: the purchase becomes a typed-in payment on the day you started using it, linked to the asset.
   const account=newIn(v.transactionId),added=account?newByHand(st(),{accountId:account,amount:-cost,date:v.putToUseOn,payee:name}):null;
   const asset={id,name,block:assetBlocks.some(b=>b.id===v.block)?v.block:'computers',costPaise:cost,putToUseOn:v.putToUseOn,businessPct:pct,...(added?{transactionId:added.id}:v.transactionId?{transactionId:v.transactionId}:{}),...(v.disposedOn?{disposedOn:v.disposedOn,...(sale!==undefined?{salePaise:sale}:{})}:{})};
   store(s=>{s.assets=[...(s.assets||[]).filter(a=>a.id!==id),asset];if(added)s.transactions.push(added);},assetForm.id?'Asset updated':'Asset added',`${name}: ${money(businessCost(asset))} in ${blockLabel[asset.block]}${added?', and the payment is in Transactions':''}`);};
 }
 function bindExports(){
  const year=filesYear(profileYear(profile(),today())),get=()=>caFiles(getState(),{year,today:today()}),send=f=>download?.(csvText(f.rows),f.name,'text/csv;charset=utf-8');
  const pick=$('#tax-export-year');if(pick)pick.onchange=()=>{exportYear=Number(pick.value);const c=$('#tax-exports');c.outerHTML=exportsCard(profileYear(profile(),today()));bindExports();$('#tax-export-year')?.focus();};
  document.querySelectorAll('[data-tax-export]').forEach(el=>el.onclick=()=>{const f=get().find(x=>x.id===el.dataset.taxExport);if(f){send(f);toast(`${f.name} downloaded`);}});
  // One file after another: browsers allow several downloads from one click.
  $('#tax-export-all')?.addEventListener('click',()=>{const files=get();files.forEach((f,i)=>setTimeout(()=>send(f),i*250));toast(`${files.length} files for your CA downloaded`);});
 }
 function bindTurn(){
  const b=$('#tax-start-year');if(!b)return;
  b.onclick=()=>{if(dirty()&&!confirm('Discard the unsaved changes to your assumptions and start the new year?'))return;
   const st=getState(),from=profileYear(saved(),today()),to=Number(b.dataset.year),closing=Object.fromEntries(depreciationSchedule(st,{year:from}).blocks.map(x=>[x.id,x.closing]));
   const label=`${to}-${String(to+1).slice(2)}`;
   store(s=>{s.taxProfile=nextYearProfile(s.taxProfile,{year:to,closing});},`Started tax year ${label}`,`Now showing ${label}. The files for your CA can still be made for earlier years.`,()=>{draft=null;view='estimate';exportYear=null;});};
 }
 function bind(){
  bindTurn();bindView();if(view==='assets'){bindAssets();return;}if(view==='expenses'){bindExpenses();return;}if(view==='income'){bindIncome();return;}if(view==='receipts'){bindReceipts();return;}
  bindPayments();bindExports();
  const f=$('#tax-form');if(!f)return;bindInputs(f);f.onsubmit=submit;
  const discard=$('#tax-discard');if(discard)discard.onclick=e=>{e.preventDefault();draft=null;tab=null;render();};
  bindResults();
 }
 // The Overview card: the year's estimate in brief, from the same figures as the Tax page. Empty until it can be worked out.
 function overview(){
  const p=saved(),e=estimate(p);if(!e.ready)return '';
  const n=e.schedule.next,t=e.regimes[e.regime],yy=String(e.year+1).slice(-2),warn=e.thresholds.filter(x=>x.level!=='ok');
  const stat=(label,value,note)=>`<div class="tax-ov-stat"><span>${label}</span><b>${value}</b><small class="sub">${note}</small></div>`;
  return `<div class="card tax-overview"><div class="card-head"><div><h2>Tax estimate · ${e.year}–${yy}</h2><p class="sub">${e.regime==='new'?'New':'Old'} regime · an estimate, not tax advice</p></div><button class="text-link" data-page="tax">Tax page ${icon('chevron',12)}</button></div>
   <div class="tax-ov-grid">${stat('Estimated tax',money(e.tax,true),`${t.effectivePercent.toLocaleString('en-IN')}% of ${money(t.taxableIncome,true)} profit`)}
    ${n?stat('Next advance tax',fmtDate(n.date),`${n.toPay?`${money(n.toPay,true)} to pay`:'Paid up'} · ${n.daysLeft===0?'due today':n.daysLeft===1?'1 day left':`${n.daysLeft} days left`}`):stat('Advance tax',e.schedule.required?'Dates passed':'Not due',e.schedule.required?'Pay any balance as self-assessment tax':'Under ₹10,000')}
    ${stat('Received so far',money(e.projection.receiptsYtd,true),e.sources.receipts==='recorded'?`From ${e.actuals.receipts.count} transfer${e.actuals.receipts.count===1?'':'s'} recorded`:'As you typed it')}
    ${stat('Projected receipts',money(e.projection.receipts,true),`${e.sources.monthsLeft} month${e.sources.monthsLeft===1?'':'s'} still to come`)}</div>
   ${warn.length||e.schedule.interest||e.schedule.defaultInterest?.amount?`<div class="tax-ov-notes">${warn.map(x=>`<p>${icon('alert',13)} ${x.id==='audit'?'Tax audit':'Presumptive limit'}: receipts ${x.level==='crossed'?'are above':'are projected to pass'} ${money(x.limit,true)}.</p>`).join('')}${e.schedule.interest||e.schedule.defaultInterest?.amount?`<p>${icon('alert',13)} Advance tax is short: about ${money(e.schedule.interest+(e.schedule.defaultInterest?.amount||0),true)} of interest so far.</p>`:''}</div>`:''}</div>`;
 }
 function leave(){if(busy)return false;if(dirty()&&!confirm('Discard your unsaved tax assumptions?'))return false;draft=null;tab=null;editing=null;invoiceForm=null;remitForm=null;expenseForm=null;assetForm=null;pdfForm=null;return true;}
 return {page,bind,leave,dirty,overview};
}
