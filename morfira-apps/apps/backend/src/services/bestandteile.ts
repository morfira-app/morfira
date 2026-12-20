import type { BestandteilStand } from '@morfira/types';
import {
  BESTANDTEILE,
  bestandteilDefinition,
  bestandteilSchluesselSchema,
  type BestandteilSchluessel,
} from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * **Which apps are built-in parts of Morfira** (ADR 0450) — the marker `system_key` on the app
 * (migration 268), kept in the process.
 *
 * Why a marker and no query per request: the protection sits in front of **every** writing
 * admin route and every building tool. If there is no built-in part on an instance (fresh
 * installation before the first reconciliation, every test environment), it costs nothing — no query, no
 * lookup of a page's app. The database remains the truth: it is loaded at startup,
 * and the only runtime place that sets a marker (the reconciliation at startup, ADR 0451 —
 * creating via `importApp` or marking an existing one) records it here.
 * One process per tenant (multi-tenancy, CLAUDE.md) — the marker is therefore complete; if a
 * second process were ever added, it would need a reconciliation (seam: {@link ladeBestandteile}).
 *
 * **Off until the server switches it on.** `index.ts` calls {@link aktiviereBestandteilSchutz}; without
 * the call (tests that use `createApp()` directly) the protection checks nothing. Guard: the
 * route guard `bestandteil-schutz.test.ts` reads `index.ts` along.
 */

type Zustand = 'aus' | 'bereit';
let zustand: Zustand = 'aus';
let laden: Promise<void> | null = null;
const merker = new Map<number, BestandteilSchluessel>();

/** Reads all built-in parts from the database. Throws if that is not possible. */
export async function ladeBestandteile(): Promise<void> {
  const res = await pool.query<{ id: number; system_key: string }>(
    'SELECT id, system_key FROM app.application WHERE system_key IS NOT NULL'
  );
  merker.clear();
  for (const row of res.rows) {
    const schluessel = bestandteilSchluesselSchema.safeParse(row.system_key);
    // A key that this code does not know (a newer version wrote it) stays protected
    // anyway — under its own name.
    merker.set(
      row.id,
      schluessel.success ? schluessel.data : (row.system_key as BestandteilSchluessel)
    );
  }
}

/**
 * Switch the protection on (once, from `index.ts`). Loading happens immediately; if that fails, the
 * next protected request tries again — and is rejected (503) until then, instead of running
 * through unprotected.
 */
export function aktiviereBestandteilSchutz(): void {
  zustand = 'bereit';
  laden = ladeBestandteile().catch((err: unknown) => {
    laden = null;
    logger.error({ err }, 'Bestandteile could not be loaded at startup — retrying on demand');
  });
}

/** For tests: switch the protection on with a fixed state, or off again. */
export function setzeBestandteileFuerTest(
  eintraege: ReadonlyArray<readonly [number, BestandteilSchluessel]> | null
): void {
  merker.clear();
  if (eintraege === null) {
    zustand = 'aus';
    laden = null;
    return;
  }
  for (const [id, schluessel] of eintraege) merker.set(id, schluessel);
  zustand = 'bereit';
  laden = Promise.resolve();
}

async function bereit(): Promise<boolean> {
  if (zustand === 'aus') return false;
  if (!laden) {
    laden = ladeBestandteile().catch((err: unknown) => {
      laden = null;
      throw err;
    });
  }
  try {
    await laden;
  } catch (err) {
    logger.error({ err }, 'Bestandteile unknown — refusing the change');
    throw new AppError(
      503,
      'INTERNAL_ERROR',
      'The list of built-in apps could not be read — try again in a moment'
    );
  }
  return true;
}

/** Is there a built-in part on this instance at all? Without one every lookup is skipped. */
export async function gibtEsBestandteile(): Promise<boolean> {
  return (await bereit()) && merker.size > 0;
}

/** The key if the app is a built-in part — otherwise `null`. */
export async function bestandteilVon(
  appId: number | null | undefined
): Promise<BestandteilSchluessel | null> {
  if (appId == null || !(await bereit())) return null;
  return merker.get(appId) ?? null;
}

/** After creating or marking in the reconciliation: take the marker just set into the cache. */
export function merkeBestandteil(appId: number, schluessel: BestandteilSchluessel): void {
  merker.set(appId, schluessel);
}

/**
 * The answer to every attempt to rebuild a built-in part — for humans (409, translated via the
 * code) and agents (the text says why and what works instead).
 */
export function bestandteilGeschuetzt(
  appId: number,
  schluessel: BestandteilSchluessel,
  grund?: string
): AppError {
  const name = bestandteilDefinition(schluessel)?.werkKuerzel ?? schluessel;
  return new AppError(
    409,
    'SYSTEM_APP_PROTECTED',
    `App ${appId} ("${name}") is part of Morfira, not an app of this installation: it comes with ` +
      'the software and cannot be deleted, switched off, renamed or rebuilt' +
      (grund ? ` (${grund})` : '') +
      '. Only roles and access, secrets, the designated variables and the data are set here.',
    { appId, systemKey: schluessel, ...(grund ? { grund } : {}) }
  );
}

/**
 * The state of every built-in part for the administration (ADR 0452): app (identifier, short name, name, active) and
 * the last reconciliation. Two small queries; called only from admin pages.
 */
export async function bestandteilStaende(): Promise<BestandteilStand[]> {
  const [apps, abgleich] = await Promise.all([
    pool.query<{ id: number; slug: string; name: string; is_active: boolean; system_key: string }>(
      'SELECT id, slug, name, is_active, system_key FROM app.application WHERE system_key IS NOT NULL'
    ),
    pool.query<{
      system_key: string;
      angewandt_am: Date | null;
      letzter_fehler: string | null;
      geprueft_am: Date;
    }>(
      'SELECT system_key, angewandt_am, letzter_fehler, geprueft_am FROM app.bestandteil_abgleich'
    ),
  ]);
  return BESTANDTEILE.map((b) => {
    const app = apps.rows.find((r) => r.system_key === b.schluessel);
    const zeile = abgleich.rows.find((r) => r.system_key === b.schluessel);
    return {
      schluessel: b.schluessel,
      app: app ? { id: app.id, slug: app.slug, name: app.name, isActive: app.is_active } : null,
      abgleich: zeile
        ? {
            angewandtAm: zeile.angewandt_am ? new Date(zeile.angewandt_am).toISOString() : null,
            letzterFehler: zeile.letzter_fehler,
            geprueftAm: new Date(zeile.geprueft_am).toISOString(),
          }
        : null,
    };
  });
}
