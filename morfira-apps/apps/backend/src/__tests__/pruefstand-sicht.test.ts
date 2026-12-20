import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { collectDesignProblems } from '@morfira/builder-shared';
import { bewerteBlick, type BlickErgebnis } from '../services/ai/blick-befunde.js';

const SICHT = resolve(import.meta.dirname, '../../../../scripts/pruefstand-sicht.mjs');
const SICHT_DIR = resolve(import.meta.dirname, '../../../../pruefstand/sicht');
const HILFE_ELEMENTE = resolve(import.meta.dirname, '../../../../docs/help/element');
const m = await import(SICHT);

/**
 * ADR 0481 — the computing core of the visual channel in the test bench.
 *
 * No test here calls a model. The yardstick is the **twelve recorded verdicts from spike V3**
 * (three runs each with Sonnet 5.5, `pruefstand/sicht/aufzeichnung-v3/`) and the five demo bundles: the
 * evaluation must yield exactly the numbers that the spike log (§5a) counted by hand,
 * and the metrics exactly those of the baseline measurement.
 */

type Urteil = ReturnType<typeof m.leseUrteil>;
const v1 = m.ladePruefliste(1);
const v2 = m.ladePruefliste(2);
const jeBild: Map<string, unknown[]> = m.urteileJeBild(join(SICHT_DIR, 'aufzeichnung-v3'));
const auswertung = (bild: string) =>
  m.werteBildAus(
    (jeBild.get(bild) ?? []).map((u) => m.leseUrteil(u, v1)),
    v1
  );

/** A complete verdict per version 2 with a value for all points (deviations per point). */
function urteilV2(wert: string, abweichend: Record<string, unknown> = {}, skala = 4) {
  return {
    pruefliste: 2,
    pflicht: Object.fromEntries(
      v2.pflicht.map((pt: { id: string }) => [
        pt.id,
        { wert: pt.id in abweichend ? abweichend[pt.id] : wert, beleg: 'x' },
      ])
    ),
    skalen: Object.fromEntries(
      v2.skalen.map((s: { id: string }) => [s.id, { wert: skala, beleg: 'x' }])
    ),
    befunde: [],
  };
}

describe('Die Prüflisten', () => {
  it('jede Fassung ist wohlgeformt (Kennungen, Gewichte, Werte, `sonstiges`)', () => {
    const alle: Map<number, unknown> = m.prueflisten();
    expect([...alle.keys()].sort()).toEqual([1, 2, 3]);
    for (const p of alle.values()) expect(m.pruefeForm(p)).toEqual([]);
  });

  it('Fassung 3 ist Fassung 2 bis auf den Wartezustand in L3 und der Befund-Erklärung (GL17, ADR 0501)', () => {
    const v2 = m.ladePruefliste(2);
    const v3 = m.ladePruefliste(3);
    // Everything that carries the value stays the same — weights, points, scales, codes.
    expect(v3.pflicht.map((p: { id: string; gewicht: number }) => [p.id, p.gewicht])).toEqual(
      v2.pflicht.map((p: { id: string; gewicht: number }) => [p.id, p.gewicht])
    );
    expect(v3.skalen).toEqual(v2.skalen);
    expect(v3.befund_codes).toEqual(v2.befund_codes);
    const anders = v3.pflicht.filter(
      (p: { id: string; text: string }, i: number) => p.text !== v2.pflicht[i].text
    );
    expect(anders.map((p: { id: string }) => p.id)).toEqual(['L3']);
    expect(anders[0].text).toContain('Wartet auf einen Wert');
    expect(v3.befunde_erklaerung).toContain('kein `fehlerband`');
    // Without a value the highest version applies.
    expect(m.ladePruefliste().version).toBe(3);
  });

  it('Version 1 ist die Liste aus Spike V3: 13 Pflichtpunkte ja/nein/n/a, fünf Skalen, je Gewicht 1', () => {
    expect(v1.pflicht.map((p: { id: string }) => p.id)).toEqual([
      'K1',
      'K2',
      'F1',
      'F2',
      'W1',
      'W2',
      'W3',
      'A1',
      'L1',
      'L2',
      'L3',
      'L4',
      'D1',
    ]);
    expect(v1.werte).toEqual(['ja', 'nein', 'n/a']);
    expect(v1.skalen).toHaveLength(5);
    expect(v1.pflicht.every((p: { gewicht: number }) => p.gewicht === 1)).toBe(true);
  });

  it('Version 2 trägt Pflichtpunkte für die Bausteine des Zielbilds, mit Gewicht und „teilweise“', () => {
    const text = (id: string) => v2.pflicht.find((p: { id: string }) => p.id === id)?.text ?? '';
    expect(v2.werte).toEqual(['ja', 'teilweise', 'nein', 'n/a']);
    // Condition 1 from V3: main action in the header, tile with subline/tone/target, one surface canon, accent
    // on every button — plus exactly one heading, formatted and readable values, uniform icons.
    expect(text('K1')).toMatch(/genau eine/);
    expect(text('K2')).toMatch(/rechts im Seitenkopf/);
    expect(text('F1')).toMatch(/Flächen-Kanon/);
    expect(text('D1')).toMatch(/Unterzeile/);
    expect(text('D2')).toMatch(/Ton als Fläche/);
    expect(text('D3')).toMatch(/weiterführt/);
    expect(text('A1')).toMatch(/Akzent an jedem Knopf/);
    expect(text('W1')).toMatch(/lesbare Beschriftung/);
    expect(text('W2')).toMatch(/Werte sind formatiert/);
    expect(text('M1')).toMatch(/jeder Eintrag ein Symbol oder keiner/);
    const summe = v2.pflicht.reduce((n: number, p: { gewicht: number }) => n + p.gewicht, 0);
    expect(summe).toBe(33);
    // The design points (reachable only with the building blocks of phases 1–2) carry half.
    const gestaltung = v2.pflicht
      .filter((p: { gestaltung?: boolean }) => p.gestaltung)
      .reduce((n: number, p: { gewicht: number }) => n + p.gewicht, 0);
    expect(gestaltung).toBe(17);
  });

  it('Version 2 erwartet keinen Leerraum vom Bild (Auflage 3 — den misst die Geometrie)', () => {
    expect(v2.befund_codes).not.toContain('leerraum');
    for (const p of v2.pflicht) expect(p.text).not.toMatch(/leer(raum|e fläche)/i);
    expect(v2.skalen.map((s: { id: string }) => s.id)).not.toContain('dichte');
    expect(m.anweisungAus(v2)).toMatch(/Leere Flächen bewertest du nicht/);
  });

  it('die Anweisung nennt jeden Punkt und das Schema mit der Versionsnummer', () => {
    const a = m.anweisungAus(v2);
    for (const p of v2.pflicht) expect(a).toContain(`\`${p.id}\` ${p.text}`);
    expect(a).toContain('"pruefliste": 2');
    expect(a).toContain('"wert": "ja|teilweise|nein|n/a"');
    // Version 1 stays the V3 form: without a version field (the recordings carry none).
    expect(m.anweisungAus(v1)).not.toContain('"pruefliste"');
    expect(m.paarAnweisungAus(v2)).toMatch(/"besser": "A\|B\|gleich"/);
  });
});

