import { createHash } from 'node:crypto';
import { templateShareSchema, type TemplateBundle, type TemplateShare } from '@morfira/zod-schemas';
import { AppError } from '../middleware/error-handler.js';
import { isNewerVersion } from './ops/update-check.js';

/**
 * Template share format (N6): builds and reads the portable, integrity-checked share envelope of a
 * template. Pure functions — loading/saving the template stays in the router (like the rest of the template code).
 *
 * Since ADR 0638 the envelope names the Morfira version that wrote it, and reading a file says what
 * this version makes of it: whether the file is newer, and which settings it carries that this version
 * does not know. Without that the schema dropped them in silence — a table arrived without its rule.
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

/**
 * Builds the share envelope from template metadata + bundle (sets format version, timestamp, checksum).
 * `version` is the Morfira version that writes the file (`config.suiteVersion`).
 */
export function buildTemplateShare(
  meta: TemplateMeta,
  bundle: TemplateBundle,
  version: string
): TemplateShare {
  return {
    morfiraTemplate: 1,
    exportedAt: new Date().toISOString(),
    morfiraVersion: version,
    name: meta.name,
    description: meta.description,
    category: meta.category,
    checksum: computeBundleChecksum(bundle),
    bundle,
  };
}

// ── Version of the file (ADR 0638) ───────────────────────────────────────────

/** `unknown`: the file names no version, or the two have no order (`dev`, a bare commit, a pre-release). */
export type VersionRelation = 'same' | 'newer' | 'older' | 'unknown';

export interface TemplateFileVersion {
  /** What the file says; `null` if it says nothing (written by v0.9.0 or earlier). */
  file: string | null;
  here: string;
  relation: VersionRelation;
}

/** A release number — with a dot, so that a commit made only of digits does not count as version 12345678. */
const RELEASE_RE = /^v?\d+(\.\d+)+($|[-+])/i;
/** What `git describe --always` says where no tag is in reach. */
const COMMIT_RE = /^[0-9a-f]{7,40}$/i;
/** Commits since the tag, as `git describe` appends them: `v0.9.0-12-gabc1234` → 12. */
const SINCE_TAG_RE = /-(\d+)-g[0-9a-f]{4,40}$/i;

const commitsSinceTag = (version: string): number => Number(SINCE_TAG_RE.exec(version)?.[1] ?? 0);

/** What a tag carries behind its numbers: `v1.0.0-rc.1-5-gabc1234` → `-rc.1`, a release → empty. */
const preRelease = (version: string): string =>
  version.replace(SINCE_TAG_RE, '').replace(/^v?[\d.]+/i, '');

/**
 * How the version of a file relates to the one running here. Never guesses: `dev`, a bare commit and
 * the word `upgrade.sh` writes without git have no order, and neither have a pre-release and its release
 * or two branches from one tag. Two states between releases differ by their commits since the tag —
 * `isNewerVersion` alone calls them equal, which is right for “is there an update?” and wrong for “can I
 * read this?”.
 */
export function versionRelation(file: string | null, here: string): VersionRelation {
  if (file === null) return 'unknown';
  const release = RELEASE_RE.test(file) && RELEASE_RE.test(here);
  if (file.replace(/^v/i, '') === here.replace(/^v/i, '')) {
    return release || COMMIT_RE.test(here) ? 'same' : 'unknown';
  }
  if (!release) return 'unknown';
  if (isNewerVersion(here, file)) return 'newer';
  if (isNewerVersion(file, here)) return 'older';
  const diff = commitsSinceTag(file) - commitsSinceTag(here);
  if (diff === 0 || preRelease(file) !== preRelease(here)) return 'unknown';
  return diff > 0 ? 'newer' : 'older';
}

// ── What the file carries and this version does not know (ADR 0638) ──────────

