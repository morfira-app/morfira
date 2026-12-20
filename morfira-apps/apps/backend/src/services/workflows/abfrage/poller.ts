import { randomUUID } from 'node:crypto';
import {
  workflowPollTriggerSchema,
  type ConnectorOperation,
  type WorkflowPollTrigger,
} from '@morfira/zod-schemas';

import { pool } from '../../../db/pool.js';
import { logger } from '../../../logger.js';
import { runWithCostBearer } from '../../ai/cost-bearer.js';
import { alsBetrieb } from '../../betrieb-nachweis.js';
import { schrittFehlerInfo } from '../../schritt-fehler.js';
import { PROZESS_KENNUNG } from '../../prozess.js';
import {
  ABFRAGE_STARTED_BY,
  pgSpeicher,
  type AbfrageErgebnisArt,
  type AbfrageSpeicher,
  type Einrichtung,
  type Haken,
  type StandNeu,
  type StandZeile,
} from './speicher.js';
import { starteAngelegtenLauf, verantwortlichDesWorkflows } from '../engine.js';
import {
  ANGEHALTEN,
  AbfrageFehler,
  deklarationsAbdruck,
  fehlerArtVon,
  kennungenAuswerten,
  markeAlsWert,
  naechsterAbrufMs,
  RUECKZUG_MAX_MS,
  startVariablen,
  zeitpunktMs,
  zeitstempelAuswerten,
  type GesehenEintrag,
} from './kern.js';
import {
  ABRUF_ZEIT_MS,
  connectorUndOperation,
  deltaAbruf,
  listenAbruf,
  type GeladenerConnector,
} from './abruf.js';

/**
 * The poll trigger in operation (ADR 0445): one shared ticker reads the due poll workflows **from the
 * database** on every tick (newly created and changed ones take effect without a restart; the next
 * poll is held in the state and survives a restart). One poll per due workflow:
 *
 *  1. Lock the state row (conditional statement; if another poll holds it, nothing happens).
 *  2. Check the backlog: if as many created runs are still waiting as one poll may deliver, no poll
 *     happens — no pile that grows faster than it is worked off.
 *  3. Check connector and operation (missing/off/not reading ⇒ paused), poll, evaluate.
 *  4. In **one** transaction: create runs for the new items (`pending`), advance the state, write the
 *     log, release the lock.
 *  5. Start the created runs one after another.
 *
 * Runs only from `index.ts` (via `initWorkflowTriggers`), never from `createApp()`/tests.
 */

/** How often the ticker looks for due polls. The smallest interval is one minute. */
export const TICK_MS = 15_000;
/** How long a lock holds — clearly longer than a poll may take (`ABRUF_ZEIT_MS`). */
export const SPERRE_MS = 5 * 60_000;
/** At most this many polls at the same time (across all workflows). */
export const GLEICHZEITIG = 4;

export interface AbfrageDeps {
  speicher: AbfrageSpeicher;
  jetzt: () => number;
  /** Starts the created runs of a workflow (operation: `angelegteLaeufeStarten`). */
  laeufeStarten: (workflowId: number) => void;
  verantwortlich: (workflowId: number) => Promise<string | null>;
  /** Tests only: simulate a crash at one point (an exception there aborts everything). */
  haken?: Haken;
  /** Time limit of a poll (default `ABRUF_ZEIT_MS`) — tests with a hanging remote end shorten it. */
  abrufZeitMs?: number;
}

export const betriebsDeps: AbfrageDeps = {
  speicher: pgSpeicher,
  jetzt: () => Date.now(),
  laeufeStarten: (id) => void angelegteLaeufeStarten(id),
  // Read only at call time: tests that mock the engine load this module as well.
  verantwortlich: (id) => verantwortlichDesWorkflows(id),
};

export interface AbfrageAusgang {
  ergebnis: AbfrageErgebnisArt | 'gesperrt';
  neu: number;
  laeufe: number[];
  fehlerArt?: string;
}

