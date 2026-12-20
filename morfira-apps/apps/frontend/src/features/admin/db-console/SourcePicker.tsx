import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { DbSource, DbSourcesResponse } from './use-db-console.js';

interface Props {
  sources: DbSourcesResponse;
  value: DbSource | null;
  onChange: (source: DbSource) => void;
  /** Label of the local pool — in the app view “Diese App (schema)” (this app) instead of “Plattform-DB” (platform DB). */
  localLabel?: string;
}

/**
 * Source picker of the DB console: a `<select>` that offers the local pool (clearly marked as “intern” (internal))
 * and the external connectors — the instance's global ones as their own group, the rest
 * grouped per app via `<optgroup>`.
 */
export default function SourcePicker({ sources, value, onChange, localLabel }: Props) {
  const { t } = useTranslation();

  // Grouped by app identifier, not by name — an app named “Global” would otherwise mix in among
  // the global connectors.
  const groups = useMemo(() => {
    const byApp = new Map<string, { label: string; conns: DbSourcesResponse['connectors'] }>();
    for (const c of sources.connectors) {
      const key = c.appId === null ? 'global' : `app:${c.appId}`;
      const group = byApp.get(key) ?? {
        label: c.appName ?? t('dbConsole.globalGroup'),
        conns: [],
      };
      group.conns.push(c);
      byApp.set(key, group);
    }
    return Array.from(byApp.entries());
  }, [sources, t]);

  const current =
    value?.kind === 'connector' ? `c:${value.connectorId}` : value?.kind === 'local' ? 'local' : '';

  function handleChange(raw: string) {
    if (raw === 'local') {
      onChange({ kind: 'local' });
      return;
    }
    if (raw.startsWith('c:')) {
      const id = parseInt(raw.slice(2), 10);
      const c = sources.connectors.find((x) => x.connectorId === id);
      if (c)
        onChange({
          kind: 'connector',
          connectorId: c.connectorId,
          type: c.type,
          ...(c.dialect ? { dialect: c.dialect } : {}),
        });
    }
  }

  return (
    <select
      value={current}
      onChange={(e) => handleChange(e.target.value)}
      className="rounded border border-edge-strong bg-surface px-2 py-1 text-sm text-content"
    >
      <option value="" disabled>
        {t('dbConsole.selectSource')}
      </option>
      {sources.localPoolAvailable && (
        <optgroup label={t('dbConsole.internalGroup')}>
          <option value="local">{localLabel ?? t('dbConsole.localPool')}</option>
        </optgroup>
      )}
      {groups.map(([key, { label, conns }]) => (
        <optgroup key={key} label={label}>
          {conns.map((c) => (
            <option key={c.connectorId} value={`c:${c.connectorId}`}>
              {c.name} ({c.type})
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
