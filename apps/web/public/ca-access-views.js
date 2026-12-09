import {fmtDate,istDate} from './format.js';
import {btn,input,pill} from './ui.js';
import {istToday,latestUntil} from './ca-access.js';
// CA access (ca-access.js, enforced by the server). For you: Settings → Your CA, to add your CA by email with the last
// day they can open your ledger, see when they last did, change the day or revoke. For your CA: the ledgers shared with
// them (on their Overview), and the banner while one is open.
export function createCaAccessViews({api,esc,icon,toast,ownerURL}){
 let data=null,error='',busy=false,draft={email:'',name:'',until:''},link='',sharedList=null;
 const when=at=>{const d=new Date(at);return `${fmtDate(istDate(at))}, ${d.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'})}`;};
 const status=g=>g.status==='active'?pill('Active','ok'):g.status==='invited'?pill('Invited · no login yet','review'):g.status==='ended'?pill('Ended','review'):pill('Revoked','review');
 function row(g){
  const open=g.status==='active'||g.status==='invited',today=data.today;
  return `<div class="invite-row ca-row" data-ca="${esc(g.id)}"><div><b>${esc(g.name||g.email)}</b>${g.name?` <span class="sub">${esc(g.email)}</span>`:''}
   <p class="sub">${open?`Until ${fmtDate(g.expiresOn)}`:g.status==='ended'?`Ended ${fmtDate(g.expiresOn)}`:`Revoked ${fmtDate(istDate(g.revokedAt))}`} · ${g.lastViewedAt?`last opened ${when(g.lastViewedAt)}`:'not opened yet'}</p></div>
   ${status(g)}<div class="ca-row-actions">${input({type:'date',name:'until','aria-label':`Last day for ${g.name||g.email}`,value:open?g.expiresOn:'',min:today,max:latestUntil(today),'data-ca-until':g.id})}
   ${btn(open?'Change day':'Give access again',{data:{'ca-extend':g.id}})}${open?btn('Revoke',{variant:'danger',data:{'ca-revoke':g.id}}):''}</div></div>`;
 }
 function inner(){
  const today=data?.today||istToday();
  return `<div class="card-head"><div><h2>Your CA</h2><p class="sub">Let your chartered accountant open your ledger from their own login. They see Transactions, Statements (with the original files), Reports and the Tax page, and can change categories, tax tags, business shares and the Tax page. Their changes appear in your Change history under their name, and you can undo them. Two-step verification must be on for their login.</p></div></div><div class="settings-body">
   ${data?'':'<p class="sub"><span class="spinner" aria-hidden="true"></span> Loading…</p>'}${error?`<p class="notice error" role="alert">${esc(error)}</p>`:''}
   ${link?`<div class="notice"><p>Email is off on this server, so send your CA this link to create their login:</p><p><code class="ca-link">${esc(link)}</code></p></div>`:''}
   ${data?`<form id="ca-form" class="invite-form ca-form">${input({type:'email',name:'email',maxlength:254,required:true,placeholder:'ca@example.com','aria-label':'Your CA’s email address',value:draft.email})}
    ${input({name:'name',maxlength:80,placeholder:'Name (optional)','aria-label':'Your CA’s name',value:draft.name,autocomplete:'off'})}
    <label class="ca-until">Until ${input({type:'date',name:'until',required:true,value:draft.until||data.defaultUntil,min:today,max:latestUntil(today),'aria-label':'Last day they can open your ledger'})}</label>
    ${btn(`${busy?'<span class="spinner" aria-hidden="true"></span>':icon('plus',12)} Add CA`,{variant:'primary',type:'submit',disabled:busy})}</form>
    <p class="sub">The default is 31 July, the filing deadline. ${data.mailEnabled?'They get an email with a link to open it (or to create their login).':''}</p>
    ${data.grants.length?`<div class="invite-list">${data.grants.map(row).join('')}</div>`:''}`:''}</div>`;
 }
 const card=()=>`<div class="card settings-card" id="ca-access">${inner()}</div>`;
 function paint(){const el=document.querySelector('#ca-access');if(el){el.innerHTML=inner();wire();}}
 async function load(){try{data=await api('/api/access');error='';}catch(e){error=e.message;data=data||null;}paint();}
 async function send(path,options,message,sent=()=>{}){busy=true;paint();try{const d=await api(path,options);data=d;error='';link=d.link||'';sent(d);toast(message(d));}catch(e){error=e.message;}finally{busy=false;paint();}}
 const json=(method,body)=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 function wire(){
  const form=document.querySelector('#ca-form');
  if(form){form.oninput=()=>{draft={email:form.email.value,name:form.name.value,until:form.until.value};};
   form.onsubmit=e=>{e.preventDefault();const f=new FormData(form),email=String(f.get('email')||'').trim(),name=String(f.get('name')||'').trim(),expiresOn=String(f.get('until')||'');if(!email)return;
    send('/api/access',json('POST',{email,name,expiresOn}),d=>d.needsInvite?`${email} needs a Ledger login first: ask the workspace owner to invite them.`:d.emailed?`${name||email} can open your ledger until ${fmtDate(expiresOn)}. An email is on its way.`:`${name||email} can open your ledger until ${fmtDate(expiresOn)}.`,()=>{draft={email:'',name:'',until:''};});};}
  document.querySelectorAll('[data-ca-extend]').forEach(el=>el.onclick=()=>{const id=el.dataset.caExtend,day=document.querySelector(`[data-ca-until="${CSS.escape(id)}"]`)?.value;if(!day){error='Choose the last day first.';paint();return;}
   send('/api/access/'+encodeURIComponent(id),json('PATCH',{expiresOn:day}),()=>`Access until ${fmtDate(day)}`);});
  document.querySelectorAll('[data-ca-revoke]').forEach(el=>el.onclick=()=>{const g=data.grants.find(x=>x.id===el.dataset.caRevoke);if(!g||!confirm(`Revoke ${g.name||g.email}’s access now? They can no longer open your ledger.`))return;
   send('/api/access/'+encodeURIComponent(g.id),{method:'DELETE'},()=>`${g.name||g.email} can no longer open your ledger`);});
 }
 function bind(){if(!document.querySelector('#ca-access'))return;if(data===null&&!busy)load();else wire();}
 // For a CA, on their own Overview: the ledgers shared with them. Opening one needs two-step verification on.
 async function loadShared(){try{sharedList=await api('/api/shared');}catch{sharedList={ledgers:[]};}const el=document.querySelector('#ca-shared');if(el)el.outerHTML=sharedStrip();}
 function sharedStrip(){
  if(sharedList===null){loadShared();return '<div id="ca-shared" hidden></div>';}
  if(!sharedList.ledgers.length)return '<div id="ca-shared" hidden></div>';
  return `<div id="ca-shared" class="review-strip ca-shared">${sharedList.ledgers.map(l=>`<div class="review-icon">${icon('shield',18)}</div><div><b>${esc(l.name)} shared their ledger with you as their CA.</b><p>Until ${fmtDate(l.expiresOn)}. ${sharedList.twoFactorEnabled?'You can view it and change tax details.':'Turn on two-step verification to open it.'}</p></div>
   ${sharedList.twoFactorEnabled?`<a class="btn primary" href="${esc(ownerURL(l.owner))}" data-ca-open="${esc(l.owner)}">Open ${icon('chevron',12)}</a>`:`<a class="btn" href="/security">Set up two-step verification ${icon('chevron',12)}</a>`}`).join('')}</div>`;
 }
 // While your CA has your ledger open.
 const banner=shared=>`<div class="demo-banner ca-banner">${icon('shield',14)}<span><b>${esc(shared.name)}’s ledger</b> · You’re their CA until ${fmtDate(shared.expiresOn)}. You can change categories, tax tags, business shares and the Tax page; the rest is view-only.</span><a href="/">Back to my ledger ${icon('chevron',11)}</a></div>`;
 return {card,bind,sharedStrip,banner};
}
