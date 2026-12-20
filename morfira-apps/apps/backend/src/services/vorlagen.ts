import { createHash } from 'node:crypto';
import { checkActionParams } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { finishAiRun, startAiRun } from './ai/ai-runs.js';
import { runInAiRun, runWithCostBearer } from './ai/cost-bearer.js';
import { fuehreAktionGestuftAus, type GestufteAktion } from './ai/tools-daten.js';
import { applyAppVariables } from './app-variables.js';
import { anwenderAktionen } from './assistant/aktionen.js';
import { logAudit } from './audit-service.js';
import { buildSystemContextTree } from './context.js';
import { runInDatenLauf } from './records/daten-lauf.js';
import { laufAenderungen } from './records/lauf-ruecknahme.js';
import { runAction, type LaufWirkung } from './actions/engine.js';
import { verweisAnzeigen } from './actions/verweis-parameter.js';
import { getRunDetail } from './monitoring-service.js';
import { sendToUser } from './sse-manager.js';

/**
 * **An agent proposes, a human approves** (ADR 0422).
 *
 * A foreign agent cannot execute an action of level "nach Zustimmung" (after consent) — that needs
 * a human, which does not exist over MCP. But it can **propose** it: action and parameters
 * are checked and frozen, the human sees it in Oversight (and in "Meine Aufgaben" (My tasks) of an
 * app with a task list) and approves or rejects it.
 * Whoever could press the button in the UI may approve (E11); on approval the
 * action runs immediately, as a run of the access, with the approver responsible (E12, ADR 0420).
 */

/** How long a proposal is valid (E14) — the same deadline as Core's approvals. */
export const VORLAGE_GUELTIG_STUNDEN = 72;

export type VorlageStand =
  | 'wartet'
  | 'in_ausfuehrung'
  | 'ungewiss'
  | 'freigegeben'
  | 'gescheitert'
  | 'abgelehnt'
  | 'verfallen';

export interface Vorlage {
  id: number;
  appId: number;
  actionId: number;
  aktion: string;
  params: Record<string, string>;
  begruendung: string | null;
  vorgelegtVon: string;
  zugangVerantwortlich: string | null;
  stand: VorlageStand;
  erstelltAm: string;
  laeuftAbAm: string;
  entschiedenVon: string | null;
  entschiedenAm: string | null;
  kommentar: string | null;
  laufId: number | null;
  ergebnis: Record<string, unknown> | null;
  /** Proposed by this person's personal assistant (ADR 0562) — otherwise `null`. */
  fuerPerson: string | null;
  /** Who recorded the outcome of an uncertain proposal (ADR 0564) — otherwise `null`. */
  nachgeprueftVon: string | null;
  /** Which run in Core the assistant's proposal comes from (ADR 0569) — otherwise `null`. */
  coreLauf: string | null;
  /**
   * Identical waiting proposals of the same run (ADR 0569, E19): key and size of the group that
   * this person can approve together — only in the list for them, otherwise the field is missing.
   */
  gruppe?: { schluessel: string; anzahl: number };
  /** The wording with which the person instructed their assistant (Ü12) — from the run. */
  auftrag: string | null;
  /** Why the run had read foreign text when it proposed (Core ADR-102) — empty: clean. */
  befleckt: string[];
  /** ADR 0597: the parameters as proposed — set only after a correction; `params` is the corrected. */
  paramsVorgelegt: Record<string, string> | null;
  /** ADR 0597: who corrected the parameters last — otherwise `null`. */
  korrigiertVon: string | null;
  /**
   * ADR 0606: the display value of the record a reference parameter names, by parameter key — only
   * in the list for the human who decides, read when it is shown.
   */
  verweise?: Record<string, string>;
}

const SPALTEN = `id, app_id, action_id, aktion_name, params, begruendung, vorgelegt_von,
  zugang_verantwortlich, stand, erstellt_am, laeuft_ab_am, entschieden_von, entschieden_am,
  kommentar, lauf_id, ergebnis, fuer_person, auftrag, befleckt, nachgeprueft_von, core_lauf,
  params_vorgelegt, korrigiert_von`;

const iso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : v ? String(v) : null;

function zuVorlage(r: Record<string, unknown>): Vorlage {
  return {
    id: r['id'] as number,
    appId: r['app_id'] as number,
    actionId: r['action_id'] as number,
    aktion: r['aktion_name'] as string,
    params: (r['params'] as Record<string, string> | null) ?? {},
    begruendung: (r['begruendung'] as string | null) ?? null,
    vorgelegtVon: r['vorgelegt_von'] as string,
    zugangVerantwortlich: (r['zugang_verantwortlich'] as string | null) ?? null,
    stand: r['stand'] as VorlageStand,
    erstelltAm: iso(r['erstellt_am']) ?? '',
    laeuftAbAm: iso(r['laeuft_ab_am']) ?? '',
    entschiedenVon: (r['entschieden_von'] as string | null) ?? null,
    entschiedenAm: iso(r['entschieden_am']),
    kommentar: (r['kommentar'] as string | null) ?? null,
    laufId: (r['lauf_id'] as number | null) ?? null,
    ergebnis: (r['ergebnis'] as Record<string, unknown> | null) ?? null,
    fuerPerson: (r['fuer_person'] as string | null) ?? null,
    nachgeprueftVon: (r['nachgeprueft_von'] as string | null) ?? null,
    coreLauf: (r['core_lauf'] as string | null) ?? null,
    auftrag: (r['auftrag'] as string | null) ?? null,
    befleckt: (r['befleckt'] as string[] | null) ?? [],
    paramsVorgelegt: (r['params_vorgelegt'] as Record<string, string> | null) ?? null,
    korrigiertVon: (r['korrigiert_von'] as string | null) ?? null,
  };
}