describe('Auswertung gegen die aufgezeichneten Urteile aus Spike V3 (§5a)', () => {
  // Scale sum per run, as counted by hand in the spike log.
  const SOLL: Record<string, number[]> = {
    'bild-a1.png': [14, 14, 15], // /dach/cockpit
    'bild-a2.png': [15, 16, 16], // /arch/start vorher (V1)
    'bild-a3.png': [15, 14, 17], // /elektro/materialstamm nachher (V1)
    'bild-b1.png': [18, 16, 17], // /laden/tagesuebersicht
    'bild-b2.png': [20, 20, 20], // /arch/start nachher (V1)
    'bild-b3.png': [10, 9, 10], // /elektro/materialstamm vorher (V1)
    'bild-c1.png': [16, 16, 16], // /arch/start (Live)
    'bild-c2.png': [9, 9, 11], // /elektro/auftraege
    'bild-c3.png': [18, 18, 17], // /physio/start
    'bild-d1.png': [20, 22, 22], // Mockup Start „sachlich“
    'bild-d2.png': [20, 20, 21], // Mockup Materialstamm „weich“
    'bild-d3.png': [21, 22, 22], // Mockup Start „kontrastreich“
  };

  it('zwölf Bilder, je drei gültige Läufe', () => {
    expect([...jeBild.keys()].sort()).toEqual(Object.keys(SOLL).sort());
    for (const bild of Object.keys(SOLL)) {
      const a = auswertung(bild);
      expect(a.laeufe, bild).toBe(3);
      expect(a.gueltig, bild).toBe(3);
      expect(a.nichtBewertet, bild).toBe(0);
    }
  });

  it.each(Object.entries(SOLL))('%s: Skalen-Summen je Lauf und ihr Median', (bild, soll) => {
    const a = auswertung(bild);
    expect(a.skalenSumme.je).toEqual(soll);
    expect(a.skalenSumme.median).toBe([...soll].sort((x, y) => x - y)[1]);
  });

  it('Streuung höchstens ein Punkt je Skala bei allen zwölf Bildern (Bestehensgrenze V3)', () => {
    for (const bild of Object.keys(SOLL))
      expect(auswertung(bild).maxSpannweiteSkala, bild).toBeLessThanOrEqual(1);
    // And with two images entirely without spread.
    expect(auswertung('bild-b2.png').maxSpannweiteSkala).toBe(0);
    expect(auswertung('bild-c1.png').maxSpannweiteSkala).toBe(0);
  });

  it('Vorher/Nachher: in jedem Lauf ist das Nachher besser — Architektur 15–16 → 20, Elektro 9–10 → 14–17', () => {
    const paare = [
      ['bild-a2.png', 'bild-b2.png'],
      ['bild-b3.png', 'bild-a3.png'],
    ] as const;
    for (const [vorher, nachher] of paare) {
      const v = auswertung(vorher).skalenSumme.je;
      const n = auswertung(nachher).skalenSumme.je;
      v.forEach((x: number, i: number) =>
        expect(n[i], `${vorher} → ${nachher}, Lauf ${i + 1}`).toBeGreaterThan(x)
      );
    }
    expect(auswertung('bild-a2.png').skalenSumme.median).toBe(16);
    expect(auswertung('bild-b2.png').skalenSumme.median).toBe(20);
    expect(auswertung('bild-b3.png').skalenSumme.median).toBe(10);
    expect(auswertung('bild-a3.png').skalenSumme.median).toBe(15);
  });

  it('Pflicht-Mängel Vorher/Nachher: Architektur 3 → 0, Elektro 7–8 → 4; Mockup alle bis auf 1× D1', () => {
    const maengel = (bild: string) => {
      const a = auswertung(bild);
      return a.pflichtJa.von.map((von: number, i: number) => von - a.pflichtJa.je[i]);
    };
    expect(maengel('bild-a2.png')).toEqual([3, 3, 3]);
    expect(maengel('bild-b2.png')).toEqual([0, 0, 0]);
    expect(maengel('bild-b3.png')).toEqual([8, 8, 7]);
    expect(maengel('bild-a3.png')).toEqual([4, 4, 4]);
    expect(maengel('bild-d1.png')).toEqual([0, 0, 1]);
    expect(auswertung('bild-d1.png').punkte['D1'].werte).toEqual(['ja', 'ja', 'nein']);
    // The median of a point does not carry the outlier along.
    expect(auswertung('bild-d1.png').punkte['D1'].median).toBe(1);
  });

  it('Trefferquote 17 von 22 Soll-Befunden (Mehrheit der Läufe), wie im Protokoll', () => {
    // Target findings from spike §5; `abgeschnitten`/`quer_scrollen` is a finding, `keine_hauptaktion`
    // was “questionable” and does not count.
    const soll: Record<string, string[][]> = {
      'bild-a1.png': [
        ['kacheln_ohne_aussage'],
        ['tabelle_nackt'],
        ['leerraum'],
        ['laerm_blaetterleiste'],
        ['abgeschnitten'],
      ],
      'bild-b1.png': [['tabelle_nackt'], ['leerraum'], ['sonstiges']],
      'bild-c1.png': [
        ['kacheln_ohne_aussage'],
        ['tabelle_nackt'],
        ['kanten_ausgefranst'],
        ['leerraum'],
      ],
      'bild-c2.png': [
        ['rohwerte'],
        ['laerm_filterzeile'],
        ['akzent_bricht'],
        ['formular_schlauch'],
        ['abgeschnitten', 'quer_scrollen'],
      ],
      'bild-c3.png': [
        ['kacheln_ohne_aussage'],
        ['tabelle_nackt'],
        ['kanten_ausgefranst'],
        ['laerm_blaetterleiste'],
        ['leerraum'],
      ],
    };
    let gesamt = 0;
    let treffer = 0;
    for (const [bild, liste] of Object.entries(soll)) {
      const gefunden = new Set(auswertung(bild).befunde);
      for (const codes of liste) {
        gesamt++;
        if (codes.some((c) => gefunden.has(c))) treffer++;
      }
    }
    expect({ treffer, gesamt }).toEqual({ treffer: 17, gesamt: 22 });
    // The stable extra findings on /elektro/auftraege (in all three runs, checked on the image).
    expect(auswertung('bild-c2.png').befunde).toEqual(
      expect.arrayContaining(['tabelle_nackt', 'leerraum', 'laerm_blaetterleiste', 'kein_kopf'])
    );
  });
});

