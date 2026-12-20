import { pool } from '../../db/pool.js';
import { config } from '../../config.js';
import { getActiveAuthProviders } from '../auth/registry.js';
import { getBackupStatus } from '../backup/service.js';
import { isEmailConfigured } from '../email.js';
import { smtpKonfigBefund, versandStoerung } from '../smtp-konfig.js';
import { getInstanceSetting } from '../instance-settings.js';
import { evaluateOpsAlerts, readAlertThresholds } from '../ops/alerts.js';
import { leseAlarmEmpfaenger } from '../ops/alarm-empfaenger.js';
import {
  bewerteHostMeldung,
  leseHostMeldung,
  SICHERUNG_EXTERN_JOB,
  UPDATES_JOB,
  type HostMeldung,
} from '../ops/host-meldungen.js';
import { getOpsStatus } from '../ops/status.js';
import { isFeatureEnabled } from '../feature-flags.js';
import { auftragsErgebnis, rueckwegLage } from '../betreuung/rueckweg.js';
import { checkForUpdate } from '../ops/update-check.js';
import { leseZertifikat } from '../ops/zertifikat.js';
import { erhebeWurzelStand } from '../ops/wurzelzertifikat.js';
import {
  ALARM_TEST_SETTING,
  bewerteAlarmEmpfaengerListe,
  bewerteHttps,
  devLoginAktiv,
  parseAlarmTests,
} from './bewertungen.js';
import {
  bewerteMorfiraStand,
  bewerteSystemUpdates,
  bewerteZertifikat,
  UPDATE_MELDUNG_MAX_STUNDEN,
} from './bewertungen-phase2.js';
import { bewerteWurzel } from './bewertungen-wurzel.js';
import { registerBetriebsCheck, type CheckBefund } from './register.js';
import { gemerkteStartWarnungen } from './start-warnungen.js';

/** The translatable form of a host report's reason, if it has one (ADR 0591). */
function detailVon(lage: { schluessel?: string; werte?: Record<string, string | number> }): {
  detailKey?: string;
  detailWerte?: Record<string, string | number>;
} {
  return lage.schluessel
    ? { detailKey: lage.schluessel, ...(lage.werte ? { detailWerte: lage.werte } : {}) }
    : {};
}

/**
 * The checks of phases 1 and 2 (ADR 0376–0378) — the core's are in
 * `core-pruefungen.ts` (ADR 0464). Texts live in the frontend
 * (`betriebsCheck.check.<key>.*`); this file only says **what** is checked. The order of
 * registration is the display order within the same urgency.
 */

const OPERATIONS = '/admin-global/operations';
/** The "Notifications" entry (ADR 0465): recipient list, test mail, "Who gets what?". */
export const BENACHRICHTIGUNGEN = '/admin-global/notifications';

const SETTINGS = '/admin-global/settings';

// ── Security ────────────────────────────────────────────────────────────────────────────────

registerBetriebsCheck({
  key: 'devLogin',
  thema: 'sicherheit',
  schwere: 'muss',
  async pruefe() {
    const types = getActiveAuthProviders().map((p) => p.type);
    if (!devLoginAktiv(types)) return { status: 'ok', detail: types.join(', ') };
    // If there are already admin accounts of their own, the dev login is only a transition that can be
    // switched off — the number turns "dangerous" into a concrete next step.
    const res = await pool.query<{ admins: string }>(
      'SELECT COUNT(*) FILTER (WHERE is_admin AND NOT locked) AS admins FROM app.user_account'
    );
    const admins = Number(res.rows[0]?.admins ?? 0);
    return {
      status: 'todo',
      grund: admins > 0 ? 'kontenDa' : 'keineKonten',
      detail: `${types.join(', ')} · own admin accounts: ${admins}`,
      detailKey: 'anmeldearten',
      detailWerte: { arten: types.join(', '), admins },
      href: SETTINGS,
      tab: 'konten',
    };
  },
});

registerBetriebsCheck({
  key: 'konfiguration',
  thema: 'sicherheit',
  schwere: 'muss',
  async pruefe() {
    const warnungen = gemerkteStartWarnungen();
    if (warnungen === null) {
      return {
        status: 'unbekannt',
        grund: 'keinStartprotokoll',
        detail: 'no start log',
        detailKey: 'keinStartprotokoll',
      };
    }
    return warnungen.length === 0
      ? { status: 'ok' }
      : { status: 'todo', grund: 'warnungen', detail: warnungen.join(' · ') };
  },
});

