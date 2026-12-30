import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveTokens } from '@morfira/token-resolver';
import { useAuthStore } from '../../../stores/auth-store.js';
import { ansichtKopf } from '../../../stores/ansicht-store.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import type { ElementProps } from '../registry.js';
import { aiErrorText, AiRouteError, type AiBudgetNotice as Notice } from '../ai-budget.js';
import AiBudgetNotice from '../AiBudgetNotice.js';
import AiMarkdown from '../../shared/AiMarkdown.js';
import { feedbackBecameProposal, harvestedAsProposal } from '../harvest-outcome';
import AnswerFeedback, { type FeedbackInput, type FeedbackOutcome } from './AnswerFeedback.js';
import {
  CITATION_HREF,
  linkCitations,
  refOf,
  sourceHref,
  sourceLabel,
  type Fundstelle,
} from './fundstellen.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useAkzent } from '../akzent.js';

interface KnowledgeConfig {
  /** Knowledge base = name of a RAG setup in Morfira Core; empty ⇒ instance-wide default model. */
  knowledgeBase?: string;
  title?: string;
  placeholder?: string;
  emptyText?: string;
  maxHeight?: string;
  temperature?: number;
  /** Optional: action that ingests an uploaded file into the knowledge base (load_resource +
   *  http_request to Core's ingestion). Set ⇒ the element shows a file upload. */
  uploadActionId?: number;
  /**
   * Optional: action that turns the last answer into a note **draft** (Core's
   * `/api/v1/notes/harvest`). Set ⇒ below every answer there is “Merk dir das” (remember this). The
   * action receives `session_id` and the checked sources; Core takes the text from its own history,
   * not from the browser — nobody should be able to alter on the way what a model said (Core ADR-026).
   */
  harvestActionId?: number;
  /**
   * Optional: where a citation jumps to, e.g. `/${app.APP_SLUG}/notizen?note_id=` (token-capable).
   * The note's identifier is appended, plus `section=<section>` — the note editor jumps to the
   * heading. Empty ⇒ citations are named but not linked: which app shows the Knowledge, this
   * element does not know — and a hard-wired address would be wrong in every second
   * installation.
   */
  sourceLinkPrefix?: string;
  /**
   * Optional: action that passes a rating of the answer to Core (`/api/v1/notes/answer-feedback`,
   * Knowledge expansion M2). Set ⇒ below every answer there are 👍/👎; 👎 with “Wie wäre es richtig?”
   * (what would be right?) becomes a proposal on the source note. The action receives `rating`,
   * `session_id`, `message_no`, `setup`, `question`, `comment`, `correction`, `document_id` and `heading`.
   */
  feedbackActionId?: number;
}

interface QaEntry {
  question: string;
  answer: string;
  pending: boolean;
  sources?: Fundstelle[];
}

/**
 * “Frage an die Wissensbasis” (question to the knowledge base) — user-facing RAG Q&A element. Sends each question individually to
 * `POST /api/apps/:appId/ai/chat` with `model` = the configured knowledge base (a RAG setup in
 * Morfira Core). The answer contains the sources as inline citations from Core's retrieval. A pure
 * read/RAG path over the existing OpenAI-compatible Core seam (no new integration path),
 * RBAC viewer, env-gated LLM, own aiLimiter.
 *
 * Optional (config `uploadActionId`): a file upload into the knowledge base — the file goes through
 * the existing resource upload + the configured action (load_resource + http_request →
 * Core's ingestion), RBAC editor. Here too, no new Apps→Core path.
 */