/** Catch up expired proposals (E14) — on reading, instead of a scheduler job of its own. */
async function verfallNachziehen(appId: number): Promise<void> {
  await pool.query(
    `UPDATE app.aktion_vorlage SET stand = 'verfallen'
      WHERE app_id = $1 AND stand = 'wartet' AND laeuft_ab_am <= now()`,
    [appId]
  );
  await pool.query(
    `UPDATE app.aktion_vorlage SET stand = 'ungewiss'
      WHERE app_id = $1 AND stand = 'in_ausfuehrung'
        AND entschieden_am <= now() - make_interval(mins => $2)`,
    [appId, AUSFUEHRUNG_UNGEWISS_NACH_MINUTEN]
  );
}

/**
 * After this many minutes a running execution counts as **uncertain** (ADR 0564, E20). An action
 * runs in one transaction and takes seconds; whoever has heard nothing after half an hour
 * should look. If the result still comes, it wins.
 */
export const AUSFUEHRUNG_UNGEWISS_NACH_MINUTEN = 30;

/**
 * At startup: whatever is still `in_ausfuehrung` was begun by the process before the restart and
 * not finished — its outcome is uncertain (ADR 0564). One process per instance: the new one executes
 * none of it. Returns the count; never throws.
 */
export async function unterbrocheneAlsUngewiss(): Promise<number> {
  try {
    const r = await pool.query(
      `UPDATE app.aktion_vorlage SET stand = 'ungewiss' WHERE stand = 'in_ausfuehrung'`
    );
    return r.rowCount ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Records the outcome of an uncertain proposal (ADR 0564, E20): whoever approved has
 * looked. `geschehen` ⇒ `freigegeben`, otherwise `gescheitert` — never a new run; repeating
 * would mean proposing anew. Only the person who approved; otherwise as if unknown.
 */
export async function vorlageKlaeren(
  appId: number,
  id: number,
  auth: Fragender,
  geschehen: boolean
): Promise<Vorlage> {
  const { rows } = await pool.query(
    `UPDATE app.aktion_vorlage
        SET stand = $4, nachgeprueft_von = $3, nachgeprueft_am = now()
      WHERE id = $1 AND app_id = $2 AND stand = 'ungewiss' AND entschieden_von = $3
      RETURNING ${SPALTEN}`,
    [id, appId, auth.username, geschehen ? 'freigegeben' : 'gescheitert']
  );
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row)
    throw new AppError(404, 'NOT_FOUND', 'No uncertain draft with this id.').withMessageKey(
      'serverErrors.vorlagen.noUncertainDraft'
    );
  await logAudit(pool, {
    appId,
    username: auth.username,
    action: 'update',
    objectType: 'aktion_vorlage',
    objectId: id,
    after: { nachgeprueft: geschehen ? 'geschehen' : 'nicht_geschehen' },
  });
  return zuVorlage(row);
}

/**
 * Can an action be proposed? Without a contract an action would accept any key, and a parameter
 * covers scope-less placeholders (`${TODAY}`, run variables — `params` takes precedence, review MCP
 * S-33). So only what has a contract or reads no parameters at all — and then without parameters.
 */
export function vorlegbar(a: Pick<GestufteAktion, 'params' | 'paramsUsed'>): boolean {
  return (a.params?.length ?? 0) > 0 || a.paramsUsed.length === 0;
}

/** Why a proposal is refused — the caller words it for its own tool. */
export type VorschlagsAbweisung = 'not-proposable' | 'params-not-accepted' | 'params-invalid';

/**
 * The check before {@link vorlageAnlegen}, shared by MCP (`apps_propose_action`, ADR 0422/0562) and
 * the user assistant when it proposes: the action must be
 * among `angeboten` (what the caller's boundary offers) and proposable, the parameters must match the
 * contract — checked **now** and frozen, so that exactly what the human sees is approved. One check
 * for both, so that the boundary cannot drift between two copies.
 */
export function pruefeVorschlag<
  T extends Pick<GestufteAktion, 'params' | 'paramsUsed'> & { id: number },
>(
  angeboten: readonly T[],
  actionId: number,
  roh: Record<string, unknown> | undefined
):
  | { ok: true; aktion: T; params: Record<string, string> }
  | { ok: false; code: VorschlagsAbweisung; message?: string } {
  const aktion = angeboten.find((a) => a.id === actionId);
  if (!aktion || !vorlegbar(aktion)) return { ok: false, code: 'not-proposable' };
  const werte = roh ?? {};
  if (!aktion.params?.length && Object.keys(werte).length > 0) {
    return {
      ok: false,
      code: 'params-not-accepted',
      message: 'This action has no parameter contract and accepts no parameters.',
    };
  }
  const { params, problems } = checkActionParams(aktion.params, werte);
  if (problems.length > 0) {
    return {
      ok: false,
      code: 'params-invalid',
      message: `Parameters do not match the contract: ${problems.join('; ')}`,
    };
  }
  return { ok: true, aktion, params };
}

/**
 * Creates a proposal. The caller has already checked action and parameters with
 * {@link pruefeVorschlag}. The person responsible
 * for the access is notified — they need not approve themselves, but should know what their agent
 * proposes (E11).
 */
export async function vorlageAnlegen(input: {
  appId: number;
  appSlug: string;
  actionId: number;
  aktion: string;
  params: Record<string, string>;
  begruendung: string | null;
  zugangId: number | null;
  vorgelegtVon: string;
  zugangVerantwortlich: string | null;
  /** ADR 0562: from this person's personal assistant — with wording and taint of the run. */
  fuerPerson?: string;
  auftrag?: string | null;
  befleckt?: string[];
  /** ADR 0569: which run in Core it comes from — from the header, never from the model. */
  coreLauf?: string | null;
}): Promise<Vorlage> {
  const { rows } = await pool.query(
    `INSERT INTO app.aktion_vorlage
       (app_id, action_id, aktion_name, params, begruendung, zugang_id, vorgelegt_von,
        zugang_verantwortlich, laeuft_ab_am, fuer_person, auftrag, befleckt, core_lauf)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, now() + make_interval(hours => $9),
             $10, $11, $12::text[], $13)
     RETURNING ${SPALTEN}`,
    [
      input.appId,
      input.actionId,
      input.aktion,
      JSON.stringify(input.params),
      input.begruendung,
      input.zugangId,
      input.vorgelegtVon,
      input.zugangVerantwortlich,
      VORLAGE_GUELTIG_STUNDEN,
      input.fuerPerson ?? null,
      input.auftrag ?? null,
      input.befleckt ?? [],
      input.coreLauf ?? null,
    ]
  );
  const vorlage = zuVorlage(rows[0] as Record<string, unknown>);
  if (input.zugangVerantwortlich) {
    await melden(input.appId, input.zugangVerantwortlich, {
      title: `Vorlage zur Freigabe: ${input.aktion}`,
      body: input.fuerPerson
        ? `Ihr Assistent legt „${input.aktion}“ zur Freigabe vor — in der Aufsicht.`
        : `${input.vorgelegtVon} legt „${input.aktion}“ vor — in der Aufsicht. Freigeben kann, wer die Aktion an der Oberfläche auslösen darf.`,
    }).catch(() => undefined);
  }
  return vorlage;
}

/**
 * Where the notification leads: Oversight (ADR 0563, H8). It shows the waiting proposals of all apps
 * with the same card; "Meine Aufgaben" (My tasks) exists only in apps with a task list.
 */
export const VORLAGEN_ORT = '/aufsicht';

async function melden(
  appId: number,
  wer: string,
  m: { title: string; body: string }
): Promise<void> {
  const note = await pool.query<{ id: number; created_at: Date }>(
    `INSERT INTO app.application_notification (app_id, recipient, level, title, body, payload)
     VALUES ($1, $2, 'info', $3, $4, $5::jsonb) RETURNING id, created_at`,
    [appId, wer, m.title, m.body, JSON.stringify({ url: VORLAGEN_ORT })]
  );
  sendToUser(wer, 'notification', {
    id: note.rows[0]!.id,
    appId,
    level: 'info',
    title: m.title,
    body: m.body,
    createdAt: new Date(note.rows[0]!.created_at).toISOString(),
    url: VORLAGEN_ORT,
  });
}

/** A proposal as the proposing access sees it — only its own (`apps_get_proposal`). */
export async function vorlageDesZugangs(
  appId: number,
  id: number,
  vorgelegtVon: string
): Promise<Vorlage | null> {
  await verfallNachziehen(appId);
  const { rows } = await pool.query(
    `SELECT ${SPALTEN} FROM app.aktion_vorlage WHERE id = $1 AND app_id = $2 AND vorgelegt_von = $3`,
    [id, appId, vorgelegtVon]
  );
  return rows[0] ? zuVorlage(rows[0] as Record<string, unknown>) : null;
}

/** Maximum number of proposals that `apps_list_proposals` names at once. */
export const VORLAGEN_LISTE_MAX = 50;

/**
 * The proposing access's own proposals, newest first (`apps_list_proposals`, B12): an
 * agent without memory between two sessions thereby finds again what it proposed — without knowing the
 * identifier. Only its own, like `vorlageDesZugangs`. One more row is fetched, so that the
 * cap is reported as `truncated` instead of silently.
 */
export async function vorlagenDesZugangs(
  appId: number,
  vorgelegtVon: string,
  opts: { stand?: VorlageStand; limit?: number } = {}
): Promise<{ vorlagen: Vorlage[]; truncated: boolean }> {
  await verfallNachziehen(appId);
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 20), 1), VORLAGEN_LISTE_MAX);
  const params: unknown[] = [appId, vorgelegtVon, limit + 1];
  if (opts.stand) params.push(opts.stand);
  const { rows } = await pool.query(
    `SELECT ${SPALTEN} FROM app.aktion_vorlage
      WHERE app_id = $1 AND vorgelegt_von = $2${opts.stand ? ' AND stand = $4' : ''}
      ORDER BY erstellt_am DESC, id DESC LIMIT $3`,
    params
  );
  return {
    vorlagen: rows.slice(0, limit).map((r) => zuVorlage(r as Record<string, unknown>)),
    truncated: rows.length > limit,
  };
}

