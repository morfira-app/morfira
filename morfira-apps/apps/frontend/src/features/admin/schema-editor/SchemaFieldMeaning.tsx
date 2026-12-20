import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import type { RecordField } from '@morfira/zod-schemas';

import type { DraftField, VorschlagsZiel } from './schema-draft.js';

/**
 * Meaning of a field (ADR 0245) — unfolded below its row in the field table.
 *
 * What is written here is read by the AI: description, synonyms, the meaning of individual values, unit and
 * confidentiality. Structurally none of it changes the table. The context layer's baseline
 * most recently failed on exactly the value meanings (`X` = canceled) — which is why choice fields
 * get a separate input per allowed value instead of a free-text list.
 *
 * Open AI suggestions (ADR 0247) are on top: value meanings and confidentiality only apply with
 * “Übernehmen” (accept). Guessed meanings — explained nowhere — are highlighted; in spike V2 the
 * assistant calculated with one such meaning with supreme confidence and was wrong.
 */

const inputCls =
  'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-subtle focus:border-edge-strong focus:outline-none';
const labelCls = 'mb-1 block text-xs font-medium text-content-muted';

const SENSITIVITIES = ['', 'personal', 'confidential'] as const;

/** `value = meaning` per line ↔ object. Lines without `=` drop out. */
function linesToMeanings(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function meaningsToLines(m: Record<string, string> | undefined): string {
  return Object.entries(m ?? {})
    .map(([k, v]) => `${k} = ${v}`)
    .join('\n');
}

interface Props {
  field: DraftField;
  onPatch: (patch: Partial<RecordField>) => void;
  onEntscheide: (ziel: VorschlagsZiel, annehmen: boolean) => void;
}

const knopfCls =
  'flex items-center gap-1 rounded border border-edge px-1.5 py-0.5 text-xs text-content hover:bg-surface-muted';

/** Accept/discard an open suggestion. */
function Entscheidung({ onEntscheide }: { onEntscheide: (annehmen: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <span className="flex shrink-0 gap-1">
      <button type="button" className={knopfCls} onClick={() => onEntscheide(true)}>
        <Check className="h-3 w-3" />
        {t('schemaEditor.suggestAccept')}
      </button>
      <button type="button" className={knopfCls} onClick={() => onEntscheide(false)}>
        <X className="h-3 w-3" />
        {t('schemaEditor.suggestReject')}
      </button>
    </span>
  );
}

export default function SchemaFieldMeaning({ field, onPatch, onEntscheide }: Props) {
  const { t } = useTranslation();
  // Free-text list locally, applied on leaving: when typing “A =” half the line would
  // otherwise be gone again immediately.
  const [lines, setLines] = useState(() => meaningsToLines(field.valueMeanings));
  const options = field.type === 'select' ? (field.options ?? []) : [];
  const offen = Object.entries(field.vorschlag?.valueMeanings ?? {});
  const sensitivity = field.vorschlag?.sensitivity;

  return (
    <div className="grid grid-cols-1 gap-3 bg-surface-sunken px-4 py-3 md:grid-cols-2">
      {(offen.length > 0 || sensitivity) && (
        <div className="rounded border border-amber-300 bg-amber-50 p-2 text-sm md:col-span-2 dark:border-amber-700 dark:bg-amber-900/20">
          <p className="mb-1 text-xs font-semibold text-amber-900 dark:text-amber-200">
            {t('schemaEditor.suggestTitle')}
          </p>
          <ul className="space-y-1">
            {offen.map(([wert, v]) => (
              <li key={wert} className="flex flex-wrap items-center gap-2">
                <span
                  className="w-24 shrink-0 truncate font-mono text-xs text-content"
                  title={wert}
                >
                  {wert}
                </span>
                <span className="min-w-0 flex-1 text-content">{v.bedeutung}</span>
                <span
                  title={t(
                    v.belegt ? 'schemaEditor.suggestBelegtHint' : 'schemaEditor.suggestGeratenHint'
                  )}
                  className={
                    v.belegt
                      ? 'rounded bg-emerald-100 px-1.5 text-xs text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
                      : 'rounded bg-red-100 px-1.5 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-200'
                  }
                >
                  {t(v.belegt ? 'schemaEditor.suggestBelegt' : 'schemaEditor.suggestGeraten')}
                </span>
                <Entscheidung
                  onEntscheide={(annehmen) => {
                    // The free-text list holds its own state — without this line it would show the
                    // accepted meaning only after collapsing.
                    if (annehmen && options.length === 0)
                      setLines((cur) => `${cur}${cur ? '\n' : ''}${wert} = ${v.bedeutung}`);
                    onEntscheide({ wert }, annehmen);
                  }}
                />
              </li>
            ))}
            {sensitivity && (
              <li className="flex flex-wrap items-center gap-2">
                <span
                  className="min-w-0 flex-1 text-content"
                  title={t('schemaEditor.suggestSensitivityHint')}
                >
                  {t('schemaEditor.suggestSensitivity', {
                    value: t(`schemaEditor.sensitivity_${sensitivity}`),
                  })}
                </span>
                <Entscheidung onEntscheide={(annehmen) => onEntscheide('sensitivity', annehmen)} />
              </li>
            )}
          </ul>
        </div>
      )}

      <label className="md:col-span-2">
        <span className={labelCls}>{t('schemaEditor.meaningDescription')}</span>
        <textarea
          className={inputCls}
          rows={2}
          value={field.description ?? ''}
          placeholder={t('schemaEditor.meaningDescriptionPlaceholder')}
          onChange={(e) => onPatch({ description: e.target.value })}
        />
      </label>

      <label>
        <span className={labelCls}>{t('schemaEditor.meaningSynonyms')}</span>
        <input
          className={inputCls}
          value={(field.synonyms ?? []).join(',')}
          placeholder={t('schemaEditor.meaningSynonymsPlaceholder')}
          // Split raw; cleaned up only on save — otherwise the input would swallow
          // the comma after which the next word is to begin.
          onChange={(e) => onPatch({ synonyms: e.target.value.split(',') })}
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className={labelCls}>{t('schemaEditor.meaningUnit')}</span>
          <input
            className={inputCls}
            value={field.unit ?? ''}
            placeholder={t('schemaEditor.meaningUnitPlaceholder')}
            onChange={(e) => onPatch({ unit: e.target.value })}
          />
        </label>
        <label title={t('schemaEditor.meaningSensitivityHint')}>
          <span className={labelCls}>{t('schemaEditor.meaningSensitivity')}</span>
          <select
            className={inputCls}
            value={field.sensitivity ?? ''}
            onChange={(e) => {
              const v = e.target.value as (typeof SENSITIVITIES)[number];
              onPatch({ sensitivity: v === '' ? undefined : v });
            }}
          >
            {SENSITIVITIES.map((s) => (
              <option key={s} value={s}>
                {t(`schemaEditor.sensitivity_${s || 'none'}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="md:col-span-2">
        <span className={labelCls}>{t('schemaEditor.meaningValues')}</span>
        {options.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {options.map((opt) => (
              <label key={opt} className="flex items-center gap-2">
                <span className="w-24 shrink-0 truncate font-mono text-xs text-content" title={opt}>
                  {opt}
                </span>
                <input
                  className={inputCls}
                  value={field.valueMeanings?.[opt] ?? ''}
                  placeholder={t('schemaEditor.meaningValuePlaceholder')}
                  aria-label={t('schemaEditor.meaningValueFor', { value: opt })}
                  onChange={(e) =>
                    onPatch({ valueMeanings: { ...field.valueMeanings, [opt]: e.target.value } })
                  }
                />
              </label>
            ))}
          </div>
        ) : (
          <textarea
            className={`${inputCls} font-mono`}
            rows={2}
            value={lines}
            placeholder={t('schemaEditor.meaningValuesPlaceholder')}
            onChange={(e) => setLines(e.target.value)}
            onBlur={() => onPatch({ valueMeanings: linesToMeanings(lines) })}
          />
        )}
      </div>
    </div>
  );
}
