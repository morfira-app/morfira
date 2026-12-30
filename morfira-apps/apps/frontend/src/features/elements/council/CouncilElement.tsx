import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveTokens } from '@morfira/token-resolver';
import type { CouncilResult } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useIstAdmin } from '../../../stores/ansicht-store.js';
import type { ElementProps } from '../registry.js';
import { promptElementValues } from '../prompt-element-values.js';
import { aiErrorText, type AiBudgetNotice as Notice } from '../ai-budget.js';
import AiBudgetNotice from '../AiBudgetNotice.js';
import AiMarkdown from '../../shared/AiMarkdown.js';
import KiHinweis from '../../shared/KiHinweis.js';
import { useAkzent } from '../akzent.js';

interface CouncilConfig {
  label?: string;
  question?: string;
  model?: string;
  /** Only to send along the named page values — the prompt is loaded by the server (ADR 0178). */
  systemPrompt?: string;
  buttonLabel?: string;
  /**
   * Shows the transcript to non-admins too. Off, because it carries model names and token consumption —
   * operational data that a page visitor does not need. The app role (`viewer < editor`) is not
   * available to the frontend, so the boundary here is deliberately coarse: admin or open.
   */
  protocolForEveryone?: boolean;
}

/** A vote in the comparison view — the synthesis is none and is filtered out. */
interface Voice {
  memberId: string;
  label: string;
  content: string;
  stance: string;
  failed: boolean;
  error?: string;
}

const SYNTHESIS_ID = '__synthesis__';

const STANCE_CLS: Record<string, string> = {
  zustimmend: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  ablehnend: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
  geteilt: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
};

function stanceCls(stance: string): string {
  return STANCE_CLS[stance] ?? 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200';
}

/**
 * The last round per member — the comparison view shows no more.
 *
 * In a debate over three rounds all intermediate states side by side would be unreadable; whoever
 * needs them opens the transcript. Failed members stay in the list: A council that
 * lacked a vote otherwise looks more complete than it was.
 */
function toVoices(council: CouncilResult): Voice[] {
  const latest = new Map<string, Voice>();
  for (const turn of council.turns) {
    if (turn.memberId === SYNTHESIS_ID) continue;
    latest.set(turn.memberId, {
      memberId: turn.memberId,
      label: turn.label ?? turn.memberId,
      content: turn.content ?? '',
      stance: council.stances[turn.memberId] ?? 'unklar',
      failed: Boolean(turn.error),
      ...(turn.error ? { error: turn.error } : {}),
    });
  }
  return [...latest.values()];
}

function ConsensusBadge({ value }: { value: number | null | undefined }) {
  const { t } = useTranslation();
  if (value === null || value === undefined) {
    // No value means “no stance could be assigned” — not “no agreement”. Showing a zero here
    // would claim a measurement that did not take place.
    return (
      <span className="rounded px-2 py-0.5 text-xs bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
        {t('council.consensusUnknown')}
      </span>
    );
  }
  const pct = Math.round(value * 100);
  const cls =
    pct >= 70
      ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
      : 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200';
  return (
    <span className={`rounded px-2 py-0.5 text-xs ${cls}`}>
      {t('council.consensusValue', { pct })}
    </span>
  );
}

