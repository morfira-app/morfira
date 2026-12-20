import { describe, it, expect } from 'vitest';
import { blickPosition, type AnkerRect } from '../features/diagnose/blick-position.js';

/**
 * Guard for ADR 0142, sharpened after the **acceptance in the browser**.
 *
 * The element view hung on `absolute bottom-full` — always above its gear. On a real
 * page that put it above the top window edge for **all three** elements (y = −156,
 * −182, −88); the buttons *Details laden* and *Probelauf* were unreachable. The existing
 * guards could not see that: they check Tailwind classes and pure functions, not
 * geometry in a real window.
 *
 * The lesson is in the design: the calculation is now **pure** and thus testable — and this
 * test pins down exactly the cases that went wrong in the browser.
 */

const FENSTER = { width: 1600, height: 1000 };
/** The diagnostics drawer takes 42 vh — below it there is no room. */
const PANEL = 420;
const MASSE = { width: 320, height: 300 };

const anker = (top: number, height = 20, right = 1200): AnkerRect => ({
  top,
  bottom: top + height,
  left: right - 20,
  right,
});

describe('der Blick bleibt im sichtbaren Band', () => {
  it('öffnet nach unten, wenn dort Platz ist — dort verdeckt er nichts', () => {
    const p = blickPosition(anker(100), FENSTER, MASSE, PANEL);
    expect(p.top).toBeGreaterThan(120);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(FENSTER.height - PANEL);
  });

  it('rutscht nie über die obere Kante — der Fall aus der Abnahme', () => {
    // An element at the very top: before, the view sat at y = −156.
    const p = blickPosition(anker(60), FENSTER, MASSE, PANEL);
    expect(p.top).toBeGreaterThanOrEqual(0);
  });

  it('rutscht nie hinter die Schublade', () => {
    // An element just above the panel: there would be no room downward.
    const p = blickPosition(anker(540), FENSTER, MASSE, PANEL);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(FENSTER.height - PANEL);
    expect(p.top).toBeGreaterThanOrEqual(0);
  });

  it('bleibt auch in einem niedrigen Fenster ganz sichtbar', () => {
    for (const hoehe of [600, 760, 900, 1080, 1440]) {
      const p = blickPosition(anker(hoehe / 3), { width: 1280, height: hoehe }, MASSE, hoehe * 0.42);
      expect(p.top, `Fensterhöhe ${hoehe}`).toBeGreaterThanOrEqual(0);
      expect(p.top + p.maxHeight, `Fensterhöhe ${hoehe}`).toBeLessThanOrEqual(hoehe);
    }
  });

  it('hält eine Mindesthöhe, statt zu einem Strich zu werden', () => {
    const p = blickPosition(anker(500), { width: 1280, height: 620 }, MASSE, 260);
    expect(p.maxHeight).toBeGreaterThanOrEqual(120);
  });
});

describe('der Blick bleibt in der Breite im Fenster', () => {
  it('richtet sich rechtsbündig am Zahnrad aus', () => {
    const p = blickPosition(anker(300, 20, 1200), FENSTER, MASSE, PANEL);
    expect(p.left).toBe(1200 - MASSE.width);
  });

  it('läuft am linken Rand nicht hinaus', () => {
    const p = blickPosition(anker(300, 20, 60), FENSTER, MASSE, PANEL);
    expect(p.left).toBeGreaterThanOrEqual(0);
  });

  it('läuft am rechten Rand nicht hinaus', () => {
    const p = blickPosition(anker(300, 20, 1598), FENSTER, MASSE, PANEL);
    expect(p.left + MASSE.width).toBeLessThanOrEqual(FENSTER.width);
  });

  it('bleibt auch in einem schmalen Fenster drin', () => {
    const p = blickPosition(anker(200, 20, 300), { width: 360, height: 800 }, MASSE, 336);
    expect(p.left).toBeGreaterThanOrEqual(0);
    expect(p.left + MASSE.width).toBeLessThanOrEqual(360);
  });
});
