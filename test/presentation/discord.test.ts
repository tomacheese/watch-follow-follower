import { describe, expect, it, vi } from 'vitest'
import { sendDiscordNotification } from '../../src/presentation/discord.js'
import { type RemovedUser, type UserSnapshot } from '../../src/core/types.js'
import { user } from '../helpers.js'

const WEBHOOK = 'https://discord.invalid/webhook'

interface Body {
  embeds: {
    title: string
    fields: { value: string }[]
    footer: { text: string }
    timestamp: string
  }[]
}

const none = { added: [], removed: [] }

const gone = (
  id: string,
  status: RemovedUser['status'] = 'active',
  screenName = `user${id}`
): RemovedUser => ({ ...user(id, { screenName }), status })

async function notify(
  followers: { added: UserSnapshot[]; removed: RemovedUser[] },
  following: { added: UserSnapshot[]; removed: RemovedUser[] } = none,
  response = new Response(null, { status: 204 })
) {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(response))
  vi.stubGlobal('fetch', fetchMock)
  await sendDiscordNotification(WEBHOOK, {
    targetUsername: 'me',
    checkedAt: '2026-01-01T00:00:00.000Z',
    followers,
    following,
  })
  const body = fetchMock.mock.lastCall?.[1]?.body
  return typeof body === 'string' ? (JSON.parse(body) as Body) : undefined
}

describe('sendDiscordNotification', () => {
  it('sends nothing without changes', async () => {
    await expect(notify(none)).resolves.toBeUndefined()
  })

  it('builds one embed per changed list with counts and links', async () => {
    const body = await notify(
      { added: [user('1', { screenName: 'alice' })], removed: [] },
      { added: [], removed: [gone('2', 'active', 'bob')] }
    )

    expect(body?.embeds.map((e) => e.title)).toEqual([
      '👥 フォロワー',
      '🔔 フォロー',
    ])
    expect(body?.embeds[0].fields.map((f) => f.value)).toEqual([
      '1 (追加 1 / 削除 0)',
      '追加: [@alice](https://twitter.com/alice)\n削除: なし',
    ])
    expect(body?.embeds[0].footer.text).toBe('チェック対象ユーザー: @me')
    expect(body?.embeds[0].timestamp).toBe('2026-01-01T00:00:00.000Z')
  })

  it('annotates removed users by status', async () => {
    const statuses = [
      'suspended',
      'deleted',
      'unavailable',
      'unknown',
      'active',
    ] as const
    const body = await notify({
      added: [],
      removed: statuses.map((status) => gone(status, status, status)),
    })
    const link = (name: string) => `[@${name}](https://twitter.com/${name})`

    expect(body?.embeds[0].fields[1].value).toBe(
      `追加: なし\n削除: ${link('suspended')} (凍結), ${link('deleted')} (アカウント削除), ${link('unavailable')} (利用不可), ${link('unknown')} (状態不明), ${link('active')}`
    )
  })

  it('counts annotations toward the length limit', async () => {
    const users = Array.from({ length: 100 }, (_, i) =>
      gone(String(i), 'deleted')
    )
    const body = await notify({ added: users, removed: users })
    const value = body?.embeds[0].fields[1].value ?? ''
    const [, removedLine] = value.split('\n', 2)

    expect(value.length).toBeLessThanOrEqual(1024)
    expect(
      removedLine.slice(0, removedLine.indexOf(' ほか ')).length
    ).toBeLessThanOrEqual('削除: '.length + 480)
  })

  it('omits the unchanged list', async () => {
    const body = await notify(none, { added: [user('1')], removed: [] })

    expect(body?.embeds).toHaveLength(1)
  })

  it.each([
    ['short names', 'u', 15],
    ['long names', 'x'.repeat(13), 8],
  ])(
    'keeps the field within 1024 characters for %s',
    async (_name, prefix, shown) => {
      const users = Array.from({ length: 100 }, (_, i) =>
        user(String(i), { screenName: `${prefix}${i}` })
      )
      const body = await notify({
        added: users,
        removed: users.map((u) => ({ ...u, status: 'active' })),
      })
      const value = body?.embeds[0].fields[1].value ?? ''

      expect(value.length).toBeLessThanOrEqual(1024)
      expect(value.split('[@')).toHaveLength(shown * 2 + 1)
      expect(value).toContain(`ほか ${100 - shown} 件`)
    }
  )

  it('throws on a non-2xx response with its body', async () => {
    await expect(
      notify(
        { added: [user('1')], removed: [] },
        none,
        new Response('bad embed', { status: 400, statusText: 'Bad Request' })
      )
    ).rejects.toThrow('Discord webhook failed: 400 Bad Request bad embed')
  })
})
