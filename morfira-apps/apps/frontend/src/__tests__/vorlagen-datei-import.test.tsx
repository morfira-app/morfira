import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../lib/i18n.js';
import i18n from 'i18next';

/**
 * A template file in the UI (ADR 0638):
 * - the question before the import names the version that wrote the file and what does not fit here;
 * - the **whole file** goes to a preview of its own — the app preview rejected every bilingual template,
 *   and the checksum was only looked at after the confirmation;
 * - the gallery says what arrived disabled or was left out before it opens the new app. It used to
 *   navigate away at once, and the message was gone.
 */
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('../lib/api-client.js', async (original) => ({
  ...(await original<typeof import('../lib/api-client.js')>()),
  api,
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate, useParams: () => ({}) }));
vi.mock('../stores/auth-store.js', () => ({
  useAuthStore: (sel: (s: { user: { isAdmin: boolean } }) => unknown) =>
    sel({ user: { isAdmin: true } }),
}));
const { ApiClientError } = await import('../lib/api-client.js');
const { default: TemplateGallery } =
  await import('../features/admin/template-gallery/TemplateGallery.js');
const { AdminTemplates } = await import('../features/admin/AdminTemplates.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');
const { formatImportResult, formatTemplateImportPreview } =
  await import('../features/admin/import-preview.js');
type Vorschau = Parameters<typeof formatTemplateImportPreview>[0];

const t = i18n.t.bind(i18n);
const VORSCHAU: Vorschau = {
  application: { slug: 'dachdeckerei', name: 'Dachdeckerei' },
  template: { name: 'Dachdeckerei', category: 'mittelstand' },
  version: { file: 'v0.10.0', here: 'v0.9.0', relation: 'newer' },
  unknownSettings: [
    { path: 'recordSchemas.neueRegel', count: 12, example: 'auftraege' },
    { path: 'kuenftig', count: 1 },
  ],
  slugTaken: false,
  pages: [{ slug: 'start', title: 'Start' }],
  actionCount: 0,
  externalSteps: [],
  connectors: [],
  jsFunctions: [],
  stylesheetCount: 0,
  deactivations: [
    {
      kind: 'sample_value',
      name: 'auftraege.skonto',
      reasons: ['unknown_field'],
      count: 3,
      example: '2 %',
    },
  ],
};
const passend: Vorschau = {
  ...VORSCHAU,
  version: { file: 'v0.9.0', here: 'v0.9.0', relation: 'same' },
  unknownSettings: [],
  deactivations: [],
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('de');
});

