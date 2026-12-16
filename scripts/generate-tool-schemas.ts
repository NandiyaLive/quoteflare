// Writes src/mcp/tool-schemas.gen.json, the JSON Schema of every MCP tool's
// input. The Worker reads it instead of converting 56 Zod schemas on a fresh
// isolate. `bun run build` runs this first. A test fails when the file is stale.
//
//   bun scripts/generate-tool-schemas.ts
import { writeFileSync } from 'node:fs'
import { computeInputSchemas } from '../src/mcp/input-schema'
import { TOOLS } from '../src/mcp/server'

const file = new URL('../src/mcp/tool-schemas.gen.json', import.meta.url)
const schemas = computeInputSchemas(TOOLS)
writeFileSync(file, `${JSON.stringify(schemas, null, 2)}\n`)
console.log(`wrote ${Object.keys(schemas).length} tool schemas`)
