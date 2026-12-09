import { Controller, Get, Post, Patch, Delete, Put, Req, Res, Param, Body, UseGuards, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { pool } from './database.js';
import { config } from './config.js';
import { enqueueEmail } from './mail.js';
import { SessionGuard, type UserRequest } from './security.js';
import { LedgerService, fileIds } from './ledger.js';
import { caAccessEmail } from '../../../packages/domain/emails.js';
import { istToday, defaultUntil, untilProblem, accessStatus } from '../../../packages/domain/ca-access.js';
// CA access (packages/domain/ca-access.js). You add your CA by email and choose the last day; they open your ledger from
// their own login, with two-step verification on, until that day or until you revoke it. Every check is here, on the
// server: the browser only hides what a CA can't use.
const open=`a.revoked_at IS NULL AND a.expires_on>=(now() AT TIME ZONE 'Asia/Kolkata')::date`;
const shownDay=(day:string)=>new Date(day+'T00:00:00Z').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
const isOwner=async(id:string)=>!!(await pool.query('SELECT 1 FROM workspace_owners WHERE user_id=$1',[id])).rowCount;
// The open grant that lets this signed-in user (by their verified email) into this owner's ledger, if any.
async function grantFor(user:UserRequest['user'],owner:string){
 const {rows}=await pool.query(`SELECT a.id,u.name AS "ownerName",u.email AS "ownerEmail",to_char(a.expires_on,'YYYY-MM-DD') AS "expiresOn" FROM ledger_access a JOIN "user" u ON u.id=a.owner WHERE a.owner=$1 AND a.email=lower($2) AND ${open}`,[owner,user.email]);
 return rows[0]||null;
}
// Opening a shared ledger needs an open grant and two-step verification on the CA's login.
async function admit(req:UserRequest,owner:string){
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(owner)||owner===req.user.id)throw new HttpException('This ledger isn’t shared with you, or your access has ended.',403);
 const grant=await grantFor(req.user,owner);
 if(!grant)throw new HttpException('This ledger isn’t shared with you, or your access has ended.',403);
 if(!req.user.twoFactorEnabled)throw new HttpException('Turn on two-step verification (Security) before opening a ledger shared with you.',403);
 return grant;
}
// A stored file a CA may download: it belongs to an owner who shares their ledger with them, and that ledger still
// refers to it. Anything else is "not found", as for a file that doesn't exist.
export async function sharedFileOwner(req:UserRequest,id:string){
 if(!req.user.twoFactorEnabled||!/^[a-zA-Z0-9-]{1,100}$/.test(id))return null;
 const {rows}=await pool.query(`SELECT f.owner,l.state FROM files f JOIN ledger_access a ON a.owner=f.owner JOIN ledgers l ON l.owner=f.owner WHERE f.id=$1 AND a.email=lower($2) AND ${open}`,[id,req.user.email]);
 return rows.find(r=>fileIds(r.state).includes(id))?.owner||null;
}
@Controller('api/access')
@UseGuards(SessionGuard)
export class AccessController{
 private async list(owner:string){
  const today=istToday();
  const {rows}=await pool.query(`SELECT a.id,a.email,a.name,to_char(a.expires_on,'YYYY-MM-DD') AS "expiresOn",a.created_at AS "addedAt",a.revoked_at AS "revokedAt",a.last_viewed_at AS "lastViewedAt",
   EXISTS(SELECT 1 FROM "user" u WHERE lower(u.email)=a.email) AS "hasAccount" FROM ledger_access a WHERE a.owner=$1 ORDER BY a.revoked_at IS NOT NULL,a.created_at DESC`,[owner]);
  return {grants:rows.map(g=>({...g,status:accessStatus(g,today)})),today,defaultUntil:defaultUntil(today),mailEnabled:config.mailEnabled};
 }
 @Get() get(@Req() req:UserRequest){return this.list(req.user.id);}
 // Add a CA, or give one you added before a new day (and restore their access if you had revoked it).
 @Post() async add(@Req() req:UserRequest,@Body() body:any){
  const email=typeof body?.email==='string'?body.email.trim().toLowerCase():'',name=typeof body?.name==='string'?body.name.replace(/[\r\n\t]+/g,' ').trim().slice(0,80):'',today=istToday();
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new HttpException('Enter your CA’s email address.',400);
  if(email===req.user.email.toLowerCase())throw new HttpException('That’s your own email address. Add your CA’s.',400);
  const problem=untilProblem(body?.expiresOn,today);if(problem)throw new HttpException(problem,400);
  if((await pool.query('SELECT count(*)::int AS n FROM ledger_access WHERE owner=$1 AND revoked_at IS NULL',[req.user.id])).rows[0].n>=10)throw new HttpException('You can add up to 10 people. Revoke one first.',400);
  await pool.query(`INSERT INTO ledger_access(id,owner,email,name,expires_on) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner,email) DO UPDATE SET name=EXCLUDED.name,expires_on=EXCLUDED.expires_on,revoked_at=NULL`,[randomUUID(),req.user.id,email,name||null,body.expiresOn]);
  // A CA without a login needs an invitation to create one. Only the workspace owner can invite, as for any sign-up.
  const hasAccount=!!(await pool.query('SELECT 1 FROM "user" WHERE lower(email)=$1',[email])).rowCount;let url=`${config.origin}/`,invite=false;
  if(!hasAccount){
   if(!config.signupEnabled||!await isOwner(req.user.id))return {...await this.list(req.user.id),emailed:false,needsInvite:true};
   const {rows}=await pool.query('INSERT INTO signup_invites(email,invited_by,token) VALUES($1,$2,$3) ON CONFLICT(email) DO UPDATE SET token=COALESCE(signup_invites.token,EXCLUDED.token) RETURNING token',[email,req.user.id,randomBytes(18).toString('hex')]);
   url=`${config.origin}/signup?email=${encodeURIComponent(email)}&token=${rows[0].token}`;invite=true;
  }
  const emailed=config.mailEnabled;
  if(emailed)await enqueueEmail(email,caAccessEmail({url,email,owner:req.user.name,until:shownDay(body.expiresOn),newAccount:!hasAccount,origin:config.origin}));
  return {...await this.list(req.user.id),emailed,...(invite&&!emailed?{link:url}:{})};
 }
 @Patch(':id') async extend(@Req() req:UserRequest,@Param('id') id:string,@Body('expiresOn') until:unknown){
  const problem=untilProblem(until,istToday());if(problem)throw new HttpException(problem,400);
  const {rowCount}=await pool.query('UPDATE ledger_access SET expires_on=$3,revoked_at=NULL WHERE id=$1 AND owner=$2',[String(id),req.user.id,until]);
  if(!rowCount)throw new HttpException('Not found.',404);return this.list(req.user.id);
 }
 @Delete(':id') async revoke(@Req() req:UserRequest,@Param('id') id:string){
  const {rowCount}=await pool.query('UPDATE ledger_access SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND owner=$2',[String(id),req.user.id]);
  if(!rowCount)throw new HttpException('Not found.',404);return this.list(req.user.id);
 }
}
@Controller('api/shared')
@UseGuards(SessionGuard)
export class SharedController{
 constructor(private readonly ledger:LedgerService){}
 // Ledgers shared with you that are open now.
 @Get() async list(@Req() req:UserRequest){
  const {rows}=await pool.query(`SELECT a.owner,u.name,u.email,to_char(a.expires_on,'YYYY-MM-DD') AS "expiresOn" FROM ledger_access a JOIN "user" u ON u.id=a.owner WHERE a.email=lower($1) AND a.owner<>$2 AND ${open} ORDER BY u.name`,[req.user.email,req.user.id]);
  return {ledgers:rows,twoFactorEnabled:!!req.user.twoFactorEnabled};
 }
 @Get(':owner/ledger') async load(@Req() req:UserRequest,@Param('owner') owner:string){
  const grant=await admit(req,owner);await pool.query('UPDATE ledger_access SET last_viewed_at=now() WHERE id=$1',[grant.id]);
  return {...await this.ledger.load(owner),user:{name:req.user.name,email:req.user.email,twoFactorEnabled:true,owner:false},shared:{owner,name:grant.ownerName,email:grant.ownerEmail,expiresOn:grant.expiresOn}};
 }
 @Put(':owner/ledger') async save(@Req() req:UserRequest,@Param('owner') owner:string,@Body() body:unknown,@Res() res:Response){
  await admit(req,owner);const result=await this.ledger.saveAsCa(owner,body,req.user);const {conflict,...data}=result as any;
  return res.status(conflict?409:200).json(conflict?{...data,error:'Their ledger changed meanwhile. Review the latest data and retry.'}:data);
 }
}
