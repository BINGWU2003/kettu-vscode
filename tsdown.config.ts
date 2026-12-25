import { resolve } from 'node:path'
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs'],
  clean: false,
  dts: false,
  alias: { '@shared': resolve('upstream/kettu/src/shared') },
  external: ['vscode'],
})
