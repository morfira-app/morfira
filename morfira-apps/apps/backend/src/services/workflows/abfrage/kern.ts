import { createHash } from 'node:crypto';
import {
  ABFRAGE_GESEHEN_MAX,
  type PollDelivery,
  type WorkflowPollTrigger,
} from '@morfira/zod-schemas';

import {
  ABFRAGE_ANGEHALTEN_ARTEN,
  ABFRAGE_STOERUNG_AB_FEHLERN,
  abfrageIstStoerung,
} from '@morfira/builder-shared';

import { readResponsePath } from '../../var-path.js';
import { schrittFehlerInfo } from '../../schritt-fehler.js';

/**
 * The pure core of the polling trigger (ADR 0445): what is new, how far the state advances, when is
 * the next retrieval — without network, without database, with the clock as an argument. The poller (`poller.ts`)
 * fetches the pages (`abruf.ts`) and writes the result in **one** transaction together with the
 * runs (`speicher.ts`).
 */

/** An entry of the seen list: key and — for the timestamp marker — its point in time (ms). */
export interface GesehenEintrag {
  k: string;
  t?: number;
}

/** Why a retrieval failed or stopped — key of the translation `workflows.poll.fail.<kind>`. */
export type AbfrageFehlerArt =
  | 'anmeldung'
  | 'drosselung'
  | 'gegenstelle'
  | 'zeit'
  | 'netz'
  | 'folgeadresse'
  | 'antwort'
  | 'element'
  | 'reihenfolge'
  | 'stau'
  | 'liste_zu_lang'
  | 'parameter'
  | 'connector_fehlt'
  | 'connector_aus'
  | 'operation_fehlt'
  | 'nicht_lesend'
  | 'deklaration'
  | 'fehler';

/**
 * **Stopped** instead of failed: the declaration points to something that is (currently) not fit — a
 * switched-off or deleted connector, a missing operation or one that no longer reads. No
 * retrieval goes out; it is checked again in the usual tick, without growing interval (it costs only
 * one query of the own database). Visible in the state and as a disruption in the operations check.
 */
export const ANGEHALTEN: ReadonlySet<string> = new Set(ABFRAGE_ANGEHALTEN_ARTEN);

/** An error that the trigger itself detects — with kind and a neutral English sentence. */
export class AbfrageFehler extends Error {
  constructor(
    readonly art: AbfrageFehlerArt,
    message: string
  ) {
    super(message);
    this.name = 'AbfrageFehler';
  }
}

/** Largest interval when backing off — after that the trigger asks at most four times a day. */
export const RUECKZUG_MAX_MS = 6 * 3_600_000;

/**
 * When the next retrieval is due. After an error the interval grows (tick × 2ⁿ, at most
 * six hours — or the tick if it is longer): another side that refuses does not get
 * continuous fire.
 */
export function naechsterAbrufMs(jetzt: number, taktS: number, fehlerInFolge: number): number {
  const takt = taktS * 1000;
  if (fehlerInFolge <= 0) return jetzt + takt;
  const faktor = 2 ** Math.min(fehlerInFolge, 10);
  return jetzt + Math.min(takt * faktor, Math.max(RUECKZUG_MAX_MS, takt));
}

/** Is the state a disruption that the operations check reports? (one rule with the UI) */
export const istStoerung = abfrageIstStoerung;
export const STOERUNG_AB_FEHLERN = ABFRAGE_STOERUNG_AB_FEHLERN;

