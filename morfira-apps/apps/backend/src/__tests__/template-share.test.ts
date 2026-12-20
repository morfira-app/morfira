import { describe, it, expect } from 'vitest';
import { templateShareSchema, type AppBundle } from '@morfira/zod-schemas';
import { createHash } from 'node:crypto';
import {
  computeBundleChecksum,
  buildTemplateShare,
  verifyTemplateShare,
} from '../services/template-share.js';

const bundle = (): AppBundle =>
  ({ morfiraExport: 1, application: { slug: 'a', name: 'A' }, pages: [] }) as AppBundle;

describe('template-share (N6)', () => {
  it('checksum is stable regardless of object key order', () => {
    const b1 = { morfiraExport: 1, application: { slug: 'a', name: 'A' }, pages: [] } as AppBundle;
    const b2 = { pages: [], application: { name: 'A', slug: 'a' }, morfiraExport: 1 } as AppBundle;
    expect(computeBundleChecksum(b1)).toBe(computeBundleChecksum(b2));
  });

  it('buildTemplateShare wraps meta + bundle with a verifiable checksum', () => {
    const share = buildTemplateShare({ name: 'T', description: null, category: 'crm' }, bundle());
    expect(share.morfiraTemplate).toBe(1);
    expect(share.name).toBe('T');
    expect(share.category).toBe('crm');
    expect(verifyTemplateShare(share)).toBeNull();
  });

  it('verify detects a tampered/corrupted bundle', () => {
    const share = buildTemplateShare(
      { name: 'T', description: null, category: 'general' },
      bundle()
    );
    const tampered = {
      ...share,
      bundle: { ...share.bundle, application: { slug: 'x', name: 'X' } },
    };
    expect(verifyTemplateShare(tampered)).not.toBeNull();
  });

  it('checksum is SHA-256 over the canonical bundle, as files already shared carry it', () => {
    const kanonisch = '{"application":{"name":"A","slug":"a"},"morfiraExport":1,"pages":[]}';
    const datei = {
      morfiraTemplate: 1,
      name: 'T',
      category: 'general',
      checksum: createHash('sha256').update(kanonisch).digest('hex'),
      bundle: { morfiraExport: 1, application: { slug: 'a', name: 'A' }, pages: [] },
    };
    expect(verifyTemplateShare(templateShareSchema.parse(datei))).toBeNull();
  });

  it('rejects a file without the format marker', () => {
    const share = buildTemplateShare({ name: 'T', description: null, category: 'g' }, bundle());
    expect(templateShareSchema.safeParse({ ...share, morfiraTemplate: undefined }).success).toBe(
      false
    );
  });
});
