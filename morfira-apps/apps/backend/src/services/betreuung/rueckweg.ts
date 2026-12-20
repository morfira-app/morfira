import { randomUUID } from 'node:crypto';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { config } from '../../config.js';
import {
  bewerteHostMeldung,
  leseHostMeldung,
  type HostMeldung,
  type HostMeldungBewertung,
} from '../ops/host-meldungen.js';

/**
 * **Return path to the host** (ADR 0519, spike V3) — the reverse of the
 * host messages (ADR 0377): the backend places a job as `<BACKUP_DIR>/auftraege/<job>.json`,
 * `scripts/rueckweg.sh` picks it up every minute on the host and runs only jobs from its fixed list.
 * The backend can thus **request** a job, never send a command.
 *
 * A job is accepted only if the return path has reported in the last 10 minutes
 * (sign of life, host message `rueckweg`) — otherwise it would lie there and run hours later when the
 * timer works again. And only one per job at a time.
 */

/** What the host knows — must match `JOBS` in `scripts/rueckweg.sh`. `update` follows with T1 (F6). */
export const HOST_AUFTRAEGE = ['neustart'] as const;
export type HostAuftrag = (typeof HOST_AUFTRAEGE)[number];

export const RUECKWEG_JOB = 'rueckweg';
/** The timer runs every minute; after 10 minutes without a sign of life the return path counts as failed. */
export const RUECKWEG_MAX_ALTER_MIN = 10;

export async function rueckwegLage(
  now = new Date(),
  baseDir: string | undefined = config.backupDir
): Promise<HostMeldungBewertung> {
  return bewerteHostMeldung(
    await leseHostMeldung(RUECKWEG_JOB, baseDir),
    RUECKWEG_MAX_ALTER_MIN / 60,
    now
  );
}

export function auftragsErgebnis(
  job: HostAuftrag,
  baseDir: string | undefined = config.backupDir
): Promise<HostMeldung> {
  return leseHostMeldung(`auftrag-${job}`, baseDir);
}

export type AuftragErgebnis = { ok: true; kennung: string } | { ok: false; grund: string };

/** Places a job — atomically (first `.tmp`, then rename), so that the host never reads half a file. */
export async function legeAuftragAb(
  job: HostAuftrag,
  auftraggeber: string,
  now = new Date(),
  baseDir: string | undefined = config.backupDir
): Promise<AuftragErgebnis> {
  if (!baseDir) return { ok: false, grund: 'rueckweg_fehlt' };
  if ((await rueckwegLage(now, baseDir)).lage !== 'ok')
    return { ok: false, grund: 'rueckweg_fehlt' };
  const dir = path.join(baseDir, 'auftraege');
  const ziel = path.join(dir, `${job}.json`);
  try {
    await stat(ziel);
    return { ok: false, grund: 'laeuft_schon' };
  } catch {
    /* no open job */
  }
  const kennung = randomUUID();
  await mkdir(dir, { recursive: true });
  const tmp = `${ziel}.${kennung}.tmp`;
  await writeFile(
    tmp,
    JSON.stringify({
      format: 'morfiraAuftrag:1',
      kennung,
      job,
      am: now.toISOString(),
      auftraggeber,
    }),
    { flag: 'wx' }
  );
  await rename(tmp, ziel);
  return { ok: true, kennung };
}
