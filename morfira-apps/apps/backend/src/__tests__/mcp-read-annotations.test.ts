import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// GUARD of the read declaration (audit S-07, counterpart in Core).
//
// Core treats an MCP tool **without** `annotations.readOnlyHint` as writing and requires an approval
// before an agent runs it. That is correct, but it means: if one of our read tools loses the
// declaration, every read query lands in the approval inbox, and the approval becomes a formality
// that people click away. Conversely, the **writing** tool must never get it.

function source(file: string): string {
  return readFileSync(fileURLToPath(new URL(`../mcp/${file}`, import.meta.url)), 'utf8');
}

/**
 * Cuts the **registration** block of a tool out.
 *
 * Deliberately anchored on `registerTool(` and not on the bare name literal: the name occurs several
 * times in the file (for example as a `tool:` field in the audit call), and the first occurrence is
 * not necessarily the registration. A guard that checks the wrong block reports either a false
 * alarm or, worse, the all clear.
 */
function registrationBlock(source: string, name: string): string {
  const at = source.search(new RegExp(`registerTool\\(\\s*'${name}'`));
  return at < 0 ? '' : source.slice(at, at + 500);
}

describe('MCP-Werkzeuge deklarieren, ob sie lesen', () => {
  it('deklariert jedes Lese-Werkzeug als readOnlyHint', () => {
    const read = source('read-tools.ts');
    for (const name of [
      'apps_list_data_sources',
      'apps_query_records',
      'apps_query_connector',
      'apps_call_http_connector',
    ]) {
      const block = registrationBlock(read, name);
      expect(block, `${name}: keine registerTool-Stelle gefunden`).not.toBe('');
      expect(block, name).toContain('readOnlyHint: true');
    }
    expect(source('help-tool.ts')).toContain('readOnlyHint: true');
  });

  it('deklariert das schreibende Werkzeug NICHT als lesend', () => {
    // `apps_create_record` creates records; it has to go through the approval.
    const server = source('server.ts');
    const block = server.slice(
      server.indexOf("'apps_create_record'"),
      server.indexOf("'apps_create_record'") + 600
    );
    expect(block).not.toContain('readOnlyHint');
  });
});
