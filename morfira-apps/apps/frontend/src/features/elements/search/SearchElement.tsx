import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import type { ElementProps } from '../registry.js';

interface SearchConfig {
  placeholder?: string;
  /** Comma-separated collection whitelist; empty = search every collection. */
  collections?: string;
  /** Data field shown as each hit's title (default: record_key). */
  displayField?: string;
  /** Navigation target on click; tokens ${record_key}, ${collection} and data fields. */
  linkTemplate?: string;
  maxResults?: number;
}

interface SearchHit {
  collection: string;
  recordKey: string;
  data: Record<string, unknown>;
}

/** Interpolate ${record_key}/${collection}/${field} from a hit into the link template. */
function interpolate(template: string, hit: SearchHit): string {
  return template.replace(/\$\{([\w.]+)\}/g, (_m, key: string) => {
    if (key === 'record_key') return hit.recordKey;
    if (key === 'collection') return hit.collection;
    const v = hit.data[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

/**
 * search (B1): an app-wide search box over the App-Record-Store. Debounced queries hit GET
 * /api/apps/:appId/search (substring over all fields, optionally scoped to certain collections).
 * Each hit shows its collection + a display field and, with a `linkTemplate`, navigates on click.
 */
export default function SearchElement({ element, appId }: ElementProps) {
  const cfg = element.config as unknown as SearchConfig;
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setDebounced(term.trim()), 300);
    return () => clearTimeout(id);
  }, [term]);

  const params = useMemo(() => {
    const sp = new URLSearchParams({ q: debounced });
    if (cfg.collections && cfg.collections.trim()) sp.set('collections', cfg.collections.trim());
    if (cfg.maxResults) sp.set('limit', String(cfg.maxResults));
    return sp.toString();
  }, [debounced, cfg.collections, cfg.maxResults]);

  const { data: hits, isFetching } = useQuery({
    queryKey: ['record-search', appId, params],
    queryFn: () => api.get<{ data: SearchHit[] }>(`/api/apps/${appId}/search?${params}`),
    select: (r) => r.data,
    enabled: debounced.length > 0,
  });

  const openHit = (hit: SearchHit) => {
    if (!cfg.linkTemplate) return;
    const url = interpolate(cfg.linkTemplate, hit);
    if (url) void navigate({ to: url });
  };

  const displayValue = (hit: SearchHit): string => {
    if (cfg.displayField) {
      const v = hit.data[cfg.displayField];
      if (v !== undefined && v !== null && v !== '') return String(v);
    }
    return hit.recordKey;
  };

  const clickable = Boolean(cfg.linkTemplate);

  return (
    <div className="flex flex-col gap-2">
      <input
        type="search"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder={cfg.placeholder ?? t('search.placeholder')}
        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      {debounced.length > 0 && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700 max-h-80 overflow-y-auto">
          {isFetching && (hits === undefined || hits.length === 0) && (
            <p className="px-3 py-2 text-xs text-gray-400 dark:text-gray-500">{t('search.searching')}</p>
          )}
          {!isFetching && (hits ?? []).length === 0 && (
            <p className="px-3 py-2 text-xs text-gray-400 dark:text-gray-500">{t('search.noResults')}</p>
          )}
          {(hits ?? []).map((hit) => (
            <button
              key={`${hit.collection}:${hit.recordKey}`}
              type="button"
              disabled={!clickable}
              onClick={() => openHit(hit)}
              className={`w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-gray-800 dark:text-gray-100 ${
                clickable ? 'hover:bg-gray-50 dark:hover:bg-gray-700 cursor-pointer' : 'cursor-default'
              }`}
            >
              <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                {hit.collection}
              </span>
              <span className="truncate">{displayValue(hit)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
