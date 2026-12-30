import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Trash2, ThumbsUp, ThumbsDown } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import { formatSchemaLosses, schemaLossOf } from '../../lib/schema-loss.js';
import { openSseStream } from '../../lib/sse-client.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { useAiAssistantStore } from '../../stores/ai-assistant-store.js';
import { useEditorStore } from '../page-editor/editor-store.js';
import { ModelSelect } from './ModelSelect.js';
import { useBestandteilNachId } from '../shared/use-bestandteil.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { useDataRollback, type DataChanges } from '../shared/use-data-rollback.js';
import { verbundeneKontenSatz } from '../shared/verbundene-konten-satz.js';
import AiMarkdown from '../shared/AiMarkdown.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface DiffBuckets {
  added: string[];
  removed: string[];
  changed: string[];
}
interface BuildDiff {
  pages: DiffBuckets;
  elements: { added: number; removed: number; changed: number };
  actions: DiffBuckets;
  collections: DiffBuckets;
  variables: DiffBuckets;
  reports: DiffBuckets;
  connectors: DiffBuckets;
  hasChanges: boolean;
}
/**
 * A finding of the build check that stayed open (ADR 0041). `message` is the server's English text
 * for the model; the person reads `messageKey` in their language (ADR 0591, AP9) — older answers
 * without a key show the text.
 */
interface BuildIssueInfo {
  message: string;
  page?: string;
  messageKey?: string;
  messageParams?: Record<string, string | number>;
}

/** Build extra info (N4/ADR 0086): diff, checkpoint for the revert, open items, usage. */
interface BuildInfo {
  diff?: BuildDiff;
  checkpoint?: { id: number; version: number };
  unresolvedIssues?: BuildIssueInfo[];
  usage?: { inputTokens: number; outputTokens: number };
  iterations?: number;
  /**
   * The run ended early (ADR 0119) — the reason as a key, the interface builds the sentence.
   * `budget_exhausted`: the AI quota blocked in the middle of the run (ADR 0181).
   * `output_limit`: the answers repeatedly ran into the output limit (ADR 0271).
   * `error`: a model call failed in the middle of the run (ADR 0409).
   */
  stopReason?: 'max_iterations' | 'budget_exhausted' | 'output_limit' | 'error';
  /** The answer is the assistant's summary from its final round (ADR 0389). */
  stopSummary?: boolean;
  /** On `error`: the message of the failed call. */
  stopError?: string;
  /** Identifier of the run log (ADR 0120) — it makes a run nameable. */
  runId?: number;
  /** Records touched by the run (ADR 0252) — only then is there anything to undo. */
  dataChanges?: DataChanges;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  build?: BuildInfo;
}

interface ConversationSummary {
  id: number;
  title: string;
  updatedAt: string;
}

/** Compact, localized summary of the added/changed objects (non-zero parts only). */
function summarizeDiff(d: BuildDiff, t: TFunction): string {
  const parts: string[] = [];
  const add = (n: number, noun: string) => {
    if (n > 0) parts.push(`+${n} ${t(noun, { count: n })}`);
  };
  add(d.pages.added.length, 'ai.build.pages');
  add(d.elements.added, 'ai.build.elements');
  add(d.actions.added.length, 'ai.build.actions');
  add(d.collections.added.length, 'ai.build.collections');
  const changed =
    d.pages.changed.length +
    d.elements.changed +
    d.actions.changed.length +
    d.collections.changed.length;
  if (changed > 0) parts.push(t('ai.build.changed', { count: changed }));
  return parts.join(' · ');
}

interface AiAgentChatProps {
  /** App context in which the builder agent builds (undefined = no app open). */
  appId?: number;
  /** Slug of the currently opened runtime page — travels along as UI context (ADR 0086). */
  pageSlug?: string;
}

const MODEL_KEY = 'morfira-ai-agent-model';

/**
 * The human's wording without the appended `[UI context: …]` line. Since the demo findings
 * the server no longer stores it; older threads still carry it.
 */
export function withoutUiContext(content: string): string {
  const cut = content.indexOf('\n\n[UI context:');
  return cut === -1 ? content : content.slice(0, cut);
}

