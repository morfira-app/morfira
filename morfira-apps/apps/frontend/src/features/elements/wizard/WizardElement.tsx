import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ElementProps } from '../registry.js';
import { useReloadContext, childRows } from '../../page-viewer/reload-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import ElementChild from '../ElementChild.js';
import { FlaechenBereich } from '../abschnitt.js';
import { fachKinder, kindSpans, stapelFach } from '../fach-raster.js';
import { useAkzent } from '../akzent.js';

interface StepDef {
  label: string;
  children?: number[]; // element IDs shown in this step
}
interface WizardConfig {
  title?: string;
  steps?: StepDef[];
}

function StepLabel({ label }: { label: string }) {
  return <>{useResolvedTemplate(label)}</>;
}

/**
 * Guided multi-step layout (B5): each step holds a list of child element IDs (like
 * `tabs`/`container`), only the active step is shown. Next/Back navigate, a progress indicator
 * (numbered steps) on top. A pure navigation container — the submit step simply contains the submit
 * element (button/record-form); the inputs before it publish to `page.elements` as usual, so that
 * the submit action reads them.
 */
export default function WizardElement({ element, appId, pageId }: ElementProps) {
  const akzent = useAkzent();
  const cfg = element.config as unknown as WizardConfig;
  const { t } = useTranslation();
  const reload = useReloadContext();
  const steps = cfg.steps ?? [];
  const [idx, setIdx] = useState(0);

  if (steps.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg p-4">
        Wizard (leer) — Schritte in der Konfiguration anlegen
      </div>
    );
  }

  const cur = Math.min(idx, steps.length - 1);
  const step = steps[cur];
  const childIds = step?.children ?? [];
  const fach = stapelFach(kindSpans(childIds), fachKinder(childIds));
  const isFirst = cur === 0;
  const isLast = cur === steps.length - 1;

  return (
    <div className="h-full w-full flex flex-col rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-gray-200 dark:border-gray-700">
        {steps.map((s, i) => (
          <div key={i} className="flex items-center gap-1">
            <span
              className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[11px] font-medium ${
                i === cur
                  ? 'bg-blue-500 text-white'
                  : i < cur
                    ? 'bg-blue-200 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                    : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
              }`}
            >
              {i + 1}
            </span>
            <span
              className={`text-xs ${i === cur ? 'text-gray-800 dark:text-gray-100 font-medium' : 'text-gray-400 dark:text-gray-500'}`}
            >
              <StepLabel label={s.label} />
            </span>
            {i < steps.length - 1 && <span className="text-gray-300 dark:text-gray-600">›</span>}
          </div>
        ))}
      </div>

      <div className={`flex-1 ${fach.className} gap-2 p-3 min-h-0 overflow-auto`}>
        {childIds.length === 0 && (
          <div className="text-xs text-gray-400 dark:text-gray-500">{t('wizard.emptyStep')}</div>
        )}
        {/* The wizard is a surface of its own — no card inside it (ADR 0479). */}
        <FlaechenBereich>
          {childIds.map((childId, i) => (
            <ElementChild
              key={childId}
              elementId={childId}
              childData={childRows(reload, childId)}
              appId={appId}
              pageId={pageId}
              huelle={fach.kinder[i]}
            />
          ))}
        </FlaechenBereich>
      </div>

      <div className="flex justify-between px-3 py-2 border-t border-gray-200 dark:border-gray-700">
        <button
          type="button"
          disabled={isFirst}
          onClick={() => setIdx((c) => Math.max(0, c - 1))}
          className="px-3 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40"
        >
          {t('wizard.back')}
        </button>
        {!isLast && (
          <button
            type="button"
            onClick={() => setIdx((c) => Math.min(steps.length - 1, c + 1))}
            className={`px-3 py-1 text-xs rounded ${akzent('knopfHell')}`}
          >
            {t('wizard.next')}
          </button>
        )}
      </div>
    </div>
  );
}
