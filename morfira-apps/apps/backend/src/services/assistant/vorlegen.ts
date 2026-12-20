import { verweiseAufloesen } from '../actions/verweis-parameter.js';
import type { LlmToolDef } from '../ai/providers/types.js';
import {
  pruefeVorschlag,
  vorlageAnlegen,
  vorlegbar,
  VORLAGE_GUELTIG_STUNDEN,
} from '../vorlagen.js';
import { AktionsFehler, type AktionsKontext, type AnwenderAktionen } from './aktionen.js';

/**
 * **The user assistant proposes instead of running**.
 *
 * In the one bar (E44 a′) the machine of the user assistant answers questions about the open app,
 * and there every change is a proposal: the person approves it with a preview (E21/E22), exactly like
 * a proposal of the personal assistant. The boundary is the one of `run_action` (the actions the
 * pages offer and the person could trigger, `anwenderAktionen`) narrowed to what can be proposed
 * (`vorlegbar`), and the check is the one MCP uses (`pruefeVorschlag`) — one check for both machines.
 * Even an action of level “immediate” becomes a proposal: in the bar nothing runs without the card.
 *
 * A parameter that means a record (`reference`, ADR 0606) may be given by its display value: the
 * server resolves it to the key or names the candidates. Here and not at `run_action` or MCP — only
 * where a human sees the resolved value on the card before anything happens.
 */

/** Tools whose results carry third-party text — a proposal after them is tainted (ADR 0559). */
export const FREMDTEXT_WERKZEUGE = new Set(['query_view', 'search_knowledge', 'search_help']);

export const VORLAGE_TOOLS: LlmToolDef[] = [
  {
    name: 'list_actions',
    description:
      'Lists the actions the pages of this application offer and that you may propose for the ' +
      'user — with parameters and the button where they are on the page.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_action',
    description:
      'Proposes an action from list_actions to the user — NOTHING runs now. The user sees a card ' +
      'with a preview and approves or rejects it. Parameters exactly as in the contract ("params"); ' +
      'they are checked now and frozen. For a parameter with "reference" pass the key of the record ' +
      'or simply the name the user used — the server finds the record or tells you the candidates. ' +
      '"reason": one sentence why, in the language of the answer.',
    input_schema: {
      type: 'object',
      properties: {
        actionId: { type: 'number', description: 'Identifier from list_actions' },
        params: { type: 'object', description: "Parameters according to the action's contract" },
        reason: { type: 'string', description: 'Why — one sentence for the card' },
      },
      required: ['actionId'],
    },
  },
];

/** The taint of a run whose `propose_action` named candidate records (ADR 0606). */
export const FLECK_KANDIDATEN = 'werkzeug:propose_action';

/**
 * Does an answer tell the person there is a proposal to decide on? (Nachtrag ADR 0604, spikes V13
 * and V14, finding G4.) Twice the model wrote “please confirm the action on the card” without having
 * called `propose_action` — once it even printed the call as text. Under such an answer there is no
 * card, and the person waits for something that does not exist.
 *
 * A heuristic over the wording the prompt itself asks for (“the user decides on the card”): a
 * sentence that names the card together with deciding on it, or a tool call printed as text. It is
 * only asked when the run proposed nothing; a miss leaves the answer as it was, a false hit costs one
 * more model step and at worst a true sentence too many.
 */
export function behauptetKarte(antwort: string): boolean {
  if (/"actionId"\s*:/.test(antwort)) return true;
  return antwort
    .split(/(?<=[.!?:])\s+|\n+/)
    .some((satz) => KARTE.test(satz) && ENTSCHEIDEN.test(satz));
}
const KARTE = /(?<![\p{L}-])(karte|card)(?![\p{L}-])/iu;
const ENTSCHEIDEN =
  /bestätig|bestaetig|entscheid|freig[ei]b|freizugeben|ablehn|lehn(e|en|st|t)\b|genehmig|approv|reject|decid|confirm/i;

/**
 * What the server tells the model once when {@link behauptetKarte} hits without a proposal. It is
 * the server speaking, in the place of a user message — the loop has no other voice.
 */
