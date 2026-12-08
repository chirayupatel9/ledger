// Learning categories from payees: what you settled for a payee (its UPI ID, else its title) is used for that payee's
// other payments — on import, as a suggestion in Needs review, and when you change one of them. The title you gave a
// payee's transactions travels with its category.
import {transactionLabel,automaticTitle} from './transaction-labels.js';
import {genericPayee} from './insights.js';
const typeAllowed=(type,amount)=>!((type==='Expense'&&amount>0)||(['Income','Refund'].includes(type)&&amount<0));
const settled=t=>!t.review&&t.category!=='Uncategorized'&&!t.transferId;
// Who a transaction was with, and which way the money went: its UPI ID and its title, most precise first. Generic
// titles ("UPI payment") say nothing about the payee. A phone entry has the payee's name but rarely the UPI ID. A row you
// renamed is also known by the title its narration gives, so the payee's next row still finds it.
export function payeeKeys(t,titleRules=[]){
 const label=transactionLabel(t,titleRules),way=t.amount<0?'out':'in',id=label.upi?.id?.toLowerCase();
 const titles=[...new Set([label.title,automaticTitle(t)].map(s=>s.trim().toLowerCase()).filter(s=>s&&!genericPayee.test(s)))];
 return [...(id?[`upi:${id}|${way}`]:[]),...titles.map(title=>`title:${title}|${way}`)];
}
export const payeeKey=(t,titleRules=[])=>payeeKeys(t,titleRules)[0]||'';
const tally=(s,t)=>{const pick=t.category+'\u0000'+t.type,name=t.displayName?.trim()||'';s.picks.set(pick,(s.picks.get(pick)||0)+1);s.names.set(name,(s.names.get(name)||0)+1);s.total++;return s;};
const blank=()=>({picks:new Map(),names:new Map(),total:0});
// The usual category of a set of settled transactions (at least two thirds of them), with the title you gave them
// when you gave most of them the same one.
function usual({picks,names,total}){
 const [pick,count]=[...picks].sort((a,b)=>b[1]-a[1])[0];if(count/total<2/3)return null;
 const [category,type]=pick.split('\u0000'),[name,named]=[...names].sort((a,b)=>b[1]-a[1])[0];
 return {category,type,count,...(name&&named/total>=2/3?{displayName:name}:{})};
}
// For each payee, the category you use for it: from settled transactions (not in Needs review, not Uncategorized,
// not a linked transfer), when one category is clearly the usual one (at least two thirds of them).
export function learnedCategories(transactions,titleRules=[]){
 const seen=new Map();
 for(const t of transactions)if(settled(t))for(const key of payeeKeys(t,titleRules))seen.set(key,tally(seen.get(key)||blank(),t));
 const learned=new Map();
 for(const [key,s] of seen){const l=usual(s);if(l)learned.set(key,l);}
 return learned;
}

// Similar payees. Banks print the same payee differently: SBI cuts “RAMESH KUMAR” to “RAMESH KUM”, a card statement adds
// the branch and city (“DECATHLON SPORTS INDIA P BENGALURU”), the same person pays from another UPI ID. When no payee
// matches exactly, a similar one does: the narration's title starts with the same words, and either one name is the
// other cut short or left incomplete (“RAMESH KUM”, “Ramesh”), or the first two words agree and only what follows
// differs (a branch, a city). “Ramesh Sharma” is not “Ramesh Kumar”. Among similar payees the closest wins, by shared
// words, the first ones and the rarer ones counting most; two equally close payees with different categories suggest
// nothing. A similar payee only suggests: the row stays in Needs review until you confirm it.
const fillers=new Set(('upi up neft imps rtgs nach ach ecs pos ecom atm chq cheque inft mmt bil ift p2a p2m p2p dr cr ref txn trf transfer '+
 'payment payments paid pay purchase debit credit card online sent received to from for by via the and of at on with refund reversal '+
 'failed transaction pvt private ltd limited llp inc co company corp corporation india ind in www com net org mumbai bombay bangalore '+
 'bengaluru blr delhi gurgaon gurugram noida pune hyderabad chennai madras kolkata calcutta ahmedabad jaipur lucknow kochi cochin '+
 'chandigarh indore nagpur thane surat vadodara coimbatore mysore mysuru bhopal patna shri smt mr mrs ms sq pyu rzp razorpay payu '+
 'cashfree ccavenue billdesk').split(' '));
