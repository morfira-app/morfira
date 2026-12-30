import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

/**
 * The build assistant sees its page (demo findings L6–L8, A5; ADR 0396). The figures come from spike
 * V1 and the end-to-end run against a production instance: on the defects page of the architecture
 * firm, the list that fills the page scrolls 914 px inside while the page itself scrolls.
 */

const halter = vi.hoisted(() => ({ blickUrl: undefined as string | undefined }));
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
// The address check resolves DNS; `blick` exists only in the Compose network.
const adressePruefen = vi.fn();
vi.mock('../services/actions/url-guard.js', async (orig) => ({
  ...((await orig()) as object),
  assertPluginUrl: (...a: unknown[]) => adressePruefen(...a),
}));

const { bewerteBlick, blickText } = await import('../services/ai/blick-befunde.js');
const { BLICK_TOOLS } = await import('../services/ai/tools-blick.js');
type BlickErgebnis = import('../services/ai/blick-befunde.js').BlickErgebnis;

function ergebnis(
  teil: Partial<BlickErgebnis['roh']> & Partial<BlickErgebnis> = {}
): BlickErgebnis {
  const {
    elemente,
    seitenHoehe,
    fensterHoehe,
    kleineZiele,
    wortUmbrueche,
    angeschnitten,
    ...rest
  } = teil;
  return {
    bereit: true,
    ms: 1200,
    konsole: [],
    apiFehler: [],
    fuellend: [],
    quellenFehler: [],
    ...rest,
    roh: {
      elemente: elemente ?? [],
      seitenHoehe: seitenHoehe ?? 800,
      fensterHoehe: fensterHoehe ?? 852,
      kleineZiele: kleineZiele ?? [],
      wortUmbrueche: wortUmbrueche ?? [],
      ...(angeschnitten ? { angeschnitten } : {}),
    },
  };
}

