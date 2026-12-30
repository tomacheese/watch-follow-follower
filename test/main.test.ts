import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  logger: {
    info: vi.fn<(message: string) => void>(),
    warn: vi.fn(),
    error: vi.fn<(message: string, error: Error) => void>(),
    debug: vi.fn(),
  },
  getClient: vi.fn(),
  getUserByScreenName: vi.fn(),
  getAuthCookies: vi.fn(),
  invalidateCachedCookies: vi.fn(),
}))

vi.mock('@book000/node-utils', () => ({
  Logger: { configure: () => mocks.logger, closeAll: vi.fn() },
}))
vi.mock('twitter-openapi-typescript', () => ({
  TwitterOpenApi: class {
    getClientFromCookies = mocks.getClient
  },
}))
vi.mock('../src/infra/auth.js', () => ({
  getAuthCookies: mocks.getAuthCookies,
  invalidateCachedCookies: mocks.invalidateCachedCookies,
}))
vi.mock('../src/infra/cycletls.js', () => ({
  cycleTLSFetchWithProxy: vi.fn(),
  cleanupCycleTLS: vi.fn(),
}))

const configPath = process.env.CONFIG_PATH ?? ''
const outputDir = process.env.OUTPUT_DIR ?? ''
const targetDir = path.join(outputDir, 'me')

/** Fake X API client returning the given follower / following IDs. */
function client(followers: string[], following: string[] = []) {
  const item = (id: string) => ({
    user: { restId: id, legacy: { screenName: `user${id}` } },
  })
  const page = (ids: string[]) => () =>
    Promise.resolve({ data: { data: ids.map((id) => item(id)), cursor: {} } })
  return {
    getUserApi: () => ({
      getUserByScreenName: mocks.getUserByScreenName.mockImplementation(
        ({ screenName }: { screenName: string }) =>
          Promise.resolve({
            data: {
              ...item('100'),
              raw: {
                result: {
                  typename: 'UserUnavailable',
                  reason: screenName === 'me' ? '' : 'Suspended',
                },
              },
            },
          })
      ),
    }),
    getUserListApi: () => ({
      getFollowers: page(followers),
      getFollowing: page(following),
    }),
  }
}

/** Import `main.ts`, which runs on import, and wait until it has finished. */
async function run(): Promise<number | string | undefined> {
  vi.resetModules()
  process.exitCode = undefined
  await import('../src/main.js')
  await vi.waitFor(() => {
    expect(process.exitCode).toBeDefined()
  })
  const exitCode = process.exitCode
  process.exitCode = undefined
  return exitCode
}

function read(name: string) {
  return JSON.parse(fs.readFileSync(path.join(targetDir, name), 'utf8')) as {
    users: { id: string }[]
    followers: { added: { id: string }[]; removed: { id: string }[] }
  }
}

const savedFollowers = () => read('followers.json').users.map((u) => u.id)

const webhook = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.resetAllMocks()
  webhook.mockImplementation(() =>
    Promise.resolve(new Response(null, { status: 204 }))
  )
  vi.stubGlobal('fetch', webhook)
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      twitter: { username: 'me', password: 'dummy' },
      discord: { webhookUrl: 'https://discord.invalid/webhook' },
    })
  )
  mocks.getAuthCookies.mockResolvedValue({
    authToken: 't',
    ct0: 'c',
    cached: true,
  })
})

afterEach(() => {
  process.exitCode = undefined
  fs.rmSync(outputDir, { recursive: true, force: true })
})

