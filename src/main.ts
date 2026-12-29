import path from 'node:path'
import { TwitterOpenApi } from 'twitter-openapi-typescript'
import { Logger } from '@book000/node-utils'
import { diffUsers } from './core/diff.js'
import { normalizeUserSnapshot } from './core/normalize.js'
import {
  type DiffFile,
  type SnapshotFile,
  type UserSnapshot,
} from './core/types.js'
import { fetchAllUsers } from './app/fetch-users.js'
import { annotateRemovedUsers } from './app/lookup-account-status.js'
import { cycleTLSFetchWithProxy, cleanupCycleTLS } from './infra/cycletls.js'
import { createGuardedFetch } from './infra/remote-config-fetch.js'
import {
  OUTPUT_DIR,
  getCredentials,
  getDiscordConfig,
  getTargetUsername,
} from './infra/config.js'
import { readJsonFile, writeJsonFile } from './infra/fs.js'
import { getAuthCookies, invalidateCachedCookies } from './infra/auth.js'
import { isAuthenticationError, withRetry } from './core/retry.js'
import { sendDiscordNotification } from './presentation/discord.js'

const logger = Logger.configure('main')

/**
 * Maximum length of an error message forwarded to GlitchTip.
 * Third-party API errors can embed whole HTTP response headers or bodies in
 * `message`, so cap the amount of data sent externally.
 */
const MAX_ERROR_MESSAGE_LENGTH = 2000

/**
 * Truncate an error message that exceeds `MAX_ERROR_MESSAGE_LENGTH`.
 */
function truncateMessage(message: string): string {
  return message.length <= MAX_ERROR_MESSAGE_LENGTH
    ? message
    : `${message.slice(0, MAX_ERROR_MESSAGE_LENGTH)}... [truncated]`
}

/**
 * Convert an unknown thrown value to an `Error`.
 * Non-Error values keep their structure via `JSON.stringify`, falling back to
 * `String()` only when they cannot be serialized.
 */
function toError(error: unknown): Error {
  if (error instanceof Error) {
    return error.message.length <= MAX_ERROR_MESSAGE_LENGTH
      ? error
      : new Error(truncateMessage(error.message))
  }
  try {
    return new Error(truncateMessage(JSON.stringify(error)))
  } catch {
    return new Error(truncateMessage(String(error)))
  }
}

/**
 * Whether the error is a transient X login-flow failure
 * (366: flow not accessible / 131: internal error).
 * twitter-scraper's AuthenticationError has a message of the form
 * "Authentication error (<code>): ...".
 */
function isTransientAuthError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /Authentication error \((?:366|131)\)/.test(error.message)
  )
}

/**
 * Fetch followers/following, write snapshots and a diff, and notify Discord.
 */
