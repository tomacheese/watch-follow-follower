import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanupCycleTLS,
  cycleTLSFetchWithProxy,
} from '../../src/infra/cycletls.js'

interface Options {
  body?: string
  headers: Record<string, string>
  userAgent: string
  proxy?: string
}

const client = vi.hoisted(() =>
  Object.assign(
    vi.fn<
      (
        url: string,
        options: Options,
        method: string
      ) => Promise<{ status: number; headers: object; data: unknown }>
    >(),
    { exit: vi.fn<() => Promise<void>>() }
  )
)

vi.mock('cycletls', () => ({ default: () => Promise.resolve(client) }))
vi.mock('@the-convocation/twitter-scraper/cycletls', () => ({
  cycleTLSExit: vi.fn(),
}))

const URL_ = 'https://x.example/path'

/** Perform a request and return the arguments CycleTLS received. */
async function send(init?: RequestInit, input: RequestInfo | URL = URL_) {
  await cycleTLSFetchWithProxy(input, init)
  const [url, options, method] = client.mock.lastCall ?? []
  return { url, options, method }
}

beforeEach(() => {
  client.mockReset()
  client.mockResolvedValue({ status: 200, headers: {}, data: '' })
})

describe('cycleTLSFetchWithProxy request', () => {
  it.each([URL_, new URL(URL_), new Request(URL_)])(
    'accepts %o as input',
    async (input) => {
      const sent = await send(undefined, input)

      expect(sent).toMatchObject({ url: URL_, method: 'get' })
    }
  )

  it.each<[string, HeadersInit]>([
    ['a Headers instance', new Headers({ 'x-a': '1' })],
    ['a plain object', { 'x-a': '1' }],
    [
      'an iterable without entries()',
      {
        [Symbol.iterator]: () => [['x-a', '1']].values(),
      } as unknown as HeadersInit,
    ],
  ])('converts headers given as %s', async (_name, headers) => {
    const { options } = await send({ headers })

    expect(options?.headers).toEqual({ 'x-a': '1' })
  })

  // Known bug: an array also has `entries()`, so it is read as index/pair
  // entries and the array branch in `cycletls.ts` is unreachable. Callers in
  // this app pass `Headers` or plain objects. Make this a normal test once fixed.
  it.fails('converts headers given as an array', async () => {
    const { options } = await send({ headers: [['x-a', '1']] })

    expect(options?.headers).toEqual({ 'x-a': '1' })
  })

  it.each<[string, BodyInit, string]>([
    ['string', 'raw', 'raw'],
    ['URLSearchParams', new URLSearchParams({ a: 'b c' }), 'a=b+c'],
    ['other', { a: 1 } as unknown as BodyInit, '{"a":1}'],
  ])('serializes a %s body', async (_name, body, expected) => {
    const { options, method } = await send({ method: 'POST', body })

    expect(options?.body).toBe(expected)
    expect(method).toBe('post')
  })

  it('uses the caller user agent over the default', async () => {
    const sent = await send()
    expect(sent.options?.userAgent).toContain('Chrome/')
    const { options } = await send({ headers: { 'user-agent': 'custom' } })
    expect(options?.userAgent).toBe('custom')
  })

  it.each([
    [undefined, undefined],
    ['proxy.example:8080', 'http://proxy.example:8080'],
    ['https://proxy.example', 'https://proxy.example'],
  ])('maps PROXY_SERVER=%s', async (server, expected) => {
    vi.stubEnv('PROXY_SERVER', server)

    const sent = await send()
    expect(sent.options?.proxy).toBe(expected)
  })

  it('adds encoded proxy credentials', async () => {
    vi.stubEnv('PROXY_SERVER', 'proxy.example:8080')
    vi.stubEnv('PROXY_USERNAME', 'user')
    vi.stubEnv('PROXY_PASSWORD', 'p@ss')

    const sent = await send()
    expect(sent.options?.proxy).toBe('http://user:p%40ss@proxy.example:8080/')
  })

  it('rejects an invalid proxy URL without leaking the password', async () => {
    vi.stubEnv('PROXY_SERVER', 'bad host')
    vi.stubEnv('PROXY_USERNAME', 'user')
    vi.stubEnv('PROXY_PASSWORD', 'secret')

    await expect(send()).rejects.toThrow(
      /^Invalid PROXY_SERVER URL(?!.*secret)/
    )
    expect(client).not.toHaveBeenCalled()
  })
})

describe('cycleTLSFetchWithProxy response', () => {
  it('rebuilds status, headers and a JSON body', async () => {
    client.mockResolvedValue({
      status: 429,
      headers: { 'x-one': 'a', 'set-cookie': ['b=1', 'c=2'] },
      data: { ok: false },
    })

    const response = await cycleTLSFetchWithProxy(URL_)

    expect(response.status).toBe(429)
    expect(response.headers.get('x-one')).toBe('a')
    expect(response.headers.get('set-cookie')).toBe('b=1, c=2')
    await expect(response.json()).resolves.toEqual({ ok: false })
  })

  it.each([
    ['text', 'text'],
    [null, ''],
  ])('turns data %o into the body %o', async (data, body) => {
    client.mockResolvedValue({ status: 200, headers: {}, data })

    const response = await cycleTLSFetchWithProxy(URL_)

    await expect(response.text()).resolves.toBe(body)
  })
})

describe('cleanupCycleTLS', () => {
  it('does not throw when the client fails to exit', async () => {
    await send()
    client.exit.mockRejectedValue(new Error('gone'))

    await expect(cleanupCycleTLS()).resolves.toBeUndefined()
    expect(client.exit).toHaveBeenCalledTimes(1)
  })
})
