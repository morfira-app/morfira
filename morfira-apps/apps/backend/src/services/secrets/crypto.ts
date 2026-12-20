import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { AppError } from '../../middleware/error-handler.js';

/**
 * AES-256-GCM encryption for DB-backed secrets. The master key is read from `SECRETS_KEY`
 * (a deployment bootstrap value — **not** itself a resolvable secret, so it stays a direct env
 * read). A 32-byte key is derived from the passphrase via scrypt with a fixed, app-specific salt,
 * so `SECRETS_KEY` may be any length. Ciphertext format: `base64(iv):base64(authTag):base64(data)`.
 */
// The salt carries the product's former name on purpose: every stored secret is encrypted
// with a key derived from it. Changing it would make all of them unreadable — it is a
// constant, not a name.
const SCRYPT_SALT = 'autarki-secrets-v1';

export function requireMasterKey(): string {
  const key = process.env['SECRETS_KEY'];
  if (!key || key.length === 0) {
    throw new AppError(
      503,
      'SECRETS_NOT_CONFIGURED',
      'DB-backed secrets require the SECRETS_KEY environment variable to be set'
    );
  }
  return key;
}

function deriveKey(masterKey: string): Buffer {
  return scryptSync(masterKey, SCRYPT_SALT, 32);
}

export function encryptSecret(plaintext: string, masterKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(masterKey), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(ciphertext: string, masterKey: string): string {
  const [ivB64, tagB64, dataB64] = ciphertext.split(':');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new AppError(500, 'SECRET_DECRYPT_FAILED', 'Stored secret is malformed');
  }
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(masterKey), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString(
    'utf8'
  );
}
