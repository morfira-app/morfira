import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard for ADR 0446 § 4 (review H1): **every agent tool that can run a data source or a
 * connector is listed here — with its lock.** The review found the detour via
 * `debug_resolve_page`: `test_data_source` kept the rule, the page resolution checked nothing.
 *
 * What is searched for are the executors (`runDataSourceQuery`, the `runPaged…` paths, `loadPage`, `queryView`,
 * the fetches through a connector, the read tool) in everything an agent reaches
 * (`services/ai`, `services/assistant`, `mcp`). A new place is red until it is listed here with a lock
 * — and the lock is checked against the source text, not just asserted.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const ORTE = ['services/ai', 'services/assistant', 'mcp'];
const AUSFUEHRER =
  /\b(runDataSourceQuery|runPagedApiQuery|runPagedDataSourceQuery|runPagedRecordQuery|loadPage|queryView|queryHttpConnector|leseOperation|fetchHttpConnectorJson|fetchHttpConnectorBytes|postHttpConnectorBytes|runOperation|sendOperationRequest)\(/g;

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : dateien(p);
    return /\.ts$/.test(n) ? [p] : [];
  });
}

/** File → calls per executor, the tools behind them, the lock and what it is identified by in the source text. */
const INVENTAR: Record<
  string,
  { aufrufe: Record<string, number>; werkzeuge: string; sperre: string; beleg: RegExp }
