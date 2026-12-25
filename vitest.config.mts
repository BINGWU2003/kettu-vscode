import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  esbuild: { tsconfigRaw: { compilerOptions: { target: 'ES2022' } } },
  resolve: { alias: { '@shared': resolve('upstream/kettu/src/shared') } },
  test: { include: ['test/**/*.test.ts', 'scripts/**/*.test.mjs'] },
})
