import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SCRIPTS = resolve(import.meta.dirname, '../../../../scripts');
const m = await import(resolve(SCRIPTS, 'pruefstand-sicht.mjs'));
const browser = await import(resolve(SCRIPTS, 'pruefstand-sicht-browser.mjs'));
const ROH = resolve(
  import.meta.dirname,
  '../../../../pruefstand/sicht/roh-antworten/m1-dach-auftraege-zitat.txt'
);

/**
 * ADR 0499 (follow-up App appearance F2–F5) — the test bench no longer silently loses verdicts.
 *
 * - **F2** A piece of evidence that quotes an error message with straight quotation marks verbatim
 *   (`near "$"`) made the whole verdict unreadable — the page with the error band, of all, dropped out of
 *   the scoring and raised the visual score. Checked on the **real raw response** from M1.
 * - **F3** Every paid answer goes into the journal immediately; resuming does not ask for it again.
 * - **F4** A crashed tab is retried once, after that it shows up visibly as an error.
 * - **F5** The coverage (weight scored) sits next to the visual score.
 */

const v2 = m.ladePruefliste(2);

function urteilV2(wert: string, abweichend: Record<string, unknown> = {}) {
  return {
    pruefliste: 2,
    pflicht: Object.fromEntries(
      v2.pflicht.map((pt: { id: string }) => [
        pt.id,
        { wert: pt.id in abweichend ? abweichend[pt.id] : wert, beleg: 'x' },
      ])
    ),
    skalen: Object.fromEntries(v2.skalen.map((s: { id: string }) => [s.id, { wert: 3 }])),
    befunde: [],
  };
}

const buendel = {
  application: { slug: 'dach', meta: {} },
  pages: [{ slug: 'auftraege', elements: [], layouts: {} }],
};
const foto = {
  datei: '/tmp/x.png',
  kb: 120,
  bytes: Buffer.from('bild'),
  mediaType: 'image/png',
  geometrie: { befunde: [] },
};
const basis = () => ({
  an: true,
  pruefliste: v2,
  laeufe: 1,
  ansichten: ['desktop'],
  holeBuendel: async () => buendel,
  fotograf: async () => ({ ...foto }),
  status: async () => ({ bilderErlaubt: true }),
});

describe('F2: wörtlich zitierte Anführungszeichen machen ein Urteil nicht mehr unlesbar', () => {
  const roh = readFileSync(ROH, 'utf8');

  it('die echte Rohantwort aus M1 ist kein gültiges JSON — und wird jetzt gelesen, als „repariert“ markiert', () => {
    // Counter-check for the error: as it came, JSON.parse fails on the quote.
    const block = /```json\s*([\s\S]*?)```/.exec(roh)![1]!;
    expect(() => JSON.parse(block)).toThrow();
    const u = m.leseUrteil(roh, v2);
    expect(u.gueltig).toBe(true);
    expect(u.repariert).toBe(true);
    expect(u.nichtBewertet).toEqual([]);
    // The error band counts: L3 “nein” (no), with the quote in the evidence.
    expect(u.pflicht['L3']).toEqual({
      wert: 'nein',
      beleg: expect.stringContaining('syntax error at or near "$"'),
    });
    expect(u.befunde.map((b: { code: string }) => b.code)).toContain('fehlerband');
    expect(m.wertEinesUrteils(u, v2).prozent).toBe(40);
  });

  it('maskiert nur Zitate innerhalb einer Zeichenkette; gültiges JSON bleibt unberührt', () => {
    expect(m.zitateMaskieren('{"a": "near "$" hier", "b": 1}')).toBe(
      '{"a": "near \\"$\\" hier", "b": 1}'
    );
    const gut = '{"a": "x \\"y\\"", "b": ["c", "d"], "e": {"f": "g"}}';
    expect(m.zitateMaskieren(gut)).toBe(gut);
    expect(m.leseJson(gut)).toEqual({
      wert: { a: 'x "y"', b: ['c', 'd'], e: { f: 'g' } },
      repariert: false,
    });
  });

  it('kein Raten: steht ein Zitat vor einem Komma, bleibt die Antwort unlesbar', () => {
    const r = m.leseJson('{"a": "sagt "nein", dann", "b": 1}');
    expect(r.wert).toBeNull();
    expect(
      m.leseUrteil('{"pflicht": {"K1": {"wert": "ja", "beleg": "„x "y", z"}}}', v2).gueltig
    ).toBe(false);
  });

  it('die Anweisung ab Fassung 2 sagt, wie Zitate hineingehören; Fassung 1 bleibt Wort für Wort', () => {
    expect(m.anweisungAus(v2)).toContain(m.ZITAT_HINWEIS);
    expect(m.anweisungAus(m.ladePruefliste(1))).not.toContain(m.ZITAT_HINWEIS);
  });

  it('ein unlesbares Urteil wird einmal neu gefragt — gelesen zählt es, sonst sichtbar ohne Urteil', async () => {
    const antworten = ['Leider kein JSON.', JSON.stringify(urteilV2('ja'))];
    const einzel = vi.fn(async (_auftrag: Record<string, unknown>) => ({
      text: antworten.shift()!,
      quelle: 'modell',
    }));
    const r = await m.sichtKanal({
      ...basis(),
      urteiler: { art: 'modell', sendetBilder: true, einzel, paar: vi.fn() },
    });
    expect(einzel).toHaveBeenCalledTimes(2);
    expect(einzel.mock.calls[1]![0]).toMatchObject({ lauf: 1, wiederholung: 1 });
    expect(r.aufrufe).toBe(2);
    expect(r.bilder[0].wiederholt).toBe(1);
    expect(r.bilder[0].auswertung.sichtWert.median).toBe(100);
    expect(r.zusammenfassung.unlesbar).toEqual({ erst: 1, bleibt: 0, zitateGelesen: 0 });
    expect(m.sichtAbschnitt(r).join('\n')).toMatch(/1 Antwort\(en\) unlesbar.*1 danach gelesen/);

    // If it stays unreadable: no value, but in the report — and asked no more than once.
    const immer = vi.fn(async () => ({ text: 'nein', quelle: 'modell' }));
    const r2 = await m.sichtKanal({
      ...basis(),
      urteiler: { art: 'modell', sendetBilder: true, einzel: immer, paar: vi.fn() },
    });
    expect(immer).toHaveBeenCalledTimes(2);
    expect(r2.bilder[0].auswertung).toMatchObject({ gueltig: 0, ungueltig: { unlesbar: 1 } });
    expect(r2.bilder[0].urteile[0].grund).toMatch(/auch nach einer Wiederholung/);
    expect(m.sichtAbschnitt(r2).join('\n')).toMatch(/\*\*1 ohne Urteil\*\*/);
  });

  it('eine Aufzeichnung wird nicht wiederholt (sie antwortete wieder genauso)', async () => {
    const einzel = vi.fn(async () => ({ text: 'kaputt', quelle: 'aufgezeichnet' }));
    const r = await m.sichtKanal({
      ...basis(),
      urteiler: { art: 'aufgezeichnet', sendetBilder: false, einzel, paar: vi.fn() },
    });
    expect(einzel).toHaveBeenCalledTimes(1);
    expect(r.zusammenfassung.unlesbar.erst).toBe(0);
  });
});

