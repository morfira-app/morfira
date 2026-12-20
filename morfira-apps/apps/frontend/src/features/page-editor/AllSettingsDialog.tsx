import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { getConfigValue } from './config-path.js';
import { isFieldSet } from '@morfira/builder-shared';
import { rankOf, type FacetGroup } from './config-facets.js';
import { elementLabel } from '../elements/element-label.js';
import { schemaDrawerName } from '../../lib/schema-texte.js';
import type { ConfigFacet, ConfigSchemaField } from '@morfira/types';

interface Props {
  facets: FacetGroup[];
  elementType: string;
  config: Record<string, unknown>;
  facetLabel: (facet: ConfigFacet) => string;
  renderField: (field: ConfigSchemaField) => React.ReactNode;
  onClose: () => void;
}

/**
 * All settings of an element side by side (ADR 0082) — in the same order of groups as the
 * panel, just multi-column.
 *
 * Deliberately an overlay window and not a wider sidebar: the four builder shells share `w-72`
 * (rule 19a), and while building the canvas should stay visible. Here **nothing** is hidden —
 * advanced fields are open too, because whoever opens this view is looking for completeness.
 */
export default function AllSettingsDialog({
  facets,
  elementType,
  config,
  facetLabel,
  renderField,
  onClose,
}: Props) {
  const { t } = useTranslation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const total = facets.reduce((n, f) => n + f.fields.length, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="bg-surface rounded-lg shadow-xl w-full max-w-5xl max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b border-edge">
          <h2 className="text-sm font-semibold text-content">
            {t('configForm.allSettingsTitle', {
              element: elementLabel(t, elementType),
              count: total,
            })}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="ml-auto p-1 rounded text-content-subtle hover:bg-surface-muted"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 grid gap-x-6 gap-y-4 [grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))] items-start">
          {facets.map((group) => {
            const setCount = group.fields.filter((f) =>
              isFieldSet(getConfigValue(config, f.field_key))
            ).length;
            return (
              <section key={group.facet} className="min-w-0" data-facet={group.facet}>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-content-faint uppercase tracking-wide mb-2">
                  {facetLabel(group.facet)}
                  {setCount > 0 && (
                    <span className="ml-auto text-[9px] font-normal normal-case tracking-normal px-1 rounded border border-edge text-content-subtle">
                      {t('configForm.setCount', { count: setCount })}
                    </span>
                  )}
                </p>
                <div className="space-y-2">
                  {group.drawers.map((drawer) => (
                    <div key={drawer.name ?? ''} className="space-y-2">
                      {drawer.name && (
                        <p className="text-[10px] uppercase tracking-wide text-content-faint">
                          {schemaDrawerName(t, drawer.name)}
                        </p>
                      )}
                      {/* First the common fields, then the advanced ones — the same
                          order as in the panel, just without the "+ n weitere" (+ n more). */}
                      {[...drawer.fields]
                        .sort(
                          (a, b) => Number(rankOf(a) === 'expert') - Number(rankOf(b) === 'expert')
                        )
                        .map(renderField)}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
