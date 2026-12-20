import { useTranslation } from 'react-i18next';
import { CornerLeftUp } from 'lucide-react';
import { elementLabel } from '../elements/element-label.js';
import { useEditorStore } from './editor-store.js';
import { elternVon, faecher } from './container-bearbeiten.js';

/**
 * "Liegt in Reiter ‚Neues Buch' von tabs_6" (located in tab "Neues Buch" of tabs_6) — back to the container with one click (ADR 0362).
 * A container child has no grid card; without this path you could only get back to the container from its
 * properties via the canvas.
 */
export function ElternHinweis({ elementId }: { elementId: number }) {
  const { t } = useTranslation();
  const elements = useEditorStore((s) => s.elements);
  const ort = elternVon(elements, elementId);
  if (!ort) return null;
  const container = elements.find((e) => e.id === ort.containerId);
  if (!container) return null;
  const fach = faecher(container)[ort.fach];
  const name = container.ref_name ?? elementLabel(t, container.element_type);
  return (
    <button
      type="button"
      onClick={() => {
        useEditorStore.getState().setAktivesFach(container.id, ort.fach);
        useEditorStore.getState().selectElement(container.id);
      }}
      className="mt-0.5 flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-700 dark:text-blue-400"
      data-testid="eltern-hinweis"
    >
      <CornerLeftUp className="h-3 w-3" aria-hidden="true" />
      {fach?.label
        ? t('editor.container.inSlot', { slot: fach.label, container: name })
        : t('editor.container.inContainer', { container: name })}
    </button>
  );
}
