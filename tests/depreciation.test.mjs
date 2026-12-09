import test from 'node:test';
import assert from 'node:assert/strict';
import {daysInUse,depreciationSchedule,businessCost,assetPayments} from '../packages/domain/depreciation.js';
import {businessExpenses,businessSuggestions} from '../packages/domain/business.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

const r=n=>n*100;
const asset=(id,name,block,rupees,putToUseOn,extra={})=>({id,name,block,costPaise:r(rupees),putToUseOn,businessPct:100,...extra});
// A laptop bought on 15 Oct (168 days in use: half rate), a chair in May, a phone used 60% for work, and ₹50,000 of
// computers carried from last year.
const laptop=asset('a1','MacBook Pro','computers',180000,'2026-10-15'),chair=asset('a2','Desk chair','furniture',24000,'2026-05-10'),phone=asset('a3','Phone','plant',80000,'2026-06-01',{businessPct:60});

test('days in use count both ends: 3 October is 180 days, 4 October 179',()=>{
 assert.equal(daysInUse('2026-10-03',2026),180);assert.equal(daysInUse('2026-10-04',2026),179);
 assert.equal(daysInUse('2026-10-15',2026),168);assert.equal(daysInUse('2027-03-31',2026),1);assert.equal(daysInUse('2026-04-01',2026),365);
});

test('block WDV: opening plus additions at full or half rate',()=>{
 const d=depreciationSchedule({assets:[laptop,chair,phone],taxProfile:{openingWdv:{computers:r(50000)}}},{year:2026});
 const by=Object.fromEntries(d.blocks.map(b=>[b.id,[b.opening,b.additions,b.halfAdditions,b.depreciation,b.closing]]));
 assert.deepEqual(by.computers,[r(50000),r(180000),r(180000),r(20000+36000),r(174000)],'40% of ₹50,000 + 20% of ₹1,80,000');
 assert.deepEqual(by.furniture,[0,r(24000),0,r(2400),r(21600)],'10% of ₹24,000');
 assert.deepEqual(by.plant,[0,r(48000),0,r(7200),r(40800)],'60% of ₹80,000 enters the block; 15% of that');
 assert.equal(d.total,r(65600));assert.equal(businessCost(phone),r(48000));
 const edge=depreciationSchedule({assets:[asset('x','A','computers',100000,'2026-10-03'),asset('y','B','computers',100000,'2026-10-04')]},{year:2026});
 assert.equal(edge.blocks[0].depreciation,r(40000+20000),'180 days is full rate, 179 is half');
});

test('sales come off the block; a sale above it is a gain, not depreciation',()=>{
 const old=asset('o','Old laptop','computers',90000,'2023-06-01',{disposedOn:'2026-12-01',salePaise:r(20000)});
 const d=depreciationSchedule({assets:[laptop,old],taxProfile:{openingWdv:{computers:r(50000)}}},{year:2026});
 assert.deepEqual([d.blocks[0].sales,d.blocks[0].depreciation,d.blocks[0].closing],[r(20000),r(12000+36000),r(30000+180000-48000)],'old assets are in the opening WDV, not added again');
 const big=depreciationSchedule({assets:[laptop,{...old,salePaise:r(250000)}],taxProfile:{openingWdv:{computers:r(50000)}}},{year:2026});
 assert.deepEqual([big.blocks[0].depreciation,big.blocks[0].closing,big.gain],[0,0,r(20000)],'₹2,50,000 sold against ₹2,30,000 in the block');
 assert.deepEqual(depreciationSchedule({assets:[asset('n','Next year','computers',1000,'2027-04-02')]},{year:2026}).blocks,[],'next year’s purchase is not in this year');
});

