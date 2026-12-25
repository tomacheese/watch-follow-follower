import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getRateLimitDelayMs,
  isAuthenticationError,
  withRetry,
} from '../../src/core/retry.js'

const NOW = new Date('2026-01-01T00:00:00Z')

function httpError(status: number, headers: Record<string, string> = {}) {
  return Object.assign(new Error(`HTTP ${status}`), {
    response: new Response(null, { status, headers }),
  })
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('isAuthenticationError', () => {
  it('is true only for a 401 response', () => {
    expect(isAuthenticationError(httpError(401))).toBe(true)
    expect(isAuthenticationError(httpError(403))).toBe(false)
    expect(isAuthenticationError(null)).toBe(false)
  })
})

describe('getRateLimitDelayMs', () => {
  it('returns null unless the status is 429', () => {
    expect(getRateLimitDelayMs(httpError(500))).toBeNull()
    expect(getRateLimitDelayMs(new Error('offline'))).toBeNull()
  })

  it('waits until the reset time plus a margin', () => {
    const reset = String(NOW.getTime() / 1000 + 60)

    expect(
      getRateLimitDelayMs(httpError(429, { 'x-rate-limit-reset': reset }))
    ).toBe(62_000)
  })

  it('waits at least one second plus the margin for a past reset time', () => {
    expect(
      getRateLimitDelayMs(httpError(429, { 'x-rate-limit-reset': '1' }))
    ).toBe(3000)
  })

  it.each<Record<string, string>>([{}, { 'x-rate-limit-reset': 'soon' }])(
    'falls back to 30 seconds with headers %o',
    (headers) => {
      expect(getRateLimitDelayMs(httpError(429, headers))).toBe(30_000)
    }
  )
})

describe('withRetry', () => {
  /** Run withRetry against an always-failing function and record call times. */
  async function failingCalls(
    error: Error,
    options: Parameters<typeof withRetry>[1]
  ) {
    const times: number[] = []
    const assertion = expect(
      withRetry(() => {
        times.push(Date.now() - NOW.getTime())
        return Promise.reject(error)
      }, options)
    ).rejects.toBe(error)
    await vi.runAllTimersAsync()
    await assertion
    return times
  }

  it('returns the first successful result', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('once'))
      .mockResolvedValue('ok')
    const result = withRetry(fn)
    await vi.runAllTimersAsync()

    await expect(result).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('backs off exponentially up to the cap and rethrows the last error', async () => {
    const times = await failingCalls(new Error('boom'), {
      maxRetries: 4,
      baseDelayMs: 100,
      maxDelayMs: 300,
    })

    expect(times).toEqual([0, 100, 300, 600])
  })

  it('does not retry an authentication error', async () => {
    await expect(failingCalls(httpError(401), {})).resolves.toEqual([0])
  })

  it('waits for the rate limit even beyond maxDelayMs', async () => {
    const times = await failingCalls(httpError(429), {
      maxRetries: 2,
      maxDelayMs: 10,
    })

    expect(times).toEqual([0, 30_000])
  })

  it('throws without calling the function when no attempt is allowed', async () => {
    const fn = vi.fn<() => Promise<void>>()

    await expect(
      withRetry(fn, { maxRetries: 0, operationName: 'noop' })
    ).rejects.toThrow('noop failed after 0 attempts')
    expect(fn).not.toHaveBeenCalled()
  })
})
