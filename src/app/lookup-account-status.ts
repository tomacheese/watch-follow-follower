import { Logger } from '@book000/node-utils'
import { type TwitterOpenApiClient } from 'twitter-openapi-typescript'
import { withRetry } from '../core/retry.js'
import {
  type AccountStatus,
  type RemovedUser,
  type UserSnapshot,
} from '../core/types.js'

const logger = Logger.configure('lookup-account-status')

const RETRY_OPTIONS = {
  maxRetries: 2,
  baseDelayMs: 2000,
  operationName: 'Look up removed user',
}

interface Status {
  status: AccountStatus
  statusReason?: string
  statusMessage?: string
}

function classifyUnavailable({
  reason,
  message,
}: {
  reason?: string
  message?: string
}): Status {
  if (reason === 'Suspended') {
    return { status: 'suspended', statusReason: reason }
  }
  if (/deactivated/i.test(message ?? '')) return { status: 'deleted' }
  return {
    status: 'unavailable',
    statusReason: reason,
    ...(message && { statusMessage: message }),
  }
}

async function lookupStatus(
  client: TwitterOpenApiClient,
  user: UserSnapshot
): Promise<Status> {
  // "No data" means no account has this screen name. It is an answer, so it is not retried.
  const byName = await withRetry(async () => {
    try {
      return await client
        .getUserApi()
        .getUserByScreenName({ screenName: user.screenName })
    } catch (error) {
      if (error instanceof Error && error.message === 'No data') return null
      throw error
    }
  }, RETRY_OPTIONS)

  if (byName) {
    const result = byName.data.raw.result
    if (result?.typename === 'UserUnavailable') {
      return classifyUnavailable(result)
    }
    if (result?.typename !== 'User') return { status: 'unknown' }
    if (result.restId === user.id) return { status: 'active' }
  }

  // The screen name alone cannot tell a renamed account from a deleted one.
  const byId = await withRetry(
    () => client.getUsersApi().getUsersVerifiedAvatars({ userIds: [user.id] }),
    RETRY_OPTIONS
  )
  const entries: ({ typename?: string } | undefined)[] = byId.data
  if (entries.length === 0) return { status: 'unknown' }
  if (entries[0] === undefined) return { status: 'deleted' }
  if (entries[0].typename === 'User') return { status: 'active' }
  if (entries[0].typename !== 'UserUnavailable') return { status: 'unknown' }

  // The entry carries no reason, so ask for the account itself.
  const byRestId = await withRetry(
    () =>
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- only this method tells why an ID is unavailable
      client.getUserApi().getUserByRestId({ userId: user.id }),
    RETRY_OPTIONS
  )
  const result = byRestId.data.raw.result
  if (result?.typename === 'UserUnavailable') return classifyUnavailable(result)
  if (result?.typename === 'User' && result.restId === user.id) {
    return { status: 'active' }
  }
  return { status: 'unknown' }
}

/**
 * Attach the current account status to removed users, one lookup at a time.
 * A failed lookup yields `unknown` instead of throwing.
 */
export async function annotateRemovedUsers(
  client: TwitterOpenApiClient,
  users: UserSnapshot[]
): Promise<RemovedUser[]> {
  const annotated: RemovedUser[] = []
  for (const user of users) {
    let status: Status
    try {
      status = await lookupStatus(client, user)
    } catch (error) {
      // Error messages can embed response data, so log only the name and HTTP status
      const { name = 'unknown error', response } = error as {
        name?: string
        response?: { status?: number }
      }
      logger.info(
        `Account status lookup failed: ${name} (HTTP ${response?.status ?? 'n/a'})`
      )
      status = { status: 'unknown' }
    }
    annotated.push({ ...user, ...status })
  }
  return annotated
}
