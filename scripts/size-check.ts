// Bundles the Worker the way `wrangler deploy` does, prints the gzipped size and
// the five largest server chunks, and exits with an error above the limit.
//
//   bun scripts/size-check.ts [--limit=<KiB>]
//
// Run `bun run build` first, or use `bun run size`, which does both. The default
// limit is 1.5 MiB gzipped, the budget in PLAN.md ground rule 12.
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'

const DEFAULT_LIMIT_KIB = 1536

const limitArg = process.argv.find((arg) => arg.startsWith('--limit='))
const limitKib = limitArg
  ? Number(limitArg.slice('--limit='.length))
  : DEFAULT_LIMIT_KIB
if (!Number.isFinite(limitKib) || limitKib <= 0) {
  console.error('--limit must be a positive number of KiB.')
  process.exit(2)
}

const outdir = mkdtempSync(join(tmpdir(), 'quoteflare-size-'))
try {
  const run = spawnSync(
    'bunx',
    ['wrangler', 'deploy', '--dry-run', '--outdir', outdir],
    { encoding: 'utf8', env: process.env },
  )
  const output = `${run.stdout}${run.stderr}`
  if (run.status !== 0) {
    console.error(output)
    console.error(
      'wrangler deploy --dry-run failed. Did you run `bun run build`?',
    )
    process.exit(2)
  }

  const reported = /Total Upload: ([\d.]+) KiB \/ gzip: ([\d.]+) KiB/.exec(
    output,
  )
  if (!reported) {
    console.error(output)
    console.error('Could not find the gzip size in the wrangler output.')
    process.exit(2)
  }
  const [, rawKib, gzipKib] = reported.map(Number)

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? files(path) : [path]
    })
  const chunks = files(outdir)
    .filter((path) => /\.(m?js|cjs|wasm)$/.test(path))
    .map((path) => {
      const bytes = readFileSync(path)
      return {
        name: relative(outdir, path),
        raw: bytes.length,
        gzip: gzipSync(bytes).length,
      }
    })
    .sort((a, b) => b.gzip - a.gzip)

  const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`
  console.log(
    `Worker upload: ${rawKib.toFixed(1)} KiB, ${gzipKib.toFixed(1)} KiB gzipped`,
  )
  console.log(`Limit: ${limitKib} KiB gzipped\n`)
  console.log('Five largest server chunks (gzipped):')
  for (const chunk of chunks.slice(0, 5)) {
    console.log(
      `  ${kib(chunk.gzip).padStart(10)}  ${kib(chunk.raw).padStart(10)} raw  ${chunk.name}`,
    )
  }

  if (gzipKib > limitKib) {
    console.error(
      `\nOver the limit by ${(gzipKib - limitKib).toFixed(1)} KiB gzipped.`,
    )
    process.exit(1)
  }
  console.log('\nWithin the limit.')
} finally {
  rmSync(outdir, { recursive: true, force: true })
}
