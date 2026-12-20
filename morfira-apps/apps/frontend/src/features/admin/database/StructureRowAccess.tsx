import { useQuery } from '@tanstack/react-query';
import type { Application } from '@morfira/types';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { roleLabel, useAppRoles } from '../roles/use-app-roles.js';
import type { DraftRowAccess, SchemaDraft } from '../schema-editor/schema-draft.js';

const inputCls =
  'rounded border border-edge bg-surface px-2 py-1 text-xs text-content focus:outline-none focus:ring-1 focus:ring-accent';

interface Props {
  appId: number;
  draft: SchemaDraft;
  onChange: (rowAccess: DraftRowAccess) => void;
}

/**
 * “Wer sieht welche Zeilen” (who sees which rows) in the “Struktur” tab (ADR 0625). The database
 * enforces it on every path — page, search, selection list, history, authored SQL; a filter in a
 * data source only shapes one element. Like the lock field, the field hangs on its row.
 *
 * The own-rows field is a reference to the app's people table (`meta.persons`, set in the app's
 * settings) or a text field holding the login. Roles that see every row come from the app's
 * roles; its managers and the instance admins always see everything.
 *
 * Two more parts (ADR 0628): a row can be visible when the row its reference points at is
 * (“inherited” — the tasks of a project), and who may change rows can be ruled apart from who sees
 * them (“everyone sees the plan, only the own entries can be changed”).
 */
