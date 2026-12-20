import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { Play, LoaderCircle, Sparkles } from 'lucide-react';

import { useAiAssistantStore } from '../../../stores/ai-assistant-store.js';

/**
 * Test run control of the flow builders (ADR 0055): play button in the toolbar + popover
 * (input JSON, optional dry run/dryRun) + result chip. The API calls (start run,
 * fetch/poll run detail, set overlay) live with the respective shell (`onRun`) — this
 * component is a pure UI and identical for actions and workflows (rule 19a).
 */
export interface TestRunOutcome {
  status: string;
  durationMs: number | null;
  error: string | null;
  /** For the “Mit KI analysieren” (analyze with AI) entry (ADR 0084): run ID + kind of run. */
  runId?: number;
  kind?: 'action' | 'workflow';
}

interface Props {
  /** false e.g. with unsaved changes or a new (never saved) object. */
  canRun: boolean;
  disabledHint?: string;
  /** Actions support the dry run (?dryRun=1, R4); workflows do not. */
  supportsDryRun: boolean;
  onRun: (input: Record<string, unknown>, dryRun: boolean) => Promise<TestRunOutcome>;
}

export default function TestRunControl({ canRun, disabledHint, supportsDryRun, onRun }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [inputJson, setInputJson] = useState('{}');
  const [dryRun, setDryRun] = useState(true);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<TestRunOutcome | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);

  const start = async () => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(inputJson.trim() || '{}') as Record<string, unknown>;
    } catch {
      setInputError(t('testrun.invalidJson'));
      return;
    }
    setInputError(null);
    setRunning(true);
    setOutcome(null);
    try {
      setOutcome(await onRun(parsed, supportsDryRun && dryRun));
      setOpen(false);
    } catch (err) {
      setOutcome({
        status: 'error',
        durationMs: null,
        error: apiErrorLine(err, t),
      });
    } finally {
      setRunning(false);
    }
  };

  const statusChip = () => {
    if (running) {
      return (
        <span className="flex items-center gap-1 text-xs text-content-muted">
          <LoaderCircle size={13} className="animate-spin" /> {t('testrun.running')}
        </span>
      );
    }
    if (!outcome) return null;
    const ok = outcome.status === 'success';
    const waiting = outcome.status === 'waiting';
    const cls = ok
      ? 'text-green-600 dark:text-green-400'
      : waiting
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-red-600 dark:text-red-400';
    const label = ok
      ? t('testrun.success', {
          duration: outcome.durationMs === null ? '–' : `${Math.round(outcome.durationMs)} ms`,
        })
      : waiting
        ? t('testrun.waiting')
        : t('testrun.failed', { error: outcome.error ?? outcome.status });
    return (
      <span className={`max-w-64 truncate text-xs ${cls}`} title={outcome.error ?? undefined}>
        {label}
      </span>
    );
  };

  return (
    <div className="relative flex items-center gap-2">
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={!canRun || running}
        title={canRun ? t('testrun.button') : (disabledHint ?? t('testrun.button'))}
        className={[
          'flex items-center gap-1 rounded px-2 py-1.5 text-sm font-medium transition-colors',
          open ? 'bg-gray-700 text-white' : 'text-content-muted hover:bg-surface-muted',
          'disabled:cursor-not-allowed disabled:opacity-40',
        ].join(' ')}
      >
        <Play size={14} />
        {t('testrun.button')}
      </button>
      {statusChip()}
      {/* Failed run → analysis entry: opens the assistant panel with a
          prepared diagnostic message (it is only sent on click, ADR 0084). */}
      {!running &&
        outcome &&
        outcome.status !== 'success' &&
        outcome.status !== 'waiting' &&
        outcome.runId !== undefined && (
          <button
            data-testid="testrun-analyze-ai"
            onClick={() =>
              useAiAssistantStore.getState().openWithPrompt(
                t('ai.analyzeRun', {
                  kind: outcome.kind ?? 'action',
                  runId: outcome.runId,
                  error: outcome.error ?? outcome.status,
                })
              )
            }
            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-blue-600 hover:bg-surface-muted dark:text-blue-400"
          >
            <Sparkles size={13} />
            {t('ai.analyzeButton')}
          </button>
        )}

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-80 rounded-lg border border-edge bg-surface p-3 shadow-lg">
          <p className="mb-1 text-xs font-semibold text-content-muted">{t('testrun.title')}</p>
          <label className="mb-2 block text-xs text-content-muted">
            {t('testrun.inputLabel')}
            <textarea
              value={inputJson}
              onChange={(e) => setInputJson(e.target.value)}
              rows={4}
              spellCheck={false}
              className="mt-1 w-full rounded border border-edge bg-surface p-2 font-mono text-xs text-content"
            />
          </label>
          {supportsDryRun && (
            <label className="mb-2 flex items-center gap-2 text-xs text-content-muted">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
              />
              {t('testrun.dryRun')}
            </label>
          )}
          {inputError && (
            <p className="mb-2 text-xs text-red-600 dark:text-red-400">{inputError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setOpen(false)}
              className="rounded px-2 py-1 text-xs text-content-muted hover:bg-surface-muted"
            >
              {t('common.cancel')}
            </button>
            <button
              onClick={() => void start()}
              disabled={running}
              className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('testrun.start')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
