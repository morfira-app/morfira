import { detectPii, type PiiAction, type PiiType } from '@morfira/builder-shared';
import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';
import { currentCostBearer, type CostBearer } from './cost-bearer.js';
import { PII_MESS_GRENZE, zaehlePiiFehlschlag, type PiiMessung } from './pii-messung.js';
import type {
  LlmAgentParams,
  LlmAgentTurn,
  LlmChatDelta,
  LlmChatParams,
  LlmContentBlock,
} from './providers/types.js';

/**
 * The **PII protection** at the choke point `llm-client.ts` (ADR 0255). What goes to an
 * **external** connection is searched for personal-data patterns before sending (same detection as
 * Core, shared test cases in `shared/pii/`) and handled according to the connection's action:
 *
 * - `pseudonymize` — every value is replaced by a stable placeholder (`⟦EMAIL_1⟧`); the response, its
 *   stream and the model's **tool arguments** are translated back before being returned. The provider
 *   never sees the values, extraction, wording and tools keep working (spike V1: 0 invented, 0
 *   altered placeholders in 60 calls).
 * - `redact` — blacked out as in Core (`[REDACTED:email]`), without translating back.
 * - `block` — a call containing a detected value does not go out (`422 AI_PII_BLOCKED`).
 * - `measure` — count only (phase 1, ADR 0186): the content goes out unchanged.
 *
 * **The mapping lives per AI run, in memory only** (spike V2): an agent sends its history again with
 * every step, and in step 3 the model refers to the placeholder from step 1. The mapping therefore
 * hangs on the context of the cost bearer (`runInAiRun` creates a new one per run, a route one per
 * request) — as a `WeakMap`: when the run ends, it is gone. A value is never stored, logged or
 * reported, only the count per type.
 *
 * **What the model wrote itself is not hidden from it** (ADR 0409, Physio demo PH1/PH3): a build
 * assistant invents sample data with phone numbers and addresses. When these became placeholders in
 * the next step, the model saw its own values as `⟦…⟧`, imitated the form and wrote a placeholder that
 * does not exist — the whole turn was lost — or took them for "placeholder text" in the data and
 * rewrote them. A value the model emitted in plain text is known to the provider anyway; hiding it
 * protects nobody. The list lives with the mapping, so per run.
 *
 * **Failure is loud**: a placeholder in the response that maps to no value makes the
 * response unusable (`502 AI_PII_UNRESOLVED`) — a tool call containing it is not executed, no
 * placeholder ends up in a record. If detection itself fails or the content is too large, a
 * protecting call does **not** go out; only measure mode lets it pass and reports the measurement as
 * incomplete.
 *
 * **What goes out and is protected:** system instruction, every message (text blocks), the tool
 * results and the provider's own reply turns (`raw`) of the history. **Not:** the tool definitions
 * (platform code) and **signed thinking blocks** in `raw` (Anthropic `thinking` with `signature`,
 * encrypted reasoning): a changed text would break the signature, the provider would reject the next
 * step. They come from the model, which saw only placeholders, and are only counted. Image and PDF
 * blocks cannot be read by a text filter — they count as a file (phase 3 blocks them, E3).
 */

export type PiiSchutzAktion = Exclude<PiiAction, 'off'>;

/** The evidence of a call for `ai_usage`: the count and the action applied. */
export interface PiiNachweis extends PiiMessung {
  mode: PiiSchutzAktion;
}

/** Depth up to which nested values are followed — against stack overflow. */
const MAX_TIEFE = 64;

/** Longest placeholder the stream holds back (`⟦CREDIT_CARD_999⟧` has 17 characters). */
const MAX_PLATZHALTER = 32;

/** Everything inside the brackets that carry placeholders — own and foreign (see `PiiZuordnung.fremd`). */
const KLAMMER = /⟦[^⟦⟧\n]{1,40}⟧/g;

const PLATZHALTER_HINWEIS =
  '\n\nPrivacy: expressions of the form ⟦TYPE_n⟧ (such as ⟦EMAIL_1⟧ or ⟦IBAN_2⟧) stand for real ' +
  'personal values that are hidden from you. Use them exactly like the value itself — in answers, ' +
  'JSON and tool arguments. Do not change, shorten or invent any; after the answer they are ' +
  'replaced by the real values. Tasks that must check or transform the value itself are beyond ' +
  'you — say so.';

