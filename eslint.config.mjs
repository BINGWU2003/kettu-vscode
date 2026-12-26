// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu(
  {
    ignores: [
      'upstream/**',
      'dist/**',
      'temp/**',
    ],
  },
  {
    rules: {
      // overrides
    },
  },
)
