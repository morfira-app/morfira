// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { useDiagnosticsStore } from '../diagnostics-store.js';

beforeEach(() => {
  useDiagnosticsStore.setState({ lastRequestId: null, recentErrors: [], recentEvents: [] });
});

describe('diagnostics-store (ADR 0061)', () => {
  it('noteRequestId ignores empty ids and keeps the last real one', () => {
    const s = useDiagnosticsStore.getState();
    s.noteRequestId('req-1');
    s.noteRequestId(null);
    expect(useDiagnosticsStore.getState().lastRequestId).toBe('req-1');
  });

  it('noteError caps the ring buffer at 10 and updates lastRequestId', () => {
    const s = useDiagnosticsStore.getState();
    for (let i = 0; i < 13; i++) {
      s.noteError({ at: `t${i}`, code: 'X', message: `m${i}`, requestId: `r${i}` });
    }
    const state = useDiagnosticsStore.getState();
    expect(state.recentErrors).toHaveLength(10);
    expect(state.recentErrors[0]?.message).toBe('m3'); // oldest three dropped
    expect(state.lastRequestId).toBe('r12');
  });

  it('noteEvent caps the ring buffer at 20', () => {
    const s = useDiagnosticsStore.getState();
    for (let i = 0; i < 25; i++) s.noteEvent({ at: `t${i}`, name: `e${i}` });
    expect(useDiagnosticsStore.getState().recentEvents).toHaveLength(20);
  });
});