/** The mapping placeholder ⇄ value of a run. Never stored, never logged. */
export class PiiZuordnung {
  private readonly zuPlatzhalter = new Map<string, string>();
  private readonly zuWert = new Map<string, string>();
  private readonly naechste = new Map<PiiType, number>();
  /** Values the model itself wrote in plain text in this run (ADR 0409). */
  private readonly eigene = new Set<string>();

  /** Has this run already hidden a value? Then the model needs the note. */
  get leer(): boolean {
    return this.zuPlatzhalter.size === 0;
  }

  /** The same value gets the same placeholder throughout the run. */
  platzhalter(typ: PiiType, wert: string): string {
    const schluessel = `${typ}\u0000${wert}`;
    const bekannt = this.zuPlatzhalter.get(schluessel);
    if (bekannt) return bekannt;
    // A number that is already present in the content as a foreign expression is not assigned again.
    let n = this.naechste.get(typ) ?? 0;
    let p: string;
    do {
      n += 1;
      p = `⟦${typ.toUpperCase()}_${n}⟧`;
    } while (this.zuWert.has(p));
    this.naechste.set(typ, n);
    this.zuPlatzhalter.set(schluessel, p);
    this.zuWert.set(p, wert);
    return p;
  }

  /**
   * A bracket expression that was already in the content (not an own placeholder): it stands for
   * itself. Without this, back-translation would take it for invented as soon as the model quotes it.
   */
  fremd(ausdruck: string): void {
    if (!this.zuWert.has(ausdruck)) this.zuWert.set(ausdruck, ausdruck);
  }

  wert(platzhalter: string): string | undefined {
    return this.zuWert.get(platzhalter);
  }

  /** The model wrote this value itself — it stays in plain text toward it (ADR 0409). */
  eigenMerken(typ: PiiType, wert: string): void {
    this.eigene.add(`${typ}\u0000${wert}`);
  }

  istEigen(typ: PiiType, wert: string): boolean {
    return this.eigene.has(`${typ}\u0000${wert}`);
  }
}

const jeLauf = new WeakMap<CostBearer, PiiZuordnung>();

/** The mapping of the running AI run (or request); without a context, one of its own per call. */
export function zuordnungDesLaufs(): PiiZuordnung {
  const traeger = currentCostBearer();
  if (!traeger) return new PiiZuordnung();
  let z = jeLauf.get(traeger);
  if (!z) {
    z = new PiiZuordnung();
    jeLauf.set(traeger, z);
  }
  return z;
}

const SIGNIERTE_TYPEN = new Set(['thinking', 'redacted_thinking', 'reasoning']);
const SIGNIERTE_SCHLUESSEL = new Set([
  'thinking',
  'signature',
  'reasoning',
  'reasoning_content',
  'reasoning_details',
  'encrypted_content',
]);

function istSigniert(v: Record<string, unknown>): boolean {
  return typeof v['type'] === 'string' && SIGNIERTE_TYPEN.has(v['type']);
}

/** Searches and handles the outgoing content of a call. */
class Schuetzer {
  readonly counts: Partial<Record<PiiType, number>> = {};
  files = 0;
  unvollstaendig = false;
  /** How many values were replaced by placeholders — for the note on the tool result. */
  ersetzt = 0;
  private rest = PII_MESS_GRENZE;

  constructor(
    readonly aktion: PiiSchutzAktion,
    private readonly z: PiiZuordnung
  ) {}

  private get schuetzt(): boolean {
    return this.aktion !== 'measure';
  }

