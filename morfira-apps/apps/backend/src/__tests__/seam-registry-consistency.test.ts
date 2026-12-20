import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

import { OEFFENTLICHER_STAND } from './helpers/oeffentlicher-stand.js';

/**
 * Guard for the **seam registry** in CLAUDE.md (sister of `adr-consistency.test.ts`).
 *
 * The table calls itself the “single source of truth about all extension points”,
 * and the rule above it reads: *“Before a type is hard-wired anywhere, check whether
 * one of these seams is relevant.”* Whoever follows the instruction reads the table — if they do not find
 * a seam there, they may hard-wire, even though an extension point exists.
 *
 * That was exactly the case: `registerFormulaFunction` (ADR 0049) and `registerRetentionAction`
 * (ADR 0045) were only in the running text of the ADR list, not in the table. Both are real
 * seams — a new spreadsheet function or a new retention action is a
 * registry entry, not a core change.
 *
 * Not every `registerX` function is a seam: MCP tool registrations hang on the
 * MCP server construction and are not an extension point for use cases. They are listed below
 * as a justified exception.
 */

const REPO = resolve(process.cwd(), '..', '..');
const CLAUDE_MD = resolve(REPO, 'CLAUDE.md');

/**
 * Internal registration functions that are **not** a use-case seam — with a reason.
 * Whoever enters something here takes it out of the table obligation; that must be justified.
 */
const NOT_A_SEAM: Record<string, string> = {
  registerHelpTool: 'MCP-Werkzeug am Server-Objekt, kein Erweiterungspunkt für Anwendungsfälle',
  registerReadTools: 'dito — die vier Read-Tools der MCP-Brücke (ADR 0042)',
  registerActionTools: 'dito — die Aktions-Werkzeuge der MCP-Zugänge (ADR 0254)',
  registerViewTools: 'dito — die Ansichts-Werkzeuge des Agenten einer Person (ADR 0423)',
  registerBuildTools: 'dito — die Bau-Werkzeuge des Agenten eines Admins (ADR 0427)',
  registerReminderTool: 'dito — das Erinnerungs-Werkzeug des Assistenten im Auftrag (ADR 0571)',
  registerChoiceTool: 'dito — die Rückfrage mit festen Antworten im Auftrag (ADR 0580)',
  registerRoutineTool: 'dito — das Routinen-Werkzeug des Assistenten im Auftrag (ADR 0572)',
  registerContextReader:
    'Anmeldung **eines** Lesers auf den Seiten-Kontext (ADR 0141) — kein Erweiterungspunkt für ' +
    'Anwendungsfälle, sondern die Umkehrung eines Datenwegs: Der Provider meldet an, das ' +
    'Diagnose-Fenster liest. Ein zweiter Leser ersetzt den ersten, statt sich einzureihen.',
  registerPageInspect:
    'dito für den Seiten-Zustand des Diagnose-Fensters (ADR 0142) — genau ein Viewer ist offen.',
  registerDatensatzLeser:
    'dito für den offenen Datensatz (ADR 0557): Die offene Seite meldet an, die Leiste „Mein ' +
    'Assistent“ liest beim Absenden — genau eine Seite ist offen.',
  registerReportFonts:
    'Anmeldung der **einen** Berichtsschrift bei react-pdf (ADR 0318) — je Laufzeit einmal mit ihren ' +
    'Dateiquellen (Pfad im Backend, URL im Browser); kein Erweiterungspunkt, eine zweite Schrift ' +
    'wäre eine Entscheidung über das PDF/A des Berichts, kein Registry-Eintrag.',
  registerServerReportFonts: 'dito — die Backend-Seite mit den Pfaden ins Paket (ADR 0318).',
};

/** All exported `registerX` functions of the source tree. */
function registryFunctions(): string[] {
  const out = execSync(
    `grep -rhoE "export function (register[A-Za-z]+)" ` +
      `"${resolve(REPO, 'apps/backend/src')}" "${resolve(REPO, 'apps/frontend/src')}" ` +
      `"${resolve(REPO, 'packages')}" 2>/dev/null || true`,
    { encoding: 'utf8' }
  );
  const names = [...new Set(out.split('\n').map((l) => l.replace('export function ', '').trim()))];
  // `registeredX` (getter) is not a registration — the prefix match would otherwise pull it in.
  return names.filter((n) => n.startsWith('register') && !n.startsWith('registered')).sort();
}

/** The table block of the seam registry (ends at the first blank line after the rows). */
function seamTableText(): string {
  const md = readFileSync(CLAUDE_MD, 'utf8');
  const start = md.indexOf('| Erweiterungspunkt');
  expect(start, 'Seam-Tabelle in CLAUDE.md nicht gefunden').toBeGreaterThan(-1);
  const end = md.indexOf('\n\n', start);
  return md.slice(start, end === -1 ? undefined : end);
}

describe.skipIf(OEFFENTLICHER_STAND)('Seam-Register (CLAUDE.md) ↔ Code', () => {
  // Vitest also collects skipped blocks — it only reads if the file is there.
  const functions = registryFunctions();
  const table = OEFFENTLICHER_STAND ? '' : seamTableText();

  it('finds the registry functions at all (guards against a broken grep)', () => {
    expect(functions.length).toBeGreaterThan(10);
    expect(functions).toContain('registerElement');
  });

  it('lists every registry function in the seam table', () => {
    const missing = functions.filter((fn) => !(fn in NOT_A_SEAM) && !table.includes(fn));
    expect(
      missing,
      missing.length ? `nicht in der Seam-Tabelle: ${missing.join(', ')}` : ''
    ).toEqual([]);
  });

  it('keeps the exception list honest — every entry must still exist in the code', () => {
    const stale = Object.keys(NOT_A_SEAM).filter((fn) => !functions.includes(fn));
    expect(stale, stale.length ? `verwaiste Ausnahme: ${stale.join(', ')}` : '').toEqual([]);
  });

  it('names no registry in the table that the code does not have', () => {
    // Catches renames: the table must not point to a seam that no longer exists.
    const named = [...new Set([...table.matchAll(/`(register[A-Za-z]+)/g)].map((m) => m[1]!))];
    const ghosts = named.filter((fn) => !functions.includes(fn));
    expect(ghosts, ghosts.length ? `Tabelle nennt Unbekanntes: ${ghosts.join(', ')}` : '').toEqual(
      []
    );
  });
});
