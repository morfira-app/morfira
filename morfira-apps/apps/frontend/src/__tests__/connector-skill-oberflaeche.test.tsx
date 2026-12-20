import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * UI for the skill seam `http-connector` (ADR 0449) and the remains of the template phase:
 *  - A template from a skill stands in the selection with its **own** origin “aus Skill …” (from skill …), without a
 *    green badge (even if it claims to be “geprüft” = verified), test bench “laut Skill” (according to skill); the preview asks
 *    the server with the skill source; invalid skill templates are named, not silently discarded.
 *  - On the connector: what it arose from, that the skill is missing or has a newer version.
 *  - Dialogs: Escape closes, Tab stays in the dialog (K1/K2) — “Aus Vorlage”, export, form “REST-API”;
 *    the form has the form of the template dialogs (no centering scroll container).
 *  - The follow-up question when activating a skill names the hosts of its templates.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o && Object.keys(o).length > 0 && !('defaultValue' in o)
        ? `${key} ${JSON.stringify(o)}`
        : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));
vi.mock('../features/admin/connections/scope.js', () => ({
  useConnectionScope: () => ({
    ready: true,
    isGlobal: true,
    basePath: '/api/admin/global',
    queryKey: 'global',
  }),
}));

const { VorlagenDialog, ExportDialog } =
  await import('../features/admin/connector-vorlagen/VorlagenDialog.js');
const { HerkunftZeile } = await import('../features/admin/AdminHttpConnectors.js');
const { HttpConnectorFormModal } = await import('../features/admin/HttpConnectorFormModal.js');
const { bedienbareIn } = await import('../features/shared/use-dialog-fokus.js');

const KOPF = {
  key: 'beispiel-auftraege',
  title: 'Beispiel: Aufträge',
  summary: 'kurz',
  tags: [],
  stand: '2026-11-14',
  // The file claims “geprüft” (verified) — as a skill's statement it still gets no badge.
  verification: { status: 'verified', on: '2026-11-01', against: 'Beispiel-Dienst' },
  sources: [],
  setup: [],
  limits: [],
  placeholders: [],
  authVariants: [],
  operationCount: 2,
  herkunft: 'fremd',
  ursprung: {
    art: 'skill',
    skill: { key: 'beispiel-konnektor', name: 'Beispiel-Skill', version: '1.0.0' },
  },
};

let container: HTMLDivElement;
let root: Root | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});
const warte = (ms = 0) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

function render(el: ReturnType<typeof createElement>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root!.render(createElement(QueryClientProvider, { client }, el)));
}
const taste = (key: string, shiftKey = false) =>
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
    );
  });

describe('Auswahl „Aus Vorlage“ mit einer Skill-Vorlage (ADR 0449)', () => {
  it('eigene Herkunft, kein grünes Abzeichen, „laut Skill“; Ungültige mit Grund genannt', async () => {
    getMock.mockImplementation(async (pfad: string) =>
      pfad.endsWith('/secrets')
        ? { data: [] }
        : {
            data: [KOPF],
            ungueltig: [
              {
                skill: { key: 'alt', name: 'Alter Skill', version: '0.9.0' },
                key: 'x',
                title: 'Kaputt',
                befunde: [{ path: ['connector', 'config', 'baseUrl'], code: 'urlTemplate' }],
              },
            ],
          }
    );
    render(createElement(VorlagenDialog, { connectors: [], onCreated: vi.fn(), onClose: vi.fn() }));
    await warte(20);
    const eintrag = q('[data-testid="vorlage-skill-beispiel-konnektor-beispiel-auftraege"]')!;
    expect(eintrag.textContent).toContain('connectorTemplates.fromSkill');
    expect(eintrag.textContent).toContain('Beispiel-Skill');
    expect(eintrag.textContent).toContain('connectorTemplates.claimedBySkill');
    expect(eintrag.querySelector('.bg-green-100')).toBeNull();
    const ungueltig = q('[data-testid="vorlage-skill-ungueltig"]')!;
    expect(ungueltig.textContent).toContain('Alter Skill');
    expect(ungueltig.textContent).toContain('connectorTemplates.reject.urlTemplate');
  });

  it('die Vorschau fragt mit der Skill-Quelle; Kopf und Kasten sagen „aus Skill — fremd“', async () => {
    getMock.mockImplementation(async (pfad: string) =>
      pfad.endsWith('/secrets') ? { data: [] } : { data: [KOPF] }
    );
    postMock.mockImplementation(async () => ({
      data: {
        herkunft: 'fremd',
        ursprung: KOPF.ursprung,
        template: KOPF,
        fill: { ok: true, name: 'Aufträge', needed: [], missing: [], befunde: [] },
        connector: {
          target: 'https://a.example/api/v1',
          privateHosts: [],
          usesInstanceSecret: false,
        },
        reasons: ['operations'],
        nameTaken: false,
      },
    }));
    render(createElement(VorlagenDialog, { connectors: [], onCreated: vi.fn(), onClose: vi.fn() }));
    await warte(20);
    act(() => {
      q('[data-testid="vorlage-skill-beispiel-konnektor-beispiel-auftraege"]')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      );
    });
    await warte(300);
    await warte(20);
    expect(postMock.mock.calls[0]![1]).toMatchObject({
      skill: { key: 'beispiel-konnektor', vorlage: 'beispiel-auftraege' },
    });
    expect(q('[data-testid="vorlage-herkunft"]')!.textContent).toContain(
      'connectorTemplates.origin.skill'
    );
    expect(q('[data-testid="vorlage-fremd-hinweis"]')!.textContent).toContain(
      'connectorTemplates.foreignHintSkill'
    );
    expect(q('[data-testid="vorlagen-kopf"] .bg-green-100')).toBeNull();
  });
});