/** The assistant's most recently chosen model; empty = instance default. */
function readStoredModel(): string {
  try {
    return localStorage.getItem(MODEL_KEY) ?? '';
  } catch {
    return '';
  }
}

function storeModel(value: string): void {
  try {
    if (value) localStorage.setItem(MODEL_KEY, value);
    else localStorage.removeItem(MODEL_KEY);
  } catch {
    // localStorage can be blocked (private mode) — the choice then applies only to this session.
  }
}

/**
 * Reusable chat core of the AI builder agent (ADR 0016): message list, input and
 * SSE streaming incl. live tool progress. Used by the LLM tab of the connections page (AdminLlm)
 * AND by the header slide-in (AiAssistantPanel) — the streaming logic thus lives in ONE place.
 * Since ADR 0086 the threads are persisted server-side (E2): the app's most recent thread is resumed
 * on opening, switching/new/deleting goes through the header bar.
 * The component layout fills the container's height (`flex-1`); the caller sets width/padding.
 */
export function AiAgentChat({ appId, pageSlug }: AiAgentChatProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  // Built-in part of Morfira (ADR 0450): the assistant reads and explains, but does not rebuild — the
  // hint up front says so, instead of letting the human fail on the tool's answer first.
  const bestandteil = useBestandteilNachId(appId);

  // With appId, app-owned LLM connections count too — without the scope the chat stayed blocked in an
  // app whose only connection is app-owned.
  const { data: status } = useQuery({
    queryKey: ['ai-status', appId ?? null],
    queryFn: () =>
      api.get<{ data: { configured: boolean } }>(
        `/api/admin/ai-agent/status${appId ? `?appId=${appId}` : ''}`
      ),
    select: (r) => r.data.configured,
  });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [input, setInput] = useState('');
  // The model applies per admin across page changes (demo finding L3): it used to jump back to
  // the default on every opening and had to be chosen anew per message.
  const [model, setModelState] = useState(readStoredModel);
  const setModel = (value: string) => {
    setModelState(value);
    storeModel(value);
  };
  const [error, setError] = useState('');
  /** What the jump back did with connected accounts (ADR 0442, N2) — per checkpoint. */
  const [revertHinweis, setRevertHinweis] = useState<Record<number, string>>({});
  const [streaming, setStreaming] = useState(false);
  // Live tool progress of the current build (streamed via /ai-agent/chat/stream).
  const [progress, setProgress] = useState<Array<{ name: string; ok?: boolean }>>([]);
  const [reverted, setReverted] = useState<Set<number>>(new Set());
  /** Verdicts per run (ADR 0121) — mirrored locally so that the thumb is set immediately. */
  const [ratings, setRatings] = useState<Map<number, 'up' | 'down'>>(new Map());
  /** The run for which the expectation is currently being asked (only on thumbs down). */
  const [ratingDraft, setRatingDraft] = useState<{ runId: number; text: string } | null>(null);
  // Undo the data changes of a run (ADR 0251/0252) — the same flow as in the
  // user chat (ADR 0253), only via the admin route.
  const {
    rollback: rollbackData,
    rollingBack,
    rolledBack: dataRolledBack,
    reset: resetDataRolledBack,
  } = useDataRollback((runId) => `/api/admin/ai-runs/${runId}/data-rollback`, setError);

  /**
   * Submit a verdict. The thumbs up goes out immediately; the thumbs down first opens the field
   * “erwartet hatte ich…” (what I had expected…) — that sentence is the actual result, a thumb alone only says
   * that something was wrong, not why.
   */
  const rate = async (runId: number, rating: 'up' | 'down', expectation?: string) => {
    setRatings((m) => new Map(m).set(runId, rating));
    try {
      await api.post(`/api/admin/ai-runs/${runId}/rating`, {
        rating,
        ...(expectation ? { expectation } : {}),
      });
    } catch {
      // A failed verdict must not disturb the thread — the thumb jumps back.
      setRatings((m) => {
        const next = new Map(m);
        next.delete(runId);
        return next;
      });
    }
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollDown = () =>
    queueMicrotask(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }));

  const qc = useQueryClient();

  // Threads of this admin in the current app scope (app-free = only app-free threads).
  const { data: conversations } = useQuery({
    queryKey: ['ai-conversations', appId ?? null],
    queryFn: () =>
      api.get<{ data: ConversationSummary[] }>(
        `/api/admin/ai-agent/conversations${appId ? `?appId=${appId}` : ''}`
      ),
    select: (r) => r.data,
  });

  // The scope for which a thread is loaded, and a run number per load (demo findings
  // L1/A13): if the answer of a load arrived only after an app switch (or after another
  // selection), it overwrote the cleared state with a thread from the old scope — the
  // selection showed “Neuer Chat” (new chat), but writing went into the foreign thread.
  const scopeRef = useRef<number | null>(appId ?? null);
  const loadSeqRef = useRef(0);

  const loadConversation = useCallback(
    async (id: number) => {
      const seq = ++loadSeqRef.current;
      const scope = scopeRef.current;
      const r = await api.get<{
        data: {
          id: number;
          messages: ChatMessage[];
          ratings?: Array<{ id: number; rating: 'up' | 'down' | null }>;
        };
      }>(`/api/admin/ai-agent/conversations/${id}`);
      if (seq !== loadSeqRef.current || scope !== scopeRef.current) return;
      setMessages(r.data.messages);
      setConversationId(r.data.id);
      // The verdicts come with the thread (ADR 0121) — otherwise after reloading it would not be visible
      // what has already been rated.
      setRatings(
        new Map(
          (r.data.ratings ?? [])
            .filter((x): x is { id: number; rating: 'up' | 'down' } => x.rating !== null)
            .map((x) => [x.id, x.rating])
        )
      );
      setError('');
      setReverted(new Set());
      resetDataRolledBack();
      queueMicrotask(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }));
    },
    [resetDataRolledBack]
  );

  const startNew = () => {
    loadSeqRef.current++;
    setMessages([]);
    setConversationId(null);
    setError('');
    setReverted(new Set());
    resetDataRolledBack();
  };

  // App switch = different thread scope: clear the state and pick up the most recent thread again.
  const resumedRef = useRef(false);
  useEffect(() => {
    scopeRef.current = appId ?? null;
    loadSeqRef.current++;
    resumedRef.current = false;
    setMessages([]);
    setConversationId(null);
  }, [appId]);

  // E2: the most recent thread survives reload/panel switch — resume it once on load.
  useEffect(() => {
    if (resumedRef.current || !conversations) return;
    resumedRef.current = true;
    const latest = conversations[0];
    if (latest && messages.length === 0 && !streaming) void loadConversation(latest.id);
  }, [conversations, messages.length, streaming, loadConversation]);

  const removeConversation = async () => {
    if (conversationId == null) return;
    await api.delete(`/api/admin/ai-agent/conversations/${conversationId}`);
    startNew();
    void qc.invalidateQueries({ queryKey: ['ai-conversations'] });
  };

  // Revert an AI build to its before checkpoint (N4) — uses the app-versions restore route.
  // If the way back costs values (the build created fields with data — ADR 0212), the chat asks
  // with the bill instead of silently aborting.
  const revert = useMutation({
    mutationFn: (vars: { appId: number; versionId: number; confirmLoss?: boolean }) =>
      api.post(`/api/admin/apps/${vars.appId}/versions/${vars.versionId}/restore`, {
        keepTitle: t('ai.build.revertKeepTitle'),
        ...(vars.confirmLoss ? { confirmLoss: true } : {}),
      }),
    onError: async (err, vars) => {
      const losses = schemaLossOf(err);
      if (!losses || vars.confirmLoss) {
        // Not a loss to confirm: the reason stands at the button (ADR 0642) — before, nothing happened.
        setRevertHinweis((h) => ({ ...h, [vars.versionId]: apiErrorLine(err, t) }));
        return;
      }
      const ok = await confirm({
        text: t('manageApps.versionRestoreLoss', { list: formatSchemaLosses(losses, t) }),
        confirmLabel: t('manageApps.versionRestoreLossConfirm'),
      });
      if (ok) revert.mutate({ ...vars, confirmLoss: true });
    },
    onMutate: (vars) =>
      setRevertHinweis((h) => {
        const rest = { ...h };
        delete rest[vars.versionId];
        return rest;
      }),
    onSuccess: (r, vars) => {
      setReverted((s) => new Set(s).add(vars.versionId));
      const satz = verbundeneKontenSatz(r, t);
      if (satz) setRevertHinweis((h) => ({ ...h, [vars.versionId]: satz }));
      // Like AppVersionsPanel: invalidate navigation/app queries → UI immediately at the before state.
      for (const key of [['app-nav'], ['apps'], ['admin-apps'], ['app-versions', vars.appId]]) {
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });

  // “Mit KI analysieren” (analyze with AI) entry points (ADR 0084) put a prepared message in the store.
  // It is taken over as an input SUGGESTION — it is sent only on click, never automatically.
  const pendingPrompt = useAiAssistantStore((s) => s.pendingPrompt);
  const clearPrompt = useAiAssistantStore((s) => s.clearPrompt);
  useEffect(() => {
    if (pendingPrompt !== null) {
      setInput(pendingPrompt);
      clearPrompt();
    }
  }, [pendingPrompt, clearPrompt]);

  // The controller lives in a ref so that the stop button can end the running stream.
  const abortRef = useRef<AbortController | null>(null);

  // UI context (ADR 0086): what is currently open — in the editor the page with the selected element
  // (read imperatively, no re-render on every editor keystroke), otherwise the runtime page.
  const buildContext = () => {
    // The diagnostic bundle wins (ADR 0146): whoever clicked “Mit KI analysieren” means this
    // page in this state — not what the editor currently has open.
    const diagnose = useAiAssistantStore.getState().pendingDiagnostics;
    const editor = useEditorStore.getState();
    if (window.location.pathname.includes('/page-builder') && editor.pageSlug) {
      const el =
        editor.selectedElementId != null
          ? editor.elements.find((e) => e.id === editor.selectedElementId)
          : undefined;
      return {
        pageSlug: editor.pageSlug,
        ...(el
          ? { selectedElement: { id: el.id, type: el.element_type, ref: el.ref_name ?? null } }
          : {}),
        ...(diagnose ? { diagnostics: diagnose } : {}),
      };
    }
    if (diagnose) return { ...(pageSlug ? { pageSlug } : {}), diagnostics: diagnose };
    return pageSlug ? { pageSlug } : undefined;
  };

  const send = async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setError('');
    const next: ChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setInput('');
    setProgress([]);
    setStreaming(true);
    scrollDown();
    const token = useAuthStore.getState().token ?? '';
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const context = buildContext();
    try {
      await openSseStream(
        '/api/admin/ai-agent/chat/stream',
        token,
        (msg) => {
          const d = msg.data as {
            type?: string;
            name?: string;
            ok?: boolean;
            done?: boolean;
            reply?: string;
            error?: string;
            diff?: BuildDiff;
            checkpoint?: { id: number; version: number };
            unresolvedIssues?: BuildIssueInfo[];
            usage?: { inputTokens: number; outputTokens: number };
            iterations?: number;
            stopReason?: 'max_iterations' | 'budget_exhausted' | 'output_limit' | 'error';
            stopSummary?: boolean;
            stopError?: string;
            runId?: number;
            dataChanges?: DataChanges;
            conversationId?: number;
          };
          if (d.error) {
            setError(d.error);
          } else if (d.done) {
            const build: BuildInfo = {};
            if (d.diff) build.diff = d.diff;
            if (d.checkpoint) build.checkpoint = d.checkpoint;
            if (d.unresolvedIssues?.length) build.unresolvedIssues = d.unresolvedIssues;
            if (d.usage) {
              build.usage = d.usage;
              if (d.iterations) build.iterations = d.iterations;
            }
            if (d.stopReason) build.stopReason = d.stopReason;
            if (d.stopSummary) build.stopSummary = true;
            if (d.stopError) build.stopError = d.stopError;
            if (d.runId) build.runId = d.runId;
            if (d.dataChanges) build.dataChanges = d.dataChanges;
            const hasBuild =
              build.diff ||
              build.checkpoint ||
              build.unresolvedIssues ||
              build.usage ||
              build.stopReason ||
              build.runId ||
              build.dataChanges;
            setMessages((m) => [
              ...m,
              { role: 'assistant', content: d.reply ?? '', ...(hasBuild ? { build } : {}) },
            ]);
            if (d.conversationId !== undefined) setConversationId(d.conversationId);
            void qc.invalidateQueries({ queryKey: ['ai-conversations'] });
            // If the run built something, reload right away as after discarding: otherwise a new page would be missing
            // from the menu until someone reloaded the page — although the assistant says it is there.
            if (d.diff?.hasChanges) {
              for (const key of [['app-nav'], ['apps'], ['admin-apps']]) {
                void qc.invalidateQueries({ queryKey: key });
              }
            }
            setProgress([]);
            scrollDown();
          } else if (d.type === 'tool') {
            setProgress((p) => [...p, { name: d.name ?? '?' }]);
            scrollDown();
          } else if (d.type === 'tool_result') {
            setProgress((p) => {
              const real = p.map((s) => s.name).lastIndexOf(d.name ?? '?');
              return real === -1
                ? p
                : p.map((s, i) => (i === real ? { ...s, ok: d.ok ?? false } : s));
            });
          }
        },
        ctrl.signal,
        {
          method: 'POST',
          // The request schema cuts off at 50 messages — a long chat sends the last 50
          // instead of running into a 400 (the full history is held by the server thread, ADR 0086).
          body: JSON.stringify({
            ...(appId ? { appId } : {}),
            messages: next.slice(-50),
            ...(conversationId != null ? { conversationId } : {}),
            ...(model ? { model } : {}),
            ...(context ? { context } : {}),
          }),
        }
      );
    } catch (err) {
      if (ctrl.signal.aborted) {
        // Ended by the stop button: not an error. A build that has already been started runs to
        // completion server-side — the note says so honestly, instead of claiming an abort.
        setMessages((m) => [...m, { role: 'assistant', content: t('ai.stopped') }]);
      } else {
        setError(apiErrorLine(err, t));
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      // Consumed: the bundle belongs to **this** question. If it stayed around, it would attach to the
      // next one — and then describe a state from earlier.
      useAiAssistantStore.getState().clearDiagnostics();
    }
  };

  return (
    <div className="flex flex-1 flex-col min-h-0">
      {status === false && (
        <div className="mb-4 px-3 py-2 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs rounded-lg border border-amber-100">
          {t('ai.notConfigured')}
        </div>
      )}

      {/* Header bar: choose/new/delete thread + model for this chat (ADR 0086). */}
      <div className="mb-2 flex items-center gap-2">
        <select
          data-testid="ai-agent-conversations"
          value={conversationId ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) startNew();
            else void loadConversation(Number(v));
          }}
          className="min-w-0 flex-1 rounded border border-edge-strong bg-surface px-2 py-1 text-xs text-content"
        >
          <option value="">{t('ai.newConversation')}</option>
          {(conversations ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.title || t('ai.untitled')}
            </option>
          ))}
        </select>
        {conversationId != null && (
          <button
            data-testid="ai-agent-delete-conversation"
            onClick={() => void removeConversation()}
            title={t('ai.deleteConversation')}
            aria-label={t('ai.deleteConversation')}
            className="shrink-0 rounded p-1 text-content-faint hover:bg-surface-muted hover:text-content-muted"
          >
            <Trash2 size={13} />
          </button>
        )}
        <div className="w-44 shrink-0">
          <ModelSelect
            value={model}
            onChange={setModel}
            purpose="builder"
            {...(appId ? { appId } : {})}
          />
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-3 mb-3 min-h-[200px]">
        {bestandteil && (
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-content-muted">
            {t('bestandteil.assistent', { name: bestandteil.name })}
          </p>
        )}
        {messages.length === 0 && (
          <p className="text-sm text-content-faint text-center py-8">{t('ai.empty')}</p>
        )}
        {messages.map((m, i) => {
          const build = m.role === 'assistant' ? m.build : undefined;
          const cp = build?.checkpoint;
          const showBuild =
            build &&
            (build.diff?.hasChanges ||
              build.unresolvedIssues?.length ||
              cp ||
              build.dataChanges ||
              build.usage ||
              build.stopReason);
          return (
            <div key={i}>
              <div className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={[
                    'min-w-0 max-w-[85%] px-3 py-2 rounded-lg text-sm',
                    m.role === 'user'
                      ? 'whitespace-pre-wrap bg-blue-600 text-white'
                      : 'bg-surface-muted text-content',
                  ].join(' ')}
                >
                  {m.role === 'user' && !build?.stopReason ? (
                    withoutUiContext(m.content)
                  ) : (
                    <AiMarkdown
                      text={
                        build?.stopReason === 'max_iterations'
                          ? build.stopSummary
                            ? `${t('ai.build.stoppedMaxSteps')}\n\n${m.content}`
                            : t('ai.build.stoppedMaxSteps')
                          : build?.stopReason === 'budget_exhausted'
                            ? t('ai.build.stoppedBudget')
                            : build?.stopReason === 'output_limit'
                              ? t('ai.build.stoppedOutputLimit')
                              : build?.stopReason === 'error'
                                ? t('ai.build.stoppedError', { grund: build.stopError ?? '' })
                                : m.content
                      }
                    />
                  )}
                </div>
              </div>
              {showBuild && (
                <div className="mt-1 flex justify-start">
                  <div
                    data-testid="ai-agent-build"
                    className="max-w-[85%] w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs space-y-1.5"
                  >
                    {build?.diff?.hasChanges && (
                      <p className="text-content-muted">
                        <span className="font-medium">{t('ai.build.title')}: </span>
                        {summarizeDiff(build.diff, t)}
                      </p>
                    )}
                    {build?.dataChanges && (
                      <p data-testid="ai-agent-data" className="text-content-muted">
                        <span className="font-medium">{t('ai.build.dataTitle')}: </span>
                        {t('ai.build.dataRecords', {
                          count: build.dataChanges.datensaetze,
                          tables: build.dataChanges.tabellen.map((x) => x.collection).join(', '),
                        })}
                      </p>
                    )}
                    {build?.stopReason === 'max_iterations' && (
                      <p className="text-amber-600 dark:text-amber-400">
                        {t('ai.build.stoppedHint')}
                      </p>
                    )}
                    {build?.stopReason === 'budget_exhausted' && (
                      <p className="text-amber-600 dark:text-amber-400">
                        {t('ai.build.stoppedBudgetHint')}
                      </p>
                    )}
                    {build?.stopReason === 'output_limit' && (
                      <p className="text-amber-600 dark:text-amber-400">
                        {t('ai.build.stoppedOutputLimitHint')}
                      </p>
                    )}
                    {build?.stopReason === 'error' && (
                      <p className="text-amber-600 dark:text-amber-400">
                        {t('ai.build.stoppedErrorHint')}
                      </p>
                    )}
                    {build?.unresolvedIssues && build.unresolvedIssues.length > 0 && (
                      <div className="text-amber-600 dark:text-amber-400">
                        <p className="font-medium">{t('ai.build.issues')}</p>
                        <ul className="list-disc pl-4">
                          {build.unresolvedIssues.map((iss, k) => {
                            const text = iss.messageKey
                              ? t(iss.messageKey, { ...iss.messageParams })
                              : iss.message;
                            return (
                              <li key={k}>
                                {iss.messageKey && iss.page
                                  ? t('ai.build.issueOnPage', { page: iss.page, text })
                                  : text}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    {build?.usage && (
                      <p data-testid="ai-agent-usage" className="text-content-faint">
                        {t('ai.build.usage', {
                          input: build.usage.inputTokens,
                          output: build.usage.outputTokens,
                        })}
                      </p>
                    )}
                    {build?.runId !== undefined && (
                      <div data-testid="ai-agent-run" className="flex items-center gap-2">
                        <span className="text-content-faint">
                          {t('ai.build.runId', { id: build.runId })}
                        </span>
                        <span className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={t('ai.build.rateUp')}
                            title={t('ai.build.rateUp')}
                            onClick={() => void rate(build.runId as number, 'up')}
                            className={[
                              'rounded p-0.5 transition-colors hover:bg-surface-muted',
                              ratings.get(build.runId) === 'up'
                                ? 'text-green-600 dark:text-green-400'
                                : 'text-content-faint',
                            ].join(' ')}
                          >
                            <ThumbsUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t('ai.build.rateDown')}
                            title={t('ai.build.rateDown')}
                            onClick={() =>
                              setRatingDraft({ runId: build.runId as number, text: '' })
                            }
                            className={[
                              'rounded p-0.5 transition-colors hover:bg-surface-muted',
                              ratings.get(build.runId) === 'down'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-content-faint',
                            ].join(' ')}
                          >
                            <ThumbsDown className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      </div>
                    )}
                    {ratingDraft?.runId === build?.runId && ratingDraft && (
                      <div className="space-y-1">
                        <label className="block text-content-muted" htmlFor="ai-rating-expectation">
                          {t('ai.build.expectationLabel')}
                        </label>
                        <textarea
                          id="ai-rating-expectation"
                          autoFocus
                          rows={2}
                          value={ratingDraft.text}
                          onChange={(e) =>
                            setRatingDraft({ runId: ratingDraft.runId, text: e.target.value })
                          }
                          placeholder={t('ai.build.expectationPlaceholder')}
                          className="w-full rounded border border-edge bg-surface px-2 py-1 text-xs text-content focus:outline-none focus:ring-1 focus:ring-blue-400"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void rate(ratingDraft.runId, 'down', ratingDraft.text.trim());
                              setRatingDraft(null);
                            }}
                            className="rounded bg-blue-600 px-2 py-0.5 text-white transition-colors hover:bg-blue-700"
                          >
                            {t('common.save')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRatingDraft(null)}
                            className="text-content-faint hover:text-content"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      </div>
                    )}
                    {build?.dataChanges &&
                      build.runId !== undefined &&
                      (dataRolledBack.has(build.runId) ? (
                        <p className="text-content-faint">{dataRolledBack.get(build.runId)}</p>
                      ) : (
                        <button
                          data-testid="ai-agent-data-rollback"
                          onClick={() => void rollbackData(build.runId as number)}
                          disabled={rollingBack !== null}
                          className="mr-2 px-2 py-1 rounded border border-edge-strong text-content-muted hover:bg-surface-muted disabled:opacity-50"
                        >
                          {rollingBack === build.runId
                            ? t('ai.build.dataRollingBack')
                            : t('ai.build.dataRollback')}
                        </button>
                      ))}
                    {cp &&
                      appId !== undefined &&
                      (reverted.has(cp.id) ? (
                        <p className="text-content-faint">
                          {t('ai.build.reverted')}
                          {revertHinweis[cp.id] ? ` ${revertHinweis[cp.id]}` : ''}
                        </p>
                      ) : (
                        <>
                          <button
                            data-testid="ai-agent-revert"
                            onClick={() => revert.mutate({ appId, versionId: cp.id })}
                            disabled={revert.isPending}
                            className="px-2 py-1 rounded border border-edge-strong text-content-muted hover:bg-surface-muted disabled:opacity-50"
                          >
                            {revert.isPending ? t('ai.build.reverting') : t('ai.build.revert')}
                          </button>
                          {revertHinweis[cp.id] && (
                            <p role="alert" className="mt-1 text-red-600 dark:text-red-400">
                              {revertHinweis[cp.id]}
                            </p>
                          )}
                        </>
                      ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {streaming && (
          <div data-testid="ai-agent-progress" className="text-xs text-content-faint space-y-1">
            <p>{t('ai.thinking')}</p>
            {progress.map((s, i) => (
              <div key={i} data-testid="ai-agent-step" className="flex items-center gap-2">
                <span>{s.ok === undefined ? '⏳' : s.ok ? '✓' : '✗'}</span>
                <span>{t(`ai.tools.${s.name}`, { defaultValue: s.name })}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <p className="mb-2 text-xs text-red-500 dark:text-red-400">{error}</p>}

      <div className="flex gap-2">
        <textarea
          data-testid="ai-agent-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          rows={2}
          placeholder={t('ai.placeholder')}
          disabled={status === false}
          className="flex-1 px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none disabled:bg-surface-sunken"
        />
        {streaming ? (
          <button
            data-testid="ai-agent-stop"
            onClick={() => abortRef.current?.abort()}
            className="px-4 py-2 border border-edge-strong text-content-muted text-sm rounded-lg hover:bg-surface-muted self-end"
          >
            {t('ai.stop')}
          </button>
        ) : (
          <button
            data-testid="ai-agent-send"
            onClick={send}
            disabled={!input.trim() || status === false}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 self-end"
          >
            {t('ai.send')}
          </button>
        )}
      </div>
    </div>
  );
}
