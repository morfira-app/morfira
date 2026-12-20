import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { config } from '../../config.js';

/**
 * Skill provenance (level B / AL4). A skill manifest can be **signed** by its publisher
 * (Ed25519 over the canonical JSON form of the manifest, base64). `verifySkillSignature` checks the
 * signature against the trusted public keys configured in operation — **pure** and testable.
 * Unsigned/foreign skills are allowed, but are marked "not verified" (gating
 * is a governance matter, not the signature's). The apply always stays local + transactional.
 */

export interface TrustedKey {
  id: string;
  key: KeyObject;
}

export interface VerificationResult {
  verified: boolean;
  signer?: string;
}

/** Deterministic JSON serialization (recursively sorted object keys) as the signature basis. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** Parses `<id>:<base64-SPKI-DER>,…` into public keys; invalid entries are skipped. */
export function loadTrustedKeys(raw: string | undefined): TrustedKey[] {
  if (!raw) return [];
  const keys: TrustedKey[] = [];
  for (const entry of raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const idx = entry.indexOf(':');
    if (idx <= 0) continue;
    const id = entry.slice(0, idx);
    const b64 = entry.slice(idx + 1);
    try {
      const key = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
      keys.push({ id, key });
    } catch {
      // malformed key entry — skip, never throw at load
    }
  }
  return keys;
}

/** Verifies the (base64) signature of the manifest against the trusted keys (pure). */
export function verifySkillSignature(
  manifest: unknown,
  signature: string | null | undefined,
  trustedKeys: TrustedKey[]
): VerificationResult {
  if (!signature || trustedKeys.length === 0) return { verified: false };
  const data = Buffer.from(canonicalJson(manifest), 'utf8');
  let sig: Buffer;
  try {
    sig = Buffer.from(signature, 'base64');
  } catch {
    return { verified: false };
  }
  for (const tk of trustedKeys) {
    try {
      if (verify(null, data, tk.key, sig)) return { verified: true, signer: tk.id };
    } catch {
      // wrong key/algorithm — try the next trusted key
    }
  }
  return { verified: false };
}

let cached: TrustedKey[] | null = null;

/** Trusted keys from the core config (loaded once). */
export function getTrustedKeys(): TrustedKey[] {
  if (!cached) cached = loadTrustedKeys(config.skillTrustedKeys);
  return cached;
}
