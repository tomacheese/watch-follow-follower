import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, vi } from 'vitest'

// Runs before any `src/` import: `config.ts` reads paths at import time and
// defaults to `./data`, which may hold real credentials.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wff-test-'))
process.env.CONFIG_PATH = path.join(root, 'config.json')
process.env.OUTPUT_DIR = path.join(root, 'output')
process.env.COOKIE_CACHE_PATH = path.join(root, 'cookies.json')
process.env.LOG_DIR = path.join(root, 'logs')

for (const key of Object.keys(process.env)) {
  if (/^(?:TWITTER_|PROXY_|SENTRY_)|^TARGET_USERNAME$/.test(key)) {
    Reflect.deleteProperty(process.env, key)
  }
}

beforeEach(() => {
  vi.stubGlobal('fetch', () =>
    Promise.reject(new Error('Network access is disabled in tests'))
  )
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})
