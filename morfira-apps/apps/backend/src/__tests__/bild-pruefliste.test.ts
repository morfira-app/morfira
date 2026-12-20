import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BILD_PRUEFLISTE_MINDESTGEWICHT,
  BILD_PRUEFLISTE_VERSION,
  BILD_PRUEFPUNKTE,
  BILD_PRUEFPUNKTE_EN,
  bildPrueflisteText,
  kurzfassung,
} from '../services/ai/bild-pruefliste.js';

/**
 * Guard for ADR 0490: the checklist with which the build assistant looks at its photo is **derived**
 * from the visual channel's checklist (ADR 0481), not copied. If someone changes an item there,
 * a weight or a new version, this test turns red — and the condensate follows.
 */
interface Pruefliste {
  version: number;
  pflicht: Array<{ id: string; gewicht: number; text: string }>;
}
const datei = (v: number): Pruefliste =>
  JSON.parse(
    readFileSync(resolve(__dirname, `../../../../pruefstand/sicht/pruefliste-v${v}.json`), 'utf8')
  ) as Pruefliste;

describe('Kondensat der Prüfliste (ADR 0490)', () => {
  const liste = datei(BILD_PRUEFLISTE_VERSION);

  it('stammt aus der Datei: die schweren Punkte, je ihre Regel ohne Bewertungshinweise', () => {
    const abgeleitet = liste.pflicht
      .filter((p) => p.gewicht >= BILD_PRUEFLISTE_MINDESTGEWICHT)
      .map((p) => ({ id: p.id, text: kurzfassung(p.text) }));
    expect(BILD_PRUEFPUNKTE).toEqual(abgeleitet);
  });

  it('ist ein Kondensat: weniger Punkte, keine Bewertungsanweisung, kein Fettdruck', () => {
    expect(BILD_PRUEFPUNKTE.length).toBeLessThan(liste.pflicht.length);
    const text = bildPrueflisteText();
    expect(text).not.toMatch(/„nein“|„teilweise“|`n\/a`|\*\*/);
    expect(text.length).toBeLessThan(2200);
  });

  it('every point has its English rule for the model (Mehrsprachigkeit AP9)', () => {
    expect(Object.keys(BILD_PRUEFPUNKTE_EN).sort()).toEqual(
      BILD_PRUEFPUNKTE.map((p) => p.id).sort()
    );
    expect(bildPrueflisteText()).toContain(`- K1: ${BILD_PRUEFPUNKTE_EN['K1']}`);
  });

  it('kurzfassung schneidet am ersten Bewertungshinweis, nicht an einer Abkürzung', () => {
    expect(kurzfassung('Werte sind **formatiert** (z. B. 19.11.2026). „nein“: roh.')).toBe(
      'Werte sind formatiert (z. B. 19.11.2026).'
    );
    expect(kurzfassung('Eine Unterzeile. Keine Kacheln → `n/a`.')).toBe('Eine Unterzeile.');
  });

  it('nimmt die neueste Fassung — eine neue Prüfliste verlangt eine bewusste Entscheidung', () => {
    const naechste = resolve(
      __dirname,
      `../../../../pruefstand/sicht/pruefliste-v${BILD_PRUEFLISTE_VERSION + 1}.json`
    );
    expect(() => readFileSync(naechste)).toThrow();
  });
});
