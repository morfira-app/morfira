import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pruefFallSchema } from '@morfira/zod-schemas';

const WURZEL = resolve(import.meta.dirname, '../../../..');
const FALL_DIR = join(WURZEL, 'pruefstand/faelle');
const BROWSER = readFileSync(join(WURZEL, 'scripts/pruefstand-browser.mjs'), 'utf8');

/**
 * ADR 0139, gap L15 — the browser level of the test bench.
 *
 * On 2026-09-06 there were **eight findings** between a row button and the popup it was
 * supposed to open (ADR 0131–0138). None was visible through the API: the configuration was right, the
 * data arrived, the test bench was green — and the button did nothing.
 */
describe('Der Prüfstand kann den Weg des Anwenders fahren', () => {
  it('kennt die Browser-Erwartung im Schema', () => {
    const geprueft = pruefFallSchema.safeParse({
      id: 'X',
      titel: 'X',
      ausgangslage: { buendel: '../buendel/x.json' },
      aufgabe: 'x',
      erwartung: [
        {
          art: 'browser',
          seite: 'filme',
          klick: 'Details',
          nth: 1,
          sichtbar: 'dialog',
          text_enthaelt: ['a'],
          bilder_geladen: 1,
          ohne_fehler: true,
        },
      ],
    });
    expect(geprueft.success).toBe(true);
  });

  it('prüft geladene Bilder über naturalWidth, nicht über das Markup', () => {
    // An `<img>` in the DOM says nothing about whether the bytes arrived — that is exactly where the
    // poster failed for three attempts without any check noticing.
    expect(BROWSER).toMatch(/naturalWidth > 0/);
  });

  it('sucht Text im sichtbaren Bereich, nicht im ganzen Markup', () => {
    expect(BROWSER).toMatch(/innerText\(\)/);
    expect(BROWSER).not.toMatch(/page\.content\(\)/);
  });

  it('schließt den Browser auch bei einem Fehler', () => {
    // An open browser per failed case adds up over a regression run.
    expect(BROWSER).toMatch(/finally \{[\s\S]{0,300}browser\.close\(\)/);
  });

  it('hält ein Bild fest, bevor er schließt', () => {
    // A failed browser run without an image is hard to interpret.
    expect(BROWSER).toMatch(/screenshot/);
  });

  it('meldet einen fehlenden Knopf als Befund, nicht als Absturz', () => {
    expect(BROWSER).toMatch(/kein Knopf/);
  });

  it('es gibt einen Fall, der den Weg des Anwenders fährt', () => {
    const faelle = existsSync(FALL_DIR)
      ? readdirSync(FALL_DIR)
          .filter((f) => f.endsWith('.json'))
          .map((f) => pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, f), 'utf8'))))
      : [];
    const mitBrowser = faelle.filter((f) => f.erwartung.some((e) => e.art === 'browser'));
    expect(mitBrowser.length, 'kein Fall mit Browser-Erwartung').toBeGreaterThan(0);
  });

  it('ein Fall mit Browser-Erwartung bringt seine Daten mit', () => {
    // Without records no table row, without a row no button: an export carries the schema
    // of a collection, not its data.
    const faelle = readdirSync(FALL_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, f), 'utf8'))));
    for (const f of faelle) {
      const brauchtKlick = f.erwartung.some((e) => e.art === 'browser' && e.klick);
      if (brauchtKlick) {
        expect(f.ausgangslage.records?.length ?? 0, `${f.id} klickt, bringt aber keine Daten mit`).toBeGreaterThan(0);
      }
    }
  });

  // ── The trace as an expectation (ADR 0146, building block 8c) ──────────────────────────────────────────
  // A click without effect looks on screen exactly like one whose effect you simply
  // do not notice. Only the trace tells the two apart.

  it('kennt die Spur-Erwartungen im Schema', () => {
    const geprueft = pruefFallSchema.safeParse({
      id: 'X',
      titel: 'X',
      ausgangslage: { buendel: '../buendel/x.json' },
      aufgabe: 'x',
      erwartung: [
        {
          art: 'browser',
          seite: 'filme',
          spur_enthaelt: ['rule:hit', 'resolve:sammlung'],
          ohne_hinweis: true,
          ohne_schleife: true,
        },
      ],
    });
    expect(geprueft.success).toBe(true);
  });

  it('liest die Spur über den lesenden Griff der Shell — nicht über einen eigenen Kanal', () => {
    expect(BROWSER).toMatch(/__morfiraTrace/);
    expect(BROWSER).toMatch(/__morfiraHinweise/);
  });

  it('meldet eine fehlende Spur als Befund, nicht als Absturz', () => {
    // If the page does not run as admin, the handle does not exist — that is a statement about the
    // run, no reason to abort the case.
    expect(BROWSER).toMatch(/keine Seiten-Spur lesbar/);
  });

  it('es gibt einen Fall, dessen Ursache nur in der Spur steht', () => {
    const faelle = readdirSync(FALL_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => pruefFallSchema.parse(JSON.parse(readFileSync(join(FALL_DIR, f), 'utf8'))));
    const mitSpur = faelle.filter((f) =>
      f.erwartung.some(
        (e) => e.art === 'browser' && (e.spur_enthaelt?.length || e.ohne_hinweis || e.ohne_schleife)
      )
    );
    expect(mitSpur.length, 'kein Fall mit Spur-Erwartung').toBeGreaterThan(0);
  });

  // ── Steps (case B1, page “Bücher” (books)) ─────────────────────────────────────────────────────
  // An input form cannot be checked with “click and look”: whether “Daten laden” (load data) filled the
  // fields is in a field's value, not in the visible text.

  it('kennt die Schritte im Schema — und lehnt einen Schritt mit zwei Schlüsseln ab', () => {
    const fall = (schritte: unknown[]) =>
      pruefFallSchema.safeParse({
        id: 'X',
        titel: 'X',
        ausgangslage: { buendel: '../buendel/x.json' },
        aufgabe: 'x',
        erwartung: [{ art: 'browser', seite: 'buecher', schritte }],
      });
    expect(
      fall([
        { klick: 'Neues Buch' },
        { tippe: { feld: 'ISBN/EAN', wert: '9780135957059' } },
        { taste: 'Enter' },
        { warte: 500 },
        { feld_enthaelt: { feld: 'Titel', text: '' } },
        { waehle: { feld: 'Besitzer', wert: 'Erika' } },
        { text_enthaelt: ['Bücherliste'] },
        { meldung_enthaelt: ['Buch gespeichert'] },
        { genau_einmal: 'Buch speichern' },
        { frei: 'Buch speichern' },
        { meldungen_schliessen: true },
      ]).success
    ).toBe(true);
    expect(fall([{ klick: 'A', warte: 1 }]).success).toBe(false);
  });

  it('findet Felder über ihre Beschriftung und prüft „frei" über das, was wirklich oben liegt', () => {
    expect(BROWSER).toMatch(/getByLabel\(/);
    expect(BROWSER).toMatch(/elementFromPoint/);
    // The message at the bottom right covers only the right end of a wide button — three dots.
    expect(BROWSER).toMatch(/\[0\.1, 0\.5, 0\.9\]/);
  });

  it('schließt und liest nur Lauf-Meldungen, keine Dialoge und keinen Hilfetext der Seite', () => {
    expect(BROWSER).toMatch(/getByTestId\('lauf-meldungen'\)/);
    // The case checks messages only there: in the whole page text “Buch gespeichert” (book saved) also appeared in the
    // help text, and the check passed while the message read “Aktion fehlgeschlagen” (action failed).
    const b1 = readFileSync(join(FALL_DIR, 'B1-buecher-maske.json'), 'utf8');
    expect(b1).not.toMatch(/"text_enthaelt": \["Buch (gespeichert|nicht gefunden)"\]/);
  });

  it('der Fall B1 prüft Laden, Speichern, „nicht gefunden" und den freien Knopf', () => {
    const b1 = pruefFallSchema.parse(
      JSON.parse(readFileSync(join(FALL_DIR, 'B1-buecher-maske.json'), 'utf8'))
    );
    const schritte = b1.erwartung.flatMap((e) => (e.art === 'browser' ? (e.schritte ?? []) : []));
    const texte = JSON.stringify(schritte);
    for (const muss of ['Buch gespeichert', 'Buch nicht gefunden', '"frei"', '"taste":"Enter"']) {
      expect(texte, muss).toContain(muss);
    }
    expect(b1.ausgangslage.secrets).toContain('GOOGLE_BOOKS_KEY');
  });
});
