import { createHash } from 'node:crypto';
import type { TemplateBundle, TemplateShare } from '@morfira/zod-schemas';

/**
 * Template share format (N6): builds/verifies the portable, integrity-checked share envelope of a
 * template. Pure functions — loading/saving the template stays in the router (like the rest of the template code).
 */

/** Canonical JSON form (recursively sorted keys) — stable, reproducible basis for the checksum. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
    .join(',')}}`;
}

/**
 * SHA-256 (hex) over the canonical form of any JSON value — also of a bundle that has not yet
 * gone through the schema: the reconciliation of the built-in parts (ADR 0451) computes **before** the
 * parse, so that a change that the parse smoothed away (a field that it discards) still counts as a
 * change.
 */
export function kanonischePruefsumme(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

/** SHA-256 (hex) over the canonical form of the bundle. */
export function computeBundleChecksum(bundle: TemplateBundle): string {
  return kanonischePruefsumme(bundle);
}

export interface TemplateMeta {
  name: string;
  description: string | null;
  category: string;
}

/** Builds the share envelope from template metadata + bundle (sets format version, timestamp, checksum). */
export function buildTemplateShare(meta: TemplateMeta, bundle: TemplateBundle): TemplateShare {
  return {
    morfiraTemplate: 1,
    exportedAt: new Date().toISOString(),
    name: meta.name,
    description: meta.description,
    category: meta.category,
    checksum: computeBundleChecksum(bundle),
    bundle,
  };
}

/** Verifies the integrity of a share envelope; returns an error message or null (ok). */
export function verifyTemplateShare(share: TemplateShare): string | null {
  if (computeBundleChecksum(share.bundle) !== share.checksum) {
    return 'Prüfsumme stimmt nicht mit dem Bündel überein — die Datei ist beschädigt oder verändert.';
  }
  return null;
}
