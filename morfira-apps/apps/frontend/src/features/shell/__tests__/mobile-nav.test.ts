// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LEISTEN_TRENNER,
  LEISTEN_TRENNER_OBEN,
  einstiegsZeileClass,
  menueFussClass,
  kopfTitelClass,
  moreToolsClass,
  navColumnClass,
  switcherWrapClass,
} from '../mobile-nav.js';
import { auswahlTextKey } from '../AppSwitcherModes.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const quelle = (datei: string) => readFileSync(resolve(HERE, '..', datei), 'utf8');

/** ADR 0191 — on the phone the width belongs to the page, not to the menu. */
describe('navColumnClass', () => {
  it('ist unterhalb von md ausgeblendet und ab md da', () => {
    const zu = navColumnClass(false).split(' ');
    expect(zu).toContain('hidden');
    expect(zu).toContain('md:flex');
  });

  it('klappt als Overlay auf, ohne den Inhalt zu verschieben', () => {
    const offen = navColumnClass(true).split(' ');
    expect(offen).toEqual(expect.arrayContaining(['flex', 'fixed', 'inset-y-0', 'left-0']));
    // From md on the column is back in the flow — an open overlay must not change the desktop.
    // `relative` instead of `static` (ADR 0541): in the flow as before, but a reference for the texture.
    expect(offen).toContain('md:relative');
    expect(offen).not.toContain('md:static');
  });

  it('die App-Leiste folgt demselben Schalter', () => {
    expect(switcherWrapClass(false).split(' ')).toEqual(['hidden', 'md:flex']);
    expect(switcherWrapClass(true)).toContain('md:static');
  });
});

describe('moreToolsClass (ADR 0194)', () => {
  it('versteckt die Werkzeuge auf dem Telefon, bis „Mehr" sie öffnet', () => {
    expect(moreToolsClass(false).split(' ')).toEqual(['hidden', 'md:contents']);
    const offen = moreToolsClass(true).split(' ');
    expect(offen).toEqual(expect.arrayContaining(['absolute', 'flex', 'flex-wrap']));
  });

  it('ab md steht die Leiste in beiden Zuständen in der Reihe wie bisher', () => {
    expect(moreToolsClass(false)).toContain('md:contents');
    expect(moreToolsClass(true)).toContain('md:contents');
  });
});

describe('einstiegsZeileClass (ADR 0453, 0472)', () => {
  it('in `dropdown`/`none` steht der feste Einstieg immer in der Menüspalte', () => {
    expect(einstiegsZeileClass('immer').split(' ')).not.toContain('md:hidden');
  });

  it('in `tabs` nur im Overlay des Telefons — darüber ist er erster Reiter der Kopfzeile', () => {
    expect(einstiegsZeileClass('telefon').split(' ')).toContain('md:hidden');
  });
});

describe('menueFussClass — Wissen und Instanz am Fuß der Menüspalte (ADR 0472)', () => {
  it('ohne beides kein Fuß — keine leere Linie', () => {
    expect(menueFussClass(null, false)).toBeNull();
  });
  it('steht unten (mt-auto) und durch eine Linie abgesetzt', () => {
    const k = menueFussClass('immer', true)!.split(' ');
    expect(k).toContain('mt-auto');
    expect(k).toContain('border-t');
    expect(k).not.toContain('md:hidden');
  });
  it('nur die Telefon-Zeile (Modus `tabs`, keine Instanz-Ebene): ab md verschwindet der Fuß', () => {
    expect(menueFussClass('telefon', false)!.split(' ')).toContain('md:hidden');
    expect(menueFussClass('telefon', true)!.split(' ')).not.toContain('md:hidden');
    expect(menueFussClass(null, true)!.split(' ')).not.toContain('md:hidden');
  });
});

describe('Kopfzeile im Modus tabs', () => {
  it('ab md entfällt der App-Name — die App steht daneben als markierter Reiter', () => {
    expect(kopfTitelClass(true).split(' ')).toEqual(['truncate', 'md:hidden']);
  });
  it('auf dem Telefon (Reiter im Overlay) und ohne offene App bleibt er', () => {
    expect(kopfTitelClass(false).split(' ')).not.toContain('md:hidden');
  });
  it('die Shell fragt den Modus und die offene App', () => {
    expect(quelle('AppShell.tsx')).toMatch(
      /kopfTitelClass\(switcherMode === 'tabs' && currentApp !== undefined\)/
    );
  });
});

describe('Trennlinien der App-Leiste (ADR 0453 Phase 5, ADR 0472)', () => {
  it('sind in beiden Schemata eine Stufe heller als die Leiste — nicht mehr white/10', () => {
    expect(LEISTEN_TRENNER).toContain('border-b');
    expect(LEISTEN_TRENNER_OBEN).toContain('border-t');
    for (const linie of [LEISTEN_TRENNER, LEISTEN_TRENNER_OBEN]) {
      expect(linie).not.toMatch(/white\/10/);
      // Since ADR 0537 a role of the shell (light gray-600, dark gray-700 — as before).
      expect(linie).toMatch(/border-shell-kante/);
    }
  });
  it('beide Leisten: Linie unter der Marke, über dem Fuß nur, wenn darüber Apps stehen', () => {
    const src = quelle('AppSwitcherModes.tsx');
    expect(src.match(/h-12[^`]*\$\{LEISTEN_TRENNER\}/g)).toHaveLength(2);
    expect(src.match(/apps\.length > 0 \? LEISTEN_TRENNER_OBEN : ''/g)).toHaveLength(2);
    expect(src).not.toMatch(/border-white\/10/);
  });
});

describe('Auswahlfeld im Modus dropdown (Phase 5)', () => {
  it('in einem Bestandteil mit festem Einstieg: „App wechseln“ statt „App wählen“', () => {
    expect(auswahlTextKey('wissen')).toBe('appSwitcher.wechseln');
  });
  it('ohne offene App (Instanz-Ebene): „App wählen“', () => {
    expect(auswahlTextKey(undefined)).toBe('appSwitcher.choose');
  });
  it('kein graues Quadrat als Platzhalter-Kachel', () => {
    expect(quelle('AppSwitcherModes.tsx')).not.toMatch(/rounded-lg bg-gray-600/);
  });
});
