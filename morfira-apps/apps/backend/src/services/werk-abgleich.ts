import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  appBundleSchema,
  BESTANDTEILE,
  type AppBundle,
  type BestandteilDefinition,
  type BestandteilSchluessel,
} from '@morfira/zod-schemas';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { importApp, replaceAppFromBundle } from './app-transfer.js';
import { createAppVersion, createAppVersionFromSnapshot } from './app-versioning.js';
import { audit } from './audit-service.js';
import { merkeBestandteil } from './bestandteile.js';
import { alsBetrieb } from './betrieb-nachweis.js';
import { decryptSecret, requireMasterKey } from './secrets/crypto.js';
import { readEnvSecret, setSecret } from './secrets/index.js';
import type { ErhaltBericht } from './stand-erhalten.js';
import { betriebsSprache, text } from './texte/index.js';
import { kanonischePruefsumme } from './template-share.js';

/**
 * **The built-in parts come with the version** (ADR 0451).
 *
 * Until now two scripts installed the Core Administration and Knowledge by hand (`seed-core-console.sh`,
 * `seed-wissen.sh`, with an admin token), and an upgrade did not lift them. Now the bundles lie in the image
 * (`BESTANDTEILE_DIR`), and the backend reconciles at startup — per built-in part:
 *
 * 1. **Read** the bundle (never import), rewrite the Core host, checksum over the canonical JSON —
 *    after the rewrite, before the schema parse.
 * 2. Find the app: via the marker `system_key`, otherwise via the detection of migration 268 (factory slug,
 *    also an earlier one, **and** identifying connector; without a filter on `is_active`).
 * 3. If it is missing: create it (`importApp` with origin factory, as system user, without owner role) and
 *    record the delivery as version "werk" (factory). If the last **applied** checksum differs:
 *    lift — backup version, `replaceAppFromBundle` as a release **in place** (ADR
 *    0456: identifiers, runs, versions and operating fields stay; rights, variable values and layouts
 *    are rescued by `stand-erhalten.ts`), then the version "werk". Equal: do nothing.
 * 4. Write the app's own secrets (`CORE_ADMIN_KEY`, `CORE_API_KEY`) from the environment.
 *
 * **Startup never fails because of the reconciliation.** Every error lands with its reason in `app.bestandteil_abgleich`,
 * and the operations check reports it (`betriebs-check/bestandteile.ts`). The state lives in the
 * database, not in the process; concurrent runs are excluded by an advisory lock.
 */

/** Who appears in the audit log and on the created rows. The operator stands in for him (`alsBetrieb`). */
export const ABGLEICH_NUTZER = 'system:bestandteile';

/** The host against which the bundles are round-trip reproducible (dev Core). */
const DEV_CORE = 'http://localhost:8000';

/** A fixed key for `pg_advisory_lock` — the same in every process of this database. */
const SPERRE_SQL = "SELECT pg_advisory_lock(hashtextextended('morfira:bestandteil-abgleich', 0))";
const FREIGABE_SQL =
  "SELECT pg_advisory_unlock(hashtextextended('morfira:bestandteil-abgleich', 0))";

/** When this process started — the operations check uses it to recognize a state from before the restart. */
export const PROZESS_START = new Date();

/**
 * Rewrite the dev host of the bundle to the internal Core address — pure, recursively over all
 * string leaves: `http://localhost:8000` becomes the address, a bare entry `localhost` (the
 * SSRF release `allowPrivateHosts` of the connectors) becomes its host. Port of the Python part of
 * `suite_bundle_mit_internem_host` (until ADR 0451 in the seed); the bundle guards use this function.
 */
export function buendelMitInternemHost(wert: unknown, coreUrl: string): unknown {
  const ziel = coreUrl.replace(/\/+$/, '');
  const host = new URL(ziel).hostname || 'core-backend';
  const gehe = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(gehe);
    if (x && typeof x === 'object') {
      return Object.fromEntries(
        Object.entries(x as Record<string, unknown>).map(([k, v]) => [k, gehe(v)])
      );
    }
    if (typeof x === 'string') {
      const s = x.split(DEV_CORE).join(ziel);
      return s === 'localhost' ? host : s;
    }
    return x;
  };
  return gehe(wert);
}