export default function KnowledgeElement({ element, appId, pageId }: ElementProps) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const config = element.config as unknown as KnowledgeConfig;
  const ctx = usePageContext();

  const [entries, setEntries] = useState<QaEntry[]>([]);
  // One identifier per conversation, generated in the browser and stable as long as the element
  // exists. Only this lets Morfira Core keep a history from which harvesting can happen later (Core ADR-026).
  const sessionId = useRef<string>(
    `apps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  );
  const [harvestMsg, setHarvestMsg] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Raw error text of a failed service — only expandable; the message itself is plain text.
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  // Warning threshold of the AI quota reached? (ADR 0181)
  const [budgetNotice, setBudgetNotice] = useState<Notice | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const scrollToBottom = () =>
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });

  const authHeader = (): Record<string, string> => {
    const token = useAuthStore.getState().token;
    return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...ansichtKopf() };
  };

  // Upload a document and hand it to the configured ingestion action (load_resource + http_request
  // → Core's ingestion). Seam-compliant: existing resource upload + action run, no new path.
  const onFile = async (file: File) => {
    if (!config.uploadActionId || uploading) return;
    setUploading(true);
    setUploadMsg(null);
    setError(null);
    try {
      const upRes = await fetch(
        `/api/apps/${appId}/resources?filename=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream', ...authHeader() },
          body: file,
        }
      );
      const upJson = (await upRes.json().catch(() => null)) as {
        data?: { id?: number };
        message?: string;
      } | null;
      if (!upRes.ok) throw new Error(upJson?.message ?? `HTTP ${upRes.status}`);

      const runRes = await fetch(`/api/apps/${appId}/actions/${config.uploadActionId}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ params: { resourceId: upJson?.data?.id, filename: file.name } }),
      });
      const runJson = (await runRes.json().catch(() => null)) as { message?: string } | null;
      if (!runRes.ok) throw new Error(runJson?.message ?? `HTTP ${runRes.status}`);
      setUploadMsg(t('element.knowledge.uploaded', { name: file.name }));
    } catch (err) {
      setError(apiErrorLine(err, t));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  /**
   * “Merk dir das” (remember this): the last answer becomes a note **draft** — visible in the inbox,
   * effective only after human approval. Session and sources are handed over; Core takes the text
   * from its history. Precisely for that reason the browser can assert nothing here.
   */
  const merken = async (entry: QaEntry) => {
    if (config.harvestActionId === undefined || busy) return;
    setHarvestMsg(null);
    setError(null);
    try {
      const res = await fetch(`/api/apps/${appId}/actions/${config.harvestActionId}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          params: {
            session_id: sessionId.current,
            // As JSON text, not as a list: action parameters are strings
            // (`runActionInputSchema`). The action turns it back into a list via `$fromJson`.
            sources: JSON.stringify((entry.sources ?? []).map((q) => q.uri).filter(Boolean)),
            title: entry.question.slice(0, 80),
          },
        }),
      });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(json?.message ?? `HTTP ${res.status}`);
      setHarvestMsg(
        t(
          harvestedAsProposal(json)
            ? 'element.knowledge.harvestedProposal'
            : 'element.knowledge.harvested'
        )
      );
    } catch (err) {
      setError(apiErrorLine(err, t));
    }
  };

  /**
   * 👍/👎 to Core (Knowledge expansion M2): via an ordinary action like “Merk dir das”. The identifier
   * of the answer is session + running number; the correction and the chosen citation turn it,
   * at Core, into a proposal on the source note.
   */
  const bewerten = async (
    entry: QaEntry,
    index: number,
    input: FeedbackInput
  ): Promise<FeedbackOutcome> => {
    if (config.feedbackActionId === undefined) return 'feedback';
    const model = resolveTokens(config.knowledgeBase ?? '', ctx.getTree());
    const res = await fetch(`/api/apps/${appId}/actions/${config.feedbackActionId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify({
        // Action parameters are strings (`runActionInputSchema`); Core reads empty ones as
        // “not specified”.
        params: {
          rating: String(input.rating),
          session_id: sessionId.current,
          message_no: String(index),
          setup: model,
          question: entry.question,
          comment: input.comment ?? '',
          correction: input.correction ?? '',
          document_id: input.source?.document_id ?? '',
          heading: input.source?.heading ?? '',
        },
      }),
    });
    const json = (await res.json().catch(() => null)) as { message?: string } | null;
    if (!res.ok) throw new Error(json?.message ?? `HTTP ${res.status}`);
    return feedbackBecameProposal(json) ? 'proposal' : 'feedback';
  };

  const ask = async () => {
    const question = input.trim();
    if (!question || busy) return;
    setEntries((prev) => [...prev, { question, answer: '', pending: true }]);
    setInput('');
    setBusy(true);
    setError(null);
    setErrorDetail(null);
    scrollToBottom();
    try {
      const tree = ctx.getTree();
      const model = resolveTokens(config.knowledgeBase ?? '', tree);
      const token = useAuthStore.getState().token;
      const res = await fetch(`/api/apps/${appId}/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...ansichtKopf(),
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: question }],
          params: tree.params,
          flow: tree.flow,
          ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
          // The knowledge base only together with the element that configures it (ADR 0172).
          ...(model ? { model, pageId, elementId: element.id } : {}),
          sessionId: sessionId.current,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { reply?: string; sources?: Fundstelle[]; budgetNotice?: Notice };
        code?: string;
        message?: string;
        details?: unknown;
      } | null;
      // Take code and details along: the element explains a quota block (429) in
      // the user's language (ADR 0181).
      if (!res.ok) throw new AiRouteError(json, res.status);
      setBudgetNotice(json?.data?.budgetNotice ?? null);
      const reply = json?.data?.reply ?? '';
      const sources = json?.data?.sources ?? [];
      setEntries((prev) =>
        prev.map((entry, i) =>
          i === prev.length - 1 ? { question, answer: reply, pending: false, sources } : entry
        )
      );
      scrollToBottom();
    } catch (err) {
      const text = aiErrorText(t, err);
      const serviceFailed =
        text === apiErrorLine(err, t) && (!(err instanceof AiRouteError) || err.status >= 500);
      // A service behind it failed (Core, model): plain text instead of raw JSON, and the question
      // is not lost — before, it was gone together with the input (visual check 2026-10-04).
      setError(serviceFailed ? t('element.knowledge.unavailable') : text);
      setErrorDetail(serviceFailed ? text : null);
      setInput((current) => (current.trim() ? current : question));
      setEntries((prev) => prev.slice(0, -1)); // drop the pending entry on failure
    } finally {
      setBusy(false);
    }
  };

  // Token-capable, so that the target carries the slug of the app the element runs in.
  const linkPrefix = config.sourceLinkPrefix
    ? resolveTokens(config.sourceLinkPrefix, ctx.getTree())
    : '';

  return (
    <div className="flex flex-col gap-2 h-full bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-4">
      {config.title && (
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">{config.title}</h3>
      )}

      <div
        ref={scrollRef}
        className="flex-1 overflow-auto space-y-3"
        style={{ maxHeight: config.maxHeight || '400px' }}
      >
        {entries.length === 0 ? (
          <p className="text-xs text-gray-400 dark:text-gray-500 text-center py-6">
            {config.emptyText || t('element.knowledge.empty')}
          </p>
        ) : (
          entries.map((entry, i) => (
            <div key={i} className="space-y-1">
              <p className="text-sm font-medium text-gray-700 dark:text-gray-200">
                {entry.question}
              </p>
              <div className="rounded-lg bg-gray-50 dark:bg-gray-700 px-3 py-2 text-sm text-gray-800 dark:text-gray-100">
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-1">
                  {t('element.knowledge.answer')}
                </span>
                {entry.pending ? (
                  t('element.knowledge.thinking')
                ) : (
                  <AnswerText
                    text={entry.answer}
                    sources={entry.sources ?? []}
                    linkPrefix={linkPrefix}
                  />
                )}
              </div>
              {!entry.pending && (entry.sources?.length ?? 0) > 0 && (
                <ol
                  aria-label={t('element.knowledge.sources')}
                  className="space-y-0.5 text-[11px] text-gray-500 dark:text-gray-400"
                >
                  <li className="font-semibold uppercase tracking-wide">
                    {t('element.knowledge.sources')}
                  </li>
                  {entry.sources?.map((quelle, qi) => {
                    const n = refOf(quelle, qi);
                    // Links only if the operator named a target — and only if the
                    // citation is a note (a file source has no note identifier).
                    const href = sourceHref(linkPrefix, quelle);
                    return (
                      <li key={qi}>
                        <span className="tabular-nums">[{n}]</span>{' '}
                        {href ? (
                          <a
                            href={href}
                            className="text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            {sourceLabel(quelle)}
                          </a>
                        ) : (
                          <span>{sourceLabel(quelle)}</span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
              {!entry.pending && config.feedbackActionId !== undefined && (
                <AnswerFeedback
                  sources={entry.sources ?? []}
                  onSend={(input) => bewerten(entry, i, input)}
                />
              )}
              {!entry.pending && config.harvestActionId !== undefined && (
                <button
                  onClick={() => void merken(entry)}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {t('element.knowledge.harvest')}
                </button>
              )}
            </div>
          ))
        )}
      </div>

      {error && (
        <div className="text-xs text-red-600 dark:text-red-400" role="alert">
          <p>{error}</p>
          {errorDetail && (
            <details className="mt-1 text-content-muted">
              <summary className="cursor-pointer">
                {t('element.knowledge.technicalDetails')}
              </summary>
              <p className="mt-1 break-words font-mono">{errorDetail}</p>
            </details>
          )}
        </div>
      )}
      {!error && <AiBudgetNotice notice={budgetNotice} />}
      {uploadMsg && <p className="text-xs text-green-600 dark:text-green-400">{uploadMsg}</p>}
      {harvestMsg && <p className="text-xs text-green-600 dark:text-green-400">{harvestMsg}</p>}

      {config.uploadActionId !== undefined && (
        <div>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onFile(file);
            }}
          />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
          >
            {uploading ? t('element.knowledge.uploading') : t('element.knowledge.addFile')}
          </button>
        </div>
      )}

      <div className="flex items-end gap-2">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask();
            }
          }}
          rows={2}
          placeholder={config.placeholder || t('element.knowledge.placeholder')}
          className="flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          onClick={() => void ask()}
          disabled={busy || !input.trim()}
          className={`px-3 py-2 text-sm rounded-lg disabled:opacity-50 transition-colors ${akzent('knopf')}`}
        >
          {t('element.knowledge.ask')}
        </button>
      </div>
    </div>
  );
}

/**
 * The answer as Markdown, with `[n]` as a link to the citation (Knowledge expansion M2). A citation
 * marker without a target (file source, no prefix) stays a marker with the title as a hint.
 */
function AnswerText({
  text,
  sources,
  linkPrefix,
}: {
  text: string;
  sources: Fundstelle[];
  linkPrefix: string;
}) {
  const byRef = new Map(sources.map((q, i) => [refOf(q, i), q] as const));
  return (
    <AiMarkdown
      text={linkCitations(text, new Set(byRef.keys()))}
      components={{
        a: ({ href, children }) => {
          if (typeof href === 'string' && href.startsWith(CITATION_HREF)) {
            const quelle = byRef.get(Number(href.slice(CITATION_HREF.length)));
            const target = quelle ? sourceHref(linkPrefix, quelle) : null;
            const label = quelle ? sourceLabel(quelle) : '';
            return target ? (
              <a
                href={target}
                title={label}
                className="align-super text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                {children}
              </a>
            ) : (
              <span
                title={label}
                className="align-super text-[10px] font-semibold text-content-muted"
              >
                {children}
              </span>
            );
          }
          return (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 dark:text-blue-400 hover:underline"
            >
              {children}
            </a>
          );
        },
      }}
    />
  );
}