  /** A text — counted and, depending on the action, replaced. `nurZaehlen`: signed content. */
  text(value: string, nurZaehlen = false): string {
    if (value.length === 0) return value;
    let suchbar = value;
    if (value.length > this.rest) {
      // A protecting call does not go out half protected ("Failure is loud").
      if (this.schuetzt) {
        throw new AppError(
          413,
          'AI_PII_FAILED',
          'The content is too large for the privacy filter; the call is not sent out unchecked.'
        ).withMessageKey('serverErrors.piiSchutz.tooLarge');
      }
      suchbar = value.slice(0, Math.max(this.rest, 0));
      this.unvollstaendig = true;
    }
    this.rest -= suchbar.length;
    // In embedded JSON a number is often preceded by a `\n` — a word character for the detection.
    // Replaced with the same length (two spaces) so that the locations in the original stay correct.
    const sicht = suchbar.replace(/\\[nrt]/g, '  ');
    const treffer = detectPii(sicht);
    for (const t of treffer) this.counts[t.type] = (this.counts[t.type] ?? 0) + 1;
    if (nurZaehlen || this.aktion === 'measure' || this.aktion === 'block') return value;
    if (this.aktion === 'pseudonymize') {
      for (const k of value.matchAll(KLAMMER)) this.z.fremd(k[0]);
    }
    if (treffer.length === 0) return value;
    let aus = '';
    let pos = 0;
    for (const t of treffer) {
      const gefunden = value.slice(t.start, t.end);
      // A value from the model's own pen stays where it is (ADR 0409).
      if (this.aktion === 'pseudonymize' && this.z.istEigen(t.type, gefunden)) continue;
      aus += value.slice(pos, t.start);
      if (this.aktion === 'redact') aus += `[REDACTED:${t.type}]`;
      else {
        aus += this.z.platzhalter(t.type, gefunden);
        this.ersetzt += 1;
      }
      pos = t.end;
    }
    return aus + value.slice(pos);
  }

  /** A nested value (`raw`): every string, signed parts only counted. */
  wert(v: unknown, tiefe = 0, nurZaehlen = false): unknown {
    if (typeof v === 'string') return this.text(v, nurZaehlen);
    if (v === null || typeof v !== 'object') return v;
    if (tiefe >= MAX_TIEFE) {
      if (this.schuetzt) {
        throw new AppError(
          413,
          'AI_PII_FAILED',
          'The content is nested too deeply for the privacy filter; the call is not sent out unchecked.'
        ).withMessageKey('serverErrors.piiSchutz.tooDeep');
      }
      this.unvollstaendig = true;
      return v;
    }
    if (Array.isArray(v)) return v.map((x) => this.wert(x, tiefe + 1, nurZaehlen));
    const o = v as Record<string, unknown>;
    const signiert = nurZaehlen || istSigniert(o);
    const aus: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      aus[k] = this.wert(x, tiefe + 1, signiert || SIGNIERTE_SCHLUESSEL.has(k));
    }
    return aus;
  }

  block(b: LlmContentBlock): LlmContentBlock {
    if (b.type === 'text') return { ...b, text: this.text(b.text) };
    this.files += 1;
    return b;
  }

  nachweis(): PiiNachweis {
    return {
      mode: this.aktion,
      counts: this.counts,
      files: this.files,
      incomplete: this.unvollstaendig,
    };
  }
}

/** What the protection yielded for a call. */
export interface PiiSchutzErgebnis<P> {
  /** What actually goes to the provider. */
  params: P;
  nachweis: PiiNachweis;
  /** `block` with a hit: the call must not go out — the counting point books it as rejected. */
  sperre: AppError | null;
}

function schuetzen<P extends { system: string }>(
  aktion: PiiSchutzAktion,
  z: PiiZuordnung,
  params: P,
  verarbeiten: (s: Schuetzer) => P
): PiiSchutzErgebnis<P> {
  const s = new Schuetzer(aktion, z);
  let aus: P;
  try {
    aus = verarbeiten(s);
  } catch (err) {
    if (err instanceof AppError) throw err;
    zaehlePiiFehlschlag();
    // Only the error type goes into the log: a parser's message can quote the searched content.
    logger.warn(
      { errName: err instanceof Error ? err.name : typeof err, aktion },
      'pii: Erkennung fehlgeschlagen'
    );
    if (aktion !== 'measure') {
      throw new AppError(
        500,
        'AI_PII_FAILED',
        'The privacy filter failed; the call is not sent out unchecked.'
      ).withMessageKey('serverErrors.piiSchutz.filterFailed');
    }
    // Measuring must never topple the call — it only observes (ADR 0186).
    return {
      params,
      nachweis: { mode: aktion, counts: null, files: s.files, incomplete: true },
      sperre: null,
    };
  }
  const typen = Object.keys(s.counts);
  const sperre =
    aktion === 'block' && typen.length > 0
      ? new AppError(
          422,
          'AI_PII_BLOCKED',
          `The content contains personal data (${typen.join(', ')}); this connection does not let such calls out.`
        ).withMessageKey('serverErrors.piiSchutz.personalData', { types: typen.join(', ') })
      : null;
  if (aktion === 'pseudonymize' && !z.leer)
    aus = { ...aus, system: aus.system + PLATZHALTER_HINWEIS };
  // Measuring changes nothing — the provider gets the same object, not an identical copy.
  return { params: aktion === 'measure' ? params : aus, nachweis: s.nachweis(), sperre };
}