registerBetriebsCheck({
  key: 'https',
  thema: 'sicherheit',
  schwere: 'muss',
  async pruefe() {
    const lage = bewerteHttps(config.corsOrigin);
    const detail = config.corsOrigin;
    switch (lage) {
      case 'https':
        return { status: 'ok', detail };
      case 'lokal':
        return { status: 'warn', grund: 'lokal', detail };
      case 'offen':
        return { status: 'todo', grund: 'offen', detail };
      default:
        return { status: 'unbekannt', grund: 'unklar', detail };
    }
  },
});

registerBetriebsCheck({
  key: 'zertifikat',
  thema: 'sicherheit',
  schwere: 'muss',
  async pruefe() {
    const origin = config.corsOrigin
      .split(',')
      .map((o) => o.trim())
      .find((o) => o.startsWith('https://'));
    // Without HTTPS there is no certificate to check — the `https` check already reports that.
    if (!origin) return { status: 'ok', grund: 'keinHttps' };
    // If the connection throws, the item becomes "not checkable" (register), never "OK".
    return bewerteZertifikat(await leseZertifikat(origin));
  },
});

/**
 * The root certificate of the own CA (ADR 0584): shipped, matching the chain, unchanged. Only for an
 * internal CA; with a domain name the item is dropped. A change is "must": it locks out every device
 * that has been set up.
 */
registerBetriebsCheck({
  key: 'wurzelzertifikat',
  thema: 'sicherheit',
  schwere: 'muss',
  async pruefe() {
    return bewerteWurzel(await erhebeWurzelStand());
  },
});

// ── Backup ─────────────────────────────────────────────────────────────────────────────────

registerBetriebsCheck({
  key: 'sicherungLokal',
  thema: 'sicherung',
  schwere: 'muss',
  async pruefe() {
    const [status, schwellen] = await Promise.all([getBackupStatus(), readAlertThresholds()]);
    const ziel = { href: OPERATIONS, tab: 'backups' };
    if (!status.configured) return { status: 'todo', grund: 'nichtEingerichtet', ...ziel };
    if (!status.lastSuccessAt) {
      return {
        status: 'todo',
        grund: 'nieGelungen',
        ...(status.lastRun?.error ? { detail: status.lastRun.error } : {}),
        ...ziel,
      };
    }
    const alter = (Date.now() - Date.parse(status.lastSuccessAt)) / 3_600_000;
    const werte = { alterStunden: Math.round(alter * 10) / 10 };
    if (alter > schwellen.backupAlertHours) {
      return {
        status: 'todo',
        grund: 'zuAlt',
        detail: `${status.lastSuccessAt}${status.lastRun?.error ? ` · ${status.lastRun.error}` : ''}`,
        werte,
        ...ziel,
      };
    }
    return { status: 'ok', detail: status.lastSuccessAt, werte, ...ziel };
  },
});

/**
 * Pure: the age of a host job's last report as a measured value (ADR 0513) — for the caretaker the
 * number that counts ("nothing for 52 hours"), without the report's error text.
 */
export function alterWerte(
  meldung: HostMeldung,
  now = new Date()
): { werte?: { alterStunden: number } } {
  if (meldung.kind !== 'da') return {};
  const ms = now.getTime() - Date.parse(meldung.at);
  if (!Number.isFinite(ms)) return {};
  return { werte: { alterStunden: Math.round((ms / 3_600_000) * 10) / 10 } };
}

registerBetriebsCheck({
  key: 'sicherungExtern',
  thema: 'sicherung',
  schwere: 'sollte',
  async pruefe() {
    const [meldung, schwellen] = await Promise.all([
      leseHostMeldung(SICHERUNG_EXTERN_JOB),
      readAlertThresholds(),
    ]);
    const lage = bewerteHostMeldung(meldung, schwellen.backupAlertHours);
    if (lage.lage === 'fehlt') return { status: 'todo', grund: 'keineMeldung' };
    // A backup that existed and now fails is important — that is exactly how the Synology outage went
    // unnoticed for three months. One that was never set up remains a recommendation.
    if (lage.lage === 'gestoert') {
      return {
        status: 'todo',
        grund: 'gestoert',
        detail: lage.grund,
        ...detailVon(lage),
        schwere: 'muss',
        ...alterWerte(meldung),
      };
    }
    return { status: 'ok', detail: lage.at, ...alterWerte(meldung) };
  },
});

