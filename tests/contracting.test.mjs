import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceAmount,nextInvoiceNumber,invoiceDraft,invoiceSummary,effectiveRates,addDays} from '../packages/domain/contracting.js';
import {taxEstimate} from '../packages/domain/tax-profile.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

const scenario={fromMonth:'2026-05',hoursPerMonth:20000,rateE4:950000,expensesPaise:40000000};
const rate=(id,effectiveFrom,dollars,note)=>({id,effectiveFrom,centsPerHour:dollars*100,...(note?{note}:{})});
const invoice=(id,number,period,extra={})=>({id,number,period,hours:20000,centsPerHour:4500,amountCents:900000,issuedOn:`${period}-28`,dueOn:addDays(`${period}-28`,30),status:'sent',...extra});

test('invoice amounts are hours × rate to the cent',()=>{
 assert.equal(invoiceAmount(20000,4500),900000,'200 h at $45 = $9,000.00');
 assert.equal(invoiceAmount(17250,5500),948750,'172.5 h at $55 = $9,487.50');
 assert.equal(invoiceAmount(1,4500),45,'0.01 h at $45 = $0.45');
 assert.equal(invoiceAmount(1,3333),33,'half a cent rounds to the nearest cent');
});

test('invoice numbers run per tax year and follow the highest one',()=>{
 assert.equal(nextInvoiceNumber([],2026),'2026-001');
 assert.equal(nextInvoiceNumber([{number:'2026-001'},{number:'2026-003'},{number:'2025-012'},{number:'MISC'}],2026),'2026-004','a removed 002 leaves a gap; numbers are never reused');
 assert.equal(nextInvoiceNumber([{number:'2026-099'}],2026),'2026-100');
});

test('a draft takes the rate in force on the 1st of its month, never a later one',()=>{
 const state=r=>({rates:r,taxProfile:{scenario},invoices:[invoice('a','2026-001','2026-11')]});
 const jan=invoiceDraft(state([rate('r1','2026-04-01',45),rate('r2','2027-01-01',55)]),{period:'2027-01',today:'2027-02-03'});
 assert.deepEqual(jan,{number:'2026-002',period:'2027-01',hours:20000,centsPerHour:5500,amountCents:1100000,issuedOn:'2027-01-31',dueOn:'2027-03-02',status:'draft'});
 assert.equal(invoiceDraft(state([rate('r1','2026-04-01',45),rate('r2','2027-01-15',55)]),{period:'2027-01',today:'2027-02-03'}).centsPerHour,4500,'a raise from 15 Jan starts with February');
 const early=invoiceDraft(state([rate('r1','2026-04-01',45)]),{period:'2026-12',today:'2026-12-08'});
 assert.deepEqual([early.issuedOn,early.dueOn],['2026-12-08','2027-01-07'],'issued today when the month has not ended; due 30 days later');
 const future=invoiceDraft(state([rate('r1','2026-04-01',45)]),{period:'2027-01',today:'2026-12-08'});
 assert.deepEqual([future.issuedOn,future.dueOn],['2027-01-31','2027-03-02'],'a month not yet started is issued at its end, never before it');
 assert.equal(invoiceDraft({taxProfile:{scenario:{...scenario,centsPerHour:4500,raise:{centsPerHour:5500,from:'2027-01-01'}}}},{period:'2027-02',today:'2027-03-01'}).centsPerHour,5500,'without a history, the assumptions’ raise is used');
});

test('the year’s invoices: billed, received after fees, outstanding, overdue and drafts',()=>{
 const list=[invoice('a','2026-001','2026-10',{status:'paid',paidOn:'2026-11-20',paidCents:899000}),invoice('b','2026-002','2026-11'),invoice('c','2026-003','2026-12',{status:'draft'}),invoice('d','2025-009','2026-03',{status:'paid',paidOn:'2026-04-10'})];
 const s=invoiceSummary(list,{year:2026,today:'2027-01-05'});
 assert.deepEqual([s.count,s.billed,s.received,s.outstanding,s.overdue.map(v=>v.number),s.drafts,s.fees],[3,1800000,899000,900000,['2026-002'],1,1000],'March 2026 belongs to last year; November was due 28 Dec');
 assert.deepEqual(invoiceSummary(list,{year:2026,today:'2026-12-20'}).overdue,[]);
});

