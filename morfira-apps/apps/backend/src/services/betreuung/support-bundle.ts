import {
  SUPPORT_BUNDLE_FORMAT,
  statusSchluesselSchema,
  supportBundleNeutralSchema,
  supportBundleProtokolleSchema,
  type Statusbericht,
  type SupportBundle,
  type SupportBundleNeutral,
  type SupportBundleStufe,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { config } from '../../config.js';
import { getActiveAuthProviders } from '../auth/registry.js';
import { isEmailConfigured } from '../email.js';
import { getFeatureFlags } from '../feature-flags.js';
import { getInstanceSetting } from '../instance-settings.js';
import { getBackupStatus } from '../backup/service.js';
import { leseAlarmEmpfaenger } from '../ops/alarm-empfaenger.js';
import { readAlertThresholds, type OpsAlertThresholds } from '../ops/alerts.js';
import { readSlowSourceMs } from '../diagnostics/thresholds.js';
import { erzeugeStatusbericht, fehlerArt, fehlerBereich } from './statusbericht.js';

/**
 * **The support bundle** (ADR 0515) — the status report and what troubleshooting needs beyond that,
 * in one file.
 *
 * Like the report (ADR 0513), the neutral tier is built **by allowlist** and checked against its schema:
 * only numbers, points in time, truth values, keys and request IDs. The tier “protokolle” (logs)
 * adds the messages of the error buffer — free text is in there, which is why it exists only for the
 * instance admin, and its schema names the field by name. No tier contains usernames.
 */

/** How far back the bundle looks. */
export const BUNDLE_TAGE = 7;

/** An error as the queries deliver it — head and module hint only for classification. */
interface FehlerZeile {
  at: Date;
  source: 'server' | 'client';
  code: string | null;
  route: string | null;
  kopf: string;
  modul: boolean;
  request_id: string | null;
  status: number | null;
  message: string;
  stack_head: string | null;
}

export interface BundleQuellen {
  jetzt: Date;
  bericht: Statusbericht;
  module: Record<string, boolean>;
  anmeldung: string[];
  https: boolean;
  mailVersand: boolean;
  sicherungEingerichtet: boolean;
  alarmEmpfaenger: number;
  schwellen: OpsAlertThresholds;
  langsameQuelleMs: number;
  /** Errors of the last days, newest first. */
  fehler: readonly FehlerZeile[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function kopfVon(z: FehlerZeile) {
  return {
    quelle: z.source,
    art: fehlerArt({ source: z.source, code: z.code, kopf: z.kopf, modul: z.modul }),
    bereich: fehlerBereich(z.route),
  };
}

function requestId(z: FehlerZeile): string | null {
  return z.request_id && UUID.test(z.request_id) ? z.request_id.toLowerCase() : null;
}

/** Pure: the neutral tier — field by field, nothing is passed through. */
export function baueNeutralesBundle(q: BundleQuellen): SupportBundleNeutral {
  const proTag = new Map<string, SupportBundleNeutral['fehler7Tage'][number]>();
  for (const z of q.fehler) {
    const kopf = kopfVon(z);
    const tag = z.at.toISOString().slice(0, 10);
    const schluessel = `${tag}|${kopf.quelle}|${kopf.art}|${kopf.bereich}`;
    const bisher = proTag.get(schluessel);
    if (bisher) bisher.anzahl += 1;
    else proTag.set(schluessel, { tag, ...kopf, anzahl: 1 });
  }
  return {
    format: SUPPORT_BUNDLE_FORMAT,
    stufe: 'neutral',
    erzeugtAm: q.jetzt.toISOString(),
    bericht: q.bericht,
    module: Object.fromEntries(
      Object.entries(q.module).filter(([k]) => statusSchluesselSchema.safeParse(k).success)
    ),
    konfiguration: {
      anmeldung: q.anmeldung.filter((a) => statusSchluesselSchema.safeParse(a).success),
      https: q.https,
      mailVersand: q.mailVersand,
      sicherungEingerichtet: q.sicherungEingerichtet,
      alarmEmpfaenger: Math.max(0, Math.trunc(q.alarmEmpfaenger)),
      schwellen: {
        plattenProzent: q.schwellen.diskAlertPercent,
        sicherungStunden: q.schwellen.backupAlertHours,
        langsameQuelleMs: q.langsameQuelleMs,
      },
    },
    fehler7Tage: [...proTag.values()].sort(
      (a, b) => b.tag.localeCompare(a.tag) || b.anzahl - a.anzahl || a.art.localeCompare(b.art)
    ),
    letzteFehler: q.fehler
      .slice(0, 50)
      .map((z) => ({ at: z.at.toISOString(), ...kopfVon(z), requestId: requestId(z) })),
  };
}

/** Pure: the tier “protokolle” (logs) — the neutral one plus the messages, without usernames. */
export function baueProtokollBundle(q: BundleQuellen): SupportBundle {
  return {
    ...baueNeutralesBundle(q),
    stufe: 'protokolle',
    protokolle: q.fehler.slice(0, 200).map((z) => ({
      at: z.at.toISOString(),
      ...kopfVon(z),
      requestId: requestId(z),
      route: z.route ? z.route.slice(0, 500) : null,
      status: typeof z.status === 'number' ? z.status : null,
      meldung: z.message.slice(0, 4000),
      stack: z.stack_head ? z.stack_head.slice(0, 8000) : null,
    })),
  };
}

async function ladeFehler(): Promise<FehlerZeile[]> {
  const res = await pool.query<FehlerZeile>(
    `SELECT at, source, code, route, split_part(message, ':', 1) AS kopf,
            (message ILIKE '%dynamically imported module%'
              OR message ILIKE '%Importing a module script failed%'
              OR message ILIKE '%Loading chunk%') AS modul,
            request_id, status, message, stack_head
       FROM app.diagnostic_error
      WHERE at >= now() - ($1::int * interval '1 day')
      ORDER BY at DESC
      LIMIT 2000`,
    [BUNDLE_TAGE]
  );
  return res.rows.map((r) => ({ ...r, at: r.at instanceof Date ? r.at : new Date(r.at) }));
}

/** Fetch sources, build the requested tier and check it against its schema. */
export async function erzeugeSupportBundle(
  stufe: SupportBundleStufe,
  jetzt = new Date()
): Promise<SupportBundle> {
  const [bericht, module, backup, empfaenger, schwellen, langsameQuelleMs, fehler] =
    await Promise.all([
      erzeugeStatusbericht(jetzt),
      getFeatureFlags(),
      getBackupStatus(),
      leseAlarmEmpfaenger(getInstanceSetting),
      readAlertThresholds(),
      readSlowSourceMs(),
      ladeFehler(),
    ]);
  const quellen: BundleQuellen = {
    jetzt,
    bericht,
    module,
    anmeldung: getActiveAuthProviders().map((p) => p.type),
    https: config.corsOrigin.split(',').some((o) => o.trim().startsWith('https://')),
    mailVersand: isEmailConfigured(),
    sicherungEingerichtet: backup.configured,
    alarmEmpfaenger: empfaenger.length,
    schwellen,
    langsameQuelleMs,
    fehler,
  };
  return stufe === 'protokolle'
    ? supportBundleProtokolleSchema.parse(baueProtokollBundle(quellen))
    : supportBundleNeutralSchema.parse(baueNeutralesBundle(quellen));
}

/** File name for download: identifier of the instance (shortened), tier, point in time — nothing else. */
export function bundleDateiname(b: SupportBundle): string {
  const zeit = b.erzeugtAm.replace(/[:.]/g, '').slice(0, 15);
  return `morfira-support-${b.bericht.instanz.slice(0, 8)}-${b.stufe}-${zeit}.json`;
}
