import fs from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CONFIG_PATH,
  getCredentials,
  getDiscordConfig,
  getTargetUsername,
  loadConfig,
  loadConfigSource,
} from '../../src/infra/config.js'

function writeConfig(config: unknown) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config))
}

const twitter = { username: 'file-user', password: 'file-pass' }

afterEach(() => {
  fs.rmSync(CONFIG_PATH, { force: true })
})

describe('loadConfigSource / loadConfig', () => {
  it('throws when the file is missing', () => {
    expect(() => loadConfigSource()).toThrow('Config file not found')
  })

  it('throws when the file is not an object', () => {
    writeConfig(null)

    expect(() => loadConfigSource()).toThrow('Invalid config format')
  })

  it('returns a valid config', () => {
    writeConfig({ twitter })

    expect(loadConfig()).toEqual({ twitter })
  })

  it.each([
    [{}, 'missing twitter section'],
    [{ twitter: { username: 'a' } }, 'missing twitter.username or'],
    [{ twitter: { ...twitter, username: '' } }, 'missing twitter.username or'],
    [{ twitter: { ...twitter, emailAddress: 1 } }, 'Invalid config format'],
  ])('rejects %o', (config, message) => {
    writeConfig(config)

    expect(() => loadConfig()).toThrow(message)
  })
})

describe('getCredentials', () => {
  it('reads the config file', () => {
    writeConfig({ twitter })

    expect(getCredentials()).toEqual({
      ...twitter,
      emailAddress: undefined,
      twoFactorSecret: undefined,
    })
  })

  it('prefers environment variables, without needing a config file', () => {
    vi.stubEnv('TWITTER_USERNAME', 'env-user')
    vi.stubEnv('TWITTER_PASSWORD', 'env-pass')
    vi.stubEnv('TWITTER_EMAIL_ADDRESS', 'env@example.com')
    vi.stubEnv('TWITTER_AUTH_CODE_SECRET', 'totp')
    const expected = {
      username: 'env-user',
      password: 'env-pass',
      emailAddress: 'env@example.com',
      twoFactorSecret: 'totp',
    }

    expect(getCredentials()).toEqual(expected)
    writeConfig({ twitter })
    expect(getCredentials()).toEqual(expected)
  })

  it('throws when credentials are missing', () => {
    expect(() => getCredentials()).toThrow('is not set')
  })

  it('rejects a non-string email address', () => {
    writeConfig({ twitter: { ...twitter, emailAddress: 1 } })

    expect(() => getCredentials()).toThrow('Invalid config format')
  })
})

describe('getDiscordConfig', () => {
  it('returns null without a config file or discord section', () => {
    expect(getDiscordConfig()).toBeNull()
    writeConfig({ twitter })
    expect(getDiscordConfig()).toBeNull()
  })

  it('returns the discord section', () => {
    writeConfig({ discord: { webhookUrl: 'https://discord.invalid/hook' } })

    expect(getDiscordConfig()).toEqual({
      webhookUrl: 'https://discord.invalid/hook',
    })
  })
})

describe('getTargetUsername', () => {
  it('prefers TWITTER_TARGET_USERNAME, then TARGET_USERNAME, then the default', () => {
    expect(getTargetUsername('me')).toBe('me')
    vi.stubEnv('TARGET_USERNAME', 'legacy')
    expect(getTargetUsername('me')).toBe('legacy')
    vi.stubEnv('TWITTER_TARGET_USERNAME', 'target')
    expect(getTargetUsername('me')).toBe('target')
  })
})
