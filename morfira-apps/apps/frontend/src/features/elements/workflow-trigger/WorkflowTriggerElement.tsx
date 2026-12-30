import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveTokens } from '@morfira/token-resolver';
import { startBezug, vorgabeWert } from './start-bezug.js';
import { api } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import { workflowStatusClass } from '../workflow/workflow-status-style.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useAkzent } from '../akzent.js';

interface PayloadField {
  key: string;
  label?: string;
  placeholder?: string;
  /** Prefill; may carry ${…} tokens — resolved in the browser against the page context at start
   *  (ADR 0185; the template stays visible in the input field). */
  defaultValue?: string;
}

interface WorkflowTriggerConfig {
  workflowId?: number;
  label?: string;
  description?: string;
  buttonLabel?: string;
  confirm?: boolean;
  confirmText?: string;
  payloadFields?: PayloadField[];
  /** Record reference of the run (ADR 0417): table of this app and key (token template). */
  subjectCollection?: string;
  subjectKey?: string;
  pollStatus?: boolean;
  /** Read-only page (ADR 0335): the button starts nothing. */
  readOnly?: boolean;
}

interface RunResult {
  runId: number;
  status: string;
  error?: string;
}

const POLL_INTERVAL_MS = 2000;
const POLL_MAX_MS = 60000;
const TERMINAL = new Set(['success', 'completed', 'error', 'failed', 'aborted']);

/**
 * Starts a workflow directly from the page via `POST /api/apps/:appId/workflows/:id/run`
 * (RBAC editor). Optional payload form + page params travel as initialVars — as values: only the
 * `defaultValue` templates are resolved by the browser beforehand, the server resolves nothing
 * (ADR 0185). The response names only `runId`/`status`/`error`. With `pollStatus` the run status
 * is queried every 2s (max. 60s) via `GET /workflow-runs/:runId`.
 */
export default function WorkflowTriggerElement({ element, appId }: ElementProps) {
  const akzent = useAkzent();
  // The card of its own — from look generation 2 from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const { t } = useTranslation();
  const confirm = useConfirm();
  const config = element.config as unknown as WorkflowTriggerConfig;
  const ctx = usePageContext();
  // The default values of the start fields follow the page (selected row, inputs) — redraw as soon
  // as a page value changes.
  usePageValuesVersion();

  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Stop any in-flight polling when the element unmounts.
  useEffect(
    () => () => {
      if (pollRef.current) clearInterval(pollRef.current);
    },
    []
  );

  const pollRun = (runId: number) => {
    const start = Date.now();
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(() => {
      void (async () => {
        try {
          const res = await api.get<{ data: RunResult & { status: string } }>(
            `/api/apps/${appId}/workflow-runs/${runId}`
          );
          setStatus(res.data.status);
          if (TERMINAL.has(res.data.status) || Date.now() - start > POLL_MAX_MS) {
            if (pollRef.current) clearInterval(pollRef.current);
            setRunning(false);
          }
        } catch {
          if (pollRef.current) clearInterval(pollRef.current);
          setRunning(false);
        }
      })();
    }, POLL_INTERVAL_MS);
  };

  const start = async () => {
    if (!config.workflowId) return;
    if (config.confirm !== false) {
      const ok = await confirm({
        text: config.confirmText || t('element.workflowTrigger.confirmDefault'),
      });
      if (!ok) return;
    }
    setRunning(true);
    setError(null);
    setStatus('running');
    try {
      const tree = ctx.getTree();
      // ADR 0185: untouched fields fall back to their `defaultValue` — an admin's template, which
      // is resolved **here** exactly once (the page context lives in the browser, as with the
      // council question, ADR 0184). Typed values and URL parameters travel unchanged: the server
      // takes them as text, a typed `${app.X}` stays literal.
      const payloadVars: Record<string, string> = { ...fieldValues };
      for (const field of config.payloadFields ?? []) {
        if (payloadVars[field.key] === undefined && field.defaultValue !== undefined) {
          payloadVars[field.key] = vorgabeWert(field.defaultValue, (v) => resolveTokens(v, tree));
        }
      }
      const res = await api.post<{ data: RunResult }>(
        `/api/apps/${appId}/workflows/${config.workflowId}/run`,
        {
          params: tree.params,
          vars: payloadVars,
          ...startBezug(config.subjectCollection, config.subjectKey, (v) => resolveTokens(v, tree)),
        }
      );
      setStatus(res.data.status);
      if (config.pollStatus && !TERMINAL.has(res.data.status)) {
        pollRun(res.data.runId);
      } else {
        setRunning(false);
      }
    } catch (err) {
      setError(apiErrorLine(err, t));
      setStatus('error');
      setRunning(false);
    }
  };

  if (!config.workflowId) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
        {t('element.workflowTrigger.noWorkflow')}
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-3 ${karte.flaeche} p-4`} {...karte.attribut}>
      {config.label && (
        <h3 className={karte.titel('text-sm font-semibold text-gray-700 dark:text-gray-200')}>
          {config.label}
        </h3>
      )}
      {config.description && (
        <p className="text-xs text-gray-500 dark:text-gray-400">{config.description}</p>
      )}

      {config.payloadFields && config.payloadFields.length > 0 && (
        <div className="flex flex-col gap-2">
          {config.payloadFields.map((field) => (
            <label key={field.key} className="flex flex-col gap-1">
              <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
                {field.label || field.key}
              </span>
              <input
                type="text"
                value={
                  fieldValues[field.key] ??
                  vorgabeWert(field.defaultValue, (v) => resolveTokens(v, ctx.getTree()))
                }
                placeholder={field.placeholder}
                onChange={(e) =>
                  setFieldValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                }
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          onClick={() => void start()}
          disabled={running || config.readOnly === true}
          title={config.readOnly ? t('element.readOnly') : undefined}
          className={`px-3 py-2 text-sm rounded-lg disabled:opacity-50 transition-colors ${akzent('knopf')}`}
        >
          {running
            ? t('element.workflowTrigger.running')
            : config.buttonLabel || t('element.workflowTrigger.start')}
        </button>
        {status && (
          <span
            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${workflowStatusClass(status)}`}
          >
            {status}
          </span>
        )}
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
