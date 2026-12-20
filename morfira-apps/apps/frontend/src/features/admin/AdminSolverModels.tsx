import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ClipboardCheck, Copy, Plus, Trash2 } from 'lucide-react';
import {
  buildSolverPrompt,
  checkSolverModel,
  solverEngines,
  solverModelStructureSchema,
  type SolverModelIssue,
  type SolverPromptTexts,
} from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { copyToClipboard } from '../../lib/clipboard.js';
import AdminPageShell from './AdminPageShell.js';
import BausteinAppWahl, { BausteinOhneApp } from './BausteinAppWahl.js';
import { useBausteinApp, type BausteinApp } from './baustein-app.js';
import { SOLVER_MODEL_TEMPLATES } from './solver/model-templates.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface SolverModelSummary {
  name: string;
  label: string;
  description: string | null;
  structure_hash: string;
  engine_default: string;
  time_budget_ms: number;
  seed: number;
  is_active: boolean;
}

interface SolverModelDetail extends SolverModelSummary {
  structure: unknown;
  value_example: unknown;
}

const EMPTY = SOLVER_MODEL_TEMPLATES[0]!.structure;

/**
 * The model workshop (ADR 0147).
 *
 * This is where the **structure** of an optimization model is created — which variables exist, which
 * constraints apply, what is maximized. The values come later at runtime, either from
 * a form, a variable or from a language model.
 *
 * Why the workshop is an administration page and not a page element: whoever can change the model
 * changes the constraints — that is, what may be computed at all. If it lived on
 * a user page, the promise “saved and checked” would be a dummy.
 *
 * The check runs **while typing**, not only on saving: `checkSolverModel` lives in
 * `@morfira/zod-schemas` and thus on both sides. Every finding names its location — an
 * “is invalid” without a place would leave the builder searching.
 */
export function AdminSolverModels() {
  const wahl = useBausteinApp();
  // A fresh state per app — an optimization model belongs to **one** app (ADR 0434).
  return <OptimierungsmodelleDerApp key={wahl.app?.id ?? 'ohne-app'} wahl={wahl} />;
}

