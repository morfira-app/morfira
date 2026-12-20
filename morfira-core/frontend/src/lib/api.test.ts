import { afterEach, describe, expect, it, vi } from 'vitest'

import { api, ApiError, clearKey, getStoredKey, storeKey } from './api'

describe('api client', () => {
  afterEach(() => {
    clearKey()
    vi.restoreAllMocks()
  })

  it('stores and clears the admin key', () => {
    storeKey('secret')
    expect(getStoredKey()).toBe('secret')
    clearKey()
    expect(getStoredKey()).toBeNull()
  })

  it('Admin-Schlüssel liegt nur im sessionStorage, ein alter localStorage-Rest verschwindet', () => {
    localStorage.setItem('morfira-core-admin-key', 'alter-wert')
    storeKey('neuer-wert')
    expect(sessionStorage.getItem('morfira-core-admin-key')).toBe('neuer-wert')
    expect(localStorage.getItem('morfira-core-admin-key')).toBeNull()
    expect(getStoredKey()).toBe('neuer-wert')
  })

  it('attaches the admin key header', async () => {
    storeKey('my-key')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    )
    await api.get('/api/v1/admin/settings')
    const headers = (fetchMock.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>
    expect(headers['X-Admin-Key']).toBe('my-key')
  })

  it('throws ApiError with code and message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'nope' }), { status: 404 }),
    )
    await expect(api.get('/missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'nope',
      status: 404,
    })
    await expect(api.get('/missing')).rejects.toBeInstanceOf(ApiError)
  })
})
