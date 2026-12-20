// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { layoutGraph, splitIsolated, BARNES_HUT_AB } from '../graph.js';
import {
  beschriftete,
  beschriftungsPlatz,
  filtern,
  gruppeVon,
  gruppenMitFarbe,
  GRUPPEN_TOENE,
  OHNE_TON,
  schlagworte,
  treffer,
  verbundenProzent,
  type AnsichtKnoten,
} from '../graph-ansicht.js';

/**
 * What the knowledge network shows (ADR 0531): groups and their
 * colors, filters, search, who gets labeled — and that large networks get a
 * usable picture in acceptable time.
 */

const k = (id: string, extra: Partial<AnsichtKnoten> = {}): AnsichtKnoten => ({
  id,
  label: id,
  gruppe: null,
  tags: [],
  missing: false,
  ...extra,
});

describe('Gruppen', () => {
  it('nimmt aus einem Pfad die oberste Ebene — oder so viele, wie verlangt', () => {
    expect(gruppeVon('Kunden/Meier/2026')).toBe('Kunden');
    expect(gruppeVon('Kunden/Meier/2026', 2)).toBe('Kunden/Meier');
    expect(gruppeVon(' / ')).toBeNull();
    expect(gruppeVon(null)).toBeNull();
    expect(gruppeVon(7)).toBe('7');
  });

  it('färbt die größten Gruppen zuerst, „ohne Gruppe“ grau, offene Verweise zählen nicht', () => {
    const g = gruppenMitFarbe([
      k('a', { gruppe: 'Lernen' }),
      k('b', { gruppe: 'Lernen' }),
      k('c', { gruppe: 'Kunden' }),
      k('d'),
      k('m', { missing: true, gruppe: 'Lernen' }),
    ]);
    expect(g.map((x) => [x.name, x.anzahl])).toEqual([
      ['Lernen', 2],
      ['', 1],
      ['Kunden', 1],
    ]);
    expect(g[0]!.ton).toBe(GRUPPEN_TOENE[0]);
    expect(g[1]!.ton).toBe(OHNE_TON);
    expect(g[2]!.ton).toBe(GRUPPEN_TOENE[1]);
  });

  it('kein festes Blau in der Palette — Blau ist der Akzent der App (ADR 0475)', () => {
    expect(GRUPPEN_TOENE.some((t) => /\bblue-\d/.test(t))).toBe(false);
  });
});

describe('Filter und Suche', () => {
  const knoten = [
    k('a', { gruppe: 'Lernen', tags: ['fuehrung'] }),
    k('b', { gruppe: 'Kunden' }),
    k('c', { gruppe: 'Lernen' }),
    k('missing:x', { missing: true }),
  ];
  const kanten = [
    { from: 'a', to: 'b' },
    { from: 'a', to: 'c' },
    { from: 'a', to: 'missing:x' },
    { from: 'b', to: 'missing:x' },
  ];

  it('eine ausgeblendete Gruppe nimmt ihre Knoten und deren Kanten mit', () => {
    const f = filtern(knoten, kanten, { ausgeblendet: new Set(['Kunden']), tag: null });
    expect(f.knoten.map((x) => x.id)).toEqual(['a', 'c', 'missing:x']);
    expect(f.kanten).toEqual([
      { from: 'a', to: 'c' },
      { from: 'a', to: 'missing:x' },
    ]);
  });

  it('mit Schlagwort nur, wer es trägt — ein offener Verweis bleibt, solange ein Treffer auf ihn zeigt', () => {
    const f = filtern(knoten, kanten, { ausgeblendet: new Set(), tag: 'fuehrung' });
    expect(f.knoten.map((x) => x.id)).toEqual(['a', 'missing:x']);
    const ohne = filtern(knoten, kanten, { ausgeblendet: new Set(['Lernen']), tag: null });
    expect(ohne.knoten.map((x) => x.id)).toEqual(['b', 'missing:x']);
  });

  it('„ohne Gruppe“ lässt sich ausblenden wie jede andere', () => {
    const f = filtern([k('a'), k('b', { gruppe: 'X' })], [], {
      ausgeblendet: new Set(['']),
      tag: null,
    });
    expect(f.knoten.map((x) => x.id)).toEqual(['b']);
  });

  it('Suche ohne Groß/Klein, leer = keine Suche; Schlagworte nach Häufigkeit', () => {
    const t = treffer([k('Emotionale Intelligenz'), k('Daniel Goleman')], ' emotion');
    expect([...t]).toEqual(['Emotionale Intelligenz']);
    expect(treffer([k('a')], '  ').size).toBe(0);
    expect(schlagworte([k('a', { tags: ['x', 'y'] }), k('b', { tags: ['y'] })])).toEqual([
      { tag: 'y', anzahl: 2 },
      { tag: 'x', anzahl: 1 },
    ]);
  });
});

