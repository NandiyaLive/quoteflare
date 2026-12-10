import { describe, expect, it } from 'vitest'
import { createPlainFilter, dropUnknownOptions } from './data-table-utils'

const options = new Map([['status', new Set(['draft', 'sent'])]])
const status = (value: string[]) =>
  createPlainFilter('status', 'multiSelect', value)!

describe('dropUnknownOptions', () => {
  it('removes a filter whose values match no option', () => {
    expect(dropUnknownOptions([status(['all'])], options)).toEqual([])
  })

  it('keeps the values that are options', () => {
    const [filter] = dropUnknownOptions([status(['sent', 'Sent'])], options)
    expect(filter?.value).toEqual(['sent'])
  })

  it('leaves a text filter alone', () => {
    const text = createPlainFilter('number', 'text', 'INV')!
    expect(dropUnknownOptions([text], options)).toEqual([text])
  })
})
