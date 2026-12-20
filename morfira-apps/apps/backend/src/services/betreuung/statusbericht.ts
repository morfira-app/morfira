import { randomUUID } from 'node:crypto';

import {
  PLUGIN_STATUS_CODE,
  STATUSBERICHT_FORMAT,
  statusberichtSchema,
  statusSchluesselSchema,
  type KontenStufe,
  type PluginStatus,
  type Statusbericht,
  type StatusberichtKiPosten,
  type StatusberichtPruefung,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { getInstanceSetting, setInstanceSetting } from '../instance-settings.js';
import { getOpsStatus, type OpsStatus } from '../ops/status.js';
import { evaluateOpsAlerts, readAlertThresholds, type OpsAlertThresholds } from '../ops/alerts.js';
import { codeStand } from '../ops/code-stand.js';
import { getConnectionStats } from '../sse-manager.js';
import { getAiUsageOverview, type AiUsageBucket, type AiUsageOverview } from '../ai/ai-usage.js';
import { betriebsCheckStand, type BetriebsCheckStand } from '../betriebs-check/index.js';
import { logger } from '../../logger.js';

/**
 * **The status report of the instance** (ADR 0513).
 *
 * It is built **by allowlist**, not by striking things out: `baueStatusbericht` takes from every
 * source, field by field, only numbers, points in time, truth values and keys. A field that a
 * source gains later thereby does not get out by itself. What never goes out although it is in
 * the sources (spike V1): `detail` and `href` of the operations check, alarm texts, error messages,
 * routes, usernames, app names, paths, channel and workflow names.
 *
 * `erzeugeStatusbericht` additionally checks the result against the strict schema. A violation is an
 * error and not a weakened report: a report that silently contains more than agreed is
 * worse than none.
 *
 * Phase 1 sends nothing. The report is produced on demand for the page “Was sieht mein Betreuer?” (What does my caretaker see?) —
 * the same function will feed the sending in phase 2, so that display and sending do not drift apart.
 */

/** Setting with the random identifier of the instance (created once, then fixed). */
export const INSTANZ_KENNUNG_KEY = 'betreuung.instanz';

/**
 * Up to this number of accounts an instance counts as small: AI consumption goes out only in total,
 * not per model or kind. Otherwise a caretaker who knows the staff could attribute counter values to a
 * person (spike V6). **Provisional** — the threshold is set by the legal review.
 */
export const KLEINE_INSTANZ_KONTEN = 5;

/** A group in the error buffer of the last 24 hours, as the query counts it. */
export interface FehlerGruppe {
  source: 'server' | 'client';
  code: string | null;
  route: string | null;
  /** Head of the message up to the first colon — only for classification, it never goes out. */
  kopf: string;
  /** The message names a module to be loaded later that did not arrive (delivery, not code). */
  modul: boolean;
  anzahl: number;
}

export interface StatusberichtQuellen {
  instanz: string;
  jetzt: Date;
  software: string;
  ops: OpsStatus;
  schwellen: OpsAlertThresholds;
  /** `null` if the operations check did not run — then the overall status is `UNKNOWN`. */
  check: BetriebsCheckStand | null;
  fehler: readonly FehlerGruppe[];
  apps: number;
  konten: number;
  sitzungen: number;
  /** `null` if the evaluation failed — then zeros and `kosten: null` stand there. */
  ki: AiUsageOverview | null;
}

const BROWSER_QUELLEN: Readonly<Record<string, string>> = {
  'window.onerror': 'fensterFehler',
  unhandledrejection: 'unbehandelt',
  'Element-Fehlergrenze': 'elementFehlergrenze',
  'React-Fehlergrenze (App)': 'appFehlergrenze',
};

/**
 * Pure: the kind of an error as a key. Server errors carry a code from the catalog
 * (`middleware/error-codes.ts`); browser errors on a production instance **never** had one (48 of 57,
 * spike V1) — for them the source counts, which `noteError` puts before the message.
 */
export function fehlerArt(g: Pick<FehlerGruppe, 'source' | 'code' | 'kopf' | 'modul'>): string {
  if (g.source === 'server') {
    return g.code && statusSchluesselSchema.safeParse(g.code).success ? g.code : 'ohneCode';
  }
  if (g.modul) return 'modulLaden';
  return BROWSER_QUELLEN[g.kopf.trim()] ?? 'sonstige';
}

/** Pure: the genus of a route — never the path, because a page path carries app and page names. */
export function fehlerBereich(route: string | null): Statusbericht['fehler24h'][number]['bereich'] {
  if (!route) return 'sonst';
  if (route.startsWith('/api/admin/') || route === '/api/admin') return 'admin-api';
  if (route.startsWith('/api/')) return 'api';
  if (route.startsWith('/mcp')) return 'mcp';
  if (route.startsWith('/')) return 'seite';
  return 'sonst';
}

/** Pure: accounts as a tier (see `KONTEN_STUFEN`). */
export function kontenStufe(n: number): KontenStufe {
  if (n <= 0) return '0';
  if (n === 1) return '1';
  if (n <= 5) return '2-5';
  if (n <= 20) return '6-20';
  if (n <= 50) return '21-50';
  if (n <= 200) return '51-200';
  return '>200';
}

/** Pure: traffic light of the operations check → status of the monitoring plugin convention. */
export function pluginStatusVon(check: BetriebsCheckStand | null): PluginStatus {
  if (!check) return 'UNKNOWN';
  if (check.ampel === 'rot') return 'CRITICAL';
  if (check.ampel === 'gelb') return 'WARNING';
  return 'OK';
}

function zeitpunkt(wert: string | null | undefined): string | null {
  if (!wert) return null;
  const ms = Date.parse(wert);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function anzahl(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/** Only keys from the allowed character set, only finite numbers and truth values. */
function werteAus(
  werte: Record<string, number | boolean> | undefined
): Record<string, number | boolean> | undefined {
  if (!werte) return undefined;
  const aus: Record<string, number | boolean> = {};
  for (const [k, v] of Object.entries(werte)) {
    if (!statusSchluesselSchema.safeParse(k).success) continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) aus[k] = v;
  }
  return Object.keys(aus).length > 0 ? aus : undefined;
}

function pruefungenAus(check: BetriebsCheckStand | null): StatusberichtPruefung[] {
  if (!check) return [];
  return check.ergebnisse.map((e) => {
    const werte = werteAus(e.werte);
    const grund = e.grund && statusSchluesselSchema.safeParse(e.grund).success ? e.grund : null;
    return {
      key: e.key,
      thema: e.thema,
      schwere: e.schwere,
      status: e.status,
      ...(grund ? { grund } : {}),
      ...(werte ? { werte } : {}),
    };
  });
}

function fehlerAus(gruppen: readonly FehlerGruppe[]): Statusbericht['fehler24h'] {
  const summen = new Map<string, Statusbericht['fehler24h'][number]>();
  for (const g of gruppen) {
    const eintrag = { quelle: g.source, art: fehlerArt(g), bereich: fehlerBereich(g.route) };
    const schluessel = `${eintrag.quelle}|${eintrag.art}|${eintrag.bereich}`;
    const bisher = summen.get(schluessel);
    if (bisher) bisher.anzahl += anzahl(g.anzahl);
    else summen.set(schluessel, { ...eintrag, anzahl: anzahl(g.anzahl) });
  }
  return [...summen.values()]
    .filter((e) => e.anzahl > 0)
    .sort((a, b) => b.anzahl - a.anzahl || a.art.localeCompare(b.art));
}

function kiPosten(b: AiUsageBucket | undefined, heute = false): StatusberichtKiPosten {
  if (!b) return { aufrufe: 0, eingabeTokens: 0, ausgabeTokens: 0, kosten: 0 };
  const teil = heute ? b.today : b;
  return {
    aufrufe: anzahl(teil.calls),
    eingabeTokens: anzahl(teil.inputTokens),
    ausgabeTokens: anzahl(teil.outputTokens),
    // Without a rate, part of the sum is not in `amount` — then the sum is none (ADR 0182).
    kosten:
      teil.converted.missing.length > 0 ? null : Math.round(teil.converted.amount * 100) / 100,
  };
}

function kiAus(ki: AiUsageOverview | null, klein: boolean): Statusbericht['ki'] {
  if (!ki) {
    const leer = kiPosten(undefined);
    return {
      zeitraumTage: 0,
      waehrung: 'EUR',
      gesamt: { ...leer, kosten: null },
      heute: { ...leer, kosten: null },
      jeModell: null,
      jeArt: null,
    };
  }
  const modelle = klein
    ? null
    : ki.byModel
        .filter((b) => /^[@A-Za-z0-9][A-Za-z0-9@._:/+-]{0,159}$/.test(b.key))
        .map((b) => ({ modell: b.key, ...kiPosten(b) }));
  const arten = klein
    ? null
    : ki.byKind
        .filter((b) => statusSchluesselSchema.safeParse(b.key).success)
        .map((b) => ({ art: b.key, ...kiPosten(b) }));
  return {
    zeitraumTage: anzahl(ki.days),
    waehrung: /^[A-Z]{3}$/.test(ki.currency) ? ki.currency : 'EUR',
    gesamt: kiPosten(ki.total),
    heute: kiPosten(ki.total, true),
    jeModell: modelle,
    jeArt: arten,
  };
}

/** Pure: build the report from the sources — field by field, nothing is passed through. */
export function baueStatusbericht(q: StatusberichtQuellen): Statusbericht {
  const status = pluginStatusVon(q.check);
  const { ops } = q;
  const migration = /^(\d+)_/.exec(ops.migrations.latestApplied ?? '')?.[1];
  const lokalAm = zeitpunkt(ops.backup.lastSuccessAt);
  const lokalAlter = lokalAm
    ? Math.round(((q.jetzt.getTime() - Date.parse(lokalAm)) / 3_600_000) * 10) / 10
    : null;
  const extern = ops.offsite;
  const alarme = [
    ...new Set(
      evaluateOpsAlerts(ops, q.schwellen, q.jetzt)
        .map((a) => a.key)
        .filter((k) => statusSchluesselSchema.safeParse(k).success)
    ),
  ];
  return {
    format: STATUSBERICHT_FORMAT,
    instanz: q.instanz,
    erzeugtAm: q.jetzt.toISOString(),
    status,
    statusCode: PLUGIN_STATUS_CODE[status],
    version: {
      software: /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,59}$/.test(q.software) ? q.software : 'unbekannt',
      migration: migration ? Number(migration) : null,
      migrationenAusstehend: ops.migrations.pendingCount,
    },
    pruefungen: pruefungenAus(q.check),
    ressourcen: {
      platten: ops.disks
        .filter((d) => statusSchluesselSchema.safeParse(d.key).success)
        .map((d) => ({
          key: d.key,
          gesamtBytes: anzahl(d.totalBytes),
          freiBytes: anzahl(d.freeBytes),
          belegtProzent: d.usedPercent,
        })),
      datenbankBytes: anzahl(ops.dbSizeBytes),
      sicherungLokal: {
        eingerichtet: ops.backup.configured,
        letzteAm: lokalAm,
        alterStunden: lokalAlter,
      },
      sicherungExtern:
        extern.kind === 'da'
          ? { gemeldet: true, ok: extern.ok, letzteAm: zeitpunkt(extern.at) }
          : { gemeldet: false, ok: null, letzteAm: null },
    },
    laeufe24h: {
      aktionen: {
        gesamt: anzahl(ops.runs24h.actions.total),
        fehler: anzahl(ops.runs24h.actions.errors),
      },
      workflows: {
        gesamt: anzahl(ops.runs24h.workflows.total),
        fehler: anzahl(ops.runs24h.workflows.errors),
      },
      eingangskanaeleGestaut: ops.intake.stalled.length,
      abfragenGestoert: ops.abfragen?.gestoert.length ?? 0,
      loeschregelnGescheitert: ops.retention.failing.length,
      auditLuecken: anzahl(ops.auditWriteFailures),
      nachweisLuecken: anzahl(ops.nachweisLuecken),
    },
    fehler24h: fehlerAus(q.fehler),
    alarme,
    nutzung: {
      apps: anzahl(q.apps),
      konten: kontenStufe(q.konten),
      sitzungen: anzahl(q.sitzungen),
    },
    ki: kiAus(q.ki, q.konten <= KLEINE_INSTANZ_KONTEN),
  };
}

/** The random identifier of the instance — created on the first fetch, then fixed. */
export async function instanzKennung(): Promise<string> {
  const vorhanden = await getInstanceSetting(INSTANZ_KENNUNG_KEY);
  if (vorhanden && /^[0-9a-f-]{36}$/.test(vorhanden)) return vorhanden;
  const neu = randomUUID();
  await setInstanceSetting(INSTANZ_KENNUNG_KEY, neu, 'system:betreuung');
  return neu;
}

async function ladeFehlerGruppen(): Promise<FehlerGruppe[]> {
  const res = await pool.query<FehlerGruppe>(
    `SELECT source, code, route, split_part(message, ':', 1) AS kopf,
            (message ILIKE '%dynamically imported module%'
              OR message ILIKE '%Importing a module script failed%'
              OR message ILIKE '%Loading chunk%') AS modul,
            count(*)::int AS anzahl
       FROM app.diagnostic_error
      WHERE at >= now() - interval '24 hours'
      GROUP BY 1, 2, 3, 4, 5`
  );
  return res.rows;
}

/** Accounts: local, non-locked accounts and every name with a role — without duplicates. */
async function zaehleKonten(): Promise<number> {
  const res = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM (
       SELECT login AS name FROM app.user_account WHERE NOT locked
       UNION
       SELECT username FROM app.application_user_role
     ) k`
  );
  return res.rows[0]?.n ?? 0;
}

async function zaehleApps(): Promise<number> {
  const res = await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM app.application WHERE is_active = true'
  );
  return res.rows[0]?.n ?? 0;
}

/** A source that fails makes its part empty — never the whole report. */
async function oderNull<T>(quelle: string, p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    logger.warn({ err, quelle }, 'Statusbericht: Quelle nicht lesbar');
    return null;
  }
}

/** Fetch the sources, build the report and check it against the contract. */
export async function erzeugeStatusbericht(jetzt = new Date()): Promise<Statusbericht> {
  const [instanz, ops, schwellen, check, fehler, apps, konten, ki] = await Promise.all([
    instanzKennung(),
    getOpsStatus(),
    readAlertThresholds(),
    oderNull('betriebs-check', betriebsCheckStand()),
    oderNull('fehlerpuffer', ladeFehlerGruppen()),
    zaehleApps(),
    zaehleKonten(),
    oderNull('ki-verbrauch', getAiUsageOverview()),
  ]);
  const bericht = baueStatusbericht({
    instanz,
    jetzt,
    software: codeStand(),
    ops,
    schwellen,
    check,
    fehler: fehler ?? [],
    apps,
    konten,
    sitzungen: getConnectionStats().connections,
    ki,
  });
  return statusberichtSchema.parse(bericht);
}