describe('Herkunft am Connector (ADR 0449)', () => {
  const c = (herkunftSkill: { status: string; version: string; name: string } | null) =>
    ({
      id: 9,
      name: 'Aufträge',
      config: { baseUrl: 'https://a.example/api/v1', auth: { kind: 'none' } },
      secret_ref: null,
      is_active: false,
      herkunft: {
        art: 'skill',
        vorlage: 'beispiel-auftraege',
        titel: 'Beispiel: Aufträge',
        stand: '2026-11-14',
        skill: { key: 'beispiel-konnektor', name: 'Beispiel-Skill', version: '1.0.0' },
      },
      herkunft_skill: herkunftSkill,
    }) as never;

  it('Skill entfernt: Herkunft bleibt sichtbar, mit „Skill nicht mehr installiert“', () => {
    render(createElement(HerkunftZeile, { c: c(null), onVergleich: vi.fn() }));
    expect(q('[data-testid="http-connector-herkunft-9"]')!.textContent).toContain(
      'httpConnectors.origin.skill'
    );
    expect(q('[data-testid="http-connector-herkunft-zustand-9"]')!.textContent).toContain(
      'httpConnectors.origin.state.fehlt'
    );
    expect(q('[data-testid="http-connector-herkunft-vergleich-9"]')).toBeNull();
  });

  it('neuere Fassung des Skills: Vergleich mit Skill-Quelle anbieten', () => {
    const onVergleich = vi.fn();
    render(
      createElement(HerkunftZeile, {
        c: c({ status: 'active', version: '1.1.0', name: 'Beispiel-Skill' }),
        onVergleich,
      })
    );
    act(() => {
      q('[data-testid="http-connector-herkunft-vergleich-9"]')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      );
    });
    expect(onVergleich).toHaveBeenCalledWith({
      skill: { key: 'beispiel-konnektor', vorlage: 'beispiel-auftraege' },
    });
  });

  it('ohne Herkunft (von Hand angelegt): keine Zeile', () => {
    render(
      createElement(HerkunftZeile, {
        c: { ...(c(null) as object), herkunft: null } as never,
        onVergleich: vi.fn(),
      })
    );
    expect(q('[data-testid="http-connector-herkunft-9"]')).toBeNull();
  });
});