describe('bewerteBlick', () => {
  // ADR 0410, physio demo PH7: “Nicht erschienen” (no-show) was only “N” on the tablet, and the table
  // scrolled sideways. The button was large enough, so the check for small targets saw nothing.
  it('angeschnittene Zeilen-Knöpfe — in beiden Ansichten, mit der Abhilfe, die wirklich hilft', () => {
    const e = ergebnis({
      angeschnitten: [
        {
          name: 'Nicht erschienen',
          breite: 140,
          sichtbar: 18,
          grund: 'scrollt',
          wo: 'zeile',
          ref: 'heute',
        },
        { name: 'Abgesagt', breite: 90, sichtbar: 0, grund: 'scrollt', wo: 'zeile', ref: 'heute' },
        {
          name: 'Patientenakte öff…',
          breite: 80,
          sichtbar: 80,
          grund: 'text',
          wo: 'sonst',
          ref: 'kopf',
        },
        // Without an element: shell of the platform, no finding.
        { name: 'Menü', breite: 40, sichtbar: 10, grund: 'abgeschnitten', wo: 'sonst' },
      ],
    });
    for (const ansicht of ['desktop', 'tablet'] as const) {
      const b = bewerteBlick(e, ansicht).filter((x) => x.art === 'angeschnitten');
      expect(b.map((x) => x.ref)).toEqual(['heute', 'kopf']);
      expect(b[0]!.text).toMatch(/^heute: 2 button\(s\) only partly visible/);
      expect(b[0]!.text).toContain('"Nicht erschienen" 18 of 140px visible');
      expect(b[0]!.text).toMatch(/scrolls sideways/);
      expect(b[0]!.text).toMatch(/options\.cards: true/);
      expect(b[0]!.text).toMatch(/NOT fixed by touch/);
      expect(b[1]!.text).toMatch(/^kopf: 1 button label\(s\) cut inside the button/);
      expect(b.map((x) => x.text).join(' ')).not.toContain('Menü');
    }
  });

  it('in der Höhe abgeschnittene Knöpfe: die Abhilfe nennt die Größe, nicht die Breite (BA32)', () => {
    const b = bewerteBlick(
      ergebnis({
        angeschnitten: [
          {
            name: 'Regen-Abbruch',
            breite: 64,
            sichtbar: 60,
            grund: 'hoehe',
            wo: 'sonst',
            ref: 'regen',
          },
        ],
      }),
      'desktop'
    );
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ art: 'angeschnitten', ref: 'regen' });
    expect(b[0]!.text).toContain('cut off at the top or bottom (e.g. "Regen-Abbruch" 60 of 64px');
    expect(b[0]!.text).toContain('size: "lg"');
    expect(b[0]!.text).not.toMatch(/more width/);
  });

  it('leer, weil es auf eine Auswahl wartet: ein Hinweis, kein Umbau (BA37)', () => {
    const flaeche = { ref: 'heute', hoehe: 400, leerUnten: 163, innenVerdeckt: 0 };
    const [b] = bewerteBlick(ergebnis({ elemente: [{ ...flaeche, wartet: true }] }), 'tablet');
    expect(b).toMatchObject({ art: 'leerflaeche', ref: 'heute', nurHinweis: true });
    expect(b!.text).toMatch(/waits for a selection/);
    expect(b!.text).not.toMatch(/layout_page/);
    // Counter-check: the same area without waiting stays a defect.
    const [m] = bewerteBlick(ergebnis({ elemente: [flaeche] }), 'tablet');
    expect(m!.nurHinweis).toBeUndefined();
    expect(m!.text).toMatch(/layout_page/);
  });

  it('gekürzte Termintitel sind ein Hinweis, ein gekürzter Knopf bleibt ein Mangel (BA35)', () => {
    const gekuerzt = { breite: 102, sichtbar: 102, grund: 'text' as const, ref: 'kalender' };
    const b = bewerteBlick(
      ergebnis({
        angeschnitten: [
          { ...gekuerzt, name: '09:00 Baubesprechung Rohbau', wo: 'termin' },
          { ...gekuerzt, name: 'Neuer Termin', wo: 'sonst' },
        ],
      }),
      'tablet'
    );
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ art: 'angeschnitten', nurHinweis: true });
    expect(b[0]!.text).toMatch(/^kalender: 1 appointment title/);
    expect(b[1]!.nurHinweis).toBeUndefined();
    // The button itself is visible in full — “102 of 102px visible” contradicted the finding (BA39).
    expect(b[1]!.text).toContain('(e.g. "Neuer Termin")');
    expect(b.map((x) => x.text).join(' ')).not.toContain('px visible');
  });

  it('ein Dienst vor ADR 0410 meldet keine angeschnittenen Knöpfe — kein Absturz', () => {
    expect(bewerteBlick(ergebnis(), 'tablet')).toEqual([]);
  });

  it('Mängelseite: füllende Liste scrollt innen, während die Seite scrollt — doppeltes Scrollen', () => {
    const e = ergebnis({
      seitenHoehe: 1264,
      fensterHoehe: 852,
      fuellend: ['liste'],
      elemente: [{ ref: 'liste', hoehe: 400, leerUnten: 0, innenVerdeckt: 914 }],
    });
    expect(bewerteBlick(e, 'desktop').map((b) => b.art)).toEqual(['doppeltes_scrollen']);
  });

  it('eine füllende Liste, die innen scrollt, während die Seite steht, ist gewollt', () => {
    const e = ergebnis({
      fuellend: ['liste'],
      elemente: [{ ref: 'liste', hoehe: 600, leerUnten: 0, innenVerdeckt: 900 }],
    });
    expect(bewerteBlick(e, 'desktop')).toEqual([]);
  });

  it('Leerfläche erst ab einer ganzen Rasterzeile, inneres Scrollen ohne fill', () => {
    const e = ergebnis({
      elemente: [
        // End-to-end run: cost tile of the Core console, a whole grid row empty.
        { ref: 'kosten', hoehe: 264, leerUnten: 75, innenVerdeckt: 0 },
        // Page header: 61 px empty, but one row less would cut off the text; no finding.
        { ref: 'kopf', hoehe: 128, leerUnten: 61, innenVerdeckt: 0 },
        { ref: 'formular', hoehe: 466, leerUnten: 0, innenVerdeckt: 32 },
      ],
    });
    expect(bewerteBlick(e, 'desktop').map((b) => [b.art, b.ref])).toEqual([
      ['leerflaeche', 'kosten'],
      ['innen_verdeckt', 'formular'],
    ]);
  });

  it('kleine Tipp-Ziele nur am Tablet; Quellen, Konsole, API und „nicht fertig“', () => {
    const e = ergebnis({
      bereit: false,
      kleineZiele: [{ name: 'Behoben', breite: 70, hoehe: 28, wo: 'zeile', ref: 'liste' }],
      wortUmbrueche: ['Präsentkorbgroß'],
      quellenFehler: [{ ref: 'lph_detail', art: 'failed', detail: 'syntax error' }],
      konsole: ['pageerror: x'],
      apiFehler: ['500 /api/x'],
    });
    expect(bewerteBlick(e, 'desktop').map((b) => b.art)).toEqual([
      'nicht_fertig',
      'wortumbruch',
      'quelle_gescheitert',
      'konsolenfehler',
      'api_fehler',
    ]);
    expect(bewerteBlick(e, 'tablet').map((b) => b.art)).toContain('kleines_ziel');
  });

  it('kleine Ziele getrennt nach Abhilfe — Felder heißen nie „Buttons“, die Hülle zählt nicht', () => {
    // Run 905: ten form fields of the defects page became “buttons in table rows”.
    const e = ergebnis({
      kleineZiele: [
        { name: 'Projekt', breite: 251, hoehe: 39, art: 'feld', wo: 'sonst', ref: 'erfassen' },
        { name: 'Gewerk', breite: 251, hoehe: 39, art: 'feld', wo: 'sonst', ref: 'erfassen' },
        { name: 'Status', breite: 120, hoehe: 24, art: 'feld', wo: 'kopf', ref: 'liste' },
        { name: 'Behoben', breite: 70, hoehe: 28, art: 'knopf', wo: 'zeile', ref: 'liste' },
        { name: 'Speichern', breite: 90, hoehe: 36, art: 'knopf', wo: 'sonst', ref: 'speichern' },
        // Without an element: header row of the platform, not changeable, no finding.
        { name: 'Hilfe', breite: 32, hoehe: 32, art: 'knopf', wo: 'sonst' },
      ],
    });
    const b = bewerteBlick(e, 'tablet');
    expect(b.map((x) => x.art)).toEqual([
      'kleines_ziel',
      'kleines_ziel',
      'kleines_feld',
      'kleines_feld',
    ]);
    const [zeile, knopf, filter, feld] = b.map((x) => x.text);
    expect(zeile).toMatch(/^liste: 1 row button.*options\.touch/);
    expect(knopf).toMatch(/^speichern: 1 button.*size: "lg"/);
    expect(filter).toMatch(/^liste: 1 column filter.*options\.cards/);
    expect(feld).toMatch(/^erfassen: 2 form field\(s\).*NOT buttons/);
    expect(b.map((x) => x.text).join(' ')).not.toContain('Hilfe');
    // Older services without kind and location: still treated as a button, not swallowed.
    const alt = bewerteBlick(
      ergebnis({ kleineZiele: [{ name: 'X', breite: 30, hoehe: 30, ref: 'a' }] }),
      'tablet'
    );
    expect(alt.map((x) => x.art)).toEqual(['kleines_ziel']);
  });

  it('der Text sagt ausdrücklich „nothing found“', () => {
    expect(blickText('/arch/maengel', 'tablet', ergebnis())).toBe(
      '/arch/maengel (tablet, 800px tall, viewport 852px): nothing found.'
    );
  });
});

