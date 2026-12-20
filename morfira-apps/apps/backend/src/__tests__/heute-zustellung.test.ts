import { describe, expect, it } from 'vitest';

import {
  adresseErlaubt,
  domainsAus,
  empfaengt,
  inRuhezeit,
  mitAenderung,
  ortszeit,
  type HeuteEinstellungen,
} from '../services/heute/einstellungen.js';
import type { Heute, HeuteEintrag } from '../services/heute/sammler.js';
import {
  abdruckDerEintraege,
  abdruckDesEintrags,
  hatNeues,
  zusammenfassung,
} from '../services/heute/zusammenfassung.js';
import { zielVon } from '../services/heute/zustellung.js';

/**
 * Matters and delivery (ADR 0549) — the pure rules: who gets something, when it is quiet,
 * which address applies, what is in the summary and when "something essential" has
 * changed. The run against the database is checked by `heute-zustellung-pg.test.ts`.
 */

const VORGABE: HeuteEinstellungen = {
  regler: 'aus',
  stunde: 7,
  zeitzone: null,
  ruheVon: null,
  ruheBis: null,
  email: null,
  perEmail: false,
};

const eintrag = (schluessel: string, e: Partial<HeuteEintrag> = {}): HeuteEintrag => ({
  schluessel,
  art: 'aufgabe',
  titel: `Titel ${schluessel}`,
  zusatz: null,
  ort: {
    appSlug: 'dach',
    appName: 'Dachdeckerei',
    pageSlug: 'freigaben',
    note: null,
    noteParam: null,
  },
  frist: null,
  dringlichkeit: null,
  seit: null,
  ...e,
});

const sammlung = (h: Partial<Heute> = {}): Heute => ({
  tag: '2026-12-01',
  zeitzone: 'Europe/Berlin',
  stand: '2026-12-01T06:00:00.000Z',
  zurueckgestellt: [],
  faellig: [],
  wartet: [],
  neu: {
    seit: '2026-11-30T23:00:00.000Z',
    gekuerzt: false,
    markiert: false,
    aenderungen: [],
    masse: [],
  },
  quellen: { notizen: 'keine', agenten: true },
  leer: false,
  ...h,
});

const aenderung = (tabelle: string, neu: number) => ({
  appSlug: 'dach',
  appName: 'Dachdeckerei',
  tabelle,
  titel: tabelle[0]!.toUpperCase() + tabelle.slice(1),
  pageSlug: tabelle,
  neu,
  geaendert: 0,
  geloescht: 0,
  von: ['bert'],
});

describe('Wer etwas zugestellt bekommt', () => {
  const jetzt = new Date('2026-12-01T06:00:00Z');
  const frei = { gesperrt: false, sitzungenBeendet: false, jetzt };
  const da = (tageHer: number) => new Date(jetzt.getTime() - tageHer * 86_400_000);

  it('nur wer eingeschaltet hat und in den letzten 30 Tagen da war', () => {
    expect(empfaengt({ regler: 'zusammenfassung', zuletztDa: da(1) }, frei)).toBe(true);
    expect(empfaengt({ regler: 'aus', zuletztDa: da(1) }, frei)).toBe(false);
    expect(empfaengt({ regler: 'zusammenfassung', zuletztDa: null }, frei)).toBe(false);
    expect(empfaengt({ regler: 'zusammenfassung', zuletztDa: da(30) }, frei)).toBe(true);
    expect(empfaengt({ regler: 'zusammenfassung', zuletztDa: da(31) }, frei)).toBe(false);
  });

  it('nicht bei gesperrtem Konto und nicht nach „Sitzungen beenden“', () => {
    const zeile = { regler: 'zusammenfassung' as const, zuletztDa: da(1) };
    expect(empfaengt(zeile, { ...frei, gesperrt: true })).toBe(false);
    expect(empfaengt(zeile, { ...frei, sitzungenBeendet: true })).toBe(false);
  });
});