async function main(): Promise<void> {
  let exitCode = 0
  try {
    const credentials = getCredentials()
    const discordConfig = getDiscordConfig()
    const targetUsername = getTargetUsername(credentials.username)

    logger.info('Target user resolved.')

    TwitterOpenApi.fetchApi = createGuardedFetch(cycleTLSFetchWithProxy)
    const fetchSnapshots = async (authToken: string, ct0: string) => {
      const api = new TwitterOpenApi()
      const client = await api.getClientFromCookies({
        auth_token: authToken,
        ct0,
      })

      const targetResponse = await withRetry(
        () =>
          client.getUserApi().getUserByScreenName({
            screenName: targetUsername,
          }),
        {
          maxRetries: 3,
          baseDelayMs: 2000,
          operationName: 'Resolve user',
        }
      )

      const targetUser =
        normalizeUserSnapshot(targetResponse.data) ??
        normalizeUserSnapshot({ user: targetResponse.data.user })
      if (!targetUser) {
        throw new Error(`Failed to resolve user: ${targetUsername}`)
      }

      const targetUserId = targetUser.id

      const followers = await fetchAllUsers('Followers', (cursor) =>
        client.getUserListApi().getFollowers({
          userId: targetUserId,
          cursor,
          count: 200,
        })
      )

      const following = await fetchAllUsers('Following', (cursor) =>
        client.getUserListApi().getFollowing({
          userId: targetUserId,
          cursor,
          count: 200,
        })
      )

      return { client, targetUserId, followers, following }
    }

    let cookies = await getAuthCookies(credentials)
    let snapshots: Awaited<ReturnType<typeof fetchSnapshots>>
    try {
      snapshots = await fetchSnapshots(cookies.authToken, cookies.ct0)
    } catch (error) {
      if (!isAuthenticationError(error)) throw error
      invalidateCachedCookies()
      if (!cookies.cached) throw error
      cookies = await getAuthCookies(credentials)
      try {
        snapshots = await fetchSnapshots(cookies.authToken, cookies.ct0)
      } catch (refreshError) {
        if (isAuthenticationError(refreshError)) invalidateCachedCookies()
        throw refreshError
      }
    }
    const { client, targetUserId, followers, following } = snapshots

    const targetDir = path.join(
      OUTPUT_DIR,
      targetUsername.replaceAll(/[^a-zA-Z0-9_-]/g, '_')
    )

    const followersPath = path.join(targetDir, 'followers.json')
    const followingPath = path.join(targetDir, 'following.json')
    const diffPath = path.join(targetDir, 'diff.json')

    const previousFollowers = readJsonFile(followersPath) as SnapshotFile | null
    const previousFollowing = readJsonFile(followingPath) as SnapshotFile | null

    const followersFetchedAt = new Date().toISOString()
    const followingFetchedAt = new Date().toISOString()

    const followersSnapshot: SnapshotFile = {
      targetUsername,
      targetUserId,
      fetchedAt: followersFetchedAt,
      users: followers,
    }

    const followingSnapshot: SnapshotFile = {
      targetUsername,
      targetUserId,
      fetchedAt: followingFetchedAt,
      users: following,
    }

    if (previousFollowers || previousFollowing) {
      const followersDiff = diffUsers(previousFollowers?.users, followers)
      const followingDiff = diffUsers(previousFollowing?.users, following)

      // A user can be in both removed lists, so look each ID up once
      const removedById = new Map(
        [...followersDiff.removed, ...followingDiff.removed].map((user) => [
          user.id,
          user,
        ])
      )
      const annotated = await annotateRemovedUsers(
        client,
        removedById.values().toArray()
      )
      const annotatedById = new Map(annotated.map((user) => [user.id, user]))
      const withStatus = (users: UserSnapshot[]) =>
        users.flatMap((user) => annotatedById.get(user.id) ?? [])
      const followersChanges = {
        added: followersDiff.added,
        removed: withStatus(followersDiff.removed),
      }
      const followingChanges = {
        added: followingDiff.added,
        removed: withStatus(followingDiff.removed),
      }

      const diff: DiffFile = {
        targetUsername,
        targetUserId,
        generatedAt: new Date().toISOString(),
        previousFetchedAt: {
          followers: previousFollowers?.fetchedAt ?? null,
          following: previousFollowing?.fetchedAt ?? null,
        },
        currentFetchedAt: {
          followers: followersFetchedAt,
          following: followingFetchedAt,
        },
        followers: followersChanges,
        following: followingChanges,
      }

      writeJsonFile(diffPath, diff)

      logger.info(
        `Followers: +${followersDiff.added.length} / -${followersDiff.removed.length}`
      )
      logger.info(
        `Following: +${followingDiff.added.length} / -${followingDiff.removed.length}`
      )

      const totalChanges =
        followersDiff.added.length +
        followersDiff.removed.length +
        followingDiff.added.length +
        followingDiff.removed.length

      if (totalChanges > 0 && discordConfig?.webhookUrl) {
        await sendDiscordNotification(discordConfig.webhookUrl, {
          targetUsername,
          checkedAt: new Date().toISOString(),
          followers: followersChanges,
          following: followingChanges,
        })
      }
    } else {
      logger.info('No previous data to diff.')
    }

    // Update snapshots only after notification succeeds,
    // so a failed notification is re-detected as a diff on the next run.
    writeJsonFile(followersPath, followersSnapshot)
    writeJsonFile(followingPath, followingSnapshot)

    logger.info(
      `Saved followers (${followers.length}) and following (${following.length}).`
    )
  } catch (error) {
    if (isTransientAuthError(error)) {
      // Retried on the next scheduled run, so avoid warn or above, which is forwarded to GlitchTip
      logger.info(
        `Transient X login error, will retry on next run: ${toError(error).message}`
      )
    } else {
      logger.error('Fatal error occurred', toError(error))
    }
    exitCode = 1
  } finally {
    await cleanupCycleTLS()
    Logger.closeAll()
  }

  process.exitCode = exitCode
}

main().catch((error: unknown) => {
  // Logger.closeAll() already ran in main()'s finally and cleared the cache,
  // so the module-scope logger may lose output. Re-acquire it.
  const finalLogger = Logger.configure('main')
  finalLogger.error('Fatal error occurred', toError(error))
  Logger.closeAll()
  process.exitCode = 1
})
