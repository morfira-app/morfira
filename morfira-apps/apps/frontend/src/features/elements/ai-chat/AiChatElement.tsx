import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { resolveTokens } from '@morfira/token-resolver';
import { ApiClientError } from '../../../lib/api-client.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import { ansichtKopf } from '../../../stores/ansicht-store.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import type { ElementProps } from '../registry.js';
import { trimChatHistory } from './chat-history.js';
import { promptElementValues } from '../prompt-element-values.js';
import { aiErrorText, AiRouteError, type AiBudgetNotice as Notice } from '../ai-budget.js';
import AiBudgetNotice from '../AiBudgetNotice.js';
import AiMarkdown from '../../shared/AiMarkdown.js';
import { harvestedAsProposal } from '../harvest-outcome';
import KiHinweis from '../../shared/KiHinweis.js';
import { useAkzent } from '../akzent.js';

interface AiChatConfig {
  /**
   * Only to find the page values that the prompt names — the prompt itself is loaded by the server
   * from the configuration, which substitutes the tokens (ADR 0178).
   */
  systemPrompt?: string;
  apiLabel?: string;
  placeholder?: string;
  emptyText?: string;
  temperature?: number;
  maxTokens?: number;
  maxHeight?: string;
  /** Optional model (from the core's registry); empty ⇒ instance-wide default model. */
  model?: string;
  /**
   * Optional: action that turns the last answer into a note **draft** (core's
   * `/api/v1/notes/harvest`). If set ⇒ under the last answer stands “Merk dir das” (remember that).
   */
  harvestActionId?: number;
  /**
   * Optional: address to which the note ID of a source location is appended — token-capable, e.g.
   * `/${app.APP_SLUG}/notizen?note_id=`.
   */
  sourceLinkPrefix?: string;
}

/** A source location, as Morfira Core reports it (Core ADR-026). */
interface Fundstelle {
  title?: string;
  uri?: string;
  heading?: string;
  document_id?: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Only on answers: the source locations on which it rests. */
  sources?: Fundstelle[];
}

/**
 * User-side AI chat element. Streams the answer via `POST /api/apps/:appId/ai/chat/stream`
 * (SSE, fetch-based like the notifications stream) — text deltas appear live. RBAC viewer,
 * env-gated LLM, own aiLimiter; the admin-configured `contextSources` and the
 * system prompt are loaded by the server via `pageId` + `elementId` from the stored configuration
 * (ADR 0162, ADR 0178), resolved read-only and injected into the system prompt. No
 * tool/write path.
 */