describe('Ortszeit und Ruhezeit', () => {
  it('Stunde und Tag gelten in der Zeitzone der Person', () => {
    const jetzt = new Date('2026-12-01T23:30:00Z');
    expect(ortszeit(jetzt, 'Europe/Berlin')).toEqual({ tag: '2026-12-02', stunde: 0 });
    expect(ortszeit(jetzt, 'America/New_York')).toEqual({ tag: '2026-12-01', stunde: 18 });
    expect(ortszeit(jetzt, 'UTC')).toEqual({ tag: '2026-12-01', stunde: 23 });
  });

  it('Ruhe über Mitternacht und am Tag; ohne Angabe oder von = bis: nie', () => {
    expect([21, 22, 23, 0, 5, 6].map((s) => inRuhezeit(s, 22, 6))).toEqual([
      false,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect([11, 12, 13, 14].map((s) => inRuhezeit(s, 12, 14))).toEqual([false, true, true, false]);
    expect(inRuhezeit(3, null, null)).toBe(false);
    expect(inRuhezeit(3, 3, 3)).toBe(false);
  });
});

describe('Die Adresse (E13)', () => {
  it('liest die freigegebenen Domains tolerant, aber nur echte', () => {
    expect(domainsAus(' Firma.de, @lindner-dach.de;firma.de  x  kaputt..de')).toEqual([
      'firma.de',
      'lindner-dach.de',
    ]);
    expect(domainsAus(null)).toEqual([]);
  });

  it('erlaubt ist nur eine Adresse genau in einer freigegebenen Domain', () => {
    const domains = ['firma.de'];
    expect(adresseErlaubt('anna@firma.de', domains)).toBe(true);
    expect(adresseErlaubt('Anna@FIRMA.de', domains)).toBe(true);
    expect(adresseErlaubt('anna@post.firma.de', domains)).toBe(false);
    expect(adresseErlaubt('anna@firma.de.example.org', domains)).toBe(false);
    expect(adresseErlaubt('anna@firma.de, eve@example.org', domains)).toBe(false);
    expect(adresseErlaubt('anna@firma.de', [])).toBe(false);
  });
});

describe('Einstellungen ändern', () => {
  it('nur genannte Felder ändern sich', () => {
    const vorher = { ...VORGABE, stunde: 6, regler: 'zusammenfassung' as const };
    expect(mitAenderung(vorher, { ruheVon: 22, ruheBis: 6 }, [])).toEqual({
      ...vorher,
      ruheVon: 22,
      ruheBis: 6,
    });
  });

  it('weist ab, was nicht geht', () => {
    const versuch =
      (body: Record<string, unknown>, domains: string[] = []) =>
      () =>
        mitAenderung(VORGABE, body, domains);
    expect(versuch({ regler: 'immer' })).toThrow(/regler/);
    expect(versuch({ stunde: 24 })).toThrow(/stunde/);
    expect(versuch({ stunde: 7.5 })).toThrow(/stunde/);
    expect(versuch({ zeitzone: '+02:00' })).toThrow(/zeitzone/);
    expect(versuch({ ruheVon: 22 })).toThrow(/quiet period/);
    expect(versuch({ email: 'anna@privat.example' }, ['firma.de'])).toThrow(/firma\.de/);
    expect(versuch({ email: 'anna@firma.de' })).toThrow(/No domain/);
  });

  it('nimmt Zeitzone und Adresse an und wieder zurück', () => {
    const mit = mitAenderung(
      VORGABE,
      { zeitzone: 'America/New_York', email: ' anna@firma.de ', perEmail: true },
      ['firma.de']
    );
    expect(mit).toMatchObject({
      zeitzone: 'America/New_York',
      email: 'anna@firma.de',
      perEmail: true,
    });
    // Without an address there is no "by email" — the switch would otherwise lead nowhere.
    expect(mitAenderung(mit, { email: '', zeitzone: null }, ['firma.de'])).toMatchObject({
      zeitzone: null,
      email: null,
      perEmail: false,
    });
    expect(mitAenderung(VORGABE, { perEmail: true }, ['firma.de']).perEmail).toBe(false);
  });
});

describe('Die Zusammenfassung', () => {
  it('eine leere Sammlung ergibt keine — dann kommt nichts', () => {
    expect(zusammenfassung(sammlung({ leer: true }), 'de')).toBeNull();
  });

  it('nennt Fälliges vor Wartendem vor Neuem, mit den Zahlen der Sammlung', () => {
    const z = zusammenfassung(
      sammlung({
        faellig: [
          eintrag('aufgabe:3', {
            titel: 'Angebot prüfen',
            dringlichkeit: 'ueberfaellig',
            frist: '2026-11-30',
          }),
          eintrag('notiz:n:1', {
            titel: 'Gerüst bestellen',
            dringlichkeit: 'bald',
            frist: '2026-12-04',
            ort: null,
          }),
        ],
        wartet: [eintrag('vorlage:5', { titel: 'Zahlungserinnerung senden', ort: null })],
        neu: {
          seit: '2026-11-30T23:00:00.000Z',
          gekuerzt: false,
          markiert: true,
          aenderungen: [{ ...aenderung('auftraege', 2), geaendert: 1, geloescht: 1 }],
          masse: [
            { appSlug: 'dach', appName: 'Dachdeckerei', von: '', datensaetze: 959, tabellen: 13 },
          ],
        },
      }),
      'de'
    )!;
    expect(z.titel).toBe('Heute: 2 fällig · 1 wartet · Neues in 2 Tabellen');
    expect(z.text.split('\n')).toEqual([
      'Fällig:',
      '– Angebot prüfen (überfällig) · Dachdeckerei',
      '– Gerüst bestellen (bis 4.12.)',
      'Wartet auf dich:',
      '– Zahlungserinnerung senden',
      'Neu:',
      '– Dachdeckerei: das System hat 959 Datensätze in 13 Tabellen geändert (Massenänderung)',
      '– Auftraege (Dachdeckerei): 2 neu, 1 geändert, 1 gelöscht',
    ]);
  });

  it('spricht Englisch, wenn die Person Englisch liest', () => {
    const z = zusammenfassung(
      sammlung({
        faellig: [
          eintrag('aufgabe:3', {
            titel: 'Offer',
            dringlichkeit: 'ueberfaellig',
            frist: '2026-11-30',
          }),
        ],
        wartet: [eintrag('vorlage:5', { titel: 'Send reminder', ort: null })],
        neu: {
          seit: '2026-11-30T23:00:00.000Z',
          gekuerzt: false,
          markiert: true,
          aenderungen: [{ ...aenderung('auftraege', 2), geaendert: 1 }],
          masse: [],
        },
      }),
      'en'
    )!;
    expect(z.titel).toBe('Today: 1 due · 1 waiting · New in 1 table');
    expect(z.text.split('\n')).toEqual([
      'Due:',
      '– Offer (overdue) · Dachdeckerei',
      'Waiting for you:',
      '– Send reminder',
      'New:',
      '– Auftraege (Dachdeckerei): 2 new, 1 changed',
    ]);
  });

  it('kürzt selbst: fünf Einträge, drei Tabellen, dann „und N weitere“ (Spike V3, G1)', () => {
    const z = zusammenfassung(
      sammlung({
        faellig: [1, 2, 3, 4].map((n) => eintrag(`aufgabe:${n}`, { dringlichkeit: 'heute' })),
        wartet: [5, 6, 7].map((n) => eintrag(`aufgabe:${n}`)),
        neu: {
          seit: '2026-11-30T23:00:00.000Z',
          gekuerzt: false,
          markiert: true,
          aenderungen: ['a', 'b', 'c', 'd', 'e'].map((t, i) => aenderung(t, 9 - i)),
          masse: [],
        },
      }),
      'de'
    )!;
    const zeilen = z.text.split('\n');
    expect(z.titel).toBe('Heute: 4 fällig · 3 warten · Neues in 5 Tabellen');
    // Four due ones in full, one more of the waiting ones, then the rest as a number.
    expect(zeilen.filter((l) => l.includes('heute fällig'))).toHaveLength(4);
    expect(zeilen).toContain('– und 2 weitere');
    expect(zeilen.filter((l) => /\(Dachdeckerei\): \d+ neu$/.test(l))).toHaveLength(3);
    expect(zeilen.at(-1)).toBe('– und 2 weitere Tabellen');
  });

  it('jede Zahl im Text steht in der Sammlung — die Zusammenfassung rechnet nichts dazu', () => {
    const h = sammlung({
      faellig: [eintrag('aufgabe:3', { titel: 'Angebot prüfen', dringlichkeit: 'heute' })],
      neu: {
        seit: '2026-11-30T23:00:00.000Z',
        gekuerzt: false,
        markiert: true,
        aenderungen: [aenderung('auftraege', 17), aenderung('kunden', 4)],
        masse: [],
      },
    });
    const z = zusammenfassung(h, 'de')!;
    const erlaubt = new Set([1, 2, 17, 4]); // 1 due, 2 tables, 17 and 4 new
    for (const zahl of `${z.titel}\n${z.text}`.match(/\d+/g) ?? []) {
      expect(erlaubt.has(Number(zahl))).toBe(true);
    }
  });
});

describe('Wann sich etwas Wesentliches geändert hat', () => {
  const basis = sammlung({
    faellig: [eintrag('aufgabe:3', { dringlichkeit: 'bald', frist: '2026-12-04' })],
    wartet: [eintrag('vorlage:5')],
    neu: {
      seit: '2026-11-30T23:00:00.000Z',
      gekuerzt: false,
      markiert: true,
      aenderungen: [aenderung('auftraege', 2)],
      masse: [],
    },
  });

  it('gleiche Einträge, gleicher Abdruck — zu anderer Zeit, und gleich, was gerade neu ist', () => {
    const spaeter = {
      ...basis,
      stand: '2026-12-02T06:00:00.000Z',
      tag: '2026-12-02',
      neu: { ...basis.neu, seit: '2026-12-01T06:00:00.000Z', aenderungen: [] },
    };
    expect(abdruckDerEintraege(spaeter)).toBe(abdruckDerEintraege(basis));
    // That there is something new is a question of its own — and triggers the summary by itself.
    expect(hatNeues(basis)).toBe(true);
    expect(hatNeues(spaeter)).toBe(false);
  });

  it('ein anderer Abdruck, wenn ein Eintrag kommt, geht oder dringender wird', () => {
    const a = abdruckDerEintraege(basis);
    expect(abdruckDerEintraege({ ...basis, wartet: [] })).not.toBe(a);
    expect(
      abdruckDerEintraege({ ...basis, wartet: [...basis.wartet, eintrag('aufgabe:9')] })
    ).not.toBe(a);
    expect(
      abdruckDerEintraege({
        ...basis,
        faellig: [eintrag('aufgabe:3', { dringlichkeit: 'heute', frist: '2026-12-04' })],
      })
    ).not.toBe(a);
  });

  it('eine Angelegenheit ist dieselbe, bis Dringlichkeit oder Frist sich ändern', () => {
    const e = eintrag('aufgabe:3', { dringlichkeit: 'ueberfaellig', frist: '2026-11-30' });
    expect(abdruckDesEintrags({ ...e, titel: 'anders' })).toBe(abdruckDesEintrags(e));
    expect(abdruckDesEintrags({ ...e, frist: '2026-12-05' })).not.toBe(abdruckDesEintrags(e));
  });
});

describe('Wohin eine Meldung führt', () => {
  it('wie auf der Seite: Seite der App, die Notiz, sonst die Aufsicht', () => {
    expect(zielVon(eintrag('aufgabe:1'))).toBe('/dach/freigaben');
    expect(zielVon(eintrag('aufgabe:2', { ort: null }))).toBe('/aufsicht');
    expect(
      zielVon(
        eintrag('notiz:n 1:abc', {
          ort: {
            appSlug: 'dach',
            appName: 'Dachdeckerei',
            pageSlug: 'wissen',
            note: 'n 1',
            noteParam: 'note',
          },
        })
      )
    ).toBe('/dach/wissen?note=n%201');
    // The parameter belongs to the notebook: The "Wissen" (Knowledge) app of the instance reads `note_id`.
    expect(
      zielVon(
        eintrag('notiz:n2:abc', {
          ort: {
            appSlug: 'wissen',
            appName: 'Wissen',
            pageSlug: 'notizen',
            note: 'n2',
            noteParam: 'note_id',
          },
        })
      )
    ).toBe('/wissen/notizen?note_id=n2');
    expect(
      zielVon(
        eintrag('aufgabe:4', {
          ort: { appSlug: 'dach', appName: 'D', pageSlug: null, note: null, noteParam: null },
        })
      )
    ).toBe('/dach');
  });
});