/** Chat without tools: system instruction and messages. */
export function schuetzeChat(
  params: LlmChatParams,
  aktion: PiiSchutzAktion,
  z: PiiZuordnung
): PiiSchutzErgebnis<LlmChatParams> {
  return schuetzen(aktion, z, params, (s) => ({
    ...params,
    system: s.text(params.system),
    messages: params.messages.map((m) => ({
      ...m,
      content: typeof m.content === 'string' ? s.text(m.content) : m.content.map((b) => s.block(b)),
    })),
  }));
}

/**
 * The note **on** the tool result in which a value was hidden (ADR 0409). The sentence in the system
 * prompt alone did not work: the assistant reported a valid phone number to the owner as "placeholder
 * text" and overwrote a completed entry to "correct" it (Physio demo PH3). The note sits where the
 * decision is made. It does not name the brackets itself: a quoted example would be a placeholder
 * without a value in the response.
 */
export const PLATZHALTER_IM_ERGEBNIS =
  '\n\n[Privacy filter: tokens of the form TYPE_n in double square brackets above stand for REAL, ' +
  'CORRECT values (phone numbers, e-mail addresses …) hidden from you. The stored data is fine — ' +
  'do not report them as placeholder text and do not "fix" or rewrite them. Copy such a token ' +
  'verbatim where you need the value; never invent a new one. For NEW example data write plain values.]';

/** Agent step: system instruction, text, history (`raw`) and tool results. */
export function schuetzeAgent(
  params: LlmAgentParams,
  aktion: PiiSchutzAktion,
  z: PiiZuordnung
): PiiSchutzErgebnis<LlmAgentParams> {
  return schuetzen(aktion, z, params, (s) => ({
    ...params,
    system: s.text(params.system),
    messages: params.messages.map((m) => {
      if ('text' in m) return { ...m, text: s.text(m.text) };
      if ('raw' in m) return { ...m, raw: s.wert(m.raw) };
      return {
        ...m,
        toolResults: m.toolResults.map((r) => {
          // Images of a tool (ADR 0490) count like any file; a text filter does not read them.
          s.files += r.images?.length ?? 0;
          const vorher = s.ersetzt;
          const content = s.text(r.content);
          return {
            ...r,
            content: s.ersetzt > vorher ? content + PLATZHALTER_IM_ERGEBNIS : content,
          };
        }),
      };
    }),
  }));
}

/**
 * Images and PDFs in a call (ADR 0256): image and document blocks of the messages. Read structurally
 * so that every call shape that carries blocks counts — document extraction, the test bench's image
 * verdict and, since ADR 0490, the photos in tool results of an agent step.
 */
export function dateiBloecke(params: unknown): number {
  const messages = (params as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages)) return 0;
  let n = 0;
  for (const m of messages) {
    const ergebnisse = (m as { toolResults?: unknown } | null)?.toolResults;
    if (Array.isArray(ergebnisse)) {
      for (const r of ergebnisse) {
        const bilder = (r as { images?: unknown } | null)?.images;
        if (Array.isArray(bilder)) n += bilder.length;
      }
    }
    const content = (m as { content?: unknown } | null)?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      const typ = (b as { type?: unknown } | null)?.type;
      if (typ === 'image' || typ === 'document') n += 1;
    }
  }
  return n;
}

/** The refusal when an external connection accepts no files. */
export function dateienGesperrt(n: number): AppError {
  return new AppError(
    422,
    'AI_FILES_BLOCKED',
    `Images and PDFs are not sent to this AI connection (${n === 1 ? 'one file' : `${n} files`}): they leave the house, and no filter can scan an image for personal data. Use a local model, or explicitly allow files for the connection under "AI & Knowledge › AI models › Connections".`
  ).withMessageKey(
    n === 1 ? 'serverErrors.piiSchutz.filesBlockedOne' : 'serverErrors.piiSchutz.filesBlockedMany',
    n === 1 ? undefined : { count: n }
  );
}