test('a block whose every asset is sold ceases: no depreciation, the rest is a short-term loss',()=>{
 // ₹50,000 of computers carried in (one old laptop), sold in December for ₹20,000, nothing bought.
 const old=asset('o','Old laptop','computers',90000,'2023-06-01',{disposedOn:'2026-12-01',salePaise:r(20000)}),st={assets:[old,chair],taxProfile:{openingWdv:{computers:r(50000)}}};
 const d=depreciationSchedule(st,{year:2026}),c=d.blocks.find(b=>b.id==='computers');
 assert.deepEqual([c.ceased,c.depreciation,c.closing,c.loss,c.gain],[true,0,0,r(30000),0],'₹50,000 less ₹20,000 sold: a ₹30,000 loss, not ₹12,000 of depreciation');
 assert.deepEqual([d.total,d.loss],[r(2400),r(30000)],'the furniture block still depreciates');
 // Sold for more than the block: a gain, and nothing left to lose.
 const up=depreciationSchedule({...st,assets:[{...old,salePaise:r(60000)}]},{year:2026}).blocks[0];
 assert.deepEqual([up.ceased,up.gain,up.loss,up.depreciation],[true,r(10000),0,0]);
 // A laptop bought this year and sold before March empties the block too.
 const flip=depreciationSchedule({assets:[{...laptop,disposedOn:'2027-02-01',salePaise:r(150000)}]},{year:2026}).blocks[0];
 assert.deepEqual([flip.ceased,flip.loss,flip.depreciation],[true,r(30000),0]);
 // Something still in use keeps the block going; a sale after 31 March is next year's.
 assert.equal(depreciationSchedule({...st,assets:[old,laptop]},{year:2026}).blocks[0].ceased,false);
 const later=depreciationSchedule({...st,assets:[{...old,disposedOn:'2027-04-10'}]},{year:2026}).blocks[0];
 assert.deepEqual([later.ceased,later.depreciation,later.sales],[false,r(20000),0]);
 // Opening WDV with no assets listed is not treated as an emptied block.
 assert.equal(depreciationSchedule({taxProfile:{openingWdv:{computers:r(50000)}}},{year:2026}).blocks[0].ceased,false);
});

test('a purchase linked to an asset is depreciated, never also an expense',()=>{
 const pay={id:'t1',date:'2026-10-15',description:'APPLE INDIA',amount:-r(180000),account:'A',accountId:'a',category:'Shopping',type:'Expense',taxTag:'business-expense',business:{head:'other',pct:100}};
 const st={transactions:[pay,{...pay,id:'t2',business:undefined}],assets:[{...laptop,transactionId:'t1'},{...chair,transactionId:'t2'}]};
 assert.deepEqual([...assetPayments(st)],['t1','t2']);
 assert.equal(businessExpenses(st,{year:2026}).total,0);assert.equal(businessSuggestions(st,{year:2026}).length,0);
});

test('server validation of assets and opening values',()=>{
 const account={id:'a',name:'HDFC',bank:'HDFC',type:'Savings',last4:'',currency:'INR',archived:false};
 const t=(id,amount)=>({id,date:'2026-10-15',description:'APPLE',amount,account:'HDFC',accountId:'a',category:'Shopping',type:amount<0?'Expense':'Income',source:'message'});
 const ledger=extra=>({schemaVersion:2,accounts:[account],transactions:[t('t1',-r(180000)),t('t2',r(5))],statements:[],rules:[],...extra});
 const v=validateLedger(ledger({assets:[{...laptop,name:' MacBook Pro ',transactionId:'t1',note:'x'},{...chair,transactionId:'t1'},{...phone,transactionId:'t2'},{...asset('o','Old','computers',90000,'2023-06-01'),disposedOn:'2026-12-01',salePaise:0}],taxProfile:{openingWdv:{computers:r(50000),furniture:0,boats:5}}}));
 assert.deepEqual(v.assets.map(a=>[a.id,a.name,a.transactionId,a.salePaise]),[['o','Old',undefined,0],['a2','Desk chair',undefined,undefined],['a3','Phone',undefined,undefined],['a1','MacBook Pro','t1',undefined]],'sorted by date; a second link and a credit are dropped');
 assert.deepEqual(v.taxProfile.openingWdv,{computers:r(50000),furniture:0});
 for(const a of [{...laptop,block:'cars'},{...laptop,costPaise:0},{...laptop,businessPct:0},{...laptop,businessPct:101},{...laptop,putToUseOn:'2026-02-30'},{...laptop,name:''},{...laptop,name:'ABCDE1234F'},
  {...laptop,disposedOn:'2026-10-14'},{...laptop,salePaise:100},{...laptop,disposedOn:'2026-12-01',salePaise:-1},{...laptop,transactionId:'../x'}])
  assert.throws(()=>validateLedger(ledger({assets:[a]})),/Invalid asset/,JSON.stringify(a).slice(0,100));
 assert.throws(()=>validateLedger(ledger({assets:[laptop,laptop]})),/Invalid asset/);
 assert.throws(()=>validateLedger(ledger({taxProfile:{openingWdv:{computers:-1}}})),/Invalid tax/);
});
