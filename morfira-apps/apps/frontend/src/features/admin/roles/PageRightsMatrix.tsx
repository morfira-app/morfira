import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { flattenTree } from '../../page-editor/page-tree.js';
import ElementRightRows from './ElementRightRows.js';
import { roleLabel, type AppRoleDef, type ElementRight, type PageRight } from './use-app-roles.js';

/** Which list the matrix shows: who sees the page or who writes through it (ADR 0335). */
export type RechteArt = 'sehen' | 'schreiben';

interface Props {
  seiten: readonly PageRight[];
  rollen: readonly AppRoleDef[];
  /** New own setting of a page — the complete list; empty = like the parent page. */
  onChange: (page: PageRight, roles: string[]) => void;
  busy?: boolean;
  /** Default `sehen` (see) (`meta.roles`); `schreiben` (write) shows `meta.writeRoles`. */
  art?: RechteArt;
  /** The elements of all pages (ADR 0336) — expandable per page. */
  elemente?: readonly ElementRight[];
  /** New own setting of an element in the shown kind; empty = like container or page. */
  onElementChange?: (element: ElementRight, roles: string[]) => void;
}

/** The list of a page per kind: own setting, what applies, where inherited from. */
function liste(s: PageRight, art: RechteArt) {
  return art === 'sehen'
    ? { eigene: s.roles, wirksam: s.wirksam, geerbtVon: s.geerbtVon }
    : { eigene: s.writeRoles, wirksam: s.schreibWirksam, geerbtVon: s.schreibGeerbtVon };
}

/**
 * Permissions overview pages × roles (ADR 0333). A tick is the page's **own** setting;
 * a faded tick comes from the parent page. Roles of level `admin` are not selectable — they
 * see every page and write through every one. The last column says in words what applies.
 *
 * Since ADR 0335 in two kinds with the same rules: **see** (`meta.roles`) and **write**
 * (`meta.writeRoles`). For writing, a role that does not see the page is blocked — it
 * could never write there; for seeing, the overview names who only reads.
 *
 * The last own tick cannot be unticked: an empty list would mean “like the parent page”
 * or “all” — that would open the page with one click. For that there is the explicit button.
 *
 * Since ADR 0336 every page unfolds its elements (`ElementRightRows`); a page with
 * element permissions says so even when collapsed.
 */
