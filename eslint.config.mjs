import config from '@book000/eslint-config'

const eslintConfig = [
  ...config,
  {
    files: ['test/**/*.ts', 'vitest.config.ts'],
    languageOptions: { parserOptions: { project: ['test/tsconfig.json'] } },
  },
]

export default eslintConfig