/** The kind of an error in a retrieval — for state, backing off and disruption. */
export function fehlerArtVon(err: unknown): AbfrageFehlerArt {
  if (err instanceof AbfrageFehler) return err.art;
  const info = schrittFehlerInfo(err);
  if (info) {
    // Token errors and connected account (ADR 0442): "nicht verbunden" (not connected), "neu verbinden nötig" (reconnect needed) (also
    // after a changed configuration) — a human must act, waiting does not heal it.
    if (
      info.art === 'connector_token' ||
      info.art === 'connector_not_connected' ||
      info.art === 'connector_reconnect'
    ) {
      return 'anmeldung';
    }
    if (info.art === 'connector_status' || info.art === 'http_status') {
      const status = Number(info.teile['status']);
      if (status === 401 || status === 403) return 'anmeldung';
      if (status === 429) return 'drosselung';
      return 'gegenstelle';
    }
    if (info.art === 'connector_rows_expected') return 'antwort';
    if (info.art.startsWith('connector_param')) return 'parameter';
  }
  const e = err as { name?: unknown; message?: unknown; code?: unknown } | null;
  const name = typeof e?.name === 'string' ? e.name : '';
  const message = typeof e?.message === 'string' ? e.message : '';
  // The one retrieval path reports network errors in German (`http-fetch.ts`: "<host> nicht erreichbar: …" (<host> not reachable: …)).
  if (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    /aborted|timed? ?out|Zeitlimit|Zeitüberschreitung/i.test(message)
  ) {
    return 'zeit';
  }
  if (
    /the next page is on|must stay on the connector's own host|next page address is not/i.test(
      message
    )
  ) {
    return 'folgeadresse';
  }
  if (e?.code === 'CONNECTOR_NOT_FOUND') return 'connector_fehlt';
  if (e?.code === 'CONNECTOR_INACTIVE') return 'connector_aus';
  if (
    /fetch failed|nicht erreichbar|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket/i.test(
      message
    )
  ) {
    return 'netz';
  }
  return 'fehler';
}

// ── Values from elements ──────────────────────────────────────────────────────────────────────

/** Offset of a zone to UTC (ms) at a point in time — via `Intl`, without a library. */
function versatzMs(zone: string, utcMs: number): number {
  const teile = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(utcMs))
      .map((p) => [p.type, p.value])
  );
  const alsUtc = Date.UTC(
    Number(teile['year']),
    Number(teile['month']) - 1,
    Number(teile['day']),
    Number(teile['hour']),
    Number(teile['minute']),
    Number(teile['second'])
  );
  return alsUtc - Math.floor(utcMs / 1000) * 1000;
}

/** A wall-clock time in a zone as a point in time (computed twice — holds across the clock change). */
function wandzeitMs(teile: number[], zone: string): number {
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0, sek = 0, ms = 0] = teile;
  const naiv = Date.UTC(y, mo - 1, d, h, mi, sek, ms);
  const erst = naiv - versatzMs(zone, naiv);
  return naiv - versatzMs(zone, erst);
}

/** A read timestamp: point in time in ms, and whether it was only a day (then up to `bis`). */
export interface Zeitstempel {
  t: number;
  /** End of the period the value means — for a calendar date the start of the next day. */
  bis: number;
  tag: boolean;
}

/**
 * A timestamp from an element: ISO with offset (also Jira's `+0100`) or `Z`; without offset read in
 * `zone` (wall clock); a pure date `YYYY-MM-DD` as a whole day in `zone`; a number from 10¹¹
 * as milliseconds, below that seconds. Otherwise `null`.
 */
export function zeitstempelLesen(v: unknown, zone = 'UTC'): Zeitstempel | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) return null;
    const t = v >= 1e11 ? Math.trunc(v) : Math.trunc(v * 1000);
    return { t, bis: t, tag: false };
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d{9,16}$/.test(s)) return zeitstempelLesen(Number(s), zone);
  const tag = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (tag) {
    const [y, mo, d] = [Number(tag[1]), Number(tag[2]), Number(tag[3])];
    const t = wandzeitMs([y, mo, d], zone);
    const morgen = new Date(Date.UTC(y, mo - 1, d + 1));
    const bis = wandzeitMs(
      [morgen.getUTCFullYear(), morgen.getUTCMonth() + 1, morgen.getUTCDate()],
      zone
    );
    return Number.isNaN(t) ? null : { t, bis, tag: true };
  }
  const iso = s.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  if (/(Z|[+-]\d{2}:\d{2})$/i.test(iso)) {
    const t = Date.parse(iso);
    return Number.isNaN(t) ? null : { t, bis: t, tag: false };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?$/.exec(iso);
  if (!m) return null;
  const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
  const t = wandzeitMs(
    [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0), ms],
    zone
  );
  return Number.isNaN(t) ? null : { t, bis: t, tag: false };
}

