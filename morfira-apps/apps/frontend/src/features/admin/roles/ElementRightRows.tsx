import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { RechteArt } from './PageRightsMatrix.js';
import { roleLabel, type AppRoleDef, type ElementRight, type PageRight } from './use-app-roles.js';

interface Props {
  seite: PageRight;
  /** The elements of this page, in page order. */
  elemente: readonly ElementRight[];
  spalten: readonly AppRoleDef[];
  rollen: readonly AppRoleDef[];
  art: RechteArt;
  /** Indentation of the page in the matrix (depth in the page tree). */
  tiefe: number;
  onChange: (element: ElementRight, roles: string[]) => void;
  busy?: boolean;
}

/**
 * The elements of a page in the permissions overview (ADR 0336) — the same ticks as for the page.
 * An element without its own setting follows its container, otherwise the page (faded). An element permission
 * only **narrows**: a role that does not see the page (or, for writing: does not write
 * through it) is blocked — a tick there would have no effect.
 */
export default function ElementRightRows({
  seite,
  elemente,
  spalten,
  rollen,
  art,
  tiefe,
  onChange,
  busy,
}: Props) {
  const { t } = useTranslation();
  const titel = (name: string) => {
    const r = rollen.find((x) => x.name === name);
    return r ? roleLabel(r, t) : name;
  };
  // As a tree: each container, its children directly below it (in page order).
  const zeilen = useMemo(() => {
    const ids = new Set(elemente.map((e) => e.id));
    const kinder = new Map<number, ElementRight[]>();
    for (const e of elemente) {
      if (e.parentId !== null && ids.has(e.parentId)) {
        kinder.set(e.parentId, [...(kinder.get(e.parentId) ?? []), e]);
      }
    }
    const out: { e: ElementRight; ebene: number }[] = [];
    const gesehen = new Set<number>();
    const besuche = (e: ElementRight, ebene: number) => {
      if (gesehen.has(e.id)) return;
      gesehen.add(e.id);
      out.push({ e, ebene });
      for (const k of kinder.get(e.id) ?? []) besuche(k, ebene + 1);
    };
    for (const e of elemente) if (e.parentId === null || !ids.has(e.parentId)) besuche(e, 0);
    for (const e of elemente) besuche(e, 0); // leftovers from a cycle
    return out;
  }, [elemente]);
  // What the page allows for the role — beyond that an element cannot grant anything.
  const sieht = (name: string) => seite.wirksam === null || seite.wirksam.includes(name);
  const seiteErlaubt = (name: string) =>
    art === 'sehen'
      ? sieht(name)
      : sieht(name) && (seite.schreibWirksam === null || seite.schreibWirksam.includes(name));

  return (
    <>
      {zeilen.map(({ e, ebene }) => {
        const eigene = art === 'sehen' ? e.roles : e.writeRoles;
        const wirksam = art === 'sehen' ? e.wirksam : e.schreibWirksam;
        const geerbtVon = art === 'sehen' ? e.geerbtVon : e.schreibGeerbtVon;
        // Without its own or container setting the page applies: all that it allows.
        const gilt = (name: string) =>
          seiteErlaubt(name) && (wirksam === null || wirksam.includes(name));
        return (
          <tr
            key={`el-${e.id}`}
            className="border-b border-edge/40 bg-surface-sunken text-xs"
            data-testid={`rights-element-${e.refName ?? e.id}`}
          >
            <td
              className="py-1 pr-3 text-content-muted"
              style={{ paddingLeft: `${(tiefe + 1 + ebene) * 16}px` }}
            >
              <span className="text-content">{e.title}</span>
              <span className="ml-1.5 text-content-faint">{e.elementType}</span>
            </td>
            {spalten.map((r) => {
              const eigen = eigene.includes(r.name);
              const geerbt = !eigene.length && gilt(r.name);
              const letztes = eigen && eigene.length === 1;
              const gesperrt = !seiteErlaubt(r.name);
              return (
                <td key={r.name} className="px-2 py-1 text-center">
                  <input
                    type="checkbox"
                    checked={!gesperrt && (eigen || geerbt)}
                    disabled={busy || letztes || gesperrt}
                    title={
                      gesperrt
                        ? t('roles.elementPageLimits')
                        : letztes
                          ? t('roles.matrixLast')
                          : undefined
                    }
                    onChange={(ev) => {
                      // A first own setting starts from what applied until then.
                      const basis = eigene.length
                        ? eigene
                        : spalten.map((x) => x.name).filter((n) => gilt(n));
                      onChange(
                        e,
                        ev.target.checked
                          ? [...new Set([...basis, r.name])]
                          : basis.filter((n) => n !== r.name)
                      );
                    }}
                    aria-label={t('roles.matrixCell', { page: e.title, role: roleLabel(r, t) })}
                    data-testid={`right-el-${e.refName ?? e.id}-${r.name}`}
                    className={`rounded border-edge-strong ${
                      geerbt ? 'opacity-40' : 'text-blue-600 dark:text-blue-400'
                    }`}
                  />
                </td>
              );
            })}
            <td className="py-1 pl-3 text-content-muted">
              {wirksam === null ? t('roles.elementLikePage') : wirksam.map(titel).join(', ')}
              {geerbtVon && (
                <span className="ml-1 text-content-faint">
                  {t('roles.matrixInherited', { page: geerbtVon })}
                </span>
              )}
              {eigene.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange(e, [])}
                  disabled={busy}
                  className="ml-2 text-blue-600 dark:text-blue-400 hover:underline"
                  data-testid={`rights-el-reset-${e.refName ?? e.id}`}
                >
                  {t('roles.elementInherit')}
                </button>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}
