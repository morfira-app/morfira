// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { behauptetGemerkt } from '../gedaechtnis-behauptung.js';

/** N4 from spike V4: the assistant says "gemerkt" (remembered) without calling the memory (ADR 0561). */

const memory = { tool: 'memory', error: false };
const daten = { tool: 'mcp_morfira_apps_query_records', error: false };

describe('behauptetGemerkt', () => {
  it('erkennt die Behauptung, wenn kein Aufruf des Gedächtnisses gelang', () => {
    for (const text of [
      'Ich habe mir gemerkt, dass du kurze Antworten bevorzugst.',
      'Dein Wunsch nach kurzen Antworten habe ich mir vorgemerkt.',
      'Ich habe notiert, dass du Stichpunkte willst.',
      'Alles klar, ich merke mir das.',
      'Ich werde mir das für später merken.',
    ]) {
      expect(behauptetGemerkt({ content: text, calls: [daten] }), text).toBe(true);
      expect(behauptetGemerkt({ content: text, calls: [{ tool: 'memory', error: true }] })).toBe(
        true
      );
    }
  });

  it('schweigt, wenn das Gedächtnis gerufen wurde — auch für einen Vorschlag', () => {
    expect(
      behauptetGemerkt({ content: 'Ich habe notiert, dass du es kurz magst.', calls: [memory] })
    ).toBe(false);
  });

  it('schweigt bei Text, der nichts über das eigene Merken sagt', () => {
    for (const text of [
      'Die Zahlung ist in der Bemerkung vermerkt.',
      'Die Rechnung RE-2026-0101 ist noch nicht bezahlt.',
      'Laut Notiz wurde der Termin gespeichert.',
    ]) {
      expect(behauptetGemerkt({ content: text, calls: [] }), text).toBe(false);
    }
  });
});
