// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buttonSizeClass } from '../ButtonElement.js';

describe('Knopf-Größe (ADR 0296, D27)', () => {
  it('bleibt ohne Angabe beim bisherigen Maß', () => {
    expect(buttonSizeClass(undefined, undefined)).toBe('px-4 py-2 text-sm');
    expect(buttonSizeClass('md', false)).toBe('px-4 py-2 text-sm');
  });

  it('macht „Sehr groß" mindestens 64 px hoch', () => {
    expect(buttonSizeClass('xl', false)).toContain('min-h-16');
  });

  it('füllt mit voller Breite den Platz und mittelt die Aufschrift', () => {
    expect(buttonSizeClass('xl', true).split(' ')).toEqual(
      expect.arrayContaining(['w-full', 'justify-center', 'min-h-16'])
    );
  });

  it('fällt bei einem unbekannten Wert auf das bisherige Maß zurück', () => {
    expect(buttonSizeClass('riesig' as never, false)).toBe('px-4 py-2 text-sm');
  });
});
