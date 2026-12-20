import { httpConnectorConfigSchema } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { registerBetriebsCheck } from './register.js';

/**
 * Operations check “REST-APIs mit ungültigem Deskriptor” (REST APIs with an invalid descriptor) (Apps ADR 0444, final round R4): a new
 * rule (method overrides in `defaultHeaders`, control characters, field paths) makes an already
 * stored connector invalid — it no longer loads, and every fetch through it fails. Before and after
 * rolling out an operator should see whether and which ones are affected, instead of learning it on a page.
 * It is checked with the same schema that every fetch uses.
 */
registerBetriebsCheck({
  key: 'connectorGueltig',
  thema: 'betrieb',
  schwere: 'sollte',
  async pruefe() {
    const res = await pool.query<{
      name: string;
      config: unknown;
      app_slug: string | null;
      app_name: string | null;
    }>(
      `SELECT c.name, c.config, a.slug AS app_slug, a.name AS app_name
         FROM app.application_http_connector c
         LEFT JOIN app.application a ON a.id = c.app_id
        ORDER BY c.app_id NULLS FIRST, c.name`
    );
    const ungueltig = res.rows
      .map((r) => ({ r, p: httpConnectorConfigSchema.safeParse(r.config) }))
      .filter((x) => !x.p.success);
    if (ungueltig.length === 0) return { status: 'ok' };
    const erster = ungueltig[0]!.r;
    return {
      status: 'todo',
      grund: 'ungueltig',
      werte: { anzahl: ungueltig.length },
      detail: ungueltig
        .map(({ r, p }) => {
          const issue = p.success ? undefined : p.error.issues[0];
          return `${r.name}${r.app_name ? ` (${r.app_name})` : ''}: ${issue?.path.join('.') || 'config'}`;
        })
        .join(' · '),
      href: erster.app_slug
        ? `/${erster.app_slug}/admin/integrations`
        : '/admin-global/connections',
      tab: 'data-sources',
    };
  },
});
