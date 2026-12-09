import test from 'node:test';
import assert from 'node:assert/strict';
import {readWorkspaceLocation,workspaceURL,safeReturnTo} from '../apps/web/public/workspace-routing.js';
test('workspace links retain account and reporting period',()=>{
 const url=workspaceURL('transactions','legacy-hdfc','fy-2026');
 assert.equal(url,'/transactions?account=legacy-hdfc&period=fy-2026');
 assert.deepEqual(readWorkspaceLocation('/transactions',url.slice(url.indexOf('?'))),{page:'transactions',account:'legacy-hdfc',period:'fy-2026'});
 assert.equal(safeReturnTo(url),url);
 assert.equal(safeReturnTo('/accounts'),'/accounts');assert.equal(safeReturnTo('/investments'),'/investments');
});
test('login destinations reject external or unsupported paths and discard unsafe filters',()=>{
 for(const value of ['https://evil.test','//evil.test','/\\evil.test','/accounts/../login','/accounts#evil','/login','/accounts.evil.test',undefined,['/accounts']])assert.equal(safeReturnTo(value),'/');
 assert.equal(safeReturnTo('/reports?account=%3Cscript%3E&period=2026-13&next=https://evil.test'),'/reports');
 assert.equal(safeReturnTo('/accounts?account=a&unexpected=value'),'/accounts?account=a');
});
test('the Tax page has its own address and is a safe login destination',()=>{
 assert.equal(workspaceURL('tax','all','fy-2026'),'/tax?period=fy-2026');
 assert.deepEqual(readWorkspaceLocation('/tax',''),{page:'tax',account:'all',period:'all'});
 assert.equal(safeReturnTo('/tax'),'/tax');assert.equal(safeReturnTo('/taxes'),'/');
});
test('a ledger shared with you as a CA keeps its owner in the address, and through sign-in',()=>{
 const url=workspaceURL('tax','all','fy-2026','owner-1');
 assert.equal(url,'/tax?ledger=owner-1&period=fy-2026');
 assert.deepEqual(readWorkspaceLocation('/tax','?ledger=owner-1&period=fy-2026'),{page:'tax',account:'all',period:'fy-2026',ledger:'owner-1'});
 assert.equal(safeReturnTo(url),url);
 assert.equal(safeReturnTo('/tax?ledger=../x'),'/tax','an unsafe owner is dropped');
});
