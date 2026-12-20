import { describe, it, expect } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  canonicalJson,
  loadTrustedKeys,
  verifySkillSignature,
} from '../services/skills/signature.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const spkiB64 = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

const MANIFEST = {
  meta: { key: 'signed-skill', version: '1.0.0', name: 'Signed' },
  provides: [{ seam: 'element-type', content: { typeKey: 'x', baseType: 'kpi', label: 'X' } }],
  requires: ['seam:register:element-type'],
  assets: [],
};

function signManifest(manifest: unknown): string {
  return sign(null, Buffer.from(canonicalJson(manifest), 'utf8'), privateKey).toString('base64');
}

describe('skill signature / provenance (AL4)', () => {
  it('canonicalJson is stable regardless of key order', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });

  it('verifies a manifest signed by a trusted key', () => {
    const keys = loadTrustedKeys(`pub1:${spkiB64}`);
    const res = verifySkillSignature(MANIFEST, signManifest(MANIFEST), keys);
    expect(res).toEqual({ verified: true, signer: 'pub1' });
  });

  it('rejects a tampered manifest', () => {
    const keys = loadTrustedKeys(`pub1:${spkiB64}`);
    const sig = signManifest(MANIFEST);
    const tampered = { ...MANIFEST, meta: { ...MANIFEST.meta, name: 'Evil' } };
    expect(verifySkillSignature(tampered, sig, keys).verified).toBe(false);
  });

  it('is unverified when there is no signature or no trusted keys', () => {
    expect(verifySkillSignature(MANIFEST, null, loadTrustedKeys(`pub1:${spkiB64}`)).verified).toBe(
      false
    );
    expect(verifySkillSignature(MANIFEST, signManifest(MANIFEST), []).verified).toBe(false);
  });

  it('ignores malformed trusted-key entries without throwing', () => {
    expect(loadTrustedKeys('garbage,no-colon,pub1:not-base64')).toEqual([]);
    expect(loadTrustedKeys(undefined)).toEqual([]);
  });
});
