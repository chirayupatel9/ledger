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
// Why a statement doesn't reconcile, for the books check's Find and fix. Rows are counted exactly as the check counts
// them: every row of the account dated in the statement's period. It finds rows counted twice (same date and amount,
// and the same running balance when both show one; without one, only across two imports or an import and a phone
// entry), rows at a cut-off (printed on one statement but dated in another's period, often a purchase the bank posted a
// few days later, so the wrong statement counts it), the first place the statement's own running balance stops
// following its rows, and rows exactly the size of the difference.
export function statementDiagnosis(state,statementId){
 const s=state.statements.find(x=>x.id===statementId);if(!s)return null;
 const books=accountBooks(state,s.accountId),span=books.statements.find(x=>x.id===statementId);if(!span)return null;
 const spans=new Map(books.statements.map(x=>[x.id,x])),inside=(t,p)=>!!p&&t.date>=p.from&&t.date<=p.to;
 const order=new Map(state.transactions.map((t,i)=>[t.id,i])),created=id=>state.statements.find(x=>x.id===id)?.created||'';
 const rows=state.transactions.filter(t=>t.accountId===s.accountId&&inside(t,span)).sort((a,b)=>a.date.localeCompare(b.date)||order.get(a.id)-order.get(b.id));
 const difference=books.checks[statementId]??null,sum=rows.reduce((v,t)=>v+t.amount,0);
 // Counted twice. The suggested extra row is never one with a receipt (deleting it would delete the receipt's file);
 // otherwise it is the one not from this statement, or else the later import.
 const source=t=>t.statementId||'phone',used=new Set(),duplicates=[];
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length&&rows[j].date===rows[i].date;j++){
  const a=rows[i],b=rows[j];if(used.has(a.id)||used.has(b.id)||a.amount!==b.amount)continue;
  const balances=known(a.balance)&&known(b.balance),certain=balances&&a.balance===b.balance;
  if(!certain&&(balances||source(a)===source(b)))continue;
  used.add(a.id);used.add(b.id);
  const rank=t=>(t.receipts?.length?4:0)+(t.statementId===statementId?2:0),later=created(source(a))>created(source(b))||created(source(a))===created(source(b))&&order.get(a.id)>order.get(b.id);
  const extra=rank(a)<rank(b)||rank(a)===rank(b)&&later?a:b;
  duplicates.push({rows:[a,b],certain,extra:extra.receipts?.length?null:extra.id});
 }
 // Cut-off: rows dated here but printed on another statement, and this statement's rows dated outside it. Dating such a
 // row inside the statement it was printed on moves it to the statement whose balances include it.
 const clamp=(d,p)=>d<p.from?p.from:d>p.to?p.to:d,cutoff=[];
 for(const t of state.transactions){if(t.accountId!==s.accountId||!t.statementId)continue;const own=spans.get(t.statementId);
  if(own&&!inside(t,own)&&(t.statementId===statementId||inside(t,span)))cutoff.push({row:t,statement:{id:own.id,name:own.name,from:own.from,to:own.to},date:clamp(t.date,own)});}
 // The statement's own rows in file order: where the printed running balance stops following the amounts.
 let runningBreak=null;const own=state.transactions.filter(t=>t.statementId===statementId),walk=own.length?statementBalances(own):null;
 if(walk?.mismatches.length){const i=walk.mismatches[0],idx=own.map((t,k)=>known(t.balance)?k:-1).filter(k=>k>=0),p=idx[idx.indexOf(i)-1];
  let between=0;if(walk.ascending){for(let k=p+1;k<=i;k++)between+=own[k].amount;}else{for(let k=p;k<i;k++)between-=own[k].amount;}
  const expected=own[p].balance+between;runningBreak={after:own[p],row:own[i],expected,printed:own[i].balance,delta:own[i].balance-expected,
  // the missing row's own amount: walking a newest-first file backwards flips the sign of the gap
  gap:walk.ascending?own[i].balance-expected:expected-own[i].balance};}
 const exact=difference?rows.filter(t=>t.amount===-difference).slice(0,5):[];
 // A row to add when one is missing: where the running balance breaks, the gap's amount, dated between the two rows
 // either side of it and inserted just before the later one in file order, so the balance walk includes it (whichever
 // way the file runs); otherwise, when nothing was counted twice or across a cut-off, the whole difference, in period.
 const missing=runningBreak?{amount:runningBreak.gap,before:runningBreak.row.id,
   from:runningBreak.after.date<runningBreak.row.date?runningBreak.after.date:runningBreak.row.date,to:runningBreak.after.date<runningBreak.row.date?runningBreak.row.date:runningBreak.after.date}
  :difference&&!duplicates.length&&!cutoff.length?{amount:difference,before:null,from:span.from,to:span.to}:null;
 return {statement:{id:s.id,name:s.name,from:span.from,to:span.to,confirmed:span.confirmed,opening:s.opening,closing:s.closing,fileId:s.fileId},
  difference,sum,rows,duplicates,cutoff,runningBreak,exact,missing};
}
