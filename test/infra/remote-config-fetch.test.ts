import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGuardedFetch } from '../../src/infra/remote-config-fetch.js'

const BASE = 'https://raw.githubusercontent.com/fa0311/'
const HEADER_URL = `${BASE}latest-user-agent/main/header.json`
const PLACEHOLDER_URL = `${BASE}twitter-openapi/main/placeholder.json`
const PAIR_URL = `${BASE}x-client-transaction-pair-dict/main/pair.json`
const CACHE_DIR = path.join(process.env.OUTPUT_DIR ?? '', 'remote-config-cache')

const header = { 'chrome-fetch': {} }
const placeholder = {
  UserByScreenName: { queryId: 'a' },
  Followers: { queryId: 'b' },
  Following: { queryId: 'c' },
}
const pair = [{ animationKey: 'k', verification: 'v' }]

function respond(body: string, init?: ResponseInit) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, init)))
}

/** Call the guarded fetch and let every retry delay elapse. */
async function guarded(base: typeof fetch, url: string) {
  const result = createGuardedFetch(base)(url).then(
    async (response) => (await response.json()) as unknown
  )
  result.catch(() => null)
  await vi.runAllTimersAsync()
  return result
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(CACHE_DIR, { recursive: true, force: true })
})

describe('createGuardedFetch', () => {
  it('passes other URLs straight through', async () => {
    const response = new Response('<html>', { status: 500 })
    const base = vi.fn<typeof fetch>(() => Promise.resolve(response))

    await expect(
      createGuardedFetch(base)('https://x.example/api')
    ).resolves.toBe(response)
    expect(base).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['header.json', HEADER_URL, header],
    ['placeholder.json', PLACEHOLDER_URL, placeholder],
    ['pair.json', PAIR_URL, pair],
  ])('returns and caches a valid %s', async (basename, url, data) => {
    await expect(guarded(respond(JSON.stringify(data)), url)).resolves.toEqual(
      data
    )
    expect(
      JSON.parse(fs.readFileSync(path.join(CACHE_DIR, basename), 'utf8'))
    ).toEqual(data)
  })

  it.each([
    ['an error status', HEADER_URL, '{}', { status: 503 }, 'status 503'],
    [
      'an HTML page',
      HEADER_URL,
      '<html>',
      { headers: { 'content-type': 'text/html' } },
      'HTML content',
    ],
    ['broken JSON', HEADER_URL, '{', {}, 'not valid JSON'],
    ['a non-object header', HEADER_URL, '[]', {}, 'not an object'],
    ['a header without chrome-fetch', HEADER_URL, '{}', {}, 'chrome-fetch'],
    ['a non-object placeholder', PLACEHOLDER_URL, '1', {}, 'not an object'],
    [
      'a placeholder without operations',
      PLACEHOLDER_URL,
      '{"Followers":{}}',
      {},
      'Followers.queryId',
    ],
    ['an empty pair list', PAIR_URL, '[]', {}, 'non-empty array'],
    ['a non-object pair item', PAIR_URL, '[1]', {}, 'index 0'],
    ['an incomplete pair item', PAIR_URL, '[{}]', {}, 'animationKey'],
  ])(
    'rejects %s after three attempts when there is no cache',
    async (_name, url, body, init, message) => {
      const base = respond(body, init)

      await expect(guarded(base, url)).rejects.toThrow(message)
      expect(base).toHaveBeenCalledTimes(3)
    }
  )

  it('falls back to the last good response and does not overwrite it', async () => {
    await guarded(respond(JSON.stringify(header)), HEADER_URL)

    await expect(guarded(respond('{}'), HEADER_URL)).resolves.toEqual(header)
    await expect(guarded(respond('{}'), HEADER_URL)).resolves.toEqual(header)
  })

  it('rethrows the fetch error when the cache is corrupt', async () => {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    fs.writeFileSync(path.join(CACHE_DIR, 'header.json'), '{')

    await expect(guarded(respond('{}'), HEADER_URL)).rejects.toThrow(
      'chrome-fetch'
    )
  })

  it('still returns data when the cache cannot be written', async () => {
    vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw new Error('read-only')
    })

    await expect(
      guarded(respond(JSON.stringify(header)), HEADER_URL)
    ).resolves.toEqual(header)
  })
})
