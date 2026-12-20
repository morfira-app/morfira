// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { shareTargetPath } from '../share-target.js';

/** ADR 0193 — what is shared from the phone reaches the page that has registered as a target. */
const ziel = { appSlug: 'notizen', appName: 'Wissen', pageSlug: 'teilen', title: 'Geteiltes' };

describe('shareTargetPath', () => {
  it('führt unter das Kürzel der App, nicht unter ein fest eingetragenes', () => {
    expect(shareTargetPath(ziel, '?text=Hallo')).toBe('/notizen/teilen?text=Hallo');
  });

  it('reicht nur title, text und url weiter — kodiert, mit Sonderzeichen heil', () => {
    const pfad = shareTargetPath(ziel, '?title=Q%26A&url=https%3A%2F%2Fa.de%2F%3Fx%3D1&fremd=1');
    const q = new URLSearchParams(pfad.split('?')[1]);
    expect(q.get('title')).toBe('Q&A');
    expect(q.get('url')).toBe('https://a.de/?x=1');
    expect(q.has('fremd')).toBe(false);
  });

  it('ohne Geteiltes bleibt die Adresse ohne Parameter', () => {
    expect(shareTargetPath(ziel, '')).toBe('/notizen/teilen');
  });
});
