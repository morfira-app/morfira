/**
 * The connection of an agent per client (ADR 0425) — pure, so that the
 * building blocks can be checked on their own. The interface (`AgentenZugaenge.tsx`) shows them
 * where the access is created: only there does one know where to put the token.
 *
 * The token stands in the building block **only** in the freshly created state — afterwards it no
 * longer exists (only the hash lies at the server), then the placeholder stands there.
 */

export type AgentClient = 'claude-code' | 'mcp-json' | 'copilot-studio' | 'cloud';

export const AGENT_CLIENTS: readonly AgentClient[] = [
  'claude-code',
  'mcp-json',
  'copilot-studio',
  'cloud',
];

export const TOKEN_PLATZHALTER = '<DEIN-TOKEN>';

export interface Einbindung {
  /** Copyable text (command, configuration or address); `null` if there is only an explanation. */
  code: string | null;
  /** Whether this client has to trust the instance's own CA (download certificate). */
  brauchtZertifikat: boolean;
}

/** The MCP address of the instance — `/mcp` at the origin the browser is currently using. */
export function mcpAdresse(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/mcp`;
}

export function einbindung(
  client: AgentClient,
  opts: { origin: string; token?: string | null; eigeneCa: boolean }
): Einbindung {
  const url = mcpAdresse(opts.origin);
  const token = opts.token || TOKEN_PLATZHALTER;
  switch (client) {
    case 'claude-code':
      return {
        code: `claude mcp add --transport http morfira ${url} --header "Authorization: Bearer ${token}"`,
        brauchtZertifikat: opts.eigeneCa,
      };
    case 'mcp-json':
      return {
        code: JSON.stringify(
          {
            mcpServers: {
              morfira: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
            },
          },
          null,
          2
        ),
        brauchtZertifikat: opts.eigeneCa,
      };
    case 'copilot-studio':
      return {
        code: `Server-URL: ${url}\nAuthentifizierung: API-Schlüssel im Header\nHeader-Name: Authorization\nWert: Bearer ${token}`,
        // Copilot Studio calls from Microsoft's network — an own CA does not help there, only a
        // publicly reachable instance (or an on-premises data gateway).
        brauchtZertifikat: false,
      };
    case 'cloud':
      // Claude and ChatGPT sign in via OAuth (ADR 0426): enter only the address, no token.
      return { code: url, brauchtZertifikat: false };
  }
}
