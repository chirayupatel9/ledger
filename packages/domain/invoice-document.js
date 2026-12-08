// Your invoice to the client as a one-page PDF: letterhead, the client, number and dates, the month's hours at your
// rate, the USD total and, for an export of services under a Letter of Undertaking, the LUT wording. No bank details
// (payment follows your contract). The GSTIN is passed in when the PDF is made and is never part of the ledger.
import {pdfDocument,wrap,page,textWidth} from './pdf-writer.js';
export const gstinPattern=/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const usd=c=>'$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const day=d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'2-digit',month:'short',year:'numeric'});
const month=m=>new Date(m+'-15T00:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',month:'long',year:'numeric'});
export const invoiceFileName=v=>`invoice-${v.number.replace(/[^A-Za-z0-9-]/g,'-')}.pdf`;
// profile: {fromName, fromAddress, clientName, clientAddress, lutArn} (taxProfile.invoicing); gstin: typed now, optional.
export function invoicePdf(v,{profile={},gstin=''}={}){
 const L=50,R=page.width-50,items=[],grey=[0.38,0.42,0.48],text=(t,x,y,o={})=>items.push({text:t,x,y,size:10,...o});
 let y=page.height-60;
 // The name fits the left column (beside the invoice details): smaller type first, then a second line.
 const name=profile.fromName||'Your name';let nameSize=18;while(nameSize>12&&textWidth(name,nameSize,true)>300)nameSize--;
 const nameLines=wrap(name,nameSize,300,true);nameLines.forEach((l,i)=>text(l,L,y-i*(nameSize+3),{size:nameSize,bold:true}));text('INVOICE',R,y,{size:18,bold:true,align:'right',color:[0.11,0.34,0.61]});y-=(nameLines.length-1)*(nameSize+3);
 y-=18;for(const l of wrap(profile.fromAddress||'',9.5,260))text(l,L,y,{size:9.5,color:grey}),y-=13;
 if(gstin)text(`GSTIN ${gstin}`,L,y,{size:9.5,color:grey}),y-=13;
 let ry=page.height-78;for(const [k,val] of [['Invoice no.',v.number],['Date',day(v.issuedOn)],['Due',day(v.dueOn)],['Period',month(v.period)]]){text(k,R-130,ry,{size:9.5,color:grey});text(val,R,ry,{size:9.5,bold:true,align:'right'});ry-=14;}
 y=Math.min(y,ry)-18;items.push({line:[L,y,R,y]});y-=24;
 text('Bill to',L,y,{size:9,bold:true,color:grey});y-=15;text(profile.clientName||'Client',L,y,{size:11,bold:true});y-=14;
 for(const l of wrap(profile.clientAddress||'',9.5,300))text(l,L,y,{size:9.5,color:grey}),y-=13;
 y-=22;const cols={desc:L,hours:R-210,rate:R-100,amount:R};
 text('Description',cols.desc,y,{size:9,bold:true,color:grey});text('Hours',cols.hours,y,{size:9,bold:true,color:grey,align:'right'});text('Rate (USD)',cols.rate,y,{size:9,bold:true,color:grey,align:'right'});text('Amount (USD)',cols.amount,y,{size:9,bold:true,color:grey,align:'right'});
 y-=8;items.push({line:[L,y,R,y]});y-=18;
 // The description fits the space left above the totals and terms (about 210pt): smaller type first, then it is cut
 // short with an ellipsis, so the total and the export wording always stay on the page.
 const services=v.services||`Professional services, ${month(v.period)}`,top=y,room=top-210;
 let size=10,lh=13,desc=wrap(services,size,cols.hours-L-70);
 if(desc.length*lh>room){size=8.5;lh=11;desc=wrap(services,size,cols.hours-L-70);}
 const fit=Math.max(1,Math.floor(room/lh));if(desc.length>fit){desc=desc.slice(0,fit);let last=desc[fit-1];while(last&&textWidth(last+'…',size)>cols.hours-L-70)last=last.slice(0,-1);desc[fit-1]=last.replace(/\s+$/,'')+'…';}
 desc.forEach((l,i)=>text(l,cols.desc,top-i*lh,{size}));
 text((v.hours/100).toLocaleString('en-US',{maximumFractionDigits:2}),cols.hours,top,{align:'right'});text(usd(v.centsPerHour),cols.rate,top,{align:'right'});text(usd(v.amountCents),cols.amount,top,{align:'right'});
 y=top-desc.length*lh-8;items.push({line:[L,y,R,y]});y-=22;
 text('Total due',cols.rate,y,{size:11,bold:true,align:'right'});text(usd(v.amountCents),cols.amount,y,{size:13,bold:true,align:'right'});
 if(v.status==='paid'){y-=18;text(`Paid ${day(v.paidOn)}${v.paidCents&&v.paidCents!==v.amountCents?`: ${usd(v.paidCents)} received`:''}`,cols.amount,y,{size:9.5,color:[0.05,0.42,0.17],align:'right'});}
 y-=40;text('Payment as per the Independent Contractor Agreement.',L,y,{size:9.5});
 if(profile.lutArn){y-=24;for(const l of wrap('Supply meant for export of services under Letter of Undertaking without payment of integrated tax (IGST).',9.5,R-L))text(l,L,y,{size:9.5}),y-=13;text(`LUT ARN: ${profile.lutArn}`,L,y,{size:9.5,bold:true});}
 text(`Invoice ${v.number}`,L,40,{size:8,color:grey});
 return pdfDocument(items,{title:`Invoice ${v.number}`});
}
