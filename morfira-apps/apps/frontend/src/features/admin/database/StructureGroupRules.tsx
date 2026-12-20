import { useTranslation } from 'react-i18next';

import type { SchemaDraft } from '../schema-editor/schema-draft.js';

interface Props {
  draft: SchemaDraft;
}

/**
 * Rules across several rows in the “Struktur” (structure) tab (ADR 0412) — display only: only once, never
 * overlapping, at most n. They are maintained via the data model (`define_collection`, bundle);
 * saving here leaves them alone, and renamed fields move along. Without this list the
 * admin would not know why an appointment is rejected.
 */
export default function StructureGroupRules({ draft }: Props) {
  const { t } = useTranslation();
  if (draft.groupRules.length === 0) return null;
  return (
    <section data-testid="structure-group-rules" className="space-y-2">
      <h3 className="text-sm font-medium text-content">{t('database.structure.groupRules')}</h3>
      <p className="text-xs text-content-subtle">{t('database.structure.groupRulesHint')}</p>
      <ul className="space-y-1.5">
        {draft.groupRules.map((r) => (
          <li
            key={r.name}
            data-testid={`structure-group-rule-${r.name}`}
            className="rounded border border-edge px-3 py-2 text-xs"
          >
            <p className="font-medium text-content">
              {t(`database.structure.groupRuleKind_${r.kind}`, {
                group: (r.groupBy ?? []).join(', ') || '—',
                start: r.start ?? '',
                end: r.end ?? '',
                max:
                  r.max === undefined
                    ? ''
                    : typeof r.max === 'number'
                      ? String(r.max)
                      : `${r.max.via} → ${r.max.field}`,
              })}
            </p>
            {r.when && (
              <p className="text-content-subtle">
                {t('database.structure.groupRuleWhen', { when: r.when })}
              </p>
            )}
            <p className="text-content-subtle">„{r.message}“</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