describe('F3: jedes bezahlte Urteil steht sofort im Journal, Fortsetzen fragt es nicht noch einmal', () => {
  it('schreibt jede Modellantwort, und ein zweiter Lauf mit dem Journal ruft das Modell nicht', async () => {
    const zeilen: string[] = [];
    const modell = vi.fn(async () => ({
      text: JSON.stringify(urteilV2('teilweise')),
      quelle: 'modell',
      modell: 'claude-sonnet-5-5',
      usage: { inputTokens: 1000, outputTokens: 300 },
      kosten: { cost: 0.01, currency: 'USD' },
    }));
    const echt = { art: 'modell', sendetBilder: true, einzel: modell, paar: vi.fn() };
    const r1 = await m.sichtKanal({
      ...basis(),
      laeufe: 2,
      urteiler: m.journalUrteiler(echt, {
        schreibe: (e: unknown) => zeilen.push(JSON.stringify(e)),
      }),
    });
    expect(modell).toHaveBeenCalledTimes(2);
    expect(zeilen).toHaveLength(2);

    // Abort after the first verdict: only the first line is there, the second half written.
    const { eintraege, kaputt } = m.leseJournal(`${zeilen[0]}\n${zeilen[1]!.slice(0, 40)}`);
    expect([eintraege.length, kaputt]).toEqual([1, 1]);
    modell.mockClear();
    const r2 = await m.sichtKanal({
      ...basis(),
      laeufe: 2,
      urteiler: m.journalUrteiler(echt, { eintraege, schreibe: () => undefined }),
    });
    expect(modell).toHaveBeenCalledTimes(1);
    expect(r2.bilder[0].quellen).toEqual(['journal', 'modell']);
    expect(r2.aufrufe).toBe(1);
    // The same result as without abort, and the cost of the journal verdicts is included.
    expect(r2.bilder[0].auswertung.sichtWert).toEqual(r1.bilder[0].auswertung.sichtWert);
    expect(r2.kosten.USD).toBeCloseTo(r1.kosten.USD);
    expect(m.sichtAbschnitt(r2).join('\n')).toMatch(/1 Urteil\(e\) aus dem Journal/);
  });

  it('ein Eintrag gilt nur für dieselbe Modellwahl und dieselbe Fassung der Prüfliste', async () => {
    const eintrag = {
      stelle: 'dach/auftraege@desktop#1@v2',
      modellWahl: null,
      text: JSON.stringify(urteilV2('ja')),
    };
    const modell = vi.fn(async () => ({
      text: JSON.stringify(urteilV2('nein')),
      quelle: 'modell',
    }));
    const echt = { art: 'modell', sendetBilder: true, einzel: modell, paar: vi.fn() };
    const anderesModell = m.journalUrteiler(echt, {
      eintraege: [eintrag],
      modellWahl: '@x/anderes',
      schreibe: () => undefined,
    });
    await m.sichtKanal({ ...basis(), urteiler: anderesModell });
    expect(modell).toHaveBeenCalledTimes(1);
    const gleich = m.journalUrteiler(echt, { eintraege: [eintrag], schreibe: () => undefined });
    const r = await m.sichtKanal({ ...basis(), urteiler: gleich });
    expect(modell).toHaveBeenCalledTimes(1);
    expect(r.bilder[0].auswertung.sichtWert.median).toBe(100);
  });
});

