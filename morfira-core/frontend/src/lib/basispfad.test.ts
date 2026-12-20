import { describe, expect, it } from 'vitest'

import { withBase } from './api'

/**
 * This UI is served under a prefix (`/core/`), not at the root.
 *
 * From 2026-08-13 to 2026-09-19 it was therefore unusable: the built HTML pointed to
 * `/assets/…`, the browser thereby asked the root of the TLS entry, and Morfira answers
 * there — 404 for the script, white page. The same trap applied to every data call:
 * `/api/v1/admin/…` ended up at Apps instead of Core. Nobody reported it, because the
 * HTML shell did arrive.
 *
 * The prefix is in one place (`vite.config.ts` → `base`) and reaches
 * `import.meta.env.BASE_URL` from there. These tests hold together the two ways in which it
 * can get lost.
 */

/** All source files as text — via Vite, so that the test does without Node types. */
const quellen = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('Basispfad', () => {
  it('stellt absoluten Adressen den Basispfad voran', () => {
    // In the test (dev mode) BASE_URL is `/`, so the call stays unchanged — what is checked
    // here is the form, not the value: no double slashes, no lost path.
    expect(withBase('/api/v1/admin/settings')).toMatch(/^(\/core)?\/api\/v1\/admin\/settings$/)
  })

  it('lässt absolute URLs und relative Pfade unangetastet', () => {
    expect(withBase('https://example.test/api/v1/x')).toBe('https://example.test/api/v1/x')
    expect(withBase('assets/logo.svg')).toBe('assets/logo.svg')
  })

  it('schickt keinen fetch-Aufruf ohne Basispfad los', () => {
    // `api.ts` sets it centrally — but streaming and upload bypass `api.ts` and
    // call `fetch` directly. Exactly these four places were forgotten on the first attempt.
    const ohne: string[] = []
    for (const [pfad, inhalt] of Object.entries(quellen)) {
      if (pfad.endsWith('lib/api.ts') || /\.test\.tsx?$/.test(pfad)) continue
      inhalt.split('\n').forEach((text, i) => {
        if (/fetch\(\s*[`'"]\//.test(text) && !text.includes('withBase')) {
          ohne.push(`${pfad}:${i + 1}: ${text.trim().slice(0, 80)}`)
        }
      })
    }
    expect(
      ohne,
      'fetch mit absolutem Pfad braucht withBase(), sonst fragt der Browser die falsche Hälfte'
    ).toEqual([])
  })
})
