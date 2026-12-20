import { describe, expect, it } from 'vitest';

import { abfrageTabellen, tabellenDerAbfrage } from '../services/heute/abfrage-tabellen.js';
import {
  MASSE_AB,
  ordneAenderungen,
  seiteDerTabelle,
  tabellenFuerNeu,
  type AenderungsZeile,
} from '../services/heute/aenderungen.js';
import { aufgabeFuer, notizbuchOrte } from '../services/heute/notiz-aufgaben.js';
import { dringlichkeitAus, teile, type HeuteEintrag } from '../services/heute/sammler.js';
import type { SeitenElement } from '../services/seitenrecht/elemente.js';

/**
 * The collector of the "Heute" (Today) page (ADR 0548) — the pure rules. Against the real database and via
 * the route, `heute-pg.test.ts` checks.
 */

const zeile = (
  collection: string,
  von: string,
  n: Partial<AenderungsZeile> = {}
): AenderungsZeile => ({
  collection,
  von,
  neu: 0,
  geaendert: 0,
  geloescht: 0,
  ...n,
});

const element = (e: Partial<SeitenElement>): SeitenElement => ({
  id: 1,
  pageId: 1,
  pageSlug: 'seite',
  pageTitle: 'Seite',
  elementType: 'table',
  refName: null,
  config: {},
  dataSource: null,
  ...e,
});

describe('Änderungen ordnen', () => {
  it('fasst je Tabelle zusammen, die mit den meisten Änderungen zuerst, Urheber ohne das System', () => {
    const { tabellen, masse } = ordneAenderungen([
      zeile('kunden', 'bert', { neu: 1 }),
      zeile('auftraege', 'bert', { neu: 2, geaendert: 1 }),
      zeile('auftraege', 'carla', { geloescht: 1 }),
      zeile('auftraege', '', { geaendert: 3 }),
    ]);
    expect(masse).toEqual([]);
    expect(tabellen).toEqual([
      { tabelle: 'auftraege', neu: 2, geaendert: 4, geloescht: 1, von: ['bert', 'carla'] },
      { tabelle: 'kunden', neu: 1, geaendert: 0, geloescht: 0, von: ['bert'] },
    ]);
  });

  it('eine Massenänderung ist eine Zeile — und steht in keiner Tabelle mehr (Spike V2, F6)', () => {
    const { tabellen, masse } = ordneAenderungen([
      zeile('zeiten', 'import', { neu: MASSE_AB - 10 }),
      zeile('positionen', 'import', { neu: 10 }),
      zeile('zeiten', 'bert', { geaendert: 2 }),
    ]);
    expect(masse).toEqual([{ von: 'import', datensaetze: MASSE_AB, tabellen: 2 }]);
    expect(tabellen).toEqual([
      { tabelle: 'zeiten', neu: 0, geaendert: 2, geloescht: 0, von: ['bert'] },
    ]);
  });

  it('knapp unter der Schwelle bleibt es Tagesgeschäft', () => {
    const { masse, tabellen } = ordneAenderungen([zeile('zeiten', 'bert', { neu: MASSE_AB - 1 })]);
    expect(masse).toEqual([]);
    expect(tabellen[0]!.neu).toBe(MASSE_AB - 1);
  });

  it('eine Zeile ohne Wirkung (angelegt und gelöscht) erzeugt keinen Eintrag', () => {
    expect(ordneAenderungen([zeile('auftraege', 'bert')]).tabellen).toEqual([]);
  });
});

describe('Titel und Ziel einer Tabelle', () => {
  const quelle = (collection: string) => ({ type: 'record', collection });

  it('nimmt die Seite mit gleichem Kürzel vor einer anderen, die die Tabelle auch zeigt', () => {
    const elemente = [
      element({ pageSlug: 'start', pageTitle: 'Start', dataSource: quelle('auftraege') }),
      element({ pageSlug: 'auftraege', pageTitle: 'Aufträge', dataSource: quelle('auftraege') }),
    ];
    expect(seiteDerTabelle(elemente, 'auftraege')).toEqual({
      pageSlug: 'auftraege',
      titel: 'Aufträge',
    });
  });

  it('sonst die erste Seite, die sie zeigt — und nichts, wenn keine sie zeigt', () => {
    const elemente = [
      element({ pageSlug: 'buero', pageTitle: 'Büro', dataSource: quelle('kunden') }),
    ];
    expect(seiteDerTabelle(elemente, 'kunden')).toEqual({ pageSlug: 'buero', titel: 'Büro' });
    expect(seiteDerTabelle(elemente, 'rechnungen')).toBeNull();
  });
});