/** A point in time in milliseconds (zoneless as UTC) — for the own, stored marker. */
export function zeitpunktMs(v: unknown, zone = 'UTC'): number | null {
  return zeitstempelLesen(v, zone)?.t ?? null;
}

/** The identifier of an element as text — very long identifiers as a fingerprint. `null`: none. */
export function kennung(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string' || v.trim() === '') return null;
  return v.length > 200 ? `#${createHash('sha256').update(v).digest('hex')}` : v;
}

/** The marker for the operation's parameter: number parameter in milliseconds, otherwise ISO in UTC. */
export function markeAlsWert(ms: number, paramType: string | undefined): string {
  return paramType === 'number' ? String(Math.trunc(ms)) : new Date(ms).toISOString();
}

// ── State kind 1: timestamp marker ────────────────────────────────────────────────────────────

export interface ZeitstempelErgebnis {
  neu: unknown[];
  marke: number | null;
  gesehen: GesehenEintrag[];
  /** There was more than this retrieval delivers — the rest comes at the next tick. */
  begrenzt: boolean;
  /** Anomaly without error: `zukunft:<n>` — n elements with a timestamp ahead of the own clock. */
  hinweis: string | null;
}

/**
 * An element is new if its **identifier with timestamp** has not yet been seen and its timestamp
 * does not lie before the marker minus overlap (another side that ignores the filter thus triggers
 * no continuous delivery). Delivered in ascending order by timestamp, at most `maxItems`.
 *
 * The marker advances to the highest **delivered** timestamp if a limit is reached,
 * otherwise to the highest one read. With truncated paging the answer must be sorted
 * ascending — otherwise older elements could be on the pages not fetched, and advancing
 * would lose them: the trigger then stops (`reihenfolge`). If the marker does not advance despite the limit (more
 * elements with the same timestamp than one retrieval holds), likewise (`stau`).
 */
