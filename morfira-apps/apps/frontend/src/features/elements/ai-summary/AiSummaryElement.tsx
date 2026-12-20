import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiClientError } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import { promptElementValues } from '../prompt-element-values.js';
import { aiErrorText, type AiBudgetNotice as Notice } from '../ai-budget.js';
import AiBudgetNotice from '../AiBudgetNotice.js';
import AiMarkdown from '../../shared/AiMarkdown.js';
import ElementGearSlot from '../ElementGearSlot.js';

interface AiSummaryConfig {
  title?: string;
  /** Only to send along the named page values — the prompt is loaded by the server (ADR 0178). */
  systemPrompt?: string;
  prompt?: string;
  maxTokens?: number;
  autoGenerate?: boolean;
  refreshOnDataChange?: boolean;
  /** Optional model (from the core's registry); empty ⇒ instance-wide default model. */
  model?: string;
}

const DEFAULT_PROMPT = 'Fasse die bereitgestellten Daten kurz und prägnant zusammen.';

/**
 * Passive AI summary element (read-only counterpart to the interactive `ai-chat`). Generates
 * a text summary on load via `POST /api/apps/:appId/ai/chat` (a single turn).
 * `refreshOnDataChange` regenerates debounced on a page value change (combination with filters).
 */
export default function AiSummaryElement({ element, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as unknown as AiSummaryConfig;
  const ctx = usePageContext();
  usePageValuesVersion();

  const [summary, setSummary] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState(false);
  // AI quota warning threshold reached? (ADR 0181)
  const [budgetNotice, setBudgetNotice] = useState<Notice | null>(null);
  // The summary ended at the output limit (ADR 0496) — said under it.
  const [abgeschnitten, setAbgeschnitten] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const generate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const tree = ctx.getTree();
      const res = await api.post<{
        data: { reply: string; budgetNotice?: Notice; truncated?: boolean };
      }>(`/api/apps/${appId}/ai/chat`, {
        // Neither sources nor system prompt travel along: The server loads both via the ID
        // (ADR 0162, ADR 0178) and checks the model via the same ID (ADR 0172). Only
        // what the prompt needs from the page goes along.
        pageId,
        elementId: element.id,
        elements: promptElementValues(config.systemPrompt, tree.page.elements),
        messages: [{ role: 'user', content: config.prompt || DEFAULT_PROMPT }],
        params: tree.params,
        flow: tree.flow,
        maxTokens: config.maxTokens ?? 500,
        ...(config.model ? { model: config.model } : {}),
      });
      setSummary(res.data.reply);
      setAbgeschnitten(res.data.truncated === true);
      setBudgetNotice(res.data.budgetNotice ?? null);
      setGenerated(true);
    } catch (err) {
      // A quota block in the user's language (ADR 0181), otherwise the server message.
      setError(err instanceof ApiClientError ? aiErrorText(t, err) : String(err));
    } finally {
      setLoading(false);
    }
  }, [appId, pageId, element.id, config.systemPrompt, config.prompt, config.maxTokens, ctx, t]);

  // Auto-generate on mount; optionally regenerate (debounced) on page value changes.
  useEffect(() => {
    const auto = config.autoGenerate !== false;
    if (!auto) return;
    if (generated && !config.refreshOnDataChange) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void generate(), generated ? 500 : 0);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generate, config.autoGenerate, config.refreshOnDataChange]);

  return (
    <div className="flex flex-col gap-2 h-full bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-200">
          {config.title || t('element.aiSummary.defaultTitle')}
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void generate()}
            disabled={loading}
            className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {loading ? t('element.aiSummary.generating') : t('element.aiSummary.refresh')}
          </button>
          <ElementGearSlot />
        </div>
      </div>

      {error ? (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 rounded-lg p-3">
          {error}
        </div>
      ) : summary ? (
        <>
          <AiMarkdown text={summary} className="text-sm text-gray-700 dark:text-gray-200" />
          {abgeschnitten && (
            <p
              className="text-xs text-amber-700 dark:text-amber-300"
              data-testid="ai-abgeschnitten"
            >
              {t('element.aiChat.truncated')}
            </p>
          )}
          <AiBudgetNotice notice={budgetNotice} />
        </>
      ) : (
        <p className="text-xs text-gray-400 dark:text-gray-500">
          {loading ? t('element.aiSummary.generating') : t('element.aiSummary.empty')}
        </p>
      )}
    </div>
  );
}
