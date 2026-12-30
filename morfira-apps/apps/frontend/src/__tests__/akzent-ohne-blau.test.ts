// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * GUARD for ADR 0475 (accent everywhere): no new fixed blue in the
 * page elements.
 *
 * An element that carries `blue-<step>` ignores the accent color of the app — in an
 * amber app there is then a blue button (gap P4). New elements take the accent
 * via `features/elements/akzent.ts` (`useAkzent`, `PRIMAER_KNOPF`) or the tokens
 * `--app-accent`/`--accent-contrast`/`--accent-text`.
 *
 * **Counting rule:** every `.ts`/`.tsx` file under `features/elements/` except tests whose text
 * contains `blue-<two or three digits>` — comments included, so that the rule needs no parser
 * and cannot be circumvented. (The plan said `.tsx`; `.ts` counts too, otherwise a new
 * color table in a `.ts` file would go unseen.)
 *
 * **The exception list may only shrink.** It is the existing state as of 2026-11-19 after AP 1.1. Whoever
 * converts a file to the accent removes it here (otherwise the second check fails); whoever creates a
 * new one with a fixed blue fails the first. The anchor `HOECHSTENS` pins the length —
 * adding a file would mean changing two lines, and that stands out in review.
 */

const ELEMENTE = resolve(process.cwd(), 'src/features/elements');
const BLAU = /\bblue-\d{2,3}\b/;

/**
 * Legacy protection of generation 1 in **one** place: for generation 1 the accent roles literally keep
 * the previous classes, so that an app without a choice stays pixel-identical (ADR 0474/0475).
 */
const BESTANDSSCHUTZ = ['akzent.ts'];

/**
 * Not yet converted (2026-11-19). AP 1.1 converted the building blocks that are visible in the demo
 * apps (button, form, link, table, tabs, switch, chart); these follow with their own packages
 * or when the occasion arises.
 */
const AUSNAHMEN = [
  'ai-chat/AiChatElement.tsx',
  'approval-inbox/ApprovalInboxElement.tsx',
  'calendar/CalendarElement.tsx',
  'council/CouncilElement.tsx',
  'graph/GraphElement.tsx',
  'input/FileUploadElement.tsx',
  'input/TransferListElement.tsx',
  'input/feld-stil.ts',
  'knowledge-context/KnowledgeContextElement.tsx',
  'knowledge-coverage/KnowledgeCoverageElement.tsx',
  'knowledge-interview/KnowledgeInterviewElement.tsx',
  'knowledge/KnowledgeElement.tsx',
  'note-editor/MarkdownPreview.tsx',
  'property-grid/PropertyGridElement.tsx',
  'record-history/RecordHistoryElement.tsx',
  'saved-views/SavedViewsElement.tsx',
  'search/SearchElement.tsx',
  'solver-input/SolverInputElement.tsx',
  'spreadsheet/SpreadsheetElement.tsx',
  'spreadsheet/sheet-format.ts',
  // The dropdown hangs on `<body>` via a portal, outside the wrapper with the app's tokens —
  // only the fallback value would apply there. Convert only once there is a portal target in the wrapper.
  'table/MultiSelectFilter.tsx',
  'table/CellSaveError.tsx',
  'table/EditableCell.tsx',
  'table/SearchableSelect.tsx',
  'table/row-format.ts',
  'task-list/TaskListElement.tsx',
  'tree/TreeElement.tsx',
  'wizard/WizardElement.tsx',
  'workflow-interaction/WorkflowInteractionElement.tsx',
  'workflow-status/WorkflowStatusElement.tsx',
  'workflow-trigger/WorkflowTriggerElement.tsx',
  'workflow/workflow-status-style.ts',
];

/** Drift anchor: the list may get shorter, never longer (52 before AP 1.1, 38 after it, 32 since BP29). */
const HOECHSTENS = 32;

function quelldateien(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) {
      if (name === '__tests__') continue;
      out.push(...quelldateien(pfad));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(relative(ELEMENTE, pfad).split('\\').join('/'));
    }
  }
  return out.sort();
}

const MIT_BLAU = quelldateien(ELEMENTE).filter((f) =>
  BLAU.test(readFileSync(join(ELEMENTE, f), 'utf-8'))
);

describe('Akzent überall — kein festes Blau in den Elementen (ADR 0475)', () => {
  it('findet überhaupt Dateien (die Zählregel greift)', () => {
    expect(MIT_BLAU.length).toBeGreaterThan(0);
    expect(MIT_BLAU).toContain('akzent.ts');
  });

  it('keine neue Datei mit festem Blau — Akzent über `akzent.ts` nehmen', () => {
    const neu = MIT_BLAU.filter((f) => !AUSNAHMEN.includes(f) && !BESTANDSSCHUTZ.includes(f));
    expect(neu, 'neues `blue-<Stufe>` in features/elements/').toEqual([]);
  });

  it('die Ausnahmeliste schrumpft mit — eine umgestellte Datei wird gestrichen', () => {
    const erledigt = AUSNAHMEN.filter((f) => !MIT_BLAU.includes(f));
    expect(erledigt, 'trägt kein Blau mehr — aus AUSNAHMEN streichen').toEqual([]);
  });

  it('kein Knopf mit eigenem Blau — auch nicht in den Ausnahmen (BP29)', () => {
    // A filled blue surface that darkens on hover is a primary button: role `knopf` of `akzent.ts`.
    const mitKnopf = MIT_BLAU.filter(
      (f) =>
        !BESTANDSSCHUTZ.includes(f) &&
        /\bhover:bg-blue-[5-8]00\b/.test(readFileSync(join(ELEMENTE, f), 'utf-8'))
    );
    expect(mitKnopf, 'fester blauer Knopf — `useAkzent()` mit Rolle `knopf` nehmen').toEqual([]);
  });

  it('die Ausnahmeliste wird nie länger', () => {
    expect(AUSNAHMEN.length).toBeLessThanOrEqual(HOECHSTENS);
    expect(new Set(AUSNAHMEN).size).toBe(AUSNAHMEN.length);
  });
});
