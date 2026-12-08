import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
// Stored files (statement originals, bill photos, later FIRC copies and invoice PDFs) are encrypted at rest with
// AES-256-GCM. Each file has its own random 12-byte IV; the stored bytes are iv ‖ ciphertext ‖ 16-byte tag. The owner
// and file id are authenticated with it, so one row's ciphertext can't be moved to another row or account. The key's id
// is stored per row (files.key_id). The server holds one key: replacing LEDGER_FILE_KEY makes rows encrypted with the
// old key unreadable (503), so a rotation would need both keys and a re-encryption pass, which is not built yet.
// Pure: no config, no database. Throws on a wrong key, a wrong row or altered bytes.
export type FileKey = { id: string; key: Buffer };
const IV = 12, TAG = 16;
export const overhead = IV + TAG;
// LEDGER_FILE_KEY is "<id>:<base64 of 32 random bytes>", e.g. k1:… (deploy/file-key.mjs writes one).
export function parseKey(value: string | undefined): FileKey | null {
  if (value === undefined || value.trim() === '') return null;
  const match = /^([a-z0-9]{1,16}):([A-Za-z0-9+/]{43}=)$/.exec(value.trim());
  if (!match) throw new Error('LEDGER_FILE_KEY must be "<id>:<base64 of 32 bytes>", for example from node deploy/file-key.mjs');
  const key = Buffer.from(match[2], 'base64');
  if (key.length !== 32) throw new Error('LEDGER_FILE_KEY must hold exactly 32 bytes');
  return { id: match[1], key };
}
const aad = (owner: string, id: string) => Buffer.from(`${owner}\0${id}`, 'utf8');
export function encryptFile(fileKey: FileKey, owner: string, id: string, plain: Buffer): Buffer {
  const iv = randomBytes(IV), cipher = createCipheriv('aes-256-gcm', fileKey.key, iv);
  cipher.setAAD(aad(owner, id));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}
export function decryptFile(fileKey: FileKey, owner: string, id: string, stored: Buffer): Buffer {
  if (stored.length < overhead) throw new Error('Stored file is too short to be encrypted');
  const iv = stored.subarray(0, IV), tag = stored.subarray(stored.length - TAG), body = stored.subarray(IV, stored.length - TAG);
  const decipher = createDecipheriv('aes-256-gcm', fileKey.key, iv);
  decipher.setAAD(aad(owner, id)); decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}
