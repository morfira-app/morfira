/**
 * **Deterministic hints before the AI** (ADR 0145, building block 7 of the runtime diagnosis).
 *
 * The most common patterns of a broken page can be recognized without a model: an empty source with
 * an empty parameter, a `${…}` that stayed literal, an element hidden by a rule, a reload loop, a
 * duration over the threshold, a run with `status: 'error'`. Today the admin has to read them out
 * of the console himself.
 *
 * The same build form as `collectDesignProblems` (ADR 0089): **pure functions** over data already
 * collected, without I/O, without language. The text travels as a **key** with parameters —
 * the interface translates (rule 14), and the same finding can later appear in a tool of the
 * assistant without a German sentence traveling along.
 *
 * **Why deterministic and not by model:** A hint that can be recognized without a model should be
 * recognized without a model — it costs nothing, is traceable and is there before anyone asks a
 * question. The AI comes afterward and on click (E4).
 */

export interface HinweisAnweisung {
  /** The executed text — SQL or `<METHOD> <URL>`. */
  text: string;
  values: unknown[];
  durationMs?: number;
  cacheHit?: boolean;
}

export interface HinweisElement {
  id: number;
  ref: string | null;
  type: string;
  sourceType: string | null;
  rowCount: number;
  error?: { kind: string; detail?: string };
  anweisung?: HinweisAnweisung;
  hidden?: { by: 'override' | 'rule'; reason: string };
  /** The parameter names that this element's source filters on (`${params.X}`). */
  sourceParams?: string[];
}

export interface HinweisSpurEintrag {
  at: string;
  kind: string;
  ref?: string;
  detail: string;
  status?: string;
  durationMs?: number;
  runId?: number;
}

export interface HinweisRegel {
  name: string;
  trigger: string;
}

export interface HinweisEingabe {
  elements: HinweisElement[];
  trace: HinweisSpurEintrag[];
  rules?: HinweisRegel[];
  params?: Record<string, string>;
  /** From when a duration counts as "slow" (instance setting, ADR 0144). */
  slowSourceMs?: number;
}

export interface Hinweis {
  /** Stable key of the rule — test bench and tools talk about it. */
  code: string;
  severity: 'error' | 'warning';
  /** i18n key of the finding or of the next step. */
  messageKey: string;
  nextStepKey: string;
  messageParams?: Record<string, string | number>;
  /** Location: element ref, rule name or run. */
  ref?: string;
  runId?: number;
}

/** Default of the threshold when the caller knows none (ADR 0144). */
const DEFAULT_SLOW_MS = 2000;
/** From how many reloads of the same ref within `SCHLEIFE_FENSTER_MS` one speaks of a loop. */
const SCHLEIFE_AB = 5;
const SCHLEIFE_FENSTER_MS = 10_000;

/** A token that stayed literal — the resolver leaves it standing on purpose (ADR 0001). */
const OFFENER_TOKEN = /\$\{[A-Za-z0-9_.]+\}/;

