import type { ContextTree } from '@morfira/types';
import { appRoleSchema, pageStateUsedBy, type AppRole } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { roleAllows } from '../../middleware/rbac.js';
import { seitenAktionen, type Verwendung } from '../actions/seiten-aktionen.js';
import { sichtbareSeiten, type Seitensicht } from '../seitenrecht/sichtbar.js';
import { ansichtFuer, type Ansicht } from '../seitenrecht/ansicht.js';
import {
  aktionsUebersicht,
  fuehreAktionGestuftAus,
  grundText,
  type GestufteAktion,
} from '../ai/tools-daten.js';
import type { Bestaetigungsanfrage } from '../ai/bestaetigung.js';
import type { LlmToolDef } from '../ai/providers/types.js';

/**
 * **The user assistant runs the actions of its pages** (ADR 0253 — revises
 * “no write capability”).
 *
 * Not a new write path, but the same one the user already has by click:
 *
 *  - **Which actions:** only those that an element of a page of this app offers that the
 *    asking person may see (`seitenAktionen`, page permission ADR 0331) — and only those the asking person could also trigger there
 *    (`editor` and the action's `minRole`, `roleAllows`). A viewer does not get the tools at all.
 *  - **Which not:** actions that read values **from the page** (`${page.elements.*}`,
 *    `${flow.*}`) — only the element brings those along; without them the action would write empty values.
 *    They stay reserved for the button, and the assistant says where it is.
 *  - **How:** with the context of the asking person, tiered as with the build assistant (ADR 0252): pure
 *    data actions immediately and undoable, everything else only with the human's code.
 *
 * The boundary also applies to global admins: the user assistant offers the actions of the pages,
 * no matter who asks. For everything else there is the build assistant.
 */

/** An action as the user assistant knows it. */
export interface AnwenderAktion extends GestufteAktion {
  id: number;
  description: string | null;
  verwendungen: Verwendung[];
}

/** An offered but button-reserved action — the assistant then names the page. */
export interface NurUeberDieSeite {
  name: string;
  liest: string[];
  verwendungen: Verwendung[];
}

export interface AnwenderAktionen {
  ausfuehrbar: AnwenderAktion[];
  nurUeberDieSeite: NurUeberDieSeite[];
}

const KEINE: AnwenderAktionen = { ausfuehrbar: [], nurUeberDieSeite: [] };

/** Role of the asking person in the app — the same value `requireRole` decides with. */
async function rolleInApp(appId: number, username: string): Promise<AppRole | null> {
  const res = await pool.query<{ role: string | null }>(
    'SELECT role FROM app.application_user_role WHERE app_id = $1 AND username = $2',
    [appId, username]
  );
  const parsed = appRoleSchema.safeParse(res.rows[0]?.role);
  return parsed.success ? parsed.data : null;
}

/**
 * The actions the assistant may run for this user. Without write permission in the app
 * (viewer) the list is empty — then the tools do not exist.
 */
export async function anwenderAktionen(
  appId: number,
  auth: { isAdmin: boolean; username: string; ansicht?: Ansicht | undefined }
): Promise<AnwenderAktionen> {
  // In the preview (ADR 0334) the level of the role being viewed.
  const ansicht = ansichtFuer(auth, appId);
  const userRole = auth.isAdmin
    ? null
    : ansicht
      ? ansicht.stufe
      : await rolleInApp(appId, auth.username);
  const darf = (minRole: AppRole) => roleAllows({ isGlobalAdmin: auth.isAdmin, userRole, minRole });
  if (!darf('editor')) return KEINE;
  return angeboteneAktionen(appId, darf, await sichtbareSeiten(appId, auth));
}

/**
 * What the pages of an app offer that `sicht` allows and `darf` (the trigger's role against
 * `minRole`) permits — shared by the user assistant (ADR 0253) and MCP (ADR 0254), so that both
 * draw the same boundary.
 */
