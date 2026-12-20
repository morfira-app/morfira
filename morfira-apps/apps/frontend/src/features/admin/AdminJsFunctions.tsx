import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Play, Plus, Trash2 } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AdminPageShell from './AdminPageShell.js';
import BausteinAppWahl, { BausteinOhneApp } from './BausteinAppWahl.js';
import { useBausteinApp, type BausteinApp } from './baustein-app.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface JsFunctionSummary {
  name: string;
  description: string | null;
  code_hash: string;
  timeout_ms: number;
  is_active: boolean;
  updated_at: string;
  updated_by: string | null;
}

interface JsFunctionDetail extends JsFunctionSummary {
  code: string;
  input_example: unknown;
}

interface RunResult {
  ok: boolean;
  value?: unknown;
  error?: string;
  durationMs: number;
  codeHash: string;
}

const VORLAGE = `function transform(input) {
  // Deterministisch rechnen: kein Netz, kein Dateisystem, keine Uhr, kein Zufall.
  // Date.now() liefert 0 und Math.random() liefert 0.5 — bewusst eingefroren.
  return { ergebnis: input.a + input.b };
}`;

/**
 * Administration of the stored calculation rules (ADR 0068).
 *
 * This page is the **checkpoint**: the code an LLM generated lands here, a human sees it here, it
 * runs here as a test against a sample input — and only after that does an action run it. The test
 * run deliberately goes against the **stored** version, not against the editor content: otherwise
 * one would check something other than what runs later.
 *
 * A calculation rule belongs to **one** app; which one is visible in the tab header and in the
 * address (`?app=`, ADR 0434) — the “Bausteine” bundle itself sits on the instance level.
 */
export function AdminJsFunctions() {
  const wahl = useBausteinApp();
  // A fresh state per app: selection, draft and test result belong to the app, not to the tab.
  return <RechenvorschriftenDerApp key={wahl.app?.id ?? 'ohne-app'} wahl={wahl} />;
}

