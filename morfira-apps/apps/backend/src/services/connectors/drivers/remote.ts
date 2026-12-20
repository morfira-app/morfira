import { registerDriver } from '../registry.js';
import { assertPluginUrl } from '../../actions/url-guard.js';
import { guardedFetch, readBodyText } from '../../http-fetch.js';
import type { ConnectorDriver, ConnectorRecord } from '../types.js';

/**
 * `remote` connector driver (Agentic Low Code, stage C / AL6 — connector variant of the
 * `remote_call` step). Instead of addressing a DB directly, it delegates the already read-only-checked,
 * parameterized SQL over a stable HTTP contract to an **operator-provided service**
 * (own container/process) that encapsulates an exotic data source type not wired into the core.
 *
 * **Security boundary = process boundary** (like `steps-remote.ts`): a crashing/slow service
 * only degrades the query (error/timeout), never takes down the backend. Guarantees at the adapter:
 *  - **Read-only:** `assertReadOnly` already runs in the connector service before the driver; the service
 *    only gets SELECT/WITH and does not execute any write statements itself.
 *  - **SSRF:** `assertPluginUrl` blocks non-http(s) targets + the link-local/metadata range. Unlike
 *    `remote_call` (skill-driven, capability-gated) the connector is **admin-created** — the
 *    actual target restriction is the admin-curated connector record itself (as with every
 *    other connector type); a `net:plugin:<host>` skill grant is not required here.
 *  - **Auth:** optional bearer token via `secret_ref` (secrets seam) — plaintext never travels in the DB.
 */

const REMOTE_TIMEOUT_MS = 30_000;
const CONTRACT_VERSION = '1';

/** Builds the service URL from the connector connection metadata (host/port/ssl + options.path). */
function buildServiceUrl(c: ConnectorRecord): string {
  const scheme = c.config.ssl ? 'https' : 'http';
  const port = c.config.port !== undefined ? `:${c.config.port}` : '';
  const rawPath = c.config.options?.['path'];
  const path = typeof rawPath === 'string' && rawPath.length > 0 ? rawPath : '/query';
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${scheme}://${c.config.host}${port}${normalizedPath}`;
}

const remoteDriver: ConnectorDriver = {
  async query(connector, sqlText, values) {
    const url = buildServiceUrl(connector);
    await assertPluginUrl(url, { resolveDns: true });

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-morfira-plugin-contract': CONTRACT_VERSION,
    };
    if (connector.password !== undefined) {
      headers['authorization'] = `Bearer ${connector.password}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);
    try {
      // Internal service (ADR 0170): no redirect, response read with a size limit.
      const { response: res } = await guardedFetch(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            database: connector.config.database,
            ...(connector.config.user !== undefined ? { user: connector.config.user } : {}),
            sql: sqlText,
            values,
          }),
          signal: controller.signal,
        },
        { kind: 'internal', label: 'remote connector' }
      );
      const text = await readBodyText(res, url);
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      if (!res.ok) {
        throw new Error(`remote connector: plugin service returned HTTP ${res.status}`);
      }
      if (body && typeof body === 'object' && 'error' in body) {
        throw new Error(`remote connector: ${String((body as { error: unknown }).error)}`);
      }
      const rows =
        body && typeof body === 'object' && 'rows' in body
          ? (body as { rows: unknown }).rows
          : body;
      if (!Array.isArray(rows)) {
        throw new Error('remote connector: plugin service did not return a `rows` array');
      }
      return rows;
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error('remote connector: plugin service timed out', { cause: err });
      }
      throw err instanceof Error
        ? err
        : new Error(`remote connector: ${String(err)}`, { cause: err });
    } finally {
      clearTimeout(timer);
    }
  },
};

registerDriver('remote', remoteDriver);

export { remoteDriver, buildServiceUrl };