describe('Tabellen aus Abfragen (ADR 0556)', () => {
  const abfrage = (query: string, extra: Record<string, unknown> = {}) => ({
    type: 'sql',
    query,
    ...extra,
  });

  it('liest Tabellen aus Verbund, Unterabfrage und WITH — ohne die WITH-Teile selbst', () => {
    expect(
      tabellenDerAbfrage(
        `WITH offen AS (SELECT * FROM dach.rechnungen WHERE bezahlt IS NULL)
         SELECT a.*, k.name FROM dach.auftraege a LEFT JOIN kunden k ON k.record_key = a.kunde
          WHERE a.record_key IN (SELECT auftrag FROM offen)
            AND EXISTS (SELECT 1 FROM Material m WHERE m.auftrag = a.record_key)`,
        'dach'
      )
    ).toEqual(expect.arrayContaining(['rechnungen', 'auftraege', 'kunden', 'material']));
    expect(tabellenDerAbfrage('WITH offen AS (SELECT 1) SELECT * FROM offen', 'dach')).toEqual([]);
  });

  it('nimmt keine Tabelle eines anderen Schemas und nichts, was der Parser nicht versteht', () => {
    expect(tabellenDerAbfrage('SELECT * FROM lager.artikel JOIN dach.kunden ON true', 'dach')).toEqual(
      ['kunden']
    );
    expect(tabellenDerAbfrage('SELEKT kaputt FROM', 'dach')).toBeNull();
  });

  it('versteht Tokens als Werte', () => {
    expect(
      tabellenDerAbfrage(
        'SELECT * FROM auftraege WHERE kunde = ${page.elements.liste.value.record_key|}',
        'dach'
      )
    ).toEqual(['auftraege']);
  });

  it('übergeht Abfragen mit Identität und über eine Verbindung', () => {
    const offen = element({ dataSource: abfrage('SELECT * FROM auftraege') });
    const meine = element({
      dataSource: abfrage('SELECT * FROM zeiten WHERE mitarbeiter = ${user.username}'),
    });
    const fremd = element({ dataSource: abfrage('SELECT * FROM artikel', { connectionId: 3 }) });
    const tabellen = abfrageTabellen([offen, meine, fremd], 'dach');
    expect([...tabellen.values()]).toEqual([['auftraege']]);
  });

  it('„Neu“ zählt Tabellen aus Quelle und Abfrage — nie eine, die eine Quelle nach der Person filtert', () => {
    const elemente = [
      element({ dataSource: { type: 'record', collection: 'kunden' } }),
      element({
        dataSource: { type: 'record', collection: 'zeiten', filter: { von: '${user.username}' } },
      }),
      element({ dataSource: abfrage('SELECT * FROM material JOIN zeiten ON true') }),
    ];
    expect(tabellenFuerNeu(elemente, 'dach').lesbar.sort()).toEqual(['kunden', 'material']);
  });

  it('Titel: die Seite der Quelle vor der Seite einer Abfrage, sonst der Name der Tabelle', () => {
    const start = element({
      pageSlug: 'start',
      pageTitle: 'Start',
      dataSource: abfrage('SELECT * FROM kunden JOIN material_lager ON true'),
    });
    const buero = element({
      pageSlug: 'buero',
      pageTitle: 'Büro',
      dataSource: { type: 'record', collection: 'kunden' },
    });
    const elemente = [start, buero];
    const { abfragen } = tabellenFuerNeu(elemente, 'dach');
    expect(seiteDerTabelle(elemente, 'kunden', abfragen)).toEqual({
      pageSlug: 'buero',
      titel: 'Büro',
    });
    expect(seiteDerTabelle(elemente, 'material_lager', abfragen)).toEqual({
      pageSlug: 'start',
      titel: 'Material lager',
    });
    // A page with the table's shortcut carries its title, also via a query.
    const eigene = element({
      pageSlug: 'material_lager',
      pageTitle: 'Lager',
      dataSource: abfrage('SELECT * FROM material_lager'),
    });
    const mitEigener = tabellenFuerNeu([start, eigene], 'dach');
    expect(seiteDerTabelle([start, eigene], 'material_lager', mitEigener.abfragen)).toEqual({
      pageSlug: 'material_lager',
      titel: 'Lager',
    });
  });
});