function OptimierungsmodelleDerApp({ wahl }: { wahl: BausteinApp }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const appId = wahl.app?.id;

  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: '',
    label: '',
    description: '',
    structure: JSON.stringify(EMPTY, null, 2),
    engineDefault: 'greedy',
    timeBudgetMs: 10_000,
    seed: 42,
    isActive: true,
  });
  const [error, setError] = useState('');
  /** Feedback of copying — the helper reports **whether** it worked (rule 30a). */
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);

  const { data: list = [] } = useQuery({
    queryKey: ['solver-models', appId],
    queryFn: () =>
      api.get<{ data: SolverModelSummary[] }>(`/api/admin/apps/${appId}/solver-models`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const { data: detail } = useQuery({
    queryKey: ['solver-model', appId, selected],
    queryFn: () =>
      api.get<{ data: SolverModelDetail }>(`/api/admin/apps/${appId}/solver-models/${selected}`),
    select: (r) => r.data,
    enabled: appId !== undefined && selected !== null,
  });

  useEffect(() => {
    if (!detail) return;
    setDraft({
      name: detail.name,
      label: detail.label,
      description: detail.description ?? '',
      structure: JSON.stringify(detail.structure, null, 2),
      engineDefault: detail.engine_default,
      timeBudgetMs: detail.time_budget_ms,
      seed: detail.seed,
      isActive: detail.is_active,
    });
  }, [detail]);

  /**
   * Live finding. Three stages, so that the message fits the cause: unreadable JSON → form errors
   * from Zod → cross-reference findings. Whoever mixed the stages up would report “structure invalid”
   * where “line 12: unknown variable” is meant.
   */
  const issues: SolverModelIssue[] = useMemo(() => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft.structure || '{}');
    } catch {
      return [{ path: '(root)', code: 'invalid_shape', message: t('solverModels.badJson') }];
    }
    const shape = solverModelStructureSchema.safeParse(parsed);
    if (!shape.success) {
      return shape.error.issues.map((i) => ({
        path: i.path.join('.') || '(root)',
        code: 'invalid_shape' as const,
        message: i.message,
      }));
    }
    return checkSolverModel(shape.data).issues;
  }, [draft.structure, t]);

  /**
   * The prompt is built from the structure **currently in the editor**, not from the
   * stored one: whoever has just added a parameter wants to see it in the prompt before
   * saving. With an invalid structure there is none — a prompt for a broken model
   * would only mislead.
   */
  const prompt = useMemo(() => {
    if (issues.length > 0) return null;
    try {
      const parsed = solverModelStructureSchema.parse(JSON.parse(draft.structure));
      const texts = t('solverModels.promptTexts', { returnObjects: true }) as SolverPromptTexts;
      return buildSolverPrompt(parsed, texts);
    } catch {
      return null;
    }
  }, [draft.structure, issues.length, t]);

  const copyPrompt = async () => {
    if (!prompt) return;
    setCopied((await copyToClipboard(prompt.text)) ? 'ok' : 'fail');
  };

  const save = useMutation({
    mutationFn: () =>
      api.put(`/api/admin/apps/${appId}/solver-models/${draft.name}`, {
        label: draft.label,
        description: draft.description || undefined,
        structure: JSON.parse(draft.structure),
        engineDefault: draft.engineDefault,
        timeBudgetMs: draft.timeBudgetMs,
        seed: draft.seed,
        isActive: draft.isActive,
      }),
    onSuccess: () => {
      setError('');
      void qc.invalidateQueries({ queryKey: ['solver-models', appId] });
      void qc.invalidateQueries({ queryKey: ['solver-model', appId] });
      setSelected(draft.name);
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const del = useMutation({
    mutationFn: (name: string) => api.delete(`/api/admin/apps/${appId}/solver-models/${name}`),
    onSuccess: () => {
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['solver-models', appId] });
    },
  });

  const askDelete = async (name: string) => {
    const ok = await confirm({
      text: t('solverModels.confirmDelete'),
      confirmLabel: t('common.delete'),
    });
    if (ok) del.mutate(name);
  };

  const startNew = (structure: unknown) => {
    setSelected(null);
    setDraft({
      name: '',
      label: '',
      description: '',
      structure: JSON.stringify(structure, null, 2),
      engineDefault: 'greedy',
      timeBudgetMs: 10_000,
      seed: 42,
      isActive: true,
    });
    setError('');
  };

  const input =
    'w-full rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400';

  const canSave = issues.length === 0 && draft.name !== '' && draft.label !== '';

  return (
    <AdminPageShell
      scope="app"
      {...(wahl.app ? { appName: wahl.app.name } : {})}
      intro={t('solverModels.intro')}
      actions={<BausteinAppWahl wahl={wahl} />}
      width="full"
      fill
    >
      {!wahl.app ? (
        <BausteinOhneApp wahl={wahl} />
      ) : (
        <div className="flex h-full gap-4">
          {/* List + templates */}
          <div className="w-56 shrink-0 space-y-1 overflow-y-auto">
            <p className="px-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-content-faint">
              {t('solverModels.newFromTemplate')}
            </p>
            {SOLVER_MODEL_TEMPLATES.map((tpl) => (
              <button
                key={tpl.key}
                onClick={() => startNew(tpl.structure)}
                className="flex w-full items-center gap-1.5 rounded-lg border border-dashed border-edge-strong px-2 py-1.5 text-xs text-content-subtle hover:border-blue-400 hover:text-blue-600"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t(tpl.labelKey)}</span>
              </button>
            ))}

            <p className="px-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-content-faint">
              {t('solverModels.existing')}
            </p>
            {list.map((m) => (
              <button
                key={m.name}
                onClick={() => setSelected(m.name)}
                className={[
                  'block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm transition-colors',
                  selected === m.name
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                    : 'text-content-strong hover:bg-surface-muted',
                ].join(' ')}
              >
                <span className="block truncate font-medium">{m.label}</span>
                <span className="block truncate text-[11px] text-content-faint">
                  {m.is_active ? m.structure_hash.slice(0, 8) : t('solverModels.inactive')}
                </span>
              </button>
            ))}
          </div>

          {/* Editor */}
          <div className="min-w-0 flex-1 space-y-3 overflow-y-auto">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              {t('solverModels.structureHint')}
            </div>

            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('solverModels.name')}
                </span>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  disabled={selected !== null}
                  placeholder="schichtplan"
                  className={input}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('solverModels.label')}
                </span>
                <input
                  value={draft.label}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                  className={input}
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-content-muted">
                {t('solverModels.description')}
              </span>
              <input
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                className={input}
              />
            </label>

            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('solverModels.engineDefault')}
                </span>
                <select
                  value={draft.engineDefault}
                  onChange={(e) => setDraft({ ...draft, engineDefault: e.target.value })}
                  className={input}
                >
                  {solverEngines.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('solverModels.timeBudget')}
                </span>
                <input
                  type="number"
                  value={draft.timeBudgetMs}
                  onChange={(e) => setDraft({ ...draft, timeBudgetMs: Number(e.target.value) })}
                  className={input}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('solverModels.seed')}
                </span>
                <input
                  type="number"
                  value={draft.seed}
                  onChange={(e) => setDraft({ ...draft, seed: Number(e.target.value) })}
                  className={input}
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-content-muted">
                {t('solverModels.structure')}
              </span>
              <textarea
                value={draft.structure}
                onChange={(e) => setDraft({ ...draft, structure: e.target.value })}
                rows={18}
                spellCheck={false}
                className={`${input} font-mono text-xs`}
              />
            </label>

            {/* Findings — the actual work of this page */}
            {issues.length > 0 ? (
              <ul className="space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/30">
                {issues.map((iss, i) => (
                  <li key={`${iss.path}-${i}`} className="text-xs text-red-800 dark:text-red-300">
                    <code className="font-mono font-semibold">{iss.path}</code>
                    {' — '}
                    {t(`solverModels.issues.${iss.code}`, {
                      defaultValue: iss.message,
                      subject: iss.subject ?? '',
                    })}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                {t('solverModels.valid')}
              </p>
            )}

            {/* The generated prompt — the way an AI supplies the values (ADR 0149). */}
            {prompt && (
              <details className="rounded-lg border border-edge bg-surface-muted p-3">
                <summary className="cursor-pointer text-xs font-medium text-content-strong">
                  {t('solverModels.promptTitle')}
                </summary>
                <p className="mt-2 text-[11px] leading-relaxed text-content-muted">
                  {t('solverModels.promptHint')}
                </p>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded border border-edge bg-surface p-2 font-mono text-[11px] text-content">
                  {prompt.text}
                </pre>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={() => void copyPrompt()}
                    className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-xs text-content-strong hover:bg-surface"
                  >
                    {copied === 'ok' ? (
                      <ClipboardCheck className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {t('solverModels.copyPrompt')}
                  </button>
                  {copied === 'fail' && (
                    <span className="text-[11px] text-red-600 dark:text-red-400">
                      {t('solverModels.copyFailed')}
                    </span>
                  )}
                </div>
              </details>
            )}

            <div className="flex items-center gap-3 pb-4">
              <button
                onClick={() => save.mutate()}
                disabled={!canSave || save.isPending}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                {t('common.save')}
              </button>
              <label className="flex items-center gap-1.5 text-xs text-content-muted">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
                />
                {t('solverModels.active')}
              </label>
              {selected !== null && (
                <button
                  onClick={() => void askDelete(selected)}
                  className="ml-auto flex items-center gap-1 rounded-lg border border-edge px-2 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t('common.delete')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </AdminPageShell>
  );
}

export default AdminSolverModels;
