import { useTranslation } from 'react-i18next';
import { CheckCircle2, Compass } from 'lucide-react';

import type { SchemaFocus, SchemaFocusGuide, SchemaFocusStep } from './schema-focus.js';

/**
 * The guide above the field table when the dialog was opened from a finding of the creation check
 * (ADR 0258): the reason in one sentence, then the steps that resolve it — as buttons that change the
 * **draft**. Saving still happens as always via “Speichern” (save), with the impact check.
 */
export default function SchemaFocusPanel({
  focus,
  guide,
  onStep,
}: {
  focus: SchemaFocus;
  guide: SchemaFocusGuide;
  onStep: (step: SchemaFocusStep) => void;
}) {
  const { t } = useTranslation();
  const label = guide.field?.label?.trim() || focus.field;

  if (!guide.field) {
    return (
      <div className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
        {t('schemaFocus.fieldMissing', { field: focus.field })}
      </div>
    );
  }

  return (
    <section
      data-testid="schema-focus"
      className="mb-4 rounded border border-blue-300 bg-blue-50 p-3 text-sm text-blue-950 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-100"
    >
      <p className="mb-1 flex items-center gap-1.5 font-semibold">
        <Compass className="h-4 w-4" />
        {t(`schemaFocus.title.${focus.reason}`, { field: label })}
      </p>
      <p className="mb-2">{t(`schemaFocus.why.${focus.reason}`, { field: label })}</p>

      {guide.resolved ? (
        <p className="flex items-center gap-1.5 font-medium text-green-800 dark:text-green-300">
          <CheckCircle2 className="h-4 w-4" />
          {t('schemaFocus.resolved')}
        </p>
      ) : (
        <ol className="list-decimal space-y-1.5 pl-5">
          {guide.steps.map((step) => (
            <li key={step}>
              <span>
                {t(
                  step === 'autoValue' && focus.reason === 'constant'
                    ? 'schemaFocus.step.autoValueConstant'
                    : `schemaFocus.step.${step}`,
                  { field: label }
                )}
              </span>
              {step !== 'capture' && (
                <button
                  type="button"
                  onClick={() => onStep(step)}
                  className="ml-2 rounded border border-blue-300 bg-surface px-2 py-0.5 text-xs text-content hover:bg-surface-muted dark:border-blue-800"
                >
                  {t(`schemaFocus.action.${step}`)}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
