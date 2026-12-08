// Operator-only: encrypt stored files that were saved before encryption (files.key_id IS NULL) with LEDGER_FILE_KEY.
//   sudo docker compose exec -T api node apps/api/dist/apps/api/src/encrypt-files.js [--dry-run]
// Take a backup first (node deploy/backup.mjs) and keep a copy of the key outside this server: without the key, encrypted
// files can't be read. Works in small batches, each in its own transaction; every row is decrypted again and compared
// before it is written. Safe to stop and run again. Prints counts only, never names or contents.
import { config } from './config.js';
import { pool, transaction } from './database.js';
import { encryptFile, decryptFile } from './file-crypto.js';
const dryRun = process.argv.includes('--dry-run'), batch = 25;
try {
  const key = config.fileKey;
  const { rows: [count] } = await pool.query('SELECT count(*)::int AS plain, (SELECT count(*)::int FROM files) AS total FROM files WHERE key_id IS NULL');
  console.log(`${count.plain} of ${count.total} stored files are not encrypted.`);
  if (!key) throw new Error('LEDGER_FILE_KEY is not set. Run node deploy/file-key.mjs, store a copy of the key, then restart the api container.');
  if (dryRun || !count.plain) { console.log(dryRun ? 'Dry run: nothing changed.' : 'Nothing to do.'); }
  else {
    let done = 0;
    for (;;) {
      const changed = await transaction(async client => {
        const { rows } = await client.query('SELECT owner,id,data FROM files WHERE key_id IS NULL ORDER BY owner,id LIMIT $1 FOR UPDATE SKIP LOCKED', [batch]);
        for (const row of rows) {
          const sealed = encryptFile(key, row.owner, row.id, row.data);
          if (!decryptFile(key, row.owner, row.id, sealed).equals(row.data)) throw new Error('A file did not decrypt back to its original bytes; nothing in this batch was changed.');
          await client.query('UPDATE files SET data=$3,key_id=$4 WHERE owner=$1 AND id=$2 AND key_id IS NULL', [row.owner, row.id, sealed, key.id]);
        }
        return rows.length;
      });
      if (!changed) break;
      done += changed; console.log(`Encrypted ${done} of ${count.plain}.`);
    }
    const { rows: [left] } = await pool.query('SELECT count(*)::int AS plain FROM files WHERE key_id IS NULL');
    console.log(left.plain ? `${left.plain} files are still not encrypted (in use during the run); run this again.` : 'All stored files are encrypted.');
  }
} catch (error) { console.error((error as Error).message); process.exitCode = 1; }
finally { await pool.end(); }
