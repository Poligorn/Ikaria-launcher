import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@shared': resolve('shared'),
    },
  },
})
