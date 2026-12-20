import type { CheckBefund } from './register.js';

/**
 * Evaluations of phase 2 (ADR 0378): update situation from the host message,
 * certificate, Core's operating state. Pure — the checks in `pruefungen.ts` fetch the data, here
 * the decision is made. What a message from the host contains is unchecked: every value is read
 * individually, and whatever does not fit makes the item “not checkable” (nicht prüfbar), never “fine” (in Ordnung).
 */

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const zahl = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;

/** An update message is valid for 50 hours — the timer runs daily, like the backup (ADR 0377). */
export const UPDATE_MELDUNG_MAX_STUNDEN = 50;

// ── Morfira ───────────────────────────────────────────────────────────────────────────────────

/**
 * Pure: what does the Morfira part of the update message say about the **running** version? `null` means:
 * the message is not suitable for that (missing, belongs to a different state) — then the check asks the
 * release feed (ADR 0048). A message from before the last upgrade would speak about a state that
 * no longer runs, and report changes that have long been applied.
 */
export function bewerteMorfiraStand(werte: unknown, laufend: string): CheckBefund | null {
  if (!isRecord(werte) || !isRecord(werte['morfira'])) return null;
  const m = werte['morfira'];
  const installiert = text(m['installiert']);
  if (installiert !== null && installiert !== laufend) return null;
  const fehler = text(m['fehler']);
  if (fehler !== null)
    return { status: 'unbekannt', grund: 'quelleGestoert', detail: `${laufend} · ${fehler}` };
  const neu = zahl(m['neu']);
  if (installiert === null || neu === null) return null;
  // Readable without a version scheme (E9): the hash with the date of its state.
  const datum = text(m['datum']);
  const stand = datum ? `${installiert} (${datum})` : installiert;
  if (neu === 0) return { status: 'ok', detail: stand };
  const betreffe = Array.isArray(m['betreffe'])
    ? m['betreffe'].filter((b): b is string => typeof b === 'string').slice(0, 3)
    : [];
  const liste = betreffe.length ? `: ${betreffe.join(' · ')}` : '';
  return {
    status: 'todo',
    grund: 'neuer',
    detail: `${stand} → ${neu} newer change${neu === 1 ? '' : 's'}${liste}`,
    // `count` picks the plural form (`_one`/`_other`); the subjects stay as written.
    detailKey: 'morfiraNeuer',
    detailWerte: { stand, count: neu, betreffe: liste },
  };
}

// ── Betriebssystem ────────────────────────────────────────────────────────────────────────────

/** Package lists that are older no longer say anything about which updates exist. */
export const PAKETLISTEN_MAX_TAGE = 7;

/**
 * Pure: the operating-system situation from the update message (E10). Security updates, need to restart and
 * switched-off automatic security updates are open; ordinary updates only a
 * **hint** (severity `info`) — almost every machine has some, and a permanently yellow traffic light is
 * no longer looked at.
 */
export function bewerteSystemUpdates(werte: unknown, now = new Date()): CheckBefund {
  if (!isRecord(werte) || !isRecord(werte['system'])) {
    return {
      status: 'unbekannt',
      grund: 'meldungOhneSystem',
      detail: 'Report without operating-system information',
      detailKey: 'meldungOhneSystem',
    };
  }
  const s = werte['system'];
  const name = text(s['name']);
  const fehler = text(s['fehler']);
  if (fehler !== null)
    return {
      status: 'unbekannt',
      grund: 'meldungFehler',
      detail: [name, fehler].filter(Boolean).join(' · '),
    };

  const updates = zahl(s['updates']);
  const sicherheit = zahl(s['sicherheit']);
  if (updates === null || sicherheit === null || typeof s['neustart'] !== 'boolean') {
    return {
      status: 'unbekannt',
      grund: 'meldungUnvollstaendig',
      detail: 'Report incomplete',
      detailKey: 'meldungUnvollstaendig',
    };
  }
  // The numbers go into the status report as measured values (ADR 0513); the name of the system stays in `detail`.
  const messwerte = {
    updates,
    sicherheit,
    neustart: s['neustart'] === true,
    autoupdates: s['autoupdates'] === true,
  };
  const docker = text(werte['docker']);
  const detail = [
    name,
    `${updates} updates, ${sicherheit} of them security`,
    docker ? `Docker ${docker}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const satz = {
    detailKey: 'systemStand',
    detailWerte: { system: name ?? '?', updates, sicherheit, docker: docker ?? '–' },
  };

  if (sicherheit > 0)
    return { status: 'todo', grund: 'sicherheit', detail, ...satz, werte: messwerte };
  if (s['neustart'])
    return { status: 'todo', grund: 'neustart', detail, ...satz, werte: messwerte };
  if (s['autoupdates'] !== true)
    return { status: 'todo', grund: 'autoupdatesAus', detail, ...satz, werte: messwerte };
  const stand = text(s['listenStand']);
  const alterTage = stand ? (now.getTime() - Date.parse(stand)) / 86_400_000 : Infinity;
  if (!(alterTage <= PAKETLISTEN_MAX_TAGE)) {
    return {
      status: 'warn',
      grund: 'listenAlt',
      detail: `${detail} · package lists from ${stand ?? '?'}`,
      detailKey: 'systemStandListenAlt',
      detailWerte: { ...satz.detailWerte, listenStand: stand ?? '?' },
      werte: messwerte,
    };
  }
  if (updates > 0)
    return { status: 'warn', grund: 'updates', detail, ...satz, werte: messwerte, schwere: 'info' };
  return { status: 'ok', detail, ...satz, werte: messwerte };
}

// ── Zertifikat ────────────────────────────────────────────────────────────────────────────────

export interface ZertifikatInfo {
  gueltigAb: Date;
  gueltigBis: Date;
  aussteller: string | null;
  /** Does Node trust the issuer (public CA)? With Caddy's internal CA, no. */
  vertraut: boolean;
}

/** Caddy renews at one third of remaining lifetime; whoever is below a fifth no longer renews. */
export const ZERTIFIKAT_MIN_REST = 0.2;

/**
 * Pure (E11): relative to the lifetime, not in days — the internal CA issues 12-hour certificates,
 * Let's Encrypt 90-day certificates, and the same rule must apply to both.
 */
export function bewerteZertifikat(z: ZertifikatInfo, now = new Date()): CheckBefund {
  const bis = z.gueltigBis.toISOString();
  const detail = [`valid until ${bis}`, z.aussteller].filter(Boolean).join(' · ');
  const satz = z.aussteller
    ? { detailKey: 'zertifikat', detailWerte: { bis, aussteller: z.aussteller } }
    : { detailKey: 'zertifikatOhneAussteller', detailWerte: { bis } };
  const laufzeit = z.gueltigBis.getTime() - z.gueltigAb.getTime();
  const rest = z.gueltigBis.getTime() - now.getTime();
  // Remaining days as a measured value (ADR 0513): a caretaker sees the expiry coming without reading the address.
  const werte = { restTage: Math.floor(rest / 86_400_000), vertraut: z.vertraut };
  if (rest <= 0) return { status: 'todo', grund: 'abgelaufen', detail, ...satz, werte };
  if (!(laufzeit > 0) || rest / laufzeit < ZERTIFIKAT_MIN_REST) {
    return { status: 'todo', grund: 'erneuertNicht', detail, ...satz, werte };
  }
  return z.vertraut
    ? { status: 'ok', detail, ...satz, werte }
    : { status: 'ok', grund: 'intern', detail, ...satz, werte };
}
