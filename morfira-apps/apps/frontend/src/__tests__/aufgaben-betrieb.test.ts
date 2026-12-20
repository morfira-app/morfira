// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { startBezug, vorgabeWert } from '../features/elements/workflow-trigger/start-bezug.js';
import { isOverdue } from '../features/elements/workflow-interaction/task-form.js';

describe('Datensatzbezug beim Start (ADR 0417)', () => {
  const auf = (v: string) => v.replace('${params.id}', 'A-17');

  it('löst den Schlüssel auf und bindet an die Tabelle', () => {
    expect(startBezug('angebote', '${params.id}', auf)).toEqual({
      subject: { collection: 'angebote', recordKey: 'A-17' },
    });
  });

  it('ohne Tabelle, ohne Wert oder mit stehen gebliebenem Token kein Bezug', () => {
    expect(startBezug('', '${params.id}', auf)).toEqual({});
    expect(startBezug('angebote', undefined, auf)).toEqual({});
    expect(startBezug('angebote', '${params.fehlt}', (v) => v)).toEqual({});
    expect(startBezug('angebote', '  ', (v) => v)).toEqual({});
  });
});

describe('Frist', () => {
  it('verstrichen erst ab dem Zeitpunkt', () => {
    const jetzt = Date.parse('2026-11-07T12:00:00Z');
    expect(isOverdue('2026-11-07T11:59:00Z', jetzt)).toBe(true);
    expect(isOverdue('2026-11-07T12:01:00Z', jetzt)).toBe(false);
    expect(isOverdue(null, jetzt)).toBe(false);
  });
});

describe('vorgabeWert (Demo-Befund EA1)', () => {
  const auf = (v: string) => v.replace('${page.elements.liste.value.record_key}', 'A-2026-0004');
  it('zeigt und schickt den aufgelösten Wert', () => {
    expect(vorgabeWert('${page.elements.liste.value.record_key}', auf)).toBe('A-2026-0004');
  });
  it('bleibt ein Token stehen (keine Zeile gewählt), ist das Feld leer statt der Vorlage', () => {
    expect(vorgabeWert('${page.elements.liste.value.record_key}', (v) => v)).toBe('');
  });
  it('ohne Vorgabe leer', () => {
    expect(vorgabeWert(undefined, auf)).toBe('');
  });
});