// ── Notification ──────────────────────────────────────────────────────────────────────────

/** Shared with commissioning (`setup-status.ts`, step `alerts`). */
export async function alarmEmpfaengerBefund(): Promise<
  CheckBefund & { status: 'ok' | 'warn' | 'todo' }
> {
  const [emails, test] = await Promise.all([
    leseAlarmEmpfaenger(getInstanceSetting),
    getInstanceSetting(ALARM_TEST_SETTING),
  ]);
  const konfig = smtpKonfigBefund();
  const stoerung = versandStoerung();
  const { status, grund, ungetestet } = bewerteAlarmEmpfaengerListe({
    emails,
    smtp: isEmailConfigured(),
    tests: parseAlarmTests(test),
    konfig,
    stoerung,
  });
  // The detail names what is to be fixed: the missing entries or the message of the failed
  // delivery (without secret and token — `email.ts` and `oauth2-client.ts` never let either in).
  const detail =
    grund === 'versandUnvollstaendig'
      ? konfig
      : stoerung &&
          (grund === 'tokenGescheitert' ||
            grund === 'anmeldungAbgelehnt' ||
            grund === 'anmeldungProtokoll' ||
            grund === 'zertifikatNichtVertraut' ||
            grund === 'serverNichtErreichbar')
        ? // Only foreign text (server, library) — the sentence before it comes translated from the reason.
          [stoerung.at, stoerung.detail].filter(Boolean).join(' · ')
        : grund === 'ungetestet'
          ? ungetestet.join(', ')
          : emails.join(', ');
  return {
    status,
    grund,
    ...(detail ? { detail } : {}),
    // Since ADR 0465 under "Notifications" (whole instance), no longer under "Operations".
    href: BENACHRICHTIGUNGEN,
    tab: 'empfaenger',
  };
}

registerBetriebsCheck({
  key: 'alarmEmpfaenger',
  thema: 'benachrichtigung',
  schwere: 'muss',
  pruefe: alarmEmpfaengerBefund,
});

// ── Running operation ─────────────────────────────────────────────────────────────────────────

registerBetriebsCheck({
  key: 'betriebsAlarme',
  thema: 'betrieb',
  schwere: 'muss',
  async pruefe() {
    const [status, schwellen] = await Promise.all([getOpsStatus(), readAlertThresholds()]);
    // The backup has its own items (above) — reporting it twice would mean two red rows, one problem.
    const alarme = evaluateOpsAlerts(status, schwellen).filter((a) => !a.key.startsWith('backup'));
    if (alarme.length === 0) return { status: 'ok' };
    return {
      status: 'todo',
      grund: 'alarme',
      detail: alarme.map((a) => a.message).join(' · '),
      werte: { anzahl: alarme.length },
      href: OPERATIONS,
      tab: 'ops',
    };
  },
});

registerBetriebsCheck({
  key: 'auditLuecken',
  thema: 'betrieb',
  schwere: 'sollte',
  async pruefe() {
    const { auditWriteFailures } = await getOpsStatus();
    return auditWriteFailures === 0
      ? { status: 'ok' }
      : {
          status: 'warn',
          grund: 'luecken',
          detail: String(auditWriteFailures),
          werte: { anzahl: auditWriteFailures },
          href: OPERATIONS,
          tab: 'ops',
        };
  },
});

registerBetriebsCheck({
  key: 'nachweisLuecken',
  thema: 'betrieb',
  schwere: 'sollte',
  async pruefe() {
    // ADR 0420: every change names the person who stands behind it. An entry without one stands
    // out here instead of silently leaving the field empty.
    const { nachweisLuecken } = await getOpsStatus();
    return nachweisLuecken === 0
      ? { status: 'ok' }
      : {
          status: 'warn',
          grund: 'luecken',
          detail: String(nachweisLuecken),
          werte: { anzahl: nachweisLuecken },
          href: OPERATIONS,
          tab: 'ops',
        };
  },
});

/**
 * Return path to the host (ADR 0519): does the host timer report in, through which a caretaker
 * requests a restart in the maintenance window? Without a caretaker with `wartung:act` the item is
 * dropped as long as there was never a sign of life; a return path that ran and fell silent is always
 * reported — that is exactly how the host timers failed silently after the repo moved (spike V3).
 */