describe('Eine ungültige Antwort zählt als „nicht bewertet“ — nicht als 0 und nicht als voll', () => {
  it('kein JSON: das Urteil ist ungültig und fällt aus dem Median', () => {
    const kaputt = m.leseUrteil('Das Bild zeigt eine ordentliche Seite.', v2);
    expect(kaputt.gueltig).toBe(false);
    expect(Object.values(kaputt.pflicht).every((p) => (p as { wert: unknown }).wert === null)).toBe(
      true
    );
    const gut = m.leseUrteil(JSON.stringify(urteilV2('ja')), v2);
    const a = m.werteBildAus([gut, kaputt, gut], v2);
    expect(a.gueltig).toBe(2);
    expect(a.sichtWert.je).toEqual([100, 100]);
    expect(a.sichtWert.median).toBe(100);
  });

  it('ein Punkt mit unbekanntem Wert fällt aus Zähler und Nenner', () => {
    const ungueltig = m.leseUrteil(
      JSON.stringify(urteilV2('ja', { K2: 'vielleicht' })),
      v2
    ) as Urteil;
    expect(ungueltig.gueltig).toBe(true);
    expect(ungueltig.pflicht['K2'].wert).toBeNull();
    expect(ungueltig.nichtBewertet).toEqual(['K2']);
    const w = m.wertEinesUrteils(ungueltig, v2);
    // K2 weighs 3: not scored means 30 of 30 — neither 30 of 33 (as 0) nor 33 of 33 (as full).
    expect({ punkte: w.punkte, moeglich: w.moeglich, nichtBewertet: w.nichtBewertet }).toEqual({
      punkte: 30,
      moeglich: 30,
      nichtBewertet: 1,
    });
    const alsNull = m.wertEinesUrteils(
      m.leseUrteil(JSON.stringify(urteilV2('ja', { K2: 'nein' })), v2),
      v2
    );
    const alsVoll = m.wertEinesUrteils(m.leseUrteil(JSON.stringify(urteilV2('ja')), v2), v2);
    expect([alsNull.punkte, alsNull.moeglich]).toEqual([30, 33]);
    expect([alsVoll.punkte, alsVoll.moeglich]).toEqual([33, 33]);
  });

  it('„teilweise“ zählt halb, `n/a` gar nicht', () => {
    const w = m.wertEinesUrteils(
      m.leseUrteil(JSON.stringify(urteilV2('ja', { K2: 'teilweise', D1: 'n/a' })), v2),
      v2
    );
    expect([w.punkte, w.moeglich, w.na]).toEqual([29.5, 31, 1]);
  });

  it('eine Skala außerhalb 1–5 macht die Skalen-Summe des Laufs leer, nicht kleiner', () => {
    const roh = urteilV2('ja');
    (roh.skalen as Record<string, unknown>)['hierarchie'] = { wert: 7 };
    const u = m.leseUrteil(JSON.stringify(roh), v2);
    expect(u.skalen['hierarchie']).toBeNull();
    expect(m.wertEinesUrteils(u, v2).skalenSumme).toBeNull();
  });

  it('eine Antwort zu einer anderen Fassung zählt nicht', () => {
    const u = m.leseUrteil(JSON.stringify({ ...urteilV2('ja'), pruefliste: 1 }), v2);
    expect(u.gueltig).toBe(false);
    expect(u.grund).toMatch(/Prüfliste 1/);
  });

  it('ein Code-Block um das JSON stört nicht; ein erfundener Befund-Code wird `sonstiges`', () => {
    const roh = { ...urteilV2('ja'), befunde: [{ code: 'zu_bunt', ort: 'oben', text: 'x' }] };
    const u = m.leseUrteil('Hier mein Urteil:\n```json\n' + JSON.stringify(roh) + '\n```', v2);
    expect(u.gueltig).toBe(true);
    expect(u.befunde).toEqual([
      { code: 'sonstiges', unbekannt: 'zu_bunt', ort: 'oben', text: 'x' },
    ]);
  });
});