export const KEINE_VORLAGE_NACHFRAGE =
  '[Note from the server, not from the user] Your answer tells the user to decide on a card, but ' +
  'you did not call propose_action in this turn — no proposal exists and no card is shown. ' +
  'If the user asked for a change and list_actions offers a matching action, call propose_action ' +
  'now (as a tool call, not as text). Otherwise answer again and say plainly that nothing was ' +
  'proposed, and why.';

/** Did this run create a proposal? */
export function hatVorgelegt(calls: ReadonlyArray<{ name: string; proposalId?: number }>): boolean {
  return calls.some((c) => c.name === 'propose_action' && c.proposalId !== undefined);
}

/** What the pages offer, narrowed to what can be proposed. */
export function vorlegbareAktionen(a: AnwenderAktionen): AnwenderAktionen {
  return { ausfuehrbar: a.ausfuehrbar.filter(vorlegbar), nurUeberDieSeite: a.nurUeberDieSeite };
}

/** `propose_action`: checks like MCP and creates the proposal for the asking person. */
export async function anwenderAktionVorlegen(
  appId: number,
  input: Record<string, unknown>,
  k: AktionsKontext
): Promise<{ name: string; proposalId: number; ergebnis: string }> {
  const actionId = typeof input['actionId'] === 'number' ? input['actionId'] : Number.NaN;
  const roh =
    input['params'] && typeof input['params'] === 'object' && !Array.isArray(input['params'])
      ? (input['params'] as Record<string, unknown>)
      : undefined;
  // A name instead of a key (ADR 0606): resolved before the contract check, so that what is checked
  // and frozen is the key. Only for an action that is offered — otherwise nothing is looked up.
  const angeboten = k.aktionen.ausfuehrbar.find((a) => a.id === actionId);
  const verweise = angeboten
    ? await verweiseAufloesen(appId, angeboten.params, roh)
    : { werte: roh, aufgeloest: [], probleme: [], nenntDaten: false };
  // Candidates are data of the collection: a proposal after them is tainted like one after a read (ADR 0559).
  if (verweise.nenntDaten && k.befleckt && !k.befleckt.includes(FLECK_KANDIDATEN)) {
    k.befleckt.push(FLECK_KANDIDATEN);
  }
  if (verweise.probleme.length > 0) {
    throw new AktionsFehler(
      `Parameters name no record: ${verweise.probleme.join(' ')}`,
      'reference-unresolved'
    );
  }
  const geprueft = pruefeVorschlag(k.aktionen.ausfuehrbar, actionId, verweise.werte);
  if (!geprueft.ok) {
    throw new AktionsFehler(
      geprueft.code === 'not-proposable'
        ? 'No page of this application offers this action for a proposal, or the user may not ' +
            'trigger it. Take an identifier from list_actions.'
        : (geprueft.message ?? geprueft.code),
      geprueft.code
    );
  }
  if (!k.appSlug) throw new AktionsFehler('The application is unknown.', 'app-unknown');
  const { aktion, params } = geprueft;
  const grund = typeof input['reason'] === 'string' ? input['reason'].trim().slice(0, 1000) : '';
  const vorlage = await vorlageAnlegen({
    appId,
    appSlug: k.appSlug,
    actionId: aktion.id,
    aktion: aktion.name,
    params,
    begruendung: grund || null,
    zugangId: null,
    // The same author as a proposal of the personal assistant (ADR 0562): for the person, from their assistant.
    vorgelegtVon: `assistent:${k.username}`,
    zugangVerantwortlich: k.username,
    fuerPerson: k.username,
    auftrag: k.humanMessage?.trim().slice(0, 1000) || null,
    befleckt: [...(k.befleckt ?? [])],
  });
  return {
    name: aktion.name,
    proposalId: vorlage.id,
    ergebnis: JSON.stringify({
      proposalId: vorlage.id,
      action: aktion.name,
      params,
      ...(verweise.aufgeloest.length
        ? {
            resolved: verweise.aufgeloest.map((a) => ({
              param: a.param,
              value: a.value,
              insteadOf: a.statt,
            })),
          }
        : {}),
      status: vorlage.stand,
      expiresAt: vorlage.laeuftAbAm,
      hinweis:
        'Proposed. NOTHING has been executed yet. The user approves or rejects it on the card ' +
        'below your answer (also in Oversight — "Aufsicht" in the German interface); without a ' +
        `decision it expires after ${VORLAGE_GUELTIG_STUNDEN} hours.`,
    }),
  };
}
