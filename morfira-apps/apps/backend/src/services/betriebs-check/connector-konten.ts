import { pool } from '../../db/pool.js';
import { registerBetriebsCheck } from './register.js';

/**
 * Operations check “Verbundene Konten” (connected accounts) (ADR 0442): an active connector with `auth.kind =
 * 'oauth2_user'` whose connection is missing or was ended by the provider (`invalid_grant`, no
 * refresh token) makes every run through it fail — and nobody would see it until a run reports it.
 * Not covered: a token address changed after connecting (the list of REST APIs shows that,
 * because it can only be recognized with resolved placeholders).
 */
registerBetriebsCheck({
  key: 'connectorKonten',
  thema: 'betrieb',
  schwere: 'sollte',
  async pruefe() {
    const res = await pool.query<{
      name: string;
      app_slug: string | null;
      app_name: string | null;
      status: string | null;
      status_reason: string | null;
    }>(
      `SELECT c.name, a.slug AS app_slug, a.name AS app_name, o.status, o.status_reason
         FROM app.application_http_connector c
         LEFT JOIN app.application a ON a.id = c.app_id
         LEFT JOIN app.application_http_connector_oauth o ON o.connector_id = c.id
        WHERE c.is_active AND c.config->'auth'->>'kind' = 'oauth2_user'
          AND (o.connector_id IS NULL OR o.status <> 'connected')
        ORDER BY c.app_id NULLS FIRST, c.name`
    );
    if (res.rows.length === 0) return { status: 'ok' };
    const neu = res.rows.some((r) => r.status === 'reconnect_required');
    const erster = res.rows[0]!;
    return {
      status: 'todo',
      grund: neu ? 'neuVerbinden' : 'nichtVerbunden',
      detail: res.rows
        .map(
          (r) =>
            `${r.name}${r.app_name ? ` (${r.app_name})` : ''}: ${
              r.status === null ? 'not connected' : `reconnect (${r.status_reason ?? '?'})`
            }`
        )
        .join(' · '),
      // In the person's language: the names per kind, raw (ADR 0591).
      detailKey: 'kontenOffen',
      detailWerte: {
        nichtVerbunden:
          res.rows
            .filter((r) => r.status === null)
            .map((r) => `${r.name}${r.app_name ? ` (${r.app_name})` : ''}`)
            .join(', ') || '–',
        neuVerbinden:
          res.rows
            .filter((r) => r.status !== null)
            .map(
              (r) => `${r.name}${r.app_name ? ` (${r.app_name})` : ''} (${r.status_reason ?? '?'})`
            )
            .join(', ') || '–',
      },
      href: erster.app_slug
        ? `/${erster.app_slug}/admin/integrations`
        : '/admin-global/connections',
      tab: 'data-sources',
    };
  },
});
