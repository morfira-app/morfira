import { describe, it, expect } from 'vitest';
import type { Response } from 'express';
import {
  addConnection,
  removeConnection,
  sendToUser,
  broadcast,
  connectionCount,
} from '../services/sse-manager.js';

function fakeRes(): Response & { writes: string[] } {
  const writes: string[] = [];
  return { writes, write: (chunk: string) => writes.push(chunk) } as unknown as Response & {
    writes: string[];
  };
}

describe('sse-manager', () => {
  it('delivers an event only to the addressed user, formatted as an SSE frame', () => {
    const a = fakeRes();
    const b = fakeRes();
    addConnection('alice', a);
    addConnection('bob', b);

    sendToUser('alice', 'action:completed', { runId: 7, status: 'success' });

    expect(a.writes.join('')).toContain('event: action:completed');
    expect(a.writes.join('')).toContain('"runId":7');
    expect(b.writes.join('')).toBe('');

    removeConnection('alice', a);
    removeConnection('bob', b);
  });

  it('supports multiple connections per user and counts them', () => {
    const a1 = fakeRes();
    const a2 = fakeRes();
    addConnection('alice', a1);
    addConnection('alice', a2);
    expect(connectionCount('alice')).toBe(2);

    sendToUser('alice', 'notification', {
      id: 1,
      appId: 1,
      level: 'info',
      title: 'Hi',
      createdAt: '2026-06-07T00:00:00Z',
    });
    expect(a1.writes.length).toBe(1);
    expect(a2.writes.length).toBe(1);

    removeConnection('alice', a1);
    expect(connectionCount('alice')).toBe(1);
    removeConnection('alice', a2);
    expect(connectionCount('alice')).toBe(0);
  });

  it('removeConnection stops further delivery', () => {
    const a = fakeRes();
    addConnection('alice', a);
    removeConnection('alice', a);
    sendToUser('alice', 'action:failed', { runId: 1, status: 'error' });
    expect(a.writes.join('')).toBe('');
  });

  it('broadcast reaches every connection', () => {
    const a = fakeRes();
    const b = fakeRes();
    addConnection('alice', a);
    addConnection('bob', b);
    broadcast('action:progress', { runId: 1, stepIndex: 0, stepType: 'query', status: 'success' });
    expect(a.writes.length).toBe(1);
    expect(b.writes.length).toBe(1);
    removeConnection('alice', a);
    removeConnection('bob', b);
  });
});
