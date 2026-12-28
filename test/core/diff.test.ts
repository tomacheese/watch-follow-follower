import { describe, expect, it } from 'vitest'
import { diffUsers } from '../../src/core/diff.js'
import { user } from '../helpers.js'

describe('diffUsers', () => {
  it('reports added and removed users by ID, sorted by screen name', () => {
    const result = diffUsers(
      [
        user('1', { screenName: 'keep' }),
        user('3', { screenName: 'zoe' }),
        user('2', { screenName: 'amy' }),
      ],
      [
        user('1', { screenName: 'keep' }),
        user('5', { screenName: 'yan' }),
        user('4', { screenName: 'ben' }),
      ]
    )

    expect(result.added.map((u) => u.screenName)).toEqual(['ben', 'yan'])
    expect(result.removed.map((u) => u.screenName)).toEqual(['amy', 'zoe'])
  })

  it('does not treat a renamed user as a change', () => {
    expect(
      diffUsers(
        [user('1', { screenName: 'old' })],
        [user('1', { screenName: 'new' })]
      )
    ).toEqual({
      added: [],
      removed: [],
    })
  })

  it('treats a missing previous list as empty', () => {
    expect(diffUsers(undefined, [user('1')])).toEqual({
      added: [user('1')],
      removed: [],
    })
  })

  it('handles empty lists', () => {
    expect(diffUsers([], [])).toEqual({ added: [], removed: [] })
    expect(diffUsers([user('1')], []).removed).toEqual([user('1')])
  })

  // De-duplication belongs to fetchAllUsers; diffUsers keeps what it is given.
  it('keeps duplicate entries of an added or removed user', () => {
    expect(diffUsers([], [user('1'), user('1')]).added).toHaveLength(2)
    expect(diffUsers([user('2'), user('2')], []).removed).toHaveLength(2)
  })
})