describe('look_at_page', () => {
  const tool = BLICK_TOOLS.find((t) => t.definition.name === 'look_at_page')!;
  const sitzung = {
    userId: 1,
    username: 'anna',
    displayName: 'Anna',
    domain: 'local',
    roles: [],
    isAdmin: true,
    isSuperAdmin: false,
  };
  const fetchMock = vi.fn();

  beforeEach(() => {
    halter.blickUrl = 'http://blick:8090';
    query.mockReset().mockResolvedValue({ rows: [{ app_slug: 'arch', page_slug: 'maengel' }] });
    adressePruefen.mockReset();
    fetchMock.mockReset().mockImplementation(
      async () =>
        new Response(
          JSON.stringify(
            ergebnis({
              seitenHoehe: 1264,
              fuellend: ['liste'],
              elemente: [{ ref: 'liste', hoehe: 400, leerUnten: 0, innenVerdeckt: 914 }],
            })
          ),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  it('ohne Dienst oder ohne Sitzung: „nicht verfügbar“ statt zu raten', async () => {
    halter.blickUrl = undefined;
    const a = JSON.parse(
      await tool.handler({ page: 'maengel' }, { appId: 1, username: 'anna', sitzung })
    );
    expect(a.available).toBe(false);
    halter.blickUrl = 'http://blick:8090';
    const b = JSON.parse(await tool.handler({ page: 'maengel' }, { appId: 1, username: 'anna' }));
    expect(b.available).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('öffnet den Pfad der Seite als der Mensch, mit einem Token von zwei Minuten — Desktop und Tablet', async () => {
    const a = JSON.parse(
      await tool.handler({ page: 'maengel' }, { appId: 1, username: 'anna', sitzung })
    ) as { available: boolean; findings: number; report: string };
    expect(a.available).toBe(true);
    expect(a.findings).toBe(2);
    expect(a.report).toContain('/arch/maengel (desktop');
    expect(a.report).toContain('/arch/maengel (tablet');
    expect(a.report).toContain('double scrolling');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    expect(url).toBe('http://blick:8090/blick');
    // Via the one fetch path: the address is checked the way the validation service for e-invoices does it.
    expect(adressePruefen).toHaveBeenCalledWith('http://blick:8090', { resolveDns: true });
    const body = JSON.parse(init.body) as { pfad: string; token: string; ansicht: string };
    expect(body).toMatchObject({ pfad: '/arch/maengel', ansicht: 'desktop' });
    const claims = jwt.decode(body.token) as {
      username: string;
      exp: number;
      iat: number;
      blick?: boolean;
    };
    expect(claims.username).toBe('anna');
    expect(claims.exp - claims.iat).toBe(120);
    // Only the rate limiter reads it: the look's own budget per person (BA20).
    expect(claims.blick).toBe(true);
  });

  it('eine unbekannte Seite ist ein 404, kein Blick ins Leere', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(
      tool.handler({ page: 'gibtsnicht' }, { appId: 1, username: 'anna', sitzung })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('Fehler des Dienstes werden gemeldet, nicht verschluckt', async () => {
    fetchMock.mockResolvedValue(new Response('{"error":"page crashed"}', { status: 502 }));
    await expect(
      tool.handler(
        { page: 'maengel', viewport: 'desktop' },
        { appId: 1, username: 'anna', sitzung }
      )
    ).rejects.toMatchObject({ statusCode: 502, code: 'BLICK_SERVICE_ERROR' });
  });

  // ADR 0500 (follow-up G4c): the first look after a cold start ran into the timeout and counted as a
  // failed attempt of the assistant (M2a, run 887: “127.0.0.1:8092 unreachable: timeout exceeded”).
  it('Zeitgrenze, nicht erreichbar, besetzt: „nicht verfügbar“ — kein Fehler des Assistenten', async () => {
    const zeitgrenze = Object.assign(new Error('The operation was aborted due to timeout'), {
      name: 'TimeoutError',
    });
    const verweigert = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNREFUSED' },
    });
    for (const antwort of [
      () => Promise.reject(zeitgrenze),
      () => Promise.reject(verweigert),
      () => Promise.resolve(new Response('{"error":"busy"}', { status: 429 })),
    ]) {
      fetchMock.mockReset().mockImplementation(antwort);
      const a = JSON.parse(
        await tool.handler({ page: 'maengel' }, { appId: 1, username: 'anna', sitzung })
      ) as { available: boolean; reason: string; note: string };
      expect(a.available).toBe(false);
      expect(a.reason).toMatch(/^blick service (unreachable|busy)/);
      expect(a.note).toMatch(/not a mistake in your page/);
    }
  });
});