export type CoreSchluessel = Partial<Record<'CORE_ADMIN_KEY' | 'CORE_API_KEY', string>>;

/**
 * Which Core keys the built-in parts get — pure. `CORE_API_KEY` is the key **with
 * `act_as`** (`APPS_AI_BACKEND_KEY`, created by `scripts/lib/core-provision.sh`) as soon as it exists
 * and no foreign provider is set; otherwise the bootstrap key. Only with `act_as` does Core take over
 * the identity of the logged-in user (Core ADR-018) — the same rule stood in the seed until ADR 0451.
 */
export function coreSchluesselAusUmgebung(umgebung: {
  coreAdminKey?: string | undefined;
  coreApiKey?: string | undefined;
  appsKey?: string | undefined;
  fremdeBasis?: string | undefined;
}): CoreSchluessel {
  const api = umgebung.appsKey && !umgebung.fremdeBasis ? umgebung.appsKey : umgebung.coreApiKey;
  return {
    ...(umgebung.coreAdminKey ? { CORE_ADMIN_KEY: umgebung.coreAdminKey } : {}),
    ...(api ? { CORE_API_KEY: api } : {}),
  };
}

/** The keys of this process (Compose passes them through, ADR 0451). */
function schluesselDesProzesses(): CoreSchluessel {
  return coreSchluesselAusUmgebung({
    coreAdminKey: readEnvSecret('CORE_ADMIN_KEY'),
    coreApiKey: readEnvSecret('CORE_API_KEY'),
    appsKey: readEnvSecret('APPS_AI_BACKEND_KEY'),
    fremdeBasis: config.aiBackendFremdeBasis,
  });
}

export interface AbgleichOptionen {
  verzeichnis?: string | undefined;
  coreUrl?: string;
  schluessel?: CoreSchluessel;
  /** The running software (`SUITE_VERSION`) — for display in version and state only. */
  software?: string;
}

export interface AbgleichErgebnis {
  schluessel: BestandteilSchluessel;
  aktion: 'angelegt' | 'gehoben' | 'unveraendert' | 'fehler';
  appId?: number;
  fassung?: number;
  dauerMs: number;
  fehler?: string;
  geheimnisse?: string | null;
  erhalten?: ErhaltBericht;
}

interface Zustand {
  pruefsumme: string | null;
  fassung: number | null;
}

/** Read, rewrite, check a bundle — the checksum applies to the rewritten raw state. */
export async function leseWerkBuendel(
  def: BestandteilDefinition,
  verzeichnis: string,
  coreUrl: string
): Promise<{ bundle: AppBundle; pruefsumme: string }> {
  const roh = JSON.parse(await readFile(join(verzeichnis, def.buendel), 'utf8')) as unknown;
  const umgeschrieben = buendelMitInternemHost(roh, coreUrl);
  const pruefsumme = kanonischePruefsumme(umgeschrieben);
  const geprueft = appBundleSchema.safeParse(umgeschrieben);
  if (!geprueft.success) {
    const i = geprueft.error.issues[0];
    throw new Error(
      `bundle ${def.buendel} is invalid: ${i ? `${i.path.join('.')}: ${i.message}` : 'invalid'}`
    );
  }
  const bundle = geprueft.data as AppBundle;
  // The wrong file in the right place would be a built-in part under a foreign name.
  if (
    bundle.application.slug !== def.werkKuerzel ||
    !(bundle.httpConnectors ?? []).some((c) => c.name === def.kennConnector)
  ) {
    throw new Error(
      `bundle ${def.buendel} is not the delivery of ${def.schluessel} (slug ${def.werkKuerzel} and connector ${def.kennConnector} expected)`
    );
  }
  return { bundle, pruefsumme };
}

