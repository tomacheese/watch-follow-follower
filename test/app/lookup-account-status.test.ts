import { type TwitterOpenApiClient } from 'twitter-openapi-typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { user } from '../helpers.js'

const logger = vi.hoisted(() => ({
  info: vi.fn<(message: string) => void>(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}))
vi.mock('@book000/node-utils', () => ({
  Logger: { configure: () => logger },
}))

const { annotateRemovedUsers } =
  await import('../../src/app/lookup-account-status.js')

const noData = () => Promise.reject(new Error('No data'))
const found = (result: unknown) => () =>
  Promise.resolve({ data: { raw: { result } } })
const ids = (...entries: unknown[]) => {
  return () => Promise.resolve({ data: entries })
}

function client(
  byName: () => Promise<unknown>,
  byId: () => Promise<unknown> = ids(undefined),
  byRestId: () => Promise<unknown> = noData
) {
  const getUserByScreenName = vi.fn(byName)
  const getUsersVerifiedAvatars = vi.fn(byId)
  const getUserByRestId = vi.fn(byRestId)
  return {
    getUserByScreenName,
    getUsersVerifiedAvatars,
    getUserByRestId,
    api: {
      getUserApi: () => ({ getUserByScreenName, getUserByRestId }),
      getUsersApi: () => ({ getUsersVerifiedAvatars }),
    } as unknown as TwitterOpenApiClient,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** Run the lookup for user `1`, skipping retry delays. */
async function lookup(api: TwitterOpenApiClient) {
  vi.useFakeTimers()
  const result = annotateRemovedUsers(api, [user('1')])
  await vi.runAllTimersAsync()
  const [annotated] = await result
  return annotated
}

describe('annotateRemovedUsers', () => {
  it.each([
    ['Suspended', 'suspended'],
    ['Other', 'unavailable'],
  ])('classifies an unavailable user (%s)', async (reason, status) => {
    const fake = client(found({ typename: 'UserUnavailable', reason }))

    await expect(lookup(fake.api)).resolves.toMatchObject({
      status,
      statusReason: reason,
    })
  })

  it('reports an existing user as active', async () => {
    const fake = client(found({ typename: 'User', restId: '1' }))

    await expect(lookup(fake.api)).resolves.toEqual({
      ...user('1'),
      status: 'active',
    })
    expect(fake.getUsersVerifiedAvatars).not.toHaveBeenCalled()
  })

  it.each([
    ['the screen name is gone', noData],
    [
      'another account took the screen name',
      found({ typename: 'User', restId: '2' }),
    ],
  ])('checks the ID when %s', async (_name, byName) => {
    const renamed = client(byName, ids({ typename: 'User' }))
    await expect(lookup(renamed.api)).resolves.toMatchObject({
      status: 'active',
    })

    const deleted = client(byName)
    await expect(lookup(deleted.api)).resolves.toMatchObject({
      status: 'deleted',
    })
    expect(deleted.getUserByScreenName).toHaveBeenCalledTimes(1)
  })

  const unavailable = (reason: string, message?: string) =>
    found({ typename: 'UserUnavailable', reason, message })
  const byRestId = (result: () => Promise<unknown>) =>
    client(noData, ids({ typename: 'UserUnavailable' }), result)

  it.each([
    [
      'deactivated',
      unavailable('NoReason', 'User is deactivated'),
      { status: 'deleted' },
    ],
    [
      'suspended',
      unavailable('Suspended', 'x'),
      { status: 'suspended', statusReason: 'Suspended' },
    ],
    [
      'otherwise unavailable',
      unavailable('Other', 'x'),
      { status: 'unavailable', statusReason: 'Other', statusMessage: 'x' },
    ],
    [
      'unavailable without a message',
      unavailable('Other'),
      { status: 'unavailable', statusReason: 'Other' },
    ],
    [
      'an existing user',
      found({ typename: 'User', restId: '1' }),
      { status: 'active' },
    ],
  ])('classifies an unavailable ID entry (%s)', async (_name, result, want) => {
    const fake = byRestId(result)

    await expect(lookup(fake.api)).resolves.toStrictEqual({
      ...user('1'),
      ...want,
    })
    expect(fake.getUserByRestId).toHaveBeenCalledWith({ userId: '1' })
  })

  it.each([
    ['fails', noData],
    ['is unexpected', found(null)],
    ['is another user', found({ typename: 'User', restId: '2' })],
  ])('reports unknown when the ID result %s', async (_name, result) => {
    const fake = byRestId(result)

    await expect(lookup(fake.api)).resolves.toMatchObject({
      status: 'unknown',
    })
    expect(fake.getUserByRestId).toHaveBeenCalled()
  })

  it('reports a deactivated screen-name result as deleted', async () => {
    const fake = client(unavailable('NoReason', 'User is deactivated'))

    await expect(lookup(fake.api)).resolves.toStrictEqual({
      ...user('1'),
      status: 'deleted',
    })
  })

  const failure = () =>
    Promise.reject(
      Object.assign(new Error('secret user1'), { response: { status: 503 } })
    )

  it.each([
    ['the name lookup fails', client(failure)],
    ['the ID lookup fails', client(noData, failure)],
    ['the ID lookup returns nothing', client(noData, ids())],
    ['the ID entry is unexpected', client(noData, ids({ typename: 'X' }))],
    ['the response shape is unexpected', client(found(null))],
  ])('reports unknown when %s', async (_name, fake) => {
    const result = await lookup(fake.api)

    expect(result.status).toBe('unknown')
    expect(result).not.toHaveProperty('statusReason')
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.info.mock.calls.join(',')).not.toContain('user1')
  })

  it('keeps the input order', async () => {
    const fake = client(found({ typename: 'UserUnavailable', reason: 'x' }))

    const result = await annotateRemovedUsers(fake.api, [user('2'), user('1')])

    expect(result.map((u) => u.id)).toEqual(['2', '1'])
  })
})
