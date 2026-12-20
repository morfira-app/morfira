import { render, screen, fireEvent } from '@testing-library/react'
import {
  RouterProvider,
  createMemoryHistory,
  createRoute,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { beforeEach, describe, expect, it } from 'vitest'

import { AppShell } from '../features/shell/AppShell'
import de from '../locales/de.json'
import en from '../locales/en.json'
import { I18nProvider, LANG_STORAGE_KEY, detectLang, translate, useT } from './i18n'

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') out[path] = value
    else Object.assign(out, flatten(value, path))
  }
  return out
}

const DE = flatten(de as Tree)
const EN = flatten(en as Tree)

// All app sources as raw text (tests and the locale files themselves are not scanned).
const SOURCES = Object.entries(
  import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
)
  .filter(([path]) => !path.includes('/locales/') && !/\.test\.tsx?$/.test(path))
  .map(([path, text]) => [path, text as string] as const)

const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort()

describe('locale files', () => {
  it('have the same keys in German and English', () => {
    expect(Object.keys(EN).sort()).toEqual(Object.keys(DE).sort())
  })

  it('use the same {{placeholders}} per key', () => {
    for (const key of Object.keys(DE)) {
      expect(placeholders(EN[key] ?? ''), key).toEqual(placeholders(DE[key] ?? ''))
    }
  })

  it('have no empty German text', () => {
    for (const [key, text] of Object.entries(DE)) expect(text.trim(), key).not.toBe('')
  })
})

describe('keys used in the sources', () => {
  // `t('key')` and `tk('key')` (the marker for keys kept in constants) with a literal key.
  const KEY_CALL = /(?<![\w.])tk?\(\s*(['"])([A-Za-z][\w.]*)\1/g

  it('exist in both language files', () => {
    const missing: string[] = []
    let used = 0
    for (const [path, text] of SOURCES) {
      for (const match of text.matchAll(KEY_CALL)) {
        const key = match[2]!
        used += 1
        if (!(key in DE)) missing.push(`${path}: ${key} (de)`)
        if (!(key in EN)) missing.push(`${path}: ${key} (en)`)
      }
    }
    expect(used).toBeGreaterThan(100)
    expect(missing).toEqual([])
  })
})

describe('no German text literal left in the sources', () => {
  // Deliberate exceptions, one entry each: [file suffix, exact literal, reason].
  const ALLOWED: [string, string, string][] = []

  const GERMAN_WORDS =
    /\b(Keine|Keiner|Neue|Neuer|Neues|und|oder|nicht|leer|wird|werden|nur|alle|noch|Datei|Fehler|Titel|Beschreibung|Anlegen|Speichern|Abbrechen|Löschen|Bearbeiten|Eingabe|Ausgabe|Zeitpunkt|Aktion|Übernehmen|Wähle|wählen|Versionen|Gedächtnis)\b/
  const UMLAUT = /[äöüÄÖÜß]/

  function withoutComments(text: string): string {
    return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  }

  function candidates(text: string): string[] {
    const code = withoutComments(text)
    const out: string[] = []
    for (const match of code.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
      out.push(match[1] ?? match[2] ?? match[3] ?? '')
    }
    // JSX text between tags / braces.
    for (const match of code.matchAll(/>([^<>{}=]*[A-Za-zÄÖÜäöüß][^<>{}]*)</g)) out.push(match[1]!)
    return out
  }

  it('scans the app sources at all', () => {
    expect(SOURCES.length).toBeGreaterThan(30)
  })

  it('finds none in string literals or JSX text of the app sources', () => {
    const found: string[] = []
    for (const [path, text] of SOURCES) {
      for (const literal of candidates(text)) {
        if (!UMLAUT.test(literal) && !GERMAN_WORDS.test(literal)) continue
        if (ALLOWED.some(([file, exact]) => path.endsWith(file) && literal === exact)) continue
        found.push(`${path}: ${literal.trim().slice(0, 60)}`)
      }
    }
    expect(found).toEqual([])
  })

  it('actually detects German (the guard itself works)', () => {
    expect(candidates(`<p title="Speichern">x</p>`)).toContain('Speichern')
    expect(candidates(`<p>Keine Einträge</p>`).some((c) => UMLAUT.test(c))).toBe(true)
  })
})

describe('language rule', () => {
  beforeEach(() => localStorage.clear())

  it('prefers the stored choice, then the browser language, then English', () => {
    expect(detectLang()).toBe('en') // jsdom: en-US
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'language')
    Object.defineProperty(window.navigator, 'language', { value: 'de-AT', configurable: true })
    expect(detectLang()).toBe('de')
    localStorage.setItem(LANG_STORAGE_KEY, 'en')
    expect(detectLang()).toBe('en')
    Object.defineProperty(window.navigator, 'language', { value: 'fr-FR', configurable: true })
    localStorage.clear()
    expect(detectLang()).toBe('en')
    if (original) Object.defineProperty(window.navigator, 'language', original)
  })

  it('translates with placeholders and falls back to German, then to the key', () => {
    expect(translate('de', 'assignment.count', { count: 3 })).toBe('3 zugewiesen')
    expect(translate('en', 'assignment.count', { count: 3 })).toBe('3 assigned')
    expect(translate('en', 'no.such.key')).toBe('no.such.key')
    expect(translate('de', 'common.save')).toBe('Speichern')
  })
})

describe('language switch', () => {
  function renderShell() {
    window.scrollTo = () => {} // jsdom does not implement it; the router restores scroll positions
    const rootRoute = createRootRoute({ component: AppShell })
    const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => null })
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    return render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
    )
  }

  it('switches the shell between German and English and remembers the choice', async () => {
    renderShell()
    expect(await screen.findByText('Abmelden')).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('de')

    fireEvent.click(screen.getByText('EN'))
    expect(await screen.findByText('Log out')).toBeInTheDocument()
    expect(screen.getByText('Agents')).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('en')
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('en')

    fireEvent.click(screen.getByText('DE'))
    expect(await screen.findByText('Abmelden')).toBeInTheDocument()
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('de')
  })

  it('useT outside a provider still translates', () => {
    function Probe() {
      const { t } = useT()
      return <span>{t('common.save')}</span>
    }
    render(<Probe />)
    expect(screen.getByText('Speichern')).toBeInTheDocument()
  })
})
