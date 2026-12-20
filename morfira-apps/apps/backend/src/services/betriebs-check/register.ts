/**
 * Register of the operations checks (ADR 0376) — "Is my instance OK, and what do I have to do?"
 *
 * Until now there were numbers on several tabs (`getOpsStatus`) and a one-time setup list
 * (`setup-status.ts`), but no place that rates the running operation and says where to fix
 * something. For operators without IT knowledge, a number without a rating is no information.
 *
 * A check is an entry (`registerBetriebsCheck`), not a branch in a catch-all function — a new
 * topic is a new entry. Its result is `ok`, `warn` (works, but limited), `todo` (action needed) or
 * `unbekannt` (not checkable). **If a check throws or hangs, it is `unbekannt` with a reason, never
 * `ok`:** an all-clear that only came about because nobody could look is the kind of error that goes
 * unnoticed for months (Synology backup 2026-08 to -11).
 */

/** `core`: the state of Morfira Core, one item per core check (ADR 0464). */
export type CheckThema =
  | 'sicherheit'
  | 'sicherung'
  | 'benachrichtigung'
  | 'betrieb'
  | 'core'
  | 'updates';
export type CheckSchwere = 'muss' | 'sollte' | 'info';
export type CheckStatus = 'ok' | 'warn' | 'todo' | 'unbekannt';

/** What a check determines. */
export interface CheckBefund {
  status: CheckStatus;
  /** Finer cause within the status (translatable key, e.g. `keinVersand`) — the interface then
   *  shows its text instead of the general one for the status. */
  grund?: string;
  /** Short, untranslated factual detail (address, time, error text …). Stays in the instance:
   *  it can carry names and foreign error texts and never goes into the status report (ADR 0513). */
  detail?: string;
  /**
   * The detail as a sentence in the person's language (ADR 0591): key under `betriebsCheck.detail.` with
   * its values — names, numbers, ISO dates, raw. `detail` then stays the English fallback (and what the
   * log shows). Like `detail` it stays in the instance and never goes into the status report.
   */
  detailKey?: string;
  detailWerte?: Record<string, string | number | boolean>;
  /** Measured values under fixed keys, only numbers and booleans (ADR 0513) — what a caretaker is
   *  meant to evaluate (open security updates, age of the backup, remaining days of the certificate)
   *  instead of parsing it out of `detail`. Goes into the status report this way. */
  werte?: Record<string, number | boolean>;
  /** Where to fix it: path in the product … */
  href?: string;
  /** … and the tab there (`?tab=`, ADR 0098). */
  tab?: string;
  /** Different severity for exactly this finding — e.g. an off-site copy that existed and now fails
   *  (important), versus one that was never set up (recommended). */
  schwere?: CheckSchwere;
  /** The item has nothing to say on this instance and does not appear — e.g. a core check when there
   *  is no core or it does not answer (then **one** item says so, ADR 0464). Never a substitute for
   *  `ok`: what is supposed to be checked and cannot be is `unbekannt`. */
  entfaellt?: boolean;
}

export interface BetriebsCheck {
  /** Stable key — the frontend uses it to translate title and explanation. */
  key: string;
  thema: CheckThema;
  schwere: CheckSchwere;
  pruefe: () => Promise<CheckBefund>;
}

export interface CheckErgebnis extends CheckBefund {
  key: string;
  thema: CheckThema;
  schwere: CheckSchwere;
}

export type CheckAmpel = 'gruen' | 'gelb' | 'rot';

export interface BetriebsCheckStand {
  /** Open items first (must before should before info), then the completed ones. */
  ergebnisse: CheckErgebnis[];
  ampel: CheckAmpel;
  /** Open must items (`todo`) — drives the notice on the start screen. */
  offenMuss: number;
  /** Everything that is not `ok`. */
  offen: number;
  geprueftAm: string;
}

const pruefungen = new Map<string, BetriebsCheck>();

export function registerBetriebsCheck(check: BetriebsCheck): void {
  pruefungen.set(check.key, check);
}

export function listBetriebsChecks(): BetriebsCheck[] {
  return [...pruefungen.values()];
}

/** Nobody waits longer for a page; the update check itself gives up after 5 s (ADR 0048). */
export const CHECK_TIMEOUT_MS = 6_000;

