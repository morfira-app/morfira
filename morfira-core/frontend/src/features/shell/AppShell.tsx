import { Link, Outlet, useRouterState } from '@tanstack/react-router'

import { clearKey } from '../../lib/api'
import { tk, useT } from '../../lib/i18n'
import { Button } from '../ui/primitives'
import { LangSwitch } from './LangSwitch'

const NAV = [
  { to: '/', label: tk('nav.dashboard') },
  { to: '/setups', label: tk('nav.setups') },
  { to: '/playground', label: tk('nav.playground') },
  { to: '/agents', label: tk('nav.agents') },
  { to: '/prompts', label: tk('nav.prompts') },
  { to: '/prompt-playground', label: tk('nav.promptPlayground') },
  { to: '/tools', label: tk('nav.tools') },
  { to: '/knowledge', label: tk('nav.knowledge') },
  { to: '/autonomy', label: tk('nav.autonomy') },
  { to: '/monitoring', label: tk('nav.monitoring') },
  { to: '/traces', label: tk('nav.traces') },
  { to: '/eval', label: tk('nav.eval') },
  { to: '/models', label: tk('nav.models') },
  { to: '/plugins', label: tk('nav.plugins') },
  { to: '/api-keys', label: tk('nav.apiKeys') },
  { to: '/settings', label: tk('nav.settings') },
]

export function AppShell() {
  const { t } = useT()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return (
    <div className="flex min-h-screen bg-slate-100">
      <aside className="flex w-52 flex-col border-r border-slate-200 bg-white">
        <div className="px-4 py-4 text-lg font-bold text-indigo-700">Morfira Core</div>
        <nav className="flex-1 space-y-0.5 px-2">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className={`block rounded-md px-3 py-1.5 text-sm font-medium ${
                pathname === item.to
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t(item.label)}
            </Link>
          ))}
        </nav>
        <div className="m-2 space-y-2">
          <LangSwitch />
          <Button
            variant="ghost"
            className="w-full text-left"
            onClick={() => {
              clearKey()
              window.location.reload()
            }}
          >
            {t('shell.logout')}
          </Button>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto p-6">
        <Outlet />
      </main>
    </div>
  )
}