function einrichtungVon(t: WorkflowPollTrigger): Einrichtung {
  return t.firstRun === 'all' ? 'alles' : 'ab_jetzt';
}

/** What a poll has determined before anything is written. */
interface Ausgewertet {
  neu: unknown[];
  elemente: number;
  seiten: number;
  begrenzt: boolean;
  eingerichtet: boolean;
  marke: string | null;
  folge: string | null;
  folgeArt: 'delta' | 'seite' | null;
  gesehen: GesehenEintrag[];
  einrichtung: Einrichtung | null;
  hinweis: string | null;
}

function brauchtWert(p: ConnectorOperation['params'][number] | undefined): boolean {
  if (!p || p.fixed || p.default !== undefined) return false;
  return p.required === true || p.in === 'path';
}

async function abrufen(
  t: WorkflowPollTrigger,
  connector: GeladenerConnector,
  op: ConnectorOperation,
  stand: StandZeile,
  jetzt: () => number,
  zeitMs: number
): Promise<Ausgewertet> {
  const signal = AbortSignal.timeout(zeitMs);
  const ctx = { signal, jetzt };
  const einrichten = stand.einrichtung === 'ab_jetzt';
  const basis = {
    marke: stand.marke,
    folge: stand.folge,
    folgeArt: stand.folgeArt,
    gesehen: stand.gesehen,
    hinweis: null,
  };

  if (t.state.kind === 'timestamp') {
    const state = t.state;
    if (einrichten) {
      // "From now on": the mark is our own clock — nothing is fetched, nothing delivered. Whatever
      // changed in the overlap before that comes with the first real poll (at least once).
      return {
        ...basis,
        neu: [],
        elemente: 0,
        seiten: 0,
        begrenzt: false,
        eingerichtet: true,
        marke: new Date(jetzt()).toISOString(),
        gesehen: [],
        einrichtung: null,
      };
    }
    const markeMs = stand.marke !== null ? zeitpunktMs(stand.marke) : null;
    const p = op.params.find((x) => x.key === state.param);
    const wert =
      markeMs !== null
        ? markeAlsWert(markeMs - state.overlapSeconds * 1000, p?.type)
        : brauchtWert(p)
          ? markeAlsWert(0, p?.type) // "everything" with a required parameter: since the beginning of time
          : null;
    let r = await listenAbruf(
      t,
      connector,
      op,
      wert === null ? null : { param: state.param, wert },
      ctx
    );
    const auswerten = () =>
      zeitstempelAuswerten(state, { marke: markeMs, gesehen: stand.gesehen }, r.items, {
        abgeschnitten: r.abgeschnitten,
        maxItems: t.maxItems,
        jetzt: jetzt(),
      });
    let e: ReturnType<typeof zeitstempelAuswerten>;
    try {
      e = auswerten();
    } catch (err) {
      // The overlap fills the pages with items already delivered, and the page limit leaves nothing
      // new: ask once **from the mark itself** (without overlap). An item written late within the
      // overlap is caught by the next poll, as soon as the backlog is worked off.
      if (!(err instanceof AbfrageFehler && err.art === 'stau') || markeMs === null) throw err;
      r = await listenAbruf(
        t,
        connector,
        op,
        { param: state.param, wert: markeAlsWert(markeMs, p?.type) },
        ctx
      );
      e = auswerten();
    }
    return {
      ...basis,
      neu: e.neu,
      elemente: r.items.length,
      seiten: r.seiten,
      begrenzt: e.begrenzt,
      eingerichtet: false,
      marke: e.marke === null ? null : new Date(e.marke).toISOString(),
      gesehen: e.gesehen,
      einrichtung: null,
      hinweis: e.hinweis,
    };
  }

  if (t.state.kind === 'seen_ids') {
    const r = await listenAbruf(t, connector, op, null, ctx);
    const e = kennungenAuswerten(t.state, { gesehen: stand.gesehen }, r.items, {
      maxItems: t.maxItems,
      einrichten,
    });
    return {
      ...basis,
      neu: e.neu,
      elemente: r.items.length,
      seiten: r.seiten,
      begrenzt: e.begrenzt || r.abgeschnitten,
      eingerichtet: einrichten,
      gesehen: e.gesehen,
      einrichtung: null,
    };
  }

  const r = await deltaAbruf(t, connector, op, stand, ctx);
  const folge = r.folge ?? null;
  // "From now on" with the delta mark: read the round up to the first delta address, deliver nothing.
  const rundeFertig = folge?.art === 'delta';
  return {
    ...basis,
    neu: einrichten ? [] : r.items,
    elemente: r.items.length,
    seiten: r.seiten,
    begrenzt: r.abgeschnitten,
    eingerichtet: einrichten,
    folge: folge?.wert ?? null,
    folgeArt: folge?.art ?? null,
    einrichtung: einrichten && !rundeFertig ? 'ab_jetzt' : null,
  };
}