describe('Paarvergleich mit vertauschter Reihenfolge (Auflage 2)', () => {
  const sag = (besser: string) => JSON.stringify({ besser, gruende: ['F1'] });

  it('dasselbe Bild in beiden Reihenfolgen entscheidet', () => {
    expect(m.paarErgebnis(sag('B'), sag('A')).ergebnis).toBe('zweites');
    expect(m.paarErgebnis(sag('A'), sag('B')).ergebnis).toBe('erstes');
    expect(m.paarErgebnis(sag('gleich'), sag('gleich')).ergebnis).toBe('gleich');
  });

  it('ein Urteil nach der Position hält der Vertauschung nicht stand → unentschieden', () => {
    expect(m.paarErgebnis(sag('A'), sag('A')).ergebnis).toBe('unentschieden');
    expect(m.paarErgebnis(sag('B'), sag('B')).ergebnis).toBe('unentschieden');
    expect(m.paarErgebnis(sag('B'), sag('gleich')).ergebnis).toBe('unentschieden');
  });

  it('eine unlesbare Antwort macht das Paar „nicht bewertet“', () => {
    expect(m.paarErgebnis(sag('B'), 'weiß nicht').ergebnis).toBe('nicht bewertet');
    expect(m.paarErgebnis(null, sag('A')).ergebnis).toBe('nicht bewertet');
  });
});