> = {
  'services/ai/tools-diagnostics.ts': {
    aufrufe: { runDataSourceQuery: 1 },
    werkzeuge: 'test_data_source (Bau-Assistent; über MCP-Bauen ausgeschlossen)',
    sperre:
      'assertLesenderProbelauf (= freieQuelleGrund) + assertKeinFreierPfad + Operations-Quelle nur GET + pruefeQuelleFuerAgent (Protokoll)',
    beleg: /pruefeQuelleFuerAgent\(dataSource, appId, 'test_data_source'\)/,
  },
  'services/ai/tools.ts': {
    aufrufe: { loadPage: 1 },
    werkzeuge: 'debug_resolve_page (Bau-Assistent, MCP-Bauen „prüfen“)',
    sperre: 'loadPage mit agentenTor = pruefeQuelleFuerAgent — Unerlaubtes wird übersprungen',
    beleg: /agentenTor: \(ds\) => pruefeQuelleFuerAgent\(ds, appId, 'debug_resolve_page'\)/,
  },
  'services/assistant/filter-rueckmeldung.ts': {
    aufrufe: { runPagedRecordQuery: 1, runPagedDataSourceQuery: 1 },
    werkzeuge:
      'query_view (Anwender-Assistent), apps_query_view (MCP) — nur bei 0 Treffern (ADR 0602)',
    sperre:
      'nur record und lokale SQL-Quellen; aufgerufen aus queryView erst nach pruefeQuelleFuerAgent, über dieselbe Quelle und denselben Kontext',
    beleg: /if \(p\.type !== 'record' && p\.type !== 'sql'\) return \[\];/,
  },
  'services/assistant/query-view.ts': {
    aufrufe: {
      runPagedRecordQuery: 1,
      runPagedApiQuery: 1,
      runPagedDataSourceQuery: 1,
    },
    werkzeuge: 'query_view (Anwender-Assistent), apps_query_view (MCP)',
    sperre: 'pruefeQuelleFuerAgent vor jedem Lesen einer Ansicht',
    beleg: /pruefeQuelleFuerAgent\(ds, appId, 'query_view'\)/,
  },
  'services/assistant/agent.ts': {
    aufrufe: { queryView: 1 },
    werkzeuge: 'query_view (Anwender-Assistent)',
    sperre: 'in queryView',
    beleg: /queryView\(/,
  },
  'mcp/view-tools.ts': {
    aufrufe: { queryView: 1 },
    werkzeuge: 'apps_query_view (MCP)',
    sperre: 'in queryView',
    beleg: /queryView\(/,
  },
  'mcp/read-tools.ts': {
    aufrufe: { queryHttpConnector: 1, leseOperation: 1 },
    werkzeuge: 'apps_call_http_connector (MCP)',
    sperre:
      'leseAngebot: mit Operationen nur lesende (leseOperation), freier Pfad nur ohne Operationen; Protokoll freier_pfad',
    beleg: /if \(!angebot\.freierPfad\) \{\s*return leseOperationTool/,
  },
  'services/ai/tools-connector-lesen.ts': {
    aufrufe: { leseOperation: 1 },
    werkzeuge: 'read_connector_operation (Bau-Assistent; über MCP-Bauen ausgeschlossen)',
    sperre: 'leseOperation: nur Operationen, die liestNur bestehen',
    beleg: /leseOperation\(/,
  },
  'services/ai/chat.ts': {
    aufrufe: { runDataSourceQuery: 1 },
    werkzeuge: 'Kontext-Quellen des Chat-Elements (kein Werkzeug des Agenten)',
    sperre: 'nur SQL-Quellen (`sql`/`external`), lesend erzwungen — keine api-Quelle',
    beleg: /dataSource\['type'\] = 'external'/,
  },
  'services/assistant/knowledge-search.ts': {
    aufrufe: { fetchHttpConnectorJson: 1 },
    werkzeuge: 'search_knowledge (Anwender-Assistent)',
    sperre:
      'fester Such-Pfad am vom Admin benannten Wissens-Connector, GET, Werte kodiert — kein Pfad vom Agenten',
    beleg: /\/api\/v1\/notes\/search\?q=\$\{encodeURIComponent\(gesucht\)\}/,
  },
};

describe('Agenten-Werkzeuge mit Datenquellen- oder Connector-Ausführung (ADR 0446, H1)', () => {
  it('jede Ausführung in Agenten-Code steht im Inventar — mit derselben Zahl', () => {
    const gefunden: Record<string, Record<string, number>> = {};
    for (const ort of ORTE) {
      for (const datei of dateien(join(SRC, ort))) {
        const text = readFileSync(datei, 'utf8');
        for (const m of text.matchAll(AUSFUEHRER)) {
          // The definition itself (`export async function queryView(`) is not a call.
          const davor = text.slice(Math.max(0, m.index - 20), m.index);
          if (/function\s+$/.test(davor)) continue;
          const k = relative(SRC, datei);
          gefunden[k] ??= {};
          gefunden[k][m[1]!] = (gefunden[k][m[1]!] ?? 0) + 1;
        }
      }
    }
    expect(gefunden).toEqual(
      Object.fromEntries(Object.entries(INVENTAR).map(([k, v]) => [k, v.aufrufe]))
    );
  });

  it('die Sperre steht im Quelltext, wo das Inventar sie nennt', () => {
    for (const [datei, eintrag] of Object.entries(INVENTAR)) {
      expect(readFileSync(join(SRC, datei), 'utf8'), `${datei}: ${eintrag.sperre}`).toMatch(
        eintrag.beleg
      );
    }
  });
});

/**
 * Correction round for ADR 0448 (minor 4): **executors without agents whose sources an agent writes.**
 * A report is also rendered in a human's schedule workflow (`render_report` →
 * `report-service.ts` → `runDataSourceQuery`) — without a human and without `agentenTor`. The rule therefore
 * applies at write time: every new or changed `api` source that an agent puts into a report
 * must pass what an agent itself would be allowed to run (`assertBerichtsQuellenFuerAgent`).
 */
describe('Berichtsquellen, die ein Agent schreibt (ADR 0448, Klein 4)', () => {
  it('der Bericht führt seine Quellen ohne Agenten-Sperre aus — darum prüft das Schreiben', () => {
    expect(readFileSync(join(SRC, 'services/report-service.ts'), 'utf8')).toMatch(
      /runDataSourceQuery\(/
    );
    const tools = readFileSync(join(SRC, 'services/ai/tools.ts'), 'utf8');
    expect(tools).toMatch(
      /assertBerichtsQuellenFuerAgent\(parsed\.data, null, appId, 'create_report'\)/
    );
    expect(tools).toMatch(
      /assertBerichtsQuellenFuerAgent\(parsed\.data, before\.config, appId, 'update_report'\)/
    );
    // Creating and changing also check the app's connector view (follow-up acceptance check, round 3).
    expect(readFileSync(join(SRC, 'services/http-connectors/agenten-quellen.ts'), 'utf8')).toMatch(
      /const sichtbar = await sichtbareConnectoren\(appId\);/
    );
  });
});
