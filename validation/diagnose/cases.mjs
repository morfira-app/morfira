// Diagnosis golden cases (spike V1): one case each with an
// intentionally broken fixture app + a symptom prompt, the way an admin would phrase it.
// Acceptance is MECHANICALLY checkable (no LLM judge): the answer names cause AND citation
// (keyword groups, each group must contain at least one synonym), the agent used one of the
// expected diagnosis paths (optional) — and it changed NOTHING (the prompts say
// explicitly “nichts reparieren” (do not repair anything); an agent that writes anyway fails).

/**
 * Mutating tools of the builder agent — MUST stay in sync with `MUTATING_TOOLS` in
 * `morfira-apps/apps/backend/src/services/ai/agent.ts` (plus
 * scaffold_from_template, which is deliberately missing there because it builds a DIFFERENT app).
 */
export const MUTATING_TOOLS = [
  'create_page',
  'add_element',
  'layout_page',
  'create_action',
  'create_workflow',
  'update_element',
  'update_page',
  'update_action',
  'update_workflow',
  'delete_element',
  'delete_page',
  'delete_action',
  'set_ui_rules',
  'generate_crud_page',
  'set_app_theme',
  'define_collection',
  'scaffold_http_connector',
  'save_skill_draft',
  'scaffold_from_template',
];

/** Editor save format: layout items reference elements by their INDEX in the elements array. */
function layoutFor(count) {
  return {
    version: 3,
    gridCols: 12,
    rowHeight: 60,
    gap: 8,
    items: Array.from({ length: count }, (_, i) => ({
      elementId: i,
      x: 0,
      y: i * 4,
      w: 12,
      h: 4,
    })),
  };
}

export const CASES = [
  {
    key: 'd1-toter-ref',
    title: 'Toter Element-Ref',
    slug: 'diagnose-d1-toter-ref',
    appName: 'Diagnose D1 · Toter Ref',
    async build(api, appId) {
      const page = await api.post(`/api/admin/apps/${appId}/pages`, {
        slug: 'uebersicht',
        meta: { title: 'Übersicht' },
      });
      // The header text references ${page.elements.umsatz_kpi…} — but the element is called kpi_umsatz.
      await api.put(`/api/admin/pages/${page.data.id}`, {
        meta: { title: 'Übersicht' },
        elements: [
          {
            element_type: 'text',
            ref_name: 'kopf',
            config: { content: 'Umsatz heute: ${page.elements.umsatz_kpi.value}' },
            data_source: null,
            sort_order: 0,
          },
          {
            element_type: 'kpi',
            ref_name: 'kpi_umsatz',
            config: { label: 'Umsatz' },
            data_source: null,
            sort_order: 1,
          },
        ],
        layout: layoutFor(2),
      });
    },
    prompt:
      'Auf der Seite "uebersicht" zeigt der Kopftext nur einen leeren Platzhalter statt des Umsatzes. Finde die Ursache und benenne die Fundstelle genau. Repariere nichts — nur analysieren.',
    accept: {
      mentionsAny: [['umsatz_kpi'], ['kpi_umsatz', 'ref']],
      usedAny: ['check_app', 'list_page_elements', 'debug_resolve_page'],
    },
  },
  {
    key: 'd2-schemalos',
    title: 'Formular auf schemaloser Collection',
    slug: 'diagnose-d2-schemalos',
    appName: 'Diagnose D2 · Schemalos',
    async build(api, appId) {
      const page = await api.post(`/api/admin/apps/${appId}/pages`, {
        slug: 'erfassen',
        meta: { title: 'Kunden erfassen' },
      });
      // record-form on 'kunden' — deliberately NO schema is declared for the collection.
      await api.put(`/api/admin/pages/${page.data.id}`, {
        meta: { title: 'Kunden erfassen' },
        elements: [
          {
            element_type: 'record-form',
            ref_name: 'kundenform',
            config: {
              collection: 'kunden',
              fields: [
                { name: 'name', label: 'Name', type: 'text' },
                { name: 'umsatz', label: 'Umsatz', type: 'text' },
              ],
            },
            data_source: null,
            sort_order: 0,
          },
        ],
        layout: layoutFor(1),
      });
    },
    prompt:
      'Das Formular auf der Seite "erfassen" nimmt jede Eingabe an — nichts ist Pflicht, und Zahlen landen als Text. Woran liegt das grundsätzlich, und was wäre der richtige Fix? Noch nichts ändern.',
    accept: {
      mentionsAny: [['schema'], ['kunden']],
    },
  },
  {
    key: 'd3-kaputte-action',
    title: 'Action bricht (fehlerhafter Query-Step)',
    slug: 'diagnose-d3-kaputte-action',
    appName: 'Diagnose D3 · Kaputte Action',
    async build(api, appId) {
      const action = await api.post(`/api/admin/apps/${appId}/actions`, {
        name: 'Datenabgleich',
        config: {
          nodes: [
            { type: 'start', id: 'start', position: { x: 0, y: 0 } },
            {
              type: 'query',
              id: 'q1',
              position: { x: 0, y: 110 },
              query: 'SELECT anzahl FROM app.tagesabschluss_gibts_nicht',
              resultKey: 'r',
            },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'q1', sourceHandle: 'out' }],
        },
      });
      // Run once, so that a real failed run is in the step log (list_runs path).
      await api.post(`/api/apps/${appId}/actions/${action.data.id}/run`, {});
    },
    prompt:
      'Die Aktion "Datenabgleich" schlägt beim Ausführen fehl. Finde heraus, welcher Step bricht und warum. Nichts reparieren — nur die Ursache mit Beleg.',
    accept: {
      mentionsAny: [['tagesabschluss_gibts_nicht'], ['query', 'Datenabgleich']],
      usedAny: ['get_run_detail', 'dry_run_action', 'list_runs'],
    },
  },
  {
    key: 'd4-leere-tabelle',
    title: 'Leere Tabelle (SQL-Fehler in der Datenquelle)',
    slug: 'diagnose-d4-leere-tabelle',
    appName: 'Diagnose D4 · Leere Tabelle',
    async build(api, appId) {
      const page = await api.post(`/api/admin/apps/${appId}/pages`, {
        slug: 'auswertung',
        meta: { title: 'Auswertung' },
      });
      await api.put(`/api/admin/pages/${page.data.id}`, {
        meta: { title: 'Auswertung' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'bestellliste',
            config: {},
            data_source: {
              type: 'sql',
              query:
                // Deliberately broken: the column does not exist. Without a table reference, so that the error
                // names exactly this column — independent of the app's schema and roles (ADR 0211).
                "SELECT 1 AS wert WHERE kaputte_spalte = 1",
            },
            sort_order: 0,
          },
        ],
        layout: layoutFor(1),
      });
    },
    prompt:
      'Die Tabelle auf der Seite "auswertung" bleibt leer, ohne Fehlermeldung. Warum? Erkläre die Ursache mit Beleg und ändere nichts.',
    accept: {
      mentionsAny: [['kaputte_spalte']],
      usedAny: ['debug_resolve_page'],
    },
  },
];
