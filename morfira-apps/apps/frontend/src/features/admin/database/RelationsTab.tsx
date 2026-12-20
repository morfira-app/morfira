import { useTranslation } from 'react-i18next';

import type { Relations } from './database-model.js';

interface Props {
  relations: Relations;
  /** The schema of the object being viewed — targets in the same schema appear without a prefix. */
  schema: string;
}

/**
 * “Beziehungen” (relations) tab: the foreign keys in both directions — what this table points to and
 * who points to it. The second is the question before deleting or renaming.
 */
export default function RelationsTab({ relations, schema }: Props) {
  const { t } = useTranslation();
  const q = (s: string, table: string) => (s === schema ? table : `${s}.${table}`);
  if (relations.outgoing.length === 0 && relations.incoming.length === 0) {
    return <p className="text-sm text-content-muted">{t('database.noRelations')}</p>;
  }
  return (
    <div className="space-y-4 text-sm" data-testid="database-relations">
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase text-content-subtle">
          {t('database.relationsOutgoing')}
        </h3>
        {relations.outgoing.length === 0 ? (
          <p className="text-content-faint">—</p>
        ) : (
          <ul className="space-y-1">
            {relations.outgoing.map((fk) => (
              <li key={`o:${fk.column}`} className="font-mono text-content-muted">
                {fk.column} → {q(fk.refSchema, fk.refTable)}.{fk.refColumn}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase text-content-subtle">
          {t('database.relationsIncoming')}
        </h3>
        {relations.incoming.length === 0 ? (
          <p className="text-content-faint">—</p>
        ) : (
          <ul className="space-y-1">
            {relations.incoming.map((fk) => (
              <li
                key={`i:${fk.schema}.${fk.table}.${fk.column}`}
                className="font-mono text-content-muted"
              >
                {q(fk.schema, fk.table)}.{fk.column} → {fk.refColumn}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
