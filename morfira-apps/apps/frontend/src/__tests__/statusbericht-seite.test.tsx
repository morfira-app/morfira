import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
import '../lib/i18n.js';
import type { Statusbericht } from '@morfira/zod-schemas';

/**
 * Tab “Was sieht mein Betreuer?” (what does my caretaker see?) (ADR 0513).
 *
 * The page shows the status report readably **and** verbatim — the verbatim text is exactly the server's
 * answer, nothing added, nothing removed. It says that nothing is sent yet, and for
 * a small instance it says why the AI usage appears only as a total.
 */

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({}) }));

const { default: AdminStatusbericht } = await import('../features/admin/AdminStatusbericht.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const posten = { aufrufe: 30, eingabeTokens: 1000, ausgabeTokens: 100, kosten: 1.23 };

function bericht(teil: Partial<Statusbericht> = {}): Statusbericht {
  return {
    format: 'morfiraStatus:1',
    instanz: '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b',
    erzeugtAm: '2026-11-24T10:00:00.000Z',
    status: 'CRITICAL',
    statusCode: 2,
    version: { software: '0e6195b2', migration: 292, migrationenAusstehend: null },
    pruefungen: [
      {
        key: 'systemUpdates',
        thema: 'updates',
        schwere: 'sollte',
        status: 'todo',
        grund: 'sicherheit',
        werte: { updates: 5, sicherheit: 4 },
      },
    ],
    ressourcen: {
      platten: [{ key: 'backups', gesamtBytes: 1e11, freiBytes: 2e10, belegtProzent: 80 }],
      datenbankBytes: 8e7,
      sicherungLokal: { eingerichtet: true, letzteAm: '2026-11-24T02:00:00.000Z', alterStunden: 8 },
      sicherungExtern: { gemeldet: true, ok: false, letzteAm: '2026-11-22T03:02:43.000Z' },
    },
    laeufe24h: {
      aktionen: { gesamt: 4, fehler: 1 },
      workflows: { gesamt: 2, fehler: 0 },
      eingangskanaeleGestaut: 0,
      abfragenGestoert: 0,
      loeschregelnGescheitert: 0,
      auditLuecken: 0,
      nachweisLuecken: 0,
    },
    fehler24h: [{ quelle: 'client', art: 'unbehandelt', bereich: 'seite', anzahl: 14 }],
    alarme: ['backup-extern'],
    nutzung: { apps: 9, konten: '6-20', sitzungen: 3 },
    ki: {
      zeitraumTage: 30,
      waehrung: 'EUR',
      gesamt: posten,
      heute: posten,
      jeModell: [{ modell: '@anthropic-api/claude-sonnet-5-5', ...posten }],
      jeArt: [{ art: 'builder', ...posten }],
    },
    ...teil,
  };
}

async function zeige(daten: Statusbericht) {
  // Since ADR 0514 the page carries the caretaker administration — it asks its own endpoints.
  getMock
    .mockReset()
    .mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad === '/api/admin/betreuer'
          ? { data: [] }
          : pfad === '/api/features'
            ? { data: { betreuung: true } }
            : { data: daten }
      )
    );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AdminStatusbericht))
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('AdminStatusbericht', () => {
  it('asks the report endpoint and shows the status in plugin convention', async () => {
    await zeige(bericht());
    expect(getMock).toHaveBeenCalledWith('/api/admin/operations/statusbericht');
    const status = container.querySelector('[data-testid="statusbericht-status"]');
    expect(status?.getAttribute('data-status')).toBe('CRITICAL');
    expect(status?.textContent).toContain('CRITICAL (2)');
  });

  it('says that the instance sends nothing on its own, and carries the caretaker list', async () => {
    await zeige(bericht());
    expect(container.querySelector('[data-testid="statusbericht-versand"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="betreuer-verwaltung"]')).not.toBeNull();
  });

  it('shows the wording exactly as the server answered', async () => {
    const daten = bericht();
    await zeige(daten);
    const wortlaut = container.querySelector('[data-testid="statusbericht-wortlaut"]');
    expect(JSON.parse(wortlaut?.textContent ?? '')).toEqual(daten);
  });

  it('lists the checks with key, reason and measured values', async () => {
    await zeige(bericht());
    const liste = container.querySelector('[data-testid="statusbericht-pruefungen"]');
    expect(liste?.textContent).toContain('systemUpdates · todo · sicherheit');
    expect(liste?.textContent).toContain('sicherheit=4');
  });

  it('explains why a small instance reports AI usage only in total', async () => {
    await zeige(bericht());
    expect(container.querySelector('[data-testid="statusbericht-vergroebert"]')).toBeNull();
    act(() => root.unmount());
    container.remove();
    await zeige(bericht({ ki: { ...bericht().ki, jeModell: null, jeArt: null } }));
    expect(container.querySelector('[data-testid="statusbericht-vergroebert"]')).not.toBeNull();
  });
});
