import generated from './tool-schemas.gen.json'
import type { Tool } from './tool'

/** The JSON Schema dialect the SDK asks for. */
export const SCHEMA_TARGET = 'draft-2020-12'

type JsonSchema = Record<string, unknown>

/** What the SDK receives from a tool's Zod schema, before it adds `type: "object"`. */
export const computeInputSchema = (tool: Tool): JsonSchema =>
  tool.inputSchema['~standard'].jsonSchema.input({
    target: SCHEMA_TARGET,
  } as never) as JsonSchema

/** The generated file's contents. `bun run generate:schemas` writes it. */
export const computeInputSchemas = (tools: readonly Tool[]) =>
  Object.fromEntries(
    [...tools]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((tool) => [tool.name, computeInputSchema(tool)]),
  )

const pregenerated = generated as Record<string, JsonSchema>
const listed = new WeakMap<Tool, JsonSchema>()

/**
 * The `inputSchema` of a tool in `tools/list`: the generated JSON Schema with
 * `type: "object"` first, as the SDK writes it. A tool missing from the file
 * is converted once per isolate.
 */
export function listedInputSchema(tool: Tool): JsonSchema {
  let schema = listed.get(tool)
  if (!schema) {
    schema = {
      type: 'object',
      ...(pregenerated[tool.name] ?? computeInputSchema(tool)),
    }
    listed.set(tool, schema)
  }
  return schema
}
