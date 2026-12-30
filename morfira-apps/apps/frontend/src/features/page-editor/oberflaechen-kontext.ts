import type { FormatFeld, MenueSeite, OberflaechenKontext } from '@morfira/builder-shared';

/**
 * The context of the UI linter in the page editor (ADR 0486) — pure from what the editor
 * loads anyway: data models of the app (column editor), pages of the app (sidebar), DB schema (app),
 * UI rules of the page. If a query is still missing, its part is missing — the rules that need it stay silent
 * until then instead of reporting half-knowledge.
 */
export interface EditorKontextQuellen {
  generation: number;
  recordSchemas?:
    | ReadonlyArray<{ collection: string; fields?: ReadonlyArray<unknown>; keyField?: string }>
    | undefined;
  dbSchema?: string | undefined;
  uiRules?: readonly unknown[] | undefined;
  /** Pages of the app from `/api/admin/apps/:id/pages`. */
  seiten?:
    | ReadonlyArray<{ slug: string; is_active?: boolean; meta?: MenueSeite['meta'] }>
    | undefined;
  /** Address of the open page. */
  seite?: string | undefined;
  /** Meta of the open page from the editor — an icon not yet saved already counts. */
  seitenMeta?: MenueSeite['meta'] | undefined;
}

export function oberflaechenKontext(q: EditorKontextQuellen): OberflaechenKontext {
  const kontext: OberflaechenKontext = { generation: q.generation };
  if (q.recordSchemas) {
    kontext.felder = new Map(
      q.recordSchemas.map((s) => [
        s.collection,
        (s.fields ?? []).filter(
          (f): f is FormatFeld =>
            !!f && typeof f === 'object' && typeof (f as { name?: unknown }).name === 'string'
        ),
      ])
    );
    kontext.keyFields = new Map(q.recordSchemas.map((s) => [s.collection, s.keyField ?? null]));
  }
  if (q.dbSchema) kontext.dbSchema = q.dbSchema;
  if (q.uiRules) kontext.uiRules = q.uiRules;
  if (q.seiten && q.seite) {
    const seite = q.seite;
    kontext.menue = {
      seite,
      seiten: q.seiten
        .filter((s) => s.is_active !== false)
        .map((s) => ({
          slug: s.slug,
          meta: s.slug === seite && q.seitenMeta ? q.seitenMeta : (s.meta ?? null),
        })),
    };
  }
  return kontext;
}
