import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAuthCookies,
  invalidateCachedCookies,
} from '../../src/infra/auth.js'
import { COOKIE_CACHE_FILE } from '../../src/infra/config.js'

const scraper = vi.hoisted(() => ({
  login: vi.fn<() => Promise<void>>(),
  isLoggedIn: vi.fn<() => Promise<boolean>>(),
  getCookies: vi.fn<() => Promise<{ key: string; value: string }[]>>(),
}))

vi.mock('@the-convocation/twitter-scraper', () => ({
  Scraper: vi.fn(function () {
    return scraper
  }),
}))
vi.mock('../../src/infra/cycletls.js', () => ({
  cycleTLSFetchWithProxy: vi.fn(),
}))

const credentials = { username: 'me', password: 'dummy' }
const loggedIn = { authToken: 'new-token', ct0: 'new-ct0', cached: false }
const DAY = 24 * 60 * 60 * 1000

function writeCache(overrides: Record<string, unknown> = {}) {
  fs.writeFileSync(
    COOKIE_CACHE_FILE,
    JSON.stringify({
      username: 'me',
      auth_token: 'old-token',
      ct0: 'old-ct0',
      savedAt: Date.now(),
      ...overrides,
    })
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  scraper.isLoggedIn.mockResolvedValue(true)
  scraper.getCookies.mockResolvedValue([
    { key: 'auth_token', value: 'new-token' },
    { key: 'ct0', value: 'new-ct0' },
  ])
})

afterEach(() => {
  vi.useRealTimers()
  invalidateCachedCookies()
})

describe('getAuthCookies', () => {
  it('uses a fresh cache of the same user without logging in', async () => {
    writeCache({ savedAt: Date.now() - 6 * DAY })

    await expect(getAuthCookies(credentials)).resolves.toEqual({
      authToken: 'old-token',
      ct0: 'old-ct0',
      cached: true,
    })
    expect(scraper.login).not.toHaveBeenCalled()
  })

  it.each([
    ['expired', { savedAt: Date.now() - 8 * DAY }],
    ['of another user', { username: 'other' }],
    ['structurally invalid', { ct0: 1 }],
  ])('logs in when the cache is %s', async (_name, overrides) => {
    writeCache(overrides)

    await expect(getAuthCookies(credentials)).resolves.toEqual(loggedIn)
  })

  it('logs in when the cache is corrupt, then caches the new cookies', async () => {
    fs.writeFileSync(COOKIE_CACHE_FILE, '{')

    await expect(getAuthCookies(credentials)).resolves.toEqual(loggedIn)
    await expect(getAuthCookies(credentials)).resolves.toMatchObject({
      authToken: 'new-token',
      cached: true,
    })
  })

  it('passes every credential to the login', async () => {
    await getAuthCookies({
      ...credentials,
      emailAddress: 'me@example.com',
      twoFactorSecret: 'totp',
    })

    expect(scraper.login).toHaveBeenCalledWith(
      'me',
      'dummy',
      'me@example.com',
      'totp'
    )
  })

  it.each(['503', 'Service Unavailable'])(
    'retries a "%s" login error',
    async (message) => {
      vi.useFakeTimers()
      scraper.login.mockRejectedValueOnce(new Error(message))

      const result = getAuthCookies(credentials)
      await vi.runAllTimersAsync()

      await expect(result).resolves.toEqual(loggedIn)
      expect(scraper.login).toHaveBeenCalledTimes(2)
    }
  )

  it('gives up after five 503 errors', async () => {
    vi.useFakeTimers()
    scraper.login.mockRejectedValue(new Error('503'))

    const assertion = expect(getAuthCookies(credentials)).rejects.toThrow('503')
    await vi.runAllTimersAsync()

    await assertion
    expect(scraper.login).toHaveBeenCalledTimes(5)
  })

  it('does not retry other login errors', async () => {
    scraper.login.mockRejectedValue(new Error('bad password'))

    await expect(getAuthCookies(credentials)).rejects.toThrow('bad password')
    expect(scraper.login).toHaveBeenCalledTimes(1)
  })

  it('fails without caching when the login did not succeed', async () => {
    scraper.isLoggedIn.mockResolvedValue(false)

    await expect(getAuthCookies(credentials)).rejects.toThrow('Login failed')
    expect(fs.existsSync(COOKIE_CACHE_FILE)).toBe(false)
  })

  it('fails without caching when a cookie is missing', async () => {
    scraper.getCookies.mockResolvedValue([{ key: 'ct0', value: 'x' }])

    await expect(getAuthCookies(credentials)).rejects.toThrow(
      'Failed to get auth_token or ct0'
    )
    expect(fs.existsSync(COOKIE_CACHE_FILE)).toBe(false)
  })
})
