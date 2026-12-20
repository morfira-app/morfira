/**
 * The memory of the test-bench loop and its cap (ADR 0129, corrections ADR 0492) — computing,
 * without network and without a file. Tested in `pruefstand-serie.test.ts`.
 *
 * **State of the code.** Until ADR 0492 an entry was called `fall@modell`, and every failed run after
 * a passed one was a “REGRESSION” — even when the run went against an **older** backend.
 * In a before/after comparison (two backends, the same test copy, one test bench) that was the
 * rule, not the exception. Now every entry carries the states on which the case passed,
 * and the state of the last run:
 *
 *  - **Regression** = failed on state X, passed on X itself or on an **ancestor** of
 *    X. A passed run on a newer state does not turn the failure of an older one into a
 *    regression.
 *  - **Look back** = a run on an ancestor of the last seen state. It changes neither series nor
 *    “zuletzt” (last) — the loop measures the progress of the code, not its past.
 *  - An **unknown** state (`dev` without Git, old server) equals only itself. Entries from the
 *    time before ADR 0492 (without states) keep the old rule until they are rewritten.
 *
 * Whether A is an ancestor of B is decided by the caller (`git merge-base --is-ancestor`); here it is
 * passed in.
 */

export const SERIE_BIS_ERLEDIGT = 3;
/** An entry remembers this many states marked “bestanden” (passed) (the most recent). */
const STAENDE_MERKEN = 20;
export const UNBEKANNT = 'unbekannt';

/**
 * The part of a state that Git understands: `dev+<commit>+geaendert` → `<commit>`; `git describe` form
 * (`v0.9.0-12-gfa400f9f`) and commits stay as they are. `null` for an unknown state.
 */
export function gitRef(stand) {
  if (!stand || stand === UNBEKANNT || stand === 'dev') return null;
  const dev = /^dev\+([0-9a-f]{7,40})/.exec(stand);
  if (dev) return dev[1];
  if (stand.startsWith('dev')) return null;
  return stand.replace(/\+geaendert$/, '');
}

/**
 * Reconciles a run with the state (file `stand.json`) and says what it means.
 * `istVorfahr(a, b)`: is state `a` an ancestor of `b` (or the same commit)?
 */
export function verrechne(
  stand,
  lauf,
  schluessel,
  { codeStand = null, istVorfahr = () => false, jetzt = new Date() } = {}
) {
  const hier = codeStand || UNBEKANNT;
  const alt = stand[schluessel] ?? { serie: 0, bestandenJe: false, laeufe: 0, bestandenAuf: [] };
  const altbestand = !Array.isArray(alt.bestandenAuf);
  const vorfahr = (a, b) => {
    if (a === b) return true;
    const ra = gitRef(a);
    const rb = gitRef(b);
    return ra !== null && rb !== null && istVorfahr(ra, rb);
  };

  const regression = lauf.bestanden
    ? false
    : altbestand
      ? alt.bestandenJe
      : alt.bestandenAuf.some((s) => vorfahr(s, hier));
  // Look back: a genuinely older commit than the last seen one. The same commit with and without
  // changes in the working tree is not one — nobody knows which is “older”.
  const rHier = gitRef(hier);
  const rAlt = gitRef(alt.stand);
  const rueckblick = rHier !== null && rAlt !== null && rHier !== rAlt && istVorfahr(rHier, rAlt);

  const bestandenAuf = altbestand ? [] : [...alt.bestandenAuf];
  if (lauf.bestanden && !bestandenAuf.includes(hier)) bestandenAuf.push(hier);
  const zuletzt = jetzt.toISOString().slice(0, 16).replace('T', ' ');
  const neu = rueckblick
    ? {
        ...alt,
        bestandenJe: alt.bestandenJe || lauf.bestanden,
        laeufe: alt.laeufe + 1,
        bestandenAuf: bestandenAuf.slice(-STAENDE_MERKEN),
        rueckblickZuletzt: zuletzt,
      }
    : {
        serie: lauf.bestanden ? alt.serie + 1 : 0,
        bestandenJe: alt.bestandenJe || lauf.bestanden,
        laeufe: alt.laeufe + 1,
        zuletzt,
        zuletztBestanden: lauf.bestanden,
        stand: hier,
        bestandenAuf: bestandenAuf.slice(-STAENDE_MERKEN),
      };
  stand[schluessel] = neu;
  return {
    regression,
    rueckblick,
    erledigt: neu.serie >= SERIE_BIS_ERLEDIGT,
    serie: neu.serie,
  };
}

