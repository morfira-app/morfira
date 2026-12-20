import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useConfigSchema } from './hooks/use-config-schema.js';
import { localizeSchemaField, schemaDrawerName } from '../../lib/schema-texte.js';
import { buildConfigPatch, getConfigValue } from './config-path.js';
import { FieldRow, DynamicField, LocalizableField } from './config-field-render.js';
import AllSettingsDialog from './AllSettingsDialog.js';
import {
  FACET_ORDER,
  facetOf,
  groupByFacet,
  isFieldVisible,
  rankOf,
  type FacetGroup,
} from './config-facets.js';
import { collectConfigFieldIssues, issuesForField, isFieldSet } from '@morfira/builder-shared';
import type { ConfigFacet, ConfigSchemaField } from '@morfira/types';

interface Props {
  elementType: string;
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}

/** The label of a field — already in the UI language (`localizeSchemaField`). */
function fieldLabel(field: ConfigSchemaField): string {
  return field.definition.label;
}

/** The technical names come from the database in German; the UI translates them. */
function facetLabel(t: TFunction, facet: ConfigFacet): string {
  return t(`configForm.facet.${facet}`, { defaultValue: facet });
}

/**
 * The value of a field as the panel shows it: stored, otherwise the schema's default.
 *
 * **It is read from the configuration, not from an intermediate form state.** Until 2026-10
 * react-hook-form held every value a second time; its `useController`, however, returns the
 * **original** `defaultValues` state for `undefined`. Every editor that reports `undefined` to
 * clear — the last row action via ✕, deselecting "Zeilen-Klick" (row click), clearing the sort —
 * then showed the old entry again, and the next change wrote it back. The configuration in the
 * editor store is the one truth; a second state next to it can only contradict it.
 */
export function shownValue(config: Record<string, unknown>, field: ConfigSchemaField): unknown {
  return getConfigValue(config, field.field_key) ?? field.definition.defaultValue;
}

/**
 * The values the visibility conditions (`dependsOn`) are evaluated against — flat under the
 * dotted key, **including defaults**: "Einträge pro Seite" (entries per page) depends on
 * "Paginierung" (pagination), and that is on by default without appearing in the configuration.
 */
export function visibilityValues(
  config: Record<string, unknown>,
  schema: readonly ConfigSchemaField[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of schema) out[f.field_key] = shownValue(config, f);
  return out;
}

const MODE_KEY = 'morfira.configForm.mode';

/** Core or all groups — a view choice that should survive switching elements. */
function readMode(): 'core' | 'all' {
  if (typeof localStorage === 'undefined') return 'core';
  return localStorage.getItem(MODE_KEY) === 'all' ? 'all' : 'core';
}
function writeMode(mode: 'core' | 'all'): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // localStorage can be blocked (private mode) — the choice then applies only to this session.
  }
}

/**
 * The properties panel of an element (ADR 0082).
 *
 * The fields are in six groups of fixed order — the same for each of the 61 element types.
 * Before, the order came from the `sort_order` of the first field of each group, which gave 37
 * different orders, and a second attribute (`advanced`) pulled 141 fields out of their
 * groups into a flat catch-all block.
 *
 * Two depths: the **core view** shows the 3–5 most effective fields, the **group view** everything.
 * Above it sits a search — the only way to a field whose group you do not know.
 */
