// Operator-only, used by deploy/restore-check.mjs: decrypt every encrypted file in a restored copy of the database and
// report counts. Runs in a one-off migrate container, which has the superuser connection and LEDGER_FILE_KEY:
//   docker compose run --rm --no-deps -T migrate node apps/api/dist/apps/api/src/verify-files.js ledger_restore_check_<n>
// Prints counts only. Exits with an error if any encrypted file does not decrypt, or if the key is missing.
import pg from 'pg';
import { parseKey, decryptFile } from './file-crypto.js';
const database = process.argv[2] || '';
if (!/^ledger_restore_check_\d+$/.test(database)) { console.error('Usage: verify-files.js ledger_restore_check_<n>'); process.exit(2); }
const url = new URL(process.env.DATABASE_URL || ''); url.pathname = '/' + database;
const client = new pg.Client({ connectionString: url.toString() });
try {
  const key = parseKey(process.env.LEDGER_FILE_KEY);
  await client.connect();
  const { rows: [count] } = await client.query('SELECT count(*)::int AS total,count(key_id)::int AS encrypted FROM files');
  if (count.encrypted && !key) throw new Error(`${count.encrypted} files are encrypted but LEDGER_FILE_KEY is not set: they can't be checked.`);
  let ok = 0;
  const { rows } = await client.query('SELECT owner,id,key_id,data FROM files WHERE key_id IS NOT NULL');
  for (const row of rows) {
    if (row.key_id !== key!.id) throw new Error(`A file was encrypted with key "${row.key_id}", but the server's key is "${key!.id}".`);
    // Only a failed decryption is an integrity failure; connection errors keep their own message.
    try { decryptFile(key!, row.owner, row.id, row.data); } catch { throw new Error('An encrypted file failed its integrity check.'); }
    ok++;
  }
  console.log(`Encrypted files: ${ok} of ${count.encrypted} decrypt with the server's key; ${count.total - count.encrypted} stored unencrypted.`);
} catch (error) { console.error((error as Error).message); process.exitCode = 1; }
finally { await client.end().catch(() => {}); }
