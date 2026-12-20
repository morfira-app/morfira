// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { Application } from '@morfira/types';
import { pickStartApp } from '../start-app.js';

const app = (id: number, slug: string, systemKey?: string): Application =>
  ({
    id,
    slug,
    name: slug,
    meta: {},
    isActive: true,
    createdAt: '',
    ...(systemKey ? { systemKey } : {}),
  }) as Application;

const wissen = app(9, 'wissen', 'wissen');
// The app list comes from the server and contains only what the person may see (ADR 0352) — here the
// reachable apps (`anwenderApps`): with Knowledge, without Core administration.
const liste = [app(3, 'auswertung'), app(447, 'dach'), wissen];

describe('pickStartApp', () => {
  it('opens the configured start app', () => {
    expect(pickStartApp(447, liste)?.slug).toBe('dach');
  });

  it('opens the first app when nothing is configured (the previous behaviour)', () => {
    expect(pickStartApp(null, liste)?.slug).toBe('auswertung');
    expect(pickStartApp(undefined, liste)?.slug).toBe('auswertung');
  });

  it('passes over a start app the person may not see — it is not in their list', () => {
    expect(pickStartApp(447, [app(3, 'auswertung'), wissen])?.slug).toBe('auswertung');
  });

  it('opens nothing without apps', () => {
    expect(pickStartApp(447, [])).toBeUndefined();
  });
});

describe('pickStartApp mit Wissen (ADR 0453)', () => {
  it('Wissen darf Start-App sein — ein Betrieb darf mit Wissen starten', () => {
    expect(pickStartApp(9, liste)?.slug).toBe('wissen');
  });

  it('ohne Einstellung nie Wissen vor den Apps des Kunden, auch wenn es vorn steht', () => {
    expect(pickStartApp(null, [wissen, app(3, 'auswertung')])?.slug).toBe('auswertung');
  });

  it('ohne App des Kunden: nur mit Ersatz nach Wissen (Personen ohne Admin-Recht), sonst nichts', () => {
    expect(pickStartApp(null, [wissen], [wissen])?.slug).toBe('wissen');
    // Instance admins: no replacement — they see the start screen with the ways to the first own app.
    expect(pickStartApp(null, [wissen])).toBeUndefined();
  });
});
