import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { port: 5183, strictPort: false },
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 30000 },
});