/** The remote end's text, if there is one — shortened, stored for admins only. */
function gegenstelleVon(err: unknown): string | null {
  const g = schrittFehlerInfo(err)?.gegenstelle;
  return g ? g.slice(0, 2000) : null;
}

/**
 * One poll of a workflow. `triggerConfig` is the stored declaration; an invalid one pauses the
 * trigger (it is never guessed). Throws only if the write itself fails (or a test simulates a crash
 * there) — the lock then expires, nothing is half-written.
 */
export async function abfrageAusfuehren(
  workflowId: number,
  triggerConfig: unknown,
  ausloeser: 'takt' | 'hand',
  deps: AbfrageDeps = betriebsDeps
): Promise<AbfrageAusgang> {
  const beginn = deps.jetzt();
  const parsed = workflowPollTriggerSchema.safeParse(triggerConfig);
  const t = parsed.success ? parsed.data : null;
  const abdruck = t ? deklarationsAbdruck(t) : 'ungueltig';
  // The token begins with the process: if it dies, the next poll recognizes the lock as orphaned.
  const token = `${PROZESS_KENNUNG}#${randomUUID()}`;
  const vorher = await deps.speicher.sperren(
    workflowId,
    token,
    new Date(beginn),
    new Date(beginn + SPERRE_MS),
    { abdruck, einrichtung: t ? einrichtungVon(t) : 'ab_jetzt' }
  );
  if (!vorher) return { ergebnis: 'gesperrt', neu: 0, laeufe: [] };

  // If the state belongs to another declaration (connector, operation, values, state kind changed
  // without saving having reset it), it starts anew — safely "from now on".
  const stand: StandZeile =
    vorher.abdruck === abdruck
      ? vorher
      : {
          ...vorher,
          abdruck,
          einrichtung: 'ab_jetzt',
          marke: null,
          folge: null,
          folgeArt: null,
          gesehen: [],
        };
  const taktS = t?.intervalSeconds ?? 300;
  const meta = { connectorId: null as number | null, connector: null as string | null };

  const schreiben = async (
    ergebnis: AbfrageErgebnisArt,
    neuerStand: Omit<StandNeu, 'abdruck' | 'letzterAbruf'>,
    zahlen: { seiten: number; elemente: number; neu: number },
    laeufe: Array<Record<string, unknown>>,
    fehler?: { art: string; text: string | null; gegenstelle: string | null }
  ): Promise<number[] | null> => {
    const ende = deps.jetzt();
    return deps.speicher.abschliessen(workflowId, token, {
      laeufe,
      verantwortlich: laeufe.length > 0 ? await deps.verantwortlich(workflowId) : null,
      stand: { ...neuerStand, abdruck, letzterAbruf: new Date(ende) },
      protokoll: {
        begonnen: new Date(beginn),
        dauerMs: Math.max(0, ende - beginn),
        connectorId: meta.connectorId ?? t?.httpConnectorId ?? null,
        connector: meta.connector,
        operation: t?.operation ?? null,
        ...zahlen,
        laeufe: laeufe.length,
        ergebnis,
        fehlerArt: fehler?.art ?? null,
        fehler: fehler?.text ?? null,
        fehlerGegenstelle: fehler?.gegenstelle ?? null,
        hinweis: neuerStand.hinweis,
        ausloeser,
      },
      haken: deps.haken,
    });
  };

  // Backlog: the runs of the last poll have not been worked off yet.
  if (t && (await deps.speicher.angelegteLaeufe(workflowId)) >= t.maxItems) {
    const ids = await schreiben(
      'uebersprungen',
      {
        einrichtung: stand.einrichtung,
        marke: stand.marke,
        folge: stand.folge,
        folgeArt: stand.folgeArt,
        gesehen: stand.gesehen,
        naechsterAbruf: new Date(deps.jetzt() + taktS * 1000),
        fehlerArt: stand.fehlerArt,
        fehler: stand.fehler,
        fehlerGegenstelle: stand.fehlerGegenstelle,
        fehlerInFolge: stand.fehlerInFolge,
        pauseBis: stand.pauseBis,
        hinweis: stand.hinweis,
        zugestellt: 0,
      },
      { seiten: 0, elemente: 0, neu: 0 },
      []
    );
    deps.laeufeStarten(workflowId);
    return ids === null
      ? { ergebnis: 'gesperrt', neu: 0, laeufe: [] }
      : { ergebnis: 'uebersprungen', neu: 0, laeufe: [] };
  }

  let a: Ausgewertet;
  try {
    if (!t) {
      throw new AbfrageFehler(
        'deklaration',
        `the stored poll declaration is not valid: ${parsed.success ? '' : (parsed.error.issues[0]?.message ?? '')}`
      );
    }
    const { connector, op } = await connectorUndOperation(t);
    meta.connectorId = connector.id;
    meta.connector = connector.name;
    a = await abrufen(t, connector, op, stand, deps.jetzt, deps.abrufZeitMs ?? ABRUF_ZEIT_MS);
  } catch (err) {
    const art = fehlerArtVon(err);
    const angehalten = ANGEHALTEN.has(art);
    const inFolge = angehalten ? stand.fehlerInFolge : stand.fehlerInFolge + 1;
    const text = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    // If the remote end demands a pause (Retry-After), the next poll is not earlier than that (M7) —
    // capped like the backing off.
    const pauseS = Number(schrittFehlerInfo(err)?.teile['retryAfterS']);
    const pauseNeu =
      Number.isFinite(pauseS) && pauseS > 0
        ? new Date(deps.jetzt() + Math.min(pauseS * 1000, RUECKZUG_MAX_MS))
        : null;
    // A pause already running at the remote end stays (K-a) — even if this poll (by hand, despite
    // the pause) failed for another reason.
    const pauseBis = spaetere(pauseNeu, offenePause(stand.pauseBis, deps.jetzt()));
    const naechster = Math.max(
      angehalten ? deps.jetzt() + taktS * 1000 : naechsterAbrufMs(deps.jetzt(), taktS, inFolge),
      pauseBis?.getTime() ?? 0
    );
    logger.warn({ workflowId, art, inFolge }, 'Abfrage-Trigger: Abruf gescheitert');
    const ids = await schreiben(
      angehalten ? 'angehalten' : 'fehler',
      {
        // The state never advances when the poll fails.
        einrichtung: stand.einrichtung,
        marke: stand.marke,
        folge: stand.folge,
        folgeArt: stand.folgeArt,
        gesehen: stand.gesehen,
        naechsterAbruf: new Date(naechster),
        fehlerArt: art,
        fehler: text,
        fehlerGegenstelle: gegenstelleVon(err),
        fehlerInFolge: inFolge,
        pauseBis,
        hinweis: stand.hinweis,
        zugestellt: 0,
      },
      { seiten: 0, elemente: 0, neu: 0 },
      [],
      { art, text, gegenstelle: gegenstelleVon(err) }
    );
    return ids === null
      ? { ergebnis: 'gesperrt', neu: 0, laeufe: [] }
      : { ergebnis: angehalten ? 'angehalten' : 'fehler', neu: 0, laeufe: [], fehlerArt: art };
  }

  if (deps.haken) await deps.haken('nach_abruf');

  const laeufe = startVariablen(
    {
      workflowId,
      connector: meta.connector ?? '',
      operation: t.operation,
      at: new Date(beginn).toISOString(),
    },
    t.delivery,
    a.neu
  );
  const ergebnis: AbfrageErgebnisArt = a.eingerichtet
    ? 'eingerichtet'
    : a.neu.length === 0
      ? 'leer'
      : a.begrenzt
        ? 'begrenzt'
        : 'ok';
  const ende = deps.jetzt();
  // A poll by hand despite a pause does not lift the pause (K-a): the interval keeps waiting until then.
  const pauseBleibt = offenePause(stand.pauseBis, ende);
  const ids = await schreiben(
    ergebnis,
    {
      einrichtung: a.einrichtung,
      marke: a.marke,
      folge: a.folge,
      folgeArt: a.folgeArt,
      gesehen: a.gesehen,
      naechsterAbruf: new Date(Math.max(ende + taktS * 1000, pauseBleibt?.getTime() ?? 0)),
      letzterErfolg: new Date(ende),
      fehlerArt: null,
      fehler: null,
      fehlerGegenstelle: null,
      fehlerInFolge: 0,
      pauseBis: pauseBleibt,
      hinweis: a.hinweis,
      zugestellt: a.neu.length,
    },
    { seiten: a.seiten, elemente: a.elemente, neu: a.neu.length },
    laeufe
  );
  if (ids === null) return { ergebnis: 'gesperrt', neu: 0, laeufe: [] };
  if (ids.length > 0) deps.laeufeStarten(workflowId);
  return { ergebnis, neu: a.neu.length, laeufe: ids };
}

