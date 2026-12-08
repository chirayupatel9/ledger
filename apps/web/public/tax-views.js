import {taxEstimate,profileYear,startMonth,taxYearOf,yearPayments,paymentSuggestions} from './tax-profile.js';
import {transactionLabel} from './transaction-labels.js';
import {rulesFor} from './tax-rules.js';
import {fmtDate,istDate} from './format.js';
import {btn,field,input,select,options} from './ui.js';
// The Tax page: your assumptions for the year (hours, rate, a raise, the exchange rate, expenses and receipts so far),
// saved in the ledger as taxProfile, and the estimate tax-profile.js makes from them: tax under each regime in its own
// tab, the advance-tax dates and the audit and presumptive warnings. Results follow your typing; Save keeps them.
export function createTaxViews({getState,money,esc,icon,save=null,render=()=>{},toast=()=>{}}){
 let draft=null,tab=null,busy=false;
 const saved=()=>getState().taxProfile||{};
 const profile=()=>draft||saved();
 // "Not this" on a suggested payment is saved at once, so it never makes the assumptions dirty.
 const assumed=p=>JSON.stringify({...p,notPayments:undefined});
 const dirty=()=>!!draft&&assumed(draft)!==assumed(saved());
 let editing=null; // the id of the tax payment being edited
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
 const line=(label,value,cls='')=>`<div class="report-line ${cls}"><span>${label}</span><span>${value}</span></div>`;

 // Assumptions: data-tax names the field (scenario.hoursPerMonth…), data-scale converts the typed number.
 function assumptions(p,year){
  const s=p.scenario||{},r=s.raise||{},first=`${year}-04`,last=`${year+1}-03`;
  const num=(label,path,value,scale,hint,extra={})=>field(`<span>${label}${hint?` <small class="sub">${hint}</small>`:''}</span>`,input({type:'text',inputmode:'decimal',autocomplete:'off','data-tax':path,'data-scale':scale,value:show(value,scale,4),...extra}));
  return `<form class="card tax-assumptions" id="tax-form" novalidate><div class="card-head"><div><h2>Your assumptions</h2><p class="sub">${esc(rulesFor(year).yearLabel)} · 1 April ${year} to 31 March ${year+1}</p></div></div><div class="settings-body">
   <div class="form-grid">${num('Hours a month','scenario.hoursPerMonth',s.hoursPerMonth,100,'',{placeholder:'200'})}${num('Hourly rate ($)','scenario.centsPerHour',s.centsPerHour,100,'',{placeholder:'45'})}
   ${num('New rate from a date ($)','scenario.raise.centsPerHour',r.centsPerHour,100,'optional',{placeholder:'55'})}${field('<span>Raise starts <small class="sub">not retroactive</small></span>',input({type:'date','data-tax':'scenario.raise.from',value:plain(r.from),min:`${year}-04-01`,max:`${year+1}-03-31`}))}
   ${num('Rupees per dollar','scenario.rateE4',s.rateE4,10000,'',{placeholder:'95'})}${field('Project from',input({type:'month','data-tax':'scenario.fromMonth',value:startMonth(s,year,today()),min:first,max:last}))}
   ${num('Received so far this year (₹)','scenario.receiptsYtdPaise',s.receiptsYtdPaise,100,'before that month')}${num('Expenses for the year (₹)','scenario.expensesPaise',s.expensesPaise,100,'allowable',{placeholder:'400000'})}
   ${num('Depreciation (₹)','scenario.depreciationPaise',s.depreciationPaise,100,'equipment, furniture')}${field('Profit method',select({'data-tax':'method'},options([{value:'actual',label:'Actual profit (books of account)'},{value:'presumptive',label:'Presumptive (50% of receipts)'}],p.method||'actual')))}</div>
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
 function scheduleCard(e){
  const s=e.schedule,days=n=>`${n} day${n===1?'':'s'}`;
  const status=i=>i.status==='short'?`<span class="tax-short">${icon('alert',12)} Short ${money(i.shortfall,true)}</span>`:i.status==='paid'?`<span class="tax-paid">${icon('check',12)} Paid</span>`
   :s.next?.date===i.date?`<b>Next</b> · ${days(s.next.daysLeft)}${s.next.toPay?` · ${money(s.next.toPay,true)} to pay`:' · paid'}`:'Upcoming';
  return `<div class="card tax-schedule"><div class="card-head"><div><h2>Advance tax</h2><p class="sub">How much of the year’s estimated tax to have paid by each date, against the advance tax you recorded below.</p></div></div>
   ${s.required?`<div class="table-wrap"><table><thead><tr><th>Pay by</th><th class="tax-share">Share</th><th class="amount">Due by then</th><th class="amount">Paid by then</th><th>Status</th></tr></thead><tbody>${s.instalments.map(i=>`<tr><td>${fmtDate(i.date)}</td><td class="tax-share">${i.percent}%</td><td class="amount">${money(i.due,true)}</td><td class="amount">${money(i.paid,true)}</td><td class="tax-status">${status(i)}</td></tr>`).join('')}</tbody></table></div>
    ${s.interest?`<p class="insight">Deferral interest so far: <b>${money(s.interest,true)}</b>. An estimate using the 1961 Act rule (section ${esc(rulesFor(e.year).sections.advanceTaxInterest.old)}): 1% a month on each shortfall. Confirm with your CA.</p>`:''}`
    :'<p class="insight">No advance tax is due: the estimated tax is under ₹10,000.</p>'}</div>`;
 }
 // Payments: what you recorded, what your bank shows that is not recorded yet, and a form to add or edit one.
 function paymentsCard(year){
  const st=getState(),list=yearPayments(st.taxPayments,year),found=paymentSuggestions(st,{year}),kinds={advance:'Advance tax','self-assessment':'Self-assessment tax'};
  const e=editing&&list.find(p=>p.id===editing),label=t=>esc(transactionLabel(t,st.titleRules||[]).title);
  const advance=list.filter(p=>p.kind==='advance').reduce((v,p)=>v+p.amountPaise,0),self=list.filter(p=>p.kind!=='advance').reduce((v,p)=>v+p.amountPaise,0);
  return `<div class="card tax-payments" id="tax-payments"><div class="card-head"><div><h2>Tax payments</h2><p class="sub">Income tax you paid this year. Advance tax counts towards the dates above; self-assessment tax does not.</p></div></div>
   ${found.length?`<div class="report-label">Found in your transactions</div>${found.map(f=>`<div class="report-line tax-found"><span>${fmtDate(f.paidOn)} · ${label(f.transaction)} <small class="sub">${kinds[f.kind]} · ${esc(f.transaction.account)}</small></span><span class="tax-line-actions"><b>${money(f.amountPaise)}</b>${btn('Record',{variant:'primary',data:{'pay-record':f.transaction.id}})}${btn('Not this',{data:{'pay-skip':f.transaction.id}})}</span></div>`).join('')}`:''}
   <div class="report-label">Recorded</div>
   ${list.length?list.map(p=>`<div class="report-line"><span>${fmtDate(p.paidOn)} · ${kinds[p.kind]}${p.challanRef?` <small class="sub">challan ${esc(p.challanRef)}</small>`:''}${p.transactionId?' <small class="sub">· from your bank</small>':''}</span><span class="tax-line-actions"><b>${money(p.amountPaise)}</b>${btn('Edit',{data:{'pay-edit':p.id}})}${btn(icon('trash',13),{data:{'pay-remove':p.id},attrs:{'aria-label':`Remove the ${fmtDate(p.paidOn)} payment`}})}</span></div>`).join('')
    +`<div class="report-line total"><span>Paid this year${self?` <small class="sub">${money(advance)} advance · ${money(self)} self-assessment</small>`:''}</span><span>${money(advance+self)}</span></div>`
    :'<p class="insight">No payments recorded yet for this year.</p>'}
   <form class="settings-body tax-pay-form" id="tax-pay-form" novalidate><h3>${e?'Edit payment':'Add a payment'}</h3><div class="form-grid">
    ${field('Paid on',input({type:'date',name:'paidOn',required:true,value:e?.paidOn||'',min:`${year}-04-01`,max:`${year+1}-03-31`}))}${field('Amount (₹)',input({type:'text',name:'amount',inputmode:'decimal',autocomplete:'off',required:true,value:e?show(e.amountPaise,100):''}))}
    ${field('Kind',select({name:'kind'},options([{value:'advance',label:'Advance tax'},{value:'self-assessment',label:'Self-assessment tax'}],e?.kind||'advance')))}${field('<span>Challan reference <small class="sub">optional, never your PAN</small></span>',input({type:'text',name:'challanRef',autocomplete:'off',maxlength:40,value:e?.challanRef||''}))}</div>
    <div class="tax-actions">${btn(e?'Save payment':'Add payment',{variant:'primary',type:'submit',id:'tax-pay-save'})}${e?btn('Cancel',{id:'tax-pay-cancel',type:'button'}):''}</div></form></div>`;
 }
 function monthsCard(e){
  const ms=e.projection.months;
  return `<details class="card tax-months"><summary><b>Month by month</b> <span class="sub">${ms.length} months projected · hours × the rate in force on the 1st × rupees per dollar</span></summary><div class="table-wrap"><table><thead><tr><th>Month</th><th class="amount">Rate</th><th class="amount">Billed (USD)</th><th class="amount">Receipts (₹)</th></tr></thead><tbody>
   ${ms.map(m=>`<tr><td>${monthName(m.month)}</td><td class="amount">$${(m.centsPerHour/100).toLocaleString('en-US')}/hr</td><td class="amount">$${(m.usd/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td class="amount">${money(m.inr)}</td></tr>`).join('')}</tbody></table></div></details>`;
 }
 function results(){
  const p=profile(),e=taxEstimate(p,{today:today(),payments:getState().taxPayments});
  if(e.year===null)return `<div class="card"><p class="insight">There are no tax rules for ${taxYearOf(today())}–${String(taxYearOf(today())+1).slice(-2)} yet.</p></div>`;
  if(!e.ready)return `<div class="card tax-empty"><p class="insight">Enter your ${e.missing.join(', ')} to see the year’s estimate.</p></div>`;
  return `<div id="tax-warnings">${warnings(e)}</div>${metrics(e)}${regimeCard(e,p)}${scheduleCard(e)}`;
 }
 // The month-by-month table sits below the payments card, so payments stay next to the dates they count towards.
 function monthsBlock(){const e=taxEstimate(profile(),{today:today(),payments:getState().taxPayments});return e.ready?monthsCard(e):'';}

 function page(){
  const p=profile(),year=profileYear(p,today());
  return `<div class="tax-page"><div class="review-strip tax-disclaimer">${icon('alert',18)}<div><b>Estimates, not tax advice.</b><p>These figures follow ${esc(year?rulesFor(year).act:'the Income-tax Act')} as entered in Ledger. A CA has not confirmed them yet, so check with your CA before you pay or file. <span class="pill review">Unverified rules</span></p></div></div>
   ${year===null?'':assumptions(p,year)}<div id="tax-results">${results()}</div>${year===null?'':paymentsCard(year)}<div id="tax-months-wrap">${year===null?'':monthsBlock()}</div></div>`;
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
 }
 async function submit(e){
  e?.preventDefault();if(!dirty()||busy||!save)return;busy=true;
  const s=getState(),before=s.taxProfile,year=profileYear(profile(),today());
  const skipped=before?.notPayments;s.taxProfile={...structuredClone(draft),...(year?{year}:{}),notPayments:undefined,...(skipped?.length?{notPayments:skipped}:{})};
  try{if(await save('Tax assumptions updated')){draft=null;render();toast('Tax assumptions saved');}else if(getState().taxProfile===s.taxProfile){if(before===undefined)delete getState().taxProfile;else getState().taxProfile=before;}}
  finally{busy=false;refresh();}
 }
 // Payments are saved as soon as you record, edit or remove one. A failed save puts the ledger back (see save()).
 async function store(change,action,message){
  if(busy||!save)return;busy=true;
  try{change(getState());if(await save(action)){editing=null;toast(message);}render();}finally{busy=false;}
 }
 function bindPayments(){
  const card=$('#tax-payments');if(!card)return;const year=profileYear(profile(),today());
  const redraw=()=>{card.outerHTML=paymentsCard(year);bindPayments();};
  card.querySelectorAll('[data-pay-record]').forEach(el=>el.onclick=()=>{const f=paymentSuggestions(getState(),{year}).find(x=>x.transaction.id===el.dataset.payRecord);if(!f)return;
   store(st=>{st.taxPayments=[...(st.taxPayments||[]),{id:crypto.randomUUID(),paidOn:f.paidOn,amountPaise:f.amountPaise,kind:f.kind,transactionId:f.transaction.id}];},'Tax payment recorded',`Recorded ${money(f.amountPaise)} paid on ${fmtDate(f.paidOn)}`);});
  card.querySelectorAll('[data-pay-skip]').forEach(el=>el.onclick=()=>store(st=>{const p=st.taxProfile||{};st.taxProfile={...p,notPayments:[...(p.notPayments||[]),el.dataset.paySkip]};},'Not a tax payment','No longer suggested as a tax payment'));
  card.querySelectorAll('[data-pay-remove]').forEach(el=>el.onclick=()=>store(st=>{st.taxPayments=(st.taxPayments||[]).filter(p=>p.id!==el.dataset.payRemove);},'Tax payment removed','Payment removed. Undo with Ctrl+Z.'));
  card.querySelectorAll('[data-pay-edit]').forEach(el=>el.onclick=()=>{editing=el.dataset.payEdit;redraw();$('#tax-pay-form [name="paidOn"]')?.focus();});
  const cancel=$('#tax-pay-cancel');if(cancel)cancel.onclick=()=>{editing=null;redraw();};
  const form=$('#tax-pay-form');if(!form)return;
  form.onsubmit=e=>{
   e.preventDefault();const v=Object.fromEntries(new FormData(form)),bad=(name,message)=>{const el=form.querySelector(`[name="${name}"]`);el.setAttribute('aria-invalid','true');el.focus();toast(message);};
   form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
   if(!v.paidOn||v.paidOn<`${year}-04-01`||v.paidOn>`${year+1}-03-31`)return bad('paidOn',`Enter a date between 1 April ${year} and 31 March ${year+1}.`);
   const amount=parse(v.amount,100);if(!amount)return bad('amount','Enter the amount paid, above zero.');
   const ref=String(v.challanRef||'').trim();if(ref&&(!/^[A-Za-z0-9-]{1,40}$/.test(ref)||/[A-Z]{5}[0-9]{4}[A-Z]/i.test(ref)))return bad('challanRef','Use up to 40 letters, digits or dashes for the challan reference, and never your PAN.');
   const old=editing&&(getState().taxPayments||[]).find(p=>p.id===editing);
   const payment={id:old?.id||crypto.randomUUID(),paidOn:v.paidOn,amountPaise:amount,kind:v.kind==='self-assessment'?'self-assessment':'advance',...(ref?{challanRef:ref}:{}),...(old?.transactionId?{transactionId:old.transactionId}:{})};
   store(st=>{st.taxPayments=[...(st.taxPayments||[]).filter(p=>p.id!==payment.id),payment];},old?'Tax payment updated':'Tax payment recorded',old?'Payment updated':`Recorded ${money(amount)} paid on ${fmtDate(v.paidOn)}`);
  };
 }
 function bind(){
  bindPayments();
  const f=$('#tax-form');if(!f)return;bindInputs(f);f.onsubmit=submit;
  const discard=$('#tax-discard');if(discard)discard.onclick=e=>{e.preventDefault();draft=null;tab=null;render();};
  bindResults();
 }
 function leave(){if(busy)return false;if(dirty()&&!confirm('Discard your unsaved tax assumptions?'))return false;draft=null;tab=null;editing=null;return true;}
 return {page,bind,leave,dirty};
}
