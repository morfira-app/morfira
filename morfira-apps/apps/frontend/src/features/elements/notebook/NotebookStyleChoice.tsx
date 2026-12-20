import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isNotebookIcon,
  NOTEBOOK_SECTION_COLORS,
  type NotebookSectionColor,
} from '@morfira/zod-schemas';
import { IconPicker } from '../../icons/index.js';
import { FARBE, NotizZeichen, SCHNELLE_ICONS } from './notebook-style.js';

/** The color choice of a section in the context menu (ADR 0529) — palette plus “Keine Farbe” (no color). */
export function FarbWahl({
  value,
  onChange,
}: {
  value: NotebookSectionColor | null;
  onChange: (c: NotebookSectionColor | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <div data-testid="notebook-color-choice">
      <div className="grid grid-cols-5 gap-1">
        {NOTEBOOK_SECTION_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="menuitem"
            data-color={c}
            aria-pressed={value === c}
            title={t(`notebook.color.${c}`)}
            aria-label={t(`notebook.color.${c}`)}
            onClick={() => onChange(c)}
            className={`flex h-8 items-center justify-center rounded hover:bg-surface-muted ${
              value === c ? 'ring-2 ring-inset ring-edge-strong' : ''
            }`}
          >
            <span className={`h-4 w-4 rounded-full ${FARBE[c].punkt}`} />
          </button>
        ))}
      </div>
      <button
        type="button"
        role="menuitem"
        className="mt-1 w-full rounded px-2 py-1 text-left text-sm hover:bg-surface-muted"
        onClick={() => onChange(null)}
      >
        {t('notebook.menuNoColor')}
      </button>
    </div>
  );
}

/**
 * The icon choice (ADR 0529) for pages and sections: quick emojis, a character of your own and the
 * platform's symbol library (ADR 0006). What is chosen is checked by the same rule as Core.
 */
export function IconWahl({
  value,
  color,
  onChange,
}: {
  value: string | null;
  color?: NotebookSectionColor | null;
  onChange: (icon: string | null) => void;
}) {
  const { t } = useTranslation();
  const [eigenes, setEigenes] = useState('');
  const gueltig = isNotebookIcon(eigenes.trim());
  return (
    <div data-testid="notebook-icon-choice">
      <div className="grid grid-cols-6 gap-1">
        {SCHNELLE_ICONS.map((i) => (
          <button
            key={i}
            type="button"
            role="menuitem"
            aria-pressed={value === i}
            onClick={() => onChange(i)}
            className={`flex h-8 items-center justify-center rounded text-base hover:bg-surface-muted ${
              value === i ? 'ring-2 ring-inset ring-edge-strong' : ''
            }`}
          >
            {i}
          </button>
        ))}
      </div>
      <form
        className="mt-2 flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (gueltig) onChange(eigenes.trim());
        }}
      >
        <input
          value={eigenes}
          onChange={(e) => setEigenes(e.target.value)}
          maxLength={16}
          aria-label={t('notebook.iconCustom')}
          placeholder={t('notebook.iconCustom')}
          className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 text-sm"
        />
        <button
          type="submit"
          disabled={!gueltig}
          className="rounded bg-accent px-2 py-1 text-xs text-accent-contrast disabled:opacity-40"
        >
          {t('notebook.iconApply')}
        </button>
      </form>
      <div className="mt-2">
        <div className="mb-1 text-xs text-content-muted">{t('notebook.iconLibrary')}</div>
        <IconPicker
          value={
            value && !SCHNELLE_ICONS.includes(value as (typeof SCHNELLE_ICONS)[number]) ? value : ''
          }
          onChange={(v) => onChange(v || null)}
        />
      </div>
      {value && (
        <button
          type="button"
          role="menuitem"
          className="mt-2 flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-surface-muted"
          onClick={() => onChange(null)}
        >
          <NotizZeichen icon={value} color={color ?? null} />
          {t('notebook.menuNoIcon')}
        </button>
      )}
    </div>
  );
}
