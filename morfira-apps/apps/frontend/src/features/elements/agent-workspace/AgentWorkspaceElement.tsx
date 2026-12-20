import AgentenArbeitsplatz from '../../agenten/AgentenArbeitsplatz.js';
import type { ElementProps } from '../registry.js';

/**
 * Element `agent-workspace` (ADR 0510): the agent workspace on a page — in the
 * Core administration for all agents, on the administration page of an app with `app` for its agents
 * (app managers build there what belongs to their app). The server checks permissions.
 */
export default function AgentWorkspaceElement({ element }: ElementProps) {
  const app = (element.config as { app?: unknown } | undefined)?.app;
  return (
    <AgentenArbeitsplatz
      {...(typeof app === 'string' && app.trim() ? { appSlug: app.trim() } : {})}
    />
  );
}
