// Your CA (chartered accountant), with their own Ledger login, can open your ledger while you allow it: view your
// transactions, statements, reports and the Tax page, and change tax details only. The server checks every change a CA
// saves against the ledger as it was: categories, types, tax tags and business shares on transactions, and the Tax
// page's records (transfers from abroad, assets, tax payments, its assumptions), nothing else. Transactions can't be
// added, removed or reordered, stored files can't be added or dropped (a dropped file is deleted for good), and your
// invoicing details stay yours.
const transactionFields=new Set(['category','type','taxTag','business','review']);
const taxParts=new Set(['transactions','remittances','assets','taxPayments','taxProfile']);
export const caLimit='As their CA you can change categories, tax tags and business shares on transactions, and the Tax page. Everything else is view-only.';
// Deep equality of JSON values; a missing property and one set to undefined are the same.
export function same(a,b){
 if(a===b)return true;
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a))return a.length===b.length&&a.every((x,i)=>same(x,b[i]));
 for(const k of new Set([...Object.keys(a),...Object.keys(b)]))if(!same(a[k],b[k]))return false;
 return true;
}
const fileRefs=s=>[...(s?.statements||[]).map(x=>x.fileId),...(s?.transactions||[]).flatMap(t=>(t.receipts||[]).map(r=>r.id)),...(s?.receipts||[]).map(r=>r.fileId),
 ...(s?.remittances||[]).map(r=>r.fircFileId),...(s?.invoices||[]).map(v=>v.pdfFileId)].filter(Boolean).sort();
// Why a CA's save is refused (before and after are validated ledgers), or null when it only changes tax details.
export function caChangeProblem(before,after){
 for(const key of new Set([...Object.keys(before||{}),...Object.keys(after||{})]))if(!taxParts.has(key)&&!same(before[key],after[key]))return caLimit;
 const was=before.transactions||[],now=after.transactions||[];
 if(was.length!==now.length||was.some((t,i)=>t.id!==now[i].id))return 'As their CA you can’t add, remove or reorder transactions. Ask them to.';
 for(let i=0;i<was.length;i++)for(const f of new Set([...Object.keys(was[i]),...Object.keys(now[i])]))if(!transactionFields.has(f)&&!same(was[i][f],now[i][f]))return caLimit;
 if(!same(before.taxProfile?.invoicing,after.taxProfile?.invoicing))return 'Invoicing details (names, addresses, LUT) stay with the account’s owner.';
 if(!same(fileRefs(before),fileRefs(after)))return 'As their CA you can’t add or remove stored files (statement originals, receipts, FIRC copies, invoice PDFs).';
 return null;
}
// Access runs to the end of the day you choose, in India. The default is the filing deadline that comes next:
// 31 July (for the tax year that ended on 31 March).
export const istToday=(at=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
export function defaultUntil(today){const y=+today.slice(0,4);return today<=`${y}-07-31`?`${y}-07-31`:`${y+1}-07-31`;}
const addDays=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
export const latestUntil=today=>addDays(today,730);
// A date you can give: a real day, from today up to two years ahead.
export function untilProblem(day,today){
 if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)return 'Choose the last day your CA can open your ledger.';
 if(day<today)return 'Choose today or a later day.';
 if(day>latestUntil(today))return 'Choose a day within two years.';
 return null;
}
// What the owner sees for each CA: invited (no login yet), active, ended (the day passed) or revoked.
export function accessStatus(grant,today){return grant.revokedAt?'revoked':grant.expiresOn<today?'ended':grant.hasAccount?'active':'invited';}
