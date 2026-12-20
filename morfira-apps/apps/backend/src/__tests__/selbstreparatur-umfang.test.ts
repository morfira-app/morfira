import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

const exportMock = vi.fn();
vi.mock('../services/app-transfer.js', () => ({ exportApp: exportMock }));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { changedScope, issuesInScope, validateBuiltApp, snapshotApp } =
  await import('../services/ai/builder-validate.js');

/**
 * ADR 0274 (roofer demo D25): after every build run, the self-repair checked the **whole** app and
 * fed design rules back as a mandatory task — a run that was only supposed to change column widths
 * rearranged cockpit, jobs and master data, against the user's explicit request, and
 * hand-set layouts were lost.
 */

const schmaleTabelle = {
  default: { items: [{ elementId: 0, x: 0, y: 0, w: 6, h: 6 }] },
};
function seite(slug: string, extra: Partial<AppBundle['pages'][number]> = {}) {
  return {
    slug,
    elements: [{ element_type: 'table', ref_name: 'liste', config: {} }],
    layouts: schmaleTabelle,
    ...extra,
  } as AppBundle['pages'][number];
}
function bundle(pages: AppBundle['pages']): AppBundle {
  return { morfiraExport: 1, application: { slug: 'app', name: 'App' }, pages } as AppBundle;
}

describe('changedScope', () => {
  it('unterscheidet geänderte Seiten von geänderter Anordnung', () => {
    const vorher = bundle([seite('cockpit'), seite('kunden'), seite('auswertung')]);
    const nachher = bundle([
      // only one column changed
      seite('cockpit', {
        elements: [{ element_type: 'table', ref_name: 'liste', config: { columns: [] } }],
      }),
      // neu angeordnet
      seite('kunden', {
        layouts: { default: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 6 }] } },
      }),
      seite('auswertung'),
      // neu angelegt
      seite('neu'),
    ]);
    const scope = changedScope(vorher, nachher);
    expect([...scope.pages].sort()).toEqual(['cockpit', 'kunden', 'neu']);
    expect([...scope.layoutPages].sort()).toEqual(['kunden', 'neu']);
  });

  it('wertet ein hinzugefügtes Element als neue Anordnung', () => {
    const vorher = bundle([seite('cockpit')]);
    const nachher = bundle([
      seite('cockpit', {
        elements: [
          { element_type: 'table', ref_name: 'liste', config: {} },
          { element_type: 'text', ref_name: 'kopf', config: {} },
        ],
      }),
    ]);
    expect(changedScope(vorher, nachher).layoutPages.has('cockpit')).toBe(true);
  });
});

describe('issuesInScope', () => {
  const scope = { pages: new Set(['cockpit']), layoutPages: new Set<string>() };
  it('lässt Design-Hinweise auf Seiten ohne eigene Neuanordnung weg', () => {
    const issues = [
      { kind: 'design' as const, page: 'cockpit', message: 'schmal', messageKey: 'k' },
      { kind: 'dangling_ref' as const, page: 'cockpit', message: 'kaputt', messageKey: 'k' },
      { kind: 'empty_page' as const, page: 'fremd', message: 'leer', messageKey: 'k' },
      { kind: 'schema' as const, message: 'Struktur', messageKey: 'k' },
    ];
    expect(issuesInScope(issues, scope).map((i) => i.message)).toEqual(['kaputt', 'Struktur']);
  });
});

describe('validateBuiltApp mit Stand vor dem Lauf', () => {
  beforeEach(() => exportMock.mockReset());

  it('meldet nur, was der Lauf angefasst hat — von Hand gestaltete Seiten bleiben unberührt', async () => {
    const vorher = bundle([seite('cockpit'), seite('kunden')]);
    exportMock.mockResolvedValueOnce(
      bundle([
        seite('cockpit', {
          elements: [{ element_type: 'table', ref_name: 'liste', config: { title: 'x' } }],
        }),
        seite('kunden'),
      ])
    );
    expect(await validateBuiltApp(1, vorher)).toEqual([]);
  });

  it('prüft ohne Stand wie bisher die ganze App (check_app)', async () => {
    exportMock.mockResolvedValueOnce(bundle([seite('cockpit'), seite('kunden')]));
    const issues = await validateBuiltApp(1);
    expect(issues.filter((i) => i.kind === 'design').map((i) => i.page)).toEqual([
      'cockpit',
      'kunden',
    ]);
  });

  it('nennt die Regel richtig: mindestens 8 von 12 Spalten, nicht „volle Breite"', async () => {
    exportMock.mockResolvedValueOnce(bundle([seite('cockpit')]));
    const [issue] = await validateBuiltApp(1);
    expect(issue?.message).toContain('at least 8 of 12 columns');
  });

  it('ein nicht lesbarer Stand vorher kippt den Lauf nicht', async () => {
    exportMock.mockRejectedValueOnce(new Error('weg'));
    await expect(snapshotApp(1)).resolves.toBeNull();
  });
});