describe('Kennzahlen: dieselbe Logik wie `zaehlen.py`, gegen die fünf Demo-Bündel', () => {
  const fixture = JSON.parse(
    readFileSync(join(SICHT_DIR, 'kennzahlen-fuenf-buendel.json'), 'utf8')
  );
  const k = m.kennzahlen(fixture.buendel);

  it('trifft die Ausgangsmessung vom 2026-11-18', () => {
    expect(k).toMatchObject({
      seiten: 56,
      elemente: 218,
      elementtypen_benutzt: 18,
      anteil_kern_prozent: 88,
      seiten_rezept: 16,
      seiten_rezept_jeder_kopf: 16,
      seiten_ohne_kopf: 23,
      seiten_ein_element: 15,
      seiten_ohne_icon: 8,
      tabellen: 79,
      sichtbare_spalten: 551,
      spalten_ohne_format: 390,
      spalten_ohne_format_prozent: 71,
      spalten_mit_filter: 265,
      tabellen_mit_plakette: 24,
      tabellen_ohne_leertext: 33,
      tabellen_ueber_8_spalten: 16,
      tabellen_optik: { '(nicht gesetzt)': 75, airy: 4 },
      tabellen_breite: { '(nicht gesetzt)': 64, fitColumns: 15 },
      kpi: 53,
      kpi_mit_icon_oder_ziel: 0,
      kpi_ohne_ziel: 53,
    });
    expect(Object.keys(k.apps)).toEqual(['dach', 'laden', 'arch', 'elektro', 'physio']);
    expect(k.apps.elektro).toEqual({
      seiten: 13,
      preset: 'warm-amber',
      neutral: 'stone',
      tabellenstil: false,
    });
  });

  it('18 benutzte Typen bei einem Katalog von mindestens 68', () => {
    expect(Object.keys(k.typen)).toHaveLength(18);
    expect(
      readdirSync(HILFE_ELEMENTE).filter((f) => f.endsWith('.md')).length
    ).toBeGreaterThanOrEqual(68);
  });

  it('zählt das Rezept auch mit dem Seitenkopf, und `url` ist ein Kachel-Ziel (ADR 0487)', () => {
    // Without this metric `seiten_rezept` would already drop if the assistant merely swapped the text header for
    // the page header — the acceptance of AP 3.1 would then measure the swap, not the page type.
    const seite = (kopf: string, kachel: Record<string, unknown>) => ({
      slug: kopf,
      elements: [
        { element_type: kopf, config: {} },
        { element_type: 'kpi', config: kachel },
        { element_type: 'table', config: { columns: [] } },
      ],
      layouts: {
        default: {
          items: [
            { elementId: 0, x: 0, y: 0, w: 12, h: 1 },
            { elementId: 1, x: 0, y: 1, w: 3, h: 2 },
            { elementId: 2, x: 0, y: 3, w: 12, h: 6 },
          ],
        },
      },
    });
    const z = m.kennzahlen([
      {
        application: { slug: 'x', meta: {} },
        pages: [seite('text', {}), seite('page-header', { url: '#liste=offen' })],
      },
    ]);
    expect(z).toMatchObject({
      seiten_rezept: 1,
      seiten_rezept_jeder_kopf: 2,
      kpi: 2,
      kpi_mit_icon_oder_ziel: 1,
      kpi_ohne_ziel: 1,
    });
  });

  it('nimmt ein Bündel mit Hülle `{ data }` wie ohne', () => {
    const eins = fixture.buendel[0];
    expect(m.kennzahlen([{ data: eins }])).toEqual(m.kennzahlen([eins]));
  });

  it('zählt Python-falsche Werte wie Python: leeres Format-Objekt fällt auf `format` zurück', () => {
    const b = {
      application: { slug: 'x', meta: {} },
      pages: [
        {
          slug: 's',
          elements: [
            {
              element_type: 'table',
              config: {
                columns: [{ formatter: {}, format: { type: 'money' } }, { formatter: '' }],
              },
            },
          ],
        },
      ],
    };
    const z = m.kennzahlen([b]);
    expect([z.sichtbare_spalten, z.spalten_ohne_format]).toEqual([2, 1]);
  });
});

describe('Linter und Geometrie als eigene Teilwerte', () => {
  it('die Linter-Zahl zählt die Befunde des Design-Linters je Seite', () => {
    const seite = (fullWidth: boolean) => ({
      slug: 'start',
      elements: [
        { element_type: 'button', ref_name: 'knopf', config: { label: 'Los', fullWidth } },
      ],
      layouts: { default: { items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 1 }] } },
    });
    const mit = m.linterZahl(
      { application: { slug: 'a', meta: {} }, pages: [seite(true)] },
      collectDesignProblems
    );
    const ohne = m.linterZahl(
      { application: { slug: 'a', meta: {} }, pages: [seite(false)] },
      collectDesignProblems
    );
    expect(mit.gesamt).toBeGreaterThan(ohne.gesamt);
    expect(mit.nachRegel).toHaveProperty('designButtonFullWide', 1);
  });

  it('die Geometrie zählt Befunde des Blicks je Art; „nicht fertig“ ist kein Befund der Seite', () => {
    const blick = (leerUnten: number, bereit = true): BlickErgebnis => ({
      bereit,
      ms: 900,
      konsole: [],
      apiFehler: [],
      fuellend: [],
      quellenFehler: [],
      roh: {
        elemente: [{ ref: 'liste', hoehe: 600, leerUnten, innenVerdeckt: 0 }],
        seitenHoehe: 900,
        fensterHoehe: 900,
        kleineZiele: [],
        wortUmbrueche: [],
        angeschnitten: [],
      },
    });
    const g = m.geometrieTeilwert([
      { geometrie: { befunde: bewerteBlick(blick(300), 'desktop') } },
      { geometrie: { befunde: bewerteBlick(blick(0), 'desktop') } },
      { geometrie: { befunde: bewerteBlick(blick(0, false), 'tablet') } },
      { fehler: 'Seite lud nicht' },
    ]);
    expect(g.jeArt).toEqual({ leerflaeche: 1 });
    expect(g).toMatchObject({ gemessen: 3, ohneBefund: 2, nichtFertig: 1, kern: 1 });
  });
});

