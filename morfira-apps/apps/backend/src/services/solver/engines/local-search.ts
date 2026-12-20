import type { SolverInstance } from '../compile.js';
import {
  registerSolverEngine,
  type SolverEngineResult,
  type SolverRunOptions,
} from '../registry.js';
import { greedyStart } from './greedy.js';
import { isBetter, isFeasible, objectiveValue, seededRandom, snap } from './shared.js';

/**
 * `local_search` — improves a found solution (ADR 0148).
 *
 * The natural partner of `greedy`: one quickly finds something feasible, the other makes
 * it better. The method is a hill climber with restarts — it accepts every change that improves the
 * objective **and** stays feasible, and stops when nothing works any more or the
 * time budget ends.
 *
 * **The status stays `feasible`.** A local optimum is not a global one, and the engine cannot
 * see the difference. Reporting it as `optimal` would be a claim that nobody can
 * redeem — the user decides trusting this word.
 *
 * **The randomness comes from the seed**, not from `Math.random`: otherwise the same run would deliver
 * a different result tomorrow, and "recomputing" would not be possible (ADR 0147).
 */

/** Two moves are enough for the patterns that occur in this language. */
function tryMove(
  instance: SolverInstance,
  assignment: number[],
  rnd: () => number
): number[] | null {
  const n = instance.vars.length;
  if (n === 0) return null;

  const i = Math.floor(rnd() * n);
  const variable = instance.vars[i]!;
  const kandidat = [...assignment];

  if (rnd() < 0.5 || variable.kind === 'binary') {
    // Move 1: flip or shift the value.
    if (variable.kind === 'binary') {
      kandidat[i] = (assignment[i] ?? 0) > 0.5 ? 0 : 1;
    } else {
      const spanne = Math.max(1, (variable.max - variable.min) / 10);
      kandidat[i] = snap(instance, i, (assignment[i] ?? 0) + (rnd() * 2 - 1) * spanne);
    }
  } else {
    // Move 2: swap with a second cell of the same family — that is the move that gets
    // something moving on assignments, where a single flip immediately violates a counting condition.
    const j = Math.floor(rnd() * n);
    if (j === i || instance.vars[j]!.family !== variable.family) return null;
    kandidat[i] = assignment[j] ?? 0;
    kandidat[j] = assignment[i] ?? 0;
  }

  return kandidat;
}

/**
 * How long a computation slice holds the event loop at most in one stretch (ADR 0176).
 *
 * The method runs in the main process until its time budget ends. Without interruption a
 * budget of 30 s would mean: no answer to any user for 30 s. After every slice it releases
 * the event loop via `setImmediate` — waiting requests get their turn, then it computes on.
 * 20 ms is short enough that nobody notices, and long enough that the releasing itself does not
 * matter.
 */
export const LOCAL_SEARCH_SLICE_MS = 20;

const freigeben = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

registerSolverEngine('local_search', {
  applicable: () => ({ ok: true }),
  solve: async (instance, options: SolverRunOptions): Promise<SolverEngineResult> => {
    const start = Date.now();
    const rnd = seededRandom(options.seed);

    // A starting point passed in counts only if it fits AND is feasible. An infeasible
    // default would be worse than none at all: the method accepts only moves that stay
    // feasible, so it would never get out of the violation.
    const vorgabe =
      options.start &&
      options.start.length === instance.vars.length &&
      isFeasible(instance, options.start)
        ? [...options.start]
        : null;

    let best = vorgabe ?? greedyStart(instance);
    let bestWert = objectiveValue(instance, best);
    const startZulaessig = isFeasible(instance, best);

    // Without a feasible starting point improving is pointless — then the finding of the greedy
    // stays, instead of obscuring it with random moves.
    if (!startZulaessig) {
      return {
        assignment: best,
        status: 'infeasible',
        note: 'local_search needs a feasible starting point; greedy did not find one',
      };
    }

    let ohneFortschritt = 0;
    const geduld = Math.max(200, instance.vars.length * 20);
    let abschnitt = Date.now();

    while (Date.now() - start < options.timeBudgetMs && ohneFortschritt < geduld) {
      if (Date.now() - abschnitt >= LOCAL_SEARCH_SLICE_MS) {
        await freigeben();
        abschnitt = Date.now();
      }
      const kandidat = tryMove(instance, best, rnd);
      if (!kandidat) {
        ohneFortschritt++;
        continue;
      }
      const wert = objectiveValue(instance, kandidat);
      if (isBetter(instance, wert, bestWert) && isFeasible(instance, kandidat)) {
        best = kandidat;
        bestWert = wert;
        ohneFortschritt = 0;
      } else {
        ohneFortschritt++;
      }
    }

    const erschoepft = Date.now() - start >= options.timeBudgetMs;
    return { assignment: best, status: erschoepft ? 'timeout' : 'feasible' };
  },
});