describe('Tastatur der Dialoge: Escape schließt, Tab bleibt drin (K1/K2)', () => {
  it('„Aus Vorlage“: Fokus geht hinein, Tab läuft im Kreis, Escape schließt', async () => {
    getMock.mockImplementation(async () => ({ data: [KOPF] }));
    const onClose = vi.fn();
    const davor = document.createElement('button');
    document.body.appendChild(davor);
    davor.focus();
    render(createElement(VorlagenDialog, { connectors: [], onCreated: vi.fn(), onClose }));
    await warte(20);
    const dialog = q('[data-testid="vorlagen-dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    // From the last operable element with Tab back to the start, from the first with Shift+Tab to the
    // end — never onto the page behind (jsdom does not move the focus itself: what is checked is that the
    // hook sets it).
    const knoepfe = bedienbareIn(dialog);
    knoepfe[knoepfe.length - 1]!.focus();
    taste('Tab');
    expect(document.activeElement).toBe(knoepfe[0]);
    taste('Tab', true);
    expect(document.activeElement).toBe(knoepfe[knoepfe.length - 1]);
    // Focus outside (e.g. after a click on the background): Tab brings it back.
    davor.focus();
    taste('Tab');
    expect(document.activeElement).toBe(knoepfe[0]);
    taste('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('liegt ein anderer modaler Dialog darüber, gehört Escape ihm', async () => {
    getMock.mockImplementation(async () => ({ data: [KOPF] }));
    const onClose = vi.fn();
    render(createElement(VorlagenDialog, { connectors: [], onCreated: vi.fn(), onClose }));
    await warte(20);
    const oben = document.createElement('div');
    oben.setAttribute('role', 'dialog');
    oben.setAttribute('aria-modal', 'true');
    document.body.appendChild(oben);
    taste('Escape');
    expect(onClose).not.toHaveBeenCalled();
    oben.remove();
    taste('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Export-Vorschau: Escape schließt', async () => {
    getMock.mockImplementation(async () => ({
      data: { template: { key: 'x' }, hinweise: [], befunde: [] },
    }));
    const onClose = vi.fn();
    render(createElement(ExportDialog, { id: 1, name: 'X', onClose }));
    await warte(20);
    expect(q('[data-testid="export-dialog"]')!.contains(document.activeElement)).toBe(true);
    taste('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Formular „REST-API“: Escape schließt, Tab bleibt drin', async () => {
    const onClose = vi.fn();
    render(createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose }));
    await warte(20);
    const dialog = q('[data-testid="http-connector-formular"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    const liste = bedienbareIn(dialog);
    liste[liste.length - 1]!.focus();
    taste('Tab');
    expect(document.activeElement).toBe(liste[0]);
    taste('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Bauform des Formulars „REST-API“ (Rest aus ADR 0447 N1)', () => {
  it('Kopf und Fuß fest, nur der Inhalt scrollt — keine zentrierende Scroll-Hülle mehr', async () => {
    render(createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose: vi.fn() }));
    await warte(20);
    const m = await import('../features/admin/connector-vorlagen/dialog-bauform.js');
    const dialog = q('[data-testid="http-connector-formular"]')!;
    expect(dialog.parentElement!.className).toBe(m.HUELLE);
    expect(dialog.className).toBe(m.DIALOG_FORMULAR);
    expect(q('[data-testid="http-connector-formular-kopf"]')!.className).toBe(m.KOPF);
    expect(q('[data-testid="http-connector-formular-inhalt"]')!.className).toContain(m.INHALT);
    expect(q('[data-testid="http-connector-formular-fuss"]')!.className).toBe(m.FUSS);
    expect(m.DIALOG_FORMULAR).toMatch(/max-h-\[calc\(100dvh/);
    const quelle = readFileSync(
      join(process.cwd(), 'src/features/admin/HttpConnectorFormModal.tsx'),
      'utf8'
    );
    expect(quelle).not.toMatch(/fixed inset-0[^'"`]*overflow-y-auto/);
  });
});

describe('Formular „Datenbank“ (Connector-Verwaltung): dieselbe Bauform und Tastatur', () => {
  it('Kopf/Inhalt/Fuß, Escape schließt', async () => {
    const { ConnectorFormModal } = await import('../features/admin/ConnectorFormModal.js');
    const m = await import('../features/admin/connector-vorlagen/dialog-bauform.js');
    const onClose = vi.fn();
    render(createElement(ConnectorFormModal, { onSaved: vi.fn(), onClose }));
    await warte(20);
    const dialog = q('[data-testid="connector-formular"]')!;
    expect(dialog.className).toBe(m.DIALOG_SCHMAL);
    expect(dialog.parentElement!.className).toBe(m.HUELLE);
    expect(dialog.contains(document.activeElement)).toBe(true);
    taste('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// ── Correction round ──────────────────────────────────────────────────────────────────────────

const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');
const { ConnectorFormModal: DbFormular } = await import('../features/admin/ConnectorFormModal.js');
const { skillZustand } = await import('../features/admin/AdminHttpConnectors.js');

function setzeWert(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const mitRueckfrage = (el: ReturnType<typeof createElement>) =>
  createElement(ConfirmProvider, null, el);
const rueckfrage = () =>
  [...document.querySelectorAll('[aria-modal="true"]')].find((d) =>
    d.textContent?.includes('connectorDialog.discardText')
  );
const knopfIn = (wurzel: Element, text: string) =>
  [...wurzel.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

describe('M1: Escape verwirft ungespeicherte Eingaben nicht ungefragt', () => {
  it('Formular „REST-API“: ohne Änderung schließt Escape; mit Änderung fragt es, „Abbrechen“ lässt alles stehen', async () => {
    const onClose = vi.fn();
    render(mitRueckfrage(createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose })));
    await warte(20);
    // The name field has the focus (autoFocus) — the first field is the API description.
    const name = document.activeElement as HTMLInputElement;
    expect(name.tagName).toBe('INPUT');
    setzeWert(name, 'Neue API');
    taste('Escape');
    await warte(10);
    expect(onClose).not.toHaveBeenCalled();
    const frage = rueckfrage()!;
    expect(frage).toBeTruthy();
    act(() => knopfIn(frage, 'common.cancel').click());
    await warte(10);
    expect(rueckfrage()).toBeUndefined();
    expect(q('[data-testid="http-connector-formular"]')).not.toBeNull();
    expect(name.value).toBe('Neue API');
    // Confirming discards and closes.
    name.focus();
    taste('Escape');
    await warte(10);
    act(() => knopfIn(rueckfrage()!, 'connectorDialog.discardConfirm').click());
    await warte(10);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ein geänderter, noch nicht übernommener Operations-Entwurf zählt als Änderung', async () => {
    const onClose = vi.fn();
    render(mitRueckfrage(createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose })));
    await warte(20);
    const hinzu = [
      ...q('[data-testid="http-connector-formular"]')!.querySelectorAll('button'),
    ].find((b) => b.textContent?.includes('connectorOps.add'))!;
    const vorher = new Set(q('[data-testid="http-connector-formular"]')!.querySelectorAll('input'));
    act(() => hinzu.click());
    await warte(10);
    const felder = [
      ...q('[data-testid="http-connector-formular"]')!.querySelectorAll<HTMLInputElement>('input'),
    ];
    const neu = felder.filter((f) => !vorher.has(f));
    expect(neu.length).toBeGreaterThan(0);
    // Change the draft's first field (key) — only in the draft, not adopted.
    // A field that appeared only with the draft.
    setzeWert(neu[0]!, 'neu_op');
    felder[0]!.focus();
    taste('Escape');
    await warte(10);
    expect(onClose).not.toHaveBeenCalled();
    expect(rueckfrage()).toBeTruthy();
  });

  it('ein Escape, das ein Bedienelement selbst verbraucht (offene Liste, preventDefault), schließt nicht', async () => {
    const onClose = vi.fn();
    render(createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose }));
    await warte(20);
    const name = document.activeElement as HTMLInputElement;
    // An open suggestion list on a field:
    name.setAttribute('role', 'combobox');
    name.setAttribute('aria-expanded', 'true');
    name.focus();
    taste('Escape');
    expect(onClose).not.toHaveBeenCalled();
    name.setAttribute('aria-expanded', 'false');
    // A handler on the field consumes Escape (CodeMirror completion does it that way):
    const verbraucht = (e: KeyboardEvent) => e.key === 'Escape' && e.preventDefault();
    name.addEventListener('keydown', verbraucht);
    taste('Escape');
    expect(onClose).not.toHaveBeenCalled();
    name.removeEventListener('keydown', verbraucht);
    taste('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Formular „Datenbank“ und „Aus Vorlage“ fragen ebenso, wenn etwas eingetragen ist', async () => {
    const onClose = vi.fn();
    render(mitRueckfrage(createElement(DbFormular, { onSaved: vi.fn(), onClose })));
    await warte(20);
    setzeWert(q<HTMLInputElement>('[data-testid="connector-formular"] input')!, 'Lager');
    taste('Escape');
    await warte(10);
    expect(onClose).not.toHaveBeenCalled();
    expect(rueckfrage()).toBeTruthy();
    act(() => root!.unmount());
    root = null;
    document.body.innerHTML = '';

    getMock.mockImplementation(async (pfad: string) =>
      pfad.endsWith('/secrets') ? { data: [] } : { data: [KOPF] }
    );
    postMock.mockImplementation(async () => ({
      data: {
        herkunft: 'fremd',
        ursprung: KOPF.ursprung,
        template: {
          ...KOPF,
          placeholders: [
            {
              key: 'rechner',
              label: 'Rechner',
              kind: 'text',
              format: 'hostname',
              example: 'a.example',
            },
          ],
        },
        fill: { ok: false, name: 'X', needed: ['rechner'], missing: ['rechner'], befunde: [] },
        connector: { target: 'x', privateHosts: [], usesInstanceSecret: false },
        reasons: [],
        nameTaken: false,
      },
    }));
    const zu = vi.fn();
    render(
      mitRueckfrage(
        createElement(VorlagenDialog, { connectors: [], onCreated: vi.fn(), onClose: zu })
      )
    );
    await warte(20);
    act(() => {
      q('[data-testid="vorlage-skill-beispiel-konnektor-beispiel-auftraege"]')!.dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      );
    });
    await warte(300);
    await warte(20);
    setzeWert(q<HTMLInputElement>('[data-testid="vorlage-wert-rechner"]')!, 'api.firma.example');
    taste('Escape');
    await warte(10);
    expect(zu).not.toHaveBeenCalled();
    expect(rueckfrage()).toBeTruthy();
  });
});

describe('K5: der Fokus kehrt auf den Auslöser zurück — auch wenn er neu gerendert wurde', () => {
  it('über die Kennung des Auslösers', async () => {
    getMock.mockImplementation(async () => ({ data: { template: {}, hinweise: [], befunde: [] } }));
    const { useState } = await import('react');
    function Seite() {
      const [offen, setOffen] = useState(false);
      const [runde, setRunde] = useState(0);
      return createElement(
        'div',
        null,
        // `key` changes on closing: the button is a new element afterwards.
        createElement(
          'button',
          { key: runde, 'data-testid': 'ausloeser', onClick: () => setOffen(true) },
          'Export'
        ),
        offen &&
          createElement(ExportDialog, {
            id: 1,
            name: 'X',
            onClose: () => {
              setOffen(false);
              setRunde((r) => r + 1);
            },
          })
      );
    }
    render(createElement(Seite));
    const vorher = q<HTMLButtonElement>('[data-testid="ausloeser"]')!;
    vorher.focus();
    act(() => vorher.click());
    await warte(20);
    expect(q('[data-testid="export-dialog"]')!.contains(document.activeElement)).toBe(true);
    taste('Escape');
    await warte(20);
    const nachher = q('[data-testid="ausloeser"]');
    expect(nachher).not.toBe(vorher);
    expect(document.activeElement).toBe(nachher);
  });
});

describe('K2/K4/M3: Herkunft am Connector', () => {
  const h = {
    art: 'skill' as const,
    vorlage: 'v',
    titel: 'T',
    stand: '2026-11-14',
    skill: { id: 7, key: 'k', name: 'N', version: '1.0.0', source: 'agent' },
  };
  it('neu installiert (andere Zeile) → „ersetzt“, entfallene Vorlage → kein Vergleich', () => {
    expect(skillZustand(h, { id: 8, status: 'active', version: '9.0.0', name: 'N' })).toBe(
      'ersetzt'
    );
    expect(
      skillZustand(h, { id: 7, status: 'active', version: '1.1.0', name: 'N', vorlageDa: false })
    ).toBe('entfallen');
    expect(
      skillZustand(h, { id: 7, status: 'active', version: '1.1.0', name: 'N', vorlageDa: true })
    ).toBe('neuer');
    expect(skillZustand(h, null)).toBe('fehlt');
  });

  it('„vom Assistenten entworfen“ steht an der Herkunft; kein Vergleichsknopf bei ersetzt/entfallen', () => {
    const c = (jetzt: object | null) =>
      ({
        id: 3,
        name: 'X',
        config: { baseUrl: 'https://a.example', auth: { kind: 'none' } },
        secret_ref: null,
        is_active: false,
        herkunft: h,
        herkunft_skill: jetzt,
      }) as never;
    render(
      createElement(HerkunftZeile, {
        c: c({ id: 8, status: 'active', version: '9.0.0', name: 'N' }),
        onVergleich: vi.fn(),
      })
    );
    expect(q('[data-testid="http-connector-herkunft-agent-3"]')!.textContent).toContain(
      'skills.byAgent'
    );
    expect(q('[data-testid="http-connector-herkunft-zustand-3"]')!.textContent).toContain(
      'httpConnectors.origin.state.ersetzt'
    );
    expect(q('[data-testid="http-connector-herkunft-vergleich-3"]')).toBeNull();
  });
});

describe('K3: technische Angaben in der Export-Vorschau mit allen Werten', () => {
  it('ein Eintrag je Operation, aufklappbar, mit jedem Wert', async () => {
    getMock.mockImplementation(async () => ({
      data: {
        template: { key: 'x' },
        befunde: [],
        hinweise: [
          {
            art: 'pruefen',
            feld: 'operations[suche]',
            grund: 'technisch',
            wert: 'fields: fields.customfield_kunde_mueller\nerrorPaths: kunde_mueller_fehler',
            anzahl: 2,
          },
        ],
      },
    }));
    render(createElement(ExportDialog, { id: 1, name: 'X', onClose: vi.fn() }));
    await warte(20);
    const eintrag = q('[data-testid="export-technisch"]')!;
    expect(eintrag.textContent).toContain('fields.customfield_kunde_mueller');
    expect(eintrag.textContent).toContain('kunde_mueller_fehler');
    expect(eintrag.textContent).toContain('(2)');
  });
});

describe('K5 mit Feld, das beim Öffnen den Fokus nimmt (autoFocus)', () => {
  it('„Aus Vorlage“ gibt den Fokus an den Knopf zurück, nicht an BODY', async () => {
    getMock.mockImplementation(async () => ({ data: [KOPF] }));
    const { useState } = await import('react');
    function Seite() {
      const [offen, setOffen] = useState(false);
      return createElement(
        'div',
        null,
        createElement(
          'button',
          { 'data-testid': 'aus-vorlage', onClick: () => setOffen(true) },
          'V'
        ),
        offen &&
          createElement(VorlagenDialog, {
            connectors: [],
            onCreated: vi.fn(),
            onClose: () => setOffen(false),
          })
      );
    }
    render(createElement(Seite));
    const knopf = q<HTMLButtonElement>('[data-testid="aus-vorlage"]')!;
    knopf.focus();
    act(() => knopf.click());
    await warte(20);
    expect(document.activeElement).toBe(q('[data-testid="vorlagen-suche"]'));
    taste('Escape');
    await warte(20);
    expect(document.activeElement).toBe(knopf);
  });
});

describe('Schlussrunde N2/N3: Rückfrage „Änderungen verwerfen?“', () => {
  it('Escape, dann Enter verwirft nichts; nach Escape in der Rückfrage ist der Fokus wieder im Feld', async () => {
    const onClose = vi.fn();
    render(mitRueckfrage(createElement(HttpConnectorFormModal, { onSaved: vi.fn(), onClose })));
    await warte(20);
    const name = document.activeElement as HTMLInputElement;
    setzeWert(name, 'Neue API');
    taste('Escape');
    await warte(10);
    const frage = rueckfrage()!;
    // The focus is on the text of the follow-up question, not on “Verwerfen und schließen” (discard and close) (N3) …
    expect(frage.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.tagName).not.toBe('BUTTON');
    // … so Enter confirms nothing.
    taste('Enter');
    await warte(10);
    expect(onClose).not.toHaveBeenCalled();
    // Escape in the follow-up question cancels; the focus returns to the form, to the field (N2).
    taste('Escape');
    await warte(20);
    expect(rueckfrage()).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(name);
    expect(name.value).toBe('Neue API');
  });

  it('auch nach „Abbrechen“ mit der Maus liegt der Fokus wieder im Formular', async () => {
    render(mitRueckfrage(createElement(DbFormular, { onSaved: vi.fn(), onClose: vi.fn() })));
    await warte(20);
    const feld = q<HTMLInputElement>('[data-testid="connector-formular"] input')!;
    feld.focus();
    setzeWert(feld, 'Lager');
    taste('Escape');
    await warte(10);
    act(() => knopfIn(rueckfrage()!, 'common.cancel').click());
    await warte(20);
    expect(document.activeElement).toBe(feld);
  });
});