describe('main', () => {
  it('saves snapshots without notifying on the first run', async () => {
    mocks.getClient.mockResolvedValue(client(['1'], ['2']))

    await expect(run()).resolves.toBe(0)

    expect(savedFollowers()).toEqual(['1'])
    expect(read('following.json').users).toHaveLength(1)
    expect(fs.existsSync(path.join(targetDir, 'diff.json'))).toBe(false)
    expect(webhook).not.toHaveBeenCalled()
  })

  it('notifies a change once, not again on an identical run', async () => {
    mocks.getClient.mockResolvedValue(client(['1']))
    await run()
    mocks.getClient.mockResolvedValue(client(['2']))

    await run()
    expect(webhook).toHaveBeenCalledTimes(1)
    expect(read('diff.json').followers).toMatchObject({
      added: [{ id: '2' }],
      removed: [{ id: '1' }],
    })

    await run()
    expect(webhook).toHaveBeenCalledTimes(1)
  })

  it('keeps the old snapshot when the notification fails, so it is retried', async () => {
    mocks.getClient.mockResolvedValue(client(['1']))
    await run()
    mocks.getClient.mockResolvedValue(client(['1', '2'], ['3']))
    webhook.mockResolvedValueOnce(new Response('down', { status: 500 }))

    await expect(run()).resolves.toBe(1)
    expect(savedFollowers()).toEqual(['1'])
    expect(read('following.json').users).toEqual([])

    await expect(run()).resolves.toBe(0)
    expect(webhook).toHaveBeenCalledTimes(2)
    expect(savedFollowers()).toEqual(['1', '2'])
  })

  it('records the status of removed users, looking each one up once', async () => {
    mocks.getClient.mockResolvedValue(client(['1', '2'], ['1']))
    await run()
    mocks.getClient.mockResolvedValue(client(['2', '3']))
    mocks.getUserByScreenName.mockClear()

    await run()

    const removed = [
      { id: '1', status: 'suspended', statusReason: 'Suspended' },
    ]
    expect(read('diff.json')).toMatchObject({
      followers: { removed },
      following: { removed },
    })
    // The target user, then the one removed user
    expect(mocks.getUserByScreenName.mock.calls).toEqual([
      [{ screenName: 'me' }],
      [{ screenName: 'user1' }],
    ])
  })

  it('still notifies and saves when a status lookup fails', async () => {
    mocks.getClient.mockResolvedValue(client(['1']))
    await run()
    const failing = client(['2'])
    const { getUserByScreenName } = failing.getUserApi()
    getUserByScreenName.mockImplementation(({ screenName }) =>
      screenName === 'me'
        ? Promise.resolve({
            data: { user: { restId: '100', legacy: { screenName } } },
          })
        : // 401 is not retried, which keeps the test fast
          Promise.reject(
            Object.assign(new Error('unauthorized'), {
              response: { status: 401 },
            })
          )
    )
    mocks.getClient.mockResolvedValue({
      ...failing,
      getUserApi: () => ({ getUserByScreenName }),
    })

    await expect(run()).resolves.toBe(0)

    expect(read('diff.json').followers.removed).toMatchObject([
      { id: '1', status: 'unknown' },
    ])
    expect(webhook).toHaveBeenCalledTimes(1)
    expect(savedFollowers()).toEqual(['2'])
    expect(mocks.logger.warn).not.toHaveBeenCalled()
    expect(mocks.logger.error).not.toHaveBeenCalled()
  })

  const unauthorized = Object.assign(new Error('unauthorized'), {
    response: { status: 401 },
  })

  it('logs in again once when cached cookies are rejected', async () => {
    mocks.getClient
      .mockRejectedValueOnce(unauthorized)
      .mockResolvedValue(client(['1']))

    await expect(run()).resolves.toBe(0)

    expect(mocks.invalidateCachedCookies).toHaveBeenCalledTimes(1)
    expect(mocks.getAuthCookies).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['fresh cookies are rejected', false, 1],
    ['the re-login is rejected too', true, 2],
  ])('fails when %s', async (_name, cached, attempts) => {
    mocks.getAuthCookies.mockResolvedValue({ cached })
    mocks.getClient.mockRejectedValue(unauthorized)

    await expect(run()).resolves.toBe(1)

    expect(mocks.getClient).toHaveBeenCalledTimes(attempts)
    expect(mocks.invalidateCachedCookies).toHaveBeenCalledTimes(attempts)
  })

  it.each(['366', '131'])(
    'does not log transient login error %s as an error',
    async (code) => {
      mocks.getAuthCookies.mockRejectedValue(
        new Error(`Authentication error (${code}): try later`)
      )

      await expect(run()).resolves.toBe(1)

      expect(mocks.logger.error).not.toHaveBeenCalled()
      expect(mocks.logger.warn).not.toHaveBeenCalled()
    }
  )

  it('logs other authentication errors as errors', async () => {
    mocks.getAuthCookies.mockRejectedValue(
      new Error('Authentication error (32): bad credentials')
    )

    await expect(run()).resolves.toBe(1)

    expect(mocks.logger.error).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['an Error', new Error('x'.repeat(5000))],
    ['a non-Error value', { body: 'x'.repeat(5000) }],
  ])('truncates %s before logging it', async (_name, thrown) => {
    mocks.getAuthCookies.mockRejectedValue(thrown)

    await expect(run()).resolves.toBe(1)

    const logged = mocks.logger.error.mock.lastCall?.[1]
    expect(logged?.message).toHaveLength(2000 + '... [truncated]'.length)
  })
})