function RechenvorschriftenDerApp({ wahl }: { wahl: BausteinApp }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const appId = wahl.app?.id;

  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    name: '',
    description: '',
    code: VORLAGE,
    example: '{}',
    timeoutMs: 1000,
    isActive: true,
  });
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [error, setError] = useState('');

  const { data: list = [] } = useQuery({
    queryKey: ['js-functions', appId],
    queryFn: () => api.get<{ data: JsFunctionSummary[] }>(`/api/admin/apps/${appId}/js-functions`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const { data: detail } = useQuery({
    queryKey: ['js-function', appId, selected],
    queryFn: () =>
      api.get<{ data: JsFunctionDetail }>(`/api/admin/apps/${appId}/js-functions/${selected}`),
    select: (r) => r.data,
    enabled: appId !== undefined && selected !== null,
  });

  useEffect(() => {
    if (!detail) return;
    setDraft({
      name: detail.name,
      description: detail.description ?? '',
      code: detail.code,
      example: JSON.stringify(detail.input_example ?? {}, null, 2),
      timeoutMs: detail.timeout_ms,
      isActive: detail.is_active,
    });
    setRunResult(null);
  }, [detail]);

  const save = useMutation({
    mutationFn: () => {
      let inputExample: unknown;
      try {
        inputExample = JSON.parse(draft.example || '{}');
      } catch {
        throw new Error(t('jsFunctions.badExample'));
      }
      return api.put(`/api/admin/apps/${appId}/js-functions/${draft.name}`, {
        description: draft.description || null,
        code: draft.code,
        inputExample,
        timeoutMs: draft.timeoutMs,
        isActive: draft.isActive,
      });
    },
    onSuccess: () => {
      setError('');
      void qc.invalidateQueries({ queryKey: ['js-functions', appId] });
      void qc.invalidateQueries({ queryKey: ['js-function', appId] });
      setSelected(draft.name);
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const run = useMutation({
    mutationFn: () => {
      let input: unknown;
      try {
        input = JSON.parse(draft.example || '{}');
      } catch {
        throw new Error(t('jsFunctions.badExample'));
      }
      return api.post<{ data: RunResult }>(
        `/api/admin/apps/${appId}/js-functions/${selected}/run`,
        { input }
      );
    },
    onSuccess: (r) => {
      setError('');
      setRunResult(r.data);
    },
    onError: (e) => setError(apiErrorLine(e, t)),
  });

  const del = useMutation({
    mutationFn: (name: string) => api.delete(`/api/admin/apps/${appId}/js-functions/${name}`),
    onSuccess: () => {
      setSelected(null);
      void qc.invalidateQueries({ queryKey: ['js-functions', appId] });
    },
  });

  const askDelete = async (name: string) => {
    const ok = await confirm({
      text: t('jsFunctions.confirmDelete'),
      confirmLabel: t('common.delete'),
    });
    if (ok) del.mutate(name);
  };

  const input =
    'w-full rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400';

  return (
    <AdminPageShell
      scope="app"
      {...(wahl.app ? { appName: wahl.app.name } : {})}
      intro={t('jsFunctions.intro')}
      actions={<BausteinAppWahl wahl={wahl} />}
      width="full"
      fill
    >
      {!wahl.app ? (
        <BausteinOhneApp wahl={wahl} />
      ) : (
        <div className="flex h-full gap-4">
          {/* List */}
          <div className="w-56 shrink-0 space-y-1 overflow-y-auto">
            <button
              onClick={() => {
                setSelected(null);
                setDraft({
                  name: '',
                  description: '',
                  code: VORLAGE,
                  example: '{}',
                  timeoutMs: 1000,
                  isActive: true,
                });
                setRunResult(null);
              }}
              className="flex w-full items-center gap-1.5 rounded-lg border border-dashed border-edge-strong px-2 py-1.5 text-xs text-content-subtle hover:border-blue-400 hover:text-blue-600"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('jsFunctions.new')}
            </button>
            {list.map((fn) => (
              <button
                key={fn.name}
                onClick={() => setSelected(fn.name)}
                className={[
                  'block w-full truncate rounded-lg px-2 py-1.5 text-left text-sm transition-colors',
                  selected === fn.name
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                    : 'text-content-strong hover:bg-surface-muted',
                ].join(' ')}
              >
                <span className="block truncate font-medium">{fn.name}</span>
                <span className="block truncate text-[11px] text-content-faint">
                  {fn.is_active ? fn.code_hash.slice(0, 8) : t('jsFunctions.inactive')}
                </span>
              </button>
            ))}
          </div>

          {/* Editor */}
          <div className="min-w-0 flex-1 space-y-3 overflow-y-auto">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              {t('jsFunctions.reviewHint')}
            </div>

            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('jsFunctions.name')}
                </span>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  disabled={selected !== null}
                  placeholder="staffelrabatt"
                  className={input}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-content-muted">
                  {t('jsFunctions.timeout')}
                </span>
                <input
                  type="number"
                  value={draft.timeoutMs}
                  onChange={(e) => setDraft({ ...draft, timeoutMs: Number(e.target.value) })}
                  className={input}
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-content-muted">
                {t('jsFunctions.description')}
              </span>
              <input
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                className={input}
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-content-muted">
                {t('jsFunctions.code')}
              </span>
              <textarea
                rows={14}
                value={draft.code}
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                spellCheck={false}
                className={`${input} font-mono text-xs`}
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-content-muted">
                {t('jsFunctions.example')}
              </span>
              <textarea
                rows={4}
                value={draft.example}
                onChange={(e) => setDraft({ ...draft, example: e.target.value })}
                spellCheck={false}
                className={`${input} font-mono text-xs`}
              />
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => save.mutate()}
                disabled={!draft.name.trim() || save.isPending}
                className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {save.isPending ? t('common.saving') : t('common.save')}
              </button>
              <button
                onClick={() => run.mutate()}
                disabled={selected === null || run.isPending}
                title={selected === null ? t('jsFunctions.saveFirst') : ''}
                className="inline-flex items-center gap-1.5 rounded border border-edge px-3 py-1.5 text-xs font-medium text-content-strong hover:border-blue-400 hover:text-blue-600 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {t('jsFunctions.test')}
              </button>
              <label className="flex items-center gap-1.5 text-xs text-content-muted">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
                  className="rounded border-edge-strong text-blue-600 focus:ring-blue-400"
                />
                {t('jsFunctions.active')}
              </label>
              {selected && (
                <button
                  onClick={() => void askDelete(selected)}
                  className="ml-auto inline-flex items-center gap-1 text-xs text-red-600 hover:underline dark:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t('common.delete')}
                </button>
              )}
            </div>

            {runResult && (
              <div
                className={[
                  'rounded-lg border p-3 text-xs',
                  runResult.ok
                    ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900/60 dark:bg-emerald-950/30'
                    : 'border-red-200 bg-red-50 dark:border-red-900/60 dark:bg-red-950/30',
                ].join(' ')}
              >
                <p className="font-medium text-content">
                  {runResult.ok ? t('jsFunctions.resultOk') : t('jsFunctions.resultError')} ·{' '}
                  {runResult.durationMs} ms · {runResult.codeHash.slice(0, 8)}
                </p>
                <pre className="mt-1 overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-content-strong">
                  {runResult.ok ? JSON.stringify(runResult.value, null, 2) : runResult.error}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </AdminPageShell>
  );
}