function unaufloesbar(n: number): AppError {
  return new AppError(
    502,
    'AI_PII_UNRESOLVED',
    `The model's response contains ${n === 1 ? 'one placeholder' : `${n} placeholders`} that is not mapped to a protected value; it is not used.`
  ).withMessageKey(
    n === 1 ? 'serverErrors.piiSchutz.unresolvedOne' : 'serverErrors.piiSchutz.unresolvedMany',
    n === 1 ? undefined : { count: n }
  );
}

/** Puts the values back. An unknown placeholder makes the response unusable. */
export function zurueckuebersetzen(text: string, z: PiiZuordnung): string {
  if (!text.includes('⟦')) return text;
  let unbekannt = 0;
  const aus = text.replace(KLAMMER, (p) => {
    const w = z.wert(p);
    if (w === undefined) unbekannt += 1;
    return w ?? p;
  });
  if (unbekannt > 0) throw unaufloesbar(unbekannt);
  return aus;
}

function zurueckTief(v: unknown, z: PiiZuordnung, tiefe = 0): unknown {
  if (typeof v === 'string') return zurueckuebersetzen(v, z);
  if (v === null || typeof v !== 'object' || tiefe >= MAX_TIEFE) return v;
  if (Array.isArray(v)) return v.map((x) => zurueckTief(x, z, tiefe + 1));
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, zurueckTief(x, z, tiefe + 1)])
  );
}

/**
 * Remembers the values the model wrote **in plain text** (ADR 0409) — before back-translation: a
 * placeholder is not a hit, so a back-translated real value never becomes "own".
 */
function eigeneMerken(v: unknown, z: PiiZuordnung, tiefe = 0): void {
  if (typeof v === 'string') {
    if (v.length === 0) return;
    const sicht = v.replace(/\\[nrt]/g, '  ');
    for (const t of detectPii(sicht)) z.eigenMerken(t.type, v.slice(t.start, t.end));
    return;
  }
  if (v === null || typeof v !== 'object' || tiefe >= MAX_TIEFE) return;
  for (const x of Array.isArray(v) ? v : Object.values(v)) eigeneMerken(x, z, tiefe + 1);
}

/**
 * The agent step with real values: text and **tool arguments** (L4) — the agent executes those right
 * away. `raw` keeps the placeholders: it goes back to the model as history, which wrote it that way.
 */
export function turnZurueck(turn: LlmAgentTurn, z: PiiZuordnung): LlmAgentTurn {
  eigeneMerken(turn.text, z);
  for (const c of turn.toolCalls) eigeneMerken(c.input, z);
  return {
    ...turn,
    text: zurueckuebersetzen(turn.text, z),
    toolCalls: turn.toolCalls.map((c) => ({ ...c, input: zurueckTief(c.input, z) })),
  };
}

/**
 * The stream with a hold-back buffer (spike V3): `gpt-4o-mini` sent each of the 23
 * placeholders spread over several chunks. From an open `⟦` on, text is held back until `⟧` comes or
 * the expression is too long for a placeholder — then it passes on unchanged.
 */
export class PiiRueckhalter {
  private puffer = '';

  constructor(
    private readonly z: PiiZuordnung,
    private readonly weiter: LlmChatDelta
  ) {}

  readonly delta: LlmChatDelta = (text) => {
    this.puffer += text;
    const offen = this.puffer.lastIndexOf('⟦');
    let bis = this.puffer.length;
    if (offen >= 0 && !this.puffer.includes('⟧', offen) && bis - offen <= MAX_PLATZHALTER) {
      bis = offen;
    }
    if (bis === 0) return;
    const raus = this.puffer.slice(0, bis);
    this.puffer = this.puffer.slice(bis);
    this.weiter(zurueckuebersetzen(raus, this.z));
  };

  /** At the end of the stream: what was still held back. */
  ende(): void {
    if (this.puffer === '') return;
    const rest = this.puffer;
    this.puffer = '';
    this.weiter(zurueckuebersetzen(rest, this.z));
  }
}
