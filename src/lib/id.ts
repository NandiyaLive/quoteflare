import { customAlphabet } from 'nanoid'

const letters = customAlphabet('abcdefghijklmnopqrstuvwxyz', 1)
const lettersAndDigits = customAlphabet(
  'abcdefghijklmnopqrstuvwxyz0123456789',
  23,
)

/** A 24-character ID: a lowercase letter, then 23 lowercase letters and digits. */
export const createId = () => letters() + lettersAndDigits()

export const isCuid = (value: string) => /^[a-z][a-z0-9]{23}$/.test(value)

/** 32 hex characters (128 bits) for public invoice links. Not a database ID. */
export function createPublicToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export const isPublicToken = (value: string) => /^[0-9a-f]{32}$/.test(value)