export function ConfigForm({ elementType, config, onChange }: Props) {
  const { t, i18n } = useTranslation();
  const scope = `element.${elementType}`;
  const { data: storedSchema, isLoading } = useConfigSchema(scope);
  // The schema texts in the UI language (ADR 0026, Nachtrag AP5): everything below — panel,
  // search, "all settings" — renders and searches the translated texts.
  const schema = useMemo(
    () => storedSchema?.map((f) => localizeSchemaField(t, i18n.language, f)),
    [storedSchema, t, i18n.language]
  );

  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'core' | 'all'>(readMode);
  const [openExpert, setOpenExpert] = useState<string[]>([]);
  const [showAllDialog, setShowAllDialog] = useState(false);

  if (isLoading) {
    return (
      <div className="space-y-2 p-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-8 bg-surface-muted rounded animate-pulse" />
        ))}
      </div>
    );
  }

  if (!schema || schema.length === 0) {
    return (
      <div className="p-3 text-xs text-content-faint text-center">
        {t('configForm.noSchema', { type: elementType })}
      </div>
    );
  }

  /**
   * Interactions from the schema (ADR 0072). Evaluation runs against the **stored** config
   * in its nested form — the form the runtime reads as well.
   */
  const fieldIssues = collectConfigFieldIssues(config, schema);

  const values = visibilityValues(config, schema);
  const visible = schema.filter((f) => isFieldVisible(f, values));
  const primary = visible.filter((f) => rankOf(f) === 'primary');
  const hasCore = primary.length > 0;

  const renderField = (f: ConfigSchemaField) => {
    const help = f.definition.helpText ?? '';
    const issues = issuesForField(fieldIssues, f.field_key);
    const isSwitch = f.definition.type === 'boolean';
    return (
      <FieldRow
        key={f.field_key}
        label={fieldLabel(f)}
        inline={isSwitch}
        {...(help ? { helpText: help } : {})}
        {...(issues.length > 0 ? { issues, scope } : {})}
      >
        {f.definition.localizable ? (
          <LocalizableField
            def={f.definition}
            value={shownValue(config, f)}
            onChange={(val) => onChange(buildConfigPatch(config, f.field_key, val))}
          />
        ) : (
          <DynamicField
            def={f.definition}
            fieldKey={f.field_key}
            scope={scope}
            value={shownValue(config, f)}
            // Writing goes through the dotted path (`options.x` → `config.options.x`),
            // siblings under the same parent key are preserved.
            onChange={(val) => onChange(buildConfigPatch(config, f.field_key, val))}
          />
        )}
      </FieldRow>
    );
  };

  // ── Search: across label, help text and field key of all groups ──────────
  if (query.trim()) {
    const hits = searchFields(schema, query, fieldLabel);
    return (
      <div className="text-sm">
        <SearchBox value={query} onChange={setQuery} />
        <p className="px-3 pb-1 text-[11px] text-content-faint">
          {hits.length === 0
            ? t('configForm.searchEmpty')
            : t('configForm.searchHits', {
                count: hits.length,
                facets: [...new Set(hits.map((f) => facetLabel(t, facetOf(f))))].join(', '),
              })}
        </p>
        <div className="space-y-2 px-3 pb-3">
          {hits.map((f) => (
            <div key={f.field_key}>
              <p className="text-[10px] uppercase tracking-wide text-content-faint">
                {facetLabel(t, facetOf(f))}
              </p>
              {renderField(f)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const facets = groupByFacet(visible);

  return (
    <div className="text-sm">
      <SearchBox value={query} onChange={setQuery} />

      {mode === 'core' && hasCore ? (
        <FieldGroup
          label={t('configForm.core')}
          anchor="core"
          badge={t('configForm.coreCount', { count: primary.length, total: visible.length })}
        >
          {primary.map(renderField)}
        </FieldGroup>
      ) : (
        facets.map((group) => (
          <FacetSection
            key={group.facet}
            group={group}
            config={config}
            label={facetLabel(t, group.facet)}
            openExpert={openExpert}
            onToggleExpert={(id) =>
              setOpenExpert((prev) =>
                prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
              )
            }
            renderField={renderField}
          />
        ))
      )}

      <div className="flex items-center gap-2 px-3 pb-3 pt-1">
        {hasCore && (
          <button
            type="button"
            onClick={() => {
              const next = mode === 'core' ? 'all' : 'core';
              setMode(next);
              writeMode(next);
            }}
            className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
          >
            {mode === 'core' ? t('configForm.showAllFacets') : t('configForm.showCore')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowAllDialog(true)}
          className="ml-auto text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
        >
          {t('configForm.allSettings')}
        </button>
      </div>

      {showAllDialog && (
        <AllSettingsDialog
          facets={facets}
          elementType={elementType}
          config={config}
          facetLabel={(f) => facetLabel(t, f)}
          renderField={renderField}
          onClose={() => setShowAllDialog(false)}
        />
      )}
    </div>
  );
}

// ── Suche ────────────────────────────────────────────────────────────────────

/**
 * A field can also be found via its help text and its technical key: whoever searches for
 * "Dateiname" (file name) need not know that the field sits in the *Ausgabe* (output) group — and
 * whoever knows `exportFileName` from the docs finds it as well.
 */
export function searchFields(
  schema: readonly ConfigSchemaField[],
  query: string,
  label: (f: ConfigSchemaField) => string
): ConfigSchemaField[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return schema.filter((f) =>
    [label(f), f.definition.helpText ?? '', f.field_key].join(' ').toLowerCase().includes(q)
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="px-3 pt-2 pb-1">
      <div className="flex items-center gap-1.5 px-2 py-1 rounded border border-edge bg-surface-sunken">
        <svg
          className="w-3 h-3 text-content-faint shrink-0"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
        <input
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('configForm.searchPlaceholder')}
          className="w-full bg-transparent text-xs text-content focus:outline-none"
        />
      </div>
    </div>
  );
}

// ── Groups ───────────────────────────────────────────────────────────────────

interface FacetSectionProps {
  group: FacetGroup;
  label: string;
  config: Record<string, unknown>;
  openExpert: string[];
  onToggleExpert: (id: string) => void;
  renderField: (f: ConfigSchemaField) => React.ReactNode;
}

/**
 * A group with its drawers. Advanced fields stay **here** and sit behind
 * "+ n weitere" (+ n more) — they no longer move into a catch-all block unrelated to their group.
 */
function FacetSection({
  group,
  label,
  config,
  openExpert,
  onToggleExpert,
  renderField,
}: FacetSectionProps) {
  const { t } = useTranslation();
  const setCount = group.fields.filter((f) =>
    isFieldSet(getConfigValue(config, f.field_key))
  ).length;
  return (
    <FieldGroup
      label={label}
      anchor={group.facet}
      index={FACET_ORDER.indexOf(group.facet) + 1}
      {...(setCount > 0 ? { badge: t('configForm.setCount', { count: setCount }) } : {})}
    >
      {group.drawers.map((drawer) => {
        const id = `${group.facet}:${drawer.name ?? ''}`;
        const open = openExpert.includes(id);
        const shown = drawer.fields.filter((f) => rankOf(f) !== 'expert');
        const expert = drawer.fields.filter((f) => rankOf(f) === 'expert');
        return (
          <div key={id} className="space-y-2" data-drawer={drawer.name ?? undefined}>
            {drawer.name && (
              <p className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-content-faint">
                {schemaDrawerName(t, drawer.name)}
                <span className="flex-1 h-px bg-edge" />
              </p>
            )}
            {shown.map(renderField)}
            {expert.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onToggleExpert(id)}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {open
                    ? t('configForm.fewerFields')
                    : t('configForm.moreFields', { count: expert.length })}
                </button>
                {open && expert.map(renderField)}
              </>
            )}
          </div>
        );
      })}
    </FieldGroup>
  );
}

function FieldGroup({
  label,
  index,
  badge,
  anchor,
  children,
}: {
  label: string;
  index?: number;
  badge?: string;
  /** Stable anchor for tests and jump marks — the group name, not its translation. */
  anchor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-edge pb-3 mb-3 last:border-0" data-facet={anchor}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-content-faint uppercase tracking-wide px-3 py-1">
        {index !== undefined && <span className="text-blue-600 dark:text-blue-400">{index}</span>}
        {label}
        {badge && (
          <span className="ml-auto text-[9px] font-normal normal-case tracking-normal px-1 rounded border border-edge text-content-subtle">
            {badge}
          </span>
        )}
      </p>
      <div className="space-y-2 px-3">{children}</div>
    </div>
  );
}
