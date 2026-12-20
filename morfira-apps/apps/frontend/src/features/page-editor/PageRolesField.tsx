import { useTranslation } from 'react-i18next';

import { roleLabel, useAppRoles } from '../admin/roles/use-app-roles.js';

interface Props {
  appId: number | null;
  /** `meta.roles` (default) or `meta.writeRoles` of the page. */
  value: string[] | undefined;
  /** The new list; empty means "no own setting". */
  onChange: (roles: string[]) => void;
  /** `sehen` (see; `meta.roles`, default) or `schreiben` (write; `meta.writeRoles`, ADR 0335). */
  art?: 'sehen' | 'schreiben';
  /** Permission of the page (default) or of an element (`config.roles`/`config.writeRoles`, ADR 0336). */
  ziel?: 'seite' | 'element';
}

/** Texts and check IDs per kind — the same control, two lists. */
const ART = {
  'element-sehen': {
    label: 'editor.sidebar.elementRoles',
    hint: 'editor.sidebar.elementRolesHint',
    setHint: 'editor.sidebar.elementRolesSetHint',
    testid: 'element-roles',
    cell: 'element-role',
  },
  'element-schreiben': {
    label: 'editor.sidebar.elementWriteRoles',
    hint: 'editor.sidebar.elementWriteRolesHint',
    setHint: 'editor.sidebar.elementWriteRolesSetHint',
    testid: 'element-write-roles',
    cell: 'element-write-role',
  },
  sehen: {
    label: 'editor.sidebar.pageRoles',
    hint: 'editor.sidebar.pageRolesHint',
    setHint: 'editor.sidebar.pageRolesSetHint',
    testid: 'page-roles',
    cell: 'page-role',
  },
  schreiben: {
    label: 'editor.sidebar.pageWriteRoles',
    hint: 'editor.sidebar.pageWriteRolesHint',
    setHint: 'editor.sidebar.pageWriteRolesSetHint',
    testid: 'page-write-roles',
    cell: 'page-write-role',
  },
} as const;

/**
 * Page permission (ADR 0330): which app roles see this page? Without a checkmark the parent page applies,
 * without a parent page every app member sees it. App managers see every page; their roles are
 * therefore not offered. A name that no longer exists stays visible — otherwise it silently locks people out.
 * With `art="schreiben"` the same control for the write permission (ADR 0335): whoever sees the page without
 * being listed here only reads. With `ziel="element"` for a single element (ADR 0336) — it only narrows
 * what the page allows.
 */
export function PageRolesField({ appId, value, onChange, art = 'sehen', ziel = 'seite' }: Props) {
  const { t } = useTranslation();
  const texte = ART[ziel === 'element' ? (`element-${art}` as const) : art];
  const { data } = useAppRoles(appId ?? undefined);
  const gewaehlt = value ?? [];
  const waehlbar = (data?.rollen ?? []).filter((r) => r.level !== 'admin');
  const unbekannt = gewaehlt.filter((n) => !(data?.rollen ?? []).some((r) => r.name === n));

  const umschalten = (name: string, an: boolean) =>
    onChange(an ? [...gewaehlt, name] : gewaehlt.filter((n) => n !== name));

  return (
    <div data-testid={texte.testid}>
      <p className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-0.5">
        {t(texte.label)}
      </p>
      {data && waehlbar.length === 0 && (
        <p className="text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.sidebar.pageRolesNone')}
        </p>
      )}
      <div className="flex flex-col gap-1">
        {waehlbar.map((r) => (
          <label
            key={r.name}
            className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-200"
          >
            <input
              type="checkbox"
              checked={gewaehlt.includes(r.name)}
              onChange={(e) => umschalten(r.name, e.target.checked)}
              data-testid={`${texte.cell}-${r.name}`}
              className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400 focus:ring-blue-400"
            />
            {roleLabel(r, t)}
          </label>
        ))}
        {data &&
          unbekannt.map((name) => (
            <label
              key={name}
              className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400"
            >
              <input
                type="checkbox"
                checked
                onChange={() => umschalten(name, false)}
                className="rounded border-gray-300 dark:border-gray-600"
              />
              {t('editor.sidebar.pageRoleUnknown', { name })}
            </label>
          ))}
      </div>
      <p className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
        {gewaehlt.length > 0 ? t(texte.setHint) : t(texte.hint)}
      </p>
    </div>
  );
}
