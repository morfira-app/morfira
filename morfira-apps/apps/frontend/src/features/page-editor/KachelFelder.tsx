import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import type { LocalizableText } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { DEFAULT_LOCALE } from '../../locales/index.js';
import { pageText } from '../../lib/page-text.js';
import IconPicker from '../icons/IconPicker.js';
import { useEditorStore } from './editor-store.js';
import { useDataSourceFields } from './table-config/use-data-source-fields.js';

/**
 * Three field types of the properties panel, created with the tile of the second version (ADR 0484) —
 * kept general so that every element can use them via `config_schema`:
 *
 * - `icon` — the icon choice as on pages and table actions (`IconPicker`), stored as
 *   `"<set>:<name>"`. Before, the type was in the schema type, but the panel showed a text field.
 * - `source-column` — a column of the element's data source, to **pick** instead of typing (the same
 *   field list as "Spalten lesen" (read columns) of the table, `useDataSourceFields`); loaded only on expanding, because
 *   an SQL source has to be executed for it. A name outside the list remains possible as free input.
 * - `link-target` — a target (address) as text, plus a choice from the tabs of **this** page with
 *   address names (`#reiter=maengel`, ADR 0483) and the pages of the app (`/app/seite`). The builder
 *   appends filter parameters (`?status=offen`).
 */

const EINGABE =
  'w-full px-2 py-1 border border-gray-200 dark:border-gray-700 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white dark:bg-gray-800';

export function IconFeld({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  return (
    <IconPicker
      value={typeof value === 'string' ? value : ''}
      // Clearing removes the key — an empty text would be an icon without a name.
      onChange={(v) => onChange(v === '' ? undefined : v)}
    />
  );
}

export function QuellSpalteFeld({
  value,
  onChange,
  fieldKey,
  placeholder,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  fieldKey: string;
  placeholder?: string | undefined;
}) {
  const { t } = useTranslation();
  const [offen, setOffen] = useState(false);
  const { fields, available, isLoading } = useDataSourceFields(offen);
  const aktuell = typeof value === 'string' ? value : '';
  const namen = fields.map((f) => f.name);
  if (!available) {
    return (
      <input
        data-testid={`cfg-${fieldKey}`}
        type="text"
        value={aktuell}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        className={EINGABE}
      />
    );
  }
  return (
    <select
      data-testid={`cfg-${fieldKey}`}
      value={aktuell}
      onFocus={() => setOffen(true)}
      onMouseDown={() => setOffen(true)}
      onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
      className={EINGABE}
    >
      <option value="">{isLoading ? t('common.loading') : t('editor.sourceColumn.none')}</option>
      {aktuell !== '' && !namen.includes(aktuell) && <option value={aktuell}>{aktuell}</option>}
      {fields.map((f) => (
        <option key={f.name} value={f.name}>
          {f.label && f.label !== f.name ? `${f.label} (${f.name})` : f.name}
        </option>
      ))}
    </select>
  );
}

interface SeiteRef {
  id: number;
  slug: string;
  parent_id: number | null;
  meta: { title?: LocalizableText };
  is_active?: boolean;
}

interface ReiterRef {
  label?: string;
  key?: string;
}

/** The targets the editor offers — tabs of this page with address names, pages of the app. */
export function zielVorschlaege(
  elemente: ReadonlyArray<{ element_type: string; config: unknown }>,
  seiten: readonly SeiteRef[],
  appSlug: string | undefined,
  sprache: string = DEFAULT_LOCALE
): {
  reiter: Array<{ wert: string; text: string }>;
  seiten: Array<{ wert: string; text: string }>;
} {
  const reiter: Array<{ wert: string; text: string }> = [];
  for (const el of elemente) {
    if (el.element_type !== 'tabs') continue;
    const cfg = (el.config ?? {}) as { urlKey?: unknown; tabs?: unknown };
    const name = typeof cfg.urlKey === 'string' ? cfg.urlKey.trim() : '';
    if (!/^[A-Za-z0-9_-]+$/.test(name) || !Array.isArray(cfg.tabs)) continue;
    (cfg.tabs as ReiterRef[]).forEach((tab, i) => {
      const kennung =
        typeof tab?.key === 'string' && tab.key.trim() !== '' ? tab.key.trim() : `${i + 1}`;
      const text = typeof tab?.label === 'string' && tab.label !== '' ? tab.label : kennung;
      reiter.push({ wert: `#${name}=${kennung}`, text });
    });
  }
  const liste = appSlug
    ? seiten
        .filter((s) => s.is_active !== false)
        .map((s) => ({
          wert: `/${appSlug}/${s.slug}`,
          text: pageText(s.meta?.title, sprache) || s.slug,
        }))
    : [];
  return { reiter, seiten: liste };
}

export function ZielFeld({
  value,
  onChange,
  fieldKey,
  placeholder,
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  fieldKey: string;
  placeholder?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const appId = useEditorStore((s) => s.appId);
  const elemente = useEditorStore((s) => s.elements);
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: seiten } = useQuery({
    queryKey: ['admin-pages', appId],
    queryFn: () => api.get<{ data: SeiteRef[] }>(`/api/admin/apps/${appId}/pages`),
    select: (r) => r.data,
    enabled: appId !== null,
  });
  const vorschlaege = zielVorschlaege(elemente, seiten ?? [], params.appSlug, i18n.language);
  const aktuell = typeof value === 'string' ? value : '';
  return (
    <div className="space-y-1">
      <input
        data-testid={`cfg-${fieldKey}`}
        type="text"
        value={aktuell}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        className={EINGABE}
      />
      {(vorschlaege.reiter.length > 0 || vorschlaege.seiten.length > 0) && (
        <select
          data-testid={`cfg-${fieldKey}-wahl`}
          value=""
          aria-label={t('editor.linkTarget.choose')}
          onChange={(e) => {
            if (e.target.value !== '') onChange(e.target.value);
          }}
          className={`${EINGABE} text-content-muted`}
        >
          <option value="">{t('editor.linkTarget.choose')}</option>
          {vorschlaege.reiter.length > 0 && (
            <optgroup label={t('editor.linkTarget.tabs')}>
              {vorschlaege.reiter.map((r) => (
                <option key={r.wert} value={r.wert}>
                  {r.text} ({r.wert})
                </option>
              ))}
            </optgroup>
          )}
          {vorschlaege.seiten.length > 0 && (
            <optgroup label={t('editor.linkTarget.pages')}>
              {vorschlaege.seiten.map((s) => (
                <option key={s.wert} value={s.wert}>
                  {s.text} ({s.wert})
                </option>
              ))}
            </optgroup>
          )}
        </select>
      )}
    </div>
  );
}
