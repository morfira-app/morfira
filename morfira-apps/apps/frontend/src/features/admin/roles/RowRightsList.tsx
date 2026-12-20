import { useTranslation } from 'react-i18next';

import type { AppRoleDef, RowRight } from './use-app-roles.js';
import { roleLabel } from './use-app-roles.js';

/**
 * Who sees and who changes which rows (ADR 0629), in the overview of rights below the pages: one line
 * per table with a row rule — the field that names the person, the reference it inherits through,
 * the roles that see or change every row. Read-only; the rule is set in the table's “Struktur” tab.
 */
export function RowRightsList({ zeilen, rollen }: { zeilen: RowRight[]; rollen: AppRoleDef[] }) {
  const { t } = useTranslation();
  if (zeilen.length === 0) return null;
  const name = (r: string) => {
    const rolle = rollen.find((x) => x.name === r);
    return rolle ? roleLabel(rolle, t) : r;
  };
  const rollenText = (rs: string[] | undefined) => (rs ?? []).map(name).join(', ');

  return (
    <section className="mt-6" data-testid="row-rights">
      <h3 className="mb-1 text-sm font-semibold text-content">{t('roles.rows.title')}</h3>
      <p className="mb-2 text-xs text-content-faint">{t('roles.rows.hint')}</p>
      <ul className="space-y-1.5">
        {zeilen.map(({ collection, rowAccess }) => {
          const { see, change } = rowAccess;
          const sehen = [
            see.own ? t('roles.rows.own', { field: see.own.field }) : null,
            see.inherit ? t('roles.rows.inherit', { field: see.inherit.field }) : null,
            see.roles?.length ? t('roles.rows.rolesSee', { roles: rollenText(see.roles) }) : null,
          ].filter(Boolean);
          const aendern = change
            ? [
                change.own ? t('roles.rows.own', { field: change.own.field }) : null,
                change.roles?.length
                  ? t('roles.rows.rolesChange', { roles: rollenText(change.roles) })
                  : null,
              ].filter(Boolean)
            : [];
          return (
            <li
              key={collection}
              className="text-xs text-content"
              data-testid={`row-rights-${collection}`}
            >
              <span className="font-medium">{collection}</span>
              {': '}
              {sehen.length > 0 ? sehen.join('; ') : t('roles.rows.everyone')}
              {change && (
                <>
                  {' · '}
                  {t('roles.rows.change')} {aendern.join('; ')}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
