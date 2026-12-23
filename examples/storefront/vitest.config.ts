import { defineConfig } from 'vitest/config';
// The tests start real server processes. On a busy computer the default limit of 5 s per test is too short.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 60_000 } });
