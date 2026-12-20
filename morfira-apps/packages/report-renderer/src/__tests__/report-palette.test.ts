import { describe, it, expect } from 'vitest';
import { reportPalette, DEFAULT_REPORT_PALETTE } from '../report-palette.js';

describe('Erscheinungsbild auf Papier (ADR 0096)', () => {
  it('druckt ohne Erscheinungsbild exakt wie vorher', () => {
    // The default is the values the blocks had hard-wired up to ADR 0096. A report
    // without a theme must not move by a pixel because of this change.
    expect(reportPalette(undefined, undefined)).toEqual(DEFAULT_REPORT_PALETTE);
    expect(reportPalette({}, {})).toEqual(DEFAULT_REPORT_PALETTE);
  });

  it('nimmt den Akzent und rechnet die Gegenfarbe dazu', () => {
    const p = reportPalette(undefined, { accent: '#b45309' });
    expect(p.accent).toBe('#b45309');
    expect(p.accentContrast).toBe('#ffffff');
    expect(reportPalette(undefined, { accent: '#ffe680' }).accentContrast).toBe('#111827');
  });

  it('liefert **immer Hex**, nie oklch — react-pdf versteht das nicht', () => {
    const p = reportPalette(undefined, { neutral: 'stone' });
    for (const [name, wert] of Object.entries(p)) {
      if (typeof wert !== 'string') continue;
      expect(wert, name).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('löst **immer hell** auf — ein Bericht ist Papier', () => {
    // Even if the app runs in dark mode: a dark sheet would not be an adaptation but a
    // false statement about the result (the same reasoning as in docs/DARK-MODE.md).
    const hell = reportPalette(undefined, { neutral: 'slate', colorScheme: 'light' });
    const dunkel = reportPalette(undefined, { neutral: 'slate', colorScheme: 'dark' });
    expect(dunkel).toEqual(hell);
    // And the text stays dark on a light ground.
    expect(dunkel.text).toBe('#0f172b'); // slate-900, not the dark surface
  });

  it('folgt der neutralen Reihe der App', () => {
    expect(reportPalette(undefined, { neutral: 'stone' }).headerFill).not.toBe(
      reportPalette(undefined, { neutral: 'slate' }).headerFill
    );
  });

  it('schaltet das Zebra mit der Tabellen-Einstellung', () => {
    expect(reportPalette(undefined, { table: { zebra: 'off' } }).zebra).toBeNull();
    expect(reportPalette(undefined, { table: { zebra: 'rows' } }).zebra).toMatch(/^#/);
  });

  it('leitet die Zeilenhöhe aus der Dichte ab — Tabelle schlägt Grundeinstellung', () => {
    expect(reportPalette(undefined, { density: 'compact' }).rowPadding).toBe(2);
    expect(reportPalette(undefined, { density: 'comfortable' }).rowPadding).toBe(6);
    expect(
      reportPalette(undefined, { density: 'comfortable', table: { density: 'compact' } }).rowPadding
    ).toBe(2);
  });

  it('erbt von der Instanz, was die App nicht sagt', () => {
    const p = reportPalette({ neutral: 'stone', accent: '#0d9488' }, { accent: '#b45309' });
    expect(p.accent).toBe('#b45309');
    expect(p.headerFill).toBe(reportPalette(undefined, { neutral: 'stone' }).headerFill);
  });
});
