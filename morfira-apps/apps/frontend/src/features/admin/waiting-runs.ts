import type { TFunction } from 'i18next';
import { ApiClientError } from '../../lib/api-client.js';
import type { ConfirmFn } from '../shared/ConfirmProvider.js';

/** A waiting run that the new version would hit — as the server reports it in `details.runs` (ADR 0309). */
export interface AffectedRun {
  runId: number;
  nodeId: string;
  /** Type of the step; if it is missing (older server), the confirmation names only the identifier. */
  nodeType?: string;
  grund: 'entfernt' | 'typ_geaendert' | 'ausgang_entfernt';
  vorher?: string;
  jetzt?: string;
  ausgang?: string;
}

const SHOWN = 5;

/** The affected runs when saving failed because of waiting runs — otherwise `null`. */
export function affectedWaitingRuns(err: unknown): AffectedRun[] | null {
  if (!(err instanceof ApiClientError) || err.code !== 'WAITING_RUNS_AFFECTED') return null;
  const runs = (err.details as { runs?: unknown } | undefined)?.runs;
  return Array.isArray(runs) ? (runs as AffectedRun[]) : [];
}

/** The translated step type as the editor shows it (“Genehmigung” (approval)); unknown → the type itself. */
function typeLabel(t: TFunction, type: string | undefined): string {
  return type ? t(`workflows.stepType.${type}`, { defaultValue: type }) : '';
}

/**
 * How the confirmation names a step: with the label from the editor and the identifier
 * after it — the identifier alone (`n1` for workflows by the assistant) means nothing to a human, the
 * label alone does not distinguish two approvals.
 */
export function stepName(t: TFunction, r: Pick<AffectedRun, 'nodeId' | 'nodeType'>): string {
  return r.nodeType
    ? t('workflows.waitingRuns.step', { label: typeLabel(t, r.nodeType), nodeId: r.nodeId })
    : t('workflows.waitingRuns.stepId', { nodeId: r.nodeId });
}

export function line(t: TFunction, r: AffectedRun): string {
  const step = stepName(t, r);
  if (r.grund === 'typ_geaendert') {
    return t('workflows.waitingRuns.typeChanged', {
      runId: r.runId,
      step,
      before: typeLabel(t, r.vorher),
      now: typeLabel(t, r.jetzt),
    });
  }
  if (r.grund === 'ausgang_entfernt') {
    return t('workflows.waitingRuns.exitRemoved', { runId: r.runId, step, exit: r.ausgang });
  }
  return t('workflows.waitingRuns.removed', { runId: r.runId, step });
}

/**
 * Asks whether saving may cancel the affected runs. The same confirmation for the editor and
 * for restoring a version — both are a save (ADR 0309).
 */
export function confirmAbortWaitingRuns(
  ask: ConfirmFn,
  t: TFunction,
  runs: AffectedRun[]
): Promise<boolean> {
  const lines = runs.slice(0, SHOWN).map((r) => `• ${line(t, r)}`);
  if (runs.length > SHOWN) {
    lines.push(t('workflows.waitingRuns.more', { count: runs.length - SHOWN }));
  }
  return ask({
    title: t('workflows.waitingRuns.title'),
    text: `${t('workflows.waitingRuns.text', { count: runs.length })}\n\n${lines.join('\n')}`,
    confirmLabel: t('workflows.waitingRuns.confirm'),
    tone: 'danger',
  });
}
