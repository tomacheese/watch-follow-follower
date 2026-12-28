import { type UserSnapshot } from '../src/core/types.js'

export function user(
  id: string,
  overrides: Partial<UserSnapshot> = {}
): UserSnapshot {
  return {
    id,
    screenName: `user${id}`,
    name: `Name ${id}`,
    verified: false,
    isBlueVerified: false,
    protected: false,
    ...overrides,
  }
}

/** API response item for a user, in the legacy shape. */
export function apiUser(id: string, screenName = `user${id}`) {
  return { user: { restId: id, legacy: { screenName, name: `Name ${id}` } } }
}
