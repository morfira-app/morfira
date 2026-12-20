import { useTranslation } from 'react-i18next';
import { FACH_SPALTEN, slotSpanVon } from '@morfira/builder-shared';
import { useEditorStore } from './editor-store.js';
import { elternVon } from './container-bearbeiten.js';
import SegmentedToggle from './SegmentedToggle.js';
import { SLOT_SPAN_STUFEN } from './slot-span.js';

interface Props {
  elementId: number;
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}

/**
 * "Breite im Fach" (width in the slot; ADR 0370) — how much of its tab, step, dialog or container a child
 * occupies. A container child has no layout entry, the geometry above stays empty for it;
 * this field is the only measure there. Full means: remove the field — so a page without
 * narrower children stays exactly the one from before.
 */
export default function SlotSpanField({ elementId, config, onChange }: Props) {
  const { t } = useTranslation();
  const istKind = useEditorStore((s) => elternVon(s.elements, elementId) !== null);
  if (!istKind) return null;

  const span = slotSpanVon(config) ?? FACH_SPALTEN;
  const setzen = (n: number) => {
    const wert = Math.min(FACH_SPALTEN, Math.max(1, Math.round(n)));
    onChange({ slotSpan: wert === FACH_SPALTEN ? undefined : wert });
  };

  return (
    <div className="px-3 py-2 border-b border-edge" data-testid="slot-span-feld">
      <p className="text-xs font-medium text-content-muted mb-1">{t('editor.slotSpan.title')}</p>
      <SegmentedToggle
        label={t('editor.slotSpan.width')}
        options={SLOT_SPAN_STUFEN.map((s) => ({
          value: s.value,
          label: s.label ?? t('editor.slotSpan.full'),
        }))}
        value={String(span)}
        onChange={(v) => setzen(Number(v))}
      />
      <div className="mt-1.5 flex items-center gap-1.5 text-xs text-content-muted">
        <label htmlFor={`slot-span-${elementId}`} className="w-12 shrink-0">
          {t('editor.slotSpan.twelfths')}
        </label>
        <input
          id={`slot-span-${elementId}`}
          type="number"
          min={1}
          max={FACH_SPALTEN}
          value={span}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (e.target.value !== '' && Number.isFinite(n)) setzen(n);
          }}
          className="w-16 px-2 py-1 border border-edge rounded bg-surface text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
        <span className="text-content-faint">/ {FACH_SPALTEN}</span>
      </div>
      <p className="mt-1 text-[11px] text-content-faint">{t('editor.slotSpan.hint')}</p>
    </div>
  );
}