export function payeeWords(t){
 const title=automaticTitle(t);if(genericPayee.test(title))return [];
 return [...new Set(title.replace(/\S*@\S*/g,' ').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g,'').split(/[^a-z0-9]+/)
  .filter(w=>w.length>=2&&!/\d/.test(w)&&!fillers.has(w)))];
}
// Settled payees grouped by direction and narration words, with how many payees use each word.
export function similarPayees(transactions,titleRules=[]){
 const groups=new Map();
 for(const t of transactions){
  if(!settled(t))continue;const words=payeeWords(t);if(!words.length)continue;
  const way=t.amount<0?'out':'in',key=way+'|'+[...words].sort().join(' '),g=groups.get(key)||{...blank(),way,words,title:'',date:''};
  if(!g.date||t.date>g.date)Object.assign(g,{title:transactionLabel(t,titleRules).title,date:t.date});groups.set(key,tally(g,t));
 }
 const list=[...groups.values()],uses=new Map(),byStart=new Map();
 for(const g of list)for(const w of g.words){uses.set(w,(uses.get(w)||0)+1);const k=w.slice(0,3);if(!byStart.has(k))byStart.set(k,new Set());byStart.get(k).add(g);}
 return {list,byStart,rarity:w=>Math.log(1+(list.length+1)/((uses.get(w)||0)+1))};
}
// Two words are the same when equal or when one is the other cut short (at least three letters).
const sameWord=(a,b)=>a===b||(Math.min(a.length,b.length)>=3&&(a.startsWith(b)||b.startsWith(a)));
export function closestPayee(t,index){
 const words=payeeWords(t);if(!words.length||!index?.list.length)return null;
 const way=t.amount<0?'out':'in',weigh=(w,i)=>index.rarity(w)/(1+i/2),found=[];
 for(const g of index.byStart.get(words[0].slice(0,3))||[]){
  if(g.way!==way)continue;let lead=0;while(lead<words.length&&lead<g.words.length&&sameWord(words[lead],g.words[lead]))lead++;
  if(!(lead>=2||(lead>=1&&lead===Math.min(words.length,g.words.length))))continue;
  let hit=0,all=0;
  words.forEach((a,i)=>{const w=weigh(a,i);all+=w;if(g.words.some(b=>sameWord(a,b)))hit+=w;});
  g.words.forEach((b,i)=>{const w=weigh(b,i);all+=w;if(words.some(a=>sameWord(a,b)))hit+=w;});
  const l=usual(g);if(l&&typeAllowed(l.type,t.amount))found.push({g,l,score:hit/all});
 }
 found.sort((a,b)=>b.score-a.score||b.g.total-a.g.total);const [best,next]=found;
 if(!best||(next&&best.score-next.score<0.05&&(next.l.category!==best.l.category||next.l.type!==best.l.type)))return null;
 return {...best.l,similar:true,like:best.g.title,score:Math.round(best.score*100)/100};
}

// What earlier transactions say about this one: the payee's own (by UPI ID or title), else the closest similar payee.
export function matchFor(t,learned,index,titleRules=[]){
 const key=payeeKeys(t,titleRules).find(k=>learned.has(k)),l=key&&learned.get(key),payee=transactionLabel(t,titleRules).title;
 if(l)return typeAllowed(l.type,t.amount)?{...l,key,payee}:null;
 const c=index?closestPayee(t,index):null;return c&&{...c,payee};
}
// The category (and title) a match gives a transaction. A title you already gave it stays.
export const fromMatch=(t,m)=>({category:m.category,type:m.type,...(m.displayName&&!t.displayName?.trim()?{displayName:m.displayName}:{})});
const matches=(t,m)=>{const f=fromMatch(t,m);return f.category===t.category&&f.type===t.type&&(!f.displayName||f.displayName===t.displayName);};
// The learned category for a transaction, when it differs from the one it has and fits its direction.
export function suggestionFor(t,learned,titleRules=[],index=null){
 const m=matchFor(t,learned,index,titleRules);return m&&!matches(t,m)?m:null;
}
// New rows (an import, a phone entry) take the learned category and title; seen twice or more, they also leave Needs
// review. A row still in Needs review takes a similar payee's, and stays there for you to confirm. Your own category
// rules still come first.
export function applyLearned(rows,state){
 const titleRules=state.titleRules||[],learned=learnedCategories(state.transactions||[],titleRules),rules=state.rules||[];let n=0,similar=0,index;
 const byRule=t=>rules.some(r=>String(t.description||'').toLowerCase().includes(String(r.keyword||'').toLowerCase()));
 const out=rows.map(t=>{if(byRule(t))return t;
  const m=matchFor(t,learned,t.review?(index??=similarPayees(state.transactions||[],titleRules)):null,titleRules);if(!m)return t;
  if(m.similar)similar++;else n++;return {...t,...fromMatch(t,m),review:m.similar?true:m.count<2};});
 return {rows:out,count:n,similar};
}
// Other transactions from the same payee that do not have this category yet.
export function samePayee(transactions,t,titleRules=[]){
 const key=payeeKey(t,titleRules);if(!key)return [];
 return transactions.filter(x=>x!==t&&x.id!==t.id&&!x.transferId&&x.category!==t.category&&typeAllowed(t.type,x.amount)&&payeeKey(x,titleRules)===key);
}
