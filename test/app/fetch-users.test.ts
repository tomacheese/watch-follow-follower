import { describe, expect, it, vi } from 'vitest'
import { fetchAllUsers } from '../../src/app/fetch-users.js'
import { apiUser } from '../helpers.js'

/** A fetchPage stub that serves the given pages in order. */
function pages(...list: { ids: string[]; next?: string }[]) {
  const cursors: (string | undefined)[] = []
  const fetchPage = (cursor?: string) => {
    const page = list[cursors.length]
    cursors.push(cursor)
    return Promise.resolve({
      data: {
        data: page.ids.map((id) => apiUser(id)),
        cursor: { bottom: page.next ? { value: page.next } : undefined },
      },
    })
  }
  return { fetchPage, cursors }
}

describe('fetchAllUsers', () => {
  it('follows cursors, de-duplicates by ID and sorts', async () => {
    const { fetchPage, cursors } = pages(
      { ids: ['3', '1'], next: 'a' },
      { ids: ['1', '2'] }
    )

    const users = await fetchAllUsers('Followers', fetchPage)

    expect(users.map((u) => u.id)).toEqual(['1', '2', '3'])
    expect(cursors).toEqual([undefined, 'a'])
  })

  it('skips items that cannot be normalized', async () => {
    const users = await fetchAllUsers('Followers', () =>
      Promise.resolve({ data: { data: [null, {}], cursor: {} } })
    )

    expect(users).toEqual([])
  })

  it('stops when the cursor does not advance', async () => {
    const { fetchPage, cursors } = pages(
      { ids: ['1'], next: 'a' },
      { ids: ['2'], next: 'a' }
    )

    await expect(fetchAllUsers('Followers', fetchPage)).resolves.toHaveLength(2)
    expect(cursors).toHaveLength(2)
  })

  it('stops after two consecutive pages without new users', async () => {
    const { fetchPage, cursors } = pages(
      { ids: ['1'], next: 'a' },
      { ids: [], next: 'b' },
      { ids: ['1'], next: 'c' }
    )

    await fetchAllUsers('Followers', fetchPage)

    expect(cursors).toHaveLength(3)
  })

  it('stops on an empty page with a terminal "0|" cursor', async () => {
    const { fetchPage, cursors } = pages(
      { ids: ['1'], next: 'a' },
      { ids: [], next: '0|123' }
    )

    await fetchAllUsers('Followers', fetchPage)

    expect(cursors).toHaveLength(2)
  })

  it('keeps paginating after non-consecutive pages without new users', async () => {
    const { fetchPage } = pages(
      { ids: ['1'], next: 'a' },
      { ids: [], next: 'b' },
      { ids: ['2'], next: '0|c' },
      { ids: [], next: 'd' },
      { ids: ['3'] }
    )

    await expect(fetchAllUsers('Followers', fetchPage)).resolves.toHaveLength(3)
  })

  it('retries a failed page instead of dropping it', async () => {
    vi.useFakeTimers()
    const fetchPage = vi
      .fn<Parameters<typeof fetchAllUsers>[1]>()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValue({ data: { data: [apiUser('1')], cursor: {} } })

    const result = fetchAllUsers('Followers', fetchPage)
    await vi.runAllTimersAsync()

    await expect(result).resolves.toHaveLength(1)
    vi.useRealTimers()
  })
})