describe('F4: ein abgestürzter Tab wird einmal wiederholt, dann sichtbar als Fehler', () => {
  const warte = vi.fn(async () => undefined);

  it('„Page crashed“ → neuer Versuch (Browser bei Bedarf neu), das Foto zählt', async () => {
    const einmal = vi
      .fn()
      .mockRejectedValueOnce(new Error('page.goto: Page crashed\nCall log: …'))
      .mockResolvedValueOnce({ datei: '/x.png', apiFehler: [] });
    const vor = vi.fn(async () => undefined);
    const f = await browser.fotoMitWiederholung(einmal, { warte, vorWiederholung: vor });
    expect(f).toEqual({ datei: '/x.png', wiederholt: true });
    expect(vor).toHaveBeenCalledTimes(1);
    expect(einmal).toHaveBeenCalledTimes(2);
  });

  it('stürzt auch die Wiederholung ab: Fehler mit Vermerk — und der Bericht nennt das Bild', async () => {
    const einmal = vi.fn().mockRejectedValue(new Error('page.evaluate: Target crashed '));
    const f = await browser.fotoMitWiederholung(einmal, { warte });
    expect(f).toMatchObject({ fehler: expect.stringMatching(/Target crashed/), wiederholt: true });
    expect(einmal).toHaveBeenCalledTimes(2);

    const r = await m.sichtKanal({
      ...basis(),
      fotograf: async () => f,
      urteiler: { art: 'modell', sendetBilder: true, einzel: vi.fn(), paar: vi.fn() },
    });
    expect(r.zusammenfassung.fotoFehler).toEqual(['auftraege@desktop']);
    expect(r.zusammenfassung.jeAnsicht.desktop.ohneFoto).toBe(1);
    expect(m.sichtAbschnitt(r).join('\n')).toMatch(
      /1 Foto\(s\) nicht entstanden.*auftraege@desktop/
    );
  });

  it('andere Fehler werden nicht wiederholt (sie träfen die Seite genauso)', async () => {
    const einmal = vi.fn().mockRejectedValue(new Error('page.goto: net::ERR_CONNECTION_REFUSED'));
    const f = await browser.fotoMitWiederholung(einmal, { warte });
    expect(f).toEqual({ fehler: 'page.goto: net::ERR_CONNECTION_REFUSED' });
    expect(einmal).toHaveBeenCalledTimes(1);
  });

  it('429 bleibt wie bisher: Pause, ein zweiter Versuch', async () => {
    const einmal = vi
      .fn()
      .mockResolvedValueOnce({ datei: '/x.png', apiFehler: ['429 /api/apps/x/pages/y'] })
      .mockResolvedValueOnce({ datei: '/x.png', apiFehler: [] });
    const w = vi.fn(async () => undefined);
    expect(await browser.fotoMitWiederholung(einmal, { warte: w })).toEqual({
      datei: '/x.png',
      wiederholt: true,
    });
    expect(w).toHaveBeenCalledWith(20_000);
  });
});

describe('F5: die Abdeckung steht neben dem Sicht-Wert', () => {
  it('eine fast leere Seite: hoher Wert auf wenigen Punkten — die Abdeckung zeigt es', () => {
    // This is how M1 judged `/aw-elektro/meine-aufgaben` (desktop): 97.2% at 18 of 33 weight.
    const n = 'n/a';
    const u = m.leseUrteil(
      JSON.stringify(
        urteilV2('ja', {
          K2: n,
          D1: n,
          D2: n,
          D3: n,
          D4: n,
          W1: n,
          W2: n,
          W3: n,
          W4: n,
          M1: 'teilweise',
        })
      ),
      v2
    );
    const w = m.wertEinesUrteils(u, v2);
    expect(w.prozent).toBe(97.2);
    expect(w.abdeckung).toBe(54.5);
    expect(m.wertEinesUrteils(m.leseUrteil(JSON.stringify(urteilV2('ja')), v2), v2).abdeckung).toBe(
      100
    );
  });

  it('Bild, Ansicht und Bericht tragen sie', async () => {
    const einzel = vi.fn(async () => ({
      text: JSON.stringify(urteilV2('ja', { D1: 'n/a', D2: 'n/a' })),
      quelle: 'modell',
    }));
    const r = await m.sichtKanal({
      ...basis(),
      urteiler: { art: 'modell', sendetBilder: true, einzel, paar: vi.fn() },
    });
    expect(r.bilder[0].auswertung.abdeckung.median).toBe(87.9);
    expect(r.zusammenfassung.jeAnsicht.desktop.abdeckung).toBe(87.9);
    const text = m.sichtAbschnitt(r).join('\n');
    expect(text).toMatch(/\| Abdeckung \|/);
    expect(text).toMatch(/87,9 %/);
  });
});