test('the estimate uses your rate history over the assumptions’ rate',()=>{
 const p={year:2026,regime:'new',method:'actual',scenario:{...scenario,centsPerHour:4000}};
 const e=taxEstimate(p,{today:'2026-12-08',rates:[rate('r1','2026-04-01',45),rate('r2','2027-01-01',55)]});
 assert.deepEqual(e.projection.months.slice(7,9).map(m=>[m.month,m.centsPerHour]),[['2026-12',4500],['2027-01',5500]]);
 assert.equal(e.tax,280566000,'₹28,05,660, as with the raise in PR 2');
 assert.equal(taxEstimate(p,{today:'2026-12-08',rates:[]}).projection.months[0].centsPerHour,4000,'no history: the assumptions’ rate');
 assert.deepEqual(taxEstimate({year:2026,scenario:{hoursPerMonth:20000,rateE4:950000}},{today:'2026-12-08',rates:[rate('r1','2026-04-01',45)]}).ready,true,'a history is enough without an assumptions’ rate');
 assert.deepEqual(effectiveRates({rates:[],taxProfile:{scenario:{centsPerHour:4500}}}),[{effectiveFrom:'0000-01-01',centsPerHour:4500}]);
 const late=taxEstimate({year:2026,scenario:{fromMonth:'2026-05',hoursPerMonth:20000,rateE4:950000}},{today:'2026-12-08',rates:[rate('r2','2027-01-01',55)]});
 assert.deepEqual([late.ready,late.missing],[false,['hourly rate for May 2026']],'a history that starts after the first projected month asks for an earlier rate instead of failing');
});

const ledger=extra=>({schemaVersion:2,accounts:[],transactions:[],statements:[],rules:[],...extra});
test('server validation of rates and invoices',()=>{
 const v=validateLedger(ledger({rates:[rate('r2','2027-01-01',55,' raise agreed '),rate('r1','2026-04-01',45)],
  invoices:[invoice('b','2026-002','2026-11',{amountCents:1,paidOn:'2026-12-01',paidCents:5}),invoice('a','2026-001','2026-10',{status:'paid',paidOn:'2026-11-20',paidCents:899000,services:' ML engineering ',extra:'x'})]}));
 assert.deepEqual(v.rates.map(r=>[r.effectiveFrom,r.centsPerHour,r.note]),[['2026-04-01',4500,undefined],['2027-01-01',5500,'raise agreed']],'sorted by date');
 assert.deepEqual(v.invoices.map(i=>[i.number,i.amountCents,i.status,i.paidOn,i.paidCents,i.services]),[['2026-001',900000,'paid','2026-11-20',899000,'ML engineering'],['2026-002',900000,'sent',undefined,undefined,undefined]],'the amount is recomputed; a sent invoice keeps no payment; unknown fields dropped');
 assert.equal('rates' in validateLedger(ledger({rates:[],invoices:[]})),false);
 assert.deepEqual(validateLedger(ledger({taxProfile:{scenario:{centsPerHour:4500,raise:{centsPerHour:5500,from:'2027-01-01'}}}})).taxProfile.scenario.centsPerHour,4500,'older tabs can still save the assumptions’ rate');
 const bad={rates:[[rate('r1','2026-04-01',0)],[rate('r1','2026-04-01',45),rate('r2','2026-04-01',50)],[rate('r1','2026-02-30',45)],[rate('r1','2026-04-01',45,'PAN ABCDE1234F')],Array.from({length:101},(_,i)=>rate('r'+i,addDays('2026-04-01',i),45))],
  invoices:[[invoice('a','2026-001','2026-10'),invoice('b','2026-001','2026-11')],[invoice('a','2026 001','2026-10')],[invoice('a','2026-001','2026-10',{period:'2026-13'})],[invoice('a','2026-001','2026-10',{dueOn:'2026-10-01'})],[invoice('a','2026-001','2026-10',{hours:0})],
   [invoice('a','2026-001','2026-10',{status:'paid'})],[invoice('a','2026-001','2026-10',{status:'paid',paidOn:'2026-10-01'})],[invoice('a','2026-001','2026-10',{status:'void'})],[invoice('a','2026-001','2026-10',{services:'abcde1234f'})],Array.from({length:601},(_,i)=>invoice('i'+i,'N'+i,'2026-10'))]};
 for(const [key,cases] of Object.entries(bad))for(const list of cases)assert.throws(()=>validateLedger(ledger({[key]:list})),/rate|invoice|Invoice|paid/,`${key}: ${JSON.stringify(list[0]).slice(0,90)}`);
 assert.throws(()=>validateLedger(ledger({invoices:[invoice('a','2026-001','2026-10'),invoice('b','2026-001','2026-11')]})),/Invoice number 2026-001 is used twice/);
});