describe('Text der Rückfrage', () => {
  it('warnt vor einer neueren Datei und nennt, was hier fehlt', () => {
    const text = formatTemplateImportPreview(VORSCHAU, t);
    expect(text.split('\n')[0]).toBe(
      'Achtung: Die Datei ist neuer als diese Installation (erzeugt mit v0.10.0, hier läuft v0.9.0). Was diese Version nicht kennt, fehlt nach dem Import. Besser zuerst Morfira aktualisieren.'
    );
    expect(text).toContain('• recordSchemas.neueRegel (12×, z. B. auftraege)');
    expect(text).toContain('• kuenftig (1×)');
    expect(text).toContain(
      '• auftraege.skonto: 3× — das Feld gibt es in der Tabelle nicht (z. B. „2 %“)'
    );
    expect(text).toContain('1 Seite:');
    // Left out is not “disabled”: there is nothing to switch on.
    expect(text).not.toContain('deaktiviert');
  });

  it('passt alles, steht nur die Version da — keine Warnung', () => {
    const text = formatTemplateImportPreview(passend, t);
    expect(text.split('\n')[0]).toBe('Erzeugt mit Morfira v0.9.0, derselben Version wie hier.');
    expect(text).not.toMatch(/Achtung|weggelassen/);
  });

  it.each([
    ['older', 'v0.8.0', 'Ältere Dateien werden weiter gelesen.'],
    ['unknown', 'dev', 'lässt sich nicht feststellen'],
    ['unknown', null, 'nennt keine Morfira-Version'],
  ] as const)('%s (%s): ein Satz ohne Warnung', (relation, file, satz) => {
    const text = formatTemplateImportPreview(
      { ...passend, version: { file, here: 'v0.9.0', relation } },
      t
    );
    expect(text.split('\n')[0]).toContain(satz);
    expect(text).not.toContain('Achtung');
  });

  it('jeder Text steht auch englisch da', async () => {
    await i18n.changeLanguage('en');
    try {
      const text = formatTemplateImportPreview(VORSCHAU, t);
      expect(text).toContain('Caution: the file is newer');
      expect(text).toContain('auftraege.skonto: 3× — the table has no such field (e.g. “2 %”)');
      expect(text).not.toMatch(/importPreview\.|\{\{/);
    } finally {
      await i18n.changeLanguage('de');
    }
  });

  it('nach dem Anlegen: verworfene Werte und doppelte Zeilen je unter eigener Überschrift', () => {
    const text = formatImportResult(
      [
        ...VORSCHAU.deactivations,
        { kind: 'sample_row', name: 'kunden #4', reasons: ['duplicate_key'], detail: 'K-1' },
      ],
      t
    );
    expect(text).toContain('1 Beispielzeile hat denselben Schlüssel wie eine frühere Zeile');
    expect(text).toContain('• kunden #4: K-1');
    expect(text).toContain('Diese Werte der Beispieldaten passten nicht zu ihrer Tabelle');
    expect(text).not.toMatch(/bricht eine Regel|deaktiviert/);
  });
});

const vorlage = {
  id: 7,
  name: 'Dachdeckerei',
  description: null,
  category: 'mittelstand',
  created_by: null,
  preview: null,
};
let container: HTMLElement;
let root: Root;

beforeEach(() => {
  api.get.mockImplementation((url: string) =>
    Promise.resolve({ data: url === '/api/admin/app-templates' ? [vorlage] : [] })
  );
});
afterEach(() => {
  if (container?.isConnected) {
    act(() => root.unmount());
    container.remove();
  }
  vi.clearAllMocks();
});

async function mount(
  seite: typeof TemplateGallery | typeof AdminTemplates,
  name: string = vorlage.name
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(seite))
      )
    );
  });
  await warteAuf(() => container.textContent?.includes(name) === true);
}
async function warteAuf(bedingung: () => boolean) {
  for (let i = 0; i < 50 && !bedingung(); i++) {
    await act(() => new Promise((r) => setTimeout(r, 10)));
  }
  expect(bedingung()).toBe(true);
}
const knopf = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
const klick = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('Datei wählen in der Verwaltung', () => {
  const DATEI = { morfiraTemplate: 1, morfiraVersion: 'v0.10.0', name: 'x', bundle: { a: 1 } };
  const waehle = async (inhalt: string) => {
    const feld = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([inhalt], 'v.json', { type: 'application/json' });
    // jsdom's File has no `text()` in every version — the page reads the file through it.
    Object.defineProperty(file, 'text', { value: async () => inhalt });
    Object.defineProperty(feld, 'files', { value: [file], configurable: true });
    await act(async () => {
      feld.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  it('schickt die ganze Datei an die eigene Vorschau, fragt nach und importiert erst dann', async () => {
    api.post.mockResolvedValue({ data: VORSCHAU });
    await mount(AdminTemplates);
    await waehle(JSON.stringify(DATEI));
    await warteAuf(() => !!container.querySelector('[role="dialog"]'));
    expect(api.post.mock.calls).toEqual([['/api/admin/app-templates/import/preview', DATEI]]);
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Vorlage „Dachdeckerei“ importieren?');
    expect(dialog.textContent).toContain('neuer als diese Installation');
    await klick(knopf('Importieren'));
    await warteAuf(() => api.post.mock.calls.length === 2);
    expect(api.post.mock.calls[1]).toEqual(['/api/admin/app-templates/import', DATEI]);
  });

  it('weist die Vorschau die Datei ab, steht der Grund da und nichts wird importiert', async () => {
    api.post.mockRejectedValue(
      new ApiClientError(
        {
          code: 'BAD_REQUEST',
          message: 'This installation cannot read the file',
          messageKey: 'serverErrors.ops.templateFileNewer',
          messageParams: { file: 'v0.10.0', here: 'v0.9.0', place: 'bundle.pages' },
        },
        422
      )
    );
    await mount(AdminTemplates);
    await waehle(JSON.stringify(DATEI));
    await warteAuf(() => container.textContent?.includes('Bitte zuerst Morfira') === true);
    expect(container.textContent).toContain(
      'Diese Installation (v0.9.0) kann die Datei nicht lesen, sie wurde mit der neueren Version v0.10.0 erzeugt.'
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('beim Teilen heißt die Datei lesbar, auch mit Umlauten', async () => {
    api.get.mockImplementation((url: string) =>
      Promise.resolve({
        data: url === '/api/admin/app-templates' ? [{ ...vorlage, name: 'Architekturbüro' }] : [],
      })
    );
    const namen: string[] = [];
    const klickAlt = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      namen.push(this.download);
    };
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    try {
      await mount(AdminTemplates, 'Architekturbüro');
      await klick(knopf('Teilen'));
      await warteAuf(() => namen.length === 1);
    } finally {
      HTMLAnchorElement.prototype.click = klickAlt;
    }
    expect(namen).toEqual(['morfira-template-architekturbuero.json']);
  });
});

describe('App anlegen in der Galerie', () => {
  it('sagt erst, was fehlt, und öffnet die App auf den Knopf hin', async () => {
    api.post.mockResolvedValue({
      data: { appId: 5, slug: 'dachdeckerei-2', deactivated: VORSCHAU.deactivations },
    });
    await mount(TemplateGallery);
    await klick(knopf('App anlegen'));
    await warteAuf(() => !!container.querySelector('[role="status"]'));
    const hinweis = container.querySelector<HTMLElement>('[role="status"]')!;
    expect(hinweis.textContent).toContain('auftraege.skonto: 3×');
    expect(document.activeElement).toBe(hinweis);
    expect(navigate).not.toHaveBeenCalled();
    await klick(knopf('App öffnen'));
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/$appSlug',
      params: { appSlug: 'dachdeckerei-2' },
    });
  });

  it('gibt es nichts zu sagen, öffnet sie die App sofort', async () => {
    api.post.mockResolvedValue({ data: { appId: 5, slug: 'dachdeckerei', deactivated: [] } });
    await mount(TemplateGallery);
    await klick(knopf('App anlegen'));
    await warteAuf(() => navigate.mock.calls.length === 1);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});
