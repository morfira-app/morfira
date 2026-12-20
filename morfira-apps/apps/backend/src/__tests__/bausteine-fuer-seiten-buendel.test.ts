import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { connectorOperationSchema, type ConnectorOperation } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0457 — what the built-in parts' bundles use of the building blocks for pages.
 *
 * - **Every table “fill full width, never squash”** (`layoutMode: 'fill'`, P1): `fitColumns`
 *   squashed down to 64 px, badges and names broke character by character on the phone; “from the content”
 *   ended before the right edge.
 * - **Note administration waits as long as the input is empty — also after clearing** (N7): with
 *   `skipEmptyQuery` a cleared parameter dropped out, and Core answered 422 (“`collection` missing”);
 *   without it `/notes//link-suggestions` was asked (404). `skipEmptyQuery` means platform-wide “empty = no
 *   filter” (ADR 0044, F6) — for a required value it is the wrong tool. The sources therefore
 *   ask through connector operations with a **required parameter**: empty or unresolved there means
 *   “nothing to fetch yet” (ADR 0443).
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { baueOperationsAnfrage } = await import('../services/data-sources/sources/api-operation.js');
const { buildSystemContextTree } = await import('../services/context.js');

const BUNDLES = resolve(import.meta.dirname, '../../../../bundles');

interface Element {
  ref_name?: string;
  element_type?: string;
  config?: { options?: { layoutMode?: string } } | null;
  data_source?: {
    endpoint?: string;
    operation?: string;
    params?: Record<string, string>;
    _httpConnectorName?: string;
  } | null;
}
interface Buendel {
  pages: Array<{ slug: string; elements: Element[] }>;
  fragments?: Array<{ name?: string; elements?: Element[] }>;
  httpConnectors?: Array<{ name: string; config: { operations?: unknown[] } }>;
}

const lade = (datei: string) =>
  JSON.parse(readFileSync(resolve(BUNDLES, datei), 'utf8')) as Buendel;
const BESTANDTEILE: Array<[string, Buendel]> = [
  ['core-console/core-console.json', lade('core-console/core-console.json')],
  ['wissen/wissen.json', lade('wissen/wissen.json')],
];

/** All tables of a bundle, also in fragments and nested. */
function tabellen(b: Buendel): Array<{ wo: string; mode: string | undefined }> {
  const out: Array<{ wo: string; mode: string | undefined }> = [];
  const walk = (o: unknown, wo: string) => {
    if (Array.isArray(o)) for (const v of o) walk(v, wo);
    else if (o && typeof o === 'object') {
      const e = o as Element;
      if (e.element_type === 'table')
        out.push({ wo: `${wo}/${e.ref_name ?? '?'}`, mode: e.config?.options?.layoutMode });
      for (const v of Object.values(o)) walk(v, wo);
    }
  };
  for (const p of b.pages) walk(p, p.slug);
  for (const f of b.fragments ?? []) walk(f, `fragment:${f.name ?? '?'}`);
  return out;
}

describe('Bündel der Bestandteile: Tabellen füllen, ohne zu stauchen (ADR 0457, P1)', () => {
  it.each(BESTANDTEILE)('%s: jede Tabelle steht auf „fill“', (_name, b) => {
    const liste = tabellen(b);
    expect(liste.length).toBeGreaterThan(0);
    expect(liste.filter((t) => t.mode !== 'fill').map((t) => `${t.wo} (${t.mode})`)).toEqual([]);
  });
});

describe('Notiz-Verwaltung: leer heißt warten — auch nach dem Leeren (ADR 0457, N7)', () => {
  const konsole = BESTANDTEILE[0]![1];
  const notes = konsole.pages.find((p) => p.slug === 'notes')!;
  const ops = new Map(
    (konsole.httpConnectors?.find((c) => c.name === 'core-admin')?.config.operations ?? []).map(
      (o) => {
        const op = connectorOperationSchema.parse(o);
        return [op.key, op] as const;
      }
    )
  );
  const EINGABEN = ['notes_coll', 'notes_ls_id'];
  const anDerEingabe = notes.elements.filter((e) =>
    EINGABEN.some((ref) => JSON.stringify(e.data_source ?? {}).includes(`page.elements.${ref}.`))
  );

  it('findet die vier Quellen an den Eingaben', () => {
    expect(anDerEingabe.map((e) => e.ref_name).sort()).toEqual([
      'notes_drafts',
      'notes_graph',
      'notes_ls',
      'notes_table',
    ]);
  });

  it('jede fragt über eine lesende Operation, der Wert der Eingabe ist ein Pflicht-Parameter', () => {
    for (const e of anDerEingabe) {
      const ds = e.data_source!;
      expect(ds.endpoint, e.ref_name).toBeUndefined();
      const op = ops.get(ds.operation ?? '');
      expect(op, `${e.ref_name}: Operation ${ds.operation}`).toBeDefined();
      expect(op!.effect).toBe('read');
      expect(op!.method).toBe('GET');
      for (const [key, vorlage] of Object.entries(ds.params ?? {})) {
        if (!vorlage.includes('${page.elements.')) continue;
        const p = op!.params.find((x) => x.key === key);
        expect(p?.required || p?.in === 'path', `${e.ref_name}.${key} ist Pflicht`).toBe(true);
      }
    }
  });

  /** A source's request with the value the input currently has (`undefined` = never set). */
  const anfrage = (ref: string, werte: Record<string, string | undefined>) => {
    const e = anDerEingabe.find((x) => x.ref_name === ref)!;
    const op = ops.get(e.data_source!.operation!) as ConnectorOperation;
    const context = buildSystemContextTree({ appId: 7, username: 'admin', isAdmin: true });
    for (const [k, v] of Object.entries(werte)) {
      if (v !== undefined) context.page.elements[k] = { value: v, _type: 'text' };
    }
    return baueOperationsAnfrage(op, e.data_source!.params, context, true);
  };

  it.each(['notes_table', 'notes_graph', 'notes_drafts'])(
    '%s: nie gesetzt und geleert warten, mit Namen wird gefragt',
    (ref) => {
      expect(anfrage(ref, { notes_coll: undefined })).toBeNull();
      // The finding: type, then clear — the browser sends `''`.
      expect(anfrage(ref, { notes_coll: '' })).toBeNull();
      expect(anfrage(ref, { notes_coll: '   ' })).toBeNull();
      const mit = anfrage(ref, { notes_coll: 'handbuch' });
      expect(mit?.url).toContain('collection=handbuch');
      if (ref === 'notes_drafts') expect(mit?.url).toContain('drafts=true');
      if (ref === 'notes_table') expect(mit?.url).not.toContain('drafts');
    }
  );

  it('notes_ls: ohne Kennung kein `/notes//link-suggestions`', () => {
    expect(anfrage('notes_ls', { notes_ls_id: undefined })).toBeNull();
    expect(anfrage('notes_ls', { notes_ls_id: '' })).toBeNull();
    expect(anfrage('notes_ls', { notes_ls_id: 'a1b2' })?.url).toContain(
      '/api/v1/admin/notes/a1b2/link-suggestions'
    );
  });
});
