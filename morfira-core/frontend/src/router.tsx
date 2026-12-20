import {
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { lazy } from 'react'

import { AppShell } from './features/shell/AppShell'

const rootRoute = createRootRoute({ component: AppShell })

function page(path: string, loader: () => Promise<{ default: React.ComponentType }>) {
  return createRoute({ getParentRoute: () => rootRoute, path, component: lazy(loader) })
}

const routeTree = rootRoute.addChildren([
  page('/', () => import('./features/dashboard/DashboardPage')),
  page('/setups', () => import('./features/setups/SetupsPage')),
  page('/playground', () => import('./features/playground/PlaygroundPage')),
  page('/agents', () => import('./features/agents/AgentsPage')),
  page('/prompts', () => import('./features/prompts/PromptsPage')),
  page('/prompt-playground', () => import('./features/prompt-playground/PromptPlaygroundPage')),
  page('/tools', () => import('./features/tools/ToolsPage')),
  page('/knowledge', () => import('./features/knowledge/KnowledgePage')),
  page('/autonomy', () => import('./features/autonomy/AutonomyPage')),
  page('/monitoring', () => import('./features/monitoring/MonitoringPage')),
  page('/traces', () => import('./features/traces/TracesPage')),
  page('/eval', () => import('./features/eval/EvalPage')),
  page('/models', () => import('./features/models/ModelsPage')),
  page('/plugins', () => import('./features/plugins/PluginsPage')),
  page('/api-keys', () => import('./features/apikeys/ApiKeysPage')),
  page('/settings', () => import('./features/settings/SettingsPage')),
])

// `basepath` from the same source as the asset paths (`vite.config.ts` → `base`): otherwise
// the router would produce links to `/monitoring` instead of `/core/monitoring` and a click would land
// at Morfira.
export const router = createRouter({ routeTree, basepath: import.meta.env.BASE_URL })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