describe('Der Kanal: aus heißt nichts, PII-Schutz an heißt kein Bild hinaus', () => {
  const buendel = {
    application: { slug: 'laden', meta: {} },
    pages: [
      { slug: 'start', elements: [], layouts: {} },
      { slug: 'kasse', elements: [], layouts: {} },
    ],
  };
  const foto = {
    datei: '/tmp/x.png',
    kb: 120,
    bytes: Buffer.from('bild'),
    mediaType: 'image/png',
    geometrie: { befunde: [] },
  };
  const basis = () => ({
    pruefliste: v2,
    holeBuendel: vi.fn(async () => buendel),
    fotograf: vi.fn(async () => ({ ...foto })),
    collectDesignProblems,
  });

  it('Kanal aus: kein Foto, kein Bündel, kein Urteil', async () => {
    const o = basis();
    const urteiler = { art: 'modell', sendetBilder: true, einzel: vi.fn(), paar: vi.fn() };
    const status = vi.fn();
    expect(await m.sichtKanal({ ...o, an: false, urteiler, status })).toEqual({ an: false });
    expect(await m.sichtKanal(undefined)).toEqual({ an: false });
    expect(o.holeBuendel).not.toHaveBeenCalled();
    expect(o.fotograf).not.toHaveBeenCalled();
    expect(urteiler.einzel).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
  });

  it('PII-Schutz an: der Server-Urteiler schickt kein Bild, der Bericht sagt warum', async () => {
    const api = vi.fn();
    const r = await m.sichtKanal({
      ...basis(),
      an: true,
      ansichten: ['desktop'],
      urteiler: m.serverUrteiler(api),
      status: async () => ({ bilderErlaubt: false, grund: 'PII-Schutz der Verbindung „x“ ist an' }),
    });
    expect(api).not.toHaveBeenCalled();
    expect(r.urteileAusgesetzt).toMatch(/PII-Schutz/);
    expect(r.aufrufe).toBe(0);
    expect(r.bilder).toHaveLength(2);
    expect(r.bilder.every((b: { urteile: unknown[] }) => b.urteile.length === 0)).toBe(true);
    // Photos, metrics, linter and geometry stay — they do not leave the machine.
    expect(r.kennzahlen.seiten).toBe(2);
    expect(r.geometrie.gemessen).toBe(2);
  });

  it('Gegenprobe: mit freiem Weg geht je Bild und Lauf genau ein Urteil an den Server', async () => {
    const api = vi.fn(async (_pfad: string, _opts: { body: string }) => ({
      text: JSON.stringify(urteilV2('ja')),
      modell: 'claude-sonnet-5.5',
      verbindung: 'anthropic',
      usage: { inputTokens: 2000, outputTokens: 600 },
      kosten: { cost: 0.015, currency: 'USD', source: 'list' },
    }));
    const r = await m.sichtKanal({
      ...basis(),
      an: true,
      ansichten: ['desktop'],
      urteiler: m.serverUrteiler(api, { appId: 7 }),
      status: async () => ({ bilderErlaubt: true }),
    });
    expect(api).toHaveBeenCalledTimes(2 * 3);
    const [pfad, opts] = api.mock.calls[0]!;
    expect(pfad).toBe('/api/admin/pruefstand/sicht-urteil');
    const body = JSON.parse(opts.body);
    expect(body).toMatchObject({
      appId: 7,
      bilder: [{ mediaType: 'image/png', base64: Buffer.from('bild').toString('base64') }],
    });
    expect(body.anweisung).toContain('"pruefliste": 2');
    expect(r.aufrufe).toBe(6);
    expect(r.tokens).toMatchObject({ ein: 12000, aus: 3600 });
    expect(r.kosten.USD).toBeCloseTo(0.09);
    expect(r.zusammenfassung.jeAnsicht.desktop).toMatchObject({ sichtWert: 100, bewertet: 2 });
    // The bytes are not in the result (it is written as a JSON report).
    expect(JSON.stringify(r)).not.toContain(Buffer.from('bild').toString('base64'));
  });

  it('ein gescheiterter Aufruf ist ein nicht bewerteter Lauf, kein Absturz', async () => {
    let n = 0;
    const urteiler = {
      art: 'modell',
      sendetBilder: true,
      einzel: vi.fn(async () => {
        n++;
        if (n === 2) throw new Error('429 Too many AI requests');
        return { text: JSON.stringify(urteilV2('teilweise')), quelle: 'modell' };
      }),
      paar: vi.fn(),
    };
    const r = await m.sichtKanal({
      ...basis(),
      an: true,
      ansichten: ['desktop'],
      deckel: 1,
      urteiler,
      status: async () => ({ bilderErlaubt: true }),
    });
    expect(r.ausgelassen).toEqual(['kasse']);
    expect(r.bilder[0].auswertung).toMatchObject({ laeufe: 3, gueltig: 2 });
    expect(r.bilder[0].quellen).toEqual(['modell', 'fehler', 'modell']);
    expect(r.bilder[0].auswertung.sichtWert.median).toBe(50);
  });

  it('Trockenlauf: Aufzeichnungen, wo es sie gibt, sonst der Stellvertreter — kein Modell, keine Schutzabfrage', async () => {
    const aufzeichnung = m.leseAufzeichnung(join(SICHT_DIR, 'aufzeichnung-v3'));
    expect([...aufzeichnung.keys()]).toEqual(
      expect.arrayContaining([
        'laden/tagesuebersicht@desktop',
        'dach/cockpit@desktop',
        'arch/start@desktop',
      ])
    );
    // Before/after images from V1 are not “the state” of a page.
    expect(aufzeichnung.get('arch/start@desktop').bild).toBe('bild-c1.png');
    const status = vi.fn();
    const r = await m.sichtKanal({
      ...basis(),
      pruefliste: v1,
      holeBuendel: async () => ({
        application: { slug: 'laden', meta: {} },
        pages: [
          { slug: 'tagesuebersicht', elements: [], layouts: {} },
          { slug: 'kasse', elements: [], layouts: {} },
        ],
      }),
      an: true,
      ansichten: ['desktop'],
      urteiler: m.aufgezeichneterUrteiler(aufzeichnung),
      status,
    });
    expect(status).not.toHaveBeenCalled();
    expect(r.aufrufe).toBe(0);
    expect(r.bilder[0].quellen).toEqual(['aufgezeichnet', 'aufgezeichnet', 'aufgezeichnet']);
    expect(r.bilder[0].auswertung.skalenSumme.je).toEqual([18, 16, 17]);
    expect(r.bilder[1].quellen).toEqual(['stellvertreter', 'stellvertreter', 'stellvertreter']);
    // The stand-in measures nothing: no value, and it does not pull the app's mean.
    expect(r.bilder[1]).toMatchObject({ stellvertreter: true, auswertung: null });
    expect(r.zusammenfassung.jeAnsicht.desktop).toMatchObject({ bilder: 1, skalenSumme: 17 });
    const text = m.sichtAbschnitt(r).join('\n');
    expect(text).toMatch(/Stellvertreter-Antworten messen nichts/);
    expect(text).toMatch(/Prüfliste v1/);
  });

  it('zwei Läufe desselben Stands vergleichen (Abnahme „höchstens ein Punkt“)', () => {
    const bild = (seite: string, punkte: number, skalen: number) => ({
      seite,
      ansicht: 'desktop',
      auswertung: {
        pflichtPunkte: { median: punkte },
        skalenSumme: { median: skalen },
        sichtWert: { median: punkte * 3 },
      },
    });
    const a = { pruefliste: 2, bilder: [bild('start', 30, 16), bild('kasse', 20, 12)] };
    const b = { pruefliste: 2, bilder: [bild('start', 29, 16), bild('kasse', 22, 12)] };
    const v = m.vergleicheSicht(a, b);
    expect(v).toMatchObject({
      vergleichbar: true,
      bilder: 2,
      maxPflichtPunkte: 2,
      maxSkalenSumme: 0,
    });
    expect(m.vergleicheSicht(a, { ...b, pruefliste: 1 }).vergleichbar).toBe(false);
  });
});

