import { useTranslation } from 'react-i18next';
import { ListOrdered } from 'lucide-react';
import {
  autoResetValues,
  formatAutoValue,
  suggestAutoReset,
  type RecordAutoValue,
  type RecordField,
} from '@morfira/zod-schemas';

const inputCls =
  'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none';

/** How many upcoming values the preview shows. */
const PREVIEW_COUNT = 3;

/**
 * Settings of an auto value (ADR 0259) below the field row: format, restart, first number,
 * gapless — and below them the **next values**, so that you see the pattern instead of reading it.
 *
 * The preview calculates like the database (`formatAutoValue`, shared cases with
 * `app.collection_auto_format`); it shows the numbers from the first one — where existing data keeps counting,
 * the hint below says so.
 */
export default function SchemaFieldAuto({
  field,
  otherFields = [],
  hasRecords,
  onPatch,
}: {
  field: RecordField & { auto: RecordAutoValue };
  /** The other fields — “erst vergeben, wenn …” (only assign once …) can hang on one of them (ADR 0394). */
  otherFields?: RecordField[];
  hasRecords: boolean;
  onPatch: (patch: Partial<RecordField>) => void;
}) {
  const { t } = useTranslation();
  const auto = field.auto;
  const setAuto = (patch: Partial<RecordAutoValue>) => {
    const next: RecordAutoValue = { ...auto, ...patch };
    for (const key of Object.keys(patch) as Array<keyof RecordAutoValue>) {
      if (patch[key] === undefined) delete next[key];
    }
    onPatch({ auto: next });
  };
  const start = auto.start ?? 1;
  // “Erst vergeben, wenn …” (only assign once …) (ADR 0394): on a field with a state — choice, text, yes/no.
  const zustandsFelder = otherFields.filter(
    (f) => f.name !== '' && (f.type === 'select' || f.type === 'text' || f.type === 'boolean')
  );
  const uebergang = auto.assignOn;
  const uebergangsFeld = zustandsFelder.find((f) => f.name === uebergang?.field);
  const uebergangsWerte =
    uebergangsFeld?.type === 'boolean' ? ['true', 'false'] : uebergangsFeld?.options;
  const setUebergang = (field: string, values: string[]) =>
    setAuto({ assignOn: field === '' ? undefined : { field, values } });
  const preview = Array.from({ length: PREVIEW_COUNT }, (_, i) => formatAutoValue(auto, start + i));

  return (
    <div
      data-testid="schema-field-auto"
      className="space-y-2 border-l-2 border-[var(--accent-linie,var(--app-accent,#2563eb))] bg-surface-sunken px-4 py-3 text-sm"
    >
      <p className="flex items-center gap-1.5 font-medium text-content">
        <ListOrdered className="h-4 w-4" />
        {t('schemaEditor.autoTitle', { field: field.label?.trim() || field.name })}
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <label className="md:col-span-2">
          <span className="mb-1 block text-xs font-medium text-content-muted">
            {t('schemaEditor.autoFormat')}
          </span>
          <input
            className={`${inputCls} font-mono`}
            value={auto.format ?? ''}
            disabled={field.type === 'number'}
            placeholder={t('schemaEditor.autoFormatPlaceholder')}
            onChange={(e) => {
              const format = e.target.value;
              // The format suggests the restart as long as nobody has chosen one.
              setAuto({
                format: format === '' ? undefined : format,
                ...(auto.reset === undefined && format !== ''
                  ? { reset: suggestAutoReset(format) }
                  : {}),
              });
            }}
          />
          <span className="mt-1 block text-xs text-content-subtle">
            {field.type === 'number'
              ? t('schemaEditor.autoFormatNumberHint')
              : t('schemaEditor.autoFormatHint')}
          </span>
        </label>
        <label>
          <span className="mb-1 block text-xs font-medium text-content-muted">
            {t('schemaEditor.autoReset')}
          </span>
          <select
            className={inputCls}
            value={auto.reset ?? 'never'}
            onChange={(e) =>
              setAuto({
                reset:
                  e.target.value === 'never'
                    ? undefined
                    : (e.target.value as RecordAutoValue['reset']),
              })
            }
          >
            {autoResetValues.map((r) => (
              <option key={r} value={r}>
                {t(`schemaEditor.autoReset_${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-xs font-medium text-content-muted">
            {t('schemaEditor.autoStart')}
          </span>
          <input
            type="number"
            min={1}
            className={inputCls}
            value={start}
            onChange={(e) => {
              const n = Math.trunc(Number(e.target.value));
              setAuto({ start: Number.isFinite(n) && n > 1 ? n : undefined });
            }}
          />
        </label>
      </div>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={auto.gapless === true}
          onChange={(e) => setAuto({ gapless: e.target.checked ? true : undefined })}
        />
        <span>
          <span className="font-medium text-content">{t('schemaEditor.autoGapless')}</span>
          <span className="block text-xs text-content-subtle">
            {t('schemaEditor.autoGaplessHint')}
          </span>
        </span>
      </label>
      <div data-testid="schema-field-auto-assign-on" className="space-y-1">
        <span className="block text-xs font-medium text-content-muted">
          {t('schemaEditor.autoAssignOn')}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('schemaEditor.autoAssignOn')}
            className={`${inputCls} w-auto`}
            value={uebergang?.field ?? ''}
            onChange={(e) => setUebergang(e.target.value, [])}
          >
            <option value="">{t('schemaEditor.autoAssignOnCreate')}</option>
            {zustandsFelder.map((f) => (
              <option key={f.name} value={f.name}>
                {f.label?.trim() || f.name}
              </option>
            ))}
          </select>
          {uebergang &&
            (uebergangsWerte && uebergangsWerte.length > 0 ? (
              uebergangsWerte.map((w) => (
                <label key={w} className="flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={uebergang.values.includes(w)}
                    onChange={(e) =>
                      setUebergang(
                        uebergang.field,
                        e.target.checked
                          ? [...uebergang.values, w]
                          : uebergang.values.filter((v) => v !== w)
                      )
                    }
                  />
                  {w}
                </label>
              ))
            ) : (
              <input
                aria-label={t('schemaEditor.autoAssignOnValues')}
                className={`${inputCls} w-auto`}
                placeholder={t('schemaEditor.autoAssignOnValues')}
                value={uebergang.values.join(', ')}
                onChange={(e) =>
                  setUebergang(
                    uebergang.field,
                    e.target.value
                      .split(',')
                      .map((v) => v.trim())
                      .filter((v) => v !== '')
                  )
                }
              />
            ))}
        </div>
        <span className="block text-xs text-content-subtle">
          {t('schemaEditor.autoAssignOnHint')}
        </span>
      </div>
      <p className="text-content-muted">
        {t('schemaEditor.autoPreview', { values: preview.join(' · ') })}
      </p>
      {hasRecords && (
        <p className="text-xs text-content-subtle">{t('schemaEditor.autoExisting')}</p>
      )}
    </div>
  );
}