export async function angeboteneAktionen(
  appId: number,
  darf: (minRole: AppRole) => boolean,
  sicht: Seitensicht
): Promise<AnwenderAktionen> {
  const angeboten = await seitenAktionen(appId, sicht);
  if (angeboten.size === 0) return KEINE;
  const uebersicht = await aktionsUebersicht(appId);

  const out: AnwenderAktionen = { ausfuehrbar: [], nurUeberDieSeite: [] };
  for (const [id, verwendungen] of angeboten) {
    const a = uebersicht.get(id);
    if (!a || !a.active || !a.config) continue;
    const minRole = appRoleSchema.safeParse(a.config.minRole);
    if (minRole.success && !darf(minRole.data)) continue;
    const liest = pageStateUsedBy(a.config);
    if (liest.length > 0) {
      out.nurUeberDieSeite.push({ name: a.name, liest, verwendungen });
      continue;
    }
    out.ausfuehrbar.push({
      id,
      name: a.name,
      description: a.description,
      risk: a.risk,
      params: a.params,
      paramsUsed: a.paramsUsed,
      verwendungen,
    });
  }
  out.ausfuehrbar.sort((x, y) => x.name.localeCompare(y.name));
  out.nurUeberDieSeite.sort((x, y) => x.name.localeCompare(y.name));
  return out;
}

export const AKTIONS_TOOLS: LlmToolDef[] = [
  {
    name: 'list_actions',
    description:
      'Lists the actions the pages of this application offer and that you may run for the user ' +
      '— with parameters, level ("stufe": immediate or after consent) and the button where they ' +
      'are on the page.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'run_action',
    description:
      'Runs an action from list_actions for the user — as if they had clicked the button. ' +
      'Parameters exactly as in the contract ("params"). Actions of level "immediate" run at once and ' +
      'can be undone. Actions of level "after consent" do NOT run on the first call: the server ' +
      "appends a request with a code to your answer; only when the user's NEXT message quotes the " +
      'code does a repeated call with the SAME parameters run it.',
    input_schema: {
      type: 'object',
      properties: {
        actionId: { type: 'number', description: 'Identifier from list_actions' },
        params: { type: 'object', description: "Parameters according to the action's contract" },
      },
      required: ['actionId'],
    },
  },
];

/**
 * What the list says about itself (Nachtrag ADR 0604, spike V14, finding G6): a person asked for an
 * action their pages do not offer, and the model searched the help four times until the step limit
 * instead of saying so. The prompt already asked for that answer — a request in the prompt is a wish,
 * the last text before the next move is what counts (ADR 0122).
 */
export const LISTE_IST_VOLLSTAENDIG =
  'This list is complete: these are ALL actions this user can use here. If the user asks for a ' +
  'change that none of them makes, do NOT search for it with other tools — answer now that their ' +
  'pages offer no such action, and name what is offered.';

/**
 * What the list says at a reference parameter when proposing (Nachtrag ADR 0606, spikes V13/V14,
 * finding G5): in about a quarter of the runs the model still searched views for the key first — it
 * cost steps and tainted the proposal. Only when proposing: only there the server resolves the name.
 */
export const VERWEIS_OHNE_SUCHE =
  'Pass the key, or simply the name the user used — the server finds the record or tells you the ' +
  'candidates. Do NOT look the key up first.';

/**
 * The answer of `list_actions` — so terse that it fits into every turn. When proposing, the level
 * is left out: every action becomes a proposal, "immediate" would only mislead.
 */
