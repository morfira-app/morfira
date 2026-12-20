// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { anwenderApps, festeEinstiege, kundenApps } from '../features/shared/anwender-apps.js';

/**
 * ADR 0452 and 0453 — **the lists
 * for users show no built-in part among the customer's apps, the lists of the Administration
 * include them, marked**.
 *
 * `/api/apps` stays complete (with `systemKey`): a good twenty places resolve the address's app from it
 * or offer it for selection (secrets, budgets, workflow targets, MCP accesses) —
 * a hard filter on the server would have made maintaining what remains of the app for the operator
 * unreachable (spike V1, open question on E9). So omission happens at the place of the list — with
 * **a separate decision per place**, because Knowledge is there for users, the Core administration is not:
 *
 * - `kundenApps` — between the customer's apps there is no built-in part (bar, switcher, “Alle
 *   Apps”, counter, building);
 * - `anwenderApps` — what users reach, without the Core administration, with Knowledge (start app, return path);
 * - `festeEinstiege` — Knowledge's own place in the shell.
 *
 * The guard classifies **every** file that fetches the list from `/api/apps`: it shows it to
 * users (then it names which helpers it goes through) or it belongs to the Administration or only resolves
 * the address's app (then it is listed with a reason in `VERWALTUNG`). A new place stands out here
 * before it puts a built-in part among the customer's apps.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..');

type Helfer = 'kundenApps' | 'anwenderApps' | 'festeEinstiege';

/** Places that show apps to users — with the helpers they have to go through. */
const ANWENDER: Record<string, { helfer: Helfer[]; grund: string }> = {
  'features/shell/AppShell.tsx': {
    helfer: ['kundenApps', 'anwenderApps', 'festeEinstiege'],
    grund:
      'App-Leiste und Umschalter (Apps des Kunden), fester Einstieg von Wissen, Start-App und Rückweg (erreichbar)',
  },
  'router.tsx': {
    helfer: ['kundenApps', 'festeEinstiege'],
    grund: 'Startbild (`hasApps`), „Alle Apps“ und der eigene Bereich von Wissen',
  },
  'features/admin/AdminInstanceSettings.tsx': {
    helfer: ['anwenderApps'],
    grund: 'Auswahl der Start-App — ein Betrieb darf mit Wissen starten',
  },
  'features/admin/AdminPages.tsx': {
    helfer: ['kundenApps'],
    grund: 'App-Wahl des alten Page-Builders — keinen Bestandteil baut jemand',
  },
  'features/admin/AdminTemplates.tsx': {
    helfer: ['kundenApps'],
    grund: '„Als Vorlage speichern“ — Bestandteile kommen mit der Software',
  },
  'features/agenten/AgentEinrichten.tsx': {
    helfer: ['kundenApps'],
    grund:
      'App-Wahl der geführten Einrichtung (ADR 0595) — eine Vorlage liest die Daten eines Betriebs, kein Bestandteil',
  },
};

/** Places of the Administration or pure resolution of the address's app — they carry the full list. */
const VERWALTUNG: Record<string, string> = {
  'features/admin/AdminAccessRequests.tsx': 'App der Adresse',
  'features/admin/AdminAssistantUsage.tsx': 'App der Adresse',
  'features/admin/AdminAssistantViews.tsx': 'App der Adresse',
  'features/admin/AdminAudit.tsx': 'App der Adresse',
  'features/admin/AdminIntake.tsx': 'App der Adresse',
  'features/admin/AdminMcpClients.tsx':
    'MCP-Zugänge je App — Pflege des Betreibers (gekennzeichnet über den Namen)',
  'features/admin/AdminPageShell.tsx': 'App der Adresse (Ebenen-Badge)',
  'features/admin/AdminResources.tsx': 'App der Adresse',
  'features/admin/AdminRoles.tsx': 'App der Adresse',
  'features/admin/AdminSchemaGrants.tsx': 'App der Adresse',
  'features/admin/AdminVariables.tsx': 'App der Adresse (Variablenwerte des Bestandteils)',
  'features/admin/AppPapierkorb.tsx': 'App der Adresse (Papierkorb, ADR 0612)',
  'features/admin/ai-usage/AiBudgetFormModal.tsx': 'KI-Budget je App — Einstellung des Betreibers',
  'features/admin/ai-usage/AiBudgetRules.tsx': 'Name der App einer Budget-Regel',
  'features/admin/baustein-app.ts': 'filtert schon alle Bestandteile selbst (ADR 0450)',
  'features/admin/connections/scope.tsx': 'App der Adresse (Geheimnisse und Verbindungen)',
  'features/admin/database/AdminDatabase.tsx': 'App der Adresse',
  'features/admin/database/DuplicateDialog.tsx': 'Ziel-App einer Tabellenkopie — Verwaltung',
  'features/admin/report-builder/ReportPreview.tsx': 'App der Adresse',
  'features/admin/RetentionPolicyFormModal.tsx': 'Aufbewahrung je App — Einstellung des Betreibers',
  'features/admin/WorkflowBuilderShell.tsx':
    'Ziel-App eines Workflow-Schritts — Daten und Aktionen bleiben dem Betreiber',
  'features/elements/notebook/NotebookViewEmbed.tsx':
    'löst nur das Kürzel einer App aus einem `morfira-ansicht`-Block auf (ADR 0520) — zeigt keine Liste',
  'features/help/HelpCenterPage.tsx': 'App der Adresse',
  'features/page-editor/EditorShell.tsx': 'App der Adresse',
  'features/shared/use-bestandteil.ts': 'Merkmal der App der Adresse',
  'features/verwaltung/uebersicht-quellen.ts': 'App der Adresse (Übersicht „Diese App“)',
  'features/verwaltung/VerwaltungRahmen.tsx': 'App der Adresse (Pfad im Rahmen)',
};

