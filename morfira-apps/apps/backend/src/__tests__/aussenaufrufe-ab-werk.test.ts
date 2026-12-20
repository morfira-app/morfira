import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { config } from '../config.js';
import { checkForUpdate, feedAbgeschaltet } from '../services/ops/update-check.js';
import {
  MITGELIEFERTE_OCR_SPRACHEN,
  mitgelieferteSprachdaten,
} from '../services/ai/document-extract.js';

/**
 * What Morfira sends outward out of the box (release review 2026-12, B9).
 *
 * - Every external address fixed in the source text is known and classified. If one is added,
 *   the guard turns red — then it belongs in the list **and** in the README section “Was nach außen
 *   geht” (what goes outward). Core keeps the same list (`tests/test_aussenaufrufe_ab_werk.py`).
 * - `UPDATE_FEED_URL=off` turns the update check off: no request goes out.
 * - The text recognition's language data for German and English comes from the package, not from the CDN.
 */

const SRC = resolve(import.meta.dirname, '..');

/** Host → what for. “Out of the box” means: called without configuration. */
const BEKANNTE_HOSTS: Record<string, string> = {
  'api.github.com': 'ab Werk: Update-Prüfung (abschaltbar mit UPDATE_FEED_URL=off)',
  'core-backend': 'im Bündel: Morfira Core',
  'apps-backend': 'im Bündel: dieses Backend',
  backend: 'im Bündel: Solver-Dienst (Beispieladresse im Kommentar)',
  localhost: 'auf diesem Rechner: Entwicklung und Betriebs-Check',
  '10.x': 'Beispiel in einer Meldung (privates Netz)',
  h: 'Beispiel in einem Kommentar',
};

const ADRESSE = /['"`]https?:\/\/([A-Za-z0-9.-]+)/g;

function quelldateien(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : quelldateien(pfad);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [pfad] : [];
  });
}

function hostsImQuelltext(): Map<string, string[]> {
  const gefunden = new Map<string, string[]>();
  for (const datei of quelldateien(SRC)) {
    for (const m of readFileSync(datei, 'utf8').matchAll(ADRESSE)) {
      const host = m[1]!;
      gefunden.set(host, [...(gefunden.get(host) ?? []), relative(SRC, datei)]);
    }
  }
  return gefunden;
}

describe('Feste Außenadressen', () => {
  it('jede ist bekannt und eingeordnet', () => {
    const neu = [...hostsImQuelltext()].filter(([h]) => !(h in BEKANNTE_HOSTS));
    expect(neu, 'neue Außenadresse: einordnen und im README nennen').toEqual([]);
  });

  it('die Liste hat keine toten Einträge', () => {
    const da = hostsImQuelltext();
    expect(Object.keys(BEKANNTE_HOSTS).filter((h) => !da.has(h))).toEqual([]);
  });

  it('ab Werk geht nur die Update-Prüfung nach außen', () => {
    const abWerk = Object.entries(BEKANNTE_HOSTS).filter(([, w]) => w.startsWith('ab Werk'));
    expect(abWerk.map(([h]) => h)).toEqual(['api.github.com']);
  });
});

describe('Update-Quelle ab Werk', () => {
  /** The public repo (decision proposal D5): an organization, not a personal account. */
  const VORGABE = 'https://api.github.com/repos/morfira-app/morfira/releases/latest';

  it('Apps und Core fragen dieselbe Quelle — die des öffentlichen Repos', () => {
    const apps = readFileSync(join(SRC, 'config.ts'), 'utf8');
    const core = readFileSync(
      resolve(SRC, '../../../../morfira-core/backend/app/core/config.py'),
      'utf8'
    );
    expect(apps).toContain(`default('${VORGABE}')`);
    expect(core).toContain(`update_feed_url: str = "${VORGABE}"`);
  });
});

describe('Update-Prüfung abschaltbar', () => {
  const vorher = config.updateFeedUrl;
  afterEach(() => {
    (config as { updateFeedUrl: string }).updateFeedUrl = vorher;
    vi.unstubAllGlobals();
  });

  it('„off“ in jeder Schreibweise schaltet ab', () => {
    expect(feedAbgeschaltet('off')).toBe(true);
    expect(feedAbgeschaltet(' OFF ')).toBe(true);
    expect(feedAbgeschaltet('https://feed.test')).toBe(false);
  });

  it('abgeschaltet geht keine Anfrage hinaus', async () => {
    const abruf = vi.fn();
    vi.stubGlobal('fetch', abruf);
    (config as { updateFeedUrl: string }).updateFeedUrl = 'off';
    const u = await checkForUpdate();
    expect(abruf).not.toHaveBeenCalled();
    expect(u).toMatchObject({ disabled: true, feedError: null, updateAvailable: false });
  });

  it('sonst wird gefragt', async () => {
    const abruf = vi.fn(async () => new Response(JSON.stringify({ tag_name: 'v9.9.9' })));
    vi.stubGlobal('fetch', abruf);
    (config as { updateFeedUrl: string }).updateFeedUrl = 'https://feed.test/latest';
    const u = await checkForUpdate();
    expect(abruf).toHaveBeenCalledTimes(1);
    expect(u.disabled).toBe(false);
  });
});

describe('Sprachdaten der Texterkennung', () => {
  it('Deutsch und Englisch liegen bei', async () => {
    expect([...MITGELIEFERTE_OCR_SPRACHEN]).toEqual(['deu', 'eng']);
    const dir = await mitgelieferteSprachdaten(['deu', 'eng']);
    expect(dir).not.toBeNull();
    for (const lang of MITGELIEFERTE_OCR_SPRACHEN) {
      const datei = join(dir!, `${lang}.traineddata.gz`);
      expect(existsSync(datei)).toBe(true);
      expect(statSync(datei).size).toBeGreaterThan(1_000_000);
    }
  });

  it('eine andere Sprache geht weiter über das CDN (kein Pfad)', async () => {
    expect(await mitgelieferteSprachdaten(['deu', 'fra'])).toBeNull();
  });
});