export interface UnknownSetting {
  /** Path in the bundle without positions, e.g. `recordSchemas.fields.precision`. */
  path: string;
  /** How often the file carries it. */
  count: number;
  /** One place that carries it, by name: `auftraege › status`. */
  example?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The name under which a person finds an entry of a list (table, page, element, field). */
function entryName(v: unknown): string | undefined {
  if (!isObject(v)) return undefined;
  for (const key of ['collection', 'slug', 'ref_name', 'name', 'key']) {
    const name = v[key];
    if (typeof name === 'string' && name !== '') return name;
  }
  return undefined;
}

/**
 * What the file carries and the schema did not take over — the settings a newer version added. The
 * schema drops them without a word; a table would arrive without its new rule and nobody would know.
 * Compares the raw bundle with the parsed one, so that it needs no list of what exists.
 */
export function unknownSettings(raw: unknown, parsed: unknown): UnknownSetting[] {
  const found = new Map<string, UnknownSetting>();
  const walk = (r: unknown, p: unknown, path: string[], place: string[]): void => {
    if (Array.isArray(r) && Array.isArray(p)) {
      r.forEach((entry, i) => {
        const name = entryName(entry);
        walk(entry, p[i], path, name === undefined ? place : [...place, name]);
      });
      return;
    }
    if (!isObject(r) || !isObject(p)) return;
    for (const [key, value] of Object.entries(r)) {
      const here = [...path, key];
      if (Object.hasOwn(p, key)) {
        walk(value, p[key], here, place);
        continue;
      }
      const id = here.join('.');
      const known = found.get(id);
      if (known) known.count++;
      else
        found.set(id, {
          path: id,
          count: 1,
          ...(place.length > 0 ? { example: place.join(' › ') } : {}),
        });
    }
  };
  walk(raw, parsed, [], []);
  return [...found.values()];
}

// ── Reading a file ───────────────────────────────────────────────────────────

export interface TemplateFile {
  share: TemplateShare;
  version: TemplateFileVersion;
  unknownSettings: UnknownSetting[];
}

/**
 * Reads an uploaded template file — preview and import take the same way, so the preview never
 * promises anything the import does not keep.
 *
 * The order matters. The checksum is computed over the bundle **as it stands in the file**, before the
 * schema: computed afterwards, every setting this version drops made an intact file from a newer
 * version look “damaged”. And a file the schema rejects says why when its version is the reason.
 */
export function readTemplateFile(raw: unknown, here: string): TemplateFile {
  if (!isObject(raw) || raw['morfiraTemplate'] === undefined || !isObject(raw['bundle'])) {
    throw new AppError(
      422,
      'BAD_REQUEST',
      'Not a template file: the marker "morfiraTemplate" or the bundle is missing'
    ).withMessageKey('serverErrors.ops.templateFileUnknown');
  }
  const stated = raw['morfiraVersion'];
  const file = typeof stated === 'string' && stated.trim() !== '' ? stated.trim() : null;
  const version: TemplateFileVersion = { file, here, relation: versionRelation(file, here) };

  if (kanonischePruefsumme(raw['bundle']) !== raw['checksum']) {
    throw new AppError(
      422,
      'BAD_REQUEST',
      'The checksum does not match the bundle: the file is damaged or was changed'
    ).withMessageKey('serverErrors.ops.templateFileDamaged');
  }

  const parsed = templateShareSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const place = issue?.path.join('.') ?? '';
    if (version.relation === 'newer') {
      throw new AppError(
        422,
        'BAD_REQUEST',
        `This installation (${here}) cannot read the file written by the newer version ${file}: ${place} — update Morfira first`,
        { version, place }
      ).withMessageKey('serverErrors.ops.templateFileNewer', { file: file ?? '', here, place });
    }
    throw new AppError(
      422,
      'BAD_REQUEST',
      `The template file does not match the format: ${place} — ${issue?.message ?? 'invalid'}`,
      { version, place }
    ).withMessageKey('serverErrors.ops.templateFileInvalid', { place });
  }
  return {
    share: parsed.data,
    version,
    unknownSettings: unknownSettings(raw['bundle'], parsed.data.bundle),
  };
}