registerBetriebsCheck({
  key: 'rueckweg',
  thema: 'betrieb',
  schwere: 'sollte',
  async pruefe() {
    const lage = await rueckwegLage();
    if (lage.lage === 'gestoert') {
      return {
        status: 'todo',
        grund: 'gestoert',
        detail: lage.grund,
        ...detailVon(lage),
        href: OPERATIONS,
        tab: 'betreuung',
      };
    }
    if (lage.lage === 'fehlt') {
      const { rows } = await pool.query<{ gebraucht: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM app.betreuer WHERE revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > now()) AND scopes ? 'wartung:act') AS gebraucht`
      );
      const gebraucht = (await isFeatureEnabled('betreuung')) && rows[0]?.gebraucht === true;
      return gebraucht
        ? { status: 'todo', grund: 'keineMeldung', href: OPERATIONS, tab: 'betreuung' }
        : { status: 'ok', entfaellt: true };
    }
    // The last job failed (within 24 h) — the return path works, the restart does not.
    const letzter = await auftragsErgebnis('neustart');
    if (
      letzter.kind === 'da' &&
      !letzter.ok &&
      Date.now() - Date.parse(letzter.at) < 24 * 3_600_000
    ) {
      return { status: 'warn', grund: 'auftragGescheitert', detail: letzter.detail ?? letzter.at };
    }
    return { status: 'ok', detail: lage.at };
  },
});

// The state of Morfira Core: one item per core check, topic `core` (`core-pruefungen.ts`,
// ADR 0464).

// ── Updates ───────────────────────────────────────────────────────────────────────────────────

registerBetriebsCheck({
  key: 'softwareVersion',
  thema: 'updates',
  schwere: 'sollte',
  async pruefe() {
    const ziel = { href: OPERATIONS, tab: 'ops' };
    // First the host's update notice (E8): it knows the update source, the container does not.
    const meldung = await leseHostMeldung(UPDATES_JOB);
    if (
      bewerteHostMeldung(meldung, UPDATE_MELDUNG_MAX_STUNDEN).lage === 'ok' &&
      meldung.kind === 'da'
    ) {
      const befund = bewerteMorfiraStand(meldung.werte, config.suiteVersion);
      if (befund) return { ...befund, ...ziel };
    }
    const u = await checkForUpdate();
    // Switched off (UPDATE_FEED_URL=off): the operator wanted it that way — but that does not prove
    // "up to date", so no all-clear.
    if (u.disabled) {
      return { status: 'unbekannt', grund: 'pruefungAus', detail: u.current, ...ziel };
    }
    // A feed that does not answer is "not checkable" — not "up to date" (ADR 0048 degrades
    // honestly to `feedError`; this must not turn into an all-clear).
    if (u.feedError) {
      const f = u.feedFehler;
      // The sentence in the person's language (ADR 0591); `detail` stays the English fallback.
      const text =
        f && 'status' in f
          ? { detailKey: 'feedHttp', detailWerte: { version: u.current, status: f.status } }
          : f
            ? {
                detailKey: 'feedNichtErreichbar',
                detailWerte: { version: u.current, fehler: f.meldung },
              }
            : {};
      return {
        status: 'unbekannt',
        grund: 'feedGestoert',
        detail: `${u.current} · ${u.feedError}`,
        ...text,
        ...ziel,
      };
    }
    if (u.updateAvailable) {
      return {
        status: 'todo',
        grund: 'neuer',
        detail: `${u.current} → ${u.latest ?? '?'}`,
        ...ziel,
      };
    }
    return { status: 'ok', detail: u.current };
  },
});

registerBetriebsCheck({
  key: 'systemUpdates',
  thema: 'updates',
  schwere: 'sollte',
  async pruefe() {
    const meldung = await leseHostMeldung(UPDATES_JOB);
    const lage = bewerteHostMeldung(meldung, UPDATE_MELDUNG_MAX_STUNDEN);
    if (lage.lage === 'fehlt') return { status: 'todo', grund: 'keineMeldung' };
    if (lage.lage === 'gestoert')
      return { status: 'todo', grund: 'gestoert', detail: lage.grund, ...detailVon(lage) };
    return bewerteSystemUpdates(meldung.kind === 'da' ? meldung.werte : null);
  },
});