/**
 * The app of a built-in part: via the marker, otherwise via the detection of migration 268 (slug —
 * also an earlier one — **and** identifying connector; current slug before earlier one, then the older app).
 * Switched-off apps count too: whoever switched off their built-in part before the marker gets no
 * second one next to it.
 */
export async function findeBestandteilApp(
  def: BestandteilDefinition
): Promise<{ id: number; markiert: boolean } | null> {
  const markiert = await pool.query<{ id: number }>(
    'SELECT id FROM app.application WHERE system_key = $1',
    [def.schluessel]
  );
  if (markiert.rows[0]) return { id: markiert.rows[0].id, markiert: true };
  const erkannt = await pool.query<{ id: number }>(
    `SELECT a.id FROM app.application a
      WHERE a.system_key IS NULL
        AND (a.slug = $1 OR EXISTS (SELECT 1 FROM app.application_rename r
                                     WHERE r.app_id = a.id AND r.kind = 'slug' AND r.old_name = $1))
        AND EXISTS (SELECT 1 FROM app.application_http_connector c
                     WHERE c.app_id = a.id AND c.name = $2)
      ORDER BY (a.slug = $1) DESC, a.id
      LIMIT 1`,
    [def.werkKuerzel, def.kennConnector]
  );
  return erkannt.rows[0] ? { id: erkannt.rows[0].id, markiert: false } : null;
}

/**
 * Write the app's own Core keys of a built-in part — only where the value changes (otherwise
 * every restart would show up as a secret change in the audit log). Returns what was missing (names, never
 * values), or `null`. Never throws: without keys or `SECRETS_KEY` the rest of the reconciliation runs.
 */