type Fragender = { username: string; isAdmin: boolean };

/** The actions that this human could trigger in the app — the boundary of approval (E11). */
async function freigebbar(appId: number, auth: Fragender): Promise<Map<number, GestufteAktion>> {
  const { ausfuehrbar } = await anwenderAktionen(appId, auth);
  return new Map(ausfuehrbar.map((a) => [a.id, a]));
}

/** The waiting proposals of an app that this human may approve — for Oversight and "Meine Aufgaben" (My tasks). */
export async function offeneVorlagen(appId: number, auth: Fragender): Promise<Vorlage[]> {
  await verfallNachziehen(appId);
  const darf = await freigebbar(appId, auth);
  // No early exit on an empty `darf`: whoever approved sees an uncertain proposal even
  // if they could not approve anything today (ADR 0564).
  const { rows } = await pool.query(
    `SELECT ${SPALTEN} FROM app.aktion_vorlage
      WHERE app_id = $1 AND (stand = 'wartet' OR (stand = 'ungewiss' AND entschieden_von = $2))
      ORDER BY erstellt_am`,
    [appId, auth.username]
  );
  const liste = rows
    .map((r) => zuVorlage(r as Record<string, unknown>))
    .filter(
      // Whoever approved sees uncertain ones — even without the right from back then (ADR 0564):
      // looking and recording is not triggering.
      (v) => v.stand === 'ungewiss' || (darf.has(v.actionId) && eigeneOderOffene(v, auth))
    );
  return gruppenSetzen(await mitVerweisen(appId, liste, darf), auth);
}

