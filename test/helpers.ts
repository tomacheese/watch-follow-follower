import { type UserSnapshot } from '../src/core/types.js'

export function user(
  id: string,
  screenName = `user${id}`,
  overrides: Partial<UserSnapshot> = {}
): UserSnapshot {
  return {
    id,
    screenName,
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
