import { describe, it, expect } from 'vitest';
import { collectSelfLockingWrites, sqlSchreibziele } from '@morfira/builder-shared';
import { bewerteBlick, type BlickErgebnis } from '../services/ai/blick-befunde.js';
import { behebbar } from '../services/ai/abnahme.js';

/**
 * Findings of the GaLaBau demo run without a database (ADR 0501): GL3 hidden columns in the acceptance,
 * GL5 the static detection “composed SQL and record step on the same table”.
 * The database cases (GL5–GL7) are in `galabau-nachlauf-pg.test.ts`.
 */

function ergebnis(eingeklappt: NonNullable<BlickErgebnis['roh']['eingeklappt']>): BlickErgebnis {
  return {
    bereit: true,
    ms: 100,
    konsole: [],
    apiFehler: [],
    fuellend: [],
    quellenFehler: [],
    roh: {
      elemente: [],
      seitenHoehe: 900,
      fensterHoehe: 900,
      kleineZiele: [],
      wortUmbrueche: [],
      eingeklappt,
    },
  };
}

describe('GL3 — die Abnahme sieht verborgene Spalten', () => {
  it('nur die erste Spalte und Knöpfe übrig: ein Befund, der eine Runde auslöst', () => {
    const befunde = bewerteBlick(
      ergebnis([
        {
          ref: 'angebote',
          sichtbar: ['', 'Nr.', 'Aktionen'],
          verborgen: ['Kunde', 'Titel', 'Status', 'Netto', 'Brutto'],
        },
      ]),
      'tablet'
    );
    expect(befunde).toHaveLength(1);
    expect(befunde[0]).toMatchObject({ art: 'spalten_verborgen', ref: 'angebote' });
    expect(befunde[0]!.text).toContain('only "Nr." stays visible');
    expect(befunde[0]!.text).toContain('Kunde, Titel, Status, Netto, Brutto');
    const abnahme = {
      seiten: [
        {
          slug: 'angebote',
          pfad: '/gruenwerk/angebote',
          teile: [{ ansicht: 'tablet' as const, befunde }],
        },
      ],
    };
    expect(behebbar(abnahme as never)).toBe(1);
  });

  it('Daten bleiben sichtbar: ein Hinweis im Vermerk, keine Runde', () => {
    const befunde = bewerteBlick(
      ergebnis([
        {
          ref: 'termine',
          sichtbar: ['Termin', 'Kunde', 'Kolonne', 'Aktionen'],
          verborgen: ['Leistung'],
        },
      ]),
      'tablet'
    );
    expect(befunde).toEqual([
      expect.objectContaining({ art: 'spalten_eingeklappt', ref: 'termine' }),
    ]);
    const abnahme = {
      seiten: [
        { slug: 'termine', pfad: '/x/termine', teile: [{ ansicht: 'tablet' as const, befunde }] },
      ],
    };
    expect(behebbar(abnahme as never)).toBe(0);
  });

  it('ein älterer Dienst ohne die Angabe: nichts', () => {
    const e = ergebnis([]);
    delete (e.roh as { eingeklappt?: unknown }).eingeklappt;
    expect(bewerteBlick(e, 'tablet')).toEqual([]);
  });
});

describe('GL5 — write und Datensatz-Schritt auf derselben Tabelle', () => {
  it('liest die Schreibziele aus UPDATE, INSERT INTO und DELETE FROM — mit und ohne Schema', () => {
    expect(
      sqlSchreibziele(
        `UPDATE gruenwerk.rechnungen r SET netto = 1 WHERE r.record_key = $1;
         INSERT INTO "Positionen" (a) VALUES (1); -- DELETE FROM kommentar
         DELETE FROM ONLY stunden WHERE false`
      ).sort()
    ).toEqual(['Positionen', 'rechnungen', 'stunden']);
  });

  it('meldet „Rechnung stellen“ wie in App 557, aber nicht verschiedene Tabellen', () => {
    const nodes = [
      { id: 'start', type: 'start' },
      {
        id: 'n5',
        type: 'write',
        query: 'UPDATE gruenwerk.rechnungen SET netto = 1 WHERE record_key = ${params.rechnung}',
      },
      { id: 'n6', type: 'upsert_record', collection: 'rechnungen' },
      { id: 'n7', type: 'upsert_record', collection: 'auftraege' },
    ];
    const p = collectSelfLockingWrites({ nodes, edges: [] });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({
      severity: 'warning',
      messageKey: 'problems.selfLockingWrite',
      targetId: 'n6',
      messageParams: { write: 'write', step: 'upsert_record', table: 'rechnungen' },
    });
  });
});
