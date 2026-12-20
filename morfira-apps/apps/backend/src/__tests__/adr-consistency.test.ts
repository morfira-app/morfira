import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

import { ADR_VERZEICHNIS, CLAUDE_MD_PFAD, OEFFENTLICHER_STAND } from './helpers/oeffentlicher-stand.js';

/**
 * Guard for the ADR conventions (CLAUDE.md “Dokumentationsstruktur” (documentation structure)): ADR numbers are unique
 * and permanent, every decision has its one-line principle + link in the KAD list, and the
 * highest number kept there is correct. Exactly this drift has already happened (2026-07-01: `0040`
 * was assigned twice by two parallel pieces of work and went unnoticed) — this test turns
 * the convention into a gate instead of a mere intention.
 */
// In the published state ADRs and CLAUDE.md are missing — then both blocks below skip themselves.
const ADR_DIR = ADR_VERZEICHNIS;
const CLAUDE_MD = OEFFENTLICHER_STAND ? '' : readFileSync(CLAUDE_MD_PFAD, 'utf8');

const adrFiles = OEFFENTLICHER_STAND
  ? []
  : readdirSync(ADR_DIR)
      .filter((f) => /^\d{4}-.+\.md$/.test(f))
      .sort();

/**
 * First number that must carry the section “Agent und Aufsicht” (agent and oversight) (ADR 0419). Older ADRs stay
 * as they are; the threshold must never be above the next free number (own test below).
 */
const PFLICHT_AB = 419;

/** A section that only pretends to answer. */
const PLATZHALTER = /^(?:[-–—.…]+|tbd|todo|offen|n\/a|folgt)$/i;

/** The text under `## Agent und Aufsicht` up to the next second-level heading — `null` if it is missing. */
function agentUndAufsicht(adr: string): string | null {
  const m = adr.match(/^## Agent und Aufsicht[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  return m ? (m[1] ?? '').trim() : null;
}

/** Does the section answer the question — at least one sentence, no placeholder? */
function beantwortet(adr: string): boolean {
  const abschnitt = agentUndAufsicht(adr);
  if (abschnitt === null || PLATZHALTER.test(abschnitt)) return false;
  return abschnitt.replace(/\s+/g, ' ').length >= 40;
}

describe.skipIf(OEFFENTLICHER_STAND)('ADR-Konsistenz (docs/adr/ ↔ CLAUDE.md)', () => {
  it('findet ADR-Dateien (Pfad-Annahme des Tests intakt)', () => {
    expect(adrFiles.length).toBeGreaterThan(0);
  });

  it('vergibt jede ADR-Nummer genau einmal (Kollisions-Fänger)', () => {
    const nums = adrFiles.map((f) => f.slice(0, 4));
    const dupes = [...new Set(nums.filter((n, i) => nums.indexOf(n) !== i))];
    expect(dupes, `doppelt vergebene ADR-Nummern: ${dupes.join(', ')}`).toEqual([]);
  });

  it('verlinkt jede ADR-Datei in der CLAUDE.md-KAD-Liste', () => {
    const missing = adrFiles.filter((f) => !CLAUDE_MD.includes(`docs/adr/${f}`));
    expect(missing, `ADRs ohne Einzeiler+Link in CLAUDE.md: ${missing.join(', ')}`).toEqual([]);
  });

  it('zeigt jeder docs/adr-Link in CLAUDE.md auf eine existierende Datei', () => {
    const linked = [...CLAUDE_MD.matchAll(/docs\/adr\/(\d{4}-[\w.-]+\.md)/g)].map(
      (m) => m[1] ?? ''
    );
    const dead = [...new Set(linked)].filter((f) => !adrFiles.includes(f));
    expect(dead, `tote ADR-Links in CLAUDE.md: ${dead.join(', ')}`).toEqual([]);
  });

  it('hält die Angabe „Aktuell höchste Nummer" in CLAUDE.md aktuell', () => {
    const max = adrFiles
      .map((f) => f.slice(0, 4))
      .sort()
      .at(-1);
    const documented = CLAUDE_MD.match(/höchste Nummer: `(\d{4})`/)?.[1];
    expect(
      documented,
      'CLAUDE.md nennt keine Angabe „Aktuell höchste Nummer: `NNNN`"'
    ).toBeDefined();
    expect(documented).toBe(max);
  });
});

/**
 * Guard for ADR 0419: every new decision says how an agent uses it and who oversees it. Without the
 * question, things that work only through the UI (start a workflow, approvals, reports, history)
 * arose unnoticed.
 */
describe.skipIf(OEFFENTLICHER_STAND)('ADR-Abschnitt „Agent und Aufsicht“ (ADR 0419)', () => {
  const kopf = '# ADR 9999: Beispiel\n\n## Kontext\n\nText.\n\n';

  it('erkennt eine Antwort — auch als letzten Abschnitt und mit Verneinung', () => {
    expect(
      beantwortet(
        `${kopf}## Agent und Aufsicht\n\nKein Agentenweg, weil es eine reine Betriebsentscheidung ist.\n\n## Folgen\n\n-\n`
      )
    ).toBe(true);
    expect(
      beantwortet(
        `${kopf}## Agent und Aufsicht\n\nÜber \`apps_run_action\`, Rücknahme über den Lauf.\n`
      )
    ).toBe(true);
  });

  it('weist fehlende, leere und Platzhalter-Abschnitte ab', () => {
    expect(beantwortet(`${kopf}## Folgen\n\nText.\n`)).toBe(false);
    expect(beantwortet(`${kopf}## Agent und Aufsicht\n\n## Folgen\n\nLanger Text danach.\n`)).toBe(
      false
    );
    expect(beantwortet(`${kopf}## Agent und Aufsicht\n\nTODO\n\n## Folgen\n`)).toBe(false);
    // A third-level heading of the same name is not the section.
    expect(beantwortet(`${kopf}### Agent und Aufsicht\n\n${'x'.repeat(80)}\n`)).toBe(false);
  });

  it('verlangt den Abschnitt in jedem ADR ab der Schwelle', () => {
    const pflichtig = adrFiles.filter((f) => Number(f.slice(0, 4)) >= PFLICHT_AB);
    // Without this assurance the test would stay empty and thus be green for no reason.
    expect(pflichtig.length).toBeGreaterThan(0);
    const ohne = pflichtig.filter((f) => !beantwortet(readFileSync(`${ADR_DIR}${f}`, 'utf8')));
    expect(
      ohne,
      `ADRs ohne beantworteten Abschnitt „## Agent und Aufsicht“: ${ohne.join(', ')} — ` +
        'wie nutzt ein Agent das, und wer beaufsichtigt es? „Kein Agentenweg, weil …“ genügt.'
    ).toEqual([]);
  });

  it('legt die Schwelle nie über die nächste freie Nummer', () => {
    const hoechste = Math.max(...adrFiles.map((f) => Number(f.slice(0, 4))));
    expect(PFLICHT_AB).toBeLessThanOrEqual(hoechste + 1);
  });
});
