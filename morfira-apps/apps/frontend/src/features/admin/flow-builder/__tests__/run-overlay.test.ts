// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { buildRunOverlay, formatDuration } from '../run-overlay.js';

describe('buildRunOverlay (pure)', () => {
  it('mappt Step-Ergebnisse auf Node-IDs; Steps ohne nodeId (Alt-Läufe) fallen heraus', () => {
    const overlay = buildRunOverlay([
      { nodeId: 'a', status: 'success', durationMs: 12, error: null },
      { nodeId: null, status: 'success', durationMs: 5, error: null },
      { nodeId: 'b', status: 'error', durationMs: 80, error: 'boom' },
    ]);
    expect(Object.keys(overlay).sort()).toEqual(['a', 'b']);
    expect(overlay['b']).toEqual({ status: 'error', durationMs: 80, error: 'boom' });
  });

  it('bei Wiederholungen desselben Nodes zählt der letzte Eintrag', () => {
    const overlay = buildRunOverlay([
      { nodeId: 'loop', status: 'error', durationMs: 1, error: 'erst' },
      { nodeId: 'loop', status: 'success', durationMs: 2, error: null },
    ]);
    expect(overlay['loop']!.status).toBe('success');
  });
});

describe('formatDuration (pure)', () => {
  it('formatiert ms/s/min kompakt', () => {
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(2340)).toBe('2,3 s');
    expect(formatDuration(90_000)).toBe('1,5 min');
    expect(formatDuration(null)).toBe('');
  });
});
