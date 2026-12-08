import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {parseKey,encryptFile,decryptFile,overhead} from '../apps/api/dist/apps/api/src/file-crypto.js';

const key=parseKey('k1:'+randomBytes(32).toString('base64')),other=parseKey('k2:'+randomBytes(32).toString('base64'));
test('a stored file round-trips, with a fresh IV and 28 bytes of overhead',()=>{
 const plain=Buffer.from('%PDF-1.4 statement for account 50100123456789');
 const a=encryptFile(key,'owner-1','file-1',plain),b=encryptFile(key,'owner-1','file-1',plain);
 assert.equal(overhead,28);assert.equal(a.length,plain.length+28);
 assert.notDeepEqual(a,b,'a random IV each time');assert.equal(a.includes(Buffer.from('%PDF')),false);assert.equal(a.includes(Buffer.from('50100123456789')),false,'no plaintext left in the stored bytes');
 assert.deepEqual(decryptFile(key,'owner-1','file-1',a),plain);
 assert.deepEqual(decryptFile(key,'o','f',encryptFile(key,'o','f',Buffer.alloc(0))),Buffer.alloc(0),'an empty file');
});
test('a wrong key, a moved row or changed bytes never decrypt',()=>{
 const sealed=encryptFile(key,'owner-1','file-1',Buffer.from('bill photo'));
 assert.throws(()=>decryptFile(other,'owner-1','file-1',sealed));
 assert.throws(()=>decryptFile(key,'owner-2','file-1',sealed),undefined,'another account');
 assert.throws(()=>decryptFile(key,'owner-1','file-2',sealed),undefined,'another file id');
 for(const at of [0,12,sealed.length-1]){const bad=Buffer.from(sealed);bad[at]^=1;assert.throws(()=>decryptFile(key,'owner-1','file-1',bad),undefined,`byte ${at}`);}
 assert.throws(()=>decryptFile(key,'owner-1','file-1',Buffer.from('short')),/too short/);
});
test('the key comes from LEDGER_FILE_KEY as id:base64 of 32 bytes, or is absent',()=>{
 assert.equal(parseKey(undefined),null);assert.equal(parseKey('  '),null);
 assert.deepEqual([key.id,key.key.length],['k1',32]);
 for(const bad of ['k1',':'+randomBytes(32).toString('base64'),'K1:'+randomBytes(32).toString('base64'),'k1:'+randomBytes(16).toString('base64'),'k1:'+randomBytes(33).toString('base64'),'k1:not base64 at all!!!!!!!!!!!!!!!!!!!!!!!!!!!!!','a-very-long-key-id-name:'+randomBytes(32).toString('base64')])
  assert.throws(()=>parseKey(bad),/LEDGER_FILE_KEY/,bad.slice(0,30));
});
test('a 20 MB file, the largest accepted, round-trips',()=>{
 const big=randomBytes(20*1024*1024);assert.deepEqual(decryptFile(key,'o','big',encryptFile(key,'o','big',big)),big);
});
