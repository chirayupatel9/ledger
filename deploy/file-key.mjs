// Adds a file-encryption key (LEDGER_FILE_KEY) to an existing .env, if it has none. The key encrypts stored files at
// rest (statement originals, bill photos, FIRC copies, invoice PDFs). It is never printed.
//   node deploy/file-key.mjs
// Then: keep a copy of the LEDGER_FILE_KEY line from .env in your password manager (not on this server, not next to
// backups/), restart with sudo docker compose up -d, and encrypt the files stored before:
//   sudo docker compose exec -T api node apps/api/dist/apps/api/src/encrypt-files.js
// If the key is lost, encrypted files can't be read by anyone, including from backups.
import {randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,chmodSync} from 'node:fs';
const file=new URL('../.env',import.meta.url);
let env;try{env=readFileSync(file,'utf8');}catch{console.error('No .env found. Run node deploy/setup.mjs first.');process.exit(1);}
if(/^LEDGER_FILE_KEY=\S/m.test(env)){console.log('.env already has a LEDGER_FILE_KEY. Nothing changed.');process.exit(0);}
// An empty LEDGER_FILE_KEY= line is replaced rather than left beside a second one.
const line=`LEDGER_FILE_KEY=k1:${randomBytes(32).toString('base64')}`,next=/^LEDGER_FILE_KEY=[ \t]*$/m.test(env)?env.replace(/^LEDGER_FILE_KEY=[ \t]*$/m,line):(env.endsWith('\n')||!env?env:env+'\n')+line+'\n';
writeFileSync(file,next,{mode:0o600});chmodSync(file,0o600);
console.log(['Added LEDGER_FILE_KEY to .env (the key is not shown here).','1. Copy the LEDGER_FILE_KEY line from .env into your password manager. Without it, encrypted files can’t be read, even from backups.',
 '2. Restart: sudo docker compose up -d','3. Encrypt the files stored before: sudo docker compose exec -T api node apps/api/dist/apps/api/src/encrypt-files.js','4. Check a backup: node deploy/backup.mjs, then node deploy/restore-check.mjs backups/<the new file>'].join('\n'));
