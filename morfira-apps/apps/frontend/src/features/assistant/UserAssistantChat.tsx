import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus, Send } from 'lucide-react';

import { api, ApiClientError } from '../../lib/api-client.js';
import { aiErrorText } from '../elements/ai-budget.js';
import { useDataRollback, type DataChanges } from '../shared/use-data-rollback.js';
import AiMarkdown from '../shared/AiMarkdown.js';
import Belege from '../shared/Belege.js';
import type { Beleg, BelegLesung, BelegNichtLesbar } from '../shared/belege-typen.js';
import KiHinweis from '../shared/KiHinweis.js';

/** Evidence of a tool call, as the answer carries it (ADR 0100). */
interface ToolCall {
  name: string;
  view?: string;
  rows?: number;
  total?: number;
  error?: string;
  /** `run_action` (ADR 0253): name of the action and outcome. */
  action?: string;
  status?: string;
  confirmationRequired?: boolean;
}

/** Run and data balance of an answer that changed data (ADR 0253). */
interface LaufInfo {
  runId: number;
  dataChanges: DataChanges;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  calls?: ToolCall[];
  lauf?: LaufInfo;
  /** What the question read (ADR 0600): arguments and hit counts, read again on demand. */
  belege?: Beleg[];
  /** The run the evidence belongs to (`lauf` exists only with data changes). */
  belegeLauf?: number;
}

interface ChatResponse {
  reply: string;
  calls: ToolCall[];
  iterations: number;
  conversationId: number;
  runId?: number | null;
  dataChanges?: DataChanges;
  belege?: Beleg[];
}

interface StoredConversation {
  id: number;
  title: string;
  messages: ChatMessage[];
}

interface Props {
  appId: number;
  appSlug: string;
  /** The views of this app — for the follow-up question “was kann ich hier fragen?” (what can I ask here?). */
  viewCount: number;
  /** Actions of the pages that the assistant can run for this user (ADR 0253). */
  actionCount?: number;
}

/**
 * The chat of the user assistant (ADR 0101).
 *
 * Two things set it apart from the admin chat: It **substantiates** every answer — under each
 * assistant message it states which view was read, how many hits there were and a link to the
 * page on which the same data appears. And it resumes the last thread instead of starting
 * from scratch on every open; the thread lives server-side (migration 130, `kind`).
 *
 * Evidence is not decoration here: A sentence with a number sounds more authoritative than a table, and
 * a false claim in a data row is adopted by the model (measured in the spike). The
 * link back into the screen is the place where the user can verify it.
 */