/** Puts the display values of reference parameters next to their keys (ADR 0606). */
async function mitVerweisen(
  appId: number,
  liste: Vorlage[],
  aktionen: Map<number, Pick<GestufteAktion, 'params'>>
): Promise<Vorlage[]> {
  const mitVerweis = liste.some((v) =>
    aktionen.get(v.actionId)?.params?.some((p) => p.reference?.display)
  );
  if (!mitVerweis) return liste;
  const anzeigen = await verweisAnzeigen(
    appId,
    liste.map((v) => ({ contract: aktionen.get(v.actionId)?.params, params: v.params }))
  );
  return liste.map((v, i) => {
    const verweise = anzeigen[i];
    return verweise && Object.keys(verweise).length > 0 ? { ...v, verweise } : v;
  });
}

/** A joint approval covers at most this many proposals (ADR 0569, E19). */
export const REICHWEITE_MAX = 20;

const gruppenSchluessel = (v: Pick<Vorlage, 'actionId' | 'coreLauf'>) =>
  `${v.actionId}:${v.coreLauf ?? ''}`;

/**
 * Pure: identical waiting proposals of the own assistant from the same run (ADR 0569, E19) —
 * same action, same run, same person. Only from two on does a proposal get a group.
 */
export function gruppenSetzen(liste: Vorlage[], auth: Pick<Fragender, 'username'>): Vorlage[] {
  const zaehler = new Map<string, number>();
  const passt = (v: Vorlage) =>
    v.stand === 'wartet' && v.coreLauf !== null && v.fuerPerson === auth.username;
  for (const v of liste) {
    if (passt(v)) zaehler.set(gruppenSchluessel(v), (zaehler.get(gruppenSchluessel(v)) ?? 0) + 1);
  }
  return liste.map((v) => {
    const anzahl = passt(v) ? (zaehler.get(gruppenSchluessel(v)) ?? 0) : 0;
    return anzahl > 1
      ? {
          ...v,
          gruppe: { schluessel: gruppenSchluessel(v), anzahl: Math.min(anzahl, REICHWEITE_MAX) },
        }
      : v;
  });
}

/** Pure: the taint of `v` does not go beyond that of the proposal on which approval is given. */
export function nichtMehrBefleckt(v: Pick<Vorlage, 'befleckt'>, anker: Pick<Vorlage, 'befleckt'>) {
  return v.befleckt.every((g) => anker.befleckt.includes(g));
}

export interface GemeinsamErgebnis {
  id: number;
  stand: VorlageStand | 'lage-geaendert' | 'uebersprungen';
  fehler?: string;
}

/**
 * **Approve together** (ADR 0569): on one proposal of their assistant, the person approves
 * all identical waiting proposals **of the same run** — same action, at most
 * {@link REICHWEITE_MAX}, each with its own values. Each runs like a single approval
 * (`vorlageEntscheiden`, with the fingerprint of its seen preview, E22) and appears individually in the
 * result. Not going along: proposals whose preview the person has not seen, and those whose
 * run had read more foreign text when proposing than at the proposal on which they approve
 * ("Befleckung nach der Freigabe beendet die Reichweite" — taint after the approval ends the reach).
 */
