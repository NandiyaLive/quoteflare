import { describe, expect, it } from 'vitest'
import {
  computeInputSchemas,
  listedInputSchema,
  SCHEMA_TARGET,
} from './input-schema'
import { TOOLS } from './server'
import generated from './tool-schemas.gen.json'

const tool = TOOLS.find((t) => t.name === 'list_invoices')!

describe('tool-schemas.gen.json', () => {
  it('matches the tools. Run `bun run generate:schemas` when this fails', () => {
    expect(generated).toEqual(
      JSON.parse(JSON.stringify(computeInputSchemas(TOOLS))),
    )
  })
})

describe('listedInputSchema', () => {
  it('is the generated schema with type "object" first', () => {
    const listed = listedInputSchema(tool)
    expect(Object.keys(listed)[0]).toBe('type')
    expect(listed).toEqual((generated as Record<string, object>)[tool.name])
  })

  it('returns the same object each time', () => {
    expect(listedInputSchema(tool)).toBe(listedInputSchema(tool))
  })

  it('targets the dialect the SDK asks for', () => {
    expect(SCHEMA_TARGET).toBe('draft-2020-12')
    expect(listedInputSchema(tool).$schema).toContain('2020-12')
  })
})
