import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ClipboardCheck, Copy } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { copyToClipboard } from '../../../lib/clipboard.js';

/**
 * The generated prompt **below the step** (ADR 0149) — shared by both builder editors.
 *
 * It is fetched from the server, not built in the browser: the step only knows the *name* of the
 * model, not its structure. Rebuilding it here would mean sending the structure along — exactly
 * what ADR 0147 avoids.
 *
 * Collapsed because it is long and only needed when someone builds the AI chain. If the
 * fetch comes back empty (no model chosen, name mistyped, model inactive), nothing appears at all — an
 * error message at this spot would be noise, because the step itself reports it on save.
 */
export default function SolverPromptBox({ appId, model }: { appId: number; model: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);

  const { data } = useQuery({
    queryKey: ['solver-prompt', appId, model],
    queryFn: () =>
      api.get<{ data: { text: string } }>(`/api/admin/apps/${appId}/solver-models/${model}/prompt`),
    select: (r) => r.data,
    enabled: appId > 0 && model.trim() !== '',
    retry: false,
    staleTime: 60_000,
  });

  if (!data?.text) return null;

  return (
    <details className="rounded-lg border border-edge bg-surface-muted p-2">
      <summary className="cursor-pointer text-xs font-medium text-content-strong">
        {t('solve.promptTitle')}
      </summary>
      <p className="mt-1.5 text-[11px] leading-relaxed text-content-muted">
        {t('solve.promptHint')}
      </p>
      <pre className="mt-1.5 max-h-56 overflow-auto whitespace-pre-wrap rounded border border-edge bg-surface p-2 font-mono text-[11px] text-content">
        {data.text}
      </pre>
      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() =>
            void copyToClipboard(data.text).then((ok) => setCopied(ok ? 'ok' : 'fail'))
          }
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-xs text-content-strong hover:bg-surface"
        >
          {copied === 'ok' ? (
            <ClipboardCheck className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {t('solve.copyPrompt')}
        </button>
        {copied === 'fail' && (
          <span className="text-[11px] text-red-600 dark:text-red-400">
            {t('solve.copyFailed')}
          </span>
        )}
      </div>
    </details>
  );
}
