import { defineConfig } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

// Names the build. A cached page links hashed assets that a later deploy
// removes, so the page cache keys on this and never serves an older build.
const buildId = Date.now().toString(36)

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  plugins: [
    devtools(),
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      configPath: process.env.WRANGLER_CONFIG,
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config
