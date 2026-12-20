// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { dueState, parseTaskMeta, sortByDue } from '../task-meta.js';

describe('Fälligkeit und Person an einer Aufgabe', () => {
  it('liest beides aus der Zeile und lässt den Text übrig', () => {
    expect(parseTaskMeta('Gerüst bestellen 📅 2026-12-01 @anna')).toEqual({
      due: '2026-12-01',
      assignee: 'anna',
      clean: 'Gerüst bestellen',
    });
  });
  it('ohne Angaben: nichts', () => {
    expect(parseTaskMeta('Gerüst bestellen')).toEqual({ due: null, assignee: null, clean: 'Gerüst bestellen' });
  });
  it('eine Mail-Adresse ist keine Person, ein unmögliches Datum kein Termin', () => {
    expect(parseTaskMeta('Mail an info@firma.de').assignee).toBeNull();
    expect(parseTaskMeta('Termin 📅 2026-02-31').due).toBeNull();
  });
  it('stuft die Dringlichkeit ein', () => {
    expect(dueState('2026-11-25', '2026-11-26')).toBe('overdue');
    expect(dueState('2026-11-26', '2026-11-26')).toBe('today');
    expect(dueState('2026-12-01', '2026-11-26')).toBe('soon');
    expect(dueState('2027-01-15', '2026-11-26')).toBe('later');
  });
  it('sortiert nach Termin, Aufgaben ohne Termin ans Ende, sonst in alter Reihenfolge', () => {
    const t = (text: string) => ({ text });
    expect(sortByDue([t('a'), t('b 📅 2026-12-05'), t('c'), t('d 📅 2026-12-01')]).map((x) => x.text[0])).toEqual(['d', 'b', 'a', 'c']);
  });
});