export function zeitstempelAuswerten(
  state: { field: string; idField: string; overlapSeconds: number; timeZone?: string },
  vorher: { marke: number | null; gesehen: GesehenEintrag[] },
  items: unknown[],
  {
    abgeschnitten,
    maxItems,
    jetzt = Date.now(),
  }: { abgeschnitten: boolean; maxItems: number; jetzt?: number }
): ZeitstempelErgebnis {
  const ueberlappung = state.overlapSeconds * 1000;
  const gelesen = items.map((item, i) => {
    const id = kennung(readResponsePath(item, state.idField));
    if (id === null) {
      throw new AbfrageFehler(
        'element',
        `element ${i + 1} has no identifier at '${state.idField}'`
      );
    }
    const z = zeitstempelLesen(readResponsePath(item, state.field), state.timeZone ?? 'UTC');
    if (z === null) {
      throw new AbfrageFehler(
        'element',
        `element ${i + 1} has no readable timestamp at '${state.field}'`
      );
    }
    return { item, k: `${id}|${z.t}`, t: z.t, bis: z.bis, tag: z.tag };
  });
  if (abgeschnitten) {
    for (let i = 1; i < gelesen.length; i++) {
      if (gelesen[i]!.t < gelesen[i - 1]!.t) {
        throw new AbfrageFehler(
          'reihenfolge',
          `the result is not sorted ascending by '${state.field}' and more pages remain — ` +
            'sort the operation by this field (e.g. ORDER BY updated ASC)'
        );
      }
    }
  }
  const schonGesehen = new Set(vorher.gesehen.map((e) => e.k));
  const untergrenze = vorher.marke === null ? -Infinity : vorher.marke - ueberlappung;
  const kandidaten: typeof gelesen = [];
  const imAbruf = new Set<string>();
  for (const g of gelesen) {
    // A calendar date means the whole day: it counts as long as the day ends after the lower bound —
    // otherwise with "from now" everything that is still changed today would be lost (better twice).
    const zuAlt = g.tag ? g.bis <= untergrenze : g.t < untergrenze;
    if (zuAlt || schonGesehen.has(g.k) || imAbruf.has(g.k)) continue;
    imAbruf.add(g.k);
    kandidaten.push(g);
  }
  // Stably sorted: equal timestamps stay in the order of the other side.
  kandidaten.sort((a, b) => a.t - b.t);
  const zugestellt = kandidaten.slice(0, maxItems);
  const begrenzt = abgeschnitten || kandidaten.length > maxItems;

  // Elements from the future (timestamp after the own clock, `updated: 2099-…`) do **not** count for the
  // marker (N1): they are delivered, held via the seen list (their `t` lies in the
  // future, so they do not drop out there) and named in the state (`zukunft`). The marker follows only
  // the others and never lies after the own clock — the overlap thus always reaches back from the
  // marker; before, a future element raised the marker to "now + overlap" and an element that became
  // visible late, shortly before the retrieval, was lost.
  const jetztig = (g: { t: number }) => g.t <= jetzt;
  const hoechster = (werte: number[]) => (werte.length > 0 ? Math.max(...werte) : null);
  const zugestelltJetztig = zugestellt.filter(jetztig);
  let bis: number | null;
  if (!begrenzt) bis = hoechster(gelesen.filter(jetztig).map((g) => g.t));
  else if (zugestellt.length > 0)
    bis = zugestelltJetztig.length > 0 ? zugestelltJetztig[zugestelltJetztig.length - 1]!.t : null;
  else bis = hoechster(gelesen.filter(jetztig).map((g) => g.t));
  const hoeher =
    vorher.marke === null ? bis : bis === null ? vorher.marke : Math.max(vorher.marke, bis);
  const marke = hoeher === null ? null : Math.min(hoeher, jetzt);
  const zukunft = gelesen.filter((g) => !jetztig(g)).length;
  if (begrenzt && zugestellt.length === 0 && marke === vorher.marke) {
    throw new AbfrageFehler(
      'stau',
      'more elements share the same timestamp than one poll can fetch — raise the page limit'
    );
  }

  const unten = marke === null ? -Infinity : marke - ueberlappung;
  // `t` of the seen list is the end of the meant period (for a calendar date the end of the day):
  // as long as the other side can still deliver the element, it stays remembered.
  const gesehen = [...vorher.gesehen, ...zugestellt.map((g) => ({ k: g.k, t: g.bis }))].filter(
    (e) => (e.t ?? Infinity) >= unten
  );
  gesehen.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  return {
    neu: zugestellt.map((g) => g.item),
    marke,
    gesehen: gesehen.slice(Math.max(0, gesehen.length - ABFRAGE_GESEHEN_MAX)),
    begrenzt,
    hinweis: zukunft > 0 ? `zukunft:${zukunft}` : null,
  };
}

// ── State kind 3: identifiers of already seen elements ────────────────────────────────────────

export interface KennungenErgebnis {
  neu: unknown[];
  gesehen: GesehenEintrag[];
  begrenzt: boolean;
}

/**
 * New is whoever's identifier is not in the seen list — in the order of the list, at most
 * `maxItems`; the rest stays unseen and comes at the next tick. On setting up ("from now")
 * everything is remembered and nothing delivered.
 *
 * The seen list holds `ABFRAGE_GESEHEN_MAX` identifiers. If the other side delivers more distinct ones,
 * the trigger stops (`liste_zu_lang`): otherwise identifiers that are still in the list would drop out, and
 * every tick would deliver them again. When trimming, identifiers drop out first that no longer
 * appear in the answer, then the oldest.
 */