export default function UserAssistantChat({ appId, appSlug, viewCount, actionCount = 0 }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const restored = useRef(false);
  // Undoing the data changes of a run — the same flow as in the admin chat, via the
  // user's route: only your own run, only with write permission (ADR 0253).
  const { rollback, rollingBack, rolledBack } = useDataRollback(
    (runId) => `/api/apps/${appId}/assistant/runs/${runId}/data-rollback`,
    (m) => setError(m || null)
  );

  // The most recently conducted thread of this app — it is resumed on first open.
  const { data: conversations } = useQuery({
    queryKey: ['assistant-conversations', appId],
    queryFn: () =>
      api.get<{ data: Array<{ id: number; title: string }> }>(
        `/api/apps/${appId}/assistant/conversations`
      ),
    select: (r) => r.data,
    staleTime: 30_000,
  });

  useEffect(() => {
    const latest = conversations?.[0];
    if (restored.current || !latest) return;
    restored.current = true;
    void (async () => {
      try {
        const r = await api.get<{ data: StoredConversation }>(
          `/api/apps/${appId}/assistant/conversations/${latest.id}`
        );
        setMessages(r.data.messages ?? []);
        setConversationId(r.data.id);
      } catch {
        // A thread that cannot be loaded must not block the chat — a new one simply begins.
        restored.current = true;
      }
    })();
  }, [conversations, appId]);

  useEffect(() => {
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });
  }, [messages, busy]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const next: ChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(next);
    setInput('');
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ data: ChatResponse }>(`/api/apps/${appId}/assistant/chat`, {
        messages: next.map((m) => ({ role: m.role, content: m.content })),
        ...(conversationId ? { conversationId } : {}),
      });
      const lauf =
        r.data.dataChanges && r.data.runId
          ? { runId: r.data.runId, dataChanges: r.data.dataChanges }
          : undefined;
      setMessages([
        ...next,
        {
          role: 'assistant',
          content: r.data.reply,
          calls: r.data.calls,
          ...(lauf ? { lauf } : {}),
          ...(r.data.belege && r.data.runId
            ? { belege: r.data.belege, belegeLauf: r.data.runId }
            : {}),
        },
      ]);
      setConversationId(r.data.conversationId);
      // The assistant changed data — the page behind it would otherwise show the old state. Which
      // elements are affected, the panel does not know; so have everything reload.
      if (lauf) void qc.invalidateQueries();
    } catch (err) {
      // The quota block (ADR 0183: the assistant's daily budget is a rule per
      // cost bearer) in the user's language, otherwise the server's message.
      setError(err instanceof ApiClientError ? aiErrorText(t, err) : t('userAssistant.failed'));
      setMessages(next);
    } finally {
      setBusy(false);
    }
  };

  const startNew = () => {
    setMessages([]);
    setConversationId(null);
    setError(null);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-gray-200 px-3 py-1.5 dark:border-gray-700">
        <span className="text-[11px] text-gray-400 dark:text-gray-500">
          {t('userAssistant.viewCount', { count: viewCount })}
          {actionCount > 0 && ` · ${t('userAssistant.actionCount', { count: actionCount })}`}
        </span>
        <button
          onClick={startNew}
          className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
        >
          <Plus className="h-3 w-3" />
          {t('userAssistant.newThread')}
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-auto px-3 py-3">
        {messages.length === 0 && (
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {t(actionCount > 0 ? 'userAssistant.emptyActions' : 'userAssistant.empty')}
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i}>
            <div className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={[
                  'min-w-0 max-w-[92%] rounded px-2.5 py-1.5 text-left text-xs',
                  m.role === 'user'
                    ? 'whitespace-pre-wrap bg-blue-600 text-white'
                    : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100',
                ].join(' ')}
              >
                {m.role === 'user' ? m.content : <AiMarkdown text={m.content} />}
              </div>
            </div>
            {m.role === 'assistant' && m.calls && m.calls.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {/* With evidence (ADR 0600) the bar below takes the place of the view lines;
                    answers from before keep their line. */}
                {m.calls
                  .filter((c) => c.view && !mitBelegen(m))
                  .map((c, k) => (
                    <li key={k} className="text-[11px] text-gray-500 dark:text-gray-400">
                      <span className="font-mono">{c.view}</span>
                      {c.error ? (
                        <span className="ml-1 text-amber-700 dark:text-amber-400">
                          {t('userAssistant.callFailed')}
                        </span>
                      ) : (
                        <>
                          <span className="ml-1">
                            {t('userAssistant.hits', { count: c.total ?? 0 })}
                          </span>
                          {c.view && (
                            <Link
                              to="/$appSlug/$pageSlug"
                              params={{ appSlug, pageSlug: c.view.split('.')[0] ?? '' }}
                              className="ml-1.5 text-blue-600 hover:underline dark:text-blue-400"
                            >
                              {t('userAssistant.openOriginal')}
                            </Link>
                          )}
                        </>
                      )}
                    </li>
                  ))}
                {m.calls
                  .filter((c) => c.name === 'run_action' && c.action)
                  .map((c, k) => (
                    <li
                      key={`a${k}`}
                      data-testid="user-assistant-action"
                      className="text-[11px] text-gray-500 dark:text-gray-400"
                    >
                      <span className="font-medium">{c.action}</span>{' '}
                      {c.confirmationRequired
                        ? t('userAssistant.actionWaiting')
                        : c.status === 'success'
                          ? t('userAssistant.actionDone')
                          : t('userAssistant.actionFailed')}
                    </li>
                  ))}
              </ul>
            )}
            {m.role === 'assistant' && conversationId !== null && mitBelegen(m) && (
              <Belege
                belege={m.belege!}
                juengste={i === messages.length - 1 && !busy}
                lade={(n) => belegLesen(appId, conversationId, m.belegeLauf!, n)}
                schluessel={['anwender-assistent', appId, conversationId, m.belegeLauf]}
              />
            )}
            {m.role === 'assistant' && m.lauf && (
              <div className="mt-1 space-y-1 text-[11px]" data-testid="user-assistant-data">
                <p className="text-gray-500 dark:text-gray-400">
                  <span className="font-medium">{t('ai.build.dataTitle')}: </span>
                  {t('ai.build.dataRecords', {
                    count: m.lauf.dataChanges.datensaetze,
                    tables: m.lauf.dataChanges.tabellen.map((x) => x.collection).join(', '),
                  })}
                </p>
                {rolledBack.has(m.lauf.runId) ? (
                  <p className="text-gray-400 dark:text-gray-500">{rolledBack.get(m.lauf.runId)}</p>
                ) : (
                  <button
                    data-testid="user-assistant-data-rollback"
                    onClick={() => void rollback(m.lauf!.runId)}
                    disabled={rollingBack !== null}
                    className="rounded border border-edge-strong px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-50 dark:text-gray-300 dark:hover:bg-gray-700"
                  >
                    {rollingBack === m.lauf.runId
                      ? t('ai.build.dataRollingBack')
                      : t('ai.build.dataRollback')}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <p className="text-xs text-gray-400 dark:text-gray-500">{t('userAssistant.thinking')}</p>
        )}
        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      </div>

      <div className="flex gap-2 border-t border-gray-200 px-3 py-2 dark:border-gray-700">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={t('userAssistant.placeholder')}
          disabled={busy}
          className="flex-1 rounded border border-gray-200 px-2 py-1.5 text-xs focus:ring-1 focus:ring-blue-400 focus:outline-none dark:border-gray-700 dark:bg-gray-900"
        />
        <button
          onClick={() => void send()}
          disabled={busy || !input.trim()}
          aria-label={t('userAssistant.send')}
          className="inline-flex h-8 w-8 items-center justify-center rounded bg-blue-600 text-white disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
      <KiHinweis className="px-3 pb-2" />
    </div>
  );
}

/** Does the answer carry evidence that can be read again (ADR 0600)? */
function mitBelegen(m: ChatMessage): boolean {
  return !!m.belege && m.belege.length > 0 && typeof m.belegeLauf === 'number';
}

/** Reads one piece of evidence again — in the own thread of this app, with today's permissions. */
function belegLesen(
  appId: number,
  conversationId: number,
  runId: number,
  n: number
): Promise<BelegLesung | BelegNichtLesbar> {
  return api
    .get<{
      data: BelegLesung | BelegNichtLesbar;
    }>(`/api/apps/${appId}/assistant/conversations/${conversationId}/belege/${runId}/${n}`)
    .then((r) => r.data);
}