export default function AiChatElement({ element, appId, pageId }: ElementProps) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const config = element.config as unknown as AiChatConfig;
  const ctx = usePageContext();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // One ID per conversation — only then does Morfira Core keep a history from which
  // harvesting is possible later (Core ADR-026). It leaves the installation only via a connection that is marked as
  // its own.
  const sessionId = useRef<string>(
    `apps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  );
  const [harvestMsg, setHarvestMsg] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Has today's AI quota reached the warning threshold? (ADR 0181) — from the final frame.
  const [budgetNotice, setBudgetNotice] = useState<Notice | null>(null);
  // The last answer ended at the output limit (ADR 0496) — said under the history.
  const [abgeschnitten, setAbgeschnitten] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = () =>
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });

  // Replace the trailing assistant message's content as deltas stream in.
  const setLastAssistant = (content: string) =>
    setMessages((prev) => {
      const copy = [...prev];
      const last = copy[copy.length - 1];
      if (last && last.role === 'assistant') copy[copy.length - 1] = { role: 'assistant', content };
      return copy;
    });

  const setLastSources = (sources: Fundstelle[]) =>
    setMessages((prev) => {
      const copy = [...prev];
      const last = copy[copy.length - 1];
      if (last && last.role === 'assistant') copy[copy.length - 1] = { ...last, sources };
      return copy;
    });

  /**
   * “Merk dir das” (remember that): the last answer becomes a note draft. Session and evidence are passed;
   * the text is fetched by Morfira Core from its history — the browser can claim nothing here.
   */
  const merken = async (msg: ChatMessage, frage: string) => {
    if (config.harvestActionId === undefined) return;
    setHarvestMsg(null);
    setError(null);
    try {
      const token = useAuthStore.getState().token;
      const res = await fetch(`/api/apps/${appId}/actions/${config.harvestActionId}/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...ansichtKopf(),
        },
        body: JSON.stringify({
          params: {
            session_id: sessionId.current,
            // As JSON text, not as a list: Action parameters are strings
            // (`runActionInputSchema`). The action turns it back into a list via `$fromJson`.
            sources: JSON.stringify((msg.sources ?? []).map((q) => q.uri).filter(Boolean)),
            title: frage.slice(0, 80),
          },
        }),
      });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(json?.message ?? `HTTP ${res.status}`);
      setHarvestMsg(
        t(
          harvestedAsProposal(json)
            ? 'element.aiChat.harvestedProposal'
            : 'element.aiChat.harvested'
        )
      );
    } catch (err) {
      setError(apiErrorLine(err, t));
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const next: ChatMessage[] = [...messages, { role: 'user', content: text }];
    // Optimistically add an empty assistant bubble that fills as the stream arrives.
    setMessages([...next, { role: 'assistant', content: '' }]);
    setInput('');
    setBusy(true);
    setError(null);
    try {
      const tree = ctx.getTree();
      const token = useAuthStore.getState().token;
      const res = await fetch(`/api/apps/${appId}/ai/chat/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...ansichtKopf(),
        },
        body: JSON.stringify({
          // Neither sources nor system prompt travel along: The server loads both via the ID
          // (ADR 0162, ADR 0178) and checks via the same ID whether the model fits the configuration
          // (ADR 0172). Only what the prompt needs from the page goes along.
          pageId,
          elementId: element.id,
          elements: promptElementValues(config.systemPrompt, tree.page.elements),
          // Only the most recent messages that fit within the server's limits (ADR 0176).
          messages: trimChatHistory(next),
          params: tree.params,
          flow: tree.flow,
          maxTokens: config.maxTokens,
          temperature: config.temperature,
          // resolve `model` token ⇒ a model dropdown (`${page.elements.<ref>}`) controls the chat at runtime.
          ...(resolveTokens(config.model ?? '', tree)
            ? { model: resolveTokens(config.model ?? '', tree) }
            : {}),
          sessionId: sessionId.current,
        }),
      });
      if (!res.ok || !res.body) {
        // Take code and details along: A quota block (429) is explained by the element
        // in the user's language (ADR 0181).
        const body = (await res.json().catch(() => null)) as {
          code?: string;
          message?: string;
          details?: unknown;
        } | null;
        throw new AiRouteError(body, res.status);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let assembled = '';
      let streamError: string | null = null;
      let notice: Notice | null = null;
      // Parse the SSE byte stream: events are separated by a blank line, each carries one `data:` line.
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          const line = part.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          const payload = JSON.parse(line.slice(5).trim()) as {
            delta?: string;
            error?: string;
            code?: string;
            details?: unknown;
            done?: boolean;
            sources?: Fundstelle[];
            budgetNotice?: Notice;
            truncated?: boolean;
          };
          if (payload.delta) {
            assembled += payload.delta;
            setLastAssistant(assembled);
            scrollToBottom();
          } else if (payload.error) {
            streamError = aiErrorText(t, {
              code: payload.code,
              details: payload.details,
              message: payload.error,
            });
          }
          if (payload.budgetNotice) notice = payload.budgetNotice;
          if (payload.done) setAbgeschnitten(payload.truncated === true);
          // The final frame carries the source locations — the answer gets its provenance.
          if (payload.sources) setLastSources(payload.sources);
        }
      }
      setBudgetNotice(notice);
      if (streamError) {
        setError(streamError);
        if (!assembled) setMessages(next); // drop the empty assistant bubble
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError || err instanceof AiRouteError
          ? aiErrorText(t, err)
          : String(err)
      );
      setMessages(next); // drop the empty assistant bubble on hard failure
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 h-full bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-4">
      <div
        ref={scrollRef}
        className="flex-1 overflow-auto space-y-2"
        style={{ maxHeight: config.maxHeight || '500px' }}
      >
        {messages.length === 0 ? (
          <p className="text-xs text-gray-400 dark:text-gray-500 text-center py-6">
            {config.emptyText || t('element.aiChat.empty')}
          </p>
        ) : (
          messages.map((msg, i) => (
            <div
              key={i}
              className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
            >
              <div
                className={`min-w-0 max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                  msg.role === 'user'
                    ? 'whitespace-pre-wrap bg-blue-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-100'
                }`}
              >
                {msg.role === 'assistant' && (
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-1">
                    {config.apiLabel || t('element.aiChat.assistant')}
                  </span>
                )}
                {msg.role === 'assistant' ? <AiMarkdown text={msg.content} /> : msg.content}
                {msg.role === 'assistant' && (msg.sources?.length ?? 0) > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                    <span className="font-semibold uppercase tracking-wide">
                      {t('element.aiChat.sources')}
                    </span>
                    {msg.sources?.map((quelle, qi) => {
                      const beschriftung = [quelle.title, quelle.heading]
                        .filter(Boolean)
                        .join(' › ');
                      const linkPrefix = config.sourceLinkPrefix
                        ? resolveTokens(config.sourceLinkPrefix, ctx.getTree())
                        : '';
                      return linkPrefix && quelle.document_id ? (
                        <a
                          key={qi}
                          href={`${linkPrefix}${quelle.document_id}`}
                          className="text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {beschriftung || quelle.uri}
                        </a>
                      ) : (
                        <span key={qi}>{beschriftung || quelle.uri}</span>
                      );
                    })}
                  </div>
                )}
                {msg.role === 'assistant' &&
                  config.harvestActionId !== undefined &&
                  msg.content.length > 0 &&
                  i === messages.length - 1 &&
                  !busy && (
                    <button
                      onClick={() => void merken(msg, messages[i - 1]?.content ?? '')}
                      className="mt-2 block text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {t('element.aiChat.harvest')}
                    </button>
                  )}
              </div>
            </div>
          ))
        )}
        {busy && (
          <p className="text-xs text-gray-400 dark:text-gray-500">{t('element.aiChat.thinking')}</p>
        )}
      </div>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {!error && abgeschnitten && (
        <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="ai-abgeschnitten">
          {t('element.aiChat.truncated')}
        </p>
      )}
      {!error && <AiBudgetNotice notice={budgetNotice} />}
      {harvestMsg && <p className="text-xs text-green-600 dark:text-green-400">{harvestMsg}</p>}

      <div className="flex items-end gap-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={2}
          placeholder={config.placeholder || t('element.aiChat.placeholder')}
          className="flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          onClick={() => void send()}
          disabled={busy || !input.trim()}
          className={`px-3 py-2 text-sm rounded-lg disabled:opacity-50 transition-colors ${akzent('knopf')}`}
        >
          {t('element.aiChat.send')}
        </button>
      </div>
      <KiHinweis />
    </div>
  );
}
