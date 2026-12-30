import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * BA8 — the acceptance check sees failed data sources. A KPI with broken SQL passed it unreported: the
 * page deferred the source, its error only came with the reload, and the Blick read the page response
 * alone. And when the page request itself failed (429 under the address's limit), nothing pointed at
 * the page. Through the real path: service response → `blickAufSeite` → `bewerteBlick` → `nimmAb`.
 */

const halter = vi.hoisted(() => ({ blickUrl: 'http://blick:8090' as string | undefined }));
vi.mock('../config.js', async (orig) => {
  const echt = (await orig()) as { config: Record<string, unknown> };
  return {
    config: new Proxy(echt.config, {
      get: (t, k) => (k === 'blickUrl' ? halter.blickUrl : t[k as string]),
    }),
  };
});
const query = vi.fn();
vi.mock('../db/pool.js', () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
vi.mock('../services/actions/url-guard.js', async (orig) => ({
  ...((await orig()) as object),
  assertPluginUrl: vi.fn(),
}));

const { nimmAb, behebbar, abnahmeAuftrag, abnahmeHinweis } =
  await import('../services/ai/abnahme.js');
type BlickErgebnis = import('../services/ai/blick-befunde.js').BlickErgebnis;

const sitzung = {
  userId: 1,
  username: 'anna',
  displayName: 'Anna',
  domain: 'local',
  roles: [],
  isAdmin: true,
  isSuperAdmin: false,
};

function ergebnis(teil: Partial<BlickErgebnis> = {}): BlickErgebnis {
  return {
    bereit: true,
    ms: 900,
    konsole: [],
    apiFehler: [],
    fuellend: [],
    quellenFehler: [],
    ...teil,
    roh: { elemente: [], seitenHoehe: 800, fensterHoehe: 852, kleineZiele: [], wortUmbrueche: [] },
  };
}

const fetchMock = vi.fn();
function dienstAntwortet(e: BlickErgebnis) {
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify(e), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
  );
}

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [{ app_slug: 'laden', page_slug: 'start' }] });
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('Abnahme: gescheiterte Quellen und nicht geladene Seiten (BA8)', () => {
  it('der Fehler einer nachgeladenen Kennzahl ist ein behebbarer Befund', async () => {
    // What the service reports once it folded in the reload's `errors` (apps/blick, `ausAntworten`).
    dienstAntwortet(
      ergebnis({
        quellenFehler: [
          {
            ref: 'kpi_umsatz',
            art: 'failed',
            detail: 'operator does not exist: timestamp with time zone + integer',
          },
        ],
      })
    );
    const a = (await nimmAb([{ appId: 3, slugs: ['start'] }], sitzung))!;
    expect(behebbar(a)).toBe(2); // desktop and tablet
    expect(abnahmeAuftrag(a)).toContain(
      'kpi_umsatz: data source failed (operator does not exist: timestamp with time zone + integer)'
    );
    expect(abnahmeHinweis(a, null, 'de')).toContain('Datenquelle gescheitert (kpi_umsatz)');
  });

  // ADR 0636: busy or failing platform (429, 5xx) is said, not fed back — a repair round could not
  // change anything in the page.
  it('eine Seite, deren Daten wegen 429 nicht kamen, wird gemeldet, aber nicht zur Reparatur gegeben', async () => {
    dienstAntwortet(
      ergebnis({ seiteNichtGeladen: { status: 429 }, apiFehler: ['429 /api/apps/3/pages/start'] })
    );
    const a = (await nimmAb([{ appId: 3, slugs: ['start'] }], sitzung))!;
    const arten = a.seiten[0]!.teile.flatMap((t) => t.befunde.map((b) => b.art));
    expect(arten).toContain('seite_nicht_geladen');
    expect(behebbar(a)).toBe(0);
    expect(abnahmeHinweis(a, null, 'de')).toContain('Seite nicht geladen');
    expect(abnahmeHinweis(a, null, 'en')).toContain('page did not load');
  });

  it('eine Seite, die mit 404 nicht lädt, ist ein behebbarer Befund', async () => {
    dienstAntwortet(
      ergebnis({ seiteNichtGeladen: { status: 404 }, apiFehler: ['404 /api/apps/3/pages/start'] })
    );
    const a = (await nimmAb([{ appId: 3, slugs: ['start'] }], sitzung))!;
    expect(behebbar(a)).toBe(4); // page not loaded + API error, both widths
    expect(abnahmeAuftrag(a)).toContain('The page data could not be loaded (HTTP 404)');
  });

  it('ohne jede Seitenanfrage: auch das ist ein Befund', async () => {
    dienstAntwortet(ergebnis({ seiteNichtGeladen: { status: null } }));
    const a = (await nimmAb([{ appId: 3, slugs: ['start'] }], sitzung))!;
    expect(behebbar(a)).toBe(2);
    expect(abnahmeAuftrag(a)).toContain('The page data was never requested');
  });

  it('ein Dienst ohne das Feld (vor BA8) meldet nichts Neues', async () => {
    dienstAntwortet(ergebnis());
    const a = (await nimmAb([{ appId: 3, slugs: ['start'] }], sitzung))!;
    expect(behebbar(a)).toBe(0);
  });
});
