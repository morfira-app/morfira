import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Copy, Check } from 'lucide-react';

import {
  buildTokenGroups,
  filterTokenGroups,
  type TokenGroup,
} from './token-catalog.js';
import { useTokenCatalog } from './use-token-catalog.js';
import { copyToClipboard } from '../../lib/clipboard.js';

/**
 * Context inspector “Verfügbare Variablen” (available variables) (ADR 0054): right slide-in panel of the four builders
 * (rendered by `BuilderShellLayout` — rule 19a: one chrome for all). Shows, searchable, all
 * `${…}` tokens of the current context — dynamic (app variables with value, secret refs,
 * collection fields) + static (scopes) + builder-specific extra groups (element refs).
 * The primary action is **copy** (reliable across all field kinds); inserting at the
 * cursor position is handled by the token autocomplete in CodeMirror fields.
 */
export interface ContextInspectorConfig {
  /** App context for the dynamic catalog; null/undefined = static model only (workflows). */
  appId?: number | null;
  /** Builder-specific extra groups, e.g. element refs of the open page. */
  extraGroups?: TokenGroup[];
}

interface Props extends ContextInspectorConfig {
  onClose: () => void;
}

export default function ContextInspector({ appId, extraGroups, onClose }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const { data: catalog } = useTokenCatalog(appId);

  const groups = useMemo(
    () => filterTokenGroups(buildTokenGroups(catalog, extraGroups ?? []), query),
    [catalog, extraGroups, query]
  );

  // Hints are either i18n keys (inspector.*) or raw values (variable value, collection).
  const hintText = (hint?: string) =>
    hint === undefined ? null : hint.startsWith('inspector.') ? t(hint) : hint;

  const copy = async (token: string) => {
    try {
      if (!(await copyToClipboard(token))) throw new Error('copy failed');
      setCopied(token);
      setTimeout(() => setCopied((cur) => (cur === token ? null : cur)), 1500);
    } catch {
      setCopied(null); // Clipboard refused (e.g. permission) — no crash, no feedback
    }
  };

  return (
    <aside
      data-testid="context-inspector"
      className="absolute inset-y-0 right-0 z-20 flex w-80 flex-col border-l border-edge bg-surface shadow-lg"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-edge px-3 py-2">
        <h3 className="flex-1 text-sm font-semibold text-content">{t('inspector.title')}</h3>
        <button
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded p-1 text-content-muted hover:bg-surface-muted"
        >
          <X size={14} />
        </button>
      </div>
      <div className="shrink-0 border-b border-edge p-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('inspector.search')}
          className="w-full rounded border border-edge bg-surface px-2 py-1 text-xs text-content"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2 text-xs">
        {groups.length === 0 && <p className="p-2 text-content-faint">{t('inspector.empty')}</p>}
        {groups.map((group) => (
          <details key={group.id} open className="mb-1">
            <summary className="cursor-pointer select-none py-1 font-semibold text-content-muted">
              {t(group.labelKey)}{' '}
              <span className="font-normal text-content-faint">({group.entries.length})</span>
            </summary>
            <ul>
              {group.entries.map((entry) => (
                <li
                  key={`${group.id}:${entry.token}:${entry.hint ?? ''}`}
                  className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-surface-muted"
                >
                  <code className="truncate font-mono text-content" title={entry.token}>
                    {entry.token}
                  </code>
                  {entry.hint !== undefined && (
                    <span
                      className="min-w-0 flex-1 truncate text-content-faint"
                      title={hintText(entry.hint) ?? undefined}
                    >
                      {hintText(entry.hint)}
                    </span>
                  )}
                  {entry.hint === undefined && <span className="flex-1" />}
                  <button
                    onClick={() => void copy(entry.token)}
                    aria-label={t('common.copy')}
                    className="shrink-0 rounded p-0.5 text-content-faint opacity-0 hover:bg-surface-sunken group-hover:opacity-100"
                  >
                    {copied === entry.token ? (
                      <Check size={12} className="text-green-600 dark:text-green-400" />
                    ) : (
                      <Copy size={12} />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      <p className="shrink-0 border-t border-edge p-2 text-[11px] leading-snug text-content-faint">
        {t('inspector.hint')}
      </p>
    </aside>
  );
}
