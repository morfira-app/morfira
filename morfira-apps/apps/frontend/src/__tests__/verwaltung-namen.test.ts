// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bestandteilOrteDesEintrags } from '@morfira/zod-schemas';

import { BETRIEB_REITER_TITEL } from '../features/admin/betrieb-gliederung.js';
import { KI_MODELLE_REITER } from '../features/admin/ki-modelle-gliederung.js';

/**
 * **Names and jump targets of the administration** (ADR 0461).
 *
 * - **E9, German and descriptive:** “Läufe” (runs) instead of “Monitoring”, “Sicherungen” (backups) instead of “Backups”,
 *   “SQL-Konsole” instead of “Diagnose”, “Dateien” (files) instead of “Ressourcen”, “KI-Modelle” instead of “LLM” — as
 *   tab name in de/en and in every text that names the way there (“Verbindungen → LLM”). English
 *   in meaning; “Backups” stays there, it is the English word for Sicherungen.
 * - **Every jump to `Betrieb` names a tab that exists** — in the frontend, backend
 *   (“Beheben” (fix) of the operations check, setup), e2e specs and stack check. Since “Betrieb” (operations)
 *   has been outlined, a dead tab would be a silent jump to the operations check.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = resolve(HERE, '..');
const BACKEND = resolve(HERE, '../../../backend/src');
const E2E = resolve(HERE, '../../../../e2e');
const VALIDATION = resolve(HERE, '../../../../../validation/playwright/specs');
const LOCALES = join(FRONTEND, 'locales');
const BUENDEL = resolve(HERE, '../../../../bundles/core-console/core-console.json');

function quellen(dir: string, treffer: string[] = []): string[] {
  if (!existsSync(dir)) return treffer;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === '__tests__' || e === 'node_modules') continue;
      quellen(p, treffer);
    } else if (/\.(ts|tsx)$/.test(e) && !/\.test\.tsx?$/.test(e)) treffer.push(p);
  }
  return treffer;
}

type Texte = Record<string, unknown>;
const locale = (l: string) => JSON.parse(readFileSync(join(LOCALES, `${l}.json`), 'utf8')) as Texte;
const text = (t: Texte, pfad: string): unknown =>
  pfad.split('.').reduce<unknown>((o, k) => (o as Texte | undefined)?.[k], t);

describe('Namen nach E9 (ADR 0461)', () => {
  const NAMEN: Array<[string, string, string]> = [
    ['monitoring.title', 'Läufe', 'Runs'],
    ['backup.title', 'Sicherungen', 'Backups'],
    ['dbConsole.tabTitle', 'SQL-Konsole', 'SQL console'],
    ['resources.title', 'Dateien', 'Files'],
    ['ai.title', 'KI-Modelle', 'AI models'],
  ];

  it.each(NAMEN)('%s heißt „%s“ / „%s“', (schluessel, de, en) => {
    expect(text(locale('de'), schluessel)).toBe(de);
    expect(text(locale('en'), schluessel)).toBe(en);
  });

  it('die Reiter von „Betrieb“ tragen genau diese Schlüssel', () => {
    expect(BETRIEB_REITER_TITEL.monitoring).toBe('monitoring.title');
    expect(BETRIEB_REITER_TITEL.backups).toBe('backup.title');
    expect(BETRIEB_REITER_TITEL.diagnose).toBe('dbConsole.tabTitle');
  });

  it('kein Text nennt den alten Weg — Oberfläche (de/en) und Meldungen des Servers', () => {
    // The way as text — everywhere, also in server messages and comments.
    const WEG = [
      /(Verbindungen|Connections)\s*[→›>]\s*LLM\b/,
      /(Betrieb|Operations)\s*[→›>]\s*(Monitoring|Backups|Diagnose|Diagnostics)\b/,
      /(Daten|Data)\s*[→›>]\s*(Ressourcen|Resources)\b/,
      /Reiter „(LLM|Monitoring|Backups|Diagnose|Ressourcen)“/,
    ];
    // The tab as a place in the interface (“im Monitoring öffnen” (open in monitoring)) — only in the texts (de/en).
    const ORT = [/\bim Monitoring\b/, /\bin monitoring\b/];
    const funde: string[] = [];
    const texte = [join(LOCALES, 'de.json'), join(LOCALES, 'en.json')];
    const dateien = [
      ...texte,
      ...quellen(join(FRONTEND, 'features')),
      ...quellen(join(BACKEND, 'services')),
      ...quellen(join(BACKEND, 'routes')),
    ];
    for (const datei of dateien) {
      const muster = texte.includes(datei) ? [...WEG, ...ORT] : WEG;
      readFileSync(datei, 'utf8')
        .split('\n')
        .forEach((zeile, i) => {
          if (muster.some((re) => re.test(zeile))) {
            funde.push(`${relative(resolve(HERE, '../../..'), datei)}:${i + 1}`);
          }
        });
    }
    expect(funde).toEqual([]);
  });

  it('kein Text nennt einen Ort von vor ADR 0462 — „Modelle & Kosten“, die KI-Modelle unter „Verbindungen“, Seiten, die umbenannt sind', () => {
    // As a way (with “›” or “→”) — mentioning the former name in comments stays allowed.
    const WEG_0462 = [
      /(KI & Wissen|AI & knowledge)\s*›\s*(Modelle & Kosten|Models & costs)/,
      /(Modelle & Kosten|Models & costs)\s*›/,
      // The instance's old way (with an arrow); “Diese App › Verbindungen › KI-Modelle” still applies.
      /(Verbindungen|Connections)\s*→\s*(KI-Modelle|AI models)/,
      // References in the bundle to pages that were renamed or moved.
      /Seite \*?(Modelle|Setups|Budgets)\*?[.\s"“]/,
    ];
    const funde: string[] = [];
    const dateien = [
      join(LOCALES, 'de.json'),
      join(LOCALES, 'en.json'),
      BUENDEL,
      ...quellen(join(FRONTEND, 'features')),
      ...quellen(join(BACKEND, 'services')),
      ...quellen(join(BACKEND, 'routes')),
      ...quellen(join(BACKEND, 'middleware')),
    ];
    for (const datei of dateien) {
      readFileSync(datei, 'utf8')
        .split('\n')
        .forEach((zeile, i) => {
          if (WEG_0462.some((re) => re.test(zeile))) {
            funde.push(`${relative(resolve(HERE, '../../..'), datei)}:${i + 1}`);
          }
        });
    }
    expect(funde).toEqual([]);
  });
});

/**
 * **Jumps to “KI-Modelle” and “Verbindungen” of the instance** (ADR 0462): Since the cross-app
 * LLM connections moved, `/admin-global/connections?tab=llm` would be a jump via the alias
 * and a typo in `ai-models?tab=…` a silent jump to the first tab. Every jump in the
 * source text (frontend, backend, e2e, stack check) therefore names a tab that exists.
 */
