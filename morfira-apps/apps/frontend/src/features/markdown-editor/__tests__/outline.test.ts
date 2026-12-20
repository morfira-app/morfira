// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { outlineOf, plainHeading, sectionRange, textStats } from '../outline.js';

const TEXT = [
  '# Dach',
  'Text',
  '## Material',
  '```',
  '# kein Titel',
  '```',
  '### Ziegel',
  '## Termine',
  'x',
].join('\n');

describe('Gliederung', () => {
  it('Überschriften mit Ebene, Zeile und Position — nichts aus dem Codeblock', () => {
    const o = outlineOf(TEXT);
    expect(o.map((e) => [e.level, e.title, e.line])).toEqual([
      [1, 'Dach', 0],
      [2, 'Material', 2],
      [3, 'Ziegel', 6],
      [2, 'Termine', 7],
    ]);
    expect(TEXT.slice(o[1]!.from, o[1]!.from + 11)).toBe('## Material');
  });
  it('ein Abschnitt reicht bis zur nächsten Überschrift gleicher oder höherer Ebene', () => {
    const o = outlineOf(TEXT);
    expect(sectionRange(o, 1, 9)).toEqual({ start: 2, end: 7 });
    expect(sectionRange(o, 3, 9)).toEqual({ start: 7, end: 9 });
  });
  it('lesbare Überschrift ohne Zeichen', () => {
    expect(plainHeading('**Stand** [[Dach Meier|Meier]] `x`')).toBe('Stand Meier x');
  });
});

describe('Kennzahlen', () => {
  it('zählt Wörter ohne YAML-Kopf und Markdown-Zeichen', () => {
    const s = textStats(
      '---\nstatus: offen\n---\n# Dach Meier\n\n- **Ziegel** rot\n- [[Angebot 7|das Angebot]]\n'
    );
    expect(s.words).toBe(6);
    expect(s.minutes).toBe(1);
  });
  it('leerer Text: nichts', () => {
    expect(textStats('')).toEqual({ words: 0, characters: 0, minutes: 0 });
  });
});
