// Fetch wrapper: attaches the admin key, unwraps errors into ApiError.
// The admin key also satisfies normal API auth (backend superset rule).

import { detectLang } from './i18n'

const KEY_STORAGE = 'morfira-core-admin-key'

// The admin key lives only as long as the tab (sessionStorage), not indefinitely
// (localStorage) — Core ADR-038. This UI sits behind Caddy under `/core/` on the
// **same origin** as Morfira; anything that may ever run script there would read a
// permanently stored key weeks later. A remnant of the old storage is removed on first
// access instead of lingering.
function dropLegacyKey(): void {
  try {
    localStorage.removeItem(KEY_STORAGE)
  } catch {
    // Storage blocked (private window) — then there is nothing stored there either.
  }
}

export function getStoredKey(): string | null {
  dropLegacyKey()
  return sessionStorage.getItem(KEY_STORAGE)
}

export function storeKey(key: string): void {
  dropLegacyKey()
  sessionStorage.setItem(KEY_STORAGE, key)
}

export function clearKey(): void {
  dropLegacyKey()
  sessionStorage.removeItem(KEY_STORAGE)
}

export class ApiError extends Error {
  code: string
  status: number

  constructor(status: number, code: string, message: string) {
    super(message)
    this.code = code
    this.status = status
  }
}

export function authHeaders(): Record<string, string> {
  const key = getStoredKey()
  return key ? { 'X-Admin-Key': key } : {}
}

/**
 * Prepends to every call the base path under which this UI is served.
 *
 * Without it the browser asks `https://host/api/v1/admin/…` — and behind the
 * TLS proxy **Morfira** answers there, not Core. The path comes from `vite.config.ts` (`base`) and is
 * `/` in the dev server and `/core/` in the build; the result is thus here as there an address that
 * leads to the own backend.
 */
export function withBase(path: string): string {
  if (!path.startsWith('/')) return path // already relative or absolute with a scheme
  const basis = import.meta.env.BASE_URL.replace(/\/$/, '')
  return basis ? `${basis}${path}` : path
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  // The UI's language, not the browser's: texts the server writes for a person (setting
  // descriptions, Mehrsprachigkeit AP12) follow the language chosen in the sidebar (ADR-112).
  const headers: Record<string, string> = { ...authHeaders(), 'Accept-Language': detectLang() }
  let payload: BodyInit | undefined
  if (body instanceof FormData) {
    payload = body
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const response = await fetch(withBase(path), { method, headers, body: payload })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new ApiError(
      response.status,
      (data as { code?: string }).code ?? 'ERROR',
      (data as { message?: string }).message ?? `HTTP ${response.status}`,
    )
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}
