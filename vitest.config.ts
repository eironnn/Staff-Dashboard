import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
  test: {
    // backend/ is a separate NestJS app with its own Jest suite;
    // supabase/tests are standalone PGlite proof harnesses (node, not vitest).
    exclude: ['**/node_modules/**', 'backend/**', 'supabase/**', 'scripts/**'],
    // Module 7: unit tests exercise the seed-store implementations of the
    // actions; production defaults to the live API (lib/api.ts seedMode).
    env: { CAREPAWS_DATA_MODE: 'seed' },
  },
});
