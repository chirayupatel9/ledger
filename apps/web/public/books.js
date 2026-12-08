// Bookkeeping checks on imported statements. All amounts are integer paise; dates are YYYY-MM-DD.
import {isInvestment} from './accounts.js';
const DAY=86400000;
export const addDays=(date,days)=>new Date(Date.parse(date+'T00:00:00Z')+days*DAY).toISOString().slice(0,10);
const daysBetween=(a,b)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/DAY);
const known=v=>Number.isSafeInteger(v);
// Walk the running balance in file order. Banks list oldest-first or newest-first; dates decide, balances break ties.
export function statementBalances(rows){
 const idx=rows.map((t,i)=>known(t.balance)?i:-1).filter(i=>i>=0);if(!idx.length)return null;
 const sum=(a,b)=>{let s=0;for(let i=a;i<=b;i++)s+=rows[i].amount;return s};
 const breaks=asc=>{const bad=[];for(let k=1;k<idx.length;k++){const p=idx[k-1],i=idx[k];if((asc?rows[p].balance+sum(p+1,i):rows[p].balance-sum(p,i-1))!==rows[i].balance)bad.push(i)}return bad};
 const asc=breaks(true),desc=breaks(false),first=rows[0].date,last=rows.at(-1).date;
 const ascending=first<last?true:first>last?false:asc.length<=desc.length,n=rows.length-1,top=idx[0],bottom=idx.at(-1);
 return ascending?{opening:rows[top].balance-sum(0,top),closing:rows[bottom].balance+sum(bottom+1,n),ascending,mismatches:asc,checked:idx.length}
  :{opening:rows[bottom].balance-sum(bottom,n),closing:rows[top].balance+sum(0,top-1),ascending,mismatches:desc,checked:idx.length};
}
export function datesSpan(rows){const dates=rows.map(t=>t.date).filter(Boolean).sort();return dates.length?{from:dates[0],to:dates.at(-1)}:null;}
// Per-account coverage and reconciliation. Statements without a confirmed period use their transaction dates,
// which may start or end a few days inside the real period, so only longer gaps are reported for them.
// Investment accounts hold units, not cash: their statements have no opening or closing balance, so only coverage is
// checked (any balance typed in earlier is ignored) and a complete record is 'covered' rather than 'balanced'.
export function accountBooks(state,accountId){
 const investment=isInvestment((state.accounts||[]).find(a=>a.id===accountId));
 // Prefix sums over date-sorted amounts keep every range sum O(log n) for large ledgers.
 const txns=state.transactions.filter(t=>t.accountId===accountId).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0),cum=[0],spans={};
 for(const t of txns){cum.push(cum.at(-1)+t.amount);const s=spans[t.statementId];if(!s)spans[t.statementId]={from:t.date,to:t.date};else s.to=t.date;}
 const index=(date,inclusive)=>{let lo=0,hi=txns.length;while(lo<hi){const m=(lo+hi)>>1;if(txns[m].date<date||(inclusive&&txns[m].date===date))lo=m+1;else hi=m}return lo};
 const sumBetween=(from,to)=>from>to?0:cum[index(to,true)]-cum[index(from,false)];
 const statements=state.statements.filter(s=>s.accountId===accountId).map(s=>{
  const confirmed=!!(s.from&&s.to),span=confirmed?{from:s.from,to:s.to}:spans[s.id];
  return span&&{id:s.id,name:s.name,...span,confirmed,opening:investment?null:s.opening,closing:investment?null:s.closing};
 }).filter(Boolean).sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
 const gaps=[],breaks=[];let end=null,endConfirmed=true;
 for(const s of statements){
  if(end&&s.from>addDays(end,1)){const gap={from:addDays(end,1),to:addDays(s.from,-1)};if(endConfirmed&&s.confirmed||daysBetween(gap.from,gap.to)>=7)gaps.push(gap);}
  if(!end||s.to>end){end=s.to;endConfirmed=s.confirmed;}
 }
 for(let i=1;i<statements.length;i++){const a=statements[i-1],b=statements[i];
  if(b.from>a.to&&known(a.closing)&&known(b.opening)){const difference=b.opening-a.closing-sumBetween(addDays(a.to,1),addDays(b.from,-1));if(difference)breaks.push({after:a.id,before:b.id,from:a.to,to:b.from,difference});}}
 const checks=Object.fromEntries(statements.map(s=>[s.id,known(s.opening)&&known(s.closing)?s.closing-s.opening-sumBetween(s.from,s.to):null]));
 const start=statements.find(s=>known(s.opening)),latest=[...statements].reverse().find(s=>known(s.closing));
 const overall=start&&latest&&latest.to>=start.from?latest.closing-start.opening-sumBetween(start.from,latest.to):null;
 const explained=gaps.length+breaks.length+Object.values(checks).filter(d=>d).length,issues=explained+(overall&&!explained?1:0);
 return {statements,gaps,breaks,checks,overall,issues,investment,from:statements[0]?.from||null,to:end,
  balance:latest?{amount:latest.closing,date:latest.to}:null,
  status:!statements.length?'empty':issues?'attention':investment?'covered':start&&latest?'balanced':'unverified'};
}
// A statement being imported can overlap days already imported for its account (a 15 Oct–15 Nov file after an
// October one). Rows already in the ledger are found even when the narration differs between the two files (a PDF
// and an Excel export, or a narration wrapped differently): the same date, amount and running balance is the same
// transaction wherever it falls, and on a day another statement already covers, so is the same date and amount,
// unless both rows show different running balances. Each existing row matches at most one new row.
// If the days no statement covers yet form one stretch, the statement is trimmed to it and its opening or closing
// balance is carried to the new edge from the statement's own figures (balance = opening + rows so far), so the
// statements meet end to end instead of overlapping. A statement that spans across another is left as it is.
export function statementOverlap(state,accountId,rows,{from,to,opening,closing}={}){
 const spans=accountBooks(state,accountId).statements,covered=date=>spans.some(s=>s.from<=date&&date<=s.to);
 const pool=new Map();
 for(const t of state.transactions)if(t.accountId===accountId){const k=t.date+'|'+t.amount;if(!pool.has(k))pool.set(k,[]);pool.get(k).push(t);}
 const take=(t,same)=>{const list=pool.get(t.date+'|'+t.amount),i=list?list.findIndex(same):-1;if(i<0)return false;list.splice(i,1);return true;};
 const matched=rows.map(t=>known(t.balance)&&take(t,e=>e.balance===t.balance));
 rows.forEach((t,i)=>{if(!matched[i]&&covered(t.date))matched[i]=take(t,e=>!known(e.balance)||!known(t.balance));});
 const overlaps=from&&to&&from<=to?spans.filter(s=>s.from<=to&&s.to>=from).sort((a,b)=>a.from.localeCompare(b.from)):[];
 let trim=null;
 if(overlaps.length){
  const free=[];let cur=from;
  for(const s of overlaps){if(s.from>cur)free.push({from:cur,to:addDays(s.from,-1)});if(s.to>=cur)cur=addDays(s.to,1);}
  if(cur<=to)free.push({from:cur,to});
  if(free.length===1){
   const [f]=free,sum=test=>rows.reduce((v,t)=>test(t.date)?v+t.amount:v,0);
   const at=d=>known(opening)?opening+sum(x=>x<d):known(closing)?closing-sum(x=>x>=d):null; // balance at the start of day d
   trim={from:f.from,to:f.to,
    opening:f.from===from?(known(opening)?opening:null):at(f.from),
    closing:f.to===to?(known(closing)?closing:null):at(addDays(f.to,1))};
  }
 }
 return {matched,overlaps:overlaps.map(({id,name,from,to})=>({id,name,from,to})),trim};
}