/**
 * How cache tokens count toward the cap — the ratios of Anthropic's list prices (cache read
 * one tenth of input, cache write 1.25 times at 5 minutes retention). Other providers
 * lie between one tenth and one half for reading; the cap is a brake, not
 * billing.
 */
export const CACHE_LESEN_GEWICHT = 0.1;
export const CACHE_SCHREIBEN_GEWICHT = 1.25;

/**
 * The input of a run as the token cap counts it (ADR 0492). `ein` contains the cache tokens
 * (contract `LlmUsage`); until ADR 0492 the cap counted them in full. Since the cache hits in the build run
 * (ADR 0490), a run reads 0.5–1 million tokens from the cache — a series aborted after two runs,
 * although it cost a third.
 */
export function deckelTokens(tokens) {
  const ein = tokens?.ein ?? 0;
  const gelesen = tokens?.cacheGelesen ?? 0;
  const geschrieben = tokens?.cacheGeschrieben ?? 0;
  const roh = Math.max(0, ein - gelesen - geschrieben);
  return Math.round(roh + gelesen * CACHE_LESEN_GEWICHT + geschrieben * CACHE_SCHREIBEN_GEWICHT);
}

/** The tokens of a run from an `LlmUsage` (stream result of the build assistant, user answer). */
export function tokensAus(usage) {
  return {
    ein: usage?.inputTokens ?? 0,
    aus: usage?.outputTokens ?? 0,
    cacheGelesen: usage?.cachedInputTokens ?? 0,
    cacheGeschrieben: usage?.cacheWriteTokens ?? 0,
  };
}

/**
 * Where the test bench measures (ADR 0500, follow-up G4a). Until now the default was a production instance:
 * whoever forgot `PRUEFSTAND_URL` let throwaway apps, build runs and model costs arise silently on
 * production. A measuring tool names its target explicitly — without it no run. The template
 * `pruefstand/.env.beispiel` names the test environment; whoever wants to measure against a production instance writes
 * its address down.
 */
export function pruefstandZiel(env) {
  const url = String(env?.PRUEFSTAND_URL ?? '').trim();
  if (!url) {
    return {
      fehler:
        'PRUEFSTAND_URL fehlt — der Prüfstand misst nur gegen eine ausdrücklich genannte Instanz ' +
        '(z. B. PRUEFSTAND_URL=http://127.0.0.1:5173 für die Prüfumgebung). Es gibt keine Vorgabe mehr.',
    };
  }
  if (!/^https?:\/\/[^/\s]+/.test(url))
    return { fehler: `PRUEFSTAND_URL ist keine Adresse: ${url}` };
  return { basis: url.replace(/\/+$/, '') };
}

/** Only lowercase letters, digits and hyphen — like `--variante` (ADR 0245). */
const NAME = /^[a-z0-9-]+$/;

/**
 * The key of a case in the state (`stand.json`). Since ADR 0500 (follow-up G4b) with the
 * **condition** (`--bedingung ohne-bild`): measurement M2a ran S1 with and without image — both series
 * wrote under `S1@<modell>`, and the series of one counted for the other. A condition is
 * something the test bench does not see (a connection without image, another switch of the instance);
 * it leads its own entry like a variant.
 */
export function standSchluessel({ fall, modell, variante = null, bedingung = null }) {
  return `${fall}@${modell}${variante ? `#${variante}` : ''}${bedingung ? `~${bedingung}` : ''}`;
}

/** Checks a name for `--variante`/`--bedingung`; `null` = valid or not given. */
export function namensFehler(flag, wert) {
  if (wert === null || wert === undefined) return null;
  return NAME.test(String(wert)) ? null : `${flag}: nur Kleinbuchstaben, Ziffern und Bindestrich`;
}
