// Small own i18n module (no dependency): two flat-nested JSON files, `{{name}}` placeholders,
// a React context and a `useT()` hook. Language rule: stored choice → browser language → `en`.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

import de from '../locales/de.json'
import en from '../locales/en.json'

export type Lang = 'de' | 'en'
export const LANGS: Lang[] = ['de', 'en']
export const LANG_STORAGE_KEY = 'morfira-core.lang'

type Tree = { [key: string]: string | Tree }
type Params = Record<string, string | number>

export type TFunction = (key: string, params?: Params) => string

const DICTS: Record<Lang, Tree> = { de: de as Tree, en: en as Tree }

/** Marks a string as a translation key without translating it (for constants; `t(...)` later). */
export function tk(key: string): string {
  return key
}

function lookup(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

function interpolate(text: string, params?: Params): string {
  if (!params) return text
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  )
}

/** Translates without React; falls back to German, then to the key itself. */
export function translate(lang: Lang, key: string, params?: Params): string {
  const text = lookup(DICTS[lang], key) ?? lookup(DICTS.de, key) ?? key
  return interpolate(text, params)
}

export function readStoredLang(): Lang | null {
  try {
    const value = localStorage.getItem(LANG_STORAGE_KEY)
    return value === 'de' || value === 'en' ? value : null
  } catch {
    return null
  }
}

export function detectLang(): Lang {
  const stored = readStoredLang()
  if (stored) return stored
  const browser = typeof navigator !== 'undefined' ? (navigator.language ?? '').toLowerCase() : ''
  if (browser.startsWith('de')) return 'de'
  return 'en'
}

/** Locale for `toLocaleString` & co. — Core has no region setting. */
export function localeOf(lang: Lang): string {
  return lang === 'de' ? 'de-DE' : 'en-GB'
}

interface I18nValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: TFunction
  locale: string
}

const I18nContext = createContext<I18nValue | null>(null)

export function I18nProvider({ children, initial }: { children: ReactNode; initial?: Lang }) {
  const [lang, setLangState] = useState<Lang>(() => initial ?? detectLang())

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next)
    } catch {
      /* storage unavailable: the choice just lasts for this session */
    }
  }, [])

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      locale: localeOf(lang),
      t: (key, params) => translate(lang, key, params),
    }),
    [lang, setLang],
  )
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useT(): I18nValue {
  const value = useContext(I18nContext)
  if (!value) {
    // Outside a provider (e.g. an isolated component test): use the detected language.
    const lang = detectLang()
    return { lang, setLang: () => {}, locale: localeOf(lang), t: (key, params) => translate(lang, key, params) }
  }
  return value
}