export default function PageRightsMatrix({
  seiten,
  rollen,
  onChange,
  busy,
  art = 'sehen',
  elemente = [],
  onElementChange,
}: Props) {
  const { t } = useTranslation();
  const [offen, setOffen] = useState<ReadonlySet<number>>(new Set());
  const elementeJeSeite = useMemo(() => {
    const m = new Map<number, ElementRight[]>();
    for (const e of elemente) m.set(e.pageId, [...(m.get(e.pageId) ?? []), e]);
    return m;
  }, [elemente]);
  const umklappen = (id: number) =>
    setOffen((alt) => {
      const neu = new Set(alt);
      if (neu.has(id)) neu.delete(id);
      else neu.add(id);
      return neu;
    });
  const spalten = rollen.filter((r) => r.level !== 'admin');
  const zeilen = useMemo(
    () =>
      flattenTree(seiten.map((s) => ({ ...s, parent_id: s.parentId, sort_order: s.sortOrder }))),
    [seiten]
  );
  const titel = (name: string) => {
    const r = rollen.find((x) => x.name === name);
    return r ? roleLabel(r, t) : name;
  };
  const sieht = (s: PageRight, name: string) => s.wirksam === null || s.wirksam.includes(name);

  const umschalten = (s: PageRight, name: string, an: boolean) => {
    // Whoever ticks a box on an inheriting page gives it its own setting — starting from the
    // inherited one, so that roles do not silently drop out.
    const { eigene, wirksam } = liste(s, art);
    const basis = eigene.length ? eigene : (wirksam ?? []);
    onChange(s, an ? [...new Set([...basis, name])] : basis.filter((n) => n !== name));
  };

  /** When seeing: the roles that see the page but do not write through it. */
  const nurLesend = (s: PageRight): string[] =>
    s.schreibWirksam === null
      ? []
      : spalten.map((r) => r.name).filter((n) => sieht(s, n) && !s.schreibWirksam!.includes(n));

  if (spalten.length === 0) {
    return <p className="text-xs text-content-faint">{t('roles.matrixNoRoles')}</p>;
  }

  return (
    <div className="overflow-x-auto" data-testid="page-rights-matrix">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-edge text-xs text-content-muted">
            <th className="py-2 pr-3 text-left font-medium">{t('roles.matrixPage')}</th>
            {spalten.map((r) => (
              <th key={r.name} className="px-2 py-2 text-center font-medium">
                {roleLabel(r, t)}
              </th>
            ))}
            <th className="py-2 pl-3 text-left font-medium">
              {t(art === 'sehen' ? 'roles.matrixVisibleTo' : 'roles.matrixWritableBy')}
            </th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((s) => {
            const { eigene, wirksam, geerbtVon } = liste(s, art);
            const lesend = art === 'sehen' ? nurLesend(s) : [];
            const seinElemente = elementeJeSeite.get(s.id) ?? [];
            const mitRecht = seinElemente.filter(
              (e) => (art === 'sehen' ? e.roles : e.writeRoles).length > 0
            ).length;
            return (
              <Fragment key={s.id}>
                <tr
                  key={s.id}
                  className={`border-b border-edge/60 ${s.isActive ? '' : 'opacity-50'}`}
                  data-testid={`rights-row-${s.slug}`}
                >
                  <td
                    className="py-1.5 pr-3 text-content"
                    style={{ paddingLeft: `${s.depth * 16}px` }}
                  >
                    {s.title}
                    {!s.showInMenu && (
                      <span className="ml-2 text-xs text-content-faint">
                        {t('roles.matrixHidden')}
                      </span>
                    )}
                    {onElementChange && seinElemente.length > 0 && (
                      <button
                        type="button"
                        onClick={() => umklappen(s.id)}
                        aria-expanded={offen.has(s.id)}
                        className="ml-2 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                        data-testid={`rights-elements-${s.slug}`}
                      >
                        {offen.has(s.id) ? '▾' : '▸'}{' '}
                        {t('roles.elementsToggle', { count: seinElemente.length })}
                        {mitRecht > 0 && ` · ${t('roles.elementsWithRight', { count: mitRecht })}`}
                      </button>
                    )}
                  </td>
                  {spalten.map((r) => {
                    const eigen = eigene.includes(r.name);
                    const geerbt = !eigene.length && (wirksam ?? []).includes(r.name);
                    const letztes = eigen && eigene.length === 1;
                    // Only whoever sees the page can write — the cell says so instead of deceiving.
                    const blind = art === 'schreiben' && !sieht(s, r.name);
                    return (
                      <td key={r.name} className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={!blind && (eigen || geerbt)}
                          disabled={busy || letztes || blind}
                          title={
                            blind
                              ? t('roles.matrixCannotSee')
                              : letztes
                                ? t('roles.matrixLast')
                                : undefined
                          }
                          onChange={(e) => umschalten(s, r.name, e.target.checked)}
                          aria-label={t('roles.matrixCell', {
                            page: s.title,
                            role: roleLabel(r, t),
                          })}
                          data-testid={`right-${s.slug}-${r.name}`}
                          className={`rounded border-edge-strong ${
                            geerbt ? 'opacity-40' : 'text-blue-600 dark:text-blue-400'
                          }`}
                        />
                      </td>
                    );
                  })}
                  <td className="py-1.5 pl-3 text-xs text-content-muted">
                    {wirksam === null
                      ? t(art === 'sehen' ? 'roles.matrixAll' : 'roles.matrixAllWhoSee')
                      : wirksam.map(titel).join(', ')}
                    {geerbtVon && (
                      <span className="ml-1 text-content-faint">
                        {t('roles.matrixInherited', { page: geerbtVon })}
                      </span>
                    )}
                    {lesend.length > 0 && (
                      <span
                        className="ml-1 text-amber-700 dark:text-amber-400"
                        data-testid={`rights-readonly-${s.slug}`}
                      >
                        {t('roles.matrixReadOnly', { roles: lesend.map(titel).join(', ') })}
                      </span>
                    )}
                    {eigene.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onChange(s, [])}
                        disabled={busy}
                        className="ml-2 text-blue-600 dark:text-blue-400 hover:underline"
                        data-testid={`rights-reset-${s.slug}`}
                      >
                        {t(
                          s.parentId !== null
                            ? 'roles.matrixInherit'
                            : art === 'sehen'
                              ? 'roles.matrixOpen'
                              : 'roles.matrixWriteOpen'
                        )}
                      </button>
                    )}
                  </td>
                </tr>
                {onElementChange && offen.has(s.id) && (
                  <ElementRightRows
                    seite={s}
                    elemente={seinElemente}
                    spalten={spalten}
                    rollen={rollen}
                    art={art}
                    tiefe={s.depth}
                    onChange={onElementChange}
                    {...(busy !== undefined ? { busy } : {})}
                  />
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