describe('Aufgaben aus Notizen', () => {
  const HEUTE = '2026-12-01';

  it('mir zugewiesen zählt immer — mit und ohne Termin, ohne auf die Schreibweise zu achten', () => {
    expect(aufgabeFuer('Gerüst bestellen @Anna', 'anna', HEUTE)).toEqual({
      clean: 'Gerüst bestellen',
      frist: null,
      dringlichkeit: null,
      zugewiesen: true,
    });
    expect(aufgabeFuer('Gerüst bestellen 📅 2027-03-01 @anna', 'anna', HEUTE)).toMatchObject({
      frist: '2027-03-01',
      dringlichkeit: 'later',
      zugewiesen: true,
    });
  });

  it('jemand anderem zugewiesen zählt nie', () => {
    expect(aufgabeFuer('Gerüst bestellen 📅 2026-11-30 @bert', 'anna', HEUTE)).toBeNull();
  });

  it('niemandem zugewiesen zählt nur mit Termin bis in sieben Tagen', () => {
    expect(aufgabeFuer('Angebot prüfen 📅 2026-11-30', 'anna', HEUTE)).toMatchObject({
      dringlichkeit: 'overdue',
      zugewiesen: false,
    });
    expect(aufgabeFuer('Angebot prüfen 📅 2026-12-08', 'anna', HEUTE)).toMatchObject({
      dringlichkeit: 'soon',
    });
    expect(aufgabeFuer('Angebot prüfen 📅 2026-12-09', 'anna', HEUTE)).toBeNull();
    expect(aufgabeFuer('Angebot prüfen', 'anna', HEUTE)).toBeNull();
  });

  it('liest je Bereich ein Notizbuch und keines, das an einem Datensatz hängt', () => {
    const app = { id: 4, slug: 'dach', name: 'Dach' };
    const orte = notizbuchOrte(app, [
      element({ elementType: 'notebook', pageSlug: 'wissen', config: {} }),
      element({ elementType: 'notebook', pageSlug: 'nochmal', config: {} }),
      element({ elementType: 'notebook', pageSlug: 'baustelle', config: { scope: 'Baustellen' } }),
      element({ elementType: 'notebook', pageSlug: 'kunde', config: { collection: 'kunden' } }),
      element({ elementType: 'table', pageSlug: 'kunden' }),
    ]);
    expect(orte.map((o) => [o.pageSlug, o.scope])).toEqual([
      ['wissen', null],
      ['baustelle', 'Baustellen'],
    ]);
  });

  it('merkt sich je Notizbuch, unter welchem Namen es die offene Seite in der Adresse liest', () => {
    const app = { id: 4, slug: 'dach', name: 'Dach' };
    const orte = notizbuchOrte(app, [
      element({ elementType: 'notebook', pageSlug: 'wissen', config: { noteParam: ' note_id ' } }),
      element({ elementType: 'notebook', pageSlug: 'baustelle', config: { scope: 'Baustellen' } }),
      element({ elementType: 'notebook', pageSlug: 'leer', config: { scope: 'X', noteParam: '' } }),
    ]);
    expect(orte.map((o) => [o.pageSlug, o.noteParam])).toEqual([
      ['wissen', 'note_id'],
      ['baustelle', 'note'],
      ['leer', 'note'],
    ]);
  });
});

describe('Fällig und Wartet', () => {
  const eintrag = (schluessel: string, e: Partial<HeuteEintrag> = {}): HeuteEintrag => ({
    schluessel,
    art: 'aufgabe',
    titel: schluessel,
    zusatz: null,
    ort: null,
    frist: null,
    dringlichkeit: null,
    seit: null,
    ...e,
  });

  it('aus der Frist: überfällig, heute, in sieben Tagen — danach nichts', () => {
    expect(dringlichkeitAus('2026-11-30', '2026-12-01')).toBe('ueberfaellig');
    expect(dringlichkeitAus('2026-12-01', '2026-12-01')).toBe('heute');
    expect(dringlichkeitAus('2026-12-08', '2026-12-01')).toBe('bald');
    expect(dringlichkeitAus('2026-12-09', '2026-12-01')).toBeNull();
    expect(dringlichkeitAus(null, '2026-12-01')).toBeNull();
  });

  it('jeder Eintrag steht in genau einem Teil; Überfälliges zuerst, Wartendes nach Alter', () => {
    const { faellig, wartet } = teile([
      eintrag('bald', { dringlichkeit: 'bald', frist: '2026-12-05' }),
      eintrag('jung', { seit: '2026-11-30T08:00:00Z' }),
      eintrag('heute', { dringlichkeit: 'heute', frist: '2026-12-01' }),
      eintrag('alt', { seit: '2026-11-20T08:00:00Z' }),
      eintrag('ueber', { dringlichkeit: 'ueberfaellig', frist: '2026-11-28' }),
      eintrag('ohne-alter'),
    ]);
    expect(faellig.map((e) => e.schluessel)).toEqual(['ueber', 'heute', 'bald']);
    expect(wartet.map((e) => e.schluessel)).toEqual(['alt', 'jung', 'ohne-alter']);
  });
});
