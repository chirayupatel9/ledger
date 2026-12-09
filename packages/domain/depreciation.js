// Depreciation of what you bought for work (state.assets), by block of assets on the written-down value (WDV), as the
// Income-tax Act does it: each block's opening WDV plus the year's additions less sale proceeds, at the block's rate.
// An asset put to use for fewer than 180 days in the year gets half the rate that year. Amounts are integer paise; only
// the business share of an asset's cost (and of its sale price) enters the block. Rates come from tax-rules.js.
import {rulesFor} from './tax-rules.js';
export const assetBlocks=[{id:'computers',label:'Computers and software'},{id:'furniture',label:'Furniture and fittings'},{id:'plant',label:'Other equipment (phones, cameras…)'}];
export const assetBlockIds=assetBlocks.map(b=>b.id);
const DAY=86400000;
// Days from the day it was put to use to 31 March, both counted: 3 October gives 180, 4 October 179.
export const daysInUse=(date,year)=>Math.round((Date.parse(`${year+1}-03-31T00:00:00Z`)-Date.parse(date+'T00:00:00Z'))/DAY)+1;
export const businessCost=a=>Math.round(a.costPaise*a.businessPct/100);
const inYear=(date,year)=>!!date&&date>=`${year}-04-01`&&date<=`${year+1}-03-31`;
// The year's schedule, block by block. Assets put to use before the year are in the opening WDV you enter (from last
// year's return), not added again. Sale proceeds come off the full-rate part first. A sale above the block's value
// leaves it at nil, and the excess is a short-term capital gain for your CA, not depreciation. A block whose every
// recorded asset is sold by 31 March ceases: no depreciation, and what is left of its value is a short-term capital
// loss for your CA. That assumes the opening WDV was only the assets listed here.
export function depreciationSchedule(state,{year}){
 const r=rulesFor(year).depreciation,opening=state.taxProfile?.openingWdv||{},assets=state.assets||[],sum=(xs,f)=>xs.reduce((v,x)=>v+f(x),0);
 const blocks=assetBlocks.map(b=>{
  const rate=r[b.id],open=opening[b.id]||0;
  const added=assets.filter(a=>a.block===b.id&&inYear(a.putToUseOn,year)).map(a=>({asset:a,cost:businessCost(a),half:daysInUse(a.putToUseOn,year)<r.halfRateUnderDays}));
  const sold=assets.filter(a=>a.block===b.id&&inYear(a.disposedOn,year)).map(a=>({asset:a,sale:Math.round((a.salePaise||0)*a.businessPct/100)}));
  const kept=assets.filter(a=>a.block===b.id&&a.putToUseOn<=`${year+1}-03-31`&&!(a.disposedOn&&a.disposedOn<=`${year+1}-03-31`));
  const full=sum(added.filter(x=>!x.half),x=>x.cost),half=sum(added.filter(x=>x.half),x=>x.cost),sales=sum(sold,x=>x.sale);
  let fullBase=open+full-sales,halfBase=half,gain=0;
  if(fullBase<0){halfBase+=fullBase;fullBase=0;}
  if(halfBase<0){gain=-halfBase;halfBase=0;}
  const ceased=sold.length>0&&!kept.length,loss=ceased?fullBase+halfBase:0;
  const depreciation=ceased?0:Math.round(fullBase*rate/100)+Math.round(halfBase*rate/200);
  return {...b,rate,opening:open,additions:full+half,halfAdditions:half,sales,depreciation,closing:ceased?0:fullBase+halfBase-depreciation,gain,loss,ceased,added,sold};
 }).filter(b=>b.opening||b.added.length||b.sold.length);
 return {year,blocks,total:sum(blocks,b=>b.depreciation),closing:sum(blocks,b=>b.closing),gain:sum(blocks,b=>b.gain),loss:sum(blocks,b=>b.loss)};
}
// Bank payments that bought an asset: their cost is depreciated, so they never count as a business expense too.
export const assetPayments=state=>new Set((state.assets||[]).map(a=>a.transactionId).filter(Boolean));