export function sammleLaufzeitHinweise(eingabe: HinweisEingabe): Hinweis[] {
  const schwelle = eingabe.slowSourceMs ?? DEFAULT_SLOW_MS;
  const out: Hinweis[] = [];
  const ref = (el: HinweisElement) => el.ref ?? `#${el.id}`;

  for (const el of eingabe.elements) {
    // ── Data source failed — the clearest finding, hence first ──
    if (el.error) {
      out.push({
        code: 'quelle-gescheitert',
        severity: 'error',
        messageKey: 'hinweis.quelleGescheitert',
        nextStepKey: 'hinweis.quelleGescheitertSchritt',
        messageParams: { ref: ref(el), grund: el.error.detail ?? el.error.kind },
        ref: ref(el),
      });
    }

    // ── Token that stayed literal in the executed instruction ──
    if (el.anweisung && OFFENER_TOKEN.test(el.anweisung.text)) {
      out.push({
        code: 'token-unaufgeloest',
        severity: 'error',
        messageKey: 'hinweis.tokenOffen',
        nextStepKey: 'hinweis.tokenOffenSchritt',
        messageParams: {
          ref: ref(el),
          token: OFFENER_TOKEN.exec(el.anweisung.text)?.[0] ?? '${…}',
        },
        ref: ref(el),
      });
    }

    // ── Empty source because a parameter is missing ──
    // The most common silent disappointment: the table says "no entries", and the reason is
    // that nobody selected anything. Without a hint one searches in the SQL.
    if (el.rowCount === 0 && !el.error && (el.sourceParams?.length ?? 0) > 0) {
      const fehlend = (el.sourceParams ?? []).filter((p) => !(eingabe.params ?? {})[p]);
      if (fehlend.length > 0) {
        out.push({
          code: 'quelle-leer-parameter',
          severity: 'warning',
          messageKey: 'hinweis.leerParameter',
          nextStepKey: 'hinweis.leerParameterSchritt',
          messageParams: { ref: ref(el), params: fehlend.join(', ') },
          ref: ref(el),
        });
      }
    }

    // ── Hidden ──
    if (el.hidden) {
      out.push({
        code: 'element-versteckt',
        severity: 'warning',
        messageKey: 'hinweis.versteckt',
        nextStepKey: 'hinweis.verstecktSchritt',
        messageParams: { ref: ref(el), grund: el.hidden.reason },
        ref: ref(el),
      });
    }

    // ── Slow ──
    const dauer = el.anweisung?.durationMs ?? 0;
    if (dauer >= schwelle) {
      out.push({
        code: 'langsam',
        severity: 'warning',
        messageKey: 'hinweis.langsam',
        nextStepKey: 'hinweis.langsamSchritt',
        messageParams: { ref: ref(el), ms: dauer, schwelle },
        ref: ref(el),
      });
    }
  }

  // ── Rule that never fired in this session ──
  const getroffeneRegeln = new Set(
    eingabe.trace.filter((e) => e.kind === 'rule:hit').map((e) => e.ref ?? '')
  );
  for (const regel of eingabe.rules ?? []) {
    if (getroffeneRegeln.has(regel.name)) continue;
    out.push({
      code: 'regel-ohne-treffer',
      severity: 'warning',
      messageKey: 'hinweis.regelStumm',
      nextStepKey: 'hinweis.regelStummSchritt',
      messageParams: { regel: regel.name, ausloeser: regel.trigger },
      ref: regel.name,
    });
  }

  // ── Reload loop ──
  for (const [betroffen, anzahl] of schleifen(eingabe.trace)) {
    out.push({
      code: 'reload-schleife',
      severity: 'error',
      messageKey: 'hinweis.schleife',
      nextStepKey: 'hinweis.schleifeSchritt',
      messageParams: { ref: betroffen, anzahl, sekunden: SCHLEIFE_FENSTER_MS / 1000 },
      ref: betroffen,
    });
  }

  // ── Failed action run ──
  for (const eintrag of eingabe.trace) {
    if (eintrag.kind === 'action:run' && eintrag.status === 'error') {
      out.push({
        code: 'aktion-gescheitert',
        severity: 'error',
        messageKey: 'hinweis.aktionGescheitert',
        nextStepKey: 'hinweis.aktionGescheitertSchritt',
        messageParams: { grund: eintrag.detail },
        ...(eintrag.ref ? { ref: eintrag.ref } : {}),
        ...(eintrag.runId !== undefined ? { runId: eintrag.runId } : {}),
      });
    }
  }

  // ── Error in the browser ──
  for (const eintrag of eingabe.trace) {
    if (eintrag.kind === 'error') {
      out.push({
        code: 'client-fehler',
        severity: 'error',
        messageKey: 'hinweis.clientFehler',
        nextStepKey: 'hinweis.clientFehlerSchritt',
        messageParams: { grund: eintrag.detail },
        ...(eintrag.ref ? { ref: eintrag.ref } : {}),
      });
    }
  }

  return out;
}

/**
 * Refs that were reloaded too often within a sliding window — the risk that ADR 0138 bought into:
 * an element that publishes its rows nudges dependents; if two elements depend on each other
 * mutually, it spins in a circle. From the outside this looks like a slow page.
 */
function schleifen(trace: HinweisSpurEintrag[]): Array<[string, number]> {
  const proRef = new Map<string, number[]>();
  for (const e of trace) {
    if (e.kind !== 'resolve' || !e.ref) continue;
    const zeit = Date.parse(e.at);
    if (Number.isNaN(zeit)) continue;
    proRef.set(e.ref, [...(proRef.get(e.ref) ?? []), zeit]);
  }
  const out: Array<[string, number]> = [];
  for (const [ref, zeiten] of proRef) {
    zeiten.sort((a, b) => a - b);
    let hoechste = 0;
    let start = 0;
    for (let i = 0; i < zeiten.length; i++) {
      while (zeiten[i]! - zeiten[start]! > SCHLEIFE_FENSTER_MS) start++;
      hoechste = Math.max(hoechste, i - start + 1);
    }
    if (hoechste >= SCHLEIFE_AB) out.push([ref, hoechste]);
  }
  return out;
}