export async function vorlagenDesLaufsFreigeben(
  appId: number,
  ankerId: number,
  auth: Fragender,
  gesehen: Array<{ id: number; abdruck: string }>
): Promise<GemeinsamErgebnis[]> {
  const zeilen = (
    await pool.query(
      `SELECT ${SPALTEN} FROM app.aktion_vorlage WHERE app_id = $1 AND stand = 'wartet'
        ORDER BY id`,
      [appId]
    )
  ).rows.map((r) => zuVorlage(r as Record<string, unknown>));
  const anker = zeilen.find((v) => v.id === ankerId);
  // The same boundary as at the button (E11), up front — otherwise a blocked page would answer with 200.
  const darf = anker ? (await freigebbar(appId, auth)).has(anker.actionId) : false;
  if (!anker || !darf || anker.fuerPerson !== auth.username || !anker.coreLauf) {
    throw new AppError(404, 'NOT_FOUND', 'Draft not found.').withMessageKey(
      'serverErrors.vorlagen.draftNotFound'
    );
  }
  const abdruckJe = new Map(gesehen.map((g) => [g.id, g.abdruck]));
  const gruppe = zeilen
    .filter(
      (v) =>
        v.actionId === anker.actionId &&
        v.coreLauf === anker.coreLauf &&
        v.fuerPerson === auth.username
    )
    .slice(0, REICHWEITE_MAX);
  const ergebnis: GemeinsamErgebnis[] = [];
  for (const v of gruppe) {
    const abdruck = abdruckJe.get(v.id);
    if (!abdruck || !nichtMehrBefleckt(v, anker)) {
      ergebnis.push({ id: v.id, stand: 'uebersprungen' });
      continue;
    }
    try {
      const fertig = await vorlageEntscheiden(appId, v.id, auth, 'freigeben', null, abdruck);
      ergebnis.push({ id: v.id, stand: fertig.stand });
    } catch (err) {
      const e = err as { statusCode?: number; message?: string };
      ergebnis.push({
        id: v.id,
        stand: e.statusCode === 409 ? 'lage-geaendert' : 'uebersprungen',
        ...(e.message ? { fehler: e.message } : {}),
      });
    }
  }
  return ergebnis;
}

/**
 * A proposal of the personal assistant is approved by **the person** it works for (ADR 0562,
 * E21) — nobody else sees or decides it, not even whoever could trigger the action.
 */
function eigeneOderOffene(v: Vorlage, auth: Fragender): boolean {
  return v.fuerPerson === null || v.fuerPerson === auth.username;
}

/**
 * **Correct a waiting proposal** (ADR 0597): the person changes a
 * value before approving. Who may: whoever may decide it — the same boundary. Keys neither come
 * nor go (a correction changes values, it does not hand the action something new to do), and the
 * values pass the action's contract like a proposal. What the agent proposed stays in
 * `params_vorgelegt` (only the first time — a second correction does not overwrite the original).
 *
 * The proposal keeps waiting: the person sees the preview of the corrected values and approves
 * that (E22) — a correction is no approval.
 */
export async function vorlageKorrigieren(
  appId: number,
  id: number,
  auth: Fragender,
  eingabe: Record<string, unknown>
): Promise<Vorlage> {
  await verfallNachziehen(appId);
  const zeile = (
    await pool.query(`SELECT ${SPALTEN} FROM app.aktion_vorlage WHERE id = $1 AND app_id = $2`, [
      id,
      appId,
    ])
  ).rows[0] as Record<string, unknown> | undefined;
  const v = zeile ? zuVorlage(zeile) : null;
  const aktion = v ? (await freigebbar(appId, auth)).get(v.actionId) : undefined;
  if (!v || !aktion || !eigeneOderOffene(v, auth)) {
    throw new AppError(404, 'NOT_FOUND', 'Draft not found.').withMessageKey(
      'serverErrors.vorlagen.draftNotFound'
    );
  }
  if (v.stand !== 'wartet') {
    throw new AppError(
      409,
      'CONFLICT',
      'The draft is no longer waiting (decided or expired).'
    ).withMessageKey('serverErrors.vorlagen.notWaiting');
  }
  const vorher = Object.keys(v.params).sort();
  const nachher = Object.keys(eingabe).sort();
  if (JSON.stringify(vorher) !== JSON.stringify(nachher)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'A correction changes values — it neither adds nor removes parameters.'
    ).withMessageKey('serverErrors.vorlagen.korrekturSchluessel');
  }
  const { params, problems } = checkActionParams(aktion.params, eingabe);
  if (problems.length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', `Invalid parameters: ${problems.join('; ')}`, {
      problems,
    }).withMessageKey('serverErrors.vorlagen.korrekturUngueltig', {
      probleme: problems.join('; '),
    });
  }
  if (JSON.stringify(params) === JSON.stringify(v.params)) return v;
  const { rows } = await pool.query(
    `UPDATE app.aktion_vorlage
        SET params = $3::jsonb, params_vorgelegt = COALESCE(params_vorgelegt, params),
            korrigiert_von = $4, korrigiert_am = now()
      WHERE id = $1 AND app_id = $2 AND stand = 'wartet' AND laeuft_ab_am > now()
      RETURNING ${SPALTEN}`,
    [id, appId, JSON.stringify(params), auth.username]
  );
  if (rows.length === 0) {
    throw new AppError(
      409,
      'CONFLICT',
      'The draft is no longer waiting (decided or expired).'
    ).withMessageKey('serverErrors.vorlagen.notWaiting');
  }
  await logAudit(pool, {
    appId,
    username: auth.username,
    action: 'update',
    objectType: 'aktion_vorlage',
    objectId: id,
    before: { params: v.params },
    after: { params, korrigiert: true },
  });
  return zuVorlage(rows[0] as Record<string, unknown>);
}

