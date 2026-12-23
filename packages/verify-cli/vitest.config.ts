import { defineConfig } from 'vitest/config';
// Some tests go through a million cases. On a busy computer the default limit of 5 s per test is too short.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 60_000 } });
