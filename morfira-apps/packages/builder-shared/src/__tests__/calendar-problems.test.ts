import { describe, it, expect } from 'vitest';
import { collectCalendarProblems, sqlSelectsRecordKey } from '../calendar-problems.js';
import { collectPageProblems, type PageProblemElement } from '../builder-problems.js';

/**
 * ADR 0308 — a calendar whose setting silently has no effect appears in the “Problems” panel.
 * Every rule has a case that triggers it and the correctly built counterpart where it stays silent:
 * a rule that fires on intact things would let the assistant rebuild what works.
 */

const SQL_MIT_SCHLUESSEL = 'SELECT record_key, termin_start AS datum, kolonne FROM auftraege';

function kalender(
  config: Record<string, unknown>,
  dataSource: unknown = { type: 'record', collection: 'auftraege' }
): PageProblemElement {
  return { id: 1, type: 'calendar', ref_name: 'plan', config, dataSource };
}
const dialog = (openEvent: string): PageProblemElement => ({
  id: 2,
  type: 'dialog',
  ref_name: 'fenster',
  config: { openEvent, children: [3] },
});
const keys = (els: PageProblemElement[], extra?: unknown) =>
  collectCalendarProblems(els, extra).map((p) => p.messageKey);

describe('Kalender-Regeln', () => {
  it('ein richtig gebauter Einsatzplan meldet nichts', () => {
    const plan = kalender(
      {
        dateColumn: 'datum',
        endColumn: 'ende',
        view: 'resources',
        resourceColumn: 'kolonne',
        editable: true,
        targetCollection: 'auftraege',
        loadVisibleRange: true,
        onItemClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
        onDayClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' },
      },
      { type: 'sql', query: SQL_MIT_SCHLUESSEL }
    );
    expect(keys([plan, dialog('auftrag_oeffnen')])).toEqual([]);
  });

  it('Ressourcenansicht ohne Ressourcenspalte', () => {
    expect(keys([kalender({ view: 'resources' })])).toEqual([
      'problems.calendarResourcesWithoutColumn',
    ]);
    expect(keys([kalender({ view: 'resources', resourceColumn: ' ' })])).toEqual([
      'problems.calendarResourcesWithoutColumn',
    ]);
    expect(keys([kalender({ view: 'week' })])).toEqual([]);
  });

  it('Ziehen mit SQL-Quelle ohne Zieltabelle — bei einer Tabelle als Quelle unnötig', () => {
    const sql = { type: 'sql', query: SQL_MIT_SCHLUESSEL };
    expect(keys([kalender({ editable: true }, sql)])).toEqual([
      'problems.calendarDragWithoutTarget',
    ]);
    expect(keys([kalender({ editable: true })])).toEqual([]);
    expect(keys([kalender({ editable: true, targetCollection: 'auftraege' }, sql)])).toEqual([]);
    expect(keys([kalender({ editable: false }, sql)])).toEqual([]);
  });

  it('Ziehen mit SQL ohne record_key — ein Kommentar oder Text zählt nicht', () => {
    const ohne = {
      type: 'sql',
      query: "SELECT termin_start AS datum, 'record_key' AS x FROM auftraege -- record_key",
    };
    expect(keys([kalender({ editable: true, targetCollection: 'auftraege' }, ohne)])).toEqual([
      'problems.calendarDragWithoutKey',
    ]);
    // `*` brings it along; without dragging it does not matter.
    const stern = { type: 'sql', query: 'SELECT * FROM auftraege' };
    expect(keys([kalender({ editable: true, targetCollection: 'auftraege' }, stern)])).toEqual([]);
    expect(keys([kalender({}, ohne)])).toEqual([]);
  });

  it('Laden nach Zeitraum über eine externe Verbindung', () => {
    const extern = { type: 'sql', query: SQL_MIT_SCHLUESSEL, connectionId: 4 };
    expect(keys([kalender({ loadVisibleRange: true }, extern)])).toEqual([
      'problems.calendarRangeOverConnection',
    ]);
    expect(keys([kalender({ loadVisibleRange: true })])).toEqual([]);
    expect(keys([kalender({}, extern)])).toEqual([]);
  });

  it('Klick-Ereignis ohne Empfänger — ein Dialog oder eine UI-Regel empfängt es', () => {
    const klick = { onItemClick: { type: 'emit_event', eventName: 'auftrag_oeffnen' } };
    const probleme = collectCalendarProblems([kalender(klick)]);
    expect(probleme.map((p) => p.messageParams)).toEqual([
      { element: 'plan', event: 'auftrag_oeffnen', option: 'onItemClick' },
    ]);
    expect(keys([kalender(klick), dialog('anderes')])).toEqual([
      'problems.calendarClickWithoutReceiver',
    ]);
    expect(keys([kalender(klick), dialog('auftrag_oeffnen')])).toEqual([]);
    const regel = [{ trigger: { type: 'custom', name: 'auftrag_oeffnen' }, actions: [] }];
    expect(keys([kalender(klick)], regel)).toEqual([]);
    // A jump needs no recipient.
    expect(keys([kalender({ onItemClick: { type: 'navigate', url: '/x' } })])).toEqual([]);
  });

  it('beide Klicks ohne Empfänger: zwei Meldungen mit eigener Kennung', () => {
    const p = collectCalendarProblems([
      kalender({
        onItemClick: { type: 'emit_event', eventName: 'x' },
        onDayClick: { type: 'emit_event', eventName: 'x' },
      }),
    ]);
    expect(new Set(p.map((x) => x.id)).size).toBe(2);
  });

  it('steht im Seiten-Linter — auch ohne geladenen Katalog', () => {
    expect(collectPageProblems([kalender({ view: 'resources' })]).map((p) => p.messageKey)).toEqual(
      ['problems.calendarResourcesWithoutColumn']
    );
  });

  it('andere Elemente bleiben unberührt', () => {
    expect(
      keys([{ id: 9, type: 'table', ref_name: 't', config: { view: 'resources', editable: true } }])
    ).toEqual([]);
  });
});

describe('sqlSelectsRecordKey (geteilt mit der Tabelle)', () => {
  it('erkennt den Schlüssel beim Namen oder über *', () => {
    expect(sqlSelectsRecordKey('SELECT a.record_key, a.x FROM a')).toBe(true);
    expect(sqlSelectsRecordKey('SELECT * FROM a')).toBe(true);
    expect(sqlSelectsRecordKey('SELECT x FROM a /* record_key */')).toBe(false);
  });
});