export function kennungenAuswerten(
  state: { idField: string },
  vorher: { gesehen: GesehenEintrag[] },
  items: unknown[],
  { maxItems, einrichten }: { maxItems: number; einrichten: boolean }
): KennungenErgebnis {
  const gelesen = items.map((item, i) => {
    const id = kennung(readResponsePath(item, state.idField));
    if (id === null) {
      throw new AbfrageFehler(
        'element',
        `element ${i + 1} has no identifier at '${state.idField}'`
      );
    }
    return { item, k: id };
  });
  const inAntwort = new Set(gelesen.map((g) => g.k));
  if (inAntwort.size > ABFRAGE_GESEHEN_MAX) {
    throw new AbfrageFehler(
      'liste_zu_lang',
      `the list has ${inAntwort.size} distinct elements, more than the ${ABFRAGE_GESEHEN_MAX} this trigger can remember — filter the operation`
    );
  }
  const schonGesehen = new Set(vorher.gesehen.map((e) => e.k));
  const neu: typeof gelesen = [];
  const imAbruf = new Set<string>();
  for (const g of gelesen) {
    if (schonGesehen.has(g.k) || imAbruf.has(g.k)) continue;
    imAbruf.add(g.k);
    neu.push(g);
  }
  const zugestellt = einrichten ? [] : neu.slice(0, maxItems);
  const gemerkt = einrichten ? neu : zugestellt;
  let gesehen: GesehenEintrag[] = [...vorher.gesehen, ...gemerkt.map((g) => ({ k: g.k }))];
  if (gesehen.length > ABFRAGE_GESEHEN_MAX) {
    const ueber = gesehen.length - ABFRAGE_GESEHEN_MAX;
    const weg = new Set<number>();
    // First what the answer no longer names (oldest first), then the oldest overall.
    for (let i = 0; i < gesehen.length && weg.size < ueber; i++) {
      if (!inAntwort.has(gesehen[i]!.k)) weg.add(i);
    }
    for (let i = 0; i < gesehen.length && weg.size < ueber; i++) weg.add(i);
    gesehen = gesehen.filter((_, i) => !weg.has(i));
  }
  return {
    neu: zugestellt.map((g) => g.item),
    gesehen,
    begrenzt: !einrichten && neu.length > maxItems,
  };
}

// ── Declaration and start variables ───────────────────────────────────────────────────────────

/** JSON with sorted keys — two equal declarations yield the same text. */
function kanonisch(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(kanonisch).join(',')}]`;
  if (wert && typeof wert === 'object') {
    const o = wert as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${kanonisch(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(wert);
}

/**
 * The fingerprint of the parts of a declaration to which a state belongs: connector, operation, values,
 * state kind including fields (field, parameter, identifier, delta path). If one of them changes, the
 * stored state no longer fits (a marker of operation A says nothing about B). Tick, delivery,
 * limits, "first retrieval", overlap and time zone are not part of it.
 */
/**
 * The parts of the state kind that determine the state — not overlap and time zone: they change how
 * far back is asked or how it is read, not what the marker means (correction M2: a
 * changed overlap would otherwise deliver everything again).
 */
function standKern(state: WorkflowPollTrigger['state']): Record<string, unknown> {
  if (state.kind !== 'timestamp') return state;
  return { kind: state.kind, field: state.field, param: state.param, idField: state.idField };
}

export function deklarationsAbdruck(t: WorkflowPollTrigger): string {
  return createHash('sha256')
    .update(
      kanonisch({
        appId: t.appId ?? null,
        httpConnectorId: t.httpConnectorId,
        operation: t.operation,
        params: t.params ?? {},
        state: standKern(t.state),
      })
    )
    .digest('hex')
    .slice(0, 32);
}

export interface AbfrageMeta {
  workflowId: number;
  connector: string;
  operation: string;
  /** Point in time of the retrieval (ISO). */
  at: string;
}

/**
 * The start variables of the runs: per element `{ item, poll }`, per batch `{ items, poll }`. `poll`
 * names workflow, connector, operation, point in time and count — no payload data.
 */
export function startVariablen(
  meta: AbfrageMeta,
  delivery: PollDelivery,
  items: unknown[]
): Array<Record<string, unknown>> {
  if (items.length === 0) return [];
  if (delivery === 'batch') return [{ items, poll: { ...meta, count: items.length } }];
  return items.map((item, index) => ({ item, poll: { ...meta, count: 1, index } }));
}

/**
 * How long a created run waits for a switched-off workflow (M5): one week — a
 * long weekend or a vacation costs no element, but the element (often with names, addresses)
 * does not lie unprocessed in the database indefinitely. After that the run lapses (`aborted`,
 * element deleted), visible in the state and on the run — but only if the workflow is switched off
 * (N4). If it is switched on, the operations check reports the old backlog as a disruption.
 */
export const ANGELEGT_FRIST_TAGE = 7;
