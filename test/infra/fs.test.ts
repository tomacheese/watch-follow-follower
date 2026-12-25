import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readJsonFile, writeJsonFile } from '../../src/infra/fs.js'

const file = path.join(process.env.OUTPUT_DIR ?? '', 'nested', 'data.json')

describe('readJsonFile / writeJsonFile', () => {
  beforeEach(() => {
    fs.rmSync(path.dirname(file), { recursive: true, force: true })
  })

  it('returns null for a missing file', () => {
    expect(readJsonFile(file)).toBeNull()
  })

  it('round-trips data, creating parent directories', () => {
    writeJsonFile(file, { a: [1] })

    expect(readJsonFile(file)).toEqual({ a: [1] })
  })

  it('returns null for a corrupt file', () => {
    writeJsonFile(file, {})
    fs.writeFileSync(file, '{"users": [')

    expect(readJsonFile(file)).toBeNull()
  })
})