describe('Beschriftung und Kennzahl', () => {
  it('beschriftet die meistverbundenen, wenn nicht alle passen — plus die immer gezeigten', () => {
    const pos = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, label: id, x: i, y: i }));
    const grad = new Map([
      ['a', 1],
      ['b', 5],
      ['c', 3],
      ['d', 0],
    ]);
    expect([...beschriftete(pos, grad, 2, new Set(['d']))].sort()).toEqual(['b', 'c', 'd']);
    expect(beschriftete(pos, grad, 10, new Set()).size).toBe(4);
  });

  it('mehr Platz und mehr Zoom erlauben mehr Namen, mindestens zwölf', () => {
    expect(beschriftungsPlatz(220, 180, 1)).toBe(12);
    expect(beschriftungsPlatz(1200, 520, 1)).toBeGreaterThan(90);
    expect(beschriftungsPlatz(1200, 520, 2)).toBeGreaterThan(beschriftungsPlatz(1200, 520, 1));
  });

  it('Anteil verbunden in Prozent', () => {
    expect(verbundenProzent(195, 146)).toBe(25);
    expect(verbundenProzent(0, 0)).toBe(0);
  });
});

describe('großes Netz (Barnes-Hut, Spike V1)', () => {
  // Pattern of the instance: a quarter connected, ≈ 1.7 edges per note.
  function bestand(n: number) {
    let s = 7;
    const zufall = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
    const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `Notiz ${i}` }));
    const verbunden = Math.round(n / 4);
    const edges = Array.from({ length: Math.round(n * 1.73) }, () => {
      const a = Math.floor(zufall() * verbunden);
      return {
        from: `n${a}`,
        to: `n${(a + 1 + Math.floor(zufall() * (verbunden - 1))) % verbunden}`,
      };
    });
    return { nodes, edges };
  }

  it('über der Schwelle: jede Position endlich und in der Fläche, keine am Rand, deterministisch', () => {
    const { nodes, edges } = bestand(1600); // 400 verbundene ≥ BARNES_HUT_AB
    const { connected } = splitIsolated(nodes, edges);
    expect(connected.length).toBeGreaterThanOrEqual(BARNES_HUT_AB);
    const a = layoutGraph(connected, edges, { width: 800, height: 520 });
    const b = layoutGraph(connected, edges, { width: 800, height: 520 });
    expect(a).toEqual(b);
    for (const p of a) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(24);
      expect(p.x).toBeLessThanOrEqual(776);
    }
    const amRand = a.filter((p) => p.x <= 24.5 || p.x >= 775.5 || p.y <= 24.5 || p.y >= 495.5);
    expect(amRand.length).toBe(0);
    // Connected ones lie closer together than two arbitrary ones — the picture says something.
    const pos = new Map(a.map((p) => [p.id, p]));
    const d = (x: { x: number; y: number }, y: { x: number; y: number }) =>
      Math.hypot(x.x - y.x, x.y - y.y);
    const kante = edges.map((e) => d(pos.get(e.from)!, pos.get(e.to)!));
    const mittel =
      a.slice(0, 200).reduce((s, p, i) => s + d(p, a[(i * 37 + 11) % a.length]!), 0) / 200;
    expect(kante.reduce((s, x) => s + x, 0) / kante.length).toBeLessThan(mittel);
  });
});