/** The remote end's pause, as long as it has not expired. */
function offenePause(pauseBis: Date | null, jetzt: number): Date | null {
  return pauseBis !== null && pauseBis.getTime() > jetzt ? pauseBis : null;
}

function spaetere(a: Date | null, b: Date | null): Date | null {
  if (a === null) return b;
  if (b === null) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

// ── Starting created runs ────────────────────────────────────────────────────────────────────

const amAbarbeiten = new Set<number>();

/**
 * Starts the created runs of a workflow **one after another**, oldest first — the order of delivery
 * is kept, and a poll with a hundred items does not start a hundred runs at once. At most one worker
 * per workflow in the process; taking over each run is additionally atomic (`starteAngelegtenLauf`),
 * across processes as well.
 */
export async function angelegteLaeufeStarten(workflowId: number): Promise<void> {
  if (amAbarbeiten.has(workflowId)) return;
  amAbarbeiten.add(workflowId);
  try {
    for (;;) {
      const res = await pool.query<{ id: number }>(
        `SELECT id FROM app.workflow_run
          WHERE workflow_id = $1 AND status = 'pending' AND started_by = $2
          ORDER BY id LIMIT 1`,
        [workflowId, ABFRAGE_STARTED_BY]
      );
      const id = res.rows[0]?.id;
      if (id === undefined) break;
      const r = await starteAngelegtenLauf(id);
      // Not taken over: the workflow is switched off (the run waits) or someone else has it.
      if (r === null) {
        const noch = await pool.query(
          "SELECT 1 FROM app.workflow_run WHERE id = $1 AND status = 'pending'",
          [id]
        );
        if ((noch.rowCount ?? 0) > 0) break;
      }
    }
  } catch (err) {
    logger.error(
      { workflowId, err: String(err) },
      'Abfrage-Trigger: angelegte Läufe nicht gestartet'
    );
  } finally {
    amAbarbeiten.delete(workflowId);
  }
}

// ── Ticker ───────────────────────────────────────────────────────────────────────────────────

/** Polls that are running right now — across **all** ticks and "poll now" (M3: a real upper limit). */
const imAbruf = new Set<number>();

async function einAbruf(
  workflowId: number,
  triggerConfig: unknown,
  ausloeser: 'takt' | 'hand',
  deps: AbfrageDeps
): Promise<AbfrageAusgang> {
  imAbruf.add(workflowId);
  try {
    const verantwortlich = await deps.verantwortlich(workflowId);
    return await runWithCostBearer(
      { bearer: ABFRAGE_STARTED_BY, verantwortlich, ausfuehrend: 'system' },
      () => abfrageAusfuehren(workflowId, triggerConfig, ausloeser, deps)
    );
  } finally {
    imAbruf.delete(workflowId);
  }
}

/** "Poll now" from Administration — counts toward the running polls. */
export function abfrageVonHand(
  workflowId: number,
  triggerConfig: unknown,
  deps: AbfrageDeps = betriebsDeps
): Promise<AbfrageAusgang> {
  if (imAbruf.has(workflowId)) {
    return Promise.resolve({ ergebnis: 'gesperrt', neu: 0, laeufe: [] });
  }
  return einAbruf(workflowId, triggerConfig, 'hand', deps);
}

/**
 * One tick: report a sign of life, recover orphaned runs, let created ones expire (`aufraeumen`),
 * start stranded created runs, then due polls — only as many as are still free under `GLEICHZEITIG`
 * (counted across all ticks; a hanging poll occupies its slot until the time limit). Starting does
 * not wait for the end; the returned promise resolves when the polls started in this tick are done
 * (for tests). Each poll runs on behalf of whoever is responsible for the workflow (ADR 0420); the
 * ticker itself on behalf of the operation.
 */
export async function abfrageTakt(deps: AbfrageDeps = betriebsDeps): Promise<void> {
  await deps.speicher.aufraeumen(PROZESS_KENNUNG, new Date(deps.jetzt()));
  for (const id of await deps.speicher.mitAngelegtenLaeufen()) deps.laeufeStarten(id);
  const faellig = await deps.speicher.faellige(new Date(deps.jetzt()));
  // Counted only after the last `await` — so a second tick sees the slots of this tick.
  const frei = GLEICHZEITIG - imAbruf.size;
  if (frei <= 0) return;
  const jetztDran = faellig.filter((f) => !imAbruf.has(f.workflowId)).slice(0, frei);
  const laufend = jetztDran.map((f) =>
    einAbruf(f.workflowId, f.triggerConfig, 'takt', deps).catch((err: unknown) => {
      logger.error(
        { workflowId: f.workflowId, err: String(err) },
        'Abfrage-Trigger: Abruf nicht abgeschlossen'
      );
    })
  );
  await Promise.all(laufend);
}

/** How many polls are running right now — for tests of the upper limit. */
export function laufendeAbrufe(): number {
  return imAbruf.size;
}

let ticker: ReturnType<typeof setInterval> | null = null;

const tick = () =>
  void alsBetrieb('abfrage', () => abfrageTakt()).catch((err: unknown) =>
    logger.error({ err: String(err) }, 'Abfrage-Trigger: Tick gescheitert')
  );

export function initAbfrageTrigger(): void {
  if (ticker) return;
  // Right at start, once: sign of life, recover orphaned runs from the previous process.
  tick();
  ticker = setInterval(tick, TICK_MS);
  ticker.unref?.();
}

export function stopAbfrageTrigger(): void {
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}