export function aktionsListe(a: AnwenderAktionen, opts: { vorlegen?: boolean } = {}): unknown {
  const ort = (v: Verwendung) =>
    `page "${v.pageTitle}"${v.label ? `, button "${v.label}"` : ''}` +
    (v.vorgaben
      ? ` (sets ${Object.entries(v.vorgaben)
          .map(([k, w]) => `${k}=${w}`)
          .join(', ')})`
      : '');
  return {
    actions: a.ausfuehrbar.map((x) => ({
      actionId: x.id,
      name: x.name,
      ...(x.description ? { description: x.description } : {}),
      ...(x.params?.length
        ? {
            params: x.params.map((p) => ({
              key: p.key,
              type: p.type,
              ...(p.required ? { required: true } : {}),
              ...(p.label ? { label: p.label } : {}),
              ...(p.description ? { description: p.description } : {}),
              // ADR 0606: the value is the key of a record of this collection.
              ...(p.reference
                ? {
                    reference: {
                      collection: p.reference.collection,
                      ...(p.reference.display ? { knownBy: p.reference.display } : {}),
                      ...(opts.vorlegen ? { pass: VERWEIS_OHNE_SUCHE } : {}),
                    },
                  }
                : {}),
            })),
          }
        : { paramsUsed: x.paramsUsed }),
      ...(opts.vorlegen
        ? {}
        : {
            stufe: x.risk.level === 'autonomous' ? 'immediate' : 'after consent',
            ...(x.risk.level === 'confirm' ? { warum: x.risk.reasons.map(grundText) } : {}),
          }),
      angeboten: [...new Set(x.verwendungen.map(ort))].slice(0, 5),
    })),
    ...(a.nurUeberDieSeite.length
      ? {
          onlyOnPage: a.nurUeberDieSeite.map((x) => ({
            name: x.name,
            grund: 'reads values of the page — only usable through the button',
            angeboten: [...new Set(x.verwendungen.map(ort))].slice(0, 5),
          })),
        }
      : {}),
    note: LISTE_IST_VOLLSTAENDIG,
  };
}

/** What the loop needs for `run_action` — assembled by the route. */
export interface AktionsKontext {
  aktionen: AnwenderAktionen;
  username: string;
  isAdmin: boolean;
  /** The AI run of this question — without it nothing writes (ADR 0252). */
  runId: number | null;
  /** The human's last message, raw — a consent hangs only on it (ADR 0169). */
  humanMessage?: string | undefined;
  /** Open requests for consent; the loop attaches them to the answer. */
  confirmations: Bestaetigungsanfrage[];
  /** A fresh context of the asking person per run — without the params of the page they are on. */
  kontext: () => Promise<ContextTree>;
  /**
   * Run or propose. `vorlegen`: the model gets
   * `propose_action` instead of `run_action`, and even an "immediate" action becomes a proposal.
   * Without a value: `ausfuehren`, the user assistant's own panel as before.
   */
  handeln?: 'ausfuehren' | 'vorlegen';
  /** The app's slug — a proposal names it. */
  appSlug?: string;
  /** Why a proposal of this run is tainted (ADR 0559); filled by the loop. */
  befleckt?: string[];
}

/** Error the model is meant to read (like `QueryViewError`). */
export class AktionsFehler extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message);
  }
}

/** `run_action` of the user assistant — the core is that of the build assistant. */
export async function anwenderAktionAusfuehren(
  appId: number,
  input: Record<string, unknown>,
  k: AktionsKontext
): Promise<{ name: string; ergebnis: string }> {
  const actionId = typeof input['actionId'] === 'number' ? input['actionId'] : Number.NaN;
  const aktion = k.aktionen.ausfuehrbar.find((a) => a.id === actionId);
  if (!aktion) {
    throw new AktionsFehler(
      'No page of this application offers this action, or the user may not run it. ' +
        'Take an identifier from list_actions.',
      'action-not-offered'
    );
  }
  const ergebnis = await fuehreAktionGestuftAus({
    appId,
    actionId,
    aktion,
    rohParams: input['params'],
    ctx: {
      username: k.username,
      runId: k.runId,
      humanMessage: k.humanMessage,
      confirmations: k.confirmations,
    },
    context: await k.kontext(),
    isAdmin: k.isAdmin,
  });
  return { name: aktion.name, ergebnis };
}