function PointList({ title, points }: { title: string; points: string[] }) {
  if (points.length === 0) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-gray-600 dark:text-gray-300">{title}</h4>
      <ul className="mt-1 list-disc pl-5 text-sm text-gray-700 dark:text-gray-200">
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * User-side council element (Core ADR-020, ADR 0090): Several AI roles deliberate the same
 * question; the page shows synthesis, agreement, dissent and each vote individually.
 *
 * Deliberately **without** streaming: The connection to the council runs via the OpenAI chat interface,
 * and the core's member events do not survive it. Instead of half-finished intermediate states the
 * element shows an honest waiting state that names what is being waited for — for a council that
 * needs minutes, that is the difference between “working” and “hanging”.
 */
export default function CouncilElement({ element, appId, pageId }: ElementProps) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const config = element.config as CouncilConfig;
  const ctx = usePageContext();
  const isAdmin = useIstAdmin();
  const [result, setResult] = useState<CouncilResult | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProtocol, setShowProtocol] = useState(false);
  // AI quota warning threshold reached? (ADR 0181)
  const [budgetNotice, setBudgetNotice] = useState<Notice | null>(null);

  const canSeeProtocol = isAdmin || config.protocolForEveryone === true;

  const ask = useCallback(async () => {
    if (!config.question || !config.model) {
      setError(t('council.notConfigured'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The facade returns the answer **raw**, including the `{ data: … }` envelope (rule 20: every
      // success is `res.json({ data })`). Without naming it here, `council` would be undefined — the
      // run would look successful and show nothing.
      // Resolve question and model here: The page context with the values of the other elements
      // (`${page.elements.<ref>.value}`) lives in the browser. The system prompt, in contrast, no longer
      // travels — the server loads it from the configuration and gets only the values it names
      // (ADR 0178). The question is resolved here **exactly once**; the server takes it as text,
      // so a typed `${app.X}` stays literal (ADR 0184).
      const tree = ctx.getTree();
      const frage = resolveTokens(config.question ?? '', tree);
      const modell = resolveTokens(config.model ?? '', tree);

      const antwort = await api.post<{
        data: { answer: string; council: CouncilResult; budgetNotice?: Notice };
      }>(`/api/apps/${appId}/ai/council`, {
        question: frage,
        model: modell,
        // The server allows only the model that this element configures (ADR 0172), and loads
        // the system prompt via the same ID; it substitutes its tokens itself (ADR 0178) —
        // with the page values that the prompt names.
        pageId,
        elementId: element.id,
        elements: promptElementValues(config.systemPrompt, tree.page.elements),
        params: tree.params,
        flow: tree.flow,
      });
      setResult(antwort.data.council);
      setAnswer(antwort.data.answer);
      setBudgetNotice(antwort.data.budgetNotice ?? null);
    } catch (err) {
      // A quota block in the user's language (ADR 0181), otherwise the server message.
      setError(aiErrorText(t, err));
    } finally {
      setBusy(false);
    }
  }, [appId, pageId, element.id, config.question, config.model, config.systemPrompt, ctx, t]);

  const voices = result ? toVoices(result) : [];

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-3">
      {config.label && (
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">{config.label}</h3>
      )}

      <div>
        <button
          type="button"
          onClick={ask}
          disabled={busy}
          className={`rounded px-3 py-1.5 text-sm disabled:opacity-50 ${akzent('knopf')}`}
        >
          {busy ? t('council.running') : (config.buttonLabel ?? t('council.ask'))}
        </button>
        {busy && (
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t('council.runningHint')}
          </p>
        )}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!error && <AiBudgetNotice notice={budgetNotice} />}
      <KiHinweis />

      {result && (
        <>
          <div className="rounded border border-gray-200 p-3 dark:border-gray-700">
            <div className="mb-2 flex items-center gap-2">
              <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                {t('council.synthesis')}
              </h4>
              <ConsensusBadge value={result.consensus} />
              {result.failed.length > 0 && (
                <span className="rounded bg-orange-100 px-2 py-0.5 text-xs text-orange-800 dark:bg-orange-900 dark:text-orange-200">
                  {t('council.failedMembers', { count: result.failed.length })}
                </span>
              )}
            </div>
            <AiMarkdown
              text={result.synthesis ?? answer}
              className="text-sm text-gray-700 dark:text-gray-200"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <PointList title={t('council.agreements')} points={result.agreements} />
            <PointList title={t('council.disagreements')} points={result.disagreements} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {voices.map((voice) => (
              <div
                key={voice.memberId}
                className={`rounded border p-3 ${
                  voice.failed
                    ? 'border-dashed border-orange-300 dark:border-orange-700'
                    : 'border-gray-200 dark:border-gray-700'
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
                    {voice.label}
                  </span>
                  {!voice.failed && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${stanceCls(voice.stance)}`}
                    >
                      {voice.stance}
                    </span>
                  )}
                </div>
                {voice.failed ? (
                  <p className="text-xs italic text-orange-700 dark:text-orange-300">
                    {t('council.memberFailed')}
                  </p>
                ) : (
                  <AiMarkdown
                    text={voice.content}
                    className="text-sm text-gray-700 dark:text-gray-200"
                  />
                )}
              </div>
            ))}
          </div>

          {canSeeProtocol && (
            <div className="border-t border-gray-200 pt-2 dark:border-gray-700">
              <button
                type="button"
                onClick={() => setShowProtocol((v) => !v)}
                className="text-xs text-blue-600 hover:underline dark:text-blue-400"
              >
                {showProtocol ? t('council.hideProtocol') : t('council.showProtocol')}
              </button>
              {showProtocol && (
                <div className="mt-2 space-y-2 text-xs text-gray-600 dark:text-gray-300">
                  <p>
                    {t('council.protocolSummary', {
                      rounds: result.roundsRun ?? 1,
                      members: voices.length,
                      tokens: (result.budget?.tokensIn ?? 0) + (result.budget?.tokensOut ?? 0),
                    })}
                  </p>
                  {result.stoppedReason && (
                    <p className="text-orange-700 dark:text-orange-300">{result.stoppedReason}</p>
                  )}
                  {result.turns.map((turn, i) => (
                    <div
                      key={`${turn.memberId}-${turn.round ?? 0}-${i}`}
                      className="border-l-2 border-gray-200 pl-2 dark:border-gray-600"
                    >
                      <span className="font-medium">
                        {turn.label ?? turn.memberId} · {t('council.round', { n: turn.round ?? 1 })}
                        {turn.model ? ` · ${turn.model}` : ''}
                      </span>
                      <p className="whitespace-pre-wrap">{turn.error ?? turn.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
