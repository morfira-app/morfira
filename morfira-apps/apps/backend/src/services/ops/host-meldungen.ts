import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { config } from '../../config.js';

/**
 * Host reports (ADR 0377): what runs outside the container — today the nightly backup to
 * the Synology (`scripts/backup-db-synology.sh`) — drops its result as a small JSON file
 * `<BACKUP_DIR>/meldungen/<job>.json`: `{ job, ok, at, detail }`.
 *
 * Until then the product knew nothing of an off-site copy, and when the host job failed every night from 2026-08-10 to
 * 2026-11-01, nobody noticed. It is written via
 * `docker exec -i <apps-backend> sh -c 'cat > …'` — as the service's runtime user, who owns the
 * backup volume anyway; it needs neither root nor another interface.
 * `selectBackupsToPrune` does not touch the folder (it does not fit the backups' name pattern).
 */

export type HostMeldung =
  | { kind: 'fehlt' }
  | { kind: 'kaputt'; reason: string }
  | {
      kind: 'da';
      ok: boolean;
      at: string;
      detail: string | null;
      /** Numbers and texts of the job (ADR 0378, e.g. the update situation) — absent for simple jobs.
       *  Unchecked: whoever reads them checks every value themselves. */
      werte: Record<string, unknown> | null;
    };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Simple names only — the job name becomes part of a file path. */
const JOB_RE = /^[a-z][a-z0-9-]{0,40}$/;

/** Pure: translate the file content into a report. What does not fit is `kaputt`, never `ok`. */
export function parseHostMeldung(text: string): HostMeldung {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: 'kaputt', reason: 'not valid JSON' };
  }
  if (typeof data !== 'object' || data === null) return { kind: 'kaputt', reason: 'not an object' };
  const obj = data as Record<string, unknown>;
  const at = typeof obj['at'] === 'string' ? obj['at'] : null;
  if (typeof obj['ok'] !== 'boolean' || at === null || Number.isNaN(Date.parse(at))) {
    return { kind: 'kaputt', reason: '"ok" or "at" missing' };
  }
  return {
    kind: 'da',
    ok: obj['ok'],
    at,
    detail: typeof obj['detail'] === 'string' ? obj['detail'].slice(0, 500) : null,
    werte: isRecord(obj['werte']) ? obj['werte'] : null,
  };
}

export async function leseHostMeldung(
  job: string,
  baseDir: string | undefined = config.backupDir
): Promise<HostMeldung> {
  if (!JOB_RE.test(job)) throw new Error(`invalid job name: ${job}`);
  if (!baseDir) return { kind: 'fehlt' };
  try {
    return parseHostMeldung(await readFile(path.join(baseDir, 'meldungen', `${job}.json`), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'fehlt' };
    return { kind: 'kaputt', reason: err instanceof Error ? err.message : String(err) };
  }
}

export type HostMeldungBewertung =
  | { lage: 'fehlt' }
  | { lage: 'ok'; at: string }
  | {
      lage: 'gestoert';
      /** English, for logs and alerts — the operations check shows `schluessel` in the person's language. */
      grund: string;
      /** Key under `betriebsCheck.detail.` with its raw values (ADR 0591); missing when the host's own
       *  text is the reason (it comes from the host script as it is). */
      schluessel?: string;
      werte?: Record<string, string | number>;
    };

/** Pure: is the report fresh and successful? Too old is disturbed, even if it says `ok` —
 *  a job that no longer runs no longer reports in. */
export function bewerteHostMeldung(
  meldung: HostMeldung,
  maxAlterStunden: number,
  now = new Date()
): HostMeldungBewertung {
  if (meldung.kind === 'fehlt') return { lage: 'fehlt' };
  if (meldung.kind === 'kaputt')
    return {
      lage: 'gestoert',
      grund: `Report unreadable: ${meldung.reason}`,
      schluessel: 'meldungUnlesbar',
      werte: { fehler: meldung.reason },
    };
  const alter = (now.getTime() - Date.parse(meldung.at)) / 3_600_000;
  if (!meldung.ok) {
    if (meldung.detail) return { lage: 'gestoert', grund: meldung.detail };
    return {
      lage: 'gestoert',
      grund: `failed at ${meldung.at}`,
      schluessel: 'meldungGescheitert',
      werte: { am: meldung.at },
    };
  }
  if (alter > maxAlterStunden) {
    return {
      lage: 'gestoert',
      grund: `last success report ${Math.round(alter)} h ago (${meldung.at})`,
      schluessel: 'meldungZuAlt',
      werte: { stunden: Math.round(alter), am: meldung.at },
    };
  }
  return { lage: 'ok', at: meldung.at };
}

/** The job name under which `scripts/backup-db-synology.sh` reports. */
export const SICHERUNG_EXTERN_JOB = 'sicherung-extern';

/** The job name under which `scripts/meldung-updates.sh` reports the host's update situation (ADR 0378). */
export const UPDATES_JOB = 'updates';