export async function schreibeGeheimnisse(
  appId: number,
  def: BestandteilDefinition,
  schluessel: CoreSchluessel
): Promise<string | null> {
  const fehlt = def.geheimnisse.filter((n) => !schluessel[n]);
  let masterKey: string;
  try {
    masterKey = requireMasterKey();
  } catch {
    return ['SECRETS_KEY', ...fehlt].join(', ');
  }
  const fehler: string[] = [];
  for (const name of def.geheimnisse) {
    const wert = schluessel[name];
    if (!wert) continue;
    try {
      const ist = await pool.query<{ ciphertext: string }>(
        'SELECT ciphertext FROM app.application_secret WHERE app_id = $1 AND key = $2',
        [appId, name]
      );
      const alt = ist.rows[0] ? safeDecrypt(ist.rows[0].ciphertext, masterKey) : undefined;
      if (alt === wert) continue;
      await setSecret(appId, name, wert, ABGLEICH_NUTZER);
      await audit({
        appId,
        username: ABGLEICH_NUTZER,
        action: 'set',
        objectType: 'application_secret',
        after: {
          key: name,
          global: false,
          quelle: 'environment (reconciliation of the built-in parts)',
        },
      });
    } catch (err) {
      logger.error({ err, appId, key: name }, 'Bestandteil: secret could not be written');
      fehler.push(`${name} (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  const teile = [...fehlt, ...fehler];
  return teile.length > 0 ? teile.join(', ') : null;
}

function safeDecrypt(ciphertext: string, masterKey: string): string | undefined {
  try {
    return decryptSecret(ciphertext, masterKey);
  } catch {
    return undefined; // encrypted with a different SECRETS_KEY — then it is written anew
  }
}

async function leseZustand(schluessel: BestandteilSchluessel): Promise<Zustand | null> {
  const res = await pool.query<Zustand>(
    'SELECT pruefsumme, fassung FROM app.bestandteil_abgleich WHERE system_key = $1',
    [schluessel]
  );
  return res.rows[0] ?? null;
}

/** The last applied release — for the variable rule of the lifting. */
async function vorigeAuslieferung(
  appId: number,
  zustand: Zustand | null
): Promise<AppBundle | null> {
  const res = await pool.query<{ snapshot: AppBundle }>(
    zustand?.fassung != null
      ? 'SELECT snapshot FROM app.application_version WHERE app_id = $1 AND version = $2'
      : `SELECT snapshot FROM app.application_version
          WHERE app_id = $1 AND snapshot ->> '_herkunft' = 'werk' ORDER BY version DESC LIMIT 1`,
    zustand?.fassung != null ? [appId, zustand.fassung] : [appId]
  );
  return res.rows[0]?.snapshot ?? null;
}

async function schreibeZustand(
  schluessel: BestandteilSchluessel,
  felder: {
    angewandt?: { pruefsumme: string; fassung: number; software: string };
    fehler: string | null;
    geheimnisse?: string | null;
  }
): Promise<void> {
  const a = felder.angewandt;
  await pool.query(
    `INSERT INTO app.bestandteil_abgleich
       (system_key, pruefsumme, angewandt_am, fassung, software, letzter_fehler, geheimnisse, geprueft_am)
     VALUES ($1, $2, CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, $3, $4, $5, $6, now())
     ON CONFLICT (system_key) DO UPDATE SET
       pruefsumme   = COALESCE(EXCLUDED.pruefsumme, bestandteil_abgleich.pruefsumme),
       angewandt_am = COALESCE(EXCLUDED.angewandt_am, bestandteil_abgleich.angewandt_am),
       fassung      = COALESCE(EXCLUDED.fassung, bestandteil_abgleich.fassung),
       software     = COALESCE(EXCLUDED.software, bestandteil_abgleich.software),
       letzter_fehler = EXCLUDED.letzter_fehler,
       geheimnisse  = CASE WHEN $7 THEN EXCLUDED.geheimnisse ELSE bestandteil_abgleich.geheimnisse END,
       geprueft_am  = now()`,
    [
      schluessel,
      a?.pruefsumme ?? null,
      a?.fassung ?? null,
      a?.software ?? null,
      felder.fehler,
      felder.geheimnisse ?? null,
      felder.geheimnisse !== undefined,
    ]
  );
}

/** Reconcile one built-in part. Never throws — an error is in the result and in the row. */
async function gleicheEinenAb(
  def: BestandteilDefinition,
  opts: Required<Omit<AbgleichOptionen, 'verzeichnis'>> & { verzeichnis: string }
): Promise<AbgleichErgebnis> {
  const start = Date.now();
  const titel = text(betriebsSprache(), 'betrieb.werkTitel', { version: opts.software });
  let appId: number | undefined;
  try {
    const { bundle, pruefsumme } = await leseWerkBuendel(def, opts.verzeichnis, opts.coreUrl);
    const gefunden = await findeBestandteilApp(def);
    const zustand = await leseZustand(def.schluessel);

    if (!gefunden) {
      // If a customer's app holds the factory slug (without the identifying connector), it is not silently
      // taken over — and the built-in part is not placed next to it under a different slug.
      const belegt = await pool.query<{ id: number }>(
        'SELECT id FROM app.application WHERE slug = $1',
        [def.werkKuerzel]
      );
      if (belegt.rows[0]) {
        throw new Error(
          `the slug "${def.werkKuerzel}" is taken by app ${belegt.rows[0].id}, which is not this part — rename that app, then restart`
        );
      }
      const neu = await importApp(bundle, {
        slug: def.werkKuerzel,
        username: ABGLEICH_NUTZER,
        origin: 'factory',
        bestandteil: def.schluessel,
        eigentuemer: false,
      });
      appId = neu.appId;
      const fassung = await createAppVersionFromSnapshot(
        appId,
        bundle,
        titel,
        text(betriebsSprache(), 'betrieb.werkAngelegt'),
        ABGLEICH_NUTZER,
        'werk'
      );
      await audit({
        appId,
        username: ABGLEICH_NUTZER,
        action: 'create',
        objectType: 'bestandteil',
        objectId: def.schluessel,
        after: { pruefsumme, fassung: fassung.version, software: opts.software },
      });
      const geheimnisse = await schreibeGeheimnisse(appId, def, opts.schluessel);
      await schreibeZustand(def.schluessel, {
        angewandt: { pruefsumme, fassung: fassung.version, software: opts.software },
        fehler: null,
        geheimnisse,
      });
      return {
        schluessel: def.schluessel,
        aktion: 'angelegt',
        appId,
        fassung: fassung.version,
        dauerMs: Date.now() - start,
        geheimnisse,
      };
    }

    appId = gefunden.id;
    if (!gefunden.markiert) {
      // Created before the marker and not captured by the migration (e.g. renamed later).
      await pool.query(
        `UPDATE app.application SET system_key = $1
          WHERE id = $2 AND NOT EXISTS (SELECT 1 FROM app.application WHERE system_key = $1)`,
        [def.schluessel, appId]
      );
      merkeBestandteil(appId, def.schluessel);
    }
    const geheimnisse = await schreibeGeheimnisse(appId, def, opts.schluessel);

    if (zustand?.pruefsumme === pruefsumme) {
      await schreibeZustand(def.schluessel, { fehler: null, geheimnisse });
      return {
        schluessel: def.schluessel,
        aktion: 'unveraendert',
        appId,
        ...(zustand.fassung != null ? { fassung: zustand.fassung } : {}),
        dauerMs: Date.now() - start,
        geheimnisse,
      };
    }

    // Lifting. The backup first; if the replacement fails, it is removed again — otherwise with
    // every restart another backup would lie next to a state that has not changed.
    const vorige = await vorigeAuslieferung(appId, zustand);
    const sicherung = await createAppVersion(
      appId,
      text(betriebsSprache(), 'betrieb.werkStandVor', { titel }),
      null,
      ABGLEICH_NUTZER
    );
    let erhalten: ErhaltBericht;
    try {
      // In place (ADR 0456): actions, pages, reports etc. keep their identifier — and with
      // it runs, versions, open proposals, webhook, switches and the references of the workflows.
      ({ erhalten } = await replaceAppFromBundle(appId, bundle, ABGLEICH_NUTZER, {
        herkunft: 'werk',
        auslieferung: { vorige },
        inPlace: { kommentar: titel },
      }));
    } catch (err) {
      await pool
        .query('DELETE FROM app.application_version WHERE id = $1', [sicherung.id])
        .catch((e: unknown) => logger.error({ err: e }, 'Bestandteil: safety version left behind'));
      throw err;
    }
    const fassung = await createAppVersionFromSnapshot(
      appId,
      bundle,
      titel,
      text(betriebsSprache(), 'betrieb.werkAngewandt', { version: sicherung.version }),
      ABGLEICH_NUTZER,
      'werk'
    );
    await audit({
      appId,
      username: ABGLEICH_NUTZER,
      action: 'update',
      objectType: 'bestandteil',
      objectId: def.schluessel,
      before: { pruefsumme: zustand?.pruefsumme ?? null, fassung: zustand?.fassung ?? null },
      after: {
        pruefsumme,
        fassung: fassung.version,
        sicherung: sicherung.version,
        software: opts.software,
        erhalten,
      },
    });
    await schreibeZustand(def.schluessel, {
      angewandt: { pruefsumme, fassung: fassung.version, software: opts.software },
      fehler: null,
      geheimnisse,
    });
    return {
      schluessel: def.schluessel,
      aktion: 'gehoben',
      appId,
      fassung: fassung.version,
      dauerMs: Date.now() - start,
      geheimnisse,
      erhalten,
    };
  } catch (err) {
    const grund = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
    logger.error({ err, systemKey: def.schluessel, appId }, 'Bestandteil could not be reconciled');
    await schreibeZustand(def.schluessel, { fehler: grund }).catch((e: unknown) =>
      logger.error({ err: e }, 'Bestandteil: state row could not be written')
    );
    return {
      schluessel: def.schluessel,
      aktion: 'fehler',
      ...(appId !== undefined ? { appId } : {}),
      dauerMs: Date.now() - start,
      fehler: grund,
    };
  }
}

/**
 * Reconcile all built-in parts — one after another, under an advisory lock: a second run (a
 * second process, a restart in the middle of a run) waits and afterwards finds the finished state.
 */
export async function gleicheBestandteileAb(
  optionen: AbgleichOptionen = {}
): Promise<AbgleichErgebnis[]> {
  const verzeichnis = optionen.verzeichnis ?? config.bestandteileDir;
  const opts = {
    coreUrl: optionen.coreUrl ?? config.coreInternalUrl,
    schluessel: optionen.schluessel ?? schluesselDesProzesses(),
    software: optionen.software ?? config.suiteVersion,
  };
  if (!verzeichnis) {
    const grund = 'BESTANDTEILE_DIR is not set — the image did not say where its bundles are';
    await Promise.all(
      BESTANDTEILE.map((d) =>
        schreibeZustand(d.schluessel, { fehler: grund }).catch(() => undefined)
      )
    );
    return BESTANDTEILE.map((d) => ({
      schluessel: d.schluessel,
      aktion: 'fehler',
      dauerMs: 0,
      fehler: grund,
    }));
  }
  return alsBetrieb('bestandteile', async () => {
    const sperre = await pool.connect();
    try {
      await sperre.query(SPERRE_SQL);
      const ergebnisse: AbgleichErgebnis[] = [];
      for (const def of BESTANDTEILE) {
        ergebnisse.push(await gleicheEinenAb(def, { ...opts, verzeichnis }));
      }
      return ergebnisse;
    } finally {
      await sperre.query(FREIGABE_SQL).catch(() => undefined);
      sperre.release();
    }
  });
}

/**
 * **Before `listen`:** write the Core keys to the already existing built-in parts.
 * `scripts/upgrade.sh` revokes old Core keys after the health gate — if the new one only arrived in the app
 * after the reconciliation in the background, the Administration would run in this gap with a dead
 * key. Limited to a few seconds; an error is in the row, startup continues.
 */
export async function schreibeBestandteilGeheimnisseVorStart(
  schluessel: CoreSchluessel = schluesselDesProzesses(),
  fristMs = 10_000
): Promise<void> {
  if (!config.bestandteileAbgleich) return;
  const arbeit = alsBetrieb('bestandteile', async () => {
    for (const def of BESTANDTEILE) {
      const app = await findeBestandteilApp(def);
      if (!app) continue; // is created in the reconciliation right away, which then writes the keys itself
      const geheimnisse = await schreibeGeheimnisse(app.id, def, schluessel);
      await pool.query(
        `INSERT INTO app.bestandteil_abgleich (system_key, geheimnisse, geprueft_am)
         VALUES ($1, $2, '-infinity')
         ON CONFLICT (system_key) DO UPDATE SET geheimnisse = EXCLUDED.geheimnisse`,
        [def.schluessel, geheimnisse]
      );
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frist = new Promise<'frist'>((resolve) => {
    timer = setTimeout(() => resolve('frist'), fristMs);
  });
  try {
    if ((await Promise.race([arbeit, frist])) === 'frist') {
      logger.warn({ fristMs }, 'Bestandteile: secrets not written before listen — continuing');
    }
  } catch (err) {
    logger.error({ err }, 'Bestandteile: secrets could not be written before listen');
  } finally {
    clearTimeout(timer);
  }
}

/** From `index.ts`, in the background — startup does not wait and never fails because of it. */
export function starteWerkAbgleich(): Promise<void> {
  if (!config.bestandteileAbgleich) return Promise.resolve();
  return gleicheBestandteileAb()
    .then((ergebnisse) => {
      for (const e of ergebnisse) {
        const zeile = {
          systemKey: e.schluessel,
          aktion: e.aktion,
          appId: e.appId,
          fassung: e.fassung,
          dauerMs: e.dauerMs,
        };
        if (e.aktion === 'fehler')
          logger.error({ ...zeile, fehler: e.fehler }, 'Bestandteil: Abgleich gescheitert');
        else
          logger.info({ ...zeile, geheimnisse: e.geheimnisse ?? null }, 'Bestandteil abgeglichen');
      }
    })
    .catch((err: unknown) => logger.error({ err }, 'Bestandteile: Abgleich gescheitert'));
}
