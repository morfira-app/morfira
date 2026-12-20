import { useTranslation } from 'react-i18next';
import { ElementGeometryFields } from './ElementGeometryFields.js';
import { PageRolesField } from './PageRolesField.js';
import SlotSpanField from './SlotSpanField.js';

interface Props {
  elementId: number;
  config: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  /** For the app roles in the element permission (ADR 0336); without an app no field. */
  appId?: number | null;
  /** Look generation of the app — for the height default of tables (ADR 0476). */
  optikGeneration?: number;
}

const liste = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

/**
 * Group 7 "Platzierung" (placement; ADR 0082) — position, size, the question of when the element reloads, and since
 * ADR 0336 who sees it and who writes through it (like the page permission, only narrowing). A
 * container child has its width in the group instead of the geometry (ADR 0370).
 *
 * It is deliberately **not** in the `config_schema`: geometry and auto-refresh belong to the
 * individual element, not to its type. And it is deliberately **at the end**: formerly
 * "Position & Größe" (position & size) was the first block of every panel, although geometry is dragged on the canvas and
 * rarely searched for there.
 */
export default function PlacementFacet({
  elementId,
  config,
  onChange,
  appId,
  optikGeneration = 1,
}: Props) {
  const { t } = useTranslation();
  const interval = config['refreshIntervalSec'];

  return (
    <div className="border-t border-edge">
      <p className="text-xs font-semibold text-content-faint uppercase tracking-wide px-3 pt-3 pb-1">
        <span className="text-blue-600 dark:text-blue-400 mr-1.5">7</span>
        {t('configForm.facet.Platzierung')}
      </p>

      <ElementGeometryFields elementId={elementId} optikGeneration={optikGeneration} />
      <SlotSpanField elementId={elementId} config={config} onChange={onChange} />

      <div className="px-3 py-2">
        <label className="block text-xs font-medium text-content-muted mb-0.5">
          {t('configForm.refreshIntervalSec')}
        </label>
        <input
          type="number"
          min={0}
          value={typeof interval === 'number' ? String(interval) : ''}
          onChange={(e) => {
            const n = Number(e.target.value);
            onChange({ refreshIntervalSec: e.target.value === '' || n <= 0 ? undefined : n });
          }}
          className="w-full px-2 py-1 border border-edge rounded bg-surface text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
        />
        <p className="mt-0.5 text-[11px] text-content-faint">
          {t('configForm.refreshIntervalHelp')}
        </p>
      </div>

      {appId != null && (
        <div className="flex flex-col gap-3 px-3 py-2">
          <PageRolesField
            appId={appId}
            ziel="element"
            value={liste(config['roles'])}
            onChange={(roles) => onChange({ roles: roles.length ? roles : undefined })}
          />
          <PageRolesField
            appId={appId}
            ziel="element"
            art="schreiben"
            value={liste(config['writeRoles'])}
            onChange={(writeRoles) =>
              onChange({ writeRoles: writeRoles.length ? writeRoles : undefined })
            }
          />
        </div>
      )}
    </div>
  );
}