async function mitFrist(check: BetriebsCheck, timeoutMs: number): Promise<CheckBefund> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frist = new Promise<CheckBefund>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          status: 'unbekannt',
          grund: 'keineAntwort',
          detail: `no answer after ${timeoutMs} ms`,
          detailKey: 'keineAntwort',
          detailWerte: { ms: timeoutMs },
        }),
      timeoutMs
    );
  });
  try {
    return await Promise.race([check.pruefe(), frist]);
  } catch (err) {
    return {
      status: 'unbekannt',
      grund: 'ausnahme',
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

const SCHWERE_RANG: Record<CheckSchwere, number> = { muss: 0, sollte: 1, info: 2 };
const STATUS_RANG: Record<CheckStatus, number> = { todo: 0, unbekannt: 1, warn: 2, ok: 3 };

/** Pure: red for an open must item, yellow for everything else that is not `ok`, otherwise green. */
export function ampelVon(ergebnisse: readonly CheckErgebnis[]): CheckAmpel {
  if (ergebnisse.some((e) => e.schwere === 'muss' && e.status === 'todo')) return 'rot';
  if (ergebnisse.some((e) => e.status !== 'ok' && e.schwere !== 'info')) return 'gelb';
  return 'gruen';
}

/** Pure: open items by urgency, completed ones at the end — the register's order is preserved
 *  within the same level (`sort` is stable). */
export function sortiereErgebnisse(ergebnisse: readonly CheckErgebnis[]): CheckErgebnis[] {
  return [...ergebnisse].sort((a, b) => {
    const offenA = a.status === 'ok' ? 1 : 0;
    const offenB = b.status === 'ok' ? 1 : 0;
    if (offenA !== offenB) return offenA - offenB;
    return (
      SCHWERE_RANG[a.schwere] - SCHWERE_RANG[b.schwere] ||
      STATUS_RANG[a.status] - STATUS_RANG[b.status]
    );
  });
}

/** Runs all (or the given) checks in parallel, each with its own deadline. */
export async function fuehreBetriebsCheckAus(
  checks: readonly BetriebsCheck[] = listBetriebsChecks(),
  timeoutMs = CHECK_TIMEOUT_MS,
  now = new Date()
): Promise<BetriebsCheckStand> {
  const alle = await Promise.all(
    checks.map(async (c): Promise<CheckErgebnis | null> => {
      const { entfaellt, ...befund } = await mitFrist(c, timeoutMs);
      if (entfaellt) return null;
      return { key: c.key, thema: c.thema, ...befund, schwere: befund.schwere ?? c.schwere };
    })
  );
  const ergebnisse = alle.filter((e): e is CheckErgebnis => e !== null);
  return {
    ergebnisse: sortiereErgebnisse(ergebnisse),
    ampel: ampelVon(ergebnisse),
    offenMuss: ergebnisse.filter((e) => e.schwere === 'muss' && e.status === 'todo').length,
    offen: ergebnisse.filter((e) => e.status !== 'ok').length,
    geprueftAm: now.toISOString(),
  };
}

/**
 * The most recently computed state for places that ask often — the menu (`nav-status`, ADR 0098)
 * asks every few minutes per admin, and a run reads disks, the database and the release feed (up to
 * 5 s). The tab always recomputes (`maxAlterMs = 0`) and refreshes this state while doing so; what
 * changes the state (alert settings, test mail) discards it. A failed run does not stay around.
 */
export const ZWISCHENSTAND_MS = 5 * 60_000;

let zwischenstand: { at: number; stand: Promise<BetriebsCheckStand> } | null = null;

export function betriebsCheckStand(
  maxAlterMs = ZWISCHENSTAND_MS,
  jetzt = Date.now(),
  checks: readonly BetriebsCheck[] = listBetriebsChecks()
): Promise<BetriebsCheckStand> {
  if (zwischenstand && maxAlterMs > 0 && jetzt - zwischenstand.at < maxAlterMs) {
    return zwischenstand.stand;
  }
  const stand = fuehreBetriebsCheckAus(checks);
  const eintrag = { at: jetzt, stand };
  zwischenstand = eintrag;
  stand.catch(() => {
    if (zwischenstand === eintrag) zwischenstand = null;
  });
  return stand;
}

export function verwirfBetriebsCheckStand(): void {
  zwischenstand = null;
}
