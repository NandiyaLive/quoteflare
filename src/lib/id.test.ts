import { describe, expect, it } from 'vitest'
import { createId, createPublicToken, isCuid, isPublicToken } from './id'

describe('public token', () => {
  it('is 32 hex characters and unique', () => {
    const tokens = new Set(Array.from({ length: 200 }, createPublicToken))
    expect(tokens.size).toBe(200)
    for (const token of tokens) expect(isPublicToken(token)).toBe(true)
  })

  it('rejects other shapes', () => {
    for (const value of [
      '',
      'abc',
      'A'.repeat(32),
      'g'.repeat(32),
      'a'.repeat(33),
    ]) {
      expect(isPublicToken(value)).toBe(false)
    }
  })
})

describe('database ID', () => {
  it('has the CUID shape and no collisions in 100,000 IDs', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 100_000; i++) {
      const id = createId()
      expect(isCuid(id)).toBe(true)
      seen.add(id)
    }
    expect(seen.size).toBe(100_000)
  })

  it('accepts only 24 characters starting with a letter', () => {
    for (const value of [
      '',
      '1' + 'a'.repeat(23),
      'a'.repeat(23),
      'A'.repeat(24),
    ]) {
      expect(isCuid(value)).toBe(false)
    }
  })
})
