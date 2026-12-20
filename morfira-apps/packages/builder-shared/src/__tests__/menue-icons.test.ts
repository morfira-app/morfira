import { describe, it, expect } from 'vitest';
import {
  imMenue,
  menueIconSchluessel,
  menueSeitenOhneIcon,
  type MenueSeite,
} from '../menue-icons.js';

/**
 * ADR 0480 — menu pages without an icon. Only the mixed menu is reported: the app menu keeps the
 * icon space free as soon as one page carries an icon, and a page without one shows a gap there. The
 * shapes come from the Elektro bundle (app 476): five pages with an icon, seven without, one hidden
 * page `angebot-pruefen` without an icon.
 */

const seite = (slug: string, meta: MenueSeite['meta'] = {}): MenueSeite => ({
  slug,
  meta: { title: slug.toUpperCase(), ...meta },
});

describe('menueSeitenOhneIcon (ADR 0480)', () => {
  it('meldet im gemischten Menü jede Menü-Seite ohne Icon', () => {
    const befunde = menueSeitenOhneIcon([
      seite('start', { icon: 'boxicons:bx-home' }),
      seite('stundenzettel'),
      seite('rechnungen', { icon: '' }),
    ]);
    expect(befunde).toEqual([
      { slug: 'stundenzettel', title: 'STUNDENZETTEL' },
      { slug: 'rechnungen', title: 'RECHNUNGEN' },
    ]);
  });

  it('meldet nichts, wenn jede Menü-Seite ein Icon trägt', () => {
    expect(
      menueSeitenOhneIcon([
        seite('start', { icon: 'boxicons:bx-home' }),
        seite('kunden', { icon: 'boxicons:bx-group' }),
      ])
    ).toEqual([]);
  });

  it('meldet nichts, wenn keine Seite ein Icon trägt — das Menü steht einheitlich ohne', () => {
    expect(menueSeitenOhneIcon([seite('start'), seite('kunden'), seite('auftraege')])).toEqual([]);
  });

  it('zählt Seiten ohne Menüeintrag nicht — weder als Befund noch als Auslöser', () => {
    // Elektro: `angebot-pruefen` is hidden and has no icon — no finding.
    expect(
      menueSeitenOhneIcon([
        seite('start', { icon: 'boxicons:bx-home' }),
        seite('angebot-pruefen', { showInMenu: false }),
      ])
    ).toEqual([]);
    // An icon only on a hidden page does not make the menu mixed.
    expect(
      menueSeitenOhneIcon([
        seite('detail', { showInMenu: false, icon: 'boxicons:bx-detail' }),
        seite('start'),
        seite('kunden'),
      ])
    ).toEqual([]);
  });

  it('nimmt `showInMenu: true` und fehlend gleich (pagemetaSchema)', () => {
    expect(imMenue(seite('a'))).toBe(true);
    expect(imMenue(seite('a', { showInMenu: true }))).toBe(true);
    expect(imMenue(seite('a', { showInMenu: false }))).toBe(false);
    expect(imMenue({ slug: 'a', meta: null })).toBe(true);
  });

  it('meldet ein unbekanntes Icon wie ein fehlendes, mit dem Namen', () => {
    const befunde = menueSeitenOhneIcon([
      seite('start', { icon: 'boxicons:bx-home' }),
      seite('kunden', { icon: 'boxicons:bx-kunde' }),
    ]);
    expect(befunde).toEqual([{ slug: 'kunden', title: 'KUNDEN', icon: 'boxicons:bx-kunde' }]);
    expect(menueIconSchluessel(befunde[0]!)).toBe('problems.menuPageUnknownIcon');
  });

  it('löst schon mit einem unbekannten Icon aus — das Menü hält den Platz auch dafür frei', () => {
    const befunde = menueSeitenOhneIcon([seite('start', { icon: 'bx-home' }), seite('kunden')]);
    expect(befunde.map((b) => b.slug)).toEqual(['start', 'kunden']);
    expect(befunde.map(menueIconSchluessel)).toEqual([
      'problems.menuPageUnknownIcon',
      'problems.menuPageWithoutIcon',
    ]);
  });

  it('nimmt den Slug, wenn die Seite keinen Titel hat', () => {
    expect(
      menueSeitenOhneIcon([
        { slug: 'start', meta: { icon: 'boxicons:bx-home' } },
        { slug: 'ohne-titel', meta: null },
      ])
    ).toEqual([{ slug: 'ohne-titel', title: 'ohne-titel' }]);
  });
});
