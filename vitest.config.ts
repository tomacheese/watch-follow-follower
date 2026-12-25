import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Floor: measured coverage, rounded down, minus 3.
      thresholds: {
        statements: 92,
        branches: 86,
        functions: 90,
        lines: 92,
      },
    },
  },
})
