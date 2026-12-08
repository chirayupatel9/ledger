import test from 'node:test';
import assert from 'node:assert/strict';
import {pdfDocument,ansi,textWidth,wrap} from '../packages/domain/pdf-writer.js';
import {invoicePdf,invoiceFileName,gstinPattern} from '../packages/domain/invoice-document.js';
import {validateLedger} from '../apps/api/dist/packages/domain/ledger-validation.js';

const latin=b=>Buffer.from(b).toString('latin1');
const invoice={id:'i1',number:'2026-007',period:'2026-10',issuedOn:'2026-10-31',dueOn:'2026-11-30',hours:17250,centsPerHour:5500,amountCents:948750,status:'sent',services:'Machine-learning engineering (model training and evaluation) for the October release'};
const profile={fromName:'Asha Rao',fromAddress:'12 MG Road\nBengaluru 560001, India',clientName:'Example Labs Inc.',clientAddress:'500 Market Street\nSan Francisco, CA 94105, USA',lutArn:'AD290426000123X'};

test('a PDF file: header, objects, a cross-reference table that points at each object, and the same bytes each time',()=>{
 const bytes=pdfDocument([{text:'Hello (world) \\ ₹5',x:50,y:800},{line:[50,790,545,790]}],{title:'T'}),s=latin(bytes);
 assert.match(s,/^%PDF-1\.4\n/);assert.match(s,/%%EOF\n$/);
 const xref=Number(s.match(/startxref\n(\d+)\n/)[1]);assert.equal(s.slice(xref,xref+4),'xref');
 const offsets=[...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m=>Number(m[1]));assert.equal(offsets.length,7);
 offsets.forEach((o,i)=>assert.equal(s.slice(o,o+`${i+1} 0 obj`.length),`${i+1} 0 obj`,`object ${i+1}`));
 const len=Number(s.match(/<< \/Length (\d+) >>\nstream\n/)[1]),start=s.indexOf('stream\n')+7;assert.equal(s.slice(start+len,start+len+10),'\nendstream');
 assert.match(s,/\(Hello \\\(world\\\) \\\\ \?5\) Tj/,'parentheses and backslashes escaped; the rupee sign is not in WinAnsi');
 assert.deepEqual(pdfDocument([{text:'x',x:1,y:1}]),pdfDocument([{text:'x',x:1,y:1}]));
 assert.equal(ansi('Café – “x”'),'Caf\xe9 \x96 \x93x\x94');
});

test('text measures and wraps in Helvetica',()=>{
 assert.equal(textWidth('$9,000.00',10),556*5/100+278*2/100+556*2/100,'digits 556, comma and point 278');
 assert.equal(textWidth('ab',10,true),11.67);
 assert.deepEqual(wrap('one two three',10,40),['one two','three']);
 assert.deepEqual(wrap('a\nb',10,100),['a','b']);
 assert.ok(wrap('x'.repeat(80),10,100).every(l=>textWidth(l,10)<=100),'a long word is broken');
});

test('the invoice reads back as text: letterhead, client, dates, hours × rate, total, LUT wording, no bank details',async()=>{
 const pdfjs=await import('../apps/web/public/vendor/pdf.mjs');
 const read=async b=>{const d=await pdfjs.getDocument({data:b.slice(),isEvalSupported:false,disableFontFace:true,verbosity:0}).promise;return (await (await d.getPage(1)).getTextContent()).items.map(i=>i.str).filter(x=>x.trim()).join('|');};
 const text=await read(invoicePdf(invoice,{profile,gstin:'29ABCDE1234F1Z5'}));
 for(const part of ['Asha Rao','INVOICE','12 MG Road','Bengaluru 560001, India','GSTIN 29ABCDE1234F1Z5','Invoice no.','2026-007','31 Oct 2026','30 Nov 2026','October 2026','Bill to','Example Labs Inc.','500 Market Street',
  'Hours','Rate (USD)','Amount (USD)','172.5','$55.00','$9,487.50','Total due','Payment as per the Independent Contractor Agreement.','LUT ARN: AD290426000123X'])assert.ok(text.includes(part),part);
 assert.match(text,/Supply meant for export of services under Letter of Undertaking/);
 const plain=await read(invoicePdf({...invoice,status:'paid',paidOn:'2026-11-24',paidCents:947750,services:undefined},{profile:{...profile,lutArn:undefined}}));
 assert.ok(!plain.includes('GSTIN')&&!plain.includes('LUT'),'no GSTIN or LUT wording unless given');
 assert.ok(plain.includes('Professional services, October 2026'));assert.ok(plain.includes('Paid 24 Nov 2026: $9,477.50 received'));
 assert.equal(invoiceFileName({number:'INV/2026/7'}),'invoice-INV-2026-7.pdf');
 // A 2,000-character description and a long name still leave the total, the terms and the LUT wording on the page.
 const long=latin(invoicePdf({...invoice,services:'Model training and evaluation for the release. '.repeat(42)},{profile:{...profile,fromName:'Venkataramanan Subramaniam Consulting Services Private'}}));
 const ys=[...long.matchAll(/ ([\d.-]+) Td \(([^)]*)\) Tj/g)].map(m=>[Number(m[1]),m[2]]);
 assert.ok(ys.every(([y])=>y>=40),'nothing below the footer');for(const t of ['Total due','LUT ARN: AD290426000123X','Payment as per the Independent Contractor Agreement.'])assert.ok(ys.some(([,x])=>x===t),t);
 assert.ok(ys.some(([,x])=>x.endsWith('\x85')),'the description is cut short with an ellipsis');
 assert.deepEqual(ys.slice(0,3).map(([y,x])=>[y,x.slice(0,8)]).filter(([,x])=>x==='INVOICE'),[[782,'INVOICE']],'INVOICE stays level with the first line of the name');
 assert.ok(gstinPattern.test('29ABCDE1234F1Z5'));assert.ok(!gstinPattern.test('29ABCDE1234F1X5'));
});

test('server validation: a stored invoice PDF and the letterhead, never a PAN',()=>{
 const ledger=extra=>({schemaVersion:2,accounts:[],transactions:[],statements:[],rules:[],...extra});
 const v=validateLedger(ledger({invoices:[{...invoice,pdfFileId:'f-1'}],taxProfile:{invoicing:{...profile,fromName:' Asha Rao ',bank:'1234'}}}));
 assert.equal(v.invoices[0].pdfFileId,'f-1');assert.deepEqual(v.taxProfile.invoicing,profile);
 assert.throws(()=>validateLedger(ledger({invoices:[{...invoice,pdfFileId:'../x'}]})),/Invalid invoice/);
 for(const bad of [{fromName:'GSTIN 29ABCDE1234F1Z5'},{lutArn:'x'.repeat(41)},{clientAddress:5}])assert.throws(()=>validateLedger(ledger({taxProfile:{invoicing:bad}})),/invoice details/,JSON.stringify(bad));
});