function quellen(dir: string, treffer: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e !== '__tests__' && e !== 'node_modules') quellen(p, treffer);
    } else if (/\.(ts|tsx)$/.test(e)) treffer.push(p);
  }
  return treffer;
}

const NUTZER = quellen(SRC)
  .filter((p) => readFileSync(p, 'utf8').includes("'/api/apps')"))
  .map((p) => relative(SRC, p));

describe('Wer die Liste aus `/api/apps` holt, ist eingeordnet (ADR 0452, 0453)', () => {
  it('findet die Stellen (sonst prüft der Wächter nichts)', () => {
    expect(NUTZER.length).toBeGreaterThan(20);
  });

  it('jede Stelle steht in genau einer der beiden Listen', () => {
    const offen = NUTZER.filter((p) => !(p in ANWENDER) && !(p in VERWALTUNG));
    expect(offen, 'neue Stelle: Anwender (mit Helfern) oder Verwaltung (mit Grund)?').toEqual([]);
    const doppelt = NUTZER.filter((p) => p in ANWENDER && p in VERWALTUNG);
    expect(doppelt).toEqual([]);
    // No dead weight: every classified file really fetches the list.
    const verwaist = [...Object.keys(ANWENDER), ...Object.keys(VERWALTUNG)].filter(
      (p) => !NUTZER.includes(p)
    );
    expect(verwaist).toEqual([]);
  });

  it('jede Stelle der Anwender geht durch die Helfer, die ihre Entscheidung nennt', () => {
    const ohne = Object.entries(ANWENDER).flatMap(([p, { helfer }]) => {
      const text = readFileSync(resolve(SRC, p), 'utf8');
      return helfer.filter((h) => !text.includes(`${h}(`)).map((h) => `${p}: ${h}`);
    });
    expect(ohne).toEqual([]);
  });

  it('die Leiste zeigt die Apps des Kunden, nicht die erreichbaren (Wissen hat seinen Platz)', () => {
    const shell = readFileSync(resolve(SRC, 'features/shell/AppShell.tsx'), 'utf8');
    expect(shell).toMatch(/const leistenApps = useMemo\(\(\) => kundenApps\(apps\), \[apps\]\)/);
    // Every switcher gets `leistenApps` — none gets the reachable or the full list.
    const umschalter = [...shell.matchAll(/<(\w+Switcher)\s+apps=\{(\w+)\}/g)];
    expect(umschalter.map((m) => m[1]).sort()).toEqual([
      'DropdownSwitcher',
      'SidebarSwitcher',
      'TabsSwitcher',
      'WideSidebarSwitcher',
    ]);
    expect(new Set(umschalter.map((m) => m[2]))).toEqual(new Set(['leistenApps']));
  });
});

describe('Die drei Listen (ADR 0452, 0453)', () => {
  const apps = [
    { id: 1, slug: 'elektro' },
    { id: 186, slug: 'core-console', systemKey: 'core-verwaltung' },
    { id: 252, slug: 'wissen', systemKey: 'wissen' },
    // A flag this code does not know (newer version) counts as an app, as before.
    { id: 300, slug: 'neu', systemKey: 'kuenftig' },
  ];

  it('`kundenApps`: kein Bestandteil zwischen den Apps des Kunden', () => {
    expect(kundenApps(apps).map((a) => a.id)).toEqual([1, 300]);
  });

  it('`anwenderApps`: ohne die Core-Verwaltung, mit Wissen', () => {
    expect(anwenderApps(apps).map((a) => a.id)).toEqual([1, 252, 300]);
  });

  it('`festeEinstiege`: nur Wissen — und nur, wenn es in der Liste der Person steht', () => {
    expect(festeEinstiege(apps).map((a) => a.id)).toEqual([252]);
    expect(festeEinstiege(apps.filter((a) => a.id !== 252))).toEqual([]);
  });
});
