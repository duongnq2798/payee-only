import { defineConfig } from 'vitest/config';
// Some tests bundle the files and start processes. On a busy computer the default limit of 5 s per test is too short.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 60_000 } });
