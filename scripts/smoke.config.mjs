import { resolve } from 'node:path'

export default {
  resolve: { alias: { '@shared': resolve('src/shared'), 'vitest': resolve('node_modules/vitest/dist/index.js') } },
  test: {
    dir: resolve('../../scripts'),
    include: ['**/desktop.smoke.ts'],
    pool: 'forks',
    testTimeout: 150000,
    hookTimeout: 30000,
  },
}
