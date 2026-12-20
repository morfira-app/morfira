import { useTranslation } from 'react-i18next';

import type { DraftLock, SchemaDraft } from '../schema-editor/schema-draft.js';

const inputCls =
  'rounded border border-edge bg-surface px-2 py-1 text-xs text-content focus:outline-none focus:ring-1 focus:ring-accent';

/** Field types that locking can attach to (like `collectionSchemaIssues`, ADR 0320). */
const LOCK_TYPES = new Set(['select', 'text', 'boolean']);

interface Props {
  draft: SchemaDraft;
  onChange: (
    patch: Partial<{
      lock: DraftLock | null;
      retentionYears: number | null;
      appendOnly: boolean;
      parentLockRowId: string | null;
    }>
  ) => void;
}

/**
 * Locking, retention obligation (ADR 0320) and “nur anhängen” (append only) (ADR 0406) in the “Struktur” (structure) tab —
 * rules of the table that the database enforces for every write path. Like the combinations, the lock field
 * and the changeable fields hang on the rows, not on names. Saving goes through the impact check;
 * the server rejects loosening as long as a record is locked, must be retained, or
 * the table is append-only and has rows.
 */
export default function StructureProtection({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const benannt = draft.fields.filter((f) => f.name.trim());
  const kandidaten = benannt.filter((f) => LOCK_TYPES.has(f.type));
  // Lock with the parent record (ADR 0501) — only on a reference field.
  const verweise = benannt.filter((f) => f.type === 'reference');
  const lock = draft.lock;
  const sperrfeld = lock ? benannt.find((f) => f.rowId === lock.fieldRowId) : undefined;
  const set = (next: Partial<{ lock: DraftLock | null; retentionYears: number | null }>) =>
    onChange({ lock: draft.lock, retentionYears: draft.retentionYears, ...next });

  const feldWaehlen = (rowId: string) => {
    const f = benannt.find((x) => x.rowId === rowId);
    set({
      lock: {
        fieldRowId: rowId,
        values: f?.type === 'boolean' ? ['true'] : [],
        editable: (lock?.editable ?? []).filter((id) => id !== rowId),
      },
    });
  };
  const wertUmschalten = (v: string) =>
    lock &&
    set({
      lock: {
        ...lock,
        values: lock.values.includes(v) ? lock.values.filter((x) => x !== v) : [...lock.values, v],
      },
    });
  const editierbarUmschalten = (rowId: string) =>
    lock &&
    set({
      lock: {
        ...lock,
        editable: lock.editable.includes(rowId)
          ? lock.editable.filter((x) => x !== rowId)
          : [...lock.editable, rowId],
      },
    });

  return (
    <section data-testid="structure-protection" className="space-y-3">
      <h3 className="text-sm font-medium text-content">{t('database.structure.protection')}</h3>
      <p className="text-xs text-content-subtle">{t('database.structure.protectionHint')}</p>

      <div className="space-y-1">
        <label className="flex items-center gap-2 text-xs text-content">
          <input
            type="checkbox"
            data-testid="structure-append-only"
            checked={draft.appendOnly}
            onChange={(e) => onChange({ appendOnly: e.target.checked })}
          />
          <span className="font-medium">{t('database.structure.appendOnly')}</span>
        </label>
        <p className="ml-6 text-xs text-content-subtle">{t('database.structure.appendOnlyHint')}</p>
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-xs text-content">
          <input
            type="checkbox"
            data-testid="structure-lock-on"
            checked={lock !== null}
            disabled={kandidaten.length === 0 && lock === null}
            onChange={(e) =>
              e.target.checked && kandidaten[0]
                ? feldWaehlen(kandidaten[0].rowId)
                : set({ lock: null })
            }
          />
          <span className="font-medium">{t('database.structure.lock')}</span>
          {kandidaten.length === 0 && lock === null && (
            <span className="text-content-subtle">{t('database.structure.lockNoField')}</span>
          )}
        </label>

        {lock && (
          <div className="ml-6 space-y-2">
            <label className="flex flex-wrap items-center gap-2 text-xs text-content">
              {t('database.structure.lockField')}
              <select
                data-testid="structure-lock-field"
                className={inputCls}
                value={lock.fieldRowId}
                onChange={(e) => feldWaehlen(e.target.value)}
              >
                {!sperrfeld && <option value={lock.fieldRowId}>—</option>}
                {kandidaten.map((f) => (
                  <option key={f.rowId} value={f.rowId}>
                    {f.name.trim()}
                  </option>
                ))}
              </select>
            </label>

            {sperrfeld?.type === 'select' && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-content">
                <span>{t('database.structure.lockValues')}</span>
                {(sperrfeld.options ?? []).map((o) => (
                  <label key={o} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      data-testid={`structure-lock-value-${o}`}
                      checked={lock.values.includes(o)}
                      onChange={() => wertUmschalten(o)}
                    />
                    <span className="font-mono">{o}</span>
                  </label>
                ))}
              </div>
            )}
            {sperrfeld?.type === 'text' && (
              <label className="flex flex-wrap items-center gap-2 text-xs text-content">
                {t('database.structure.lockValues')}
                <input
                  data-testid="structure-lock-values-text"
                  className={`${inputCls} min-w-[16rem] font-mono`}
                  value={lock.values.join(', ')}
                  placeholder={t('database.structure.lockValuesPlaceholder')}
                  onChange={(e) =>
                    set({
                      lock: { ...lock, values: e.target.value.split(',').map((v) => v.trim()) },
                    })
                  }
                />
              </label>
            )}
            {sperrfeld?.type === 'boolean' && (
              <p className="text-xs text-content-muted">{t('database.structure.lockBoolean')}</p>
            )}
            {lock.values.filter((v) => v.trim()).length === 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {t('database.structure.lockNoValue')}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-content">
              <span>{t('database.structure.lockEditable')}</span>
              {benannt
                .filter((f) => f.rowId !== lock.fieldRowId)
                .map((f) => (
                  <label key={f.rowId} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      data-testid={`structure-lock-editable-${f.name.trim()}`}
                      checked={lock.editable.includes(f.rowId)}
                      onChange={() => editierbarUmschalten(f.rowId)}
                    />
                    <span className="font-mono">{f.name.trim()}</span>
                  </label>
                ))}
            </div>
          </div>
        )}
      </div>

      {verweise.length > 0 && (
        <div className="space-y-1">
          <label className="flex flex-wrap items-center gap-2 text-xs text-content">
            <input
              type="checkbox"
              data-testid="structure-parent-lock-on"
              checked={draft.parentLockRowId != null}
              onChange={(e) =>
                onChange({ parentLockRowId: e.target.checked ? verweise[0]!.rowId : null })
              }
            />
            <span className="font-medium">{t('database.structure.parentLock')}</span>
            {draft.parentLockRowId != null && (
              <select
                data-testid="structure-parent-lock-field"
                aria-label={t('database.structure.parentLockField')}
                className={inputCls}
                value={draft.parentLockRowId ?? ''}
                onChange={(e) => onChange({ parentLockRowId: e.target.value })}
              >
                {verweise.map((f) => (
                  <option key={f.rowId} value={f.rowId}>
                    {f.name.trim()}
                    {f.reference?.collection ? ` → ${f.reference.collection}` : ''}
                  </option>
                ))}
              </select>
            )}
          </label>
          <p className="ml-6 text-xs text-content-subtle">
            {t('database.structure.parentLockHint')}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs text-content">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            data-testid="structure-retention-on"
            checked={draft.retentionYears !== null}
            onChange={(e) => set({ retentionYears: e.target.checked ? 8 : null })}
          />
          <span className="font-medium">{t('database.structure.retention')}</span>
        </label>
        {draft.retentionYears !== null && (
          <>
            <input
              type="number"
              min={1}
              max={30}
              data-testid="structure-retention-years"
              aria-label={t('database.structure.retentionYears')}
              className={`${inputCls} w-16`}
              value={draft.retentionYears}
              onChange={(e) => {
                const n = Math.round(Number(e.target.value));
                set({ retentionYears: Number.isFinite(n) ? Math.min(30, Math.max(1, n)) : 8 });
              }}
            />
            <span>{t('database.structure.retentionYears')}</span>
          </>
        )}
      </div>
      {draft.retentionYears !== null && (
        <p className="text-xs text-content-subtle">
          {t(lock ? 'database.structure.retentionHintLock' : 'database.structure.retentionHint', {
            years: draft.retentionYears,
          })}
        </p>
      )}
    </section>
  );
}
