import { useTranslation } from 'react-i18next';

import AdminTabs, { type AdminTab } from './AdminTabs.js';
import AdminDataSources from './AdminDataSources.js';
import { AdminIntake } from './AdminIntake.js';
import AdminAppKi from './AdminAppKi.js';
import { AdminSecrets } from './AdminSecrets.js';
import { AdminMcpClients } from './AdminMcpClients.js';
import { ConnectionScopeProvider } from './connections/scope.js';
import { useBestandteil } from '../shared/use-bestandteil.js';

/**
 * “Verbindungen” (connections) bundle: external/intelligent integration under one nav entry — data sources
 * (external DBs + REST APIs), email/file intake, LLM connections, the associated secrets
 * and the MCP accesses through which foreign projects dock on read-only.
 *
 * The same page carries **both** levels (`global`): app-specific under “Admin – App” and cross-app
 * under “Admin – Global” (migration 107). Globally the tabs that exist only per app drop out — a
 * document intake always belongs to exactly one app, and an MCP access is already instance-wide.
 *
 * **The cross-app LLM connections** have been under “KI & Wissen › KI-Modelle” since ADR 0462
 * (tab “Verbindungen”), next to the core's models and assistants; `?tab=llm` of the instance leads
 * there via a tab alias. **At the level “Diese App” the tab stays** as “Diese App ›
 * KI” (`AdminAppKi`, ADR 0471): grants (read only), model defaults, usage and quota of the app.
 * There are no connections of its own anymore (ADR 0469), the build assistant lives in the panel.
 */
export default function AdminConnectionsPage({ global = false }: { global?: boolean }) {
  const { t } = useTranslation();
  // Built-in part of Morfira (ADR 0450): The bundle brings connectors, intakes and own AI connections
  // with it; the operator keeps the secrets (and the instance's MCP accesses).
  const bestandteil = useBestandteil();
  const bau = !global && bestandteil !== null;
  const tabs: AdminTab[] = [
    ...(bau
      ? []
      : [{ key: 'data-sources', label: t('dataSources.title'), Component: AdminDataSources }]),
    ...(global || bau ? [] : [{ key: 'intake', label: t('intake.title'), Component: AdminIntake }]),
    // “Diese App › KI” (ADR 0471): what the app may do, how and where it uses AI — also for built-in parts,
    // because grants, model defaults and quota are the operator's business, not part of the build.
    ...(global ? [] : [{ key: 'llm', label: t('appKi.reiter'), Component: AdminAppKi }]),
    { key: 'secrets', label: t('secrets.title'), Component: AdminSecrets },
    ...(global
      ? []
      : [{ key: 'mcp-clients', label: t('mcpClients.title'), Component: AdminMcpClients }]),
  ];
  return (
    <ConnectionScopeProvider global={global}>
      <AdminTabs tabs={tabs} bereich={global ? 'connections' : 'integrations'} />
    </ConnectionScopeProvider>
  );
}