/**
 * Decides a proposal. Approving executes the action **immediately** with the frozen parameters
 * (E12): as a run of the access (kind `mcp`), with the approver responsible — both appear in the
 * record (ADR 0420). The transition out of `wartet` is conditional: a double click does not execute twice.
 */
export async function vorlageEntscheiden(
  appId: number,
  id: number,
  auth: Fragender,
  entscheidung: 'freigeben' | 'ablehnen',
  kommentar: string | null,
  /** Fingerprint of the preview that the human has seen (E22) — without: no check. */
  vorschauAbdruckGesehen?: string
): Promise<Vorlage> {
  await verfallNachziehen(appId);
  const vorher = (
    await pool.query(`SELECT ${SPALTEN} FROM app.aktion_vorlage WHERE id = $1 AND app_id = $2`, [
      id,
      appId,
    ])
  ).rows[0] as Record<string, unknown> | undefined;
  if (!vorher) {
    throw new AppError(404, 'NOT_FOUND', 'Draft not found.').withMessageKey(
      'serverErrors.vorlagen.draftNotFound'
    );
  }
  const v = zuVorlage(vorher);
  // The same boundary as at the button (E11): whoever could not trigger the action does not see it and
  // does not decide it — answer as for a foreign identifier.
  const aktion = (await freigebbar(appId, auth)).get(v.actionId);
  if (!aktion || !eigeneOderOffene(v, auth)) {
    throw new AppError(404, 'NOT_FOUND', 'Draft not found.').withMessageKey(
      'serverErrors.vorlagen.draftNotFound'
    );
  }
  // E22: if the person has seen a preview, the approval applies only to the same situation. If it
  // deviates, the card asks again — with the fresh preview.
  if (entscheidung === 'freigeben' && vorschauAbdruckGesehen && v.stand === 'wartet') {
    const frisch = await vorschauRechnen(appId, v, aktion);
    if (frisch.abdruck !== vorschauAbdruckGesehen) {
      throw new AppError(
        409,
        'CONFLICT',
        'The situation has changed since the preview — please check the new preview.',
        { vorschau: frisch }
      ).withMessageKey('serverErrors.vorlagen.previewStale');
    }
  }

  const ziel = entscheidung === 'freigeben' ? 'in_ausfuehrung' : 'abgelehnt';
  const geholt = await pool.query(
    `UPDATE app.aktion_vorlage
        SET stand = $3, entschieden_von = $4, entschieden_am = now(), kommentar = $5
      WHERE id = $1 AND app_id = $2 AND stand = 'wartet' AND laeuft_ab_am > now()`,
    [id, appId, ziel, auth.username, kommentar]
  );
  if ((geholt.rowCount ?? 0) === 0) {
    throw new AppError(
      409,
      'CONFLICT',
      'The draft is no longer waiting (decided or expired).'
    ).withMessageKey('serverErrors.vorlagen.notWaiting');
  }
  await logAudit(pool, {
    appId,
    username: auth.username,
    action: entscheidung === 'freigeben' ? 'approve' : 'reject',
    objectType: 'aktion_vorlage',
    objectId: id,
    after: { aktion: v.aktion, vorgelegtVon: v.vorgelegtVon, ...(kommentar ? { kommentar } : {}) },
  });
  if (entscheidung === 'ablehnen') {
    return { ...v, stand: 'abgelehnt', entschiedenVon: auth.username, kommentar };
  }

  // Execute — the same path as `apps_run_action`: run of the access, data run, staged execution.
  // A proposal of the personal assistant runs as **the person** (ADR 0568, H11).
  const wer = ausfuehrenAls(v);
  const runId = await startAiRun({
    appId,
    username: wer,
    kind: 'mcp',
    prompt: '',
    budget: 1,
  });
  let stand: VorlageStand = 'gescheitert';
  let ergebnis: Record<string, unknown> = {};
  const started = Date.now();
  try {
    if (runId === null)
      throw new Error('Der Lauf ließ sich nicht anlegen; ohne ihn wäre nichts zurücknehmbar.');
    const kontext = buildSystemContextTree({ appId, username: wer });
    await applyAppVariables(kontext, appId);
    const text = await runWithCostBearer(
      // Executed by the access (for the assistant: as its person), with the approver responsible
      // (ADR 0420, E12; ADR 0568).
      { bearer: wer, verantwortlich: auth.username, ausfuehrend: 'mcp' },
      () =>
        runInAiRun(
          runId,
          () =>
            runInDatenLauf(runId, () =>
              fuehreAktionGestuftAus({
                appId,
                actionId: v.actionId,
                aktion,
                rohParams: v.params,
                ctx: {
                  username: wer,
                  runId,
                  humanMessage: undefined,
                  confirmations: [],
                },
                context: kontext,
                isAdmin: false,
                freigabe: { von: auth.username, vorlageId: id },
              })
            ),
          'mcp'
        )
    );
    ergebnis = JSON.parse(text) as Record<string, unknown>;
    delete ergebnis['vars'];
    delete ergebnis['steps'];
    stand = ergebnis['status'] === 'success' ? 'freigegeben' : 'gescheitert';
    const dataChanges = await laufAenderungen(runId, undefined, appId);
    if (dataChanges) ergebnis['dataChanges'] = dataChanges;
  } catch (err) {
    ergebnis = { error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (runId !== null) {
      await finishAiRun(runId, {
        iterations: 1,
        stopReason: stand === 'freigegeben' ? 'end_turn' : 'error',
        toolCalls: [
          {
            name: 'vorlage_freigegeben',
            input: { vorlage: id, action: v.aktion },
            ok: stand === 'freigegeben',
          },
        ],
        durationMs: Date.now() - started,
      });
    }
    // The result wins over an "uncertain" after timeout, not over a note of the
    // person (ADR 0564) — run and result are still there.
    await pool.query(
      `UPDATE app.aktion_vorlage
          SET stand = CASE WHEN stand IN ('in_ausfuehrung', 'ungewiss') THEN $2 ELSE stand END,
              lauf_id = $3, ergebnis = $4::jsonb
        WHERE id = $1`,
      [id, stand, runId, JSON.stringify(ergebnis)]
    );
  }
  return { ...v, stand, entschiedenVon: auth.username, kommentar, laufId: runId, ergebnis };
}

// ── Preview (ADR 0566; spike V8) ─────────────────────────────────────────────────────────────────

/** A field that changes on a record. */
export interface VorschauFeld {
  feld: string;
  vorher: unknown;
  nachher: unknown;
}

/** What would happen to a record. */
export interface VorschauDatensatz {
  collection: string;
  recordKey: string;
  art: LaufWirkung['art'];
  felder: VorschauFeld[];
}

/** What would go outward — in a dry run only described, never done. */
export interface VorschauNachAussen {
  art: 'mail' | 'meldung' | 'http' | 'dokument' | 'sonstiges';
  schritt: string;
  an?: string;
  betreff?: string;
  text?: string;
  ziel?: string;
}

export interface Vorschau {
  /** `ok`; `scheitert` (the real run failed too); `unvorhersehbar` (from a step that only describes). */
  stand: 'ok' | 'scheitert' | 'unvorhersehbar';
  fehler?: string;
  abSchritt?: string;
  datensaetze: VorschauDatensatz[];
  nachAussen: VorschauNachAussen[];
  /** Fingerprint of the situation against which the approval checks (E22). */
  abdruck: string;
  ms: number;
}

/** Fields that every change carries anyway — they tell the human nothing. */
const TECHNISCHE_FELDER = new Set([
  'record_key',
  'created_at',
  'updated_at',
  'erstellt_am',
  'geaendert_am',
  'id',
]);

/** Pure: the changed fields of an effect — for "new" all those set, for "deleted" the old ones. */
export function vorschauFelder(w: LaufWirkung): VorschauFeld[] {
  const vorher = w.vorher ?? {};
  const nachher = w.nachher ?? {};
  const namen = new Set([...Object.keys(vorher), ...Object.keys(nachher)]);
  const felder: VorschauFeld[] = [];
  for (const feld of namen) {
    if (TECHNISCHE_FELDER.has(feld)) continue;
    const a = vorher[feld] ?? null;
    const b = nachher[feld] ?? null;
    if (w.art === 'neu' && b === null) continue;
    if (w.art !== 'neu' && JSON.stringify(a) === JSON.stringify(b)) continue;
    felder.push({
      feld,
      vorher: w.art === 'neu' ? null : a,
      nachher: w.art === 'geloescht' ? null : b,
    });
  }
  return felder;
}

/** Pure: what a step describes outward in a dry run. */
/**
 * Steps that produce a document (H13): they count in the preview, even if they really run in the dry
 * run (`render_report` renders) and deliver no `{ would }`.
 */
const DOKUMENT_SCHRITTE = new Set([
  'render_report',
  'pdf_export',
  'excel_export',
  'e_invoice',
  'save_resource',
]);

/** Did the step only describe in the dry run (`{ would }`) instead of acting? (P7) */
function beschreibt(output: unknown): boolean {
  return !!output && typeof output === 'object' && 'would' in output;
}

export function nachAussenAus(
  steps: Array<{ stepType: string; output: unknown; status?: string }>
): VorschauNachAussen[] {
  const aus: VorschauNachAussen[] = [];
  for (const s of steps) {
    const o = (s.output ?? {}) as Record<string, unknown>;
    if (DOKUMENT_SCHRITTE.has(s.stepType)) {
      if (s.status === undefined || s.status === 'success') {
        aus.push({ art: 'dokument', schritt: s.stepType });
      }
      continue;
    }
    if (!beschreibt(s.output)) continue;
    const t = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
    // Empty details are dropped (`exactOptionalPropertyTypes`).
    const mit = (x: Record<string, string | undefined> & Pick<VorschauNachAussen, 'art'>) =>
      aus.push(
        Object.fromEntries(
          Object.entries(x).filter(([, v]) => v !== undefined)
        ) as unknown as VorschauNachAussen
      );
    if (s.stepType === 'send_email') {
      const an = Array.isArray(o['to']) ? (o['to'] as unknown[]).join(', ') : t('to');
      mit({ art: 'mail', schritt: s.stepType, an, betreff: t('subject'), text: t('body') });
    } else if (s.stepType === 'notify') {
      mit({
        art: 'meldung',
        schritt: s.stepType,
        an: t('recipient'),
        betreff: t('title'),
        text: t('body'),
      });
    } else if (s.stepType === 'http_request') {
      mit({
        art: 'http',
        schritt: s.stepType,
        ziel: [t('method'), t('url')].filter(Boolean).join(' '),
      });
    } else if (/report|pdf|export|e_invoice|save_resource/.test(s.stepType)) {
      mit({ art: 'dokument', schritt: s.stepType });
    } else {
      mit({ art: 'sonstiges', schritt: s.stepType });
    }
  }
  return aus;
}

/**
 * Pure: the fingerprint of the situation (E22). It records what the approval presupposes: which existing
 * records are changed how (including their previous state), how many are newly created and what would go
 * outward. New keys and timestamps stay out — they are different on every run.
 */
export function vorschauAbdruck(v: Pick<Vorschau, 'stand' | 'datensaetze' | 'nachAussen'>): string {
  const bestehend = v.datensaetze
    .filter((d) => d.art !== 'neu')
    .map((d) => [d.collection, d.recordKey, d.art, d.felder.map((f) => [f.feld, f.vorher])])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const neu = v.datensaetze
    .filter((d) => d.art === 'neu')
    .map((d) => d.collection)
    .sort();
  const aussen = v.nachAussen.map((n) => [n.art, n.an ?? '', n.betreff ?? '']);
  return createHash('sha256')
    .update(JSON.stringify({ stand: v.stand, bestehend, neu, aussen }))
    .digest('hex')
    .slice(0, 32);
}

/**
 * The preview of a waiting proposal (E22: fresh when the card is opened). Runs the action as a
 * dry run with effect — the same context as on approving, rolled back — and says what would happen.
 * Whoever sees the proposal may see it.
 */
export async function vorlageVorschau(
  appId: number,
  id: number,
  auth: Fragender
): Promise<Vorschau> {
  const zeile = (
    await pool.query(`SELECT ${SPALTEN} FROM app.aktion_vorlage WHERE id = $1 AND app_id = $2`, [
      id,
      appId,
    ])
  ).rows[0] as Record<string, unknown> | undefined;
  if (!zeile) {
    throw new AppError(404, 'NOT_FOUND', 'Draft not found.').withMessageKey(
      'serverErrors.vorlagen.draftNotFound'
    );
  }
  const v = zuVorlage(zeile);
  const aktion = (await freigebbar(appId, auth)).get(v.actionId);
  if (!aktion || !eigeneOderOffene(v, auth) || v.stand !== 'wartet') {
    throw new AppError(404, 'NOT_FOUND', 'Draft not found.').withMessageKey(
      'serverErrors.vorlagen.draftNotFound'
    );
  }
  return vorschauRechnen(appId, v, aktion);
}

async function vorschauRechnen(
  appId: number,
  v: Vorlage,
  aktion: GestufteAktion
): Promise<Vorschau> {
  const { params } = checkActionParams(aktion.params, v.params);
  const context = buildSystemContextTree({ appId, username: ausfuehrenAls(v) });
  await applyAppVariables(context, appId);
  Object.assign(context.params, params);
  const started = Date.now();
  const r = await runAction(appId, v.actionId, {
    context,
    isAdmin: false,
    username: ausfuehrenAls(v),
    input: { params, quiet: true },
    dryRun: true,
    vorschau: true,
  });
  const ms = Date.now() - started;
  const detail = await getRunDetail('action', r.runId, { isAdmin: true });
  const steps = (detail?.steps ?? []).map((s) => ({
    stepType: s.stepType,
    output: s.output,
    status: s.status,
  }));
  const datensaetze = (r.wirkung ?? []).map((w) => ({
    collection: w.collection,
    recordKey: w.recordKey,
    art: w.art,
    felder: vorschauFelder(w),
  }));
  const nachAussen = nachAussenAus(steps);
  let stand: Vorschau['stand'] = 'ok';
  let abSchritt: string | undefined;
  if (r.status !== 'success') {
    // P7: if a step fails after one has only described, the dry run says nothing about
    // the real run — the describing step delivered placeholders instead of a result.
    const beschreibend = steps.find((s) => s.status === 'success' && beschreibt(s.output));
    stand = beschreibend ? 'unvorhersehbar' : 'scheitert';
    abSchritt = beschreibend?.stepType;
  }
  const basis = { stand, datensaetze, nachAussen };
  return {
    ...basis,
    ...(r.status !== 'success' ? { fehler: r.error ?? 'Die Aktion scheiterte.' } : {}),
    ...(abSchritt ? { abSchritt } : {}),
    abdruck: vorschauAbdruck(basis),
    ms,
  };
}

/**
 * Under whom an approved proposal runs (ADR 0568, finding H11): the access of a foreign agent
 * executes by itself (ADR 0420) — the personal assistant, however, acts for **its person**. Its
 * access name (`assistent:<person>`) is not an account: a notification "to the trigger", a filter on
 * `${user.USERNAME}` would otherwise lead nowhere. The person approves themselves anyway (E21) and may only do
 * what they could trigger themselves (`freigebbar`).
 */
export function ausfuehrenAls(v: Pick<Vorlage, 'fuerPerson' | 'vorgelegtVon'>): string {
  return v.fuerPerson ?? v.vorgelegtVon;
}
