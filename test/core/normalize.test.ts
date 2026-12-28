import { describe, expect, it } from 'vitest'
import { normalizeUserSnapshot, sortUsers } from '../../src/core/normalize.js'
import empty from '../fixtures/followers-empty.json' with { type: 'json' }
import malformed from '../fixtures/followers-malformed.json' with { type: 'json' }
import normal from '../fixtures/followers-normal.json' with { type: 'json' }
import { user } from '../helpers.js'

describe('normalizeUserSnapshot', () => {
  it('normalizes the legacy, snake_case, core and idStr response shapes', () => {
    expect(normal.map((item) => normalizeUserSnapshot(item))).toEqual([
      {
        id: '1',
        screenName: 'alice',
        name: 'Alice',
        verified: true,
        isBlueVerified: true,
        protected: true,
      },
      user('2', { screenName: 'bob', name: 'Bob', isBlueVerified: true }),
      user('3', { screenName: 'carol', name: 'Carol' }),
      user('4', { screenName: 'dave', name: '' }),
    ])
  })

  it('returns null for every malformed item', () => {
    for (const item of [...malformed, ...empty, undefined]) {
      expect(normalizeUserSnapshot(item)).toBeNull()
    }
  })
})

describe('sortUsers', () => {
  it('sorts by screen name then ID without mutating the input', () => {
    const input = [
      user('2', { screenName: 'b' }),
      user('3', { screenName: 'a' }),
      user('1', { screenName: 'b' }),
    ]

    expect(sortUsers(input).map((u) => u.id)).toEqual(['3', '1', '2'])
    expect(input.map((u) => u.id)).toEqual(['2', '3', '1'])
  })
})
