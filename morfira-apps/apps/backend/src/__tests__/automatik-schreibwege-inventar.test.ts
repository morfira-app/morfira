import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard for ADR 0448: **every path that creates, changes, turns on or gives a trigger to a workflow
 * or an action is listed here — with its rule.** The follow-up acceptance check for ADR 0446 found
 * path N1: `create_workflow` created an event workflow with a writing operation turned on,
 * only the poll on the tick was created turned off.
 *
 * What is searched is the **whole** backend (without tests): writes into `app.workflow`, `app.application_action`,
 * `app.workflow_subscription` and the bundle import (`importApp`). A new place is red until it is listed here
 * with a rule — and the rule is checked against the source text, not just asserted. Agent paths
 * (`services/ai`, `mcp`) and administration paths (human) are listed separately.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const SCHREIBEN =
  /INSERT INTO app\.workflow\s*\(|UPDATE app\.workflow\s+SET|INSERT INTO app\.application_action\s*\(|UPDATE app\.application_action\b|INSERT INTO app\.workflow_subscription\s*\(|\bimportApp\(/g;

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : dateien(p);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

interface Eintrag {
  /** How many write places the file has. */
  stellen: number;
  wer: 'agent' | 'mensch' | 'system';
  wege: string;
  regel: string;
  /** What the rule is identified by in the source text. */
  belege: RegExp[];
}

const INVENTAR: Record<string, Eintrag> = {
  // ── Agents (build assistant in the browser and MCP build, the same tools) ─────────────────────
  'services/ai/tools.ts': {
    stellen: 7,
    wer: 'agent',
    wege: 'create_workflow (+ Abo), update_workflow, create_action, update_action, delete_action (schaltet nur aus), scaffold_from_template (importApp)',
    regel:
      'create_workflow: Auslöser ohne Menschen + Außenwirkung (workflowWirkung = deriveActionRisk + fremdes Lesen) ⇒ aus; Abruf im Takt immer aus. ' +
      'update_workflow: einschalten oder neue Schritte an einem eingeschalteten Automatismus ohne Menschen mit Außenwirkung ⇒ Rückfrage mit Code (MCP: nur ein Mensch). ' +
      'create_action: nie ein Webhook-Token für einen Agenten. update_action: Webhook oder von einem Automatismus erreicht (ohneMenschenErreichbar) + Außenwirkung (samt Folge-Workflows) ⇒ Rückfrage. ' +
      'Gebunden an eine App (MCP): Workflow ganz in der App (bindungsProblem), nur Connectoren, die die App sieht (connectorSichtProblem). Jeder Agenten-Schreibweg setzt agent_stand. ' +
      'scaffold_from_template: Bündel tragen keine Workflows und keinen Webhook-Token; „Import = inaktiv“ (ADR 0174).',
    belege: [
      /const wirkung = ausloeserOhneMenschen\(triggerType\)\s*\?\s*await workflowWirkung\(parsed\.data\)\s*:\s*null;\s*const aktiv = poll === null && !wirkung\?\.aussen;/,
      /if \(nextActive && \(einschalten \|\| steps\)\) \{/,
      /const webhookGewuenscht = input\['webhook'\] === true;/,
      /await aktionsWirkung\(appId, nextConfig, \{\s*actionId,\s*webhook: before\.webhook,/,
      /await connectorSichtProblem\(appId, parsed\.data\)/,
      /await connectorSichtProblem\(appId, nextConfig\)/,
      /await connectorSichtProblem\(\s*ctx\.lockedAppId,\s*parsed\.data,/,
      /await connectorSichtProblem\(\s*ctx\.lockedAppId,\s*nextConfig,/,
      /if \(nextActive && \(einschalten \|\| graph\)\) \{\s*const aufgerufenVon = before\.webhook/,
      /bindungsProblem\(ctx\.lockedAppId, \{\s*config: parsed\.data/,
      /bindungsProblem\(ctx\.lockedAppId, bindung\)/,
      /agentStand\('create_workflow'/,
      /agentStand\('update_workflow'/,
      /agentStand\('create_action'/,
      /agentStand\('update_action'/,
      /'UPDATE app\.application_action SET is_active = false, updated_at = NOW\(\) WHERE id = \$1 AND app_id = \$2/,
    ],
  },
  // ── Verwaltung (Mensch) ─────────────────────────────────────────────────────────────────────
  'routes/admin/workflows.ts': {
    stellen: 5,
    wer: 'mensch',
    wege: 'Workflow anlegen, speichern, löschen (aus), Fassung zurückholen, Abo anlegen',
    regel:
      'Anlegen: ohne isActive entsteht ein Auslöser ohne Menschen ausgeschaltet (startetEingeschaltet, am Server); ' +
      'ausdrücklich einschalten geht, geprüft (Deklaration, Verweise). Einschalten hält „eingeschaltet von“ fest. ' +
      'Zurückholen ändert „eingeschaltet“ nie (ADR 0445, K2).',
    belege: [
      /const aktiv = startetEingeschaltet\(triggerType, isActive\);/,
      /eingeschaltet = CASE WHEN is_active THEN eingeschaltet ELSE/,
      /A restore never changes “switched on”/,
    ],
  },
  'routes/admin/actions.ts': {
    stellen: 5,
    wer: 'mensch',
    wege: 'Aktion anlegen, speichern, löschen (aus), Webhook-Token erzeugen/entfernen',
    regel:
      'Ein Mensch baut im Editor; Einschalten hält „eingeschaltet von“ fest. Den Webhook-Token erzeugt nur die Verwaltung — wer ihn erzeugt, steht als „eingeschaltet von“.',
    belege: [
      /eingeschaltet = CASE WHEN is_active THEN eingeschaltet ELSE/,
      /SET webhook_token_hash = \$1, eingeschaltet = \$3/,
    ],
  },
  'services/pruefliste.ts': {
    stellen: 1,
    wer: 'mensch',
    wege: 'Verantwortlichen eines Workflows umhängen (Prüfliste beim Ausscheiden, ADR 0573)',
    regel:
      'Ein Admin hängt in der Konto-Verwaltung um; nur „verantwortlich“ ändert sich, nicht Schritte oder Ein/Aus — der Workflow bleibt, wie er ist.',
    belege: [/UPDATE app\.workflow SET verantwortlich = \$3, updated_at = now\(\)/],
  },
  'routes/admin/versions.ts': {
    stellen: 1,
    wer: 'mensch',
    wege: 'Fassung einer Aktion zurückholen',
    regel:
      'Mensch in der Verwaltung; der Stand der Fassung gilt — schaltet sie ein, steht der Mensch als „eingeschaltet von“.',
    belege: [
      /Whoever restores a version answers for it/,
      /eingeschaltet = CASE WHEN is_active OR NOT \$4::boolean THEN eingeschaltet ELSE \$7::jsonb END/,
    ],
  },
  'routes/admin/ops.ts': {
    stellen: 2,
    wer: 'mensch',
    wege: 'Bündel importieren (App anlegen, App ersetzen)',
    regel: '„Import = inaktiv“ (ADR 0174): Bündel tragen keine Workflows und keinen Webhook-Token.',
    belege: [/importApp\(bundle/],
  },
  'services/db-transfer-schedule.ts': {
    stellen: 1,
    wer: 'mensch',
    wege: 'Abgleich planen (Datenbank-Verwaltung) — ein Zeitplan-Workflow',
    regel:
      'Ein Mensch plant den Abgleich ausdrücklich in der Verwaltung (eingeschaltet, „eingeschaltet von“ ihm); der Workflow liest eine Quelle und schreibt Datensätze der App.',
    belege: [
      /VALUES \(\$1, \$2, 'cron', \$3, \$4, \$5, \$5, true, \$6\)[\s\S]*eingeschaltet\(username, 'mensch'\)/,
    ],
  },
  'services/app-package.ts': {
    stellen: 1,
    wer: 'mensch',
    wege: 'App-Paket installieren',
    regel: '„Import = inaktiv“ (ADR 0174).',
    belege: [/importApp\(bundle/],
  },
  'services/git-sync.ts': {
    stellen: 1,
    wer: 'mensch',
    wege: 'Git-Abgleich (Bündel)',
    regel: '„Import = inaktiv“ (ADR 0174).',
    belege: [/importApp\(bundle, opts\)/],
  },
  'services/app-transfer.ts': {
    stellen: 2,
    wer: 'system',
    wege: 'Bündel-Import (Aktionen ohne Webhook-Token); Heben eines Bestandteils an Ort und Stelle (ADR 0456)',
    regel:
      'Ein Bündel trägt den Webhook-Token nie — eine importierte Aktion läuft nicht ohne Menschen. ' +
      'Das Heben an Ort und Stelle ändert nur Beschreibung und Konfiguration einer vorhandenen Aktion; ' +
      'is_active, Webhook, verantwortlich, agent_stand und eingeschaltet bleiben, wie sie sind.',
    belege: [
      /INSERT INTO app\.application_action \(app_id, name, description, config, created_by, verantwortlich\)/,
      /UPDATE app\.application_action SET description = \$3, config = \$4::jsonb, updated_at = NOW\(\)\s+WHERE/,
    ],
  },
  'services/werk-abgleich.ts': {
    stellen: 1,
    wer: 'system',
    wege: 'Abgleich der Bestandteile beim Start — legt Core-Verwaltung/Wissen aus dem Bündel im Abbild an (ADR 0451)',
    regel:
      'Nur das Werks-Bündel der laufenden Version, ohne Webhook-Token (wie jeder Bündel-Import) — keine Aktion läuft ohne Menschen; kein Agent erreicht den Weg.',
    belege: [/const neu = await importApp\(bundle, \{/, /origin: 'factory',/],
  },
  'services/records/collection-usages.ts': {
    stellen: 1,
    wer: 'system',
    wege: 'Tabelle umbenennen — Verweise in Workflows nachziehen',
    regel: 'Ersetzt nur den Namen einer Tabelle; fügt keinen Schritt und keine Wirkung hinzu.',
    belege: [/rewriteCollectionName\(r\.config, t,/],
  },
};

describe('Schreibwege für Workflows und Aktionen (ADR 0448)', () => {
  it('jede Schreibstelle im Backend steht im Inventar — mit derselben Zahl', () => {
    const gefunden: Record<string, number> = {};
    for (const datei of dateien(SRC)) {
      const text = readFileSync(datei, 'utf8');
      for (const m of text.matchAll(SCHREIBEN)) {
        const davor = text.slice(Math.max(0, m.index - 20), m.index);
        if (/function\s+$/.test(davor)) continue;
        const k = relative(SRC, datei);
        gefunden[k] = (gefunden[k] ?? 0) + 1;
      }
    }
    expect(gefunden).toEqual(
      Object.fromEntries(Object.entries(INVENTAR).map(([k, v]) => [k, v.stellen]))
    );
  });

  it('die Regel steht im Quelltext, wo das Inventar sie nennt', () => {
    for (const [datei, eintrag] of Object.entries(INVENTAR)) {
      const text = readFileSync(join(SRC, datei), 'utf8');
      for (const beleg of eintrag.belege) {
        expect(text, `${datei}: ${eintrag.regel}`).toMatch(beleg);
      }
    }
  });

  it('kein Agentenweg erzeugt ein Webhook-Token (Korrekturrunde A)', () => {
    const treffer: string[] = [];
    for (const ort of ['services/ai', 'services/assistant', 'mcp']) {
      for (const datei of dateien(join(SRC, ort))) {
        if (
          /\b(newWebhookToken|hashWebhookToken)\(|webhook_token_hash\s*=/.test(
            readFileSync(datei, 'utf8')
          )
        ) {
          treffer.push(relative(SRC, datei));
        }
      }
    }
    expect(treffer).toEqual([]);
  });

  it('kein Agenten-Werkzeug außerhalb von tools.ts schreibt Workflows oder Aktionen', () => {
    const agentenOrte = Object.entries(INVENTAR)
      .filter(([, e]) => e.wer === 'agent')
      .map(([k]) => k);
    expect(agentenOrte).toEqual(['services/ai/tools.ts']);
  });
});
