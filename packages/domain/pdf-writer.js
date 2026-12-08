// A small PDF writer for one-page documents of text and lines, in the standard Helvetica fonts (no embedded font, no
// dependency). Text is WinAnsi: characters outside it become "?". Coordinates are points from the bottom-left of an A4
// page (595 × 842). Deterministic: the same input gives the same bytes (no dates or ids in the file).
export const page={width:595,height:842};
// Helvetica advance widths (per 1000 units) for the characters used in amounts and short labels; others use 556,
// close to the average for digits and lower-case letters.
const widths={regular:{' ':278,'.':278,',':278,'$':556,'-':333,'/':278,':':278,'(':333,')':333,'%':889,'#':556,A:667,B:667,C:722,D:722,E:667,F:611,G:778,H:722,I:278,J:500,K:667,L:556,M:833,N:722,O:778,P:667,Q:778,R:722,S:667,T:611,U:722,V:667,W:944,X:667,Y:667,Z:611,a:556,b:556,c:500,d:556,e:556,f:278,g:556,h:556,i:222,j:222,k:500,l:222,m:833,n:556,o:556,p:556,q:556,r:333,s:500,t:278,u:556,v:500,w:722,x:500,y:500,z:500},
 bold:{' ':278,'.':278,',':278,'$':556,'-':333,'/':278,':':333,'(':333,')':333,'%':889,'#':556,A:722,B:722,C:722,D:722,E:667,F:611,G:778,H:722,I:278,J:556,K:722,L:611,M:833,N:722,O:778,P:667,Q:778,R:722,S:667,T:611,U:722,V:667,W:944,X:667,Y:667,Z:611,a:556,b:611,c:556,d:611,e:556,f:333,g:611,h:611,i:278,j:278,k:556,l:278,m:889,n:611,o:611,p:611,q:611,r:389,s:556,t:333,u:611,v:556,w:778,x:556,y:556,z:500}};
// WinAnsi (cp1252) for the characters a name or address may use; everything else is replaced.
const winAnsi=ch=>{const c=ch.charCodeAt(0);if(c>=32&&c<127||c>=160&&c<=255)return ch;return {'–':'\x96','—':'\x97','‘':'\x91','’':'\x92','“':'\x93','”':'\x94','•':'\x95','€':'\x80','…':'\x85'}[ch]||'?';};
export const ansi=s=>[...String(s??'')].map(winAnsi).join('');
export const textWidth=(s,size,bold=false)=>[...ansi(s)].reduce((v,ch)=>v+((bold?widths.bold:widths.regular)[ch]??556),0)*size/1000;
const literal=s=>'('+ansi(s).replace(/[\\()]/g,m=>'\\'+m)+')';
const n=v=>Number(v.toFixed(2)).toString();
// Lines of text that fit a width, breaking at spaces (and inside a word only when it alone is too long).
export function wrap(s,size,width,bold=false){
 const out=[];for(const para of String(s??'').split(/\r?\n/)){let line='';for(const word of para.split(/\s+/).filter(Boolean)){
  const next=line?line+' '+word:word;if(textWidth(next,size,bold)<=width){line=next;continue;}if(line)out.push(line);line=word;
  while(textWidth(line,size,bold)>width){let i=line.length;while(i>1&&textWidth(line.slice(0,i),size,bold)>width)i--;out.push(line.slice(0,i));line=line.slice(i);}}
  out.push(line);}
 return out;
}
// items: {text, x, y, size, bold, align:'left'|'right', color:[r,g,b]} and {line:[x1,y1,x2,y2], width, color}.
export function pdfDocument(items,{title=''}={}){
 const ops=[];
 for(const it of items){
  if(it.line){const [x1,y1,x2,y2]=it.line,c=it.color||[0.8,0.82,0.85];ops.push(`${c.map(n).join(' ')} RG ${n(it.width||0.6)} w ${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`);continue;}
  const size=it.size||10,x=it.align==='right'?it.x-textWidth(it.text,size,it.bold):it.x,c=it.color||[0.09,0.13,0.2];
  ops.push(`BT ${c.map(n).join(' ')} rg /${it.bold?'F2':'F1'} ${n(size)} Tf ${n(x)} ${n(it.y)} Td ${literal(it.text)} Tj ET`);
 }
 const stream=ops.join('\n'),font=(name,base)=>`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`;
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
  font('F1','Helvetica'),font('F2','Helvetica-Bold'),`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,`<< /Title ${literal(title)} /Producer (Ledger) >>`];
 let out='%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';const offsets=[];
 objects.forEach((o,i)=>{offsets.push(out.length);out+=`${i+1} 0 obj\n${o}\nendobj\n`;});
 const xref=out.length;
 out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objects.length+1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
 return Uint8Array.from(out,ch=>ch.charCodeAt(0));
}
