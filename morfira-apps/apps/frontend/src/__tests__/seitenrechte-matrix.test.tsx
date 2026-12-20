import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Permissions overview pages × roles (ADR 0333): own tick versus inherited, a tick on
 * an inheriting page adopts what is inherited, the last role cannot be deselected, opening is only
 * possible explicitly.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, string>) =>
      o ? `${key}:${Object.values(o).join('|')}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { default: PageRightsMatrix } = await import('../features/admin/roles/PageRightsMatrix.js');

const rolle = (
  id: number,
  name: string,
  level: 'viewer' | 'editor' | 'admin',
  builtin = false
) => ({
  id,
  name,
  label: null,
  level,
  builtin,
  startPage: null,
  members: [],
});
const ROLLEN = [
  rolle(1, 'viewer', 'viewer', true),
  rolle(3, 'admin', 'admin', true),
  rolle(4, 'buero', 'editor'),
  rolle(5, 'geselle', 'editor'),
  rolle(6, 'meister', 'admin'),
];
const seite = (
  id: number,
  slug: string,
  parentId: number | null,
  roles: string[],
  wirksam: string[] | null,
  geerbtVon: string | null = null,
  schreib: {
    writeRoles?: string[];
    schreibWirksam?: string[] | null;
    schreibGeerbtVon?: string;
  } = {}
) => ({
  id,
  slug,
  title: slug,
  parentId,
  sortOrder: id,
  isActive: true,
  showInMenu: true,
  roles,
  wirksam,
  geerbtVon,
  writeRoles: schreib.writeRoles ?? [],
  schreibWirksam: schreib.schreibWirksam ?? null,
  schreibGeerbtVon: schreib.schreibGeerbtVon ?? null,
});
const SEITEN = [
  seite(1, 'baustelle', null, [], null),
  seite(2, 'stammdaten', null, ['buero'], ['buero']),
  seite(3, 'material', 2, [], ['buero'], 'stammdaten'),
  seite(4, 'rechnungen', null, ['buero', 'geselle'], ['buero', 'geselle']),
];

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const q = <T extends Element>(sel: string) => host.querySelector<T>(sel)!;
const zeige = () => {
  const onChange = vi.fn();
  act(() =>
    root.render(createElement(PageRightsMatrix, { seiten: SEITEN, rollen: ROLLEN, onChange }))
  );
  return onChange;
};

describe('Rechte-Übersicht', () => {
  it('Spalten nur für Rollen ohne Verwalter-Stufe; „Sichtbar für“ in Worten', () => {
    zeige();
    expect(host.querySelector('[data-testid="right-baustelle-meister"]')).toBeNull();
    expect(host.querySelector('[data-testid="right-baustelle-admin"]')).toBeNull();
    expect(q('[data-testid="rights-row-baustelle"]').textContent).toContain('roles.matrixAll');
    expect(q('[data-testid="rights-row-material"]').textContent).toContain(
      'roles.matrixInherited:stammdaten'
    );
  });

  it('ein geerbtes Häkchen ist gesetzt, aber blass', () => {
    zeige();
    const geerbt = q<HTMLInputElement>('[data-testid="right-material-buero"]');
    expect(geerbt.checked).toBe(true);
    expect(geerbt.className).toContain('opacity-40');
  });

  it('ein Häkchen an einer erbenden Seite übernimmt das Geerbte', () => {
    const onChange = zeige();
    act(() => q<HTMLInputElement>('[data-testid="right-material-geselle"]').click());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ slug: 'material' }), [
      'buero',
      'geselle',
    ]);
  });

  it('die letzte eigene Rolle ist gesperrt, eine von zweien nicht', () => {
    const onChange = zeige();
    expect(q<HTMLInputElement>('[data-testid="right-stammdaten-buero"]').disabled).toBe(true);
    act(() => q<HTMLInputElement>('[data-testid="right-rechnungen-geselle"]').click());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ slug: 'rechnungen' }), [
      'buero',
    ]);
  });

  it('Öffnen und „wie Elternseite“ gehen nur über den ausdrücklichen Knopf', () => {
    const onChange = zeige();
    expect(host.querySelector('[data-testid="rights-reset-baustelle"]')).toBeNull();
    act(() => q<HTMLButtonElement>('[data-testid="rights-reset-stammdaten"]').click());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ slug: 'stammdaten' }), []);
  });
});

describe('Rechte-Übersicht — wer schreibt (ADR 0335)', () => {
  const MIT_SCHREIBRECHT = [
    seite(1, 'einsatzplanung', null, [], null, null, {
      writeRoles: ['buero'],
      schreibWirksam: ['buero'],
    }),
    seite(2, 'stammdaten', null, ['buero'], ['buero']),
  ];
  const zeigeArt = (art: 'sehen' | 'schreiben') => {
    const onChange = vi.fn();
    act(() =>
      root.render(
        createElement(PageRightsMatrix, { seiten: MIT_SCHREIBRECHT, rollen: ROLLEN, onChange, art })
      )
    );
    return onChange;
  };

  it('beim Sehen nennt die Zeile, wer nur liest', () => {
    zeigeArt('sehen');
    expect(q('[data-testid="rights-readonly-einsatzplanung"]').textContent).toContain(
      'roles.matrixReadOnly'
    );
    expect(host.querySelector('[data-testid="rights-readonly-stammdaten"]')).toBeNull();
  });

  it('beim Schreiben: eigene Angabe, und wer die Seite nicht sieht, ist gesperrt', () => {
    zeigeArt('schreiben');
    expect(q<HTMLInputElement>('[data-testid="right-einsatzplanung-buero"]').checked).toBe(true);
    expect(q<HTMLInputElement>('[data-testid="right-einsatzplanung-geselle"]').checked).toBe(false);
    const blind = q<HTMLInputElement>('[data-testid="right-stammdaten-geselle"]');
    expect(blind.disabled).toBe(true);
    expect(blind.title).toBe('roles.matrixCannotSee');
    expect(q('[data-testid="rights-row-stammdaten"]').textContent).toContain(
      'roles.matrixAllWhoSee'
    );
  });

  it('ein Häkchen gibt der Rolle das Schreibrecht, der Knopf öffnet für alle, die sehen', () => {
    const onChange = zeigeArt('schreiben');
    act(() => q<HTMLInputElement>('[data-testid="right-einsatzplanung-geselle"]').click());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ slug: 'einsatzplanung' }), [
      'buero',
      'geselle',
    ]);
    const knopf = q<HTMLButtonElement>('[data-testid="rights-reset-einsatzplanung"]');
    expect(knopf.textContent).toBe('roles.matrixWriteOpen');
    act(() => knopf.click());
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ slug: 'einsatzplanung' }),
      []
    );
  });
});

describe('Rechte-Übersicht — Elemente je Seite (ADR 0336)', () => {
  const seiteBuero = seite(5, 'auftraege', null, ['buero', 'geselle'], ['buero', 'geselle']);
  const element = (id: number, refName: string, extra: Record<string, unknown> = {}) => ({
    id,
    pageId: 5,
    refName,
    elementType: 'button',
    title: refName,
    parentId: null,
    roles: [],
    writeRoles: [],
    wirksam: null,
    schreibWirksam: null,
    geerbtVon: null,
    schreibGeerbtVon: null,
    ...extra,
  });
  const ELEMENTE = [
    element(51, 'freigeben', { roles: ['buero'], wirksam: ['buero'] }),
    element(52, 'liste'),
  ];
  const zeigeMitElementen = () => {
    const onElementChange = vi.fn();
    act(() =>
      root.render(
        createElement(PageRightsMatrix, {
          seiten: [seiteBuero],
          rollen: ROLLEN,
          onChange: vi.fn(),
          elemente: ELEMENTE,
          onElementChange,
        })
      )
    );
    return onElementChange;
  };

  it('zugeklappt nennt die Seite Zahl und Elemente mit eigenem Recht; aufgeklappt die Zeilen', () => {
    zeigeMitElementen();
    const knopf = q<HTMLButtonElement>('[data-testid="rights-elements-auftraege"]');
    expect(knopf.textContent).toContain('roles.elementsWithRight');
    expect(host.querySelector('[data-testid="rights-element-freigeben"]')).toBeNull();
    act(() => knopf.click());
    expect(host.querySelector('[data-testid="rights-element-freigeben"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="rights-element-liste"]')).not.toBeNull();
  });

  it('eigenes Recht kräftig, sonst wie die Seite blass; was die Seite nicht zulässt, ist gesperrt', () => {
    zeigeMitElementen();
    act(() => q<HTMLButtonElement>('[data-testid="rights-elements-auftraege"]').click());
    const eigen = q<HTMLInputElement>('[data-testid="right-el-freigeben-buero"]');
    expect(eigen.checked).toBe(true);
    expect(eigen.disabled).toBe(true); // letzte eigene Angabe
    const blass = q<HTMLInputElement>('[data-testid="right-el-liste-geselle"]');
    expect(blass.checked).toBe(true);
    expect(blass.className).toContain('opacity-40');
    // “viewer” does not see the page — cannot be given on the element.
    const gesperrt = q<HTMLInputElement>('[data-testid="right-el-liste-viewer"]');
    expect(gesperrt.disabled).toBe(true);
    expect(gesperrt.title).toBe('roles.elementPageLimits');
  });

  it('ein Häkchen weg an einem erbenden Element gibt ihm eine eigene, engere Angabe', () => {
    const onElementChange = zeigeMitElementen();
    act(() => q<HTMLButtonElement>('[data-testid="rights-elements-auftraege"]').click());
    act(() => q<HTMLInputElement>('[data-testid="right-el-liste-geselle"]').click());
    expect(onElementChange).toHaveBeenCalledWith(expect.objectContaining({ id: 52 }), ['buero']);
  });
});