export default function StructureRowAccess({ appId, draft, onChange }: Props) {
  const { t } = useTranslation();
  const { data: apps } = useQuery({
    queryKey: ['admin-apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/admin/apps'),
    select: (r) => r.data,
  });
  const { data: rollenDaten } = useAppRoles(appId);
  const personen = apps?.find((a) => a.id === appId)?.meta.persons?.collection ?? '';
  const regel = draft.rowAccess;

  const benannt = draft.fields.filter((f) => f.name.trim());
  // A reference only counts when it points at the people table — a text field holds the login.
  const kandidaten = benannt.filter(
    (f) =>
      f.type === 'text' ||
      (f.type === 'reference' && personen !== '' && f.reference?.collection === personen)
  );
  const feld = regel.ownRowId ? benannt.find((f) => f.rowId === regel.ownRowId) : undefined;
  // Inheriting: a reference to another table of the app — not to the people table, not to itself.
  const erbKandidaten = benannt.filter(
    (f) =>
      f.type === 'reference' &&
      f.reference?.collection &&
      f.reference.collection !== personen &&
      f.reference.collection !== draft.collection
  );
  const erbe = regel.inheritRowId ?? null;
  const aendern = regel.change ?? null;
  const aendernFeld = aendern?.ownRowId
    ? benannt.find((f) => f.rowId === aendern.ownRowId)
    : undefined;
  // The manager sees everything anyway; a base role for viewers would open the table to everybody.
  const rollen = (rollenDaten?.rollen ?? []).filter((r) => r.level !== 'admin');
  const rolleUmschalten = (name: string) =>
    onChange({
      ...regel,
      roles: regel.roles.includes(name)
        ? regel.roles.filter((r) => r !== name)
        : [...regel.roles, name],
    });
  const aendernRolleUmschalten = (name: string) =>
    aendern &&
    onChange({
      ...regel,
      change: {
        ...aendern,
        roles: aendern.roles.includes(name)
          ? aendern.roles.filter((r) => r !== name)
          : [...aendern.roles, name],
      },
    });
  const aktiv =
    regel.ownRowId !== null ||
    erbe !== null ||
    regel.roles.length > 0 ||
    (aendern !== null && (aendern.ownRowId !== null || aendern.roles.length > 0));

  return (
    <section data-testid="structure-row-access" className="space-y-3">
      <h3 className="text-sm font-medium text-content">{t('database.structure.rowAccess')}</h3>
      <p className="text-xs text-content-subtle">{t('database.structure.rowAccessHint')}</p>

      <div className="space-y-1">
        <label className="flex flex-wrap items-center gap-2 text-xs text-content">
          <input
            type="checkbox"
            data-testid="structure-row-access-own"
            checked={regel.ownRowId !== null}
            disabled={kandidaten.length === 0 && regel.ownRowId === null}
            onChange={(e) =>
              onChange({
                ...regel,
                ownRowId: e.target.checked ? (kandidaten[0]?.rowId ?? null) : null,
              })
            }
          />
          <span className="font-medium">{t('database.structure.rowAccessOwn')}</span>
          {regel.ownRowId !== null && (
            <select
              data-testid="structure-row-access-field"
              aria-label={t('database.structure.rowAccessOwnField')}
              className={inputCls}
              value={regel.ownRowId}
              onChange={(e) => onChange({ ...regel, ownRowId: e.target.value })}
            >
              {!feld && <option value={regel.ownRowId}>—</option>}
              {kandidaten.map((f) => (
                <option key={f.rowId} value={f.rowId}>
                  {f.name.trim()}
                  {f.type === 'reference'
                    ? ` → ${f.reference?.collection ?? ''}`
                    : ` (${t('database.structure.rowAccessLogin')})`}
                </option>
              ))}
            </select>
          )}
        </label>
        <p className="ml-6 text-xs text-content-subtle">
          {personen
            ? t('database.structure.rowAccessOwnHint', { table: personen })
            : t('database.structure.rowAccessNoPersons')}
        </p>
      </div>

      <div className="space-y-1">
        <label className="flex flex-wrap items-center gap-2 text-xs text-content">
          <input
            type="checkbox"
            data-testid="structure-row-access-inherit"
            checked={erbe !== null}
            disabled={erbKandidaten.length === 0 && erbe === null}
            onChange={(e) =>
              onChange({
                ...regel,
                inheritRowId: e.target.checked ? (erbKandidaten[0]?.rowId ?? null) : null,
              })
            }
          />
          <span className="font-medium">{t('database.structure.rowAccessInherit')}</span>
          {erbe !== null && (
            <select
              data-testid="structure-row-access-inherit-field"
              aria-label={t('database.structure.rowAccessInheritField')}
              className={inputCls}
              value={erbe}
              onChange={(e) => onChange({ ...regel, inheritRowId: e.target.value })}
            >
              {!benannt.some((f) => f.rowId === erbe) && <option value={erbe}>—</option>}
              {erbKandidaten.map((f) => (
                <option key={f.rowId} value={f.rowId}>
                  {f.name.trim()} → {f.reference?.collection ?? ''}
                </option>
              ))}
            </select>
          )}
        </label>
        <p className="ml-6 text-xs text-content-subtle">
          {t('database.structure.rowAccessInheritHint')}
        </p>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-content">
          <span className="font-medium">{t('database.structure.rowAccessRoles')}</span>
          {rollen.length === 0 && (
            <span className="text-content-subtle">{t('database.structure.rowAccessNoRoles')}</span>
          )}
          {rollen.map((r) => (
            <label key={r.id} className="flex items-center gap-1">
              <input
                type="checkbox"
                data-testid={`structure-row-access-role-${r.name}`}
                checked={regel.roles.includes(r.name)}
                onChange={() => rolleUmschalten(r.name)}
              />
              <span>{roleLabel(r, t)}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="space-y-1 border-t border-edge pt-2">
        <label className="flex flex-wrap items-center gap-2 text-xs text-content">
          <input
            type="checkbox"
            data-testid="structure-row-access-change"
            checked={aendern !== null}
            onChange={(e) =>
              onChange({
                ...regel,
                change: e.target.checked ? { ownRowId: null, roles: [] } : null,
              })
            }
          />
          <span className="font-medium">{t('database.structure.rowAccessChange')}</span>
        </label>
        <p className="ml-6 text-xs text-content-subtle">
          {t('database.structure.rowAccessChangeHint')}
        </p>
        {aendern && (
          <div className="ml-6 space-y-1">
            <label className="flex flex-wrap items-center gap-2 text-xs text-content">
              <input
                type="checkbox"
                data-testid="structure-row-access-change-own"
                checked={aendern.ownRowId !== null}
                disabled={kandidaten.length === 0 && aendern.ownRowId === null}
                onChange={(e) =>
                  onChange({
                    ...regel,
                    change: {
                      ...aendern,
                      ownRowId: e.target.checked ? (kandidaten[0]?.rowId ?? null) : null,
                    },
                  })
                }
              />
              <span>{t('database.structure.rowAccessChangeOwn')}</span>
              {aendern.ownRowId !== null && (
                <select
                  data-testid="structure-row-access-change-field"
                  aria-label={t('database.structure.rowAccessOwnField')}
                  className={inputCls}
                  value={aendern.ownRowId}
                  onChange={(e) =>
                    onChange({ ...regel, change: { ...aendern, ownRowId: e.target.value } })
                  }
                >
                  {!aendernFeld && <option value={aendern.ownRowId}>—</option>}
                  {kandidaten.map((f) => (
                    <option key={f.rowId} value={f.rowId}>
                      {f.name.trim()}
                      {f.type === 'reference'
                        ? ` → ${f.reference?.collection ?? ''}`
                        : ` (${t('database.structure.rowAccessLogin')})`}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-content">
              <span>{t('database.structure.rowAccessChangeRoles')}</span>
              {rollen.map((r) => (
                <label key={r.id} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    data-testid={`structure-row-access-change-role-${r.name}`}
                    checked={aendern.roles.includes(r.name)}
                    onChange={() => aendernRolleUmschalten(r.name)}
                  />
                  <span>{roleLabel(r, t)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {aktiv && (
        <p
          data-testid="structure-row-access-limits"
          className="text-xs text-amber-700 dark:text-amber-400"
        >
          {t('database.structure.rowAccessLimits')}
        </p>
      )}
    </section>
  );
}