describe('Sprünge nach „KI-Modelle“ und „Verbindungen“ nennen einen Reiter, den es gibt (ADR 0462)', () => {
  const GUELTIG: Record<string, ReadonlySet<string>> = {
    'ai-models': new Set(KI_MODELLE_REITER),
    // `AdminConnectionsPage global` — checked rendered in `ki-modelle.test.tsx`.
    connections: new Set(['data-sources', 'secrets']),
  };
  const verweise: Array<{ ort: string; eintrag: string; tab: string }> = [];
  const dateien = [
    ...quellen(FRONTEND),
    ...quellen(BACKEND),
    ...quellen(E2E),
    ...quellen(VALIDATION),
  ];
  for (const datei of dateien) {
    const quelle = readFileSync(datei, 'utf8');
    for (const eintrag of Object.keys(GUELTIG)) {
      const MUSTER = [
        new RegExp(`/admin-global/${eintrag}\\?tab=([\\w-]+)`, 'g'),
        new RegExp(
          `['"\`]/admin-global/${eintrag}['"\`][\\s\\S]{0,120}?\\btab(?::\\s*|=)['"]?([\\w-]+)`,
          'g'
        ),
      ];
      for (const re of MUSTER) {
        for (const m of quelle.matchAll(re)) {
          verweise.push({
            ort: relative(resolve(HERE, '../../../..'), datei),
            eintrag,
            tab: m[1] ?? '',
          });
        }
      }
    }
  }

  it('findet die Verweise (sonst prüft der Wächter nichts)', () => {
    expect(verweise.filter((v) => v.eintrag === 'ai-models').length).toBeGreaterThanOrEqual(2);
    expect(verweise.filter((v) => v.eintrag === 'connections').length).toBeGreaterThanOrEqual(2);
    const orte = new Set(verweise.map((v) => v.ort));
    expect([...orte].some((o) => o.includes('section-parts.tsx'))).toBe(true);
    expect([...orte].some((o) => o.includes('validation/playwright/'))).toBe(true);
    expect([...orte].some((o) => o.includes('betriebs-check/'))).toBe(true);
  });

  it('jeder genannte Reiter steht in seinem Eintrag', () => {
    expect(verweise.filter((v) => !GUELTIG[v.eintrag]!.has(v.tab))).toEqual([]);
  });
});

describe('Sprünge nach „Betrieb“ nennen einen Reiter, den es gibt (ADR 0461)', () => {
  const gueltig = new Set([
    ...Object.keys(BETRIEB_REITER_TITEL),
    ...bestandteilOrteDesEintrags('operations').map((o) => o.reiter),
  ]);
  const MUSTER = [
    // `/admin-global/operations?tab=backups`
    /\/admin-global\/operations\?tab=([\w-]+)/g,
    // `to: '/admin-global/operations', search: { tab: 'monitoring' … }`, `href: '/admin-global/operations', tab: 'setup'`
    /['"`]\/admin-global\/operations['"`][\s\S]{0,160}?\btab(?::\s*|=)['"]?([\w-]+)/g,
    // Betriebs-Check: `{ href: OPERATIONS, tab: 'ops' }`
    /href:\s*OPERATIONS,\s*tab:\s*'([\w-]+)'/g,
  ];
  const dateien = [
    ...quellen(FRONTEND),
    ...quellen(BACKEND),
    ...quellen(E2E),
    ...quellen(VALIDATION),
  ];
  const verweise: Array<{ ort: string; tab: string }> = [];
  for (const datei of dateien) {
    const quelle = readFileSync(datei, 'utf8');
    for (const re of MUSTER) {
      for (const m of quelle.matchAll(re)) {
        verweise.push({ ort: relative(resolve(HERE, '../../../..'), datei), tab: m[1] ?? '' });
      }
    }
  }

  it('findet die Verweise (sonst prüft der Wächter nichts)', () => {
    expect(verweise.length).toBeGreaterThanOrEqual(15);
    const orte = new Set(verweise.map((v) => v.ort));
    expect([...orte].some((o) => o.includes('betriebs-check/pruefungen.ts'))).toBe(true);
    expect([...orte].some((o) => o.startsWith('e2e/'))).toBe(true);
  });

  it('jeder genannte Reiter steht in „Betrieb“', () => {
    expect(verweise.filter((v) => !gueltig.has(v.tab))).toEqual([]);
  });
});