/**
 * ADR 0492 — findings from the model runs of 2026-11-20. Every test is red without its fix.
 */
describe('ADR 0492: der Prüfstand verpufft nicht still', () => {
  const buendel = {
    application: { slug: 'laden', meta: {} },
    pages: [
      { slug: 'start', elements: [], layouts: {} },
      { slug: 'kasse', elements: [], layouts: {} },
    ],
  };
  const basis = () => ({
    an: true,
    pruefliste: v2,
    ansichten: ['desktop'],
    holeBuendel: async () => buendel,
    fotograf: async () => ({
      datei: '/tmp/x.png',
      kb: 1,
      bytes: Buffer.from('bild'),
      mediaType: 'image/png',
      geometrie: { befunde: [] },
    }),
    collectDesignProblems,
    status: async () => ({ bilderErlaubt: true }),
  });
  const fehler = (status: number, retryAfter?: string) =>
    Object.assign(new Error(`POST /api/admin/pruefstand/sicht-urteil → ${status}`), {
      status,
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    });
  const gut = {
    text: JSON.stringify(urteilV2('ja')),
    modell: 'claude-sonnet-5-5',
    usage: { inputTokens: 3000, outputTokens: 2900, cachedInputTokens: 2000 },
    kosten: { cost: 0.04, currency: 'USD' },
    ausgabegrenze: false,
  };

  it('F1: eine 403 bricht den Kanal laut ab — ein Aufruf, kein weiterer, und der Bericht sagt es', async () => {
    const api = vi.fn(async () => {
      throw fehler(403);
    });
    const r = await m.sichtKanal({ ...basis(), urteiler: m.serverUrteiler(api, { appId: 7 }) });
    expect(api).toHaveBeenCalledTimes(1);
    expect(r.urteileAbgebrochen).toMatch(/403/);
    expect(m.sichtAbschnitt(r).join('\n')).toMatch(/Bild-Urteile abgebrochen.*403/);
  });

  it('F1: bei 429 wartet der Urteiler, so lange der Server sagt, und fragt dann noch einmal', async () => {
    const warte = vi.fn(async () => undefined);
    let n = 0;
    const api = vi.fn(async () => {
      n++;
      if (n === 1) throw fehler(429, '7');
      return gut;
    });
    const r = await m.sichtKanal({
      ...basis(),
      laeufe: 1,
      urteiler: m.serverUrteiler(api, { appId: 7, warte }),
    });
    expect(warte).toHaveBeenCalledWith(8000);
    expect(r.urteileAbgebrochen).toBeNull();
    expect(r.aufrufe).toBe(2);
    expect(r.bilder.every((b: { quellen: string[] }) => b.quellen[0] === 'modell')).toBe(true);
  });

  it('F1: ohne Retry-After wächst die Wartezeit, gedeckelt bei zwei Minuten', () => {
    expect(m.wartezeitMs(undefined, 1)).toBe(15_000);
    expect(m.wartezeitMs(null, 2)).toBe(30_000);
    expect(m.wartezeitMs('500', 1)).toBe(120_000);
  });

  it('F2: eine Antwort an der Ausgabegrenze ist „ausgabegrenze“, nicht „n. b. 0“ — und nicht der Befund „abgeschnitten“ (ADR 0496)', async () => {
    const api = vi.fn(async () => ({
      ...gut,
      text: '{"pruefliste":2,"pflicht":{"K1":{"wert":"ja","beleg":"Ti',
      ausgabegrenze: true,
    }));
    const r = await m.sichtKanal({
      ...basis(),
      urteiler: m.serverUrteiler(api, { appId: 7 }),
    });
    expect(r.bilder[0].quellen).toEqual(['ausgabegrenze', 'ausgabegrenze', 'ausgabegrenze']);
    expect(r.bilder[0].auswertung).toMatchObject({ gueltig: 0, ungueltig: { ausgabegrenze: 3 } });
    expect(r.zusammenfassung.ausgabegrenze).toBe(6);
    const text = m.sichtAbschnitt(r).join('\n');
    expect(text).toMatch(/6 Antwort\(en\) an der Ausgabegrenze unvollständig/);
    // The word of the finding code in the report no longer stands for an incomplete answer.
    expect(text).not.toMatch(/abgeschnitten/);
    expect(text).toMatch(/3\/3 ohne Urteil\*\* \(ausgabegrenze 3\)/);
  });

  it('3: Cache-Lesen wird getrennt gezählt', async () => {
    const api = vi.fn(async () => gut);
    const r = await m.sichtKanal({
      ...basis(),
      laeufe: 1,
      urteiler: m.serverUrteiler(api, { appId: 7 }),
    });
    expect(r.tokens).toEqual({ ein: 6000, aus: 5800, cacheGelesen: 4000, cacheGeschrieben: 0 });
  });

  it('5: der Linter rechnet wie `check_app` — mit Generation und Seitenkopf', () => {
    // Generation 2, a page without a header element: the shell sets the platform's title — no
    // `designNoHeader` (check_app: 0). Without the generation the test bench reported a finding here.
    const seite = {
      slug: 'liste',
      meta: { title: 'Kunden' },
      elements: [
        { element_type: 'table', ref_name: 'liste', config: {} },
        { element_type: 'record-form', ref_name: 'form', config: {} },
        { element_type: 'table', ref_name: 'zweite', config: {} },
      ],
      layouts: {
        default: {
          items: [
            { elementId: 0, x: 0, y: 0, w: 8, h: 6 },
            { elementId: 1, x: 8, y: 0, w: 4, h: 6 },
            { elementId: 2, x: 0, y: 6, w: 12, h: 6 },
          ],
        },
      },
    };
    const app = (theme: Record<string, unknown>) => ({
      application: { slug: 'a', meta: { theme } },
      pages: [seite],
    });
    const g2 = m.linterZahl(app({ generation: 2 }), collectDesignProblems);
    const elemente = seite.elements.map((e, i) => ({
      id: i,
      type: e.element_type,
      ref: e.ref_name,
      config: e.config,
    }));
    // The same call as `check_app` (tools.ts): without theme, with generation and page meta.
    const wieCheckApp = collectDesignProblems(elemente, seite.layouts, undefined, {
      generation: 2,
      seitenMeta: seite.meta,
    });
    expect(g2.gesamt).toBe(wieCheckApp.length);
    expect(g2.nachRegel).not.toHaveProperty('designNoHeader');
    // Counterpart: generation 1 does not know the platform title — there the finding is right.
    expect(m.linterZahl(app({}), collectDesignProblems).nachRegel).toHaveProperty(
      'designNoHeader',
      1
    );
  });

  it('7: der Paarvergleich legt je Reihenfolge einen Satz Begründung ab; abgeschnitten zählt nicht', () => {
    const sag = (besser: string, kurz: string) =>
      JSON.stringify({ besser, kurz, gruende: ['F1: Karten'] });
    const e = m.paarErgebnis(sag('B', 'B hat Karten.'), sag('A', 'A hat Karten.'));
    expect(e).toMatchObject({ ergebnis: 'zweites', kurz: ['B hat Karten.', 'A hat Karten.'] });
    expect(m.paarAbschnitt([{ name: 'x.png', ...e }]).join('\n')).toMatch(
      /\*\*zweites\*\* \| B hat Karten\. \/ A hat Karten\. \|/
    );
    // The instruction demands the sentence.
    expect(m.paarAnweisungAus(v2)).toMatch(/"kurz": "ein Satz/);
    // A truncated answer is not one — even if its beginning already names “besser” (better).
    // (Here even readable JSON — it is still not counted: nobody knows what was missing after it.)
    const halb = { text: '{"besser":"B","kurz":"B hat Karten."}', ausgabegrenze: true };
    const n = m.paarErgebnis(halb, { text: sag('A', 'A.'), ausgabegrenze: false });
    expect(n).toMatchObject({ ergebnis: 'nicht bewertet', ausgabegrenze: 1 });
    expect(m.paarAbschnitt([{ name: 'x.png', ...n }]).join('\n')).toMatch(
      /1× an der Ausgabegrenze/
    );
  });
});
