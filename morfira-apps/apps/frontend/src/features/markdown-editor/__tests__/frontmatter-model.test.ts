// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  parseFrontmatter,
  removeProperty,
  renameProperty,
  setProperty,
  valueType,
  yamlScalar,
} from '../frontmatter-model.js';

const TEXT = [
  '---',
  'status: offen',
  'tags: [dach, "a, b"]',
  'aliases:',
  '  - KS',
  '  - Kundenstamm',
  'sicht:',
  '  filter: x',
  '---',
  '# Titel',
  '',
].join('\n');

describe('YAML-Kopf lesen', () => {
  it('Text, Listen in beiden Schreibweisen, Verschachteltes als Rohtext', () => {
    const fm = parseFrontmatter(TEXT)!;
    expect(fm.properties.map((p) => [p.key, p.kind])).toEqual([
      ['status', 'text'],
      ['tags', 'list'],
      ['aliases', 'list'],
      ['sicht', 'raw'],
    ]);
    expect(fm.properties[0]?.value).toBe('offen');
    expect(fm.properties[1]?.items).toEqual(['dach', 'a, b']);
    expect(fm.properties[2]?.items).toEqual(['KS', 'Kundenstamm']);
    expect(TEXT.slice(fm.length)).toBe('# Titel\n');
  });
  it('ohne Kopf: null', () => {
    expect(parseFrontmatter('# Titel')).toBeNull();
  });
});

describe('Eigenschaften ändern — nur die angefassten Zeilen', () => {
  it('setzt einen Wert an seiner Stelle, alles andere bleibt zeichengenau', () => {
    const neu = setProperty(TEXT, 'status', 'erledigt');
    expect(neu).toBe(TEXT.replace('status: offen', 'status: erledigt'));
  });
  it('schreibt Listen als Block und liest sie wieder', () => {
    const neu = setProperty(TEXT, 'tags', ['dach', 'angebot: 7']);
    expect(neu).toContain('tags:\n  - dach\n  - "angebot: 7"\naliases:');
    expect(parseFrontmatter(neu)?.properties[1]?.items).toEqual(['dach', 'angebot: 7']);
  });
  it('legt den Kopf an, wenn es keinen gibt', () => {
    expect(setProperty('# Titel\n', 'status', 'offen')).toBe('---\nstatus: offen\n---\n# Titel\n');
  });
  it('neue Eigenschaften kommen ans Ende', () => {
    expect(setProperty(TEXT, 'frist', '2026-12-01')).toContain(
      '  filter: x\nfrist: 2026-12-01\n---'
    );
  });
  it('entfernt eine Eigenschaft samt Folgezeilen; die letzte nimmt den Kopf mit', () => {
    expect(removeProperty(TEXT, 'aliases')).not.toContain('KS');
    expect(removeProperty('---\nstatus: offen\n---\n# Titel\n', 'status')).toBe('# Titel\n');
  });
  it('benennt um, ohne den Wert anzufassen', () => {
    expect(renameProperty(TEXT, 'status', 'stand')).toContain('stand: offen');
    expect(renameProperty(TEXT, 'status', 'tags')).toBe(TEXT);
  });
});

describe('Werte', () => {
  it('setzt Anführungszeichen nur, wo YAML sonst etwas anderes läse', () => {
    expect(yamlScalar('offen')).toBe('offen');
    expect(yamlScalar('2026-12-01')).toBe('2026-12-01');
    expect(yamlScalar('a: b')).toBe('"a: b"');
    expect(yamlScalar('#dach')).toBe('"#dach"');
    expect(yamlScalar('sagt "ja"')).toBe('sagt "ja"');
  });
  it('erkennt Datum und Ja/Nein', () => {
    expect(valueType('2026-12-01')).toBe('date');
    expect(valueType('true')).toBe('boolean');
    expect(valueType('offen')).toBe('text');
  });
});
