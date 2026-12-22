import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
  test: {
    // backend/ is a separate NestJS app with its own Jest suite.
    exclude: ['**/node_modules/**', 'backend/**'],
  },
});
